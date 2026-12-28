// The gene plots' numbers in JavaScript (SPEC.md §2.3: Violins by group, Trend, Dot plot), as the app gets them from Python
// (src/py/sclab_web/rpc.py genes.by_group, genes.trend, result.dotplot over sclab.tools.expression_by_group,
// expression_trend and group_summary, sclab 0.5.0.dev102). The same statistics, ported line by line, so the app's
// drawing code (src/lib/plot/genesDraw.ts, dotFigure.ts) takes the result unchanged and "Explore in viewer" draws the
// same plot. Parity with sclab: scripts/test-embed-genes.mjs.
//
// Bounds: one pass over the cells per number, one sort per group (quartiles) and per Trend (x order). A violin's density
// is exact while its expressing cells x the grid are at most 2^20, else binned on at most 2^14 points and convolved
// with a kernel of at most 2^9 + 1 points (sclab's rule), so a group costs O(2^20) at most beyond its sort. The LOESS
// is 100 grid points + 500 cells, each a local line through ceil(0.3 n) neighbours. The callers bound the groups (and
// splits) and the genes (config.ts); byGroup and groupSummary check the groups again (bounds.ts). Pure, no DOM.
import type { DotPlotData, GenesByGroup, GenesGroup, GenesTrend } from '../lib/backend';
import { checkGroups } from './bounds';

/** A category column as the reader gives it: codes (-1, or ≥ categories.length, missing) and its categories. */
export interface Cats {
  codes: Int32Array;
  categories: string[];
}

const EXACT_KDE_MAX = 2 ** 20;
const SIGMA_CELLS = 500;
/** NormalDist().inv_cdf((1 + 0.95) / 2): the 95% band */
const Z95 = 1.959963984540054;
/** a fit needs this many cells (rpc.py _GENES_MIN_FIT, the app's MIN_FIT) */
export const MIN_FIT = 50;

// ---------------------------------------------------------------- numpy, as sclab calls it

/** numpy.linspace(a, b, n): i * step + a, the last exactly b. */
export function linspace(a: number, b: number, n: number): Float64Array {
  const out = new Float64Array(n);
  if (n === 1) {
    out[0] = a;
    return out;
  }
  const step = (b - a) / (n - 1);
  for (let i = 0; i < n; i++) out[i] = i * step + a;
  if (n > 1) out[n - 1] = b;
  return out;
}

/** numpy.quantile(v, q) of sorted values (method "linear", numpy ≥ 1.22's _lerp); NaN when empty. */
export function npQuantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (!n) return NaN;
  const vi = (n - 1) * q;
  if (vi >= n - 1) return sorted[n - 1];
  if (vi < 0) return sorted[0];
  const prev = Math.floor(vi);
  const g = vi - prev;
  const a = sorted[prev];
  const b = sorted[prev + 1];
  const d = b - a;
  return g >= 0.5 ? b - d * (1 - g) : a + d * g;
}

/** numpy.searchsorted(sorted, v, side="left"). */
function searchLeft(sorted: ArrayLike<number>, v: number, lo = 0, hi = sorted.length): number {
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** numpy.round (half to even). */
const roundEven = (v: number) => {
  const r = Math.round(v);
  return Math.abs(v % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
};

/** numpy.interp(x, xp, fp) for increasing xp. */
function interp(x: number, xp: Float64Array, fp: Float64Array): number {
  const n = xp.length;
  if (x <= xp[0]) return fp[0];
  if (x >= xp[n - 1]) return fp[n - 1];
  let j = searchLeft(xp, x) - 1;
  if (xp[j + 1] === x) return fp[j + 1];
  if (j < 0) j = 0;
  const slope = (fp[j + 1] - fp[j]) / (xp[j + 1] - xp[j]);
  return slope * (x - xp[j]) + fp[j];
}

const sortedCopy = (v: ArrayLike<number>) => Float64Array.from(v).sort();

function meanOf(v: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i];
  return s / v.length;
}

/** Sample standard deviation (ddof 1); NaN under 2 values. */
function sdOf(v: ArrayLike<number>): number {
  const n = v.length;
  if (n < 2) return NaN;
  const m = meanOf(v);
  let s = 0;
  for (let i = 0; i < n; i++) s += (v[i] - m) * (v[i] - m);
  return Math.sqrt(s / (n - 1));
}

/** sclab _kde: the Gaussian KDE of `v` on the uniform `grid` (unnormalized); binned above 2^20 cells x grid points. */
export function kde(v: ArrayLike<number>, grid: Float64Array, h: number): Float64Array {
  const g = grid.length;
  const out = new Float64Array(g);
  if (v.length * g <= EXACT_KDE_MAX) {
    for (let k = 0; k < g; k++) {
      let s = 0;
      const x = grid[k];
      for (let i = 0; i < v.length; i++) {
        const u = (x - v[i]) / h;
        s += Math.exp(-0.5 * u * u);
      }
      out[k] = s;
    }
    return out;
  }
  // linear binning on a fine grid (spacing <= h/4 when the 2^14 cap allows), convolved with the sampled kernel
  const lo = grid[0];
  const hi = grid[g - 1];
  const m = Math.trunc(Math.min(2 ** 14, Math.max(512, Math.ceil((4 * (hi - lo)) / h))));
  const d = (hi - lo) / m;
  const counts = new Float64Array(m + 1);
  for (let i = 0; i < v.length; i++) {
    const t = (v[i] - lo) / d;
    const j = Math.min(Math.trunc(t), m - 1);
    const w = t - j;
    counts[j] += 1 - w;
    counts[j + 1] += w;
  }
  const half = Math.trunc(Math.min(Math.ceil((4 * h) / d), m));
  const kernel = new Float64Array(2 * half + 1);
  for (let q = -half; q <= half; q++) {
    const u = (q * d) / h;
    kernel[q + half] = Math.exp(-0.5 * u * u);
  }
  // numpy.convolve(counts, kernel)[half : half + m + 1]
  const smooth = new Float64Array(m + 1);
  for (let s = 0; s <= m; s++) {
    let acc = 0;
    const j0 = Math.max(0, s - half);
    const j1 = Math.min(m, s + half);
    for (let j = j0; j <= j1; j++) acc += counts[j] * kernel[s + half - j];
    smooth[s] = acc;
  }
  const xp = new Float64Array(m + 1);
  for (let j = 0; j <= m; j++) xp[j] = lo + d * j;
  for (let k = 0; k < g; k++) out[k] = interp(grid[k], xp, smooth);
  return out;
}

// ---------------------------------------------------------------- Violins by group: genes.by_group

export interface ByGroupOptions {
  gene: string;
  groupby: string;
  split_by?: string | null;
  /** the layer read ('X' for X) and its caption name */
  layer: string;
  nGrid?: number;
  exprThreshold?: number;
}

/**
 * One gene by a category column (and a second one, Split by): rpc.py genes.by_group over sclab expression_by_group,
 * all cells, no sample. Cells with a missing group (or split) are left out (`n_dropped`).
 */
export function byGroup(values: ArrayLike<number>, group: Cats, split: Cats | null, o: ByGroupOptions): GenesByGroup {
  // the bounds (bounds.ts) before anything is allocated by groups: the caller checks them too, before reading a gene
  checkGroups(group, o.groupby, split, o.split_by ?? '');
  const t0 = performance.now();
  const nGrid = o.nGrid ?? 64;
  const thr = o.exprThreshold ?? 0;
  const n = values.length;
  const nCat = group.categories.length;
  const nSplit = split ? split.categories.length : 1;
  const comboOf = new Int32Array(n);
  let lo = Infinity;
  let hi = -Infinity;
  let nKept = 0;
  let pooledN = 0;
  let pooledSum = 0;
  for (let i = 0; i < n; i++) {
    const g = group.codes[i];
    const s = split ? split.codes[i] : 0;
    if (g < 0 || g >= nCat || s < 0 || s >= nSplit) {
      comboOf[i] = -1;
      continue;
    }
    comboOf[i] = g * nSplit + s;
    const v = values[i];
    nKept++;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
    if (v > thr) {
      pooledN++;
      pooledSum += v;
    }
  }
  if (!nKept) lo = hi = 0;
  const grid = linspace(lo, hi, nGrid);
  const step = nGrid > 1 ? grid[1] - grid[0] : 0;
  // the bandwidth: Scott's rule on the pooled expressing values
  let h = NaN;
  if (pooledN > 1) {
    const m = pooledSum / pooledN;
    let ss = 0;
    for (let i = 0; i < n; i++) if (comboOf[i] >= 0 && values[i] > thr) ss += (values[i] - m) * (values[i] - m);
    h = Math.sqrt(ss / (pooledN - 1)) * pooledN ** -0.2;
  }
  const hKde = h > 0 ? h : step || 1;

  // cells of each non-empty combination, ascending, in combination order
  const nCombo = nCat * nSplit;
  const count = new Int32Array(nCombo + 1);
  for (let i = 0; i < n; i++) if (comboOf[i] >= 0) count[comboOf[i] + 1]++;
  for (let c = 0; c < nCombo; c++) count[c + 1] += count[c];
  const cells = new Int32Array(nKept);
  const fill = count.slice(0, nCombo);
  for (let i = 0; i < n; i++) if (comboOf[i] >= 0) cells[fill[comboOf[i]]++] = i;

  const groups: GenesGroup[] = [];
  const dens: Float64Array[] = [];
  for (let c = 0; c < nCombo; c++) {
    const a = count[c];
    const b = count[c + 1];
    if (a === b) continue;
    const v = new Float64Array(b - a);
    for (let k = a; k < b; k++) v[k - a] = values[cells[k]];
    const nv = v.length;
    let nExpr = 0;
    for (let k = 0; k < nv; k++) if (v[k] > thr) nExpr++;
    const expressing = new Float64Array(nExpr);
    for (let k = 0, e = 0; k < nv; k++) if (v[k] > thr) expressing[e++] = v[k];
    const sorted = sortedCopy(v);
    const q1 = npQuantile(sorted, 0.25);
    const median = npQuantile(sorted, 0.5);
    const q3 = npQuantile(sorted, 0.75);
    const iqr = q3 - q1;
    const fraction = nExpr / nv;
    let density: Float64Array = new Float64Array(nGrid);
    if (nExpr && step > 0) {
      density = kde(expressing, grid, hKde);
      let sum = 0;
      for (let k = 0; k < nGrid; k++) sum += density[k];
      const area = step * (sum - (density[0] + density[nGrid - 1]) / 2);
      for (let k = 0; k < nGrid; k++) density[k] = area > 0 ? (density[k] * fraction) / area : density[k] * 0;
    }
    let wlo = Infinity;
    let whi = -Infinity;
    for (let k = 0; k < nv; k++) {
      if (v[k] >= q1 - 1.5 * iqr && v[k] < wlo) wlo = v[k];
      if (v[k] <= q3 + 1.5 * iqr && v[k] > whi) whi = v[k];
    }
    const gi = Math.floor(c / nSplit);
    const si = c % nSplit;
    const entry: GenesGroup = {
      group: group.categories[gi],
      cat: gi,
      n: nv,
      n_expressing: nExpr,
      pct_expressing: 100 * fraction,
      zero_fraction: 1 - fraction,
      mean: meanOf(v),
      median,
      q1,
      q3,
      whisker_low: wlo,
      whisker_high: whi,
      p5: npQuantile(sorted, 0.05),
      p95: npQuantile(sorted, 0.95),
      min: sorted[0],
      max: sorted[nv - 1],
    };
    if (split) {
      entry.split = split.categories[si];
      entry.split_cat = si;
    }
    groups.push(entry);
    dens.push(density);
  }
  const density = new Float32Array(groups.length * nGrid);
  dens.forEach((d, k) => density.set(d, k * nGrid));
  let splits: string[] | null = null;
  if (split) {
    const seen = new Uint8Array(nSplit);
    for (const g of groups) seen[g.split_cat!] = 1;
    splits = split.categories.filter((_, si) => seen[si]);
  }
  const nUsed = groups.reduce((s, g) => s + g.n, 0);
  return {
    state: 'ok',
    gene: o.gene,
    groupby: o.groupby,
    layer: o.layer,
    layer_label: o.layer,
    cells: 'all',
    categories: group.categories,
    groups,
    split_by: split ? (o.split_by ?? null) : null,
    splits,
    split_colors: null,
    bandwidth: Number.isFinite(h) ? h : null,
    expr_threshold: thr,
    n: nUsed,
    n_cells: n,
    n_dropped: n - nUsed,
    value_range: [grid[0], grid[nGrid - 1]],
    n_grid: nGrid,
    points: null,
    code: '',
    seconds: (performance.now() - t0) / 1000,
    grid: Float32Array.from(grid),
    density,
  };
}

// ---------------------------------------------------------------- Trend: genes.trend

/**
 * sclab _local_linear: LOESS at each of `x0` (local linear, tricube weights over the `k` nearest of the sorted `xs`).
 * Returns the fit, sum(l_i^2) and the weight a cell at x0 itself gets. Ties: the window grows to the next distinct
 * distance until 2 distinct x have a positive weight; one distinct x: the mean.
 */
export function localLinear(xs: Float64Array, ys: Float64Array, x0: ArrayLike<number>, k: number): { fit: Float64Array; sumL2: Float64Array; selfL: Float64Array } {
  const n = xs.length;
  const m = x0.length;
  const fit = new Float64Array(m);
  const sumL2 = new Float64Array(m);
  const selfL = new Float64Array(m);
  if (xs[0] === xs[n - 1]) {
    const mean = meanOf(ys);
    fit.fill(mean);
    sumL2.fill(1 / n);
    selfL.fill(1 / n);
    return { fit, sumL2, selfL };
  }
  // the distinct x values (the tie rule's distances)
  let nu = 1;
  for (let i = 1; i < n; i++) if (xs[i] !== xs[i - 1]) nu++;
  const ux = new Float64Array(nu);
  ux[0] = xs[0];
  for (let i = 1, u = 1; i < n; i++) if (xs[i] !== xs[i - 1]) ux[u++] = xs[i];
  // the window's weights, computed once per point
  const wbuf = new Float64Array(n);

  for (let j = 0; j < m; j++) {
    const x = x0[j];
    // the k nearest form a window xs[a:a+k]; binary search for its start a
    const i = searchLeft(xs, x);
    let lo = Math.max(0, i - k);
    let hi = Math.min(i, n - k);
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const fartherLeft = x - xs[mid] > xs[Math.min(mid + k, n - 1)] - x;
      if (fartherLeft) lo = mid + 1;
      else hi = mid;
    }
    let c = lo;
    let e = lo + k;
    let h = Math.max(-(xs[c] - x), xs[e - 1] - x);
    // 2+ distinct x with a positive weight? (d is sorted: the first and last of them differ). A weight is positive
    // where |d| < h (h 0: where d is 0): from each end, past the cells at distance h
    const inside = (d: number) => (h > 0 ? Math.abs(d) < h : d === 0);
    let qa = c;
    while (qa < e && !inside(xs[qa] - x)) qa++;
    let qb = e - 1;
    while (qb > qa && !inside(xs[qb] - x)) qb--;
    if (qa >= e || xs[qa] === xs[qb]) {
      // the shortest h with 2+ distinct x strictly inside it, over all cells: the sorted distances to the distinct x,
      // walked outwards from x (a merge of the two sides) up to the first one past the second
      const p = searchLeft(ux, x);
      let l = p - 1;
      let r = p;
      const next = () => {
        const dl = l >= 0 ? x - ux[l] : Infinity;
        const dr = r < nu ? ux[r] - x : Infinity;
        if (dl <= dr) {
          l--;
          return Math.abs(dl);
        }
        r++;
        return Math.abs(dr);
      };
      next();
      const ds1 = next();
      let bigger = NaN;
      while (l >= 0 || r < nu) {
        const dd = next();
        if (dd > ds1) {
          bigger = dd;
          break;
        }
      }
      if (Number.isNaN(bigger)) h = 2 * Math.max(Math.abs(ux[0] - x), Math.abs(ux[nu - 1] - x));
      else h = bigger;
      c = searchLeft(xs, x - h);
      e = searchLeft(xs, x + h);
    }
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    for (let q = c; q < e; q++) {
      const d = xs[q] - x;
      let w: number;
      if (h > 0) {
        const u = Math.abs(d) / h;
        const t = 1 - u * u * u;
        w = t > 0 ? t * t * t : 0;
      } else w = d === 0 ? 1 : 0;
      wbuf[q] = w;
      const wd = w * d;
      s0 += w;
      s1 += wd;
      s2 += wd * d;
    }
    const det = s0 * s2 - s1 * s1;
    let f = 0;
    let l2 = 0;
    if (det > 1e-12 * s0 * s2) {
      for (let q = c; q < e; q++) {
        const lq = (wbuf[q] * (s2 - s1 * (xs[q] - x))) / det;
        f += lq * ys[q];
        l2 += lq * lq;
      }
      selfL[j] = s2 / det;
    } else {
      for (let q = c; q < e; q++) {
        const lq = wbuf[q] / s0;
        f += lq * ys[q];
        l2 += lq * lq;
      }
      selfL[j] = 1 / s0;
    }
    fit[j] = f;
    sumL2[j] = l2;
  }
  return { fit, sumL2, selfL };
}

export interface TrendOptions {
  gene: string;
  xKey: string;
  layer: string;
  bins?: number;
  binning?: 'quantile' | 'width';
  fit?: 'loess' | null;
  frac?: number;
  nGrid?: number;
  exprThreshold?: number;
  /** cells drawn as points (a sample), 0: none */
  nPoints?: number;
  seed?: number;
}

/** A sample of `k` of `n` indices, ascending (Floyd's; a fixed seed: the same cells each draw). */
function sample(n: number, k: number, seed: number): Uint32Array {
  if (k >= n) return Uint32Array.from({ length: n }, (_, i) => i);
  let a = seed >>> 0 || 1;
  const rnd = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const picked = new Set<number>();
  for (let j = n - k; j < n; j++) {
    const t = Math.floor(rnd() * (j + 1));
    picked.add(picked.has(t) ? j : t);
  }
  return Uint32Array.from(picked).sort();
}

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
/** 2^20: cell indices in the low bits of a sort key (the cell cap, 1,000,000, is under it) */
const IDX = 1048576;

/** The cells `idx` (finite x) in the order of x, ties by cell (numpy's stable argsort). Float32 x (the reader's): one
 *  native sort of keys x's ordered bits · 2^20 + cell, exact in a double; else a comparison sort. */
function argsortStable(xcol: ArrayLike<number>, idx: number[]): Uint32Array {
  if (!(xcol instanceof Float32Array) || xcol.length > IDX) return Uint32Array.from(idx).sort((p, q) => xcol[p] - xcol[q] || p - q);
  const keys = new Float64Array(idx.length);
  for (let k = 0; k < idx.length; k++) {
    F32[0] = xcol[idx[k]] + 0; // -0 as 0
    const b = U32[0];
    // IEEE order as unsigned: negatives flipped, positives with the sign bit set
    const key = b & 0x80000000 ? ~b >>> 0 : (b | 0x80000000) >>> 0;
    keys[k] = key * IDX + idx[k];
  }
  keys.sort();
  const out = new Uint32Array(idx.length);
  for (let k = 0; k < keys.length; k++) out[k] = keys[k] % IDX;
  return out;
}

/**
 * One gene along a number column: rpc.py genes.trend over sclab expression_trend, all cells (cells without a finite x
 * left out, `n_dropped`), the bins, a LOESS with its 95% band from 50 cells, a sample of the cells as points.
 */
export function trend(values: ArrayLike<number>, xcol: ArrayLike<number>, o: TrendOptions): GenesTrend {
  const t0 = performance.now();
  const bins = o.bins ?? 20;
  const binning = o.binning ?? 'width';
  const frac = o.frac ?? 0.3;
  const nGrid = o.nGrid ?? 100;
  const thr = o.exprThreshold ?? 0;
  const nCells = values.length;
  const idx: number[] = [];
  for (let i = 0; i < nCells; i++) if (Number.isFinite(xcol[i])) idx.push(i);
  // stable sort by x (sclab: argsort kind="stable")
  const order = argsortStable(xcol, idx);
  const n = order.length;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    xs[k] = xcol[order[k]];
    ys[k] = values[order[k]];
  }
  const cols = { left: [] as number[], right: [] as number[], center: [] as number[], n: [] as number[], mean: [] as number[], sd: [] as (number | null)[], sem: [] as (number | null)[], q1: [] as number[], median: [] as number[], q3: [] as number[], pct_expressing: [] as number[] };
  if (n) {
    let edges: number[];
    if (binning === 'quantile') {
      const qs = linspace(0, 1, bins + 1);
      edges = [];
      for (const q of qs) edges.push(npQuantile(xs, q));
      edges = [...new Set(edges)].sort((p, q) => p - q);
    } else edges = [...linspace(xs[0], xs[n - 1], bins + 1)];
    if (edges.length === 1) edges = [edges[0], edges[0]];
    const bounds = [0, ...edges.slice(1, -1).map((e) => searchLeft(xs, e)), n];
    for (let b = 0; b + 1 < edges.length; b++) {
      const a = bounds[b];
      const z = Math.max(a, bounds[b + 1]);
      if (z <= a) continue;
      const v = ys.subarray(a, z);
      const sd = sdOf(v);
      const sorted = sortedCopy(v);
      let expr = 0;
      for (let k = 0; k < v.length; k++) if (v[k] > thr) expr++;
      cols.left.push(edges[b]);
      cols.right.push(edges[b + 1]);
      cols.center.push((edges[b] + edges[b + 1]) / 2);
      cols.n.push(v.length);
      cols.mean.push(meanOf(v));
      cols.sd.push(Number.isNaN(sd) ? null : sd);
      cols.sem.push(Number.isNaN(sd) ? null : sd / Math.sqrt(v.length));
      cols.q1.push(npQuantile(sorted, 0.25));
      cols.median.push(npQuantile(sorted, 0.5));
      cols.q3.push(npQuantile(sorted, 0.75));
      cols.pct_expressing.push((100 * expr) / v.length);
    }
  }
  let curve: GenesTrend['fit'] = null;
  const wantFit = o.fit === 'loess';
  if (wantFit && n >= MIN_FIT) {
    const k = Math.trunc(Math.min(n, Math.max(2, Math.ceil(frac * n))));
    const grid = linspace(xs[0], xs[n - 1], nGrid);
    const g = localLinear(xs, ys, grid, k);
    const atAll = linspace(0, n - 1, Math.min(n, SIGMA_CELLS));
    const at = [...new Set(Array.from(atAll, (v) => roundEven(v)))].sort((p, q) => p - q);
    const atX = Float64Array.from(at, (q) => xs[q]);
    const r = localLinear(xs, ys, atX, k);
    let dof = 0;
    let rss = 0;
    at.forEach((q, j) => {
      dof += 1 - 2 * r.selfL[j] + r.sumL2[j];
      rss += (ys[q] - r.fit[j]) ** 2;
    });
    const sigma = dof > 0 ? Math.sqrt(rss / dof) : NaN;
    const nul = (v: number) => (Number.isFinite(v) ? v : null);
    const y: (number | null)[] = [];
    const lo: (number | null)[] = [];
    const hi: (number | null)[] = [];
    for (let j = 0; j < nGrid; j++) {
      const half = Z95 * sigma * Math.sqrt(g.sumL2[j]);
      y.push(nul(g.fit[j]));
      lo.push(nul(g.fit[j] - half));
      hi.push(nul(g.fit[j] + half));
    }
    curve = { x: [...grid], y, lo, hi };
  }
  let ylo = Infinity;
  let yhi = -Infinity;
  for (let k = 0; k < n; k++) {
    if (ys[k] < ylo) ylo = ys[k];
    if (ys[k] > yhi) yhi = ys[k];
  }
  const pick = sample(n, Math.min(o.nPoints ?? 2000, n), o.seed ?? 1);
  // the sample in cell order (rpc.py: sorted positions among the used cells)
  const byCell = Uint32Array.from(pick, (k) => order[k]).sort();
  const px = Float32Array.from(byCell, (c) => xcol[c]);
  const py = Float32Array.from(byCell, (c) => values[c]);
  return {
    state: 'ok',
    gene: o.gene,
    x_key: o.xKey,
    layer: o.layer,
    layer_label: o.layer,
    cells: 'all',
    n,
    n_cells: nCells,
    n_dropped: nCells - n,
    binning,
    expr_threshold: thr,
    bins: cols,
    fit: curve,
    fit_note: wantFit && n < MIN_FIT ? `Fit needs ${MIN_FIT}+ cells` : null,
    period: null,
    x_range: n ? [xs[0], xs[n - 1]] : [0, 0],
    y_range: n ? [ylo, yhi] : [0, 0],
    points: pick.length ? { n: pick.length } : null,
    hist: null,
    code: '',
    seconds: (performance.now() - t0) / 1000,
    points_x: px,
    points_y: py,
  };
}

// ---------------------------------------------------------------- Dot plot: group_summary

/**
 * Mean and fraction of cells with a nonzero value per group and gene: sclab group_summary (rpc.py result.dotplot's
 * numbers), the groups with cells in category order. `genes[i]` is gene i's values over all cells.
 */
export function groupSummary(genes: { name: string; values: ArrayLike<number> }[], group: Cats, groupby: string, layer: string): DotPlotData {
  checkGroups(group, groupby);
  const nCat = group.categories.length;
  const nCells = new Float64Array(nCat);
  const n = group.codes.length;
  for (let i = 0; i < n; i++) {
    const g = group.codes[i];
    if (g >= 0 && g < nCat) nCells[g]++;
  }
  const used: number[] = [];
  for (let g = 0; g < nCat; g++) if (nCells[g] > 0) used.push(g);
  const slot = new Int32Array(nCat).fill(-1);
  used.forEach((g, k) => (slot[g] = k));
  const ng = used.length;
  const mean = new Float32Array(genes.length * ng);
  const fraction = new Float32Array(genes.length * ng);
  genes.forEach((gene, gi) => {
    const sums = new Float64Array(ng);
    const nz = new Float64Array(ng);
    for (let i = 0; i < n; i++) {
      const g = group.codes[i];
      if (g < 0 || g >= nCat) continue;
      const v = gene.values[i];
      sums[slot[g]] += v;
      if (v !== 0) nz[slot[g]]++;
    }
    for (let k = 0; k < ng; k++) {
      const c = nCells[used[k]];
      mean[gi * ng + k] = sums[k] / c;
      fraction[gi * ng + k] = nz[k] / c;
    }
  });
  return {
    genes: genes.map((g) => g.name),
    bands: null,
    groupby,
    groups: used.map((g) => group.categories[g]),
    n_cells: used.map((g) => nCells[g]),
    mean,
    fraction,
    layer,
    values: 'layer',
    missing: [],
  };
}
