// Axis ticks of obs scatters: "nice" steps (1/2/5 × 10^k), 4–7 per axis, labels as formatted numbers. A scaled axis
// (Log, Log (x+1)) holds transformed values: its ticks sit at the original values (…, 100, 1k, 10k, …; 0 on Log (x+1)),
// placed at their transforms, with unlabeled minor ticks at 2–9 × 10^k.
import { fmtValue } from './encode';
import { fwd, inv, type AxisScale } from './scale';
import type { Rect, View } from './render';

export interface Tick {
  /** position in plotted (data) coordinates: the log10 value on a log axis */
  at: number;
  label: string;
  /** an unlabeled minor tick (2–9 × 10^k on a log axis) */
  minor?: boolean;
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

/** Minor ticks need this many px per decade (unlabeled, at 2–9 × 10^k). */
const MINOR_DECADE_PX = 36;

/** Ticks of a scaled axis: the window [lo, hi] is in plotted units (log10 on Log, log10(1 + x) on Log (x+1)); ticks sit
 *  at original values placed at their transforms. Labeled decades (0 too on Log (x+1)), every `stride`-th when there are
 *  many; 1·2·5 per decade when fewer than 2 decades show; nice steps of the value inside about a decade. Unlabeled minor
 *  ticks at 2–9 × 10^k while the decades are wide enough. */
function scaledTicks(lo: number, hi: number, px: number, s: AxisScale, max: number): Tick[] {
  const vlo = inv(s, lo);
  const vhi = inv(s, hi);
  const inside = (at: number) => at >= lo - 1e-9 && at <= hi + 1e-9;
  // the decades whose 10^e lie in the window (and 0 on Log (x+1))
  // Log (x+1) labels whole decades from 1 up (and 0); below 1 its steps are nearly linear
  const floor = s === 'log1p' ? 0 : -300;
  const e1 = Math.ceil(Math.log10(Math.max(vhi, 1e-300)));
  const e0 = Math.max(floor, Math.min(e1, Math.floor(Math.log10(Math.max(vlo, 1e-300)))));
  const decades: number[] = [];
  for (let e = e0; e <= e1 && decades.length < 400; e++) if (inside(fwd(s, Math.pow(10, e)))) decades.push(e);
  const zero = s === 'log1p' && inside(0);
  const label = (v: number) => fmtTick(v, v === 0 ? 1 : Math.pow(10, Math.floor(Math.log10(v) + 1e-9)));
  const tick = (v: number): Tick => ({ at: fwd(s, v), label: label(clean(v)) });
  const nMajor = decades.length + (zero ? 1 : 0);
  if (nMajor >= 2) {
    const stride = Math.max(1, Math.ceil(nMajor / max));
    const major: Tick[] = [];
    if (zero) major.push({ at: 0, label: '0' });
    for (const e of decades) if (((e % stride) + stride) % stride === 0) major.push(tick(Math.pow(10, e)));
    if (stride > 1) return major;
    // minors: 2–9 × 10^e, while a decade is wide enough
    const span = hi - lo;
    const perDecade = span > 0 ? px / Math.max(1, span) : 0;
    if (perDecade < MINOR_DECADE_PX) return major;
    const minor: Tick[] = [];
    for (let e = Math.max(floor, e0 - 1); e <= e1; e++) {
      for (let m = 2; m <= 9; m++) {
        const v = m * Math.pow(10, e);
        const at = fwd(s, v);
        if (Number.isFinite(at) && inside(at)) minor.push({ at, label: '', minor: true });
      }
    }
    return [...major, ...minor];
  }
  // fewer than 2 decades: 1·2·5 per decade when that gives 2 or more
  const set: Tick[] = [];
  if (zero) set.push({ at: 0, label: '0' });
  for (let e = Math.max(floor - 1, e0 - 1); e <= e1; e++) {
    for (const m of [1, 2, 5]) {
      const v = clean(m * Math.pow(10, e));
      const at = fwd(s, v);
      if (Number.isFinite(at) && inside(at)) set.push({ at, label: fmtTick(v, Math.pow(10, e)) });
    }
  }
  if (set.length >= 2 && set.length <= max) return set;
  // about a decade or less: nice steps of the value itself, placed at their transforms
  const step = niceStep(vlo, vhi, max);
  return multiples(vlo, vhi, step)
    .map((v) => ({ at: fwd(s, v), label: fmtTick(v, step) }))
    .filter((t) => Number.isFinite(t.at));
}

/** Ticks of the window [lo, hi] over `px` CSS px on scale `s` (the window in plotted units). */
export function axisTicks(lo: number, hi: number, px: number, s: AxisScale, vertical: boolean): Tick[] {
  if (!(hi > lo) || !Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  const max = Math.max(MIN_TICKS, Math.min(MAX_TICKS, Math.floor(px / (vertical ? GAP_Y : GAP_X))));
  if (s === 'linear') {
    const step = niceStep(lo, hi, max);
    return multiples(lo, hi, step).map((v) => ({ at: v, label: fmtTick(v, step) }));
  }
  return scaledTicks(lo, hi, px, s, max);
}

/** Tick positions (CSS px, the origin of `rect`) and labels of a view. */
export interface AxisMarks {
  x: { px: number; label: string; minor?: boolean }[];
  y: { px: number; label: string; minor?: boolean }[];
}

export function viewTicks(view: View, rect: Rect, scales: [AxisScale, AxisScale]): AxisMarks {
  const kx = rect.w / (view.x1 - view.x0);
  const ky = rect.h / (view.y1 - view.y0);
  return {
    x: axisTicks(view.x0, view.x1, rect.w, scales[0], false).map((t) => ({ px: rect.l + (t.at - view.x0) * kx, label: t.label, minor: t.minor })),
    y: axisTicks(view.y0, view.y1, rect.h, scales[1], true).map((t) => ({ px: rect.t + rect.h - (t.at - view.y0) * ky, label: t.label, minor: t.minor })),
  };
}
