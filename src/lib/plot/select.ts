// Cell selection. The geometry, in data coordinates on the plotted positions (typed arrays, no DOM): which cells a
// box, a lasso polygon or a 1D range takes, and how shapes combine (replace, add, subtract). Masks are Uint8Array, 1 =
// selected; cells with a NaN coordinate are never selected. Fast for 1M cells: a bounding box prefilter, and the lasso
// tests each cell only against the polygon edges of its horizontal band. The Select tab's filter cards (one per obs
// column: categories, a boolean, a number range), their masks and texts. And the selection record (state/selection
// holds it): filters AND shapes in sclab's filter_rows format, its summary, "as code" or "as mask" with the reason
// (toFilterParams), and the History text of a filter_rows / apply_label entry.
import { fmtCount } from '../nb.ts';
import type { PlotColor } from '../backend/protocol';

export type Pt = [number, number];
/** how a shape combines with the selection before it: plain drag, Shift+drag, Alt+drag */
export type SelOp = 'set' | 'add' | 'sub';
/** a lasso or box drawn on the plot (data coordinates) */
export type DrawnShape = { type: 'box'; x: [number, number]; y: [number, number] } | { type: 'lasso'; polygon: Pt[] };

/** Cells inside the box [x0, x1] × [y0, y1] (ends in either order, inclusive). A box of zero width or height takes none. */
export function inBox(x: ArrayLike<number>, y: ArrayLike<number>, x0: number, x1: number, y0: number, y1: number): Uint8Array {
  const n = x.length;
  const m = new Uint8Array(n);
  const [ax, bx] = x0 <= x1 ? [x0, x1] : [x1, x0];
  const [ay, by] = y0 <= y1 ? [y0, y1] : [y1, y0];
  // NaN ends fail these too
  if (!(bx > ax) || !(by > ay)) return m;
  for (let i = 0; i < n; i++) {
    const a = x[i];
    const b = y[i];
    if (a >= ax && a <= bx && b >= ay && b <= by) m[i] = 1;
  }
  return m;
}

/** Cells inside the polygon (closed implicitly; even-odd rule). Fewer than 3 finite vertices take none. */
export function inPolygon(x: ArrayLike<number>, y: ArrayLike<number>, poly: readonly Pt[]): Uint8Array {
  const n = x.length;
  const m = new Uint8Array(n);
  const P = poly.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const V = P.length;
  if (V < 3) return m;
  const px = new Float64Array(V);
  const py = new Float64Array(V);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let k = 0; k < V; k++) {
    px[k] = P[k][0];
    py[k] = P[k][1];
    minX = Math.min(minX, px[k]);
    maxX = Math.max(maxX, px[k]);
    minY = Math.min(minY, py[k]);
    maxY = Math.max(maxY, py[k]);
  }
  if (!(maxX > minX) || !(maxY > minY)) return m;
  // edges bucketed by horizontal band (CSR): a cell tests only the edges spanning its band
  const B = Math.max(1, Math.min(256, V));
  const bh = (maxY - minY) / B;
  const band = (v: number) => Math.min(B - 1, Math.max(0, Math.floor((v - minY) / bh)));
  const start = new Int32Array(B + 1);
  for (let k = 0; k < V; k++) {
    const j = (k + 1) % V;
    const lo = band(Math.min(py[k], py[j]));
    const hi = band(Math.max(py[k], py[j]));
    for (let b = lo; b <= hi; b++) start[b + 1]++;
  }
  for (let b = 0; b < B; b++) start[b + 1] += start[b];
  const fill = start.slice(0, B);
  const edges = new Int32Array(start[B]);
  for (let k = 0; k < V; k++) {
    const j = (k + 1) % V;
    const lo = band(Math.min(py[k], py[j]));
    const hi = band(Math.max(py[k], py[j]));
    for (let b = lo; b <= hi; b++) edges[fill[b]++] = k;
  }
  for (let i = 0; i < n; i++) {
    const a = x[i];
    const b = y[i];
    if (!(a >= minX && a <= maxX && b >= minY && b <= maxY)) continue;
    const bi = band(b);
    let inside = false;
    for (let e = start[bi]; e < start[bi + 1]; e++) {
      const k = edges[e];
      const j = (k + 1) % V;
      const yk = py[k];
      const yj = py[j];
      if (yk > b !== yj > b && a < ((px[j] - px[k]) * (b - yk)) / (yj - yk) + px[k]) inside = !inside;
    }
    if (inside) m[i] = 1;
  }
  return m;
}

/** Cells with lo ≤ value ≤ hi (NaN never). */
export function inRange(v: ArrayLike<number>, lo: number, hi: number): Uint8Array {
  const n = v.length;
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (v[i] >= lo && v[i] <= hi) m[i] = 1;
  return m;
}

/** `shape` combined with the selection `base` (null: none): replace, union, or `base` minus `shape`. */
export function combine(base: Uint8Array | null, shape: Uint8Array, op: SelOp): Uint8Array {
  if (op === 'set' || (op === 'add' && !base)) return shape;
  const n = shape.length;
  const m = new Uint8Array(n);
  if (!base || base.length !== n) return m;
  if (op === 'add') for (let i = 0; i < n; i++) m[i] = base[i] | shape[i];
  else for (let i = 0; i < n; i++) m[i] = base[i] & (shape[i] ^ 1);
  return m;
}

/** Selected cells in `m`. */
export function countMask(m: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < m.length; i++) c += m[i];
  return c;
}

/** The complement of `m` (1 = not selected): what the plot greys. */
export function invertMask(m: Uint8Array): Uint8Array {
  const out = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) out[i] = m[i] ^ 1;
  return out;
}

/** `a` AND `b` (same length). */
export function andMask(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] & b[i];
  return out;
}

/** Positions of the selected cells (selection.store's indices). */
export function maskIndices(m: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < m.length; i++) if (m[i]) out.push(i);
  return out;
}

// ---------------------------------------------------------------- filter cards (the Select tab)

/** an obs column as a filter: categories (categorical or text), a boolean, or a number range */
export type ColType = 'cat' | 'bool' | 'num';

/** A filter card, one per obs column. Categories and booleans: the ticked values (inactive while none is ticked);
 *  numbers: the bounds, null at the column's end (inactive until moved). `open`: the card's body shows. */
export type FilterCard =
  | { column: string; t: 'cat' | 'bool'; values: string[]; open: boolean }
  | { column: string; t: 'num'; lo: number | null; hi: number | null; open: boolean };

/** sclab filter_rows filters (one op per obs column; bounds inclusive; a missing value passes only not_in) */
export type SclabFilter =
  | { isin: (string | number | boolean)[] }
  | { not_in: (string | number | boolean)[] }
  | { between: [number, number] }
  | { ge: number }
  | { le: number };

/** "1,234", "0.25", "−0.62" (en-US, a true minus) */
export function fmtNum(v: number, dp: number): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }).replace('-', '−');
}

/** "313–16,524", or "−0.62 to 1.84" when the start is negative */
export function spanText(a: number, b: number, dp: number): string {
  return a < 0 ? `${fmtNum(a, dp)} to ${fmtNum(b, dp)}` : `${fmtNum(a, dp)}–${fmtNum(b, dp)}`;
}

/** Decimals a number column shows: none for integer dtypes or a wide range, more for a narrow one. */
export function numDp(range: [number, number] | null | undefined, dtype = ''): number {
  if (/^u?int/i.test(dtype)) return 0;
  const span = range ? range[1] - range[0] : 0;
  return span >= 100 ? 0 : span >= 10 ? 1 : span >= 1 ? 2 : 3;
}

/** A number card's bounds within the column's range, and whether it was moved off the ends. */
export function cardBounds(card: Extract<FilterCard, { t: 'num' }>, range: [number, number] | null | undefined): { lo: number; hi: number; active: boolean } {
  if (!range) return { lo: card.lo ?? NaN, hi: card.hi ?? NaN, active: false };
  const lo = card.lo == null ? range[0] : Math.min(range[1], Math.max(range[0], card.lo));
  const hi = card.hi == null ? range[1] : Math.max(lo, Math.min(range[1], card.hi));
  return { lo, hi, active: lo > range[0] || hi < range[1] };
}

/** the ticked values that the column still has (as ticked while the column's data is not known yet) */
export function tickedOf(card: Extract<FilterCard, { t: 'cat' | 'bool' }>, data: PlotColor | null | undefined): string[] {
  if (!data || data.kind !== 'categorical') return card.values;
  const on = new Set(card.values);
  return data.categories.filter((c) => on.has(c));
}

/** The card narrows the selection: values ticked, or bounds moved. False until the column's data came. */
export function cardActive(card: FilterCard, data: PlotColor | null | undefined): boolean {
  if (card.t === 'num') return !!data && data.kind === 'numeric' && cardBounds(card, data.range).active;
  return !!data && data.kind === 'categorical' && tickedOf(card, data).length > 0;
}

/** Cells the card keeps (null: inactive or the data is not known). Missing values never pass. */
export function cardMask(card: FilterCard, data: PlotColor | null | undefined): Uint8Array | null {
  if (!data || !cardActive(card, data)) return null;
  if (card.t === 'num') {
    if (data.kind !== 'numeric') return null;
    const { lo, hi } = cardBounds(card, data.range);
    return inRange(data.values, lo, hi);
  }
  if (data.kind !== 'categorical') return null;
  const on = new Set(tickedOf(card, data));
  const keep = Uint8Array.from(data.categories, (c) => (on.has(c) ? 1 : 0));
  const n = data.codes.length;
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = data.codes[i];
    if (c !== data.na_code && keep[c]) m[i] = 1;
  }
  return m;
}

/** The card in sclab's format: isin (a boolean column's values as true / false), between, ge or le; null: inactive. */
export function cardFilter(card: FilterCard, data: PlotColor | null | undefined): SclabFilter | null {
  if (!data || !cardActive(card, data)) return null;
  if (card.t === 'num') {
    if (data.kind !== 'numeric' || !data.range) return null;
    const { lo, hi } = cardBounds(card, data.range);
    const a = lo > data.range[0];
    const b = hi < data.range[1];
    return a && b ? { between: [lo, hi] } : a ? { ge: lo } : { le: hi };
  }
  const on = tickedOf(card, data);
  return { isin: card.t === 'bool' ? on.map((v) => v === 'True') : on };
}

/** "leiden = 3", "leiden 0–3" (3+ consecutive integers), "cell_type in B, NK", "cell_type in 5 values" */
export function valsText(column: string, on: readonly string[]): string {
  if (on.length === 1) return `${column} = ${on[0]}`;
  const ints = on.every((v) => /^\d+$/.test(v));
  if (ints && on.length >= 3 && on.every((v, i) => i === 0 || Number(v) === Number(on[i - 1]) + 1)) return `${column} ${on[0]}–${on[on.length - 1]}`;
  return `${column} in ${on.length <= 3 ? on.join(', ') : fmtCount(on.length, 'value')}`;
}

/** "pct_counts_mt ≤ 8.0", "total_counts ≥ 746", "doublet_score 0.01–0.30" */
export function boundsText(column: string, lo: number, hi: number, range: [number, number], dp: number): string {
  const a = lo > range[0];
  const b = hi < range[1];
  return `${column} ${a && b ? spanText(lo, hi, dp) : a ? `≥ ${fmtNum(lo, dp)}` : `≤ ${fmtNum(hi, dp)}`}`;
}

/** The active card as text (the chip summary, History); '' while inactive. */
export function cardText(card: FilterCard, data: PlotColor | null | undefined, dp: number): string {
  if (!data || !cardActive(card, data)) return '';
  if (card.t === 'num') {
    if (data.kind !== 'numeric' || !data.range) return '';
    const { lo, hi } = cardBounds(card, data.range);
    return boundsText(card.column, lo, hi, data.range, dp);
  }
  return valsText(card.column, tickedOf(card, data));
}

// ---------------------------------------------------------------- the selection record

/** sclab filter_rows shapes, data coordinates. `basis`: the obsm key, `dims` its 0-based columns; without `basis` the
 *  axes are obs columns and `dims` their names. */
export type SclabShape =
  | { type: 'box'; basis?: string; dims: [number, number] | [string, string]; x: [number, number]; y: [number, number] }
  | { type: 'lasso'; basis?: string; dims: [number, number] | [string, string]; polygon: Pt[] };

/** A 1D range on a variable: an obs column (`column`), an embedding component or a gene (no filter: a mask). lo and hi
 *  in the variable's own units (a log axis already back from log10). */
export interface RangeShape {
  type: 'range';
  column: string | null;
  lo: number;
  hi: number;
  /** "total_counts 1,200–3,400" */
  text: string;
}

export interface SelShape {
  op: SelOp;
  shape: SclabShape | RangeShape;
  /** the plot it was drawn on, as its caption names it ("UMAP", "total_counts × n_genes") */
  on: string;
  /** the shape is the cells as sclab would compute them: linear axes of an embedding or obs columns (not log, not a
   *  gene on an axis) */
  exact: boolean;
  /** not exact: why ("log axes", "gene on an axis", "PC range", "gene range") */
  why?: string;
}

/** An active filter card in sclab's format, with its text. */
export interface ActiveFilter {
  column: string;
  filter: SclabFilter;
  text: string;
}

export interface Selection {
  /** the cells it was made on (cellsKey) */
  key: string;
  /** cells in the dataset (the mask's length) */
  total: number;
  /** 1 = selected (shapes AND the range AND the filters), in the current obs order */
  mask: Uint8Array;
  count: number;
  /** shapes drawn on a 2D plot (older records: a 1D range here too) */
  shapes: SelShape[];
  /** a range dragged on a 1D plot (a read-only filter card in the Select tab) */
  range?: SelShape | null;
  /** the active filter cards, in card order */
  filters: ActiveFilter[];
}

/** the 2D shapes and the range of a record */
function partsOf(sel: Selection): { shapes: SelShape[]; range: SelShape | null } {
  const range = sel.range ?? sel.shapes.find((s) => s.shape.type === 'range') ?? null;
  return { shapes: sel.shapes.filter((s) => s.shape.type !== 'range'), range };
}

/** Why the selection can't be recorded as code ('' when it can): several shapes, log axes, a gene on an axis, a range
 *  of an embedding component or of a gene. */
export function maskReason(sel: Selection): string {
  const { shapes, range } = partsOf(sel);
  if (shapes.length > 1) return 'several shapes';
  if (shapes.length && (shapes[0].op === 'sub' || !shapes[0].exact)) return shapes[0].why || 'log axes';
  if (range && (!range.exact || (range.shape.type === 'range' && !range.shape.column))) return range.why || 'PC range';
  return '';
}

/** "as code" for filters plus at most one exact shape or an obs range (sclab recomputes it), "as mask" otherwise. */
export function modeOf(sel: Selection): 'code' | 'mask' {
  return maskReason(sel) ? 'mask' : 'code';
}

/** the shapes as words: "lasso on UMAP", "2 shapes on UMAP", "2 shapes" */
export function shapeWord(shapes: readonly SelShape[]): string {
  if (!shapes.length) return '';
  if (shapes.length === 1) return `${shapes[0].shape.type} on ${shapes[0].on}`;
  const on = new Set(shapes.map((s) => s.on));
  return `${shapes.length} shapes${on.size === 1 ? ` on ${shapes[0].on}` : ''}`;
}

/** the filter texts: the range first, then the active cards */
function filterTexts(sel: Selection): string[] {
  const { range } = partsOf(sel);
  return [...(range && range.shape.type === 'range' ? [range.shape.text] : []), ...sel.filters.map((f) => f.text)];
}

/** Chip summary: "lasso on UMAP", "total_counts 1,200–3,400", "2 shapes on UMAP", "leiden 0–3 + 1 filter · lasso on UMAP". */
export function summaryOf(sel: Selection): string {
  const t = filterTexts(sel);
  const parts: string[] = [];
  if (t.length) parts.push(t[0] + (t.length > 1 ? ` + ${t.length - 1} ${t.length > 2 ? 'filters' : 'filter'}` : ''));
  const w = shapeWord(partsOf(sel).shapes);
  if (w) parts.push(w);
  return parts.join(' · ');
}

/** Everything, for History and the toasts: "leiden 0–3 + pct_counts_mt ≤ 8.0 + lasso on UMAP". */
export function fullText(sel: Selection): string {
  const w = shapeWord(partsOf(sel).shapes);
  return [...filterTexts(sel), ...(w ? [w] : [])].join(' + ');
}

/** numeric ops as inclusive bounds (±Infinity: open) */
function boundsOf(f: SclabFilter): [number, number] | null {
  if ('between' in f) return f.between;
  if ('ge' in f) return [f.ge, Infinity];
  if ('le' in f) return [-Infinity, f.le];
  return null;
}

/** Two filters on one column ANDed (a range and a card on the same number column): the bounds intersected. */
function both(a: SclabFilter, b: SclabFilter): SclabFilter | null {
  const x = boundsOf(a);
  const y = boundsOf(b);
  if (!x || !y) return null;
  const lo = Math.max(x[0], y[0]);
  const hi = Math.min(x[1], y[1]);
  return Number.isFinite(lo) && Number.isFinite(hi) ? { between: [lo, hi] } : Number.isFinite(lo) ? { ge: lo } : { le: hi };
}

/** What Keep / Drop (filter_rows) and Label (apply_label) get: the filters and one exact shape as code, else the mask
 *  (stored first with selection.store). */
export function toFilterParams(sel: Selection): { filters: Record<string, SclabFilter>; shape: SclabShape | null } | { mask: Uint8Array } {
  if (maskReason(sel)) return { mask: sel.mask };
  const { shapes, range } = partsOf(sel);
  const filters: Record<string, SclabFilter> = {};
  const add = (column: string, f: SclabFilter): boolean => {
    const prev = filters[column];
    const f2 = prev ? both(prev, f) : f;
    if (!f2) return false;
    filters[column] = f2;
    return true;
  };
  if (range && range.shape.type === 'range' && range.shape.column) add(range.shape.column, { between: [range.shape.lo, range.shape.hi] });
  for (const f of sel.filters) if (!add(f.column, f.filter)) return { mask: sel.mask };
  const s = shapes[0]?.shape;
  return { filters, shape: s && s.type !== 'range' ? s : null };
}

// ---------------------------------------------------------------- History text of a selection step

const auto = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 3 }).replace('-', '−');
const litText = (v: unknown) => (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v));

/** one recorded filter as text: "leiden 0–3", "pct_counts_mt ≤ 8", "batch not in b1" */
export function filterText(column: string, f: Record<string, unknown>): string {
  if (Array.isArray(f.between) && f.between.length === 2) {
    const [a, b] = f.between.map(Number);
    return `${column} ${a < 0 ? `${auto(a)} to ${auto(b)}` : `${auto(a)}–${auto(b)}`}`;
  }
  if (f.ge != null) return `${column} ≥ ${auto(Number(f.ge))}`;
  if (f.le != null) return `${column} ≤ ${auto(Number(f.le))}`;
  if (Array.isArray(f.isin)) return valsText(column, f.isin.map(litText));
  if (Array.isArray(f.not_in)) {
    const v = f.not_in.map(litText);
    return `${column} not in ${v.length <= 3 ? v.join(', ') : fmtCount(v.length, 'value')}`;
  }
  return column;
}

/** "leiden 0–3 + lasso on UMAP", "cell mask": the selection a filter_rows / apply_label entry recorded. `basisName`
 *  names an obsm key ("X_umap" → "UMAP"). */
export function recordedText(params: Record<string, unknown>, basisName: (b: string) => string): string {
  const parts: string[] = [];
  const filters = params.filters as Record<string, Record<string, unknown>> | null | undefined;
  for (const [c, f] of Object.entries(filters ?? {})) if (f && typeof f === 'object') parts.push(filterText(c, f));
  const sh = params.shape as { type?: string; basis?: string; dims?: unknown[] } | null | undefined;
  if (sh && sh.type) parts.push(`${sh.type} on ${sh.basis ? basisName(sh.basis) : (sh.dims ?? []).join(' × ')}`);
  if (params.mask) parts.push('cell mask');
  return parts.join(' + ');
}

/** History params of the selection steps: "keep · 2,340 cells · leiden 0–3 + lasso on UMAP", "drop · 120 cells · cell
 *  mask", "cell_type = T cells · 2,340 cells", "cell_type cleared · 12 cells"; null for other steps (and pre-0.5
 *  entries that list obs names). */
export function selectionEntryText(step: string, params: Record<string, unknown> | null | undefined, basisName: (b: string) => string): string | null {
  if (!params || (step !== 'filter_rows' && step !== 'apply_label')) return null;
  if (Array.isArray(params.index)) return null;
  const n = typeof params.n === 'number' ? fmtCount(params.n, 'cell') : '';
  const sel = recordedText(params, basisName);
  if (step === 'filter_rows') return [params.drop ? 'drop' : 'keep', n, sel].filter(Boolean).join(' · ');
  const label = params.label;
  const what = label === '' || label == null ? `${params.column} cleared` : `${params.column} = ${litText(label)}`;
  return [what, n].filter(Boolean).join(' · ');
}

