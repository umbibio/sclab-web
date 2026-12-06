// Cell selection. The geometry, in data coordinates on the plotted positions (typed arrays, no DOM): which cells a
// box, a lasso polygon or a 1D range takes, and how shapes combine (replace, add, subtract). Masks are Uint8Array, 1 =
// selected; cells with a NaN coordinate are never selected. Fast for 1M cells: a bounding box prefilter, and the lasso
// tests each cell only against the polygon edges of its horizontal band. And the selection record (state/selection
// holds it): its shapes in sclab's filter_rows format, its summary, "as code" or "as mask" (toFilterParams).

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

// ---------------------------------------------------------------- the selection record

/** sclab filter_rows shapes, data coordinates. `basis`: the obsm key, `dims` its 0-based columns; without `basis` the
 *  axes are obs columns and `dims` their names. */
export type SclabShape =
  | { type: 'box'; basis?: string; dims: [number, number] | [string, string]; x: [number, number]; y: [number, number] }
  | { type: 'lasso'; basis?: string; dims: [number, number] | [string, string]; polygon: Pt[] };

/** sclab filter_rows filters (per obs column) */
export type SclabFilter = { isin: (string | number)[] } | { between: [number, number] };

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
}

export interface Selection {
  /** the cells it was made on (cellsKey) */
  key: string;
  /** cells in the dataset (the mask's length) */
  total: number;
  /** 1 = selected, in the current obs order */
  mask: Uint8Array;
  count: number;
  shapes: SelShape[];
  /** filters ANDed with the shapes (the Select tab, not built: always empty) */
  filters: Record<string, SclabFilter>;
}

/** "as code" for one exact shape (sclab can recompute it), "as mask" otherwise. */
export function modeOf(sel: Selection): 'code' | 'mask' {
  const p = toFilterParams(sel);
  return 'mask' in p ? 'mask' : 'code';
}

/** "lasso on UMAP", "box on PCA", "total_counts 1,200–3,400", "2 shapes on UMAP". */
export function summaryOf(sel: Selection): string {
  const sh = sel.shapes;
  if (!sh.length) return '';
  if (sh.length === 1) {
    const s = sh[0].shape;
    return s.type === 'range' ? s.text : `${s.type} on ${sh[0].on}`;
  }
  const on = new Set(sh.map((s) => s.on));
  return `${sh.length} shapes${on.size === 1 ? ` on ${sh[0].on}` : ''}`;
}

/** What Keep/Drop (filter_rows) would get: one exact shape as code (`shape` or a range's `between` filter), else the
 *  mask must be stored first. */
export function toFilterParams(sel: Selection): { filters: Record<string, SclabFilter>; shape: SclabShape | null } | { mask: Uint8Array } {
  const sh = sel.shapes;
  if (sh.length !== 1 || sh[0].op !== 'set' || !sh[0].exact) return { mask: sel.mask };
  const s = sh[0].shape;
  if (s.type === 'range') {
    if (!s.column) return { mask: sel.mask };
    return { filters: { ...sel.filters, [s.column]: { between: [s.lo, s.hi] } }, shape: null };
  }
  return { filters: { ...sel.filters }, shape: s };
}
