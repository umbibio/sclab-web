// Mock Guided Pseudotime (sclab dev30's headless step): its schema, its panel reason, and a run that writes
// obs["pseudotime"] (each cell's position along the drawn path, or its angle around the cells for "auto") and
// obsm["pseudotime_path"] (a running mean of "Use representation" in pseudotime order); the rpc pseudotime.* methods.
// Start (sclab dev33): the run applies the start param to obs (as apply_start); pseudotime.estimate_start fits a mock
// log1p total counts (the cells' counts, a slow rise along the pseudotime and a sudden drop at 0.62, reversed on an
// Automatic path so its start comes out flipped) with a running mean that widens with Smoothing (wide: low confidence).
import {
  BackendError,
  type PanelState,
  type PseudotimeCurve,
  type PseudotimeGuide,
  type PseudotimeSignal,
  type PseudotimeStart,
  type StepSchema,
} from './protocol';

export const GP = 'guided_pseudotime';
const AS_DRAWN = 'As drawn';
const COUNTS_DROP = 'Total counts drop';
const MANUAL = 'Manual';
const LOAD_FIRST = 'Load the data into memory first';
const DRAW = 'Draw';
const AUTO = 'Auto';
const PRINCIPAL = 'Principal curve';
const OPEN = 'Open';

const P = (o: Record<string, unknown> & { type: StepSchema['params'][number]['type']; name: string; label: string }) => ({
  help: '',
  visible: true,
  enabled: true,
  omit_hidden: false,
  default: null,
  ...o,
});

/** As sclab dev30 lists it (steps.list), with "Use representation" options the mock has. */
export const GP_STEP: StepSchema = {
  name: GP,
  description: 'Guided Pseudotime',
  label: 'Guided pseudotime',
  short_label: 'Pseudotime',
  category: 'analysis',
  hidden: false,
  available: true,
  unavailable: null,
  install: null,
  pipeline: false,
  order: 1000,
  background: false,
  run_label: 'Compute pseudotime',
  actions: [],
  params: [
    // sclab dev42's stages: Cells (options and values: mock.ts adaptMock), Order
    P({ type: 'Choice', name: 'cells_key', label: 'Subset by', options: [] }),
    P({ type: 'Choice', name: 'cells_values', label: 'Categories', multiple: true, options: [], visible: { source: 'dynamic' } }),
    // sclab dev53: a recorded selection ({filters, shape, mask, n} as filter_rows') for Cells and Principal curve's fit
    P({ type: 'Data', name: 'cells_selection', label: 'Cells selection' }),
    P({ type: 'Data', name: 'order_fit_selection', label: 'Fit selection' }),
    P({ type: 'Choice', name: 'order_method', label: 'Order', default: DRAW, options: [DRAW, AUTO] }),
    // sclab dev44-47: Auto method, Principal curve's Shape, fit subset and (Open) Start at; hidden ones are not sent
    P({ type: 'Choice', name: 'order_auto', label: 'Auto method', default: 'Polar', options: ['Polar', PRINCIPAL], omit_hidden: true, visible: { source: 'dynamic' } }),
    P({ type: 'Choice', name: 'order_shape', label: 'Shape', default: 'Closed', options: ['Closed', OPEN], omit_hidden: true, visible: { source: 'dynamic' } }),
    P({ type: 'Choice', name: 'order_rep', label: 'Embedding', options: [], help: "Where the path is drawn (Draw) or fitted (Auto); none: the path's" }),
    P({ type: 'Data', name: 'order_dims', label: 'Components', help: "The embedding's columns (positions): 2; none: the path's" }),
    P({ type: 'Choice', name: 'order_fit_key', label: 'Fit subset by', options: [], omit_hidden: true, visible: { source: 'dynamic' } }),
    P({ type: 'Choice', name: 'order_fit_values', label: 'Fit categories', multiple: true, options: [], omit_hidden: true, visible: { source: 'dynamic' } }),
    P({ type: 'Choice', name: 'root_key', label: 'Start at', options: [], omit_hidden: true, visible: { source: 'dynamic' } }),
    P({ type: 'Choice', name: 'root_values', label: 'Start categories', multiple: true, options: [], omit_hidden: true, visible: { source: 'dynamic' } }),
    P({ type: 'Float', name: 'residue_threshold', label: 'Filter by distance', default: 1, min: 0.001, max: 1, log: true }),
    P({ type: 'Choice', name: 'use_rep', label: 'Use representation', default: 'X_pca', options: ['X_pca', 'X_umap'] }),
    P({ type: 'Float', name: 'roughness', label: 'Roughness', default: 0, min: 0, max: 3, step: 0.05 }),
    P({ type: 'Float', name: 'min_snr', label: 'SNR', default: 0.25, min: 0, max: 1, step: 0.05 }),
    P({ type: 'Text', name: 'key_added', label: 'Key added', default: 'pseudotime' }),
    P({ type: 'Data', name: 'guide', label: 'Path', help: "The path drawn on the plot: {'path', 'basis', 'dims'}" }),
    P({ type: 'Choice', name: 'start', label: 'Start', default: AS_DRAWN, options: [AS_DRAWN, COUNTS_DROP, MANUAL], help: "Where a closed path's pseudotime starts" }),
    P({ type: 'Float', name: 'smoothing', label: 'Smoothing', default: 1e-4, min: 1e-7, max: 1e-2, step: 0.25, log: true, visible: { source: 'dynamic' } }),
    P({ type: 'Float', name: 'start_offset', label: 'Start offset', default: 0, min: 0, max: 0.999, step: 0.001, visible: { source: 'dynamic' } }),
    P({ type: 'Bool', name: 'flip', label: 'Reverse direction', default: false, visible: { source: 'dynamic' } }),
  ],
};

/** The mock's embeddings, as mock.ts builds them (mockPlot). */
export interface MockBases {
  n: number;
  umap: [Float32Array, Float32Array];
  pca: Float32Array[];
}

const isGuide = (g: unknown): g is PseudotimeGuide => !!g && typeof g === 'object' && typeof (g as PseudotimeGuide).path === 'string';

/** sclab's validate, in the app's words (rpc rewrites "Draw a path first (Start drawing or Automatic drawing)"), and
 *  its params' visibility: Smoothing with "Total counts drop", Start offset and Reverse direction with "Manual".
 *  `lazy`: a Zarr in view only; `counts`: obs has total_counts (else the counts layer is summed: load first). */
export function gpReason(panel: PanelState, lazy = false, counts = true): string | null {
  const ps = panel.params;
  const start = ps.start?.value ?? AS_DRAWN;
  if (ps.smoothing) ps.smoothing.visible = start === COUNTS_DROP;
  if (ps.start_offset) ps.start_offset.visible = start === MANUAL;
  if (ps.flip) ps.flip.visible = start === MANUAL;
  if (ps.cells_values) ps.cells_values.visible = ps.cells_key?.value != null;
  // Auto method and Principal curve's controls (sclab dev44-47)
  const auto = ps.order_method?.value === AUTO;
  const principal = auto && ps.order_auto?.value === PRINCIPAL;
  const open = principal && ps.order_shape?.value === OPEN;
  if (ps.order_auto) ps.order_auto.visible = auto;
  if (ps.order_shape) ps.order_shape.visible = principal;
  if (ps.order_fit_key) ps.order_fit_key.visible = principal;
  if (ps.order_fit_values) ps.order_fit_values.visible = principal && ps.order_fit_key?.value != null;
  if (ps.root_key) ps.root_key.visible = open;
  if (ps.root_values) ps.root_values.visible = open && ps.root_key?.value != null;
  // Cells (sclab dev42): an empty subset
  if (ps.cells_key?.value != null && !(ps.cells_values?.value as unknown[] | undefined)?.length) return 'No cells selected';
  // Order: as sclab's _order_problem (rpc rewrites "Draw needs exactly 2 components")
  const g = ps.guide?.value;
  const o = gpOrder(Object.fromEntries(Object.entries(ps).map(([k, s]) => [k, s.value])));
  if (o.method === DRAW && !isGuide(g)) return 'Draw a path first';
  if (o.rep == null) return 'Choose an embedding';
  if (principal) {
    if (o.dims.length < 2) return 'Principal curve needs 2 or more components';
    for (const [prefix, label] of [['order_fit', 'Fit subset by'], ...(open ? [['root', 'Start at']] : [])]) {
      const r = ps[`${prefix}_key`]?.reason;
      if (r) return r;
      if (ps[`${prefix}_key`]?.value != null && !ps[`${prefix}_key`]!.options?.some(([, v]) => v === ps[`${prefix}_key`]!.value)) return `${label} '${String(ps[`${prefix}_key`]!.value)}' not found`;
    }
  } else if (o.dims.length !== 2) return o.method === DRAW ? 'Draw uses 2 components' : 'Polar uses 2 components for now';
  if (o.method === DRAW && isGuide(g) && (g.basis !== o.rep || JSON.stringify([...g.dims]) !== JSON.stringify(o.dims))) return 'Draw the path again: the embedding changed';
  const closed = (o.method === AUTO && !open) || (isGuide(g) && pathClosed(g));
  if (start !== AS_DRAWN && !closed) return "The path is open: choose Start 'As drawn'";
  if (start === COUNTS_DROP && lazy && !counts) return LOAD_FIRST;
  return null;
}

/** Order's method, embedding and components, as sclab's _order: a guide of "auto" is Auto; no order_rep /
 *  order_dims: the guide's. */
export function gpOrder(v: Record<string, unknown>): { method: string; rep: string | null; dims: number[] } {
  const g = isGuide(v.guide) ? v.guide : null;
  const method = g?.path === 'auto' ? AUTO : v.order_method === AUTO ? AUTO : DRAW;
  const rep = typeof v.order_rep === 'string' && v.order_rep ? v.order_rep : (g?.basis ?? null);
  const dims = Array.isArray(v.order_dims) ? (v.order_dims as number[]) : g ? [...g.dims] : [0, 1];
  return { method, rep, dims };
}

/** "auto", or drawn with its ends within 5% of its length (sclab dev32's CLOSED_TOLERANCE). */
export function pathClosed(g: PseudotimeGuide): boolean {
  if (g.path === 'auto') return true;
  const v = vertices(g.path).flat();
  if (v.length < 3) return false;
  let total = 0;
  for (let k = 1; k < v.length; k++) total += Math.hypot(v[k][0] - v[k - 1][0], v[k][1] - v[k - 1][1]);
  return Math.hypot(v[0][0] - v[v.length - 1][0], v[0][1] - v[v.length - 1][1]) / (total || 1) < 0.05;
}

function columns(b: MockBases, key: string): Float32Array[] {
  if (key === 'X_umap') return b.umap;
  if (key === 'X_pca') return b.pca;
  throw new BackendError({ type: 'LookupError', message: `data '${key}' missing` });
}

function vertices(path: string): [number, number][][] {
  const out: [number, number][][] = [];
  for (const m of path.matchAll(/([ML])\s*(-?[\d.eE+-]+)\s*[, ]\s*(-?[\d.eE+-]+)/g)) {
    const p: [number, number] = [Number(m[2]), Number(m[3])];
    if (m[1] === 'M' || !out.length) out.push([p]);
    else out[out.length - 1].push(p);
  }
  return out;
}

/** sclab's auto_path error on data it can't fit a cycle through (e.g. separate clusters) */
export const AUTO_FAILED = 'Automatic drawing could not find a path through the data; draw it by hand';

/** Each cell's position along the guide (0–1, NaN far from it and outside `cells`: Cells' subset) and whether the
 *  path is closed. */
function positions(b: MockBases, g: PseudotimeGuide, threshold: number, cells: ArrayLike<boolean> | null = null): { t: Float32Array; closed: boolean } {
  const out = positionsAll(b, g, threshold);
  if (cells) for (let i = 0; i < out.t.length; i++) if (!cells[i]) out.t[i] = NaN;
  return out;
}

function positionsAll(b: MockBases, g: PseudotimeGuide, threshold: number): { t: Float32Array; closed: boolean } {
  const cols = columns(b, g.basis);
  const [xs, ys] = [cols[g.dims[0]], cols[g.dims[1]]];
  const t = new Float32Array(b.n).fill(NaN);
  if (g.path === 'auto') {
    // `?backend=mock&autofail=1`: as sclab dev32 on clustered data (the fitted cycle has empty stretches)
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('autofail'))
      throw new BackendError({ type: 'ValueError', message: AUTO_FAILED });
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < b.n; i++) (cx += xs[i]), (cy += ys[i]);
    cx /= b.n;
    cy /= b.n;
    for (let i = 0; i < b.n; i++) t[i] = (Math.atan2(ys[i] - cy, xs[i] - cx) + Math.PI) / (2 * Math.PI);
    return { t, closed: true };
  }
  // the strokes joined, as sclab joins them
  const v = vertices(g.path).flat();
  if (v.length < 3) throw new BackendError({ type: 'ValueError', message: 'The path needs at least 2 segments' });
  const seg = v.slice(1).map((q, k) => Math.hypot(q[0] - v[k][0], q[1] - v[k][1]));
  const total = seg.reduce((a, c) => a + c, 0) || 1;
  // closed when its ends are within 5% of its length (sclab dev32's CLOSED_TOLERANCE)
  const closed = Math.hypot(v[0][0] - v[v.length - 1][0], v[0][1] - v[v.length - 1][1]) / total < 0.05;
  let lox = Infinity, hix = -Infinity, loy = Infinity, hiy = -Infinity;
  for (let i = 0; i < b.n; i++) (lox = Math.min(lox, xs[i])), (hix = Math.max(hix, xs[i])), (loy = Math.min(loy, ys[i])), (hiy = Math.max(hiy, ys[i]));
  const near = 0.18 * Math.hypot(hix - lox, hiy - loy) * threshold;
  for (let i = 0; i < b.n; i++) {
    let best = Infinity;
    let at = 0;
    let acc = 0;
    for (let k = 0; k < seg.length; k++) {
      const [ax, ay] = v[k];
      const dx = v[k + 1][0] - ax;
      const dy = v[k + 1][1] - ay;
      const L2 = dx * dx + dy * dy || 1e-12;
      const u = Math.max(0, Math.min(1, ((xs[i] - ax) * dx + (ys[i] - ay) * dy) / L2));
      const d = Math.hypot(xs[i] - ax - u * dx, ys[i] - ay - u * dy);
      if (d < best) (best = d), (at = acc + u * seg[k]);
      acc += seg[k];
    }
    if (best <= near) t[i] = at / total;
  }
  return { t, closed };
}

/** Cells with a position, in pseudotime order. */
const ordered = (t: Float32Array) =>
  Array.from(t.keys())
    .filter((i) => Number.isFinite(t[i]))
    .sort((a, c) => t[a] - t[c]);

/** A running mean of `x` over the cells in `order` (window `w`, wrapping when closed), by prefix sums. */
function smooth(x: Float32Array, order: number[], w: number, closed: boolean): Float32Array {
  const out = new Float32Array(x.length);
  const n = order.length;
  const h = Math.max(1, Math.floor(w / 2));
  const at = (j: number) => x[order[closed ? ((j % n) + n) % n : Math.min(n - 1, Math.max(0, j))]];
  // sums over positions -h .. n-1+h (clamped or wrapped)
  const cs = new Float64Array(n + 2 * h + 1);
  for (let j = -h; j < n + h; j++) cs[j + h + 1] = cs[j + h] + at(j);
  for (let k = 0; k < n; k++) {
    const lo = closed ? k - h : Math.max(0, k - h);
    const hi = closed ? k + h : Math.min(n - 1, k + h);
    out[order[k]] = (cs[hi + h + 1] - cs[lo + h]) / (hi - lo + 1);
  }
  return out;
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export class MockPseudotime {
  /** the last run: obs[key] (`t`, its start applied) and obsm[key_path] (columns of use_rep); `computed`: the
   *  pseudotime before the start, which estimate_start fits; `auto`: an Automatic path (its counts run backwards) */
  private fit: {
    key: string;
    t: Float32Array;
    computed: Float32Array;
    auto: boolean;
    path: Float32Array[];
    use_rep: string;
    periodic: boolean;
  } | null = null;

  /** step.run: pseudotime per cell (Float32Array, NaN off the path) for mock.ts to add as an obs column; a closed
   *  path's start applied as sclab's apply_start (Total counts drop: the drop found). `counts`: total counts per cell. */
  run(b: MockBases, params: Record<string, unknown>, counts: ArrayLike<number> = [], cells: ArrayLike<boolean> | null = null): { key: string; t: Float32Array; width: number } {
    const o = gpOrder(params);
    const g: PseudotimeGuide | null = o.method === AUTO ? { path: 'auto', basis: o.rep ?? 'X_pca', dims: [o.dims[0] ?? 0, o.dims[1] ?? 1] } : isGuide(params.guide) ? params.guide : null;
    if (!g) throw new BackendError({ type: 'ValueError', message: 'Draw a path first' });
    const key = typeof params.key_added === 'string' && params.key_added ? params.key_added : 'pseudotime';
    const use_rep = typeof params.use_rep === 'string' ? params.use_rep : 'X_pca';
    const { t, closed } = positions(b, g, Number(params.residue_threshold ?? 1), cells);
    if (!t.some(Number.isFinite)) throw new BackendError({ type: 'ValueError', message: 'No cells near the path' });
    const order = ordered(t);
    const w = Math.max(5, Math.round(order.length / 25));
    const path = columns(b, use_rep).map((x) => smooth(x, order, w, closed));
    this.fit = { key, t, computed: t, auto: g.path === 'auto', path, use_rep, periodic: closed };
    const start = typeof params.start === 'string' ? params.start : AS_DRAWN;
    if (closed && start !== AS_DRAWN) {
      let offset = Number(params.start_offset ?? 0) || 0;
      let flip = params.flip === true;
      if (start === COUNTS_DROP) {
        const found = this.estimateStart(key, Number(params.smoothing ?? 1e-4) || 1e-4, counts)!;
        offset = found.offset;
        flip = found.flip;
      }
      this.fit.t = t.map((v) => (Number.isFinite(v) ? ((((flip ? -v : v) - offset) % 1) + 1) % 1 : v));
    }
    return { key, t: this.fit.t, width: path.length };
  }

  /** plot.coords of obsm["<key>_path"], else null. */
  coords(dataKey: string): Float32Array[] | null {
    return this.fit && dataKey === `${this.fit.key}_path` ? this.fit.path : null;
  }

  signal(b: MockBases, p: { use_rep: string; guide: PseudotimeGuide; residue_threshold?: number; min_snr?: number }, cells: ArrayLike<boolean> | null = null): PseudotimeSignal {
    const { t, closed } = positions(b, p.guide, p.residue_threshold ?? 1, cells);
    const order = ordered(t);
    if (order.length < 4) throw new BackendError({ type: 'ValueError', message: 'Too few cells near the path' });
    const cols = columns(b, p.use_rep).slice(0, 16);
    const stride = Math.max(1, Math.ceil(order.length / 2000));
    const shown = order.filter((_, k) => k % stride === 0);
    const w = Math.max(5, Math.round(order.length / 25));
    const tc = Array.from({ length: 200 }, (_, k) => k / 199);
    const raw = cols.map((x) => {
      const f = smooth(x, order, w, closed);
      const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
      const vx = order.map((i) => x[i]);
      const vf = order.map((i) => f[i]);
      const mx = mean(vx);
      const mf = mean(vf);
      const snr = mean(vf.map((v) => (v - mf) ** 2)) / (mean(vx.map((v) => (v - mx) ** 2)) || 1);
      // the curve at 200 positions: the running mean of the nearest cell
      let j = 0;
      const curve = tc.map((u) => {
        while (j < order.length - 1 && t[order[j + 1]] <= u) j++;
        return r4(f[order[j]]);
      });
      return { snr, values: shown.map((i) => r4(x[i])), curve };
    });
    const top = Math.max(...raw.map((d) => d.snr)) || 1;
    return {
      use_rep: p.use_rep, periodic: closed, min_snr: p.min_snr ?? 0.25, n_cells: order.length, shown: shown.length,
      t: shown.map((i) => r4(t[i])), t_curve: tc.map(r4),
      dims: raw.map((d, k) => ({ name: `Dim ${k + 1}`, snr: d.snr / top, values: d.values, curve: d.curve })),
    };
  }

  curve(key: string): PseudotimeCurve {
    const f = this.fit;
    if (!f || f.key !== key) throw new BackendError({ type: 'LookupError', message: `pseudotime '${key}' missing` });
    const order = ordered(f.t);
    const step = Math.max(1, Math.ceil(order.length / 512));
    const pick = order.filter((_, k) => k % step === 0);
    return { key, use_rep: f.use_rep, periodic: f.periodic, points: pick.map((i) => f.path.map((c) => r4(c[i]))) };
  }

  /** pseudotime.estimate_start: the Start plot of obs[key] as computed (null: an open path's). `counts`: total counts
   *  per cell. As sclab: 100 bins of pseudotime, their means smoothed (here a circular running mean, wider with
   *  `smoothing`), the steepest drop; flipped when the steepest rise is over 2x steeper. At most 4000 cells shown. */
  estimateStart(key: string, smoothing: number, counts: ArrayLike<number>): PseudotimeStart | null {
    const f = this.fit;
    if (!f || f.key !== key) throw new BackendError({ type: 'LookupError', message: `pseudotime '${key}' missing` });
    if (!f.periodic) return null;
    const DROP = 0.62;
    const NB = 100;
    const cells = ordered(f.computed);
    const tv = cells.map((i) => f.computed[i] % 1);
    const mean = cells.reduce((a, i) => a + Math.log1p(Number(counts[i]) || 0), 0) / (cells.length || 1);
    // the cells' own spread, a slow rise over the cycle and the drop at DROP (backwards on an Automatic path)
    const yv = cells.map((i, k) => {
      const u = f.auto ? (((DROP - tv[k]) % 1) + 1) % 1 : (((tv[k] - DROP) % 1) + 1) % 1;
      return 8 + 0.3 * (Math.log1p(Number(counts[i]) || 0) - mean) + 1.2 * u;
    });
    const sum = new Float64Array(NB);
    const n = new Float64Array(NB);
    tv.forEach((t, k) => {
      const b = Math.min(NB - 1, Math.floor(t * NB));
      sum[b] += yv[k];
      n[b]++;
    });
    const means = Array.from(sum, (s, b) => (n[b] ? s / n[b] : NaN));
    // empty bins: the nearest filled one before
    for (let b = 0; b < 2 * NB; b++) if (!Number.isFinite(means[b % NB])) means[b % NB] = means[(b + NB - 1) % NB];
    // half width in bins: 1 at the default 1e-4, ~19 at 3e-3 (confidence ~0.6), 37 at 1e-2
    const h = Math.min(45, Math.max(0, Math.round(4 * Math.sqrt(smoothing / 1e-4)) - 3));
    const sm = means.map((_, b) => {
      let s = 0;
      for (let j = -h; j <= h; j++) s += means[(((b + j) % NB) + NB) % NB];
      return s / (2 * h + 1);
    });
    const at = (t: number) => {
      const x = t * NB - 0.5;
      const b0 = Math.floor(x);
      const w = x - b0;
      return sm[((b0 % NB) + NB) % NB] * (1 - w) + sm[(((b0 + 1) % NB) + NB) % NB] * w;
    };
    const slope = sm.map((v, b) => (sm[(b + 1) % NB] - v) * NB);
    let drop = -Math.min(...slope);
    let rise = Math.max(...slope);
    const flip = rise > 2 * drop;
    if (flip) [drop, rise] = [rise, drop];
    const edge = flip ? slope.indexOf(Math.max(...slope)) : slope.indexOf(Math.min(...slope));
    const position = r4(((edge + 1) / NB) % 1);
    const confidence = drop > 0 ? Math.min(1, Math.max(0, 1 - rise / drop)) : 0;
    const stride = Math.max(1, Math.ceil(cells.length / 4000));
    const shown = cells.map((_, k) => k).filter((k) => k % stride === 0);
    const tc = Array.from({ length: 201 }, (_, k) => k / 200);
    return {
      key, smoothing, n_cells: cells.length, shown: shown.length,
      t: shown.map((k) => r4(tv[k])), y: shown.map((k) => r4(yv[k])),
      t_curve: tc.map(r4), curve: tc.map((t) => r4(at(t))),
      position, offset: flip ? r4((1 - position) % 1) : position, flip, confidence: r4(confidence), low_confidence: confidence < 0.6,
    };
  }

  reset() {
    this.fit = null;
  }
}
