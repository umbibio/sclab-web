// The numbers of the 1D plot (Plot.dc.html, dims '1D'): one variable as a histogram or a density, or grouped by a
// categorical column as violins or strips. Pure functions on typed arrays, no DOM (only scale.ts), so they run (and
// are tested) anywhere: scripts/test-plot-math.mjs.
//
// Sizes: everything is one pass over the values (or a sort per group for the quartiles); densities are binned
// Gaussian KDEs (values binned linearly onto the grid, then one convolution), so 10^6 cells cost a few ms.
import { inv, type AxisScale } from './scale.ts';

/** The finite values of `v`, sorted (strided down to at most `sample` of them). */
export function finiteSorted(v: ArrayLike<number>, sample = Infinity): Float64Array {
  const step = Math.max(1, Math.ceil(v.length / sample));
  const out = new Float64Array(Math.ceil(v.length / step));
  let m = 0;
  for (let i = 0; i < v.length; i += step) {
    const a = v[i];
    if (Number.isFinite(a)) out[m++] = a;
  }
  return out.subarray(0, m).sort();
}

/** Quantile `q` (0–1) of sorted values, interpolated; NaN when empty. */
export function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (!n) return NaN;
  const p = Math.min(1, Math.max(0, q)) * (n - 1);
  const i = Math.floor(p);
  const j = Math.min(n - 1, i + 1);
  return sorted[i] + (sorted[j] - sorted[i]) * (p - i);
}

/** Finite min and max (null when none). */
export function extent(v: ArrayLike<number>): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < v.length; i++) {
    const a = v[i];
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  return lo <= hi ? [lo, hi] : null;
}

/** The value axis of a range: 2% air on both ends; a constant variable gets ±0.5. */
export function padRange(r: [number, number]): [number, number] {
  let [lo, hi] = r;
  if (hi - lo < 1e-9) {
    lo -= 0.5;
    hi += 0.5;
  }
  const pad = (hi - lo) * 0.02;
  return [lo - pad, hi + pad];
}

/** Histogram bins for "auto": Freedman–Diaconis on the finite values, 10–80 bins (√n when the IQR is 0). */
export function autoBins(v: ArrayLike<number>): number {
  const s = finiteSorted(v, 60000);
  const n = countFinite(v);
  if (!s.length) return 10;
  const iqr = quantile(s, 0.75) - quantile(s, 0.25);
  const span = s[s.length - 1] - s[0];
  const nb = iqr > 0 && span > 0 ? Math.round(span / ((2 * iqr) / Math.cbrt(n))) : Math.round(Math.sqrt(n));
  return Math.max(10, Math.min(80, nb || 10));
}

export function countFinite(v: ArrayLike<number>): number {
  let n = 0;
  for (let i = 0; i < v.length; i++) if (Number.isFinite(v[i])) n++;
  return n;
}

export interface Histogram {
  /** cells per bin */
  counts: Float64Array;
  /** cells per bin inside the selected range (null without one) */
  sel: Float64Array | null;
  lo: number;
  hi: number;
}

/** `nb` equal bins over [lo, hi] (values outside or not finite are left out); `range` counts its cells per bin too, or
 *  `cells` (1 = selected) the selected ones. */
export function histogram(v: ArrayLike<number>, lo: number, hi: number, nb: number, range: [number, number] | null = null, cells: Uint8Array | null = null): Histogram {
  const counts = new Float64Array(nb);
  const sel = range || cells ? new Float64Array(nb) : null;
  const k = nb / (hi - lo);
  for (let i = 0; i < v.length; i++) {
    const a = v[i];
    if (!(a >= lo && a <= hi)) continue;
    const b = Math.min(nb - 1, Math.floor((a - lo) * k));
    counts[b]++;
    if (sel && (cells ? cells[i] : a >= range![0] && a <= range![1])) sel[b]++;
  }
  return { counts, sel, lo, hi };
}

/** Silverman's rule of thumb on (at most 60,000 of) the finite values; `span / 40` when it gives nothing. */
export function silverman(v: ArrayLike<number>): number {
  const s = finiteSorted(v, 60000);
  const n = s.length;
  if (n < 2) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += s[i];
  mean /= n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (s[i] - mean) ** 2;
  const sd = Math.sqrt(ss / n);
  const iqr = quantile(s, 0.75) - quantile(s, 0.25);
  const spread = Math.min(sd, iqr > 0 ? iqr / 1.34 : sd);
  const bw = 1.06 * spread * Math.pow(countFinite(v), -0.2);
  return bw > 0 ? bw : (s[n - 1] - s[0]) / 40;
}

export interface Density {
  /** the grid: `x[k] = lo + k * (hi - lo) / (g - 1)` */
  lo: number;
  hi: number;
  /** density at each grid point (integrates to the share of the values counted, ~1 for all of them) */
  y: Float64Array;
  /** the bandwidth used */
  bw: number;
  /** values counted */
  n: number;
}

/**
 * Gaussian KDE of the finite values of `v` (only indices in `idx` when given) on `g` points over [lo, hi]: the values are
 * binned linearly onto the grid, then convolved with the kernel (out to 4 bandwidths). `bw` 0 = Silverman. `scaleTo`:
 * divide by this count instead of the values counted (a subset's density as its share of the whole).
 */
export function kde(v: ArrayLike<number>, lo: number, hi: number, g = 200, bw = 0, idx: ArrayLike<number> | null = null, scaleTo = 0): Density {
  const y = new Float64Array(g);
  const w = new Float64Array(g);
  const dx = (hi - lo) / (g - 1);
  let n = 0;
  const add = (a: number) => {
    if (!Number.isFinite(a)) return;
    n++;
    const t = (a - lo) / dx;
    if (t < 0 || t > g - 1) return; // outside the grid: counted, not drawn
    const k = Math.min(g - 2, Math.floor(t));
    const f = t - k;
    w[k] += 1 - f;
    w[k + 1] += f;
  };
  if (idx) for (let j = 0; j < idx.length; j++) add(v[idx[j]]);
  else for (let i = 0; i < v.length; i++) add(v[i]);
  if (!bw) bw = silverman(idx ? Array.from(idx, (i) => v[i]) : v) || dx;
  if (!n || !(dx > 0)) return { lo, hi, y, bw, n };
  // a bandwidth under half a grid step would draw the bins: keep it at that
  const h = Math.max(bw, dx / 2);
  const L = Math.min(g - 1, Math.ceil((4 * h) / dx));
  const K = new Float64Array(L + 1);
  for (let j = 0; j <= L; j++) K[j] = Math.exp(-0.5 * ((j * dx) / h) ** 2);
  const c = 1 / ((scaleTo || n) * h * Math.sqrt(2 * Math.PI));
  for (let k = 0; k < g; k++) {
    if (!w[k]) continue;
    const a = Math.max(0, k - L);
    const b = Math.min(g - 1, k + L);
    for (let m = a; m <= b; m++) y[m] += w[k] * K[Math.abs(m - k)];
  }
  for (let k = 0; k < g; k++) y[k] *= c;
  return { lo, hi, y, bw: h, n };
}

// ---------------------------------------------------------------------------------------------- groups

export interface GroupStats {
  /** the category code */
  code: number;
  n: number;
  /** quantiles 5, 25, 50, 75, 95 % */
  q05: number;
  q25: number;
  q50: number;
  q75: number;
  q95: number;
  min: number;
  max: number;
  /** the violin: a density over [min, max] (its own bandwidth), peak 1 */
  shape: Float64Array;
  /** the bandwidth of `shape` and its peak before the division by it (the selected cells' shape reuses both) */
  bw: number;
  peak: number;
  /** cell indices of the group, in index order (strip points come from these) */
  idx: Uint32Array;
}

export const VIOLIN_GRID = 49;

/**
 * Per category (codes 0..nCats-1; `na` and other codes left out) of the finite values: count, quartiles, the violin
 * shape and the cell indices. Categories without cells are omitted.
 */
export function groupStats(v: ArrayLike<number>, codes: ArrayLike<number>, nCats: number): GroupStats[] {
  const n = Math.min(v.length, codes.length);
  const cnt = new Uint32Array(nCats + 1);
  for (let i = 0; i < n; i++) {
    const c = codes[i];
    if (c < nCats && Number.isFinite(v[i])) cnt[c + 1]++;
  }
  const start = new Uint32Array(nCats + 1);
  for (let c = 0; c < nCats; c++) start[c + 1] = start[c] + cnt[c + 1];
  const order = new Uint32Array(start[nCats]);
  const fill = start.slice();
  for (let i = 0; i < n; i++) {
    const c = codes[i];
    if (c < nCats && Number.isFinite(v[i])) order[fill[c]++] = i;
  }
  const out: GroupStats[] = [];
  for (let c = 0; c < nCats; c++) {
    const idx = order.subarray(start[c], start[c + 1]);
    if (!idx.length) continue;
    const vals = new Float64Array(idx.length);
    for (let j = 0; j < idx.length; j++) vals[j] = v[idx[j]];
    vals.sort();
    const min = vals[0];
    const max = vals[vals.length - 1];
    let shape: Float64Array;
    let bw = 0;
    let peak = 0;
    if (max > min) {
      const d = kde(vals, min, max, VIOLIN_GRID, silverman(vals));
      shape = d.y;
      bw = d.bw;
      for (const a of shape) if (a > peak) peak = a;
      if (peak > 0) for (let k = 0; k < shape.length; k++) shape[k] /= peak;
    } else shape = new Float64Array(VIOLIN_GRID).fill(1);
    out.push({
      code: c,
      n: idx.length,
      q05: quantile(vals, 0.05),
      q25: quantile(vals, 0.25),
      q50: quantile(vals, 0.5),
      q75: quantile(vals, 0.75),
      q95: quantile(vals, 0.95),
      min,
      max,
      shape,
      bw,
      peak,
      idx: idx.slice(),
    });
  }
  return out;
}

export interface GroupSelection {
  /** cells of the group (finite values) in the selection */
  n: number;
  /** the selected cells' violin on the group's grid, on the group's own scale: the width at each value is the selected
   *  share there (their density × n / group n over the group's peak; `shape` itself where all are selected) */
  shape: Float64Array;
}

/** The selected cells (`cells`, 1 = in) of group `g` as a violin on the group's own scale: same grid, same bandwidth,
 *  same peak, each selected cell counting 1 / (group n), so a group with 10 % selected draws a thin shape inside the
 *  group's and a group with none draws nothing. */
export function groupSelection(v: ArrayLike<number>, g: GroupStats, cells: ArrayLike<number>): GroupSelection {
  const sel: number[] = [];
  for (let j = 0; j < g.idx.length; j++) if (cells[g.idx[j]]) sel.push(g.idx[j]);
  const n = sel.length;
  if (!n) return { n, shape: new Float64Array(VIOLIN_GRID) };
  if (!(g.max > g.min)) return { n, shape: new Float64Array(VIOLIN_GRID).fill(n / g.n) };
  const y = kde(v, g.min, g.max, VIOLIN_GRID, g.bw, sel, g.n).y;
  if (g.peak > 0) for (let k = 0; k < y.length; k++) y[k] /= g.peak;
  return { n, shape: y };
}

/** A group label's tooltip: `base` ("Select leiden = 3"), plus " · 412 of 1,180 selected" once part of the group is in. */
export function groupTip(base: string, sel: { n: number; of: number } | null): string {
  return sel && sel.n > 0 ? `${base} · ${sel.n.toLocaleString('en-US')} of ${sel.of.toLocaleString('en-US')} selected` : base;
}

/** At most `max` of `idx`, evenly strided (strip points). */
export function stride(idx: Uint32Array, max: number): Uint32Array {
  if (idx.length <= max) return idx;
  const step = idx.length / max;
  const out = new Uint32Array(max);
  for (let j = 0; j < max; j++) out[j] = idx[Math.floor(j * step)];
  return out;
}

/** Each cell's place in a draw order (`order`: cells, first drawn first). */
export function drawRank(order: ArrayLike<number>): Uint32Array {
  const rank = new Uint32Array(order.length);
  for (let j = 0; j < order.length; j++) rank[order[j]] = j;
  return rank;
}

/** A group's strip points: at most `max` of `idx` (strided, as `stride`), sorted by `rank` (the 2D plot's draw order;
 *  null: index order). */
export function stripOrder(idx: Uint32Array, max: number, rank: ArrayLike<number> | null): Uint32Array {
  const p = stride(idx, max).slice();
  if (rank) p.sort((a, b) => rank[a] - rank[b]);
  return p;
}

/** A fixed jitter in [-0.5, 0.5) for cell `i` (the same on every redraw). */
export function jitter(i: number): number {
  let t = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
  t ^= t >>> 16;
  return (t >>> 0) / 4294967296 - 0.5;
}

// ---------------------------------------------------------------------------------------------- range selection

/** Cells with a value in [lo, hi]. */
export function countIn(v: ArrayLike<number>, lo: number, hi: number): number {
  let n = 0;
  for (let i = 0; i < v.length; i++) if (v[i] >= lo && v[i] <= hi) n++;
  return n;
}

const minus = (t: string) => (t.charAt(0) === '-' ? '−' + t.slice(1) : t);

/** A range end in the variable's own units (a scaled axis back to its values): "1,671", "−3.29", "0.25". `scale`: a
 *  boolean is Log (older callers). */
export function rangeText(v: number, scale: AxisScale | boolean): string {
  const s: AxisScale = scale === true ? 'log' : scale === false ? 'linear' : scale;
  if (s !== 'linear') {
    const u = inv(s, v);
    return minus(Math.abs(u) >= 10 ? Math.round(u).toLocaleString('en-US') : String(Number(u.toPrecision(3))));
  }
  return minus(Math.abs(v) >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(2));
}

/** "total_counts 1,671–4,649"; with a negative start "PC1 −3.29 to 7.41" (an en dash next to a minus misreads). */
export function rangeLabel(name: string, lo: number, hi: number, scale: AxisScale | boolean): string {
  const a = rangeText(lo, scale);
  return `${name} ${a}${a.startsWith('−') ? ' to ' : '–'}${rangeText(hi, scale)}`;
}
