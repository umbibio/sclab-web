// Axis and color scales: Linear, Log (log10; values ≤ 0 left out) and Log (x+1) (log10(1 + x); values ≤ −1 left out).
// A scaled axis holds the transformed values; ticks, pills and tooltips show the original ones (inverse). Pure
// functions on typed arrays, no DOM (scripts/test-scale.mjs).

export type AxisScale = 'linear' | 'log' | 'log1p';
export const SCALES: AxisScale[] = ['linear', 'log', 'log1p'];

/** `v` as a scale, else `fb` (old views and controls without one). */
export const scaleOf = (v: unknown, fb: AxisScale = 'linear'): AxisScale => (SCALES.includes(v as AxisScale) ? (v as AxisScale) : fb);

/** A value as plotted on scale `s`: NaN when the scale leaves it out (≤ 0 on Log, ≤ −1 on Log (x+1)). */
export function fwd(s: AxisScale, v: number): number {
  if (s === 'log') return v > 0 ? Math.log10(v) : NaN;
  if (s === 'log1p') return v > -1 ? Math.log1p(v) / Math.LN10 : NaN;
  return v;
}

/** A plotted value back in the variable's own units. */
export function inv(s: AxisScale, u: number): number {
  if (s === 'log') return Math.pow(10, u);
  if (s === 'log1p') return Math.expm1(u * Math.LN10);
  return u;
}

/** `v` on scale `s` (the same array on Linear) and how many finite values it left out. */
export function transform(v: Float32Array, s: AxisScale): { values: Float32Array; dropped: number } {
  if (s === 'linear') return { values: v, dropped: 0 };
  const out = new Float32Array(v.length);
  let dropped = 0;
  for (let i = 0; i < v.length; i++) {
    const a = v[i];
    const t = fwd(s, a);
    out[i] = t;
    if (Number.isFinite(a) && !Number.isFinite(t)) dropped++;
  }
  return { values: out, dropped };
}

/** Cells with a finite value on some axis that its scale left out (one count across the axes: a cell left out on both
 *  counts once). `raw` and `plotted` per axis, the same length. */
export function droppedCells(raw: ArrayLike<number>[], plotted: ArrayLike<number>[]): number {
  const n = raw[0]?.length ?? 0;
  let c = 0;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < raw.length; k++) {
      if (Number.isFinite(raw[k][i]) && !Number.isFinite(plotted[k][i])) {
        c++;
        break;
      }
    }
  }
  return c;
}

/** Finite min and max of `v` (null when none). */
export function finiteRange(v: ArrayLike<number>): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < v.length; i++) {
    const a = v[i];
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  return lo <= hi ? [lo, hi] : null;
}

const minus = (t: string) => t.replace('-', '−');

/** A value read off an axis (crosshair pills): thousands separators, 3 significant digits ("4,210", "2.41", "0.0123"). */
export function fmtAxis(v: number): string {
  if (!Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  if (a === 0) return '0';
  if (a >= 1e9 || a < 1e-4) return minus(v.toExponential(2));
  return minus(Number(v.toPrecision(3)).toLocaleString('en-US', { maximumFractionDigits: 8 }));
}

/** A cell's value (tooltips): integers in full ("1,532"), else as the axis reads it. */
export function fmtCell(v: number): string {
  if (Number.isFinite(v) && Number.isInteger(v) && Math.abs(v) < 1e15) return minus(v.toLocaleString('en-US'));
  return fmtAxis(v);
}
