// Axis ticks of obs scatters: "nice" steps (1/2/5 × 10^k), 4–7 per axis, labels as formatted numbers. A log axis holds
// log10 values: its ticks sit at the original values (…, 100, 1k, 10k, …), placed at their logs.
import { fmtValue } from './encode';
import type { Rect, View } from './render';

export interface Tick {
  /** position in plotted (data) coordinates: the log10 value on a log axis */
  at: number;
  label: string;
}

/** Ticks per axis: up to 7, fewer when the axis is short (px between labels). */
const MAX_TICKS = 7;
const MIN_TICKS = 4;
const GAP_X = 64;
const GAP_Y = 32;

const clean = (v: number) => Number(v.toPrecision(12));

/** The multiples of `step` inside [lo, hi]. */
function multiples(lo: number, hi: number, step: number): number[] {
  const out: number[] = [];
  const k1 = Math.floor(hi / step + 1e-9);
  for (let k = Math.ceil(lo / step - 1e-9); k <= k1 && out.length <= 64; k++) out.push(clean(k * step));
  return out;
}

/** The smallest 1/2/5 × 10^k step that gives at most `max` ticks in [lo, hi]. */
export function niceStep(lo: number, hi: number, max: number): number {
  const span = hi - lo;
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  let mag = Math.pow(10, Math.floor(Math.log10(span / max)) - 1);
  for (let i = 0; i < 6; i++, mag *= 10) {
    for (const m of [1, 2, 5]) if (multiples(lo, hi, m * mag).length <= max) return m * mag;
  }
  return span;
}

/** A tick value as text: 0.25, 750, 1.5k, 2M (tabular numerals come from the CSS); the shared formatter outside that range. */
export function fmtTick(v: number, step: number): string {
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a < 1e-4 || a >= 1e9) return fmtValue(v);
  const sign = v < 0 ? '−' : '';
  const unit = a >= 1e6 ? 1e6 : 1e3;
  // 1.5k, 2M while the step is a tenth of the unit or more; closer ticks keep their digits (12,002)
  if (a >= 1e3 && step >= unit / 10) return `${sign}${clean(a / unit)}${unit === 1e6 ? 'M' : 'k'}`;
  const dec = Math.min(8, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)));
  return sign + a.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

/** Log ticks at whole decades (`mult` = [1]) or 1·2·5 per decade, or every `stride`-th decade. */
function logSet(lo: number, hi: number, mult: number[], stride: number): Tick[] {
  const out: Tick[] = [];
  for (let e = Math.ceil(lo / stride - 1e-9) * stride; e <= hi + 1e-9; e += stride) {
    for (const m of mult) {
      const at = Math.log10(m) + e;
      if (at < lo - 1e-9 || at > hi + 1e-9) continue;
      out.push({ at, label: fmtTick(clean(m * Math.pow(10, e)), Math.pow(10, e)) });
    }
  }
  return out;
}

/** Ticks of the window [lo, hi] over `px` CSS px; `log`: the window is in log10 units. */
export function axisTicks(lo: number, hi: number, px: number, log: boolean, vertical: boolean): Tick[] {
  if (!(hi > lo) || !Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  const max = Math.max(MIN_TICKS, Math.min(MAX_TICKS, Math.floor(px / (vertical ? GAP_Y : GAP_X))));
  if (!log) {
    const step = niceStep(lo, hi, max);
    return multiples(lo, hi, step).map((v) => ({ at: v, label: fmtTick(v, step) }));
  }
  const decades = hi - lo;
  const sets: Tick[][] =
    decades > max ? [logSet(lo, hi, [1], Math.ceil(decades / (max - 1)))] : [logSet(lo, hi, [1], 1), logSet(lo, hi, [1, 2, 5], 1)];
  let best: Tick[] = [];
  for (const s of sets) {
    if (s.length < 2 || s.length > max) continue;
    if (!best.length || Math.abs(s.length - 5.5) < Math.abs(best.length - 5.5)) best = s;
  }
  if (best.length) return best;
  // a window of about a decade or less: nice steps of the value itself, placed at their logs
  const vlo = Math.pow(10, lo);
  const vhi = Math.pow(10, hi);
  const step = niceStep(vlo, vhi, max);
  return multiples(vlo, vhi, step)
    .filter((v) => v > 0)
    .map((v) => ({ at: Math.log10(v), label: fmtTick(v, step) }));
}

/** Tick positions (CSS px, the origin of `rect`) and labels of a view. */
export interface AxisMarks {
  x: { px: number; label: string }[];
  y: { px: number; label: string }[];
}

export function viewTicks(view: View, rect: Rect, log: [boolean, boolean]): AxisMarks {
  const kx = rect.w / (view.x1 - view.x0);
  const ky = rect.h / (view.y1 - view.y0);
  return {
    x: axisTicks(view.x0, view.x1, rect.w, log[0], false).map((t) => ({ px: rect.l + (t.at - view.x0) * kx, label: t.label })),
    y: axisTicks(view.y0, view.y1, rect.h, log[1], true).map((t) => ({ px: rect.t + rect.h - (t.at - view.y0) * ky, label: t.label })),
  };
}
