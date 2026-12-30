// Cell selection. The geometry, in data coordinates on the plotted positions (typed arrays, no DOM): which cells a
// box, a lasso polygon or a 1D range takes, and how parts combine (replace, add, subtract, intersect). Masks are Uint8Array, 1 =
// selected; cells with a NaN coordinate are never selected. Fast for 1M cells: a bounding box prefilter, and the lasso
// tests each cell only against the polygon edges of its horizontal band. The Select tab's filter cards (one per obs
// column: categories, a boolean, a number range), their masks and texts. And the selection record (state/selection
// holds it): the drawn parts (2D shapes, 1D ranges, 1D categories) combined in drawing order, AND the filter cards; as
// sclab's filter_rows format where the combination can be written as one filter per column and at most one shape
// (formOf), else "as mask" with the reason; its summary (parts joined by + − ∩), and the History text of a
// filter_rows / apply_label entry.
import { fmtCount } from '../nb.ts';
import type { PlotColor } from '../backend/protocol';
import { fwd, inv, type AxisScale } from './scale.ts';
import { columnLabel, filterRangeText, isEmbedColumn, rangeText } from './embedRange.ts';
import { countFinite, extent, rangeLabel } from './dist1d.ts';
import { catLabel, NA_CAT, NA_VALUE } from './scaleText.ts';

export type Pt = [number, number];
/** how a part combines with the selection before it: plain drag replaces, Shift adds (union), Alt subtracts, Ctrl/⌘
 *  intersects */
export type SelOp = 'set' | 'add' | 'sub' | 'and';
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

/** `shape` combined with the selection `base` (null: none): replace, union, `base` minus `shape`, or both. */
export function combine(base: Uint8Array | null, shape: Uint8Array, op: SelOp): Uint8Array {
  if (op === 'set' || (op === 'add' && !base)) return shape;
  const n = shape.length;
  const m = new Uint8Array(n);
  if (!base || base.length !== n) return m;
  if (op === 'add') for (let i = 0; i < n; i++) m[i] = base[i] | shape[i];
  else if (op === 'and') for (let i = 0; i < n; i++) m[i] = base[i] & shape[i];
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
  | {
      column: string;
      t: 'num';
      lo: number | null;
      hi: number | null;
      open: boolean;
      /** an embedding range's bounds as it was made (the drag's, or the ends): Reset goes back to them */
      init?: [number | null, number | null];
    };

/** sclab filter_rows filters (one op per obs column; bounds inclusive; a missing value passes only not_in) */
export type SclabFilter =
  /** `na`: the missing values too */
  | { isin: (string | number | boolean)[]; na?: true }
  | { not_in: (string | number | boolean)[] }
  | { between: [number, number] }
  | { ge: number }
  | { le: number }
  | { isna: true }
  | { notna: true };

/** A selection as sclab takes it (filter_rows' format): the filters AND the shape AND NOT `not`, a selection of the
 *  same kind (nestable; sclab dev112). A missing value passes no filter, so `not` selects it. Empty keys are left out:
 *  sclab refuses an empty "not". */
export interface SclabSelection {
  filters?: Record<string, SclabFilter>;
  shape?: SclabShape | null;
  not?: SclabSelection;
}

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

/** "leiden = 3", "leiden 0–3" (3+ consecutive integers), "cell_type in B, NK", "cell_type in 5 values"; `na` (the
 *  missing values too): "leiden in 1, 3 or NA", with no value "leiden is NA" ("is" for missing only: a category is
 *  "="). A category "NA" beside them is quoted */
export function valsText(column: string, on: readonly string[], na = false): string {
  if (na) {
    if (!on.length) return `${column} is ${NA_VALUE}`;
    const v = on.map((x) => catLabel(x, true));
    return `${v.length === 1 ? `${column} in ${v[0]}` : valsText(column, v)} or ${NA_VALUE}`;
  }
  if (on.length === 1) return `${column} = ${on[0]}`;
  const ints = on.every((v) => /^\d+$/.test(v));
  if (ints && on.length >= 3 && on.every((v, i) => i === 0 || Number(v) === Number(on[i - 1]) + 1)) return `${column} ${on[0]}–${on[on.length - 1]}`;
  return `${column} in ${on.length <= 3 ? on.join(', ') : fmtCount(on.length, 'value')}`;
}

/** "pct_counts_mt ≤ 8.0", "total_counts ≥ 746", "doublet_score 0.01–0.30" */
export function boundsText(column: string, lo: number, hi: number, range: [number, number], dp: number): string {
  const a = lo > range[0];
  const b = hi < range[1];
  // an embedding coordinate: "UMAP 1 2.1–5.4" (range-filters contract)
  if (isEmbedColumn(column)) return rangeText(columnLabel(column), a ? lo : null, b ? hi : null, dp);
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
  const gaps = data.kind === 'categorical' && data.n_na > 0;
  return valsText(card.column, tickedOf(card, data).map((v) => catLabel(v, gaps)));
}

// ---------------------------------------------------------------- the selection record

/** sclab filter_rows shapes, data coordinates. `basis`: the obsm key, `dims` its 0-based columns; without `basis` the
 *  axes are obs columns and `dims` their names. */
export type SclabShape =
  | { type: 'box'; basis?: string; dims: [number, number] | [string, string]; x: [number, number]; y: [number, number] }
  | {
      type: 'lasso';
      basis?: string;
      dims: [number, number] | [string, string];
      /** vertices in data units */
      polygon: Pt[];
      /** the axis scales it was drawn on (its edges are straight there); missing: linear. Not sclab's: a lasso on a
       *  scaled axis is kept as a mask. */
      scales?: [AxisScale, AxisScale];
    };

const LIN: [AxisScale, AxisScale] = ['linear', 'linear'];
const isLin = (s: readonly AxisScale[] | undefined) => !s || (s[0] === 'linear' && s[1] === 'linear');

/** A box or lasso drawn on axes with scales `sc` (its points in plotted units) in data units: a box's ends back to the
 *  values (on any monotone scale a box stays a box: as exact as on linear axes), a lasso's vertices too, with the
 *  scales its edges are straight on. */
export function drawnToData(d: DrawnShape, sc: [AxisScale, AxisScale]): { x: [number, number]; y: [number, number] } | { polygon: Pt[]; scales?: [AxisScale, AxisScale] } {
  if (d.type === 'box') return { x: [inv(sc[0], d.x[0]), inv(sc[0], d.x[1])], y: [inv(sc[1], d.y[0]), inv(sc[1], d.y[1])] };
  const polygon = d.polygon.map(([a, b]): Pt => [inv(sc[0], a), inv(sc[1], b)]);
  return isLin(sc) ? { polygon } : { polygon, scales: [sc[0], sc[1]] };
}

/** Lasso edges are cut into this many pieces when drawn on other scales than its own (they bend there). */
const BEND_STEPS = 24;

/** A shape's outline on axes with scales `sc`, in plotted units (a box: its 2 corners). A lasso drawn on other scales
 *  bends: each edge is followed in the scales it was drawn on. Values the axes leave out sit far off the plot. */
export function outlineOn(sh: SclabShape, sc: [AxisScale, AxisScale]): Pt[] {
  const far = (v: number) => (Number.isFinite(v) ? v : -1e12);
  const to = ([a, b]: Pt): Pt => [far(fwd(sc[0], a)), far(fwd(sc[1], b))];
  if (sh.type === 'box') return [to([sh.x[0], sh.y[0]]), to([sh.x[1], sh.y[1]])];
  const own = sh.scales ?? LIN;
  if (own[0] === sc[0] && own[1] === sc[1]) return sh.polygon.map(to);
  // through the drawn space: vertices there, edges cut, back to values, onto these axes
  const P = sh.polygon.map(([a, b]): Pt => [fwd(own[0], a), fwd(own[1], b)]);
  const out: Pt[] = [];
  for (let k = 0; k < P.length; k++) {
    const [a, b] = P[k];
    const [c, d] = P[(k + 1) % P.length];
    for (let j = 0; j < BEND_STEPS; j++) {
      const t = j / BEND_STEPS;
      out.push(to([inv(own[0], a + (c - a) * t), inv(own[1], b + (d - b) * t)]));
    }
  }
  return out;
}

/** The cells inside a shape in data units (a box on the values, `raw` when the axes are scaled; a lasso in the space
 *  it was drawn on, `plotted` when that is these axes' space). `sc`: the scales of `plotted`. */
export function cellsInShape(sh: SclabShape, raw: { x: ArrayLike<number>; y: ArrayLike<number> }, plotted: { x: ArrayLike<number>; y: ArrayLike<number> }, sc: [AxisScale, AxisScale]): Uint8Array {
  if (sh.type === 'box') return inBox(raw.x, raw.y, sh.x[0], sh.x[1], sh.y[0], sh.y[1]);
  const own = sh.scales ?? LIN;
  const poly = sh.polygon.map(([a, b]): Pt => [fwd(own[0], a), fwd(own[1], b)]);
  if (own[0] === sc[0] && own[1] === sc[1]) return inPolygon(plotted.x, plotted.y, poly);
  const n = raw.x.length;
  const tx = new Float64Array(n);
  const ty = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    tx[i] = fwd(own[0], raw.x[i]);
    ty[i] = fwd(own[1], raw.y[i]);
  }
  return inPolygon(tx, ty, poly);
}

/** A 1D range on a variable: an obs column (`column`), an embedding component or a gene (no filter: a mask). lo and hi
 *  in the variable's own units (a log axis already back from log10). */
export interface RangeShape {
  type: 'range';
  column: string | null;
  lo: number;
  hi: number;
  /** "total_counts 1,200–3,400" */
  text: string;
  /** the variable's finite min and max (own units): a subtracted range that reaches an end leaves one bound */
  ext?: [number, number] | null;
  /** the variable has missing values (a subtracted range keeps them: not a bound then) */
  nan?: boolean;
}

/** Categories of a column picked on a plot (a legend row, a grouped 1D plot's label): sclab's isin; or the cells
 *  without a value in it (the legend's NA row: isna); or both (a view link's isin with na). */
export interface CatsShape {
  type: 'cats';
  column: string;
  values: string[];
  /** a boolean column: the values go to sclab as true / false */
  bool?: boolean;
  /** the cells missing a value too (isna), which are no category: a category named "NA" is one of `values`. With no
   *  values, the missing ones only */
  missing?: boolean;
  /** "leiden = 3", "leiden is NA" */
  text: string;
}

/** A drag along one axis of a 2D plot of obs columns or genes (the margin): a range on that variable, the same shape a
 *  1D plot's range makes (an obs column: sclab's between, exact; a gene: a mask). `lo` and `hi` in plotted units (log10
 *  on a log axis), `raw` the variable's values in their own units; the cells are those with the values in the ends
 *  taken back to the variable's units, as sclab's filter sees them. */
export function bandRange(a: { column: string | null; name: string; scale: AxisScale; lo: number; hi: number; raw: ArrayLike<number> }): { shape: RangeShape; cells: Uint8Array } {
  const lo = inv(a.scale, Math.min(a.lo, a.hi));
  const hi = inv(a.scale, Math.max(a.lo, a.hi));
  const shape: RangeShape = { type: 'range', column: a.column, lo, hi, text: rangeLabel(a.name, a.lo, a.hi, a.scale), ext: extent(a.raw), nan: countFinite(a.raw) < a.raw.length };
  return { shape, cells: inRange(a.raw, lo, hi) };
}

/** A category of `column` picked on a grouped 1D plot (a group's label, a legend row): its shape and cells. `code`
 *  NA_CAT: the cells without a value. null: no such category. */
export function catPick(column: string, c: Extract<PlotColor, { kind: 'categorical' }>, code: number, bool = false): { shape: CatsShape; cells: Uint8Array } | null {
  const na = code === NA_CAT;
  if (!na && (code < 0 || code >= c.categories.length)) return null;
  const values = na ? [] : [c.categories[code]];
  const want = na ? c.na_code : code;
  const cells = new Uint8Array(c.codes.length);
  for (let i = 0; i < cells.length; i++) if (c.codes[i] === want) cells[i] = 1;
  const text = valsText(column, values.map((v) => catLabel(v, c.n_na > 0)), na);
  return { shape: { type: 'cats', column, values, bool, ...(na && { missing: true }), text }, cells };
}

/** The tooltip of a category that selects on click: "Select condition = treated"; `value` null: the missing values,
 *  "Select condition is NA". */
export const pickTip = (column: string, value: string | null) => `Select ${value === null ? valsText(column, [], true) : valsText(column, [value])}`;

/** The cells one filter keeps of a column's values, as sclab's selection_mask reads it. */
export function filterCells(data: PlotColor, f: SclabFilter): Uint8Array {
  if (data.kind === 'numeric') {
    const [lo, hi] = boundsOf(f)!;
    return inRange(data.values, lo, hi);
  }
  const v = valsOf(f)!;
  const on = new Set(('in' in v ? v.in : v.out).map(litText));
  const listed = data.categories.map((c) => on.has(c) === 'in' in v);
  return Uint8Array.from(data.codes, (k) => ((k === data.na_code ? v.na : listed[k]) ? 1 : 0));
}

/** Invert's fold: the cells left that were not in the parts and filters it replaced. */
export interface NotShape {
  type: 'not';
  /** the parts and active filters inverted */
  parts: SelShape[];
  filters: ActiveFilter[];
  /** the complement as sclab's filters; null: a cell mask (the part's `why`) */
  form: FilterForm | null;
  /** what it replaced in the selection: a second Invert puts it back */
  was: { shapes: SelShape[]; shapeMask: Uint8Array | null; cards: FilterCard[] };
}

export interface SelShape {
  op: SelOp;
  shape: SclabShape | RangeShape | CatsShape | NotShape;
  /** the plot it was drawn on, as its caption names it ("UMAP", "total_counts × n_genes", "total_counts") */
  on: string;
  /** the shape is the cells as sclab would compute them: linear axes of an embedding or obs columns (not log, not a
   *  gene on an axis), a range or categories of an obs column */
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
  /** 1 = selected (the parts combined in order, AND the filters), in the current obs order */
  mask: Uint8Array;
  count: number;
  /** the drawn parts in drawing order (2D shapes, 1D ranges, 1D categories), each with how it combines with the ones
   *  before it; the first one's op is 'set' (or 'sub': all cells minus it, with filters only before it) */
  shapes: SelShape[];
  /** older records: a 1D range ANDed with the shapes */
  range?: SelShape | null;
  /** the active filter cards, in card order */
  filters: ActiveFilter[];
}

/** the parts of a record in order (an older record's range ANDed last) */
export function partsOf(sel: Pick<Selection, 'shapes' | 'range'>): SelShape[] {
  const out = [...sel.shapes];
  const r = sel.range;
  if (r && !out.includes(r)) out.push({ ...r, op: out.length ? 'and' : 'set' });
  return out;
}

/** Whether the 1D range `shape` is the whole drawn selection now (one part, this one): only then its band shows. Parts
 *  as `partsOf` reads them, so an older record's range counts; a composite selection, another shape or none: false. */
export function isWholeRange(sel: Pick<Selection, 'shapes' | 'range'> | null, shape: object | undefined): boolean {
  if (!sel || !shape) return false;
  const parts = partsOf(sel);
  return parts.length === 1 && parts[0].shape === shape;
}

const is2D = (s: SelShape) => s.shape.type === 'box' || s.shape.type === 'lasso';

// ---------------------------------------------------------------- the parts as filters (sclab's filter language)

/** What sclab's filter_rows can take: one op per obs column, ANDed, at most one shape (on the view `on`), and at most
 *  one selection left out (`not`). */
export interface FilterForm {
  filters: Record<string, SclabFilter>;
  shape: SclabShape | null;
  on: string | null;
  not?: SclabSelection;
}

/** A form as the selection sclab takes, its empty keys left out. */
export function selectionOf(f: SclabSelection): SclabSelection {
  return { ...(f.filters && Object.keys(f.filters).length && { filters: f.filters }), ...(f.shape && { shape: f.shape }), ...(f.not && { not: f.not }) };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** a form, or why the selection can't be one */
export type Formed = { form: FilterForm } | { why: string };

const ALL: FilterForm = { filters: {}, shape: null, on: null };

/** the next double above / below `v` (an exclusive bound as an inclusive one) */
function nextAfter(v: number, up: boolean): number {
  if (!Number.isFinite(v)) return v;
  if (v === 0) return up ? Number.MIN_VALUE : -Number.MIN_VALUE;
  const b = new Float64Array([v]);
  const u = new BigInt64Array(b.buffer);
  u[0] += v > 0 === up ? 1n : -1n;
  return b[0];
}

/** numeric ops as inclusive bounds (±Infinity: open) */
function boundsOf(f: SclabFilter): [number, number] | null {
  if ('between' in f) return f.between;
  if ('ge' in f) return [f.ge, Infinity];
  if ('le' in f) return [-Infinity, f.le];
  return null;
}

/** inclusive bounds as one op; null with neither end finite (no op keeps exactly the non-missing values) */
function fromBounds(lo: number, hi: number): SclabFilter | null {
  const a = Number.isFinite(lo);
  const b = Number.isFinite(hi);
  return a && b ? { between: [lo, hi] } : a ? { ge: lo } : b ? { le: hi } : null;
}

type Lit = string | number | boolean;
/** a filter on values as a set: these (`in`) or all but these (`out`), with the missing values (`na`) or without */
type Vals = ({ in: Lit[] } | { out: Lit[] }) & { na: boolean };
function valsOf(f: SclabFilter): Vals | null {
  if ('isin' in f) return { in: f.isin, na: !!f.na };
  // a missing value always passes not_in
  if ('not_in' in f) return { out: f.not_in, na: true };
  if ('isna' in f) return { in: [], na: true };
  return 'notna' in f ? { out: [], na: false } : null;
}
/** the set as a filter; null: sclab has no op for "all but these, and no missing value" */
function fromVals(v: Vals): SclabFilter | null {
  if ('in' in v) return !v.na ? { isin: v.in } : v.in.length ? { isin: v.in, na: true } : { isna: true };
  if (v.na) return { not_in: v.out };
  return v.out.length ? null : { notna: true };
}
/** all the column's other cells, as a filter; null: no op says it */
const otherVals = (v: Vals): SclabFilter | null => fromVals('in' in v ? { out: v.in, na: !v.na } : { in: v.out, na: !v.na });
const minus = (a: Lit[], b: Lit[]) => a.filter((v) => !b.includes(v));
const inter = (a: Lit[], b: Lit[]) => a.filter((v) => b.includes(v));
const union = (a: Lit[], b: Lit[]) => [...a, ...minus(b, a)];

/** Two filters on one column ANDed: bounds intersected, value sets intersected. null: no one filter says it. */
function meet(a: SclabFilter, b: SclabFilter): SclabFilter | null {
  const x = boundsOf(a);
  const y = boundsOf(b);
  if (x && y) return fromBounds(Math.max(x[0], y[0]), Math.min(x[1], y[1]));
  const p = valsOf(a);
  const q = valsOf(b);
  if (!p || !q) return null;
  const na = p.na && q.na;
  if ('in' in p) return fromVals({ in: 'in' in q ? inter(p.in, q.in) : minus(p.in, q.out), na });
  return fromVals('in' in q ? { in: minus(q.in, p.out), na } : { out: union(p.out, q.out), na });
}

/** Two filters on one column ORed: overlapping ranges as their hull, value sets joined. null: two pieces. */
function join(a: SclabFilter, b: SclabFilter): SclabFilter | null {
  const x = boundsOf(a);
  const y = boundsOf(b);
  if (x && y) return Math.max(x[0], y[0]) <= Math.min(x[1], y[1]) ? fromBounds(Math.min(x[0], y[0]), Math.max(x[1], y[1])) : null;
  const p = valsOf(a);
  const q = valsOf(b);
  if (!p || !q) return null;
  const na = p.na || q.na;
  if ('in' in p) return fromVals('in' in q ? { in: union(p.in, q.in), na } : { out: minus(q.out, p.in), na });
  return fromVals('in' in q ? { out: minus(p.out, q.in), na } : { out: inter(p.out, q.out), na });
}

/** why two filters on one column make none: two ranges, or the missing values left out of "not in" */
const noFilter = (a: SclabFilter, b: SclabFilter): Formed => ({ why: valsOf(a) && valsOf(b) ? WHY.missingValues : WHY.disjoint });

/** Mask reasons of the combinations sclab's filters can't write (placeholders until design words them). */
export const WHY = {
  severalShapes: 'union of selections',
  severalViews: 'shapes on different plots',
  intersected: 'overlap of two shapes',
  subtracted: 'subtraction',
  addedShape: 'shape combined with a filter',
  acrossColumns: 'OR across columns',
  disjoint: 'separate ranges',
  gap: 'range with a gap',
  missing: 'range leaves out missing values',
  missingValues: 'missing values',
  inverted: 'inverted',
} as const;

/** one part alone as a form */
function partForm(p: SelShape): Formed {
  const s = p.shape;
  if (s.type === 'not') return s.form ? { form: s.form } : { why: p.why || WHY.inverted };
  if (s.type === 'range') {
    if (!p.exact || !s.column) return { why: p.why || 'PC range' };
    return { form: { filters: { [s.column]: { between: [s.lo, s.hi] } }, shape: null, on: null } };
  }
  if (s.type === 'cats') {
    if (!p.exact) return { why: p.why || 'categories' };
    const values = s.bool ? s.values.map((v) => v === 'True') : [...s.values];
    return { form: { filters: { [s.column]: fromVals({ in: values, na: !!s.missing })! }, shape: null, on: null } };
  }
  if (!p.exact) return { why: p.why || 'log axes' };
  return { form: { filters: {}, shape: s, on: p.on } };
}

/** F AND G */
function conj(f: FilterForm, g: FilterForm): Formed {
  if (f.shape && g.shape) return { why: f.on !== g.on ? WHY.severalViews : WHY.intersected };
  if (f.not && g.not && !same(f.not, g.not)) return { why: WHY.inverted };
  const not = f.not ?? g.not;
  const filters = { ...f.filters };
  for (const [c, x] of Object.entries(g.filters)) {
    const m = filters[c] ? meet(filters[c], x) : x;
    if (!m) return noFilter(filters[c], x);
    filters[c] = m;
  }
  return { form: { filters, shape: f.shape ?? g.shape, on: f.shape ? f.on : g.on, ...(not && { not }) } };
}

/** F OR G: the same but in one column (joined there), or one side's filter on a column the other lacks (dropped). Both
 *  must leave out the same selection, or none. */
function disj(f: FilterForm, g: FilterForm): Formed {
  if (!same(f.not, g.not)) return { why: WHY.severalShapes };
  if (!same(f.shape, g.shape)) {
    if (f.shape && g.shape) return { why: f.on !== g.on ? WHY.severalViews : WHY.severalShapes };
    return { why: WHY.addedShape };
  }
  const cols = [...new Set([...Object.keys(f.filters), ...Object.keys(g.filters)])];
  const diff = cols.filter((c) => !same(f.filters[c], g.filters[c]));
  if (diff.length > 1) return { why: WHY.acrossColumns };
  if (!diff.length) return { form: f };
  const c = diff[0];
  const filters = { ...f.filters };
  const a = f.filters[c];
  const b = g.filters[c];
  if (!a || !b) delete filters[c];
  else {
    const j = join(a, b);
    if (!j) return noFilter(a, b);
    filters[c] = j;
  }
  return { form: { ...f, filters } };
}

/** F minus the part `p` (its form `g`, one column): F AND NOT g. A range's complement is one bound only where F's
 *  own bounds on the column (or the variable's ends, without missing values) leave one piece. */
function less(f: FilterForm, g: FilterForm, p: SelShape): Formed {
  if (g.shape || g.not) return { why: WHY.subtracted };
  const cols = Object.keys(g.filters);
  if (cols.length !== 1) return { why: WHY.acrossColumns };
  const c = cols[0];
  const x = g.filters[c];
  const vals = valsOf(x);
  let not: SclabFilter | null;
  if (vals) {
    not = otherVals(vals);
    if (!not) return { why: WHY.missingValues };
  } else {
    const [lo, hi] = boundsOf(x)!;
    const s = p.shape.type === 'range' ? p.shape : null;
    const own = f.filters[c] ? boundsOf(f.filters[c]) : null;
    // what is left of the column: F's bounds, else the variable's ends while it has no missing values
    const [f0, f1] = own ?? (s?.ext && !s.nan ? s.ext : [-Infinity, Infinity]);
    if (!(lo > f0) && !(hi < f1)) not = { between: [1, 0] };
    else if (!(lo > f0)) not = fromBounds(nextAfter(hi, true), own ? f1 : Infinity);
    else if (!(hi < f1)) not = fromBounds(own ? f0 : -Infinity, nextAfter(lo, false));
    else return { why: !own && s?.nan ? WHY.missing : WHY.gap };
    if (!not) return { why: !own && s?.nan ? WHY.missing : WHY.gap };
  }
  return conj(f, { filters: { [c]: not }, shape: null, on: null });
}

/** The parts combined in order as sclab's filters and one shape, or why they can't be. */
export function partsForm(parts: readonly SelShape[]): Formed {
  let f: FilterForm | null = null;
  for (const p of parts) {
    const g = partForm(p);
    if ('why' in g) return g;
    let r: Formed;
    if (p.op === 'sub') r = less(f ?? ALL, g.form, p);
    else if (!f || p.op === 'set') r = g;
    else r = p.op === 'and' ? conj(f, g.form) : disj(f, g.form);
    if ('why' in r) return r;
    f = r.form;
  }
  return { form: f ?? ALL };
}

/** The whole selection as sclab's filters and one shape (the parts, then the cards ANDed), or why it can't be. */
export function formOf(sel: Selection): Formed {
  const p = partsForm(partsOf(sel));
  if ('why' in p) return p;
  const cards: Record<string, SclabFilter> = {};
  for (const f of sel.filters) cards[f.column] = f.filter;
  return conj(p.form, { filters: cards, shape: null, on: null });
}

/** Why the selection can't be recorded as code ('' when it can): log axes, a gene on an axis, a range of an embedding
 *  component or of a gene, or a combination sclab's filters can't write (WHY). */
export function maskReason(sel: Selection): string {
  const f = formOf(sel);
  return 'why' in f ? f.why : '';
}

/** "as code" when the parts and the cards make one filter per column and at most one shape, "as mask" otherwise. */
export function modeOf(sel: Selection): 'code' | 'mask' {
  return maskReason(sel) ? 'mask' : 'code';
}

// ---------------------------------------------------------------- Invert

/** The cells not in `sel` as sclab's filters, or why they are a cell mask: the selection's own reason when it was a
 *  mask already. One filter on values stays one filter (in ↔ not in, is NA ↔ is not NA); anything else (shapes, ranges,
 *  several columns, an earlier inversion) is sclab's "not" of the selection. */
export function notForm(sel: Selection): Formed {
  const f = formOf(sel);
  if ('why' in f) return f;
  const simple = otherValues(f.form);
  if (simple) return { form: { filters: simple, shape: null, on: null } };
  const not = selectionOf(f.form);
  // nothing to leave out: sclab refuses an empty "not"
  return Object.keys(not).length ? { form: { filters: {}, shape: null, on: null, not } } : { why: WHY.inverted };
}

/** The complement of a form that is one filter on a column's values, as one filter; null: any other form, or values no
 *  one op says ("in … or NA"). */
function otherValues(form: FilterForm): Record<string, SclabFilter> | null {
  const cols = Object.keys(form.filters);
  if (form.shape || form.not || cols.length !== 1) return null;
  const v = valsOf(form.filters[cols[0]]);
  const other = v && otherVals(v);
  return other ? { [cols[0]]: other } : null;
}

/** Drawn shapes (lasso, box) and filters (cards, ranges, categories) in a selection's parts, through earlier "Not"s. */
function partCounts(parts: readonly SelShape[], filters: readonly ActiveFilter[]): { shapes: number; filters: number } {
  const out = { shapes: 0, filters: filters.length };
  for (const p of parts) {
    if (p.shape.type === 'not') {
      const inner = partCounts(p.shape.parts, p.shape.filters);
      out.shapes += inner.shapes;
      out.filters += inner.filters;
    } else if (is2D(p)) out.shapes++;
    else out.filters++;
  }
  return out;
}

/** "Not leiden = 1" (one part, by its own text), "Not (2 shapes · 1 filter)" (more) */
export function notText(s: Pick<NotShape, 'parts' | 'filters'>): string {
  const n = partCounts(s.parts, s.filters);
  if (n.shapes + n.filters === 1) return `Not ${s.filters.length ? s.filters[0].text : partWord(s.parts[0], true)}`;
  const bits: string[] = [];
  if (n.shapes) bits.push(fmtCount(n.shapes, 'shape'));
  if (n.filters) bits.push(fmtCount(n.filters, 'filter'));
  return `Not (${bits.join(' · ')})`;
}

/** The one part that replaces `sel` when it is inverted: its cells are the caller's (the mask's complement). `was`:
 *  the model's pieces it replaces. */
export function notPart(sel: Selection, was: NotShape['was']): SelShape {
  const f = notForm(sel);
  const parts = partsOf(sel);
  const on = [...new Set(parts.map((p) => p.on).filter(Boolean))].join(', ');
  const shape: NotShape = { type: 'not', parts, filters: sel.filters, form: 'form' in f ? f.form : null, was };
  return { op: 'set', shape, on, exact: 'form' in f, ...('why' in f && { why: f.why }) };
}

// ---------------------------------------------------------------- the parts as words

/** the operators between parts */
export const OP_SIGN: Record<SelOp, string> = { set: '', add: '+', sub: '−', and: '∩' };

/** one part as a word: "lasso on UMAP", "range on total_counts" (alone: its values, "total_counts 1,200–3,400"),
 *  "leiden = 3" */
function partWord(p: SelShape, alone: boolean): string {
  const s = p.shape;
  if (s.type === 'not') return notText(s);
  if (s.type === 'range') return alone ? s.text : `range on ${p.on}`;
  if (s.type === 'cats') return s.text;
  return `${s.type} on ${p.on}`;
}

/** The parts as words with their operators; a run of 2D shapes added on one view is "2 shapes on UMAP". */
function partTokens(parts: readonly SelShape[]): { text: string; on: string }[] {
  const out: { text: string; on: string; op: SelOp; n: number; d2: boolean }[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    const d2 = is2D(p);
    if (last && d2 && last.d2 && p.op === 'add' && last.on === p.on && last.op !== 'sub' && last.op !== 'and') {
      last.n++;
      last.text = `${last.n} shapes on ${p.on}`;
      continue;
    }
    const op: SelOp = out.length ? (p.op === 'set' ? 'add' : p.op) : p.op === 'sub' ? 'sub' : 'set';
    out.push({ text: partWord(p, parts.length === 1), on: p.on, op, n: 1, d2 });
  }
  return out.map((t) => ({ text: OP_SIGN[t.op] ? `${OP_SIGN[t.op]} ${t.text}` : t.text, on: t.on }));
}

/** The parts in drawing order: "lasso on UMAP − box on PCA", "2 shapes on UMAP + range on total_counts" ('' none).
 *  More parts than `max` read "4 parts · UMAP, PCA". */
export function shapeWord(shapes: readonly SelShape[], max = Infinity): string {
  const t = partTokens(shapes);
  if (!t.length) return '';
  if (t.length > max) return `${t.length} parts · ${[...new Set(t.map((x) => x.on).filter(Boolean))].join(', ')}`;
  return t.map((x) => x.text).join(' ');
}

/** the filter texts and the parts left for words: a 1D range alone reads as a filter, first ("total_counts
 *  1,200–3,400 + 1 filter") */
function textParts(sel: Selection): { texts: string[]; parts: SelShape[] } {
  const parts = partsOf(sel);
  const texts = sel.filters.map((f) => f.text);
  const only = parts.length === 1 && parts[0].op === 'set' ? parts[0].shape : null;
  return only?.type === 'range' ? { texts: [only.text, ...texts], parts: [] } : { texts, parts };
}

/** Chip summary: "lasso on UMAP", "total_counts 1,200–3,400", "2 shapes on UMAP", "lasso on UMAP ∩ leiden = 3",
 *  "leiden 0–3 + 1 filter · lasso on UMAP"; more than 3 parts "4 parts · UMAP, PCA". */
export function summaryOf(sel: Selection): string {
  const { texts: t, parts: shapes } = textParts(sel);
  const parts: string[] = [];
  if (t.length) parts.push(t[0] + (t.length > 1 ? ` + ${t.length - 1} ${t.length > 2 ? 'filters' : 'filter'}` : ''));
  const w = shapeWord(shapes, 3);
  if (w) parts.push(w);
  return parts.join(' · ');
}

/** Everything, for History and the toasts: "leiden 0–3 + pct ≤ 8.0 + lasso on UMAP − box on PCA". */
export function fullText(sel: Selection): string {
  const { texts, parts } = textParts(sel);
  const w = shapeWord(parts);
  return [...texts, ...(w ? [w] : [])].join(' + ');
}

/** What Keep / Drop (filter_rows) and Label (apply_label) get: the filters and one exact shape as code, else the mask
 *  (stored first with selection.store). */
export function toFilterParams(sel: Selection): { filters: Record<string, SclabFilter>; shape: SclabShape | null; not?: SclabSelection } | { mask: Uint8Array } {
  const f = formOf(sel);
  if ('why' in f) return { mask: sel.mask };
  return { filters: f.form.filters, shape: f.form.shape, ...(f.form.not && { not: f.form.not }) };
}

// ---------------------------------------------------------------- History text of a selection step

const auto = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 3 }).replace('-', '−');
const litText = (v: unknown) => (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v));

/** one recorded filter as text: "leiden 0–3", "pct_counts_mt ≤ 8", "batch not in b1" */
export function filterText(column: string, f: Record<string, unknown>): string {
  if (isEmbedColumn(column)) {
    const t = filterRangeText(column, f);
    if (t) return t;
  }
  if (Array.isArray(f.between) && f.between.length === 2) {
    const [a, b] = f.between.map(Number);
    return `${column} ${a < 0 ? `${auto(a)} to ${auto(b)}` : `${auto(a)}–${auto(b)}`}`;
  }
  if (f.ge != null) return `${column} ≥ ${auto(Number(f.ge))}`;
  if (f.le != null) return `${column} ≤ ${auto(Number(f.le))}`;
  if (f.isna === true) return valsText(column, [], true);
  if (f.notna === true) return `${column} is not ${NA_VALUE}`;
  if (Array.isArray(f.isin)) return valsText(column, f.isin.map(litText), f.na === true);
  if (Array.isArray(f.not_in)) {
    const v = f.not_in.map(litText);
    return `${column} not in ${v.length <= 3 ? v.join(', ') : fmtCount(v.length, 'value')}`;
  }
  return column;
}

/** a number as sclab's text writes it (integers whole, else 6 significant figures) */
const g6 = (v: unknown) => (typeof v === 'number' && !Number.isInteger(v) ? String(Number(v.toPrecision(6))) : litText(v));
/** a recorded list, or History's summary of a long one */
const listText = (v: unknown): string => (Array.isArray(v) ? v.map(g6).join(', ') : v && typeof v === 'object' && 'len' in v ? `${v.len} values` : g6(v));

/** one filter as sclab's describe_selection writes it; an embedding's coordinate reads as elsewhere ("UMAP 1 2.1–5.4") */
function sclabFilterText(column: string, f: Record<string, unknown>): string {
  const emb = isEmbedColumn(column) ? filterRangeText(column, f) : '';
  if (emb) return emb;
  if ('isin' in f) {
    const n = Array.isArray(f.isin) ? f.isin.length : 0;
    if (f.na === true) return Array.isArray(f.isin) && !n ? `${column} is NA` : `${column} in ${listText(f.isin)} or NA`;
    return `${column} ${n === 1 ? '=' : 'in'} ${listText(f.isin)}`;
  }
  if ('not_in' in f) return `${column} not in ${listText(f.not_in)}`;
  if ('between' in f) return `${column} in [${listText(f.between)}]`;
  if ('ge' in f) return `${column} ≥ ${listText(f.ge)}`;
  if ('le' in f) return `${column} ≤ ${listText(f.le)}`;
  if ('isna' in f) return `${column} is NA`;
  return 'notna' in f ? `${column} is not NA` : column;
}

/** sclab's describe_selection (dev112): "lasso on UMAP · leiden = 3 · not (picked cells)". The app writes a
 *  selection's "not" with it, as sclab's History and slot panel do. */
export function describeSelection(selection: Record<string, unknown>): string {
  const parts: string[] = [];
  const sh = selection.shape as { type?: string; basis?: string; dims?: unknown[] } | null | undefined;
  if (sh) parts.push(`${sh.type} on ${sh.basis ? sh.basis.replace(/^X_/, '').toUpperCase() : (sh.dims ?? []).join(', ')}`);
  for (const [c, f] of Object.entries((selection.filters ?? {}) as Record<string, Record<string, unknown>>)) parts.push(sclabFilterText(c, f));
  if (selection.mask) parts.push('picked cells');
  const not = negationText(selection.not);
  if (not) parts.push(not);
  return parts.join(' · ');
}

/** "not (lasso on UMAP · leiden = 3)": a selection's "not" ('' without one) */
export function negationText(not: unknown): string {
  return not && typeof not === 'object' ? `not (${describeSelection(not as Record<string, unknown>)})` : '';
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
  const not = negationText(params.not);
  if (not) parts.push(not);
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

