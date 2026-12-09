// Guided Pseudotime (StepPanel.dc.html `pseudotime`, LayoutB drawing mode; docs/contracts/guided-pseudotime-stages.md):
// one step whose panel has three sections, Cells · Order · Fit (Start ends Fit), as sclab dev42's stages.
// Cells: `cells_key` (an obs column, null: all cells) and `cells_values` (its categories; "All" leaves the value unset,
// so it follows sclab's default, every category of the column). Order: `order_method` (Draw | Auto), `order_rep` and
// `order_dims` (the embedding and its 2 components, set together and explicitly once the user touches Order), and the
// drawn path, the step's `guide` param ({path, basis, dims}: sclab.tools.cellflow.drawn_path's arguments), set as a
// value the user changed so it goes with every panel_state and run. Drawing switches the main plot to Order's embedding
// and components; a path drawn on other axes is stale (sclab's "Embedding changed · redraw the path"). Auto
// keeps the drawn path (Draw brings it back); a legacy guide of "auto" reads as Auto. While drawing, the plot controls
// and the View only switch are locked and the drag draws instead of panning; Finish turns the strokes into SVG path
// data in data coordinates.
// The notebook's buttons around the step are widget callbacks in sclab, not step actions: the fitted curve (drawn over
// the main plot) and the Start plot come from rpc's pseudotime.* methods.
// Start (sclab dev33, closed paths): where the pseudotime starts, the step's `start` param ("As drawn", "Total counts
// drop": the steepest drop of the total counts with its `smoothing`, "Manual": `start_offset` and `flip`), applied by
// the run. Its plot (pseudotime.estimate_start: log1p total counts along the pseudotime as computed) follows the
// pseudotime in the data and Smoothing; its marker follows the mode, and Offset and Flip in Manual.
// Order · Auto method (sclab dev44-48; HANDOFF "Order · Auto method"): `order_auto` Polar | Principal curve. Polar takes
// exactly 2 components; Principal curve searches `order_dims` (chips for the first min(10, n) components, all by
// default) with an optional fit subset (`order_fit_key`, `order_fit_values`: unset = all), and has a Shape (`order_shape`
// Closed | Open). Open uses its components as they are, takes only Start "As drawn", and Start at (`root_key`,
// `root_values`: none by default) sets its direction. After a Principal curve run, panel_state's `loop_fit` / `path_fit`
// give the result block and the Show curve overlay, while Order still holds the run's embedding and components.
// Previews (sclab dev49; HANDOFF "Previews"): none adds a History entry. Cells: live greying of the cells outside the
// selection (and, for Principal curve, the fit subset at 35%) while the step's panel is in view and the main plot shows
// Order's embedding. Order: "Preview order" (step action preview_order: Cells and Order only, obs["drawn_path"]) colors
// the cells by the initial order (Color by order; a run turns it off), draws Polar's curve (panel_state polar_fit) or
// Principal curve's, and shows its block ("Curve through N cells"). Fit: "Preview fits" (preview_fits: panel_state
// fit_preview) opens the plot tab "Pseudotime · fit preview" (dots from rpc's pseudotime.fit_dots); the SNR slider is
// its min SNR, live. Both read "Out of date" ("Update preview") once the settings they were made from change.
// Cells from selection (HANDOFF "Cells from selection"; gpSelection.ts): a Source "Category | Selection" for Cells and,
// for Principal curve, the fit subset. Selection keeps a snapshot of the Select tab's selection (never followed live),
// sent as `cells_selection` / `order_fit_selection` with the category keys None; leaving it sends None (sclab keeps
// values passed). The snapshot is part of the previews' signatures and greys the plot (its cells).
import { fmtCount } from '../nb';
import { untrack } from 'svelte';
import type { FitDots, FitPreview, LoopFit, PathFit, PolarFit, PseudotimeCurve, PseudotimeGuide, PseudotimeStart } from '../backend';
import { summaryOf } from '../plot/select';
import { dataset } from './dataset.svelte';
import {
  isActive,
  paramOf,
  SEL_PARAM,
  selReasonOwner,
  selValues,
  snapChanged,
  snapFromParam,
  snapOf,
  subsetReason,
  type GpSnap,
  type GpSrc,
  type GpSub,
} from './gpSelection';
import { log } from './log.svelte';
import { axisIndex, axisKey, basisName, componentName, dimsOf, embeddings, MAIN, plots, type PlotControls } from './plots.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { selectRun } from './selectRun.svelte';
import { selection } from './selection.svelte';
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
/** `order_auto` (sclab dev44's POLAR, PRINCIPAL_CURVE) and `order_shape` (dev47's CLOSED, OPEN) */
export const POLAR = 'Polar';
export const PRINCIPAL = 'Principal curve';
export const CLOSED = 'Closed';
export const OPEN = 'Open';
/** Principal curve's chips: the embedding's first this many components (sclab's default order_dims) */
const SEARCH_MAX = 10;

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
  'Embedding changed · redraw the path',
  'Draw uses 2 components',
  'Draw needs exactly 2 components',
  'Auto uses 2 components for now',
  'Polar uses 2 components',
  'Choose an embedding',
]);
const isOrderReason = (r: string) =>
  ORDER_REASONS.has(r) ||
  /^(Embedding '|The path (needs|must)|Cannot use the path|No representation|'dims' must|No obs column|Principal curve needs|Fit (subset by|categories) '|Start (at|categories) ')/.test(r);
/** Order's reasons shown under Components */
export const DIMS_REASONS = new Set(['Auto uses 2 components for now', 'Polar uses 2 components', 'Draw uses 2 components', 'Principal curve needs 2+ components']);
/** Start other than As drawn on an open path (Draw) or, should Auto ever be open, in Auto */
export const NEEDS_CLOSED = 'Needs a closed path · end the drawing near its start';
const NEEDS_CLOSED_AUTO = 'Needs a closed path · use Draw in Order';
/** Start other than As drawn with Principal curve's Open shape (sclab's reason) */
export const OPEN_START = "Path is open · set Start to 'As drawn'";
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
  /** Principal curve's fitted curve (Show curve): 2 px ink at 70%, no halo, a "start" tick at vertex 0 and a chevron a
   *  sixth of the way round (closed) or an arrowhead at the end (open); Polar's (preview): the same line, the centre
   *  crosshair, a dashed "start" ray from the centre through vertex 0 and a chevron showing the direction */
  curve?: 'closed' | 'open' | 'polar';
  /** Polar: the centre on the plotted pair */
  centre?: Pt;
}

/** An Order preview: what it was made from (the Cells and Order settings) and what it found. */
export interface OrderPreview {
  sig: string;
  kind: 'polar' | 'principal' | 'draw';
  /** an open order (Principal curve Open, an open drawn path): sequential colors */
  open: boolean;
  /** selected cells with an order, and without one */
  ordered: number;
  tooFar: number;
  /** Principal curve: selected cells in its fit subset (null: no fit subset counted) */
  fit: number | null;
  /** Principal curve: "Loop in PC2 × PC5 · refined in 4 components" or "Path in 10 components" */
  resLine: string;
}

/** What the main plot shows of Guided Pseudotime's cell use (CellPlot): the Cells selection (cells outside it small
 *  and grey), Principal curve's fit subset (selected cells outside it at 35%), the initial order as colors, and the
 *  corner legend's levels. */
export interface CellUse {
  cells: UseSpec | null;
  fit: UseSpec | null;
  order: { scale: 'twilight' | 'viridis'; flip: boolean } | null;
  legend: ('fit' | 'ordered' | 'unused')[];
}

/** Cells of a subset: a column's categories, or a selection snapshot's cells (1 = in, the cells in obs order). */
export type UseSpec = { column: string; values: string[] } | { mask: Uint8Array };

/** A subset's source as the user set it (absent: from the value sclab keeps), its snapshot, and the category it had
 *  before Selection (back to Category brings it back). */
interface SelSide {
  src: GpSrc;
  snap: GpSnap | null;
  prev: { key: string | null; values: unknown[] | null } | null;
}

/** The fit preview for the panel and its tab: sclab's fit_preview with the SNR slider as min SNR (live). */
export interface FitPreviewShown {
  data: FitPreview;
  minSnr: number;
  used: number;
  /** "9 of 16 components used · min SNR 0.30" */
  summary: string;
  stale: boolean;
}

/** Enabled tooltips (sclab's action help) when the panel has none */
const PREVIEW_ORDER_HELP = 'Order the cells (stages Cells and Order) without fitting';
/** obs column of the initial order (sclab's) */
export const ORDER_COLUMN = 'drawn_path';
/** A category value as plot.color names it (Python's str: True, not true). */
const catText = (v: unknown) => (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v));

/** Principal curve's result for the panel and the plot (panel_state loop_fit / path_fit, still valid for Order). */
export interface OrderResult {
  open: boolean;
  rep: string;
  /** the curve's columns (the embedding's positions) */
  columns: number[];
  /** points x columns: closed, or start to end */
  curve: number[][];
  /** Closed: the loop's plane; [] for Open */
  plane: number[];
  /** Closed: the refits' columns; Open: the columns used */
  dims: number[];
  /** Closed: the ring score; null for Open */
  ring: number | null;
  tooFar: number;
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
  /** Order previews per step item */
  orderPrev = $state.raw<Record<string, OrderPreview>>({});
  /** who made the last Order of each item: a run or a preview (its curve in loop_fit / path_fit is the preview's) */
  orderBy = $state.raw<Record<string, 'run' | 'preview'>>({});
  /** Color by order: on after an Order preview, off after a run */
  colorOrder = $state(false);
  /** Fit previews per step item: the settings they were made from */
  fitPrev = $state.raw<Record<string, { sig: string }>>({});
  /** Preview fits' dots per step item */
  fitDots = $state.raw<Record<string, FitDots>>({});
  /** the fitted curve over the main plot, and whether it shows */
  curve = $state.raw<PseudotimeCurve | null>(null);
  curveOn = $state(false);
  /** Principal curve's Show curve (on after a run) */
  orderCurveOn = $state(true);
  /** "Start set to As drawn" under Shape, per item: Open changed Start (gone when Shape changes) */
  startNote = $state.raw<Record<string, boolean>>({});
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
  /** Selection sources and snapshots the user set, per item and subset (absent: from the values sclab keeps) */
  selSide = $state.raw<Record<string, Partial<Record<GpSub, SelSide>>>>({});
  /** "Use current selection" in flight ('' none; a mask is stored first) */
  taking = $state<GpSub | ''>('');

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

  /** Auto's method: Polar (sclab's default, also for a record without it) | Principal curve. */
  autoMethod(key: string): 'polar' | 'principal' {
    return steps.values[key]?.order_auto === PRINCIPAL ? 'principal' : 'polar';
  }

  /** Order is Auto · Principal curve. */
  isPrincipal(key: string): boolean {
    return this.mode(key) === 'auto' && this.autoMethod(key) === 'principal';
  }

  /** Principal curve of Shape Open. */
  isOpenShape(key: string): boolean {
    return this.isPrincipal(key) && steps.values[key]?.order_shape === OPEN;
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

  /** Cells taking part (null: not known yet). Selection: the snapshot's. */
  nCells(key: string): number | null {
    if (this.srcOf(key, 'cells') === 'selection') return this.snapOf(key, 'cells')?.n ?? 0;
    const n = dataset.summary?.n_obs ?? 0;
    const col = this.cellsKey(key);
    if (!col) return n;
    const c = this.countsOf(col);
    if (!c) return null;
    return this.cellsValues(key).reduce<number>((a, v) => a + (c[String(v)] ?? 0), 0);
  }

  // ---------------------------------------------------------------- Cells from selection

  /** A subset's source: as the user set it, else Selection while sclab keeps a selection for it. */
  srcOf(key: string, sub: GpSub): GpSrc {
    const s = this.selSide[key]?.[sub];
    if (s) return s.src;
    return isActive(steps.values[key]?.[SEL_PARAM[sub]]) ? 'selection' : 'category';
  }

  /** A subset's snapshot (null: none): the user's, else one read from the value sclab keeps. */
  snapOf(key: string, sub: GpSub): GpSnap | null {
    const s = this.selSide[key]?.[sub];
    if (s) return s.snap;
    return snapFromParam(steps.values[key]?.[SEL_PARAM[sub]], basisName);
  }

  /** Principal curve fits to a selection snapshot (Fit subset's Source is Selection). */
  fitFromSel(key: string): boolean {
    return this.isPrincipal(key) && this.srcOf(key, 'order_fit') === 'selection';
  }

  private side(key: string, sub: GpSub): SelSide {
    return this.selSide[key]?.[sub] ?? { src: this.srcOf(key, sub), snap: this.snapOf(key, sub), prev: null };
  }

  private putSide(key: string, sub: GpSub, s: SelSide) {
    this.selSide = { ...this.selSide, [key]: { ...this.selSide[key], [sub]: s } };
  }

  /** Why a subset's controls can't change now ('' = they can): Cells as the panel, the fit subset as Order. */
  subLock(key: string, sub: GpSub): string {
    return sub === 'cells' ? this.lockReason() : this.orderLock(key);
  }

  /** Source Category | Selection. Selection leaves the category out (None; back to Category brings it back) and sends
   *  the snapshot, if any; Category sends no selection (None). */
  setSrc(key: string, sub: GpSub, src: GpSrc) {
    if (this.subLock(key, sub) || src === this.srcOf(key, sub)) return;
    const s = this.side(key, sub);
    const ck = sub === 'cells' ? 'cells_key' : 'order_fit_key';
    const cv = sub === 'cells' ? 'cells_values' : 'order_fit_values';
    if (src === 'selection') {
      const col = sub === 'cells' ? this.cellsKey(key) : this.subsetKey(key, 'order_fit');
      const vals = steps.values[key]?.[cv];
      this.putSide(key, sub, { ...s, src, prev: col ? { key: col, values: Array.isArray(vals) ? [...vals] : null } : null });
      if (col) {
        steps.setValue(key, ck, null);
        steps.unsetValue(key, cv);
      }
    } else {
      this.putSide(key, sub, { ...s, src, prev: null });
      if (s.prev?.key) {
        steps.setValue(key, ck, s.prev.key);
        if (s.prev.values) steps.setValue(key, cv, s.prev.values);
        else steps.unsetValue(key, cv);
      }
    }
    this.syncSel(key);
  }

  /** Use current selection (or Update from selection): the snapshot of the Select tab's selection, as Keep / Drop
   *  send it (as code, or a mask stored first). */
  async useSelection(key: string, sub: GpSub) {
    const sel = selection.current;
    if (!sel || !sel.count || this.subLock(key, sub) || this.taking || selection.pending) return;
    this.taking = sub;
    try {
      const fp = await selectRun.paramsOf(sel);
      const snap = snapOf(sel, paramOf(fp, sel.count), summaryOf(sel));
      this.putSide(key, sub, { ...this.side(key, sub), src: 'selection', snap });
      this.syncSel(key);
    } catch (e) {
      const info = toErrorInfo(e);
      if (info.type !== 'Stopped') toasts.push('error', `Can't use the selection · ${info.message.split('\n')[0] || info.type}`);
    } finally {
      this.taking = '';
    }
  }

  /** × on the snapshot card: no snapshot (Selection stays the source). */
  clearSnap(key: string, sub: GpSub) {
    if (this.subLock(key, sub)) return;
    this.putSide(key, sub, { ...this.side(key, sub), snap: null });
    this.syncSel(key);
  }

  /** The selection values sent follow the sources: a snapshot while Selection (the fit subset: Principal curve only),
   *  else None. A source read from sclab's values becomes the user's first, so switching the method away and back
   *  keeps it. */
  syncSel(key: string) {
    for (const sub of ['cells', 'order_fit'] as const) if (!this.selSide[key]?.[sub]) this.putSide(key, sub, this.side(key, sub));
    const want = selValues({
      cells: { src: this.srcOf(key, 'cells'), snap: this.snapOf(key, 'cells') },
      fit: { src: this.srcOf(key, 'order_fit'), snap: this.snapOf(key, 'order_fit') },
      principal: this.isPrincipal(key),
    });
    for (const [p, v] of Object.entries(want)) {
      const cur = steps.values[key]?.[p] ?? null;
      if (JSON.stringify(cur) !== JSON.stringify(v)) steps.setValue(key, p, v);
    }
  }

  /** The current selection differs from a subset's snapshot (only while there is a selection). */
  snapChanged(key: string, sub: GpSub): boolean {
    return snapChanged(this.snapOf(key, sub), selection.current);
  }

  /** The subsets' own reasons in Selection ('' none): no snapshot, 0 cells, a removed column. */
  selReasons(key: string): { cells: string; fit: string } {
    const obs = (dataset.summary?.obs ?? []).map((o) => o.name);
    return {
      cells: this.srcOf(key, 'cells') === 'selection' ? subsetReason('cells', this.snapOf(key, 'cells'), obs) : '',
      fit: this.fitFromSel(key) ? subsetReason('order_fit', this.snapOf(key, 'order_fit'), obs) : '',
    };
  }

  /** The reason under a subset's snapshot card ('' none): its own, else sclab's about its selection. */
  snapWhy(key: string, sub: GpSub): string {
    const sr = this.selReasons(key);
    const own = sub === 'cells' ? sr.cells : sr.fit;
    if (own) return own;
    const r = steps.panels[key]?.reason ?? '';
    const v = steps.values[key] ?? {};
    return r && selReasonOwner(r, v.cells_selection as never, v.order_fit_selection as never) === sub ? r : '';
  }

  /** A snapshot's cells for the plot: none greys all; cells not known (or, for Cells, all of them) grey nothing. */
  private snapUse(snap: GpSnap | null, whole: boolean): UseSpec | null {
    const n = dataset.summary?.n_obs ?? 0;
    if (!snap || !n) return null;
    if (!snap.n) return { mask: new Uint8Array(n) };
    if (!snap.cells || snap.cells.length !== n || (!whole && snap.n >= n)) return null;
    return { mask: snap.cells };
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
    if (Array.isArray(v) && v.every((d) => Number.isInteger(d)) && (v.length || this.isPrincipal(key))) return v as number[];
    // Principal curve unset: sclab searches the first min(10, n)
    if (this.isPrincipal(key)) return this.searchable(this.orderRep(key));
    const g = this.guide(key);
    return g ? [...g.dims] : [0, 1];
  }

  /** Principal curve's chips: the first min(10, n) components of `rep`. */
  searchable(rep: string): number[] {
    return Array.from({ length: Math.min(SEARCH_MAX, this.width(rep)) }, (_, i) => i);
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
    this.syncSel(key);
  }

  /** Embedding: the components kept when it has them, else its first two (as many as before). */
  setOrderRep(key: string, rep: string) {
    if (this.orderLock(key)) return;
    // Principal curve: all of the new embedding's first 10
    if (this.isPrincipal(key)) return this.setOrder(key, rep, this.searchable(rep));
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

  /** Auto method: Principal curve searches all of the first 10; Polar takes 2 (the first two kept, else the first two
   *  of the embedding). */
  setAutoMethod(key: string, m: 'polar' | 'principal') {
    if (this.orderLock(key) || m === this.autoMethod(key)) return;
    const rep = this.orderRep(key);
    const dims = this.orderDims(key);
    steps.setValue(key, 'order_auto', m === 'principal' ? PRINCIPAL : POLAR);
    if (m === 'principal') this.setOrder(key, rep, this.searchable(rep));
    else if (dims.length !== 2) this.setOrder(key, rep, dims.length > 2 ? dims.slice(0, 2) : [0, 1]);
    this.syncSel(key);
  }

  /** Shape: Open sets Start to As drawn (an open path has no loop to start from) and says so under Shape when that
   *  changed it; any Shape change drops the note. */
  setShape(key: string, shape: 'closed' | 'open') {
    if (this.orderLock(key) || (steps.values[key]?.order_shape === OPEN) === (shape === 'open')) return;
    const note = shape === 'open' && this.startMode(key) !== AS_DRAWN;
    if (note) steps.setValue(key, 'start', AS_DRAWN);
    this.startNote = { ...this.startNote, [key]: note };
    steps.setValue(key, 'order_shape', shape === 'open' ? OPEN : CLOSED);
  }

  /** Principal curve's chip for component `d`: pressed = searched (used, Open); kept in the chips' order. */
  toggleSearchDim(key: string, d: number) {
    if (this.orderLock(key)) return;
    const rep = this.orderRep(key);
    const dims = this.orderDims(key);
    const on = dims.includes(d);
    const chips = this.searchable(rep);
    // components beyond the chips (a replayed record) stay
    const rest = dims.filter((x) => !chips.includes(x));
    this.setOrder(key, rep, [...chips.filter((x) => (x === d ? !on : dims.includes(x))), ...rest]);
  }

  /** A subset column of Order (`order_fit`: Fit subset by, `root`: Start at; null: none). */
  subsetKey(key: string, prefix: 'order_fit' | 'root'): string | null {
    const v = steps.values[key]?.[`${prefix}_key`];
    return typeof v === 'string' && v ? v : null;
  }

  subsetValues(key: string, prefix: 'order_fit' | 'root'): unknown[] {
    const v = steps.values[key]?.[`${prefix}_values`];
    return Array.isArray(v) ? v : [];
  }

  /** A new column: Fit categories follow sclab's default again (all); Start categories are cleared (none). */
  setSubsetKey(key: string, prefix: 'order_fit' | 'root', column: string | null) {
    if (this.orderLock(key)) return;
    steps.setValue(key, `${prefix}_key`, column);
    if (prefix === 'order_fit') steps.unsetValue(key, 'order_fit_values');
    else steps.setValue(key, 'root_values', []);
  }

  /** All: Fit categories follow the default (every category), Start categories list them all; None: []. */
  setSubsetAll(key: string, prefix: 'order_fit' | 'root', all: boolean, categories: unknown[]) {
    if (this.orderLock(key)) return;
    if (!all) steps.setValue(key, `${prefix}_values`, []);
    else if (prefix === 'order_fit') steps.unsetValue(key, 'order_fit_values');
    else steps.setValue(key, 'root_values', [...categories]);
  }

  setSubsetValues(key: string, prefix: 'order_fit' | 'root', values: unknown[]) {
    if (!this.orderLock(key)) steps.setValue(key, `${prefix}_values`, values);
  }

  /** Principal curve's last Order (a run's or a preview's), while Order still holds its embedding, components and
   *  Shape (null: none). */
  result(key: string): OrderResult | null {
    if (!key || !this.isPrincipal(key)) return null;
    const p = steps.panels[key];
    const open = this.isOpenShape(key);
    const f: LoopFit | PathFit | null | undefined = open ? p?.path_fit : p?.loop_fit;
    if (!f || !Array.isArray(f.curve) || !Array.isArray(f.columns)) return null;
    const sorted = (a: number[]) => JSON.stringify([...a].sort((x, y) => x - y));
    if (f.rep !== this.orderRep(key) || sorted(f.columns) !== sorted(this.orderDims(key))) return null;
    const loop = open ? null : (f as LoopFit);
    return {
      open,
      rep: f.rep,
      columns: f.columns,
      curve: f.curve,
      plane: loop?.plane ?? [],
      dims: f.dims ?? f.columns,
      ring: loop && typeof loop.hole === 'number' ? loop.hole : null,
      tooFar: typeof f.too_far === 'number' ? f.too_far : 0,
    };
  }

  /** Polar's last Order (panel_state polar_fit), while Order is Polar on its embedding and components (null: none). */
  polarFit(key: string): PolarFit | null {
    if (!key || this.mode(key) !== 'auto' || this.autoMethod(key) !== 'polar') return null;
    const f = steps.panels[key]?.polar_fit;
    if (!f || !Array.isArray(f.curve) || !Array.isArray(f.columns) || !Array.isArray(f.centre)) return null;
    const sorted = (a: number[]) => JSON.stringify([...a].sort((x, y) => x - y));
    if (f.rep !== this.orderRep(key) || sorted(f.columns) !== sorted(this.orderDims(key))) return null;
    return f;
  }

  /** Why Show curve can't draw now ('' = it can): the main plot shows another embedding, or a component the curve
   *  wasn't fitted in ("Curve isn't fitted in PC15"). */
  curveOff(key: string): string {
    const r = this.result(key) ?? this.polarFit(key);
    if (!r) return '';
    const c = plots.mainControls;
    if (c.data_key !== r.rep) {
      const name = basisName(r.rep);
      return `Curve is in ${name} · plot ${name} to see it`;
    }
    const width = embeddings(dataset.summary).find((o) => o.key === c.data_key)?.width ?? 0;
    for (const a of [c.selected_axes_1, c.selected_axes_2]) {
      const i = axisIndex(c.data_key, a, width);
      if (i >= 0 && !r.columns.includes(i)) return `Curve isn't fitted in ${componentName(c.data_key, i)}`;
    }
    return '';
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
    // Polar and Principal curve are closed, unless of Shape Open (sclab's _closed)
    if (this.mode(key) === 'auto') return !this.isOpenShape(key);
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
    return this.needsClosed(key);
  }

  /** Why Start's other modes are off on an open path: Draw's, Principal curve Open's, else Auto's. */
  needsClosed(key: string): string {
    if (this.mode(key) === 'draw') return NEEDS_CLOSED;
    return this.isOpenShape(key) ? OPEN_START : NEEDS_CLOSED_AUTO;
  }

  /** What blocks Run, per section ('' = nothing): sclab's reason in the section it belongs to; Order without a drawn
   *  path (sclab would fall back to an obs["drawn_path"] left by an earlier run, which a replay can't rebuild); Start
   *  on an open path. */
  sections(key: string): Record<Section, string> {
    const r = steps.panels[key]?.reason ?? '';
    // Selection: the snapshot's own reasons first; sclab's about a selection (a missing column, a stored selection
    // gone, a stale mask) go to the subset it belongs to
    const sr = this.selReasons(key);
    const v = steps.values[key] ?? {};
    const owner = r ? selReasonOwner(r, v.cells_selection as never, v.order_fit_selection as never) : '';
    const cells = sr.cells || (isCellsReason(r) || owner === 'cells' ? r : '');
    // none for Order while its path is being drawn
    const drawing = this.drawing?.key === key;
    const order = drawing
      ? ''
      : this.mode(key) === 'draw' && !this.drawnGuide(key)
        ? 'Draw a path first'
        : DIMS_REASONS.has(r)
          ? r
          : sr.fit || (isOrderReason(r) || owner === 'order_fit' ? r : '');
    return { cells, order, fit: this.startOpenWhy(key) };
  }

  /** A section's one-line status (shown collapsed). */
  status(key: string, sec: Section): string {
    if (sec === 'cells') {
      const n = this.nCells(key);
      const all = dataset.summary?.n_obs ?? 0;
      return n === null ? fmtCount(all, 'cell') : `${fmtN(n)} of ${fmtCount(all, 'cell')}`;
    }
    if (sec === 'order') {
      const rep = this.orderRep(key);
      const dims = this.orderDims(key);
      if (this.isOpenShape(key)) return `Auto · Principal curve · Open · ${basisName(rep)} · ${fmtCount(dims.length, 'component')}`;
      if (this.isPrincipal(key)) return `Auto · Principal curve · ${basisName(rep)} · search ${dims.length}`;
      if (this.mode(key) === 'auto') return `Auto · Polar · ${basisName(rep)} · ${this.axesText(rep, dims)}`;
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

  // ---------------------------------------------------------------- previews

  /** The step's panel of `key` is in view: Analyze, the Step tab on this item, the inspector docked or peeking. */
  stepOpen(key: string): boolean {
    return !!key && ui.section === 'analyze' && ui.tab === 'step' && steps.sel === key && (!ui.inspCollapsed || ui.peek === 'step');
  }

  /** What the Cells settings are (the previews' staleness). */
  private cellsSig(key: string): string {
    const v = steps.values[key] ?? {};
    const col = this.cellsKey(key);
    return JSON.stringify([col, col ? (v.cells_values ?? null) : null, this.srcOf(key, 'cells'), v.cells_selection ?? null]);
  }

  /** What the Cells and Order settings are: an Order preview made from others is out of date. */
  orderSig(key: string): string {
    const v = steps.values[key] ?? {};
    const auto = this.mode(key) === 'auto';
    const pr = this.isPrincipal(key);
    const open = this.isOpenShape(key);
    const fitKey = this.subsetKey(key, 'order_fit');
    return JSON.stringify([
      this.cellsSig(key),
      this.mode(key),
      auto ? this.autoMethod(key) : '',
      pr ? (open ? OPEN : CLOSED) : '',
      this.orderRep(key),
      this.orderDims(key),
      pr ? [fitKey, fitKey ? (v.order_fit_values ?? null) : null, this.srcOf(key, 'order_fit'), v.order_fit_selection ?? null] : null,
      open ? [this.subsetKey(key, 'root'), v.root_values ?? null] : null,
      v.residue_threshold ?? null,
      auto ? null : (this.drawnGuide(key)?.path ?? null),
    ]);
  }

  /** ... and Fit on and Roughness (not SNR: the fit preview's min SNR, live). */
  private fitSig(key: string): string {
    const v = steps.values[key] ?? {};
    return JSON.stringify([this.orderSig(key), v.use_rep ?? null, v.roughness ?? null]);
  }

  /** The Order preview is out of date: Cells or Order changed since. */
  orderStale(key: string): boolean {
    const p = this.orderPrev[key];
    return !!p && p.sig !== this.orderSig(key);
  }

  /** Why an action of the step can't start now ('' = it can): drawing, view only, a step running, Python. */
  private actLock(): string {
    if (this.drawing) return 'Finish or abandon drawing first';
    if (ui.viewOnly) return 'Not available for view-only data';
    if (steps.busy || this.pending) return 'Locked while running';
    if (runtime.status !== 'ready') return 'Python not ready';
    return '';
  }

  /** Why Preview order is off ('' = on): a lock, the first section reason, else sclab's (the action's tooltip). */
  previewOrderBlock(key: string): string {
    const lock = this.actLock();
    if (lock) return lock;
    const s = this.sections(key);
    if (s.cells || s.order) return s.cells || s.order;
    const a = steps.panels[key]?.actions?.preview_order;
    if (!a) return 'Preview not available';
    return a.enabled ? '' : a.tooltip || 'Preview not available';
  }

  /** Preview order's tooltip: why it's off, else what it does. */
  previewOrderTip(key: string): string {
    return this.previewOrderBlock(key) || steps.panels[key]?.actions?.preview_order?.tooltip || PREVIEW_ORDER_HELP;
  }

  /** Why Preview fits is off ('' = on): a lock, else sclab's ("Preview the order first", "Choose a 'Use
   *  representation'", the Cells reason). */
  previewFitsBlock(key: string): string {
    const lock = this.actLock();
    if (lock) return lock;
    // the Cells reason (sclab's own is in the action's tooltip; Selection without a snapshot is the app's)
    const cells = this.sections(key).cells;
    if (cells) return cells;
    const a = steps.panels[key]?.actions?.preview_fits;
    if (!a) return 'Preview not available';
    return a.enabled ? '' : a.tooltip || 'Preview not available';
  }

  /** Preview order: Cells and Order as a run does them, no history. Then the main plot shows Order's embedding (Principal
   *  curve Closed: the loop plane; else Order's first two components) colored by the initial order, with the curve. */
  async previewOrder(key: string) {
    if (this.previewOrderBlock(key)) return;
    this.pending = 'order';
    let ok = false;
    try {
      ok = await steps.run(key, 'preview_order');
    } finally {
      this.pending = '';
    }
    if (!ok) return;
    // the preview's curve replaces a run's fitted-curve overlay (two loops on one plot are confusing)
    this.curveOn = false;
    const kind = this.mode(key) === 'draw' ? 'draw' : this.isPrincipal(key) ? 'principal' : 'polar';
    const counts = steps.panels[key]?.order_counts;
    const r = kind === 'principal' ? this.result(key) : null;
    this.orderPrev = {
      ...this.orderPrev,
      [key]: {
        sig: this.orderSig(key),
        kind,
        open: kind === 'principal' ? this.isOpenShape(key) : kind === 'draw' ? this.isClosed(key) === false : false,
        ordered: counts?.ordered ?? 0,
        tooFar: counts?.too_far ?? 0,
        fit: kind === 'principal' ? (counts?.fit ?? null) : null,
        resLine: r ? this.resultLine(r) : '',
      },
    };
    this.orderBy = { ...this.orderBy, [key]: 'preview' };
    this.colorOrder = true;
    this.orderCurveOn = true;
    const rep = this.orderRep(key);
    if (!embeddings(dataset.summary).some((o) => o.key === rep)) return;
    const pair = r && !r.open && r.plane.length === 2 ? r.plane : this.orderDims(key).slice(0, 2);
    plots.focus(MAIN);
    if (dimsOf(plots.mainControls) !== '2D') plots.setDims('2D');
    if (plots.mainControls.data_key !== rep) plots.update({ data_key: rep });
    if (pair.length === 2) {
      const ax: [string, string] = [axisKey(rep, pair[0]), axisKey(rep, pair[1])];
      const c = plots.mainControls;
      if (c.selected_axes_1 !== ax[0] || c.selected_axes_2 !== ax[1]) plots.update({ selected_axes_1: ax[0], selected_axes_2: ax[1] });
    }
  }

  /** Preview fits: Fit on along the current order (sclab's fit_preview), and its dots; opens its plot tab. */
  async previewFits(key: string) {
    if (this.previewFitsBlock(key)) return;
    this.pending = 'fit';
    try {
      if (!(await steps.run(key, 'preview_fits'))) return;
      this.fitPrev = { ...this.fitPrev, [key]: { sig: this.fitSig(key) } };
      const cellsKey = this.cellsKey(key);
      try {
        const dots = await runtime.backend.call('pseudotime.fit_dots', {
          use_rep: this.useRep(key),
          cells_key: cellsKey,
          cells_values: cellsKey ? ($state.snapshot(this.cellsValues(key)) as unknown[]) : null,
          cells_selection: ($state.snapshot(steps.values[key]?.cells_selection) ?? null) as Record<string, unknown> | null,
        });
        this.fitDots = { ...this.fitDots, [key]: dots };
      } catch (e) {
        const info = toErrorInfo(e);
        if (info.type !== 'Stopped') log.event(`Guided Pseudotime · fit preview dots · ${info.type}: ${info.message.split('\n')[0]}`);
      }
      plots.openFitPreview(key);
    } finally {
      this.pending = '';
    }
  }

  /** The fit preview of `key` (sclab's, until a run or an Order preview resets it), with the SNR slider as min SNR. */
  fitPreview(key: string): FitPreviewShown | null {
    const d = steps.panels[key]?.fit_preview;
    if (!d || !Array.isArray(d.snr) || !Array.isArray(d.columns)) return null;
    const minSnr = num(steps.values[key]?.min_snr, d.min_snr);
    const used = d.snr.filter((x) => x >= minSnr).length;
    const p = this.fitPrev[key];
    return {
      data: d,
      minSnr,
      used,
      summary: `${used} of ${fmtCount(d.columns.length, 'component')} used · min SNR ${minSnr.toFixed(2)}`,
      stale: !!p && (p.sig !== this.fitSig(key) || this.orderStale(key)),
    };
  }

  /** "Loop in PC2 × PC5 · refined in 4 components" (Closed) or "Path in 10 components" (Open). */
  resultLine(r: OrderResult): string {
    return r.open ? `Path in ${fmtCount(r.dims.length, 'component')}` : `Loop in ${this.axesText(r.rep, r.plane)} · refined in ${fmtCount(r.dims.length, 'component')}`;
  }

  /** Order's result block: the run's (Principal curve, still valid, not since replaced by a preview), else the Order
   *  preview's. `curve`: Show curve; `color`: Color by order (a preview exists). */
  orderBlock(key: string): { run: boolean; line: string; line2: string; sub: string; curve: boolean; color: boolean; stale: boolean } | null {
    const prev = this.orderPrev[key] ?? null;
    const r = this.result(key);
    if (r && this.orderBy[key] !== 'preview') {
      const ring = r.open || r.ring == null ? '' : `Ring score ${r.ring.toFixed(2)}`;
      const far = r.tooFar > 0 ? `${fmtN(r.tooFar)} too far from the curve` : '';
      return { run: true, line: this.resultLine(r), line2: '', sub: [ring, far].filter(Boolean).join(' · '), curve: true, color: !!prev, stale: false };
    }
    if (!prev) return null;
    const draw = prev.kind === 'draw';
    const what = draw ? 'path' : 'curve';
    return {
      run: false,
      line: draw ? `Path through ${fmtCount(prev.ordered, 'cell')}` : this.curveLine(prev),
      line2: prev.tooFar > 0 ? `${fmtN(prev.tooFar)} too far from the ${what}` : '',
      sub: prev.kind === 'principal' ? prev.resLine : '',
      curve: !draw,
      color: true,
      stale: this.orderStale(key),
    };
  }

  /** An Order preview's curve line: "Curve fit on 632 of 1,727 cells" when Principal curve's fit subset is smaller than
   *  Cells, else "Curve through N cells". */
  curveLine(prev: Pick<OrderPreview, 'kind' | 'ordered' | 'tooFar' | 'fit'>): string {
    const cells = prev.ordered + prev.tooFar;
    if (prev.kind === 'principal' && prev.fit !== null && prev.fit < cells) return `Curve fit on ${fmtN(prev.fit)} of ${fmtCount(cells, 'cell')}`;
    return `Curve through ${fmtCount(prev.ordered, 'cell')}`;
  }

  /** Color by order: on or off. */
  toggleColorOrder() {
    this.colorOrder = !this.colorOrder;
  }

  /** The main plot's cell use for controls `c` (null: none): while the step's panel is in view and the plot shows
   *  Order's embedding in 2D, not while drawing. */
  cellUse(c: PlotControls): CellUse | null {
    const key = this.key;
    if (!key || this.drawing || !this.stepOpen(key)) return null;
    if (c.data_key !== this.orderRep(key) || dimsOf(c) !== '2D') return null;
    const p = steps.panels[key];
    const strict = (opts: unknown, kept: unknown[]) => {
      const all = ((opts ?? []) as [string, unknown][]).map(([, v]) => catText(v));
      const on = kept.map(catText);
      return all.length > 0 && all.some((x) => !on.includes(x)) ? on : null;
    };
    const ck = this.cellsKey(key);
    const cv = ck ? strict(p?.params.cells_values?.options, this.cellsValues(key)) : null;
    // Selection: the snapshot's cells
    const cells: UseSpec | null =
      this.srcOf(key, 'cells') === 'selection' ? this.snapUse(this.snapOf(key, 'cells'), false) : ck && cv ? { column: ck, values: cv } : null;
    const fk = this.isPrincipal(key) ? this.subsetKey(key, 'order_fit') : null;
    const r = p?.reason ?? '';
    const fitOk = !!fk && !r.startsWith("Fit subset by '") && !r.startsWith("Fit categories '") && !!p?.params.order_fit_values?.visible;
    const fv = fitOk ? strict(p?.params.order_fit_values?.options, this.subsetValues(key, 'order_fit')) : null;
    const fit: UseSpec | null = this.fitFromSel(key) ? this.snapUse(this.snapOf(key, 'order_fit'), true) : fk && fv ? { column: fk, values: fv } : null;
    const prev = this.orderPrev[key];
    const hasOrder = !!dataset.summary?.obs.some((o) => o.name === ORDER_COLUMN);
    const order =
      this.colorOrder && prev && hasOrder
        ? { scale: prev.kind === 'polar' || !prev.open ? ('twilight' as const) : ('viridis' as const), flip: prev.kind === 'principal' && prev.open && !!p?.path_fit?.flipped }
        : null;
    const far = order ? (p?.order_counts?.too_far ?? prev?.tooFar ?? 0) : 0;
    const secShown = !this.isCollapsed(key, 'cells') || !this.isCollapsed(key, 'order');
    const legend: CellUse['legend'] = secShown && (cells || fit || far > 0) ? (fit ? ['fit', 'ordered', 'unused'] : ['ordered', 'unused']) : [];
    if (!cells && !fit && !order && !legend.length) return null;
    return { cells, fit, order, legend };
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
    // Principal curve (Show curve): projected onto the plotted pair of its embedding, when both are among its columns;
    // a preview's only while the step's panel is in view
    const blk = key && this.orderCurveOn ? this.orderBlock(key) : null;
    const shown = !!blk && blk.curve && (blk.run || this.stepOpen(key));
    const r = shown ? this.result(key) : null;
    const pf = shown && !r ? this.polarFit(key) : null;
    if (pf && pf.rep === c.data_key) {
      const [i, j] = [pf.columns.indexOf(ax[0]), pf.columns.indexOf(ax[1])];
      if (i >= 0 && j >= 0) {
        const pts = pf.curve.map((p): Pt => [p[i], p[j]]);
        if (pts.length) pts.push(pts[0]);
        if (pts.length >= 2) out.push({ pts, curve: 'polar', centre: [pf.centre[i], pf.centre[j]] });
      }
    }
    if (r && r.rep === c.data_key) {
      const [i, j] = [r.columns.indexOf(ax[0]), r.columns.indexOf(ax[1])];
      if (i >= 0 && j >= 0) {
        const pts = r.curve.map((p): Pt => [p[i], p[j]]);
        if (!r.open && pts.length) pts.push(pts[0]);
        if (pts.length >= 2) out.push({ pts, curve: r.open ? 'open' : 'closed' });
      }
    }
    return out;
  }

  /** The tag over the main plot naming its overlay ('' = none). */
  tag(c: PlotControls): string {
    // Principal curve's own overlay has no tag (its start tick says what it is)
    const o = this.overlays(c).filter((x) => !x.curve);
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

  /** Why Plot fitted curve is off ('' = on). */
  actionBlock(key: string): string {
    if (ui.viewOnly) return 'Not available for view-only data';
    if (steps.busy || this.pending) return 'Locked while running';
    if (runtime.status !== 'ready') return 'Python not ready';
    if (this.drawing?.key === key) return 'Finish or abandon drawing first';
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

  /** The fitted curve over the main plot, which shows "Use representation" colored by the pseudotime. */
  async showCurve(key: string, overlay = true) {
    const name = this.keyAdded(key);
    const res = await this.act('curve', 'Plot fitted curve', () => runtime.backend.call('pseudotime.curve', { key: name }));
    if (!res) return;
    this.curve = res;
    this.curveOn = overlay;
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

  /** After a run of the step: the main plot shows the fit (as the notebook does). Principal curve: Show curve's curve
   *  instead of the fitted curve, and while the plot shows the curve's embedding, a Closed run plots the loop plane. */
  async ran(key: string) {
    if (steps.schema(key)?.name !== GP) return;
    const principal = this.isPrincipal(key);
    this.orderCurveOn = true;
    // the run's Order replaces a preview's; Color by order goes off (the plot shows the pseudotime)
    this.orderBy = { ...this.orderBy, [key]: 'run' };
    this.colorOrder = false;
    await this.showCurve(key, !principal);
    const r = principal ? this.result(key) : null;
    const c = plots.mainControls;
    if (r && !r.open && r.plane.length === 2 && c.data_key === r.rep && dimsOf(c) === '2D') {
      const ax: [string, string] = [axisKey(r.rep, r.plane[0]), axisKey(r.rep, r.plane[1])];
      if (c.selected_axes_1 !== ax[0] || c.selected_axes_2 !== ax[1]) plots.update({ selected_axes_1: ax[0], selected_axes_2: ax[1] });
    }
  }

  /** Show curve: on or off. */
  toggleOrderCurve() {
    this.orderCurveOn = !this.orderCurveOn;
  }

  reset() {
    this.drawing = null;
    this.drawn = {};
    this.orderPrev = {};
    this.orderBy = {};
    this.colorOrder = false;
    this.fitPrev = {};
    this.fitDots = {};
    this.curve = null;
    this.curveOn = false;
    this.orderCurveOn = true;
    this.startNote = {};
    for (const k of Object.keys(this.startSeq)) this.startSeq[k]++;
    this.startPlot = {};
    this.startWhy = {};
    this.closedPaths = {};
    this.selSide = {};
    this.taking = '';
    this.dropCounts();
  }
}

export const pseudotime = new Pseudotime();
steps.ranHooks.push((key) => void pseudotime.ran(key));
// the Genes tab's trend along a pseudotime of a closed path: a spline with period 1 (sclab's pseudotime runs 0 to 1)
plots.periodOf = (x) => {
  const it = steps.items.find((i) => i.step.name === 'guided_pseudotime' && pseudotime.keyAdded(i.key) === x);
  return it && pseudotime.fitted(x) && pseudotime.isClosed(it.key) ? 1 : null;
};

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
