// Guided Pseudotime (StepPanel.dc.html `pseudotime`, LayoutB drawing mode; docs/contracts/guided-pseudotime-stages.md):
// one step whose panel has three sections, Cells · Order · Fit (Start ends Fit), as sclab dev42's stages.
// Cells: `cells_key` (an obs column, null: all cells) and `cells_values` (its categories; "All" leaves the value unset,
// so it follows sclab's default, every category of the column). Order: `order_method` (Draw | Auto), `order_rep` and
// `order_dims` (the embedding and its 2 components, set together and explicitly once the user touches Order), and the
// drawn path, the step's `guide` param ({path, basis, dims}: sclab.tools.cellflow.drawn_path's arguments), set as a
// value the user changed so it goes with every panel_state and run. Drawing switches the main plot to Order's embedding
// and components; a path drawn on other axes is stale (sclab's "Draw the path again: the embedding changed"). Auto
// keeps the drawn path (Draw brings it back); a legacy guide of "auto" reads as Auto. While drawing, the plot controls
// and the View only switch are locked and the drag draws instead of panning; Finish turns the strokes into SVG path
// data in data coordinates.
// The notebook's buttons around the step are widget callbacks in sclab, not step actions: Plot signal (a plot tab),
// the fitted curve (drawn over the main plot) and the Start plot come from rpc's pseudotime.* methods.
// Start (sclab dev33, closed paths): where the pseudotime starts, the step's `start` param ("As drawn", "Total counts
// drop": the steepest drop of the total counts with its `smoothing`, "Manual": `start_offset` and `flip`), applied by
// the run. Its plot (pseudotime.estimate_start: log1p total counts along the pseudotime as computed) follows the
// pseudotime in the data and Smoothing; its marker follows the mode, and Offset and Flip in Manual.
import { untrack } from 'svelte';
import type { PseudotimeCurve, PseudotimeGuide, PseudotimeSignal, PseudotimeStart } from '../backend';
import { dataset } from './dataset.svelte';
import { log } from './log.svelte';
import { axisIndex, axisKey, basisName, componentName, dimsOf, embeddings, MAIN, plots, type PlotControls } from './plots.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { isLoadFirst, steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

/** sclab's step name. */
export const GP = 'guided_pseudotime';

/** The step's `start` choices (sclab's GuidedPseudotime AS_DRAWN, COUNTS_DROP, MANUAL). */
export const AS_DRAWN = 'As drawn';
export const COUNTS_DROP = 'Total counts drop';
export const MANUAL = 'Manual';
export const START_MODES = [AS_DRAWN, COUNTS_DROP, MANUAL] as const;
/** The step's `order_method` choices (sclab dev42's DRAW, AUTO_ORDER). */
export const DRAW = 'Draw';
export const AUTO = 'Auto';

/** The panel's sections (stages), in order. */
export const SECTIONS = [
  ['cells', 'Cells'],
  ['order', 'Order'],
  ['fit', 'Fit'],
] as const;
export type Section = (typeof SECTIONS)[number][0];

/** sclab's reasons by the section they belong to (the rest: Run's line only). */
const isCellsReason = (r: string) => r === 'No cells selected' || r.startsWith('Subset by ') || r.startsWith('Categories ');
const ORDER_REASONS = new Set([
  'Draw a path first',
  'Draw the path again: the embedding changed',
  'Draw uses 2 components',
  'Draw needs exactly 2 components',
  'Auto uses 2 components for now',
  'Polar uses 2 components for now',
  'Choose an embedding',
]);
const isOrderReason = (r: string) =>
  ORDER_REASONS.has(r) || /^(Embedding '|The path (needs|must)|Cannot use the path|No representation|'dims' must|No obs column|Principal curve needs|Fit (subset by|categories) ')/.test(r);
/** Start other than As drawn on an open path (Draw) or, should Auto ever be open, in Auto */
export const NEEDS_CLOSED = 'Needs a closed path · end the drawing near its start';
const NEEDS_CLOSED_AUTO = 'Needs a closed path · use Draw in Order';
/** Order's controls while drawing */
export const LOCKED_DRAWING = 'Locked while drawing · finish or abandon to change';

const fmtN = (n: number) => Math.round(n).toLocaleString('en-US');
/** sclab's default `smoothing` */
const SMOOTHING = 1e-4;
/** Wait after the last Smoothing or data change before fitting again. */
const START_DEBOUNCE_MS = 250;

const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);

export type Pt = [number, number];

/** A line over the cell plot, in data coordinates. `draft`: dashed (being drawn); `dots`: the drawn path's vertices;
 *  `arrow`: an arrowhead at the end (the fitted curve's direction). */
export interface Overlay {
  pts: Pt[];
  draft?: boolean;
  dots?: boolean;
  arrow?: boolean;
}

interface Drawing {
  key: string;
  basis: string;
  dims: [number, number];
  strokes: Pt[][];
  /** the step's guide before: Abandon puts it back */
  prev: PseudotimeGuide | null;
}

/** sclab resamples a drawn path evenly along its length before smoothing it, and finds each cell's nearest path points
 *  with a KD-tree (dev37): more vertices cost little (~1 s at 200 vertices and 40k cells, native). A drawn path keeps
 *  at most this many vertices, chosen where it bends (simplify). */
const MAX_VERTICES = 150;

const isGuide = (g: unknown): g is PseudotimeGuide =>
  !!g && typeof g === 'object' && typeof (g as PseudotimeGuide).path === 'string' && Array.isArray((g as PseudotimeGuide).dims);

/** Distance from p to the segment a–b (to a when a and b are the same point: a closed stroke). */
function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** The strokes' vertices that keep their shape, at most `budget` in all: from each stroke's ends, the sample farthest
 *  from the simplified line is added, over all strokes, until the budget is spent (greedy Douglas–Peucker), so the
 *  vertices go where the path bends and a straight run keeps its ends only. */
export function simplify(strokes: Pt[][], budget = MAX_VERTICES): Pt[][] {
  const total = strokes.reduce((n, s) => n + s.length, 0);
  if (total <= budget) return strokes;
  const keep = strokes.map((s) => {
    const k = new Uint8Array(s.length);
    k[0] = k[s.length - 1] = 1;
    return k;
  });
  // open spans (stroke, i, j) with their farthest sample; small enough to scan for the largest each round
  type Span = { s: number; i: number; j: number; at: number; d: number };
  const span = (s: number, i: number, j: number): Span => {
    const pts = strokes[s];
    let at = -1;
    let d = -1;
    for (let m = i + 1; m < j; m++) {
      const e = segDist(pts[m], pts[i], pts[j]);
      if (e > d) [d, at] = [e, m];
    }
    return { s, i, j, at, d };
  };
  const open = strokes.map((s, k) => span(k, 0, s.length - 1)).filter((sp) => sp.at >= 0);
  let left = budget - 2 * strokes.length;
  while (left > 0 && open.length) {
    let b = 0;
    for (let k = 1; k < open.length; k++) if (open[k].d > open[b].d) b = k;
    const { s, i, j, at, d } = open[b];
    if (d <= 0) break;
    open.splice(b, 1);
    keep[s][at] = 1;
    left--;
    for (const sp of [span(s, i, at), span(s, at, j)]) if (sp.at >= 0) open.push(sp);
  }
  return strokes.map((s, k) => s.filter((_, i) => keep[k][i]));
}

/** Strokes as SVG path data ("M x,y L x,y ..." per stroke), simplified to MAX_VERTICES; decimals by the values' size. */
export function pathData(strokes: Pt[][]): string {
  const thin = simplify(strokes.filter((s) => s.length >= 2));
  let m = 0;
  for (const s of thin) for (const [x, y] of s) m = Math.max(m, Math.abs(x), Math.abs(y));
  const dec = Math.min(10, Math.max(2, 5 - Math.ceil(Math.log10(m || 1))));
  const f = (v: number) => {
    const t = v.toFixed(dec);
    return /^-0\.?0*$/.test(t) ? t.slice(1) : t;
  };
  // sclab joins the strokes with straight lines and fits splines over the cumulative length, which must grow at every
  // vertex: a vertex equal to the one before is left out (a stroke starting where the last one ended continues it),
  // and a stroke left with one vertex is dropped (svgpathtools needs a segment after each M)
  const out: string[][] = [];
  let last = '';
  for (const s of thin) {
    s.forEach(([x, y], i) => {
      const v = `${f(x)},${f(y)}`;
      if (v === last) return;
      if (i === 0 || !out.length) out.push([]);
      out[out.length - 1].push(v);
      last = v;
    });
    if (out.at(-1)?.length === 1) {
      out.pop();
      last = out.at(-1)?.at(-1) ?? '';
    }
  }
  return out
    .map((s) => s.map((v, i) => `${i ? 'L' : 'M'}${v}`).join(' '))
    .join(' ');
}

/** The vertices of SVG path data written by pathData (M/L commands), one list per stroke. */
export function parsePath(path: string): Pt[][] {
  const out: Pt[][] = [];
  for (const m of path.matchAll(/([ML])\s*(-?[\d.eE+-]+)\s*[, ]\s*(-?[\d.eE+-]+)/g)) {
    const p: Pt = [Number(m[2]), Number(m[3])];
    if (m[1] === 'M' || !out.length) out.push([p]);
    else out[out.length - 1].push(p);
  }
  return out;
}

class Pseudotime {
  drawing = $state<Drawing | null>(null);
  /** the last drawn path per step item: Draw after a legacy Automatic guide brings it back */
  private drawn: Record<string, PseudotimeGuide> = {};
  /** Plot signal per step item, shown in its plot tab */
  signal = $state.raw<Record<string, PseudotimeSignal>>({});
  /** the fitted curve over the main plot, and whether it shows */
  curve = $state.raw<PseudotimeCurve | null>(null);
  curveOn = $state(false);
  /** an action in flight ('' = none) */
  pending = $state('');
  /** the Start plot per step item, and why it can't show ('' = it can) */
  startPlot = $state.raw<Record<string, PseudotimeStart>>({});
  startWhy = $state.raw<Record<string, string>>({});
  private startSeq: Record<string, number> = {};
  /** sclab's closed check per drawn path string (pseudotime.path_closed): a near-closed drawing counts */
  closedPaths = $state.raw<Record<string, boolean>>({});
  /** collapsed sections, by "<item key>|<section>" (all open by default) */
  collapsed = $state.raw<Record<string, boolean>>({});
  /** cells per category of an obs column (obs.value_counts), for Cells; dropped when the data changes */
  counts = $state.raw<Record<string, Record<string, number>>>({});
  private countsAsked = new Set<string>();

  /** The Guided Pseudotime item whose path the main plot shows: the selected one, else the step's first. */
  get key(): string {
    if (steps.schema(steps.sel)?.name === GP) return steps.sel;
    return steps.items.find((i) => i.step.name === GP)?.key ?? '';
  }

  /** The step's `guide` (a drawn path, or a legacy "auto"). */
  guide(key: string): PseudotimeGuide | null {
    const g = steps.values[key]?.guide;
    return isGuide(g) ? g : null;
  }

  /** The drawn path ('auto' is not one). */
  drawnGuide(key: string): PseudotimeGuide | null {
    const g = this.guide(key);
    return g && g.path !== 'auto' ? g : null;
  }

  /** Order's method: a legacy guide of "auto" is Auto (as sclab's _order). */
  mode(key: string): 'draw' | 'auto' {
    if (this.guide(key)?.path === 'auto') return 'auto';
    return steps.values[key]?.order_method === AUTO ? 'auto' : 'draw';
  }

  private useRep(key: string): string {
    const v = steps.values[key]?.use_rep;
    return typeof v === 'string' ? v : '';
  }

  // ---------------------------------------------------------------- Cells

  /** Cells' column (null: all cells). */
  cellsKey(key: string): string | null {
    const v = steps.values[key]?.cells_key;
    return typeof v === 'string' && v ? v : null;
  }

  /** The categories kept (the panel's value: every category while it follows the default). */
  cellsValues(key: string): unknown[] {
    const v = steps.values[key]?.cells_values;
    return Array.isArray(v) ? v : [];
  }

  /** A new column: its categories follow sclab's default again (all). */
  setCellsKey(key: string, column: string | null) {
    if (this.lockReason()) return;
    steps.setValue(key, 'cells_key', column);
    steps.unsetValue(key, 'cells_values');
  }

  /** All: follow the default (every category, also after the column's categories change); None: []. */
  setCellsAll(key: string, all: boolean) {
    if (this.lockReason()) return;
    if (all) steps.unsetValue(key, 'cells_values');
    else steps.setValue(key, 'cells_values', []);
  }

  setCellsValues(key: string, values: unknown[]) {
    if (!this.lockReason()) steps.setValue(key, 'cells_values', values);
  }

  /** Cells per category of `column` (text keys), loading them once per data; null until known. */
  countsOf(column: string | null): Record<string, number> | null {
    if (!column) return null;
    const c = this.counts[column];
    if (!c && !this.countsAsked.has(column) && runtime.status === 'ready') {
      this.countsAsked.add(column);
      // asked from a template: outside it
      queueMicrotask(() => void this.loadCounts(column));
    }
    return c ?? null;
  }

  private async loadCounts(column: string) {
    try {
      const r = await runtime.backend.call('obs.value_counts', { column });
      const m: Record<string, number> = {};
      r.values.forEach((v, i) => (m[v] = r.counts[i]));
      this.counts = { ...this.counts, [column]: m };
    } catch (e) {
      log.event(`Guided Pseudotime · categories of ${column} · ${toErrorInfo(e).message.split('\n')[0]}`);
    }
  }

  dropCounts() {
    this.countsAsked.clear();
    if (Object.keys(this.counts).length) this.counts = {};
  }

  /** Cells taking part (null: not known yet). */
  nCells(key: string): number | null {
    const n = dataset.summary?.n_obs ?? 0;
    const col = this.cellsKey(key);
    if (!col) return n;
    const c = this.countsOf(col);
    if (!c) return null;
    return this.cellsValues(key).reduce<number>((a, v) => a + (c[String(v)] ?? 0), 0);
  }

  // ---------------------------------------------------------------- Order

  /** Order's embedding: `order_rep`, else the path's (sclab: none = the guide's), else PCA, else the first. */
  orderRep(key: string): string {
    const v = steps.values[key]?.order_rep;
    if (typeof v === 'string' && v) return v;
    const g = this.guide(key);
    if (g?.basis) return g.basis;
    const e = embeddings(dataset.summary);
    return (e.find((o) => o.key === 'X_pca') ?? e.find((o) => o.key.startsWith('X_')) ?? e[0])?.key ?? '';
  }

  /** Order's components (0-based): `order_dims`, else the path's, else the first two. */
  orderDims(key: string): number[] {
    const v = steps.values[key]?.order_dims;
    if (Array.isArray(v) && v.length && v.every((d) => Number.isInteger(d))) return v as number[];
    const g = this.guide(key);
    return g ? [...g.dims] : [0, 1];
  }

  /** "PC1 × PC2" */
  axesText(rep: string, dims: number[]): string {
    return dims.map((d) => componentName(rep, d)).join(' × ');
  }

  private width(rep: string): number {
    return embeddings(dataset.summary).find((o) => o.key === rep)?.width ?? 0;
  }

  /** Embedding and components, set together and explicitly. */
  private setOrder(key: string, rep: string, dims: number[]) {
    steps.setValue(key, 'order_rep', rep || null);
    steps.setValue(key, 'order_dims', [...dims]);
  }

  /** Why Order's controls can't change now ('' = they can). */
  orderLock(key: string): string {
    return this.lockReason() || (this.drawing?.key === key ? LOCKED_DRAWING : '');
  }

  /** Method: Draw keeps (or brings back) the drawn path; Auto fits a closed path around the cells on the embedding.
   *  Draw takes 2 components (the first two kept). */
  setMode(key: string, mode: 'draw' | 'auto') {
    if (this.lockReason() || mode === this.mode(key)) return;
    if (this.drawing?.key === key) this.abandon(true);
    const rep = this.orderRep(key);
    const dims = this.orderDims(key);
    if (this.guide(key)?.path === 'auto') steps.setValue(key, 'guide', this.drawn[key] ?? null);
    steps.setValue(key, 'order_method', mode === 'auto' ? AUTO : DRAW);
    this.setOrder(key, rep, mode === 'draw' ? dims.slice(0, 2) : dims);
  }

  /** Embedding: the components kept when it has them, else its first two (as many as before). */
  setOrderRep(key: string, rep: string) {
    if (this.orderLock(key)) return;
    const dims = this.orderDims(key);
    const w = this.width(rep);
    this.setOrder(key, rep, dims.every((d) => d < w) ? dims : dims.map((_, i) => i).filter((i) => i < Math.max(2, w)));
  }

  /** Component `j`: one another select holds swaps with it. */
  setOrderDim(key: string, j: number, d: number) {
    if (this.orderLock(key)) return;
    const nd = [...this.orderDims(key)];
    const o = nd.indexOf(d);
    if (o >= 0 && o !== j) nd[o] = nd[j];
    nd[j] = d;
    this.setOrder(key, this.orderRep(key), nd);
  }

  /** Auto: one more component (the first not chosen); sclab takes 2 for now. */
  addOrderDim(key: string) {
    if (this.orderLock(key)) return;
    const nd = this.orderDims(key);
    const w = this.width(this.orderRep(key));
    const next = Array.from({ length: w }, (_, i) => i).find((i) => !nd.includes(i));
    if (next !== undefined) this.setOrder(key, this.orderRep(key), [...nd, next]);
  }

  dropOrderDim(key: string, j: number) {
    if (this.orderLock(key)) return;
    this.setOrder(key, this.orderRep(key), this.orderDims(key).filter((_, i) => i !== j));
  }

  /** Why the Path control can't start drawing or switch now ('' = it can). */
  lockReason(): string {
    if (ui.viewOnly) return 'Not available for view-only data';
    if (steps.busy) return 'Locked while running';
    return '';
  }

  /** Why Order's embedding can't be drawn on ('' = it can). */
  basisProblem(key: string): string {
    const rep = this.orderRep(key);
    if (!rep || !this.width(rep)) return 'Choose an embedding';
    if (this.orderDims(key).length !== 2) return 'Draw uses 2 components';
    return '';
  }

  /** Start drawing: the main plot shows Order's embedding and components. */
  start(key: string) {
    if (this.lockReason() || this.basisProblem(key) || this.drawing) return;
    const rep = this.orderRep(key);
    const [d0, d1] = this.orderDims(key);
    plots.focus(MAIN);
    // drawing is 2D only: a 1D or 3D main plot goes back to 2D first (its title follows)
    if (dimsOf(plots.mainControls) !== '2D') plots.setDims('2D');
    // a new data key resets the axes: then the components
    if (plots.mainControls.data_key !== rep) plots.update({ data_key: rep });
    const c = plots.mainControls;
    const ax: [string, string] = [axisKey(rep, d0), axisKey(rep, d1)];
    if (c.selected_axes_1 !== ax[0] || c.selected_axes_2 !== ax[1]) plots.update({ selected_axes_1: ax[0], selected_axes_2: ax[1] });
    this.drawing = { key, basis: rep, dims: [d0, d1], strokes: [], prev: this.guide(key) };
    this.curveOn = false;
    log.event('Guided Pseudotime · drawing a path');
  }

  addStroke(pts: Pt[]) {
    if (this.drawing && pts.length >= 2) this.drawing.strokes = [...this.drawing.strokes, pts];
  }

  /** Vertices drawn so far. */
  get vertices(): number {
    return this.drawing?.strokes.reduce((n, s) => n + s.length, 0) ?? 0;
  }

  clear() {
    if (this.drawing) this.drawing.strokes = [];
  }

  /** Leave drawing: the path drawn before stays. `quiet`: no toast (switching to Auto). */
  abandon(quiet = false) {
    const d = this.drawing;
    if (!d) return;
    this.drawing = null;
    if (!quiet) toasts.push('info', 'Drawing abandoned');
  }

  async finish() {
    const d = this.drawing;
    if (!d) return;
    const path = pathData(d.strokes);
    // sclab needs 2 segments at least
    if (parsePath(path).reduce((n, st) => n + st.length, 0) < 3) {
      toasts.push('warning', 'Path too short · drag on the plot');
      return;
    }
    const guide: PseudotimeGuide = { path, basis: d.basis, dims: d.dims };
    this.drawing = null;
    this.drawn[d.key] = guide;
    steps.setValue(d.key, 'guide', guide);
    // the path's axes are Order's (explicit, as the run records them)
    this.setOrder(d.key, d.basis, d.dims);
    await this.checkClosed(path);
    const closed = this.closedPaths[path];
    toasts.push('info', closed === undefined ? 'Path saved' : `Path saved · ${closed ? 'closed' : 'open'}`);
  }

  /** Whether the Order path of `key` is closed by sclab's check (Auto's is); null: no path, or not known yet. */
  isClosed(key: string): boolean | null {
    if (this.mode(key) === 'auto') return true;
    const g = this.drawnGuide(key);
    if (!g) return null;
    return this.closedPaths[g.path] ?? null;
  }

  /** Ask sclab whether `path` is closed (once per path string). */
  async checkClosed(path: string) {
    if (path === 'auto' || path in this.closedPaths) return;
    try {
      const closed = await runtime.backend.call('pseudotime.path_closed', { path });
      this.closedPaths = { ...this.closedPaths, [path]: closed };
    } catch (e) {
      log.event(`Guided Pseudotime · path closed check · ${toErrorInfo(e).message.split('\n')[0]}`);
    }
  }

  /** A Start other than As drawn on an open path ('' = none): shown under Start and in Fit's header. */
  startOpenWhy(key: string): string {
    if (this.isClosed(key) !== false || this.startMode(key) === AS_DRAWN) return '';
    return this.mode(key) === 'auto' ? NEEDS_CLOSED_AUTO : NEEDS_CLOSED;
  }

  /** What blocks Run, per section ('' = nothing): sclab's reason in the section it belongs to; Order without a drawn
   *  path (sclab would fall back to an obs["drawn_path"] left by an earlier run, which a replay can't rebuild); Start
   *  on an open path. */
  sections(key: string): Record<Section, string> {
    const r = steps.panels[key]?.reason ?? '';
    const cells = isCellsReason(r) ? r : '';
    // none for Order while its path is being drawn
    const drawing = this.drawing?.key === key;
    const order = drawing ? '' : this.mode(key) === 'draw' && !this.drawnGuide(key) ? 'Draw a path first' : isOrderReason(r) ? r : '';
    return { cells, order, fit: this.startOpenWhy(key) };
  }

  /** A section's one-line status (shown collapsed). */
  status(key: string, sec: Section): string {
    if (sec === 'cells') {
      const n = this.nCells(key);
      const all = dataset.summary?.n_obs ?? 0;
      return n === null ? `${fmtN(all)} cells` : `${fmtN(n)} of ${fmtN(all)} cells`;
    }
    if (sec === 'order') {
      const rep = this.orderRep(key);
      if (this.mode(key) === 'auto') return `Auto · ${basisName(rep)} · ${this.axesText(rep, this.orderDims(key))}`;
      return this.pathText(key);
    }
    const mode = this.startMode(key);
    const offset = num(steps.values[key]?.start_offset, 0);
    const start = mode === COUNTS_DROP ? 'total counts drop' : mode === MANUAL ? `manual ${offset.toFixed(2)}` : 'as drawn';
    return `${basisName(this.useRep(key))} · start: ${start}`;
  }

  /** Draw's path line: "Drawn · closed · 24 points · PC1 × PC2", "No path", "Drawing on the plot". */
  pathText(key: string): string {
    if (this.drawing?.key === key) return 'Drawing on the plot';
    const g = this.drawnGuide(key);
    if (!g) return 'No path';
    const closed = this.isClosed(key);
    const n = parsePath(g.path).flat().length;
    return ['Drawn', closed === null ? '' : closed ? 'closed' : 'open', `${n} points`, this.axesText(g.basis, g.dims)].filter(Boolean).join(' · ');
  }

  isCollapsed(key: string, sec: Section): boolean {
    return !!this.collapsed[`${key}|${sec}`];
  }

  toggleSection(key: string, sec: Section) {
    const k = `${key}|${sec}`;
    this.collapsed = { ...this.collapsed, [k]: !this.collapsed[k] };
  }

  /** Why Run is off beyond sclab's reason ('' = it isn't): drawing, or a section's reason (Cells, then Order). */
  runBlock(key: string): string {
    if (this.drawing?.key === key) return 'Finish or abandon drawing first';
    const s = this.sections(key);
    return s.cells || s.order;
  }

  /** The line under Run: the first section's reason, "Fix Start above" for Start's, else sclab's reason. */
  runLine(key: string): string {
    if (this.drawing?.key === key) return '';
    const s = this.sections(key);
    return s.cells || s.order || (s.fit ? 'Fix Start above' : (steps.reasons(key).blocked ?? ''));
  }

  // ---------------------------------------------------------------- overlays on the main plot

  /** What the main plot draws over the cells for `c` (its controls): the path being drawn, else the selected step's
   *  drawn path, and the fitted curve when shown, each only on the data and axes it belongs to. */
  overlays(c: PlotControls): Overlay[] {
    const width = embeddings(dataset.summary).find((o) => o.key === c.data_key)?.width ?? 0;
    const ax: [number, number] = [axisIndex(c.data_key, c.selected_axes_1, width), axisIndex(c.data_key, c.selected_axes_2, width)];
    const on = (basis: string, dims: [number, number]) => basis === c.data_key && dims[0] === ax[0] && dims[1] === ax[1];
    const out: Overlay[] = [];
    const d = this.drawing;
    if (d) {
      if (on(d.basis, d.dims)) for (const s of d.strokes) out.push({ pts: s, draft: true });
      return out;
    }
    const key = this.key;
    // the drawn path while Order draws (Auto keeps it for Draw, not shown)
    const g = key && this.mode(key) === 'draw' ? this.drawnGuide(key) : null;
    if (g && on(g.basis, g.dims)) for (const s of parsePath(g.path)) out.push({ pts: s, dots: true });
    const cv = this.curve;
    if (this.curveOn && cv && cv.use_rep === c.data_key && ax[0] >= 0 && ax[1] >= 0 && this.fitted(cv.key)) {
      const pts = cv.points.filter((p) => p.length > Math.max(ax[0], ax[1])).map((p): Pt => [p[ax[0]], p[ax[1]]]);
      if (cv.periodic && pts.length) pts.push(pts[0]);
      if (pts.length >= 2) out.push({ pts, arrow: true });
    }
    return out;
  }

  /** The tag over the main plot naming its overlay ('' = none). */
  tag(c: PlotControls): string {
    const o = this.overlays(c);
    if (!o.length || this.drawing) return '';
    return o.some((x) => x.arrow) ? 'Fitted curve' : 'Drawn path';
  }

  // ---------------------------------------------------------------- actions

  /** The run of `key` left a pseudotime in the data (obs column and its fitted path). */
  fitted(name: string): boolean {
    const s = dataset.summary;
    return !!name && !!s?.obs.some((o) => o.name === name) && !!s.obsm.some((o) => o.key === `${name}_path`);
  }

  keyAdded(key: string): string {
    const v = steps.values[key]?.key_added;
    return typeof v === 'string' && v ? v : 'pseudotime';
  }

  /** Why an action is off ('' = on). */
  actionBlock(key: string, action: 'signal' | 'curve'): string {
    if (ui.viewOnly) return 'Not available for view-only data';
    if (steps.busy || this.pending) return 'Locked while running';
    if (runtime.status !== 'ready') return 'Python not ready';
    if (this.drawing?.key === key) return 'Finish or abandon drawing first';
    if (action === 'signal') {
      const s = this.sections(key);
      return s.order || s.cells || steps.reasons(key).blocked || this.basisProblem(key) || '';
    }
    if (!this.fitted(this.keyAdded(key))) return 'Compute pseudotime first';
    return '';
  }

  private async act<T>(what: string, label: string, fn: () => Promise<T>): Promise<T | null> {
    this.pending = what;
    try {
      return await fn();
    } catch (e) {
      const info = toErrorInfo(e);
      if (info.type !== 'Stopped') {
        const why = info.message.split('\n')[0] || info.type;
        log.event(`Guided Pseudotime · ${label} failed · ${info.type}: ${why}`);
        toasts.push('error', `Can't ${label.toLowerCase()} · ${why}`);
      }
      return null;
    } finally {
      this.pending = '';
    }
  }

  /** Order's path as drawn_path takes it: the drawn guide (Draw), or "auto" on Order's embedding and components. */
  private orderGuide(key: string): PseudotimeGuide | null {
    if (this.mode(key) === 'draw') return this.drawnGuide(key);
    const [d0 = 0, d1 = 1] = this.orderDims(key);
    return { path: 'auto', basis: this.orderRep(key), dims: [d0, d1] };
  }

  /** Plot signal: each component along Order's path, for the cells of Cells, in a plot tab. */
  async plotSignal(key: string) {
    if (this.actionBlock(key, 'signal')) return;
    const guide = this.orderGuide(key);
    if (!guide) return;
    const v = steps.values[key] ?? {};
    const cellsKey = this.cellsKey(key);
    const res = await this.act('signal', 'Plot signal', () =>
      runtime.backend.call('pseudotime.signal', {
        use_rep: this.useRep(key),
        guide: $state.snapshot(guide) as PseudotimeGuide,
        residue_threshold: num(v.residue_threshold, 1),
        roughness: num(v.roughness, 0),
        min_snr: num(v.min_snr, 0.25),
        cells_key: cellsKey,
        cells_values: cellsKey ? ($state.snapshot(this.cellsValues(key)) as unknown[]) : null,
      }),
    );
    if (!res) return;
    this.signal = { ...this.signal, [key]: res };
    plots.openSignal(key);
  }

  /** The fitted curve over the main plot, which shows "Use representation" colored by the pseudotime. */
  async showCurve(key: string) {
    const name = this.keyAdded(key);
    const res = await this.act('curve', 'Plot fitted curve', () => runtime.backend.call('pseudotime.curve', { key: name }));
    if (!res) return;
    this.curve = res;
    this.curveOn = true;
    plots.focus(MAIN);
    const c = plots.mainControls;
    const patch: Partial<PlotControls> = {};
    if (res.use_rep && c.data_key !== res.use_rep && embeddings(dataset.summary).some((o) => o.key === res.use_rep)) patch.data_key = res.use_rep;
    if (c.color !== name || c.gene) Object.assign(patch, { color: name, gene: null });
    if (Object.keys(patch).length) plots.update(patch);
  }

  /** Plot fitted curve: show it, or hide it when it shows. */
  toggleCurve(key: string) {
    if (this.curveOn && this.curve?.key === this.keyAdded(key)) this.curveOn = false;
    else void this.showCurve(key);
  }

  curveShown(key: string): boolean {
    return this.curveOn && this.curve?.key === this.keyAdded(key);
  }

  // ---------------------------------------------------------------- start

  startMode(key: string): string {
    const v = steps.values[key]?.start;
    return typeof v === 'string' && v ? v : AS_DRAWN;
  }

  smoothing(key: string): number {
    return num(steps.values[key]?.smoothing, SMOOTHING);
  }

  /** Start: sets the param; from "Total counts drop" to "Manual", Offset and Flip start from the drop found (as sclab's
   *  panel does). Locked while a step runs and in view only. */
  setStart(key: string, mode: string) {
    if (steps.busy || ui.viewOnly) return;
    const prev = this.startMode(key);
    if (mode === prev) return;
    const found = this.startPlot[key];
    if (prev === COUNTS_DROP && mode === MANUAL && found) {
      steps.setValue(key, 'start_offset', found.offset);
      steps.setValue(key, 'flip', found.flip);
    }
    steps.setValue(key, 'start', mode);
  }

  /** Where the pseudotime starts on the plot's axis (the pseudotime as computed): the drop found, or Manual's Offset
   *  (counted on the reversed axis when flipped); null: As drawn, or no plot. */
  startMarker(key: string): number | null {
    const d = this.startPlot[key];
    if (!d) return null;
    const mode = this.startMode(key);
    if (mode === COUNTS_DROP) return d.position;
    if (mode !== MANUAL) return null;
    const v = steps.values[key] ?? {};
    const offset = num(v.start_offset, 0);
    return v.flip === true ? (((-offset % 1) + 1) % 1) : offset;
  }

  /** What the Start plot of `key` should be now: '' = leave it (As drawn, a run or Python busy), 'clear' (no
   *  pseudotime in the data), else what it is fitted for. */
  startWanted(key: string): string {
    if (!key || this.startMode(key) === AS_DRAWN || steps.busy || runtime.status !== 'ready') return '';
    const name = this.keyAdded(key);
    if (!this.fitted(name)) return 'clear';
    return `${name}|${this.smoothing(key)}`;
  }

  /** Fit the Start plot (pseudotime.estimate_start) for the pseudotime and Smoothing of `key`; the latest call wins. */
  async loadStart(key: string) {
    const name = this.keyAdded(key);
    const smoothing = this.smoothing(key);
    const n = (this.startSeq[key] = (this.startSeq[key] ?? 0) + 1);
    let res: PseudotimeStart | null = null;
    let why = '';
    try {
      res = await runtime.backend.call('pseudotime.estimate_start', { key: name, smoothing });
    } catch (e) {
      const info = toErrorInfo(e);
      if (info.type === 'Stopped') return;
      why = info.message.split('\n')[0] || info.type;
      if (!isLoadFirst(why)) log.event(`Guided Pseudotime · Start · ${info.type}: ${why}`);
    }
    if (this.startSeq[key] !== n) return;
    const { [key]: _, ...rest } = this.startPlot;
    this.startPlot = res ? { ...rest, [key]: res } : rest;
    this.startWhy = { ...this.startWhy, [key]: why };
  }

  clearStart(key: string) {
    this.startSeq[key] = (this.startSeq[key] ?? 0) + 1;
    if (!(key in this.startPlot) && !this.startWhy[key]) return;
    const { [key]: _, ...rest } = this.startPlot;
    this.startPlot = rest;
    this.startWhy = { ...this.startWhy, [key]: '' };
  }

  /** After a run of the step: the main plot shows the fit (as the notebook does). */
  ran(key: string) {
    if (steps.schema(key)?.name === GP) void this.showCurve(key);
  }

  reset() {
    this.drawing = null;
    this.drawn = {};
    this.signal = {};
    this.curve = null;
    this.curveOn = false;
    for (const k of Object.keys(this.startSeq)) this.startSeq[k]++;
    this.startPlot = {};
    this.startWhy = {};
    this.closedPaths = {};
    this.dropCounts();
  }
}

export const pseudotime = new Pseudotime();
steps.ranHooks.push((key) => pseudotime.ran(key));

// a new or closed dataset (steps.reset empties the list) starts over; a drawing whose data went away ends; Cells'
// counts are asked again when the data changes
$effect.root(() => {
  $effect(() => {
    if (!steps.list.length) pseudotime.reset();
  });
  $effect(() => {
    const d = pseudotime.drawing;
    if (d && !embeddings(dataset.summary).some((o) => o.key === d.basis)) pseudotime.abandon(true);
  });
  $effect(() => {
    void dataset.summary;
    untrack(() => pseudotime.dropCounts());
  });
  // sclab's closed check for each drawn path (the label, Start's choices); Python must be up
  $effect(() => {
    if (runtime.status !== 'ready') return;
    for (const it of steps.items) {
      if (it.step.name !== GP) continue;
      const g = pseudotime.guide(it.key);
      if (g && g.path !== 'auto') untrack(() => void pseudotime.checkClosed(g.path));
    }
  });
  // the Start plot of the item the main plot follows: fitted again (debounced) when Smoothing, Key added or the data
  // change (dataset.summary is replaced only then), not on every panel refresh
  const startFor = $derived(pseudotime.key);
  const startWant = $derived(pseudotime.startWanted(startFor));
  $effect(() => {
    const key = startFor;
    const want = startWant;
    void dataset.summary;
    if (!want) return;
    if (want === 'clear') {
      untrack(() => pseudotime.clearStart(key));
      return;
    }
    const t = setTimeout(() => untrack(() => void pseudotime.loadStart(key)), START_DEBOUNCE_MS);
    return () => clearTimeout(t);
  });
});
