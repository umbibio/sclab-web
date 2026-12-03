// Mock Guided Pseudotime (sclab dev30's headless step): its schema, its panel reason, and a run that writes
// obs["pseudotime"] (each cell's position along the drawn path, or its angle around the cells for "auto") and
// obsm["pseudotime_path"] (a running mean of "Use representation" in pseudotime order); the rpc pseudotime.* methods.
import { BackendError, type PanelState, type PseudotimeCurve, type PseudotimeGuide, type PseudotimeSignal, type StepSchema } from './protocol';

export const GP = 'guided_pseudotime';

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
    P({ type: 'Float', name: 'residue_threshold', label: 'Filter by distance', default: 1, min: 0.001, max: 1, log: true }),
    P({ type: 'Choice', name: 'use_rep', label: 'Use representation', default: 'X_pca', options: ['X_pca', 'X_umap'] }),
    P({ type: 'Float', name: 'roughness', label: 'Roughness', default: 0, min: 0, max: 3, step: 0.05 }),
    P({ type: 'Float', name: 'min_snr', label: 'SNR', default: 0.25, min: 0, max: 1, step: 0.05 }),
    P({ type: 'Text', name: 'key_added', label: 'Key added', default: 'pseudotime' }),
    P({ type: 'Data', name: 'guide', label: 'Path', help: "The path drawn on the plot: {'path', 'basis', 'dims'}" }),
  ],
};

/** The mock's embeddings, as mock.ts builds them (mockPlot). */
export interface MockBases {
  n: number;
  umap: [Float32Array, Float32Array];
  pca: Float32Array[];
}

const isGuide = (g: unknown): g is PseudotimeGuide => !!g && typeof g === 'object' && typeof (g as PseudotimeGuide).path === 'string';

/** sclab's validate, in the app's words (rpc rewrites "Draw a path first (Start drawing or Automatic drawing)"). */
export function gpReason(panel: PanelState): string | null {
  return isGuide(panel.params.guide?.value) ? null : 'Draw a path first';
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

/** Each cell's position along the guide (0–1, NaN far from it) and whether the path is closed. */
function positions(b: MockBases, g: PseudotimeGuide, threshold: number): { t: Float32Array; closed: boolean } {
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
  /** the last run: obs[key] and obsm[key_path] (columns of use_rep) */
  private fit: { key: string; t: Float32Array; path: Float32Array[]; use_rep: string; periodic: boolean } | null = null;

  /** step.run: pseudotime per cell (Float32Array, NaN off the path) for mock.ts to add as an obs column. */
  run(b: MockBases, params: Record<string, unknown>): { key: string; t: Float32Array; width: number } {
    const g = params.guide;
    if (!isGuide(g)) throw new BackendError({ type: 'ValueError', message: 'Draw a path first' });
    const key = typeof params.key_added === 'string' && params.key_added ? params.key_added : 'pseudotime';
    const use_rep = typeof params.use_rep === 'string' ? params.use_rep : 'X_pca';
    const { t, closed } = positions(b, g, Number(params.residue_threshold ?? 1));
    if (!t.some(Number.isFinite)) throw new BackendError({ type: 'ValueError', message: 'No cells near the path' });
    const order = ordered(t);
    const w = Math.max(5, Math.round(order.length / 25));
    const path = columns(b, use_rep).map((x) => smooth(x, order, w, closed));
    this.fit = { key, t, path, use_rep, periodic: closed };
    return { key, t, width: path.length };
  }

  /** plot.coords of obsm["<key>_path"], else null. */
  coords(dataKey: string): Float32Array[] | null {
    return this.fit && dataKey === `${this.fit.key}_path` ? this.fit.path : null;
  }

  signal(b: MockBases, p: { use_rep: string; guide: PseudotimeGuide; residue_threshold?: number; min_snr?: number }): PseudotimeSignal {
    const { t, closed } = positions(b, p.guide, p.residue_threshold ?? 1);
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

  /** Estimate start: the pseudotime shifted so 0 sits where the fewest cells are (the new values, for obs). */
  estimateStart(key: string): Float32Array {
    const f = this.fit;
    if (!f || f.key !== key) throw new BackendError({ type: 'LookupError', message: `pseudotime '${key}' missing` });
    if (!f.periodic) throw new BackendError({ type: 'ValueError', message: 'Closed paths only' });
    const bins = new Array(64).fill(0);
    for (const v of f.t) if (Number.isFinite(v)) bins[Math.min(63, Math.floor(v * 64))]++;
    const start = bins.indexOf(Math.min(...bins)) / 64;
    f.t = f.t.map((v) => (Number.isFinite(v) ? (((v - start) % 1) + 1) % 1 : v));
    return f.t;
  }

  reset() {
    this.fit = null;
  }
}
