// The mock backend's Genes plot tab: the numbers of sclab 0.5.0.dev58's expression_by_group and expression_trend (plus
// the 5-95% whiskers, the sampled cells, the 2D histogram and the Code view's text that sclab_web.rpc adds), computed on
// arrays. The same formulas as sclab (quantiles by linear interpolation as numpy, one Scott bandwidth for the violins,
// LOESS local linear with tricube weights and the pointwise band), so scripts/check-genes.mjs holds the mock against the
// real sclab number for number. Pure functions: the host (mock.ts) picks the gene's values, the columns and the cells.
import type { GenesBins, GenesByGroup, GenesGroup, GenesMiss, GenesTrend } from './protocol';

export const GENES_MIN_FIT = 50;

/** numpy.quantile (linear) of an ascending array. */
export function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  const pos = q * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, n - 1);
  const t = pos - lo;
  const d = sorted[hi] - sorted[lo];
  return t >= 0.5 ? sorted[hi] - d * (1 - t) : sorted[lo] + d * t; // numpy's lerp
}

const sortedCopy = (a: ArrayLike<number>): Float64Array => Float64Array.from(a).sort();

/** Statistics.NormalDist().inv_cdf (Acklam's rational approximation, then Newton steps: ~1e-13). */
export function normInv(p: number): number {
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  let x: number;
  if (p < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p > 1 - 0.02425) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else {
    const q = p - 0.5;
    const r = q * q;
    x = ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  // Newton steps on the normal CDF (erf by its Taylor series: |x| below ~4 here, accurate to ~1e-13)
  const erf = (z: number) => {
    let term = z;
    let sum = z;
    for (let k = 1; k < 80; k++) {
      term *= (-z * z) / k;
      sum += term / (2 * k + 1);
      if (Math.abs(term) < 1e-18) break;
    }
    return (2 / Math.sqrt(Math.PI)) * sum;
  };
  for (let it = 0; it < 4; it++) {
    const f = 0.5 * (1 + erf(x / Math.SQRT2)) - p;
    x -= f * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2);
  }
  return x;
}

/** A seeded generator (mulberry32) for the samples. */
function rng(seed: number): () => number {
  let s = (seed + 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `k` of `items` without replacement, ascending. */
function sample(items: number[], k: number, rand: () => number): number[] {
  if (k >= items.length) return items.slice();
  const a = items.slice();
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(rand() * (a.length - i));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, k).sort((x, y) => x - y);
}

/** numpy.linspace: start + i * step, the last one exactly `hi`. */
const linspace = (lo: number, hi: number, n: number): number[] => {
  if (n === 1) return [lo];
  const step = (hi - lo) / (n - 1);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? hi : lo + i * step));
};
const mean = (v: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i];
  return s / v.length;
};
const sd1 = (v: ArrayLike<number>) => {
  if (v.length < 2) return NaN;
  const m = mean(v);
  let s = 0;
  for (let i = 0; i < v.length; i++) s += (v[i] - m) ** 2;
  return Math.sqrt(s / (v.length - 1));
};
/** NaN and infinities as null (the JSON of the real backend). */
const fin = (x: number): number | null => (Number.isFinite(x) ? x : null);

// ---------------------------------------------------------------- by a category

export interface ByGroupInput {
  gene: string;
  groupby: string;
  layer: string;
  layerLabel: string;
  /** the gene's value in every cell */
  values: ArrayLike<number>;
  /** the group of every cell: an index in `categories`, -1 for missing */
  codes: ArrayLike<number>;
  categories: string[];
  /** the chosen cells (null: all) */
  keep: ArrayLike<number> | null;
  /** a selection's recorded form for the Code view (null: all cells) */
  selection?: Record<string, unknown> | null;
  nPoints?: number;
  exprThreshold?: number;
  nGrid?: number;
  seed?: number;
  /** Split by (sclab 0.5.0.dev62 split_by): the column's name, its code per cell (-1 missing) and categories */
  splitBy?: string | null;
  splitCodes?: ArrayLike<number> | null;
  splitCategories?: string[];
}

/** sclab's expression_by_group + the 5-95% whiskers + `points` (a sample shared evenly by the groups); null when no cell
 *  has a group (the host answers "No cells"). */
export function genesByGroup(inp: ByGroupInput): GenesByGroup | null {
  const { values: x, codes, categories, keep } = inp;
  const nGrid = inp.nGrid ?? 64;
  const thr = inp.exprThreshold ?? 0;
  const N = x.length;
  let nCells = 0;
  for (let i = 0; i < N; i++) if (!keep || keep[i]) nCells++;
  // with Split by: one unit per (group, split) pair with cells, group then split order; cells missing either label left out
  const sc = inp.splitBy && inp.splitCodes ? inp.splitCodes : null;
  const ns = sc ? (inp.splitCategories ?? []).length : 1;
  const cells: number[][] = Array.from({ length: categories.length * ns }, () => []);
  let lo = Infinity;
  let hi = -Infinity;
  const pooled: number[] = [];
  for (let i = 0; i < N; i++) {
    if (codes[i] < 0 || (keep && !keep[i]) || (sc && sc[i] < 0)) continue;
    cells[codes[i] * ns + (sc ? sc[i] : 0)].push(i);
    if (x[i] < lo) lo = x[i];
    if (x[i] > hi) hi = x[i];
    if (x[i] > thr) pooled.push(x[i]);
  }
  const used = cells.map((c, k) => k).filter((k) => cells[k].length);
  if (!used.length) return null;
  const grid = linspace(lo, hi, nGrid);
  const step = nGrid > 1 ? grid[1] - grid[0] : 0;
  const h = pooled.length > 1 ? sd1(pooled) * pooled.length ** -0.2 : NaN;
  const hKde = h > 0 ? h : step || 1;
  const cap = inp.nPoints && inp.nPoints > 0 ? Math.max(1, Math.floor(inp.nPoints / used.length)) : 0;
  const rand = rng(inp.seed ?? 0);
  const groups: GenesGroup[] = [];
  const density = new Float32Array(used.length * nGrid);
  const pg: number[] = [];
  const pc: number[] = [];
  used.forEach((k, gi) => {
    const idx = cells[k];
    const v = sortedCopy(idx.map((i) => x[i]));
    const expressing = idx.map((i) => x[i]).filter((a) => a > thr);
    const q1 = quantile(v, 0.25);
    const q3 = quantile(v, 0.75);
    const iqr = q3 - q1;
    const frac = expressing.length / idx.length;
    const d = new Array<number>(nGrid).fill(0);
    if (expressing.length && step > 0) {
      for (let g = 0; g < nGrid; g++) {
        let s = 0;
        for (const e of expressing) s += Math.exp(-0.5 * ((grid[g] - e) / hKde) ** 2);
        d[g] = s;
      }
      let area = 0;
      for (let g = 0; g < nGrid; g++) area += d[g];
      area = step * (area - (d[0] + d[nGrid - 1]) / 2);
      for (let g = 0; g < nGrid; g++) d[g] = area > 0 ? (d[g] * frac) / area : 0;
    }
    density.set(d, gi * nGrid);
    const cat = Math.floor(k / ns);
    groups.push({
      group: categories[cat],
      cat,
      n: idx.length,
      n_expressing: expressing.length,
      pct_expressing: 100 * frac,
      zero_fraction: 1 - frac,
      mean: mean(v),
      median: quantile(v, 0.5),
      q1,
      q3,
      whisker_low: v.find((a) => a >= q1 - 1.5 * iqr)!,
      whisker_high: [...v].reverse().find((a) => a <= q3 + 1.5 * iqr)!,
      p5: quantile(v, 0.05),
      p95: quantile(v, 0.95),
      min: v[0],
      max: v[v.length - 1],
      ...(sc ? { split: inp.splitCategories![k % ns], split_cat: k % ns } : {}),
    });
    if (cap) {
      for (const i of sample(idx, cap, rand)) {
        pg.push(gi);
        pc.push(i);
      }
    }
  });
  const n = groups.reduce((a, g) => a + g.n, 0);
  const out: GenesByGroup = {
    state: 'ok',
    gene: inp.gene,
    groupby: inp.groupby,
    layer: inp.layer,
    layer_label: inp.layerLabel,
    cells: keep ? 'selection' : 'all',
    categories,
    groups,
    split_by: sc ? inp.splitBy! : null,
    splits: sc ? inp.splitCategories!.filter((c, j) => groups.some((g) => g.split_cat === j)) : null,
    split_colors: null,
    bandwidth: fin(h),
    expr_threshold: thr,
    n,
    n_cells: nCells,
    n_dropped: nCells - n,
    value_range: [grid[0], grid[nGrid - 1]],
    n_grid: nGrid,
    points: cap ? { n: pc.length, per_group: cap } : null,
    code: '',
    seconds: 0,
    grid: Float32Array.from(grid),
    density,
  };
  if (cap) {
    out.points_group = Uint16Array.from(pg);
    out.points_cell = Uint32Array.from(pc);
    out.points_value = Float32Array.from(pc, (i) => x[i]);
  }
  const sel = keep ? (inp.selection ?? null) : null;
  out.code = byGroupCode(inp.gene, inp.groupby, inp.layer, inp.layerLabel, sel, sc ? inp.splitBy! : null, thr);
  return out;
}

// ---------------------------------------------------------------- along a number

export interface TrendInput {
  gene: string;
  xKey: string;
  layer: string;
  layerLabel: string;
  values: ArrayLike<number>;
  /** x of every cell (NaN or infinite: left out) */
  x: ArrayLike<number>;
  keep: ArrayLike<number> | null;
  selection?: Record<string, unknown> | null;
  bins?: number;
  binning?: 'quantile' | 'width';
  fit?: 'loess' | 'spline' | null;
  frac?: number;
  /** spline: higher, rougher (sclab's default 1) */
  roughness?: number;
  /** x cyclic with this period (spline only) */
  period?: number | null;
  ci?: number;
  nPoints?: number;
  hist?: [number, number] | null;
  xLog?: boolean;
  exprThreshold?: number;
  nGrid?: number;
  seed?: number;
}

/** first index of the ascending `xs` with xs[i] >= v */
function lowerBound(xs: Float64Array, v: number): number {
  let i = 0;
  let top = xs.length;
  while (i < top) {
    const m = (i + top) >> 1;
    if (xs[m] < v) i = m + 1;
    else top = m;
  }
  return i;
}

/** sclab's _local_linear: LOESS at each of `x0` (tricube weights over the k nearest of the ascending `xs`): the fit,
 *  sum(l_i^2) and the weight a cell at x0 itself gets. Ties (sclab 0.5.0.dev60): fewer than 2 distinct x with a positive
 *  weight: h grows to the next distinct distance, over all the cells; one distinct x: the mean of all cells. */
function localLinear(xs: Float64Array, ys: Float64Array, x0: number[], k: number) {
  const n = xs.length;
  const fit = new Array<number>(x0.length);
  const sumL2 = new Array<number>(x0.length);
  const selfL = new Array<number>(x0.length);
  if (xs[0] === xs[n - 1]) {
    let m = 0;
    for (let t = 0; t < n; t++) m += ys[t];
    return { fit: x0.map(() => m / n), sumL2: x0.map(() => 1 / n), selfL: x0.map(() => 1 / n) };
  }
  const ux: number[] = [];
  for (let t = 0; t < n; t++) if (t === 0 || xs[t] !== xs[t - 1]) ux.push(xs[t]);
  x0.forEach((x, j) => {
    // the k nearest form the window xs[a:a+k]: the least a whose window is not farther on the right than on the left
    const i = lowerBound(xs, x);
    let lo = Math.max(0, i - k);
    let hi = Math.min(i, n - k);
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (x - xs[mid] > xs[Math.min(mid + k, n - 1)] - x) lo = mid + 1;
      else hi = mid;
    }
    let c = lo;
    let e = lo + k;
    let h = Math.max(x - xs[c], xs[e - 1] - x);
    const weights = (): Float64Array => {
      const w = new Float64Array(e - c);
      for (let t = 0; t < e - c; t++) {
        const d = xs[c + t] - x;
        let u = h > 0 ? Math.abs(d) / h : d !== 0 ? 1 : 0;
        u = Math.max(1 - u * u * u, 0);
        w[t] = u * u * u;
      }
      return w;
    };
    let w = weights();
    let first = NaN;
    let last = NaN;
    for (let t = 0; t < w.length; t++) {
      if (w[t] > 0) {
        if (Number.isNaN(first)) first = xs[c + t];
        last = xs[c + t];
      }
    }
    if (Number.isNaN(first) || first === last) {
      // the shortest h with 2+ distinct x strictly inside it, over all the cells
      const ds = ux.map((v) => Math.abs(v - x)).sort((p, q) => p - q);
      const bigger = ds.find((v) => v > ds[1]);
      h = bigger !== undefined ? bigger : 2 * ds[ds.length - 1];
      c = lowerBound(xs, x - h);
      e = lowerBound(xs, x + h);
      w = weights();
    }
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    for (let t = 0; t < w.length; t++) {
      const d = xs[c + t] - x;
      s0 += w[t];
      s1 += w[t] * d;
      s2 += w[t] * d * d;
    }
    const det = s0 * s2 - s1 * s1;
    const l = new Float64Array(w.length);
    if (det > 1e-12 * s0 * s2) {
      for (let t = 0; t < w.length; t++) l[t] = (w[t] * (s2 - s1 * (xs[c + t] - x))) / det;
      selfL[j] = s2 / det;
    } else {
      for (let t = 0; t < w.length; t++) l[t] = w[t] / s0;
      selfL[j] = 1 / s0;
    }
    let f = 0;
    let sl = 0;
    for (let t = 0; t < w.length; t++) {
      f += l[t] * ys[c + t];
      sl += l[t] * l[t];
    }
    fit[j] = f;
    sumL2[j] = sl;
  });
  return { fit, sumL2, selfL };
}

/** first index of the ascending `xs` with xs[i] > v */
function upperBound(xs: Float64Array, v: number): number {
  let i = 0;
  let top = xs.length;
  while (i < top) {
    const m = (i + top) >> 1;
    if (xs[m] <= v) i = m + 1;
    else top = m;
  }
  return i;
}

/** cellflow's choose_grid_size on the ascending `xs`: the largest of 1024, 512, ... 2 equal intervals over [lo, hi] with
 *  no empty one (both ends closed); 1 when none (sclab's spline then refuses: under 4). */
function chooseGridSize(xs: Float64Array, lo: number, hi: number): number {
  if (!(hi > lo)) return 1;
  for (let g = 1024; g >= 2; g >>= 1) {
    const e = linspace(lo, hi, g + 1);
    let empty = false;
    for (let j = 0; j < g && !empty; j++) empty = upperBound(xs, e[j + 1]) - lowerBound(xs, e[j]) <= 0;
    if (!empty) return g;
  }
  return 1;
}

/** Solves (I + lam D'D) z = m (D: second differences; a symmetric pentadiagonal system, banded Cholesky). */
function whittaker(m: number[], lam: number): number[] {
  const M = m.length;
  const b0 = new Float64Array(M).fill(1);
  const b1 = new Float64Array(M); // A[i][i-1]
  const b2 = new Float64Array(M); // A[i][i-2]
  for (let k = 0; k + 2 < M; k++) {
    const d = [1, -2, 1];
    for (let a = 0; a < 3; a++) {
      b0[k + a] += lam * d[a] * d[a];
      for (let c = 0; c < a; c++) (a - c === 1 ? b1 : b2)[k + a] += lam * d[a] * d[c];
    }
  }
  const l0 = new Float64Array(M);
  const l1 = new Float64Array(M);
  const l2 = new Float64Array(M);
  for (let i = 0; i < M; i++) {
    if (i >= 2) l2[i] = b2[i] / l0[i - 2];
    if (i >= 1) l1[i] = (b1[i] - (i >= 2 ? l2[i] * l1[i - 1] : 0)) / l0[i - 1];
    l0[i] = Math.sqrt(b0[i] - l1[i] * l1[i] - l2[i] * l2[i]);
  }
  const w = new Float64Array(M);
  for (let i = 0; i < M; i++) w[i] = (m[i] - (i >= 1 ? l1[i] * w[i - 1] : 0) - (i >= 2 ? l2[i] * w[i - 2] : 0)) / l0[i];
  const z = new Array<number>(M);
  for (let i = M - 1; i >= 0; i--) z[i] = (w[i] - (i + 1 < M ? l1[i + 1] * z[i + 1] : 0) - (i + 2 < M ? l2[i + 2] * z[i + 2] : 0)) / l0[i];
  return z;
}

/** A stand-in for sclab's fit="spline" (cellflow's NDBSpline and a bootstrap band), on the ascending `xs`: the same grid
 *  (choose_grid_size), the same window means (each grid point: the cells within one grid step, wrapping with a period),
 *  then a discrete smoothing (Whittaker, the spline's lam on x rescaled to [0, 1]) instead of the cubic smoothing spline,
 *  and the band z * the sd of the windows' sem (pooled for a window of one cell or sd 0) through that smoothing instead
 *  of the bootstrap of the same noise. The same shape as the real answer, close but not equal numbers (the curve within
 *  ~1e-3 of the real one); null when there is no grid of 4+ intervals (sclab: ValueError). */
function splineFit(xs: Float64Array, ys: Float64Array, lo: number, hi: number, period: number | null, roughness: number, ci: number, nGrid: number) {
  const G = chooseGridSize(xs, lo, hi);
  if (G < 4) return null;
  const step = (hi - lo) / G;
  const nodes = linspace(lo, hi, G + 1);
  const shifts = period != null ? [0, period, -period] : [0];
  const cnt = new Array<number>(G + 1).fill(0);
  const s1 = new Array<number>(G + 1).fill(0);
  const s2 = new Array<number>(G + 1).fill(0);
  nodes.forEach((v, j) => {
    for (const sh of shifts) {
      const a = lowerBound(xs, v - step + sh);
      const b = upperBound(xs, v + step + sh);
      for (let i = a; i < b; i++) {
        cnt[j]++;
        s1[j] += ys[i];
        s2[j] += ys[i] * ys[i];
      }
    }
  });
  const mu = s1.map((s, j) => s / cnt[j]);
  const lam = 1 / G / 10 ** roughness;
  const lamD = lam * G ** 3; // the penalty of f'' on spacing 1 / G, as sums of squared second differences
  let z: number[];
  if (period != null) {
    const one = mu.slice(0, G); // the cycle once (the last node is the first)
    const zz = whittaker([...one, ...one, ...one], lamD);
    z = [...zz.slice(G, 2 * G), zz[2 * G]];
  } else z = whittaker(mu, lamD);
  const v = mu.map((m, j) => (Math.max(s2[j] / cnt[j] - m * m, 0) * cnt[j]) / Math.max(cnt[j] - 1, 1));
  let num = 0;
  let den = 0;
  cnt.forEach((c, j) => {
    if (c > 1) {
      num += (c - 1) * v[j];
      den += c - 1;
    }
  });
  const pooled = den > 0 ? Math.sqrt(num / den) : NaN;
  const sem = v.map((vj, j) => (cnt[j] < 2 || vj === 0 ? pooled : Math.sqrt(vj)) / Math.sqrt(cnt[j]));
  // the smoothed noise's sd at each node (what the bootstrap's refits spread by): sum_i S[k][i]^2 sem_i^2, S the smoother
  const varZ = new Array<number>(G + 1).fill(0);
  const M = period != null ? 3 * G : G + 1;
  for (let i = 0; i < (period != null ? G : G + 1); i++) {
    const e = new Array<number>(M).fill(0);
    if (period != null) for (let c = 0; c < 3; c++) e[i + c * G] = 1;
    else e[i] = 1;
    const col = whittaker(e, lamD);
    for (let k = 0; k <= G; k++) varZ[k] += col[period != null ? G + k : k] ** 2 * sem[i] ** 2;
  }
  const sdZ = varZ.map(Math.sqrt);
  const zq = normInv((1 + ci) / 2);
  const grid = linspace(lo, hi, nGrid);
  const at = (arr: number[], g: number) => {
    const p = Math.min(G, Math.max(0, (g - lo) / step));
    const i = Math.min(G - 1, Math.floor(p));
    return arr[i] + (arr[i + 1] - arr[i]) * (p - i);
  };
  const yv = grid.map((g) => at(z, g));
  const half = grid.map((g) => zq * at(sdZ, g));
  return {
    x: grid,
    y: yv.map(fin),
    lo: yv.map((a, j) => fin(a - half[j])),
    hi: yv.map((a, j) => fin(a + half[j])),
    roughness,
    grid_size: G,
    lam,
  };
}

/** A fit sclab refuses, as the real backend's miss (reason `fit`). */
function fitMiss(gene: string, xKey: string, message: string, why: string | null): GenesMiss {
  return { state: 'miss', reason: 'fit', message, why, gene, x_key: xKey };
}

/** sclab's expression_trend + the sampled cells and the 2D histogram; null when no cell has a finite x; a miss (reason
 *  `fit`) for a fit sclab refuses (LOESS with a period, a spline without a grid). The spline is a stand-in (splineFit). */
export function genesTrend(inp: TrendInput): GenesTrend | GenesMiss | null {
  const { values: y, keep } = inp;
  const nBins = inp.bins ?? 20;
  const binning = inp.binning ?? 'quantile';
  const thr = inp.exprThreshold ?? 0;
  const nGrid = inp.nGrid ?? 100;
  const period = inp.period ?? null;
  if (period != null && (inp.fit === 'loess' || !(period > 0)))
    return period > 0 ? fitMiss(inp.gene, inp.xKey, 'LOESS is not periodic', 'use the spline') : fitMiss(inp.gene, inp.xKey, 'Period must be above 0', null);
  // as sclab: x modulo the period, in [0, period)
  const x =
    period == null
      ? inp.x
      : Float64Array.from(inp.x, (v) => {
          const r = ((v % period) + period) % period;
          return r >= period ? 0 : r;
        });
  const N = y.length;
  let nCells = 0;
  let nDropped = 0;
  const idx: number[] = [];
  for (let i = 0; i < N; i++) {
    if (keep && !keep[i]) continue;
    nCells++;
    if (Number.isFinite(x[i])) idx.push(i);
    else nDropped++;
  }
  if (!idx.length) return null;
  idx.sort((a, b) => x[a] - x[b] || a - b);
  const n = idx.length;
  const xs = Float64Array.from(idx, (i) => x[i]);
  const ys = Float64Array.from(idx, (i) => y[i]);
  const [lo, hi] = period != null ? [0, period] : [xs[0], xs[n - 1]];
  let edges: number[];
  if (binning === 'quantile') {
    edges = [...new Set(linspace(0, 1, nBins + 1).map((q) => quantile(xs, q)))];
    if (period != null) edges = [...new Set([0, ...edges.slice(1, -1), period])];
  } else edges = linspace(lo, hi, nBins + 1);
  if (edges.length < 2) edges = [edges[0], edges[0]];
  const bounds = edges.slice(1, -1).map((e) => {
    let a = 0;
    let b = n;
    while (a < b) {
      const m = (a + b) >> 1;
      if (xs[m] < e) a = m + 1;
      else b = m;
    }
    return a;
  });
  const bins: GenesBins = { left: [], right: [], center: [], n: [], mean: [], sd: [], sem: [], q1: [], median: [], q3: [], pct_expressing: [] };
  const cuts = [0, ...bounds, n];
  for (let b = 0; b < edges.length - 1; b++) {
    const v = ys.slice(cuts[b], cuts[b + 1]);
    if (!v.length) continue;
    const s = sd1(v);
    const sv = v.slice().sort();
    bins.left.push(edges[b]);
    bins.right.push(edges[b + 1]);
    bins.center.push((edges[b] + edges[b + 1]) / 2);
    bins.n.push(v.length);
    bins.mean.push(mean(v));
    bins.sd.push(fin(s));
    bins.sem.push(fin(s / Math.sqrt(v.length)));
    bins.q1.push(quantile(sv, 0.25));
    bins.median.push(quantile(sv, 0.5));
    bins.q3.push(quantile(sv, 0.75));
    bins.pct_expressing.push((100 * v.filter((a) => a > thr).length) / v.length);
  }
  let fit: GenesTrend['fit'] = null;
  let fitNote: string | null = null;
  if (inp.fit && n < GENES_MIN_FIT) fitNote = `Fit needs ${GENES_MIN_FIT}+ cells`;
  else if (inp.fit === 'spline') {
    fit = splineFit(xs, ys, lo, hi, period, inp.roughness ?? 1, inp.ci ?? 0.95, nGrid);
    // the data are fine, only the fit is refused: points and bins stay, the message is a note (not a miss)
    if (!fit) fitNote = period != null ? 'No spline fit · too few distinct x values, or gaps' : 'No spline fit · too few distinct x values, or gaps · use LOESS';
  } else if (inp.fit === 'loess') {
    {
      const k = Math.min(n, Math.max(2, Math.ceil((inp.frac ?? 0.3) * n)));
      const grid = linspace(xs[0], xs[n - 1], nGrid);
      const { fit: yhat, sumL2 } = localLinear(xs, ys, grid, k);
      const at = [...new Set(linspace(0, n - 1, Math.min(n, 500)).map((a) => Math.round(a)))];
      const near = localLinear(xs, ys, at.map((i) => xs[i]), k);
      let dof = 0;
      let rss = 0;
      at.forEach((i, j) => {
        dof += 1 - 2 * near.selfL[j] + near.sumL2[j];
        rss += (ys[i] - near.fit[j]) ** 2;
      });
      const sigma = dof > 0 ? Math.sqrt(rss / dof) : NaN;
      const z = normInv((1 + (inp.ci ?? 0.95)) / 2);
      const half = sumL2.map((s) => z * sigma * Math.sqrt(s));
      fit = { x: grid, y: yhat.map(fin), lo: yhat.map((v, j) => fin(v - half[j])), hi: yhat.map((v, j) => fin(v + half[j])) };
    }
  }
  const out: GenesTrend = {
    state: 'ok',
    gene: inp.gene,
    x_key: inp.xKey,
    layer: inp.layer,
    layer_label: inp.layerLabel,
    cells: keep ? 'selection' : 'all',
    n,
    n_cells: nCells,
    n_dropped: nDropped,
    binning,
    expr_threshold: thr,
    bins,
    fit,
    fit_note: fitNote,
    period,
    x_range: [lo, hi],
    y_range: [ys.reduce((a, b) => Math.min(a, b), Infinity), ys.reduce((a, b) => Math.max(a, b), -Infinity)],
    points: null,
    hist: null,
    code: '',
    seconds: 0,
  };
  if (inp.nPoints && inp.nPoints > 0) {
    const pick = sample(Array.from({ length: n }, (_, i) => i), inp.nPoints, rng(inp.seed ?? 0));
    out.points_x = Float32Array.from(pick, (i) => xs[i]);
    out.points_y = Float32Array.from(pick, (i) => ys[i]);
    out.points = { n: pick.length };
  }
  if (inp.hist) {
    const [nx, ny] = inp.hist;
    const [x0, x1] = out.x_range;
    const [y0, y1] = out.y_range;
    const log = !!inp.xLog && x0 > 0 && period == null;
    const xe = x1 > x0 ? (log ? Array.from({ length: nx + 1 }, (_, i) => Math.exp(Math.log(x0) + ((Math.log(x1) - Math.log(x0)) * i) / nx)) : linspace(x0, x1, nx + 1)) : linspace(x0 - 0.5, x1 + 0.5, nx + 1);
    const ye = y1 > y0 ? linspace(y0, y1, ny + 1) : linspace(y0 - 0.5, y1 + 0.5, ny + 1);
    if (log) {
      xe[0] = x0;
      xe[nx] = x1;
    }
    const find = (e: number[], v: number) => {
      let a = 0;
      let b = e.length - 1;
      while (b - a > 1) {
        const m = (a + b) >> 1;
        if (v >= e[m]) a = m;
        else b = m;
      }
      return a;
    };
    const counts = new Uint32Array(nx * ny);
    for (let i = 0; i < n; i++) counts[find(xe, xs[i]) * ny + find(ye, ys[i])]++;
    out.hist_counts = counts;
    out.hist = { nx, ny, x_edges: xe, y_edges: ye, max: counts.reduce((a, b) => Math.max(a, b), 0), x_log: log };
  }
  const sel = keep ? (inp.selection ?? null) : null;
  out.code = trendCode(inp.gene, inp.xKey, inp.layer, inp.layerLabel, sel, nBins, binning, fit ? (inp.fit ?? 'loess') : null, inp.frac ?? 0.3, inp.roughness ?? 1,
    inp.seed ?? 0, period, inp.ci ?? 0.95, thr);
  return out;
}

// ---------------------------------------------------------------- the Code view's text (as sclab_web.rpc writes it)

/** genes.by_group's code (rpc _by_group_code): sclab's call and a plotly figure; with `nPoints` a strip of the sample. */
export function byGroupCode(
  gene: string,
  groupby: string,
  layer: string,
  layerLabel: string,
  sel: Record<string, unknown> | null,
  splitBy: string | null,
  thr = 0,
  nPoints = 0,
): string {
  const q = JSON.stringify;
  const name = splitBy ? `f'{g["group"]} · {g["split"]}'` : 'g["group"]';
  const L = codeHead(`${gene} by ${groupby}${splitBy ? ` × ${splitBy}` : ''}`, layerLabel, sel);
  const extra: [string, string][] = [
    ...(splitBy ? [['split_by', pyStr(splitBy)] as [string, string]] : []),
    ...(thr ? [['expr_threshold', pyNum(thr)] as [string, string]] : []),
    ...(nPoints ? [['n_points', String(Math.round(nPoints))] as [string, string]] : []),
  ];
  L.push(
    `s = sclab.tools.expression_by_group(adata, ${q(gene)}, ${q(groupby)}, ${args(layer, sel, extra)})`,
    '# s["groups"]: per group n, pct_expressing (0-100), mean, median, q1, q3, whisker_low, whisker_high (all cells, zeros included);',
    nPoints ? '# points: a sample of the cells (index, value)' : '# grid and density: the violin of the expressing cells (its area is the fraction expressing)',
    '',
    'fig = go.Figure()',
  );
  if (nPoints)
    L.push(
      'for g in s["groups"]:',
      `    fig.add_box(y=g["points"]["value"], name=${name}, boxpoints="all", jitter=0.6, fillcolor="rgba(0,0,0,0)", line_width=0)`,
      `fig.update_layout(template="simple_white", height=600, yaxis_title=${pyStr(`${gene} · ${layerLabel}`)})`,
    );
  else
    L.push(
      'top = max(max(g["density"]) for g in s["groups"]) or 1',
      'for i, g in enumerate(s["groups"]):',
      '    half = 0.45 * np.asarray(g["density"]) / top',
      `    fig.add_scatter(x=np.r_[i - half, (i + half)[::-1]], y=np.r_[g["grid"], g["grid"][::-1]], fill="toself", mode="lines", name=${name})`,
      `fig.update_layout(template="simple_white", height=600, yaxis_title=${pyStr(`${gene} · ${layerLabel}`)},`,
      '                  xaxis=dict(tickvals=list(range(len(s["groups"]))), ticktext=[g["group"] for g in s["groups"]]))',
    );
  L.push('fig');
  return L.join('\n') + '\n';
}

/** genes.trend's code (rpc _trend_code): sclab's call with the fit (LOESS: frac; spline: roughness, seed) and the period. */
export function trendCode(
  gene: string,
  xKey: string,
  layer: string,
  layerLabel: string,
  sel: Record<string, unknown> | null,
  nBins: number,
  binning: string,
  fit: 'loess' | 'spline' | null,
  frac = 0.3,
  roughness = 1,
  seed = 0,
  period: number | null = null,
  ci = 0.95,
  thr = 0,
): string {
  const q = JSON.stringify;
  const opts: [string, string][] = [
    ['bins', String(nBins)],
    ['binning', pyStr(binning)],
  ];
  if (fit === 'loess') opts.push(['fit', pyStr('loess')], ['frac', pyNum(frac)]);
  else if (fit) opts.push(['fit', pyStr('spline')], ['roughness', pyNum(roughness)], ['seed', String(Math.round(seed))]);
  if (period != null) opts.push(['period', pyNum(period)]);
  if (thr) opts.push(['expr_threshold', pyNum(thr)]);
  const L = codeHead(`${gene} along ${xKey}`, layerLabel, sel);
  L.push(
    `s = sclab.tools.expression_trend(adata, ${q(gene)}, ${q(xKey)}, ${args(layer, sel, opts)})`,
    '# s["bins"]: a DataFrame with n, mean, sd, sem, q1, median, q3, pct_expressing (0-100) per bin' + (fit ? '; s["fit"]: x, y, lo, hi' : ''),
    '',
    'fig = go.Figure()',
    'b = s["bins"]',
    'fig.add_scatter(x=b["center"], y=b["mean"], mode="markers", name="Bin mean", error_y=dict(type="data", symmetric=False, array=b["q3"] - b["mean"], arrayminus=b["mean"] - b["q1"]))',
  );
  if (fit) {
    L.push(
      `fig.add_scatter(x=s["fit"]["x"], y=s["fit"]["y"], mode="lines", name="${fit === 'loess' ? 'LOESS' : 'Spline'}")`,
      `fig.add_scatter(x=s["fit"]["x"] + s["fit"]["x"][::-1], y=s["fit"]["hi"] + s["fit"]["lo"][::-1], fill="toself", mode="none", name="${Math.round(100 * ci)}% band")`,
    );
  }
  L.push(`fig.update_layout(template="simple_white", height=600, xaxis_title=${q(xKey)}, yaxis_title=${pyStr(`${gene} · ${layerLabel}`)})`, 'fig');
  return L.join('\n') + '\n';
}


/** Python's repr of a float or int (1.0, 0.3, 2). */
function pyNum(v: number): string {
  return Number.isInteger(v) ? v.toFixed(1) : String(v);
}
/** a string as json.dumps writes it (non-ASCII escaped) */
function pyStr(s: string): string {
  return JSON.stringify(s).replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
function args(layer: string, selection: Record<string, unknown> | null, opts: [string, string][]): string {
  return [`layer=${pyStr(layer)}`, ...(selection ? ['mask=mask'] : []), ...opts.map(([k, v]) => `${k}=${v}`)].join(', ');
}
function codeHead(name: string, layerLabel: string, selection: Record<string, unknown> | null): string[] {
  const L = [`# ${name} · ${layerLabel}`, "# adata: this dataset's AnnData", 'import numpy as np', 'import sclab', 'import plotly.graph_objects as go', ''];
  if (selection) L.push('# Cells: the selection', ...maskLines(selection), '');
  return L;
}
/** sclab's _mask_lines for the filters of a selection (a shape or a stored mask: a line that says so); a "not" as
 *  `~(...)`. */
function maskLines(sel: Record<string, unknown>): string[] {
  const terms = maskTerms(sel);
  return terms.length ? [`mask = ${terms[0]}`, ...terms.slice(1).map((t) => `mask &= ${t}`)] : [];
}
function maskTerms(sel: Record<string, unknown>, negated = false): string[] {
  const lit = (v: unknown): string => (typeof v === 'string' ? pyStr(v) : Array.isArray(v) ? `[${v.map(lit).join(', ')}]` : typeof v === 'boolean' ? (v ? 'True' : 'False') : Number.isInteger(v) ? String(v) : String(v));
  let terms: string[] = [];
  for (const [col, f] of Object.entries((sel.filters ?? {}) as Record<string, Record<string, unknown>>)) {
    const o = `adata.obs[${pyStr(col)}]`;
    if ('between' in f) terms.push(`${o}.between(${(f.between as unknown[]).map(lit).join(', ')})`);
    else if ('isin' in f) terms.push(`${o}.isin(${lit(f.isin)})${f.na ? ` | ${o}.isna()` : ''}`);
    else if ('isna' in f) terms.push(`${o}.isna()`);
    else if ('notna' in f) terms.push(`${o}.notna()`);
    else if ('not_in' in f) terms.push(`~${o}.isin(${lit(f.not_in)})`);
    else if ('ge' in f) terms.push(`${o} >= ${lit(f.ge)}`);
    else if ('le' in f) terms.push(`${o} <= ${lit(f.le)}`);
  }
  if (negated) terms = terms.map((t) => `(${t}).to_numpy(dtype=bool, na_value=False)`);
  if (sel.shape) terms.push('shape  # the lasso or box: see the Select tab');
  if (sel.mask) terms.push('stored_mask  # cells picked in the dashboard');
  if (sel.not) {
    const inner = maskTerms(sel.not as Record<string, unknown>, true);
    const body = inner.length > 1 ? inner.map((t) => `(${t})`).join('\n& ') : inner[0];
    terms.push(`~(\n${body.replace(/^/gm, '    ')}\n)`);
  }
  return terms;
}
