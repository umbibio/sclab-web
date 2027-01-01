// AnnData on top of the Zarr reader: the summary a viewer needs before drawing (cells, genes, columns and their kinds,
// embeddings, how X is stored), and the reads: an embedding's two components, a column, one gene's values. Encodings:
// dataframe, categorical, string-array, nullable-integer, nullable-boolean, nullable-string-array, array, csr_matrix,
// csc_matrix (anndata's, and sclab's write_web_zarr layouts: X/ as a csc_matrix in a preview with genes, X/csc beside a
// CSR X in a full store, no X in a labels-only preview).
import { checkAddress, storeBase } from './address';
import { malformed, refused, ZarrError } from './errors';
import { Budget, Gate, type FetchLike, type HttpContext } from './http';
import { limitsWith, type Limits } from './limits';
import { openStore, readArray, type ArrayNode, type Node, type Store, type Values } from './zarr';

export interface ColumnInfo {
  name: string;
  /** category: categorical (and bool, read as False / True); number; string: read as categories of its values */
  kind: 'category' | 'number' | 'string';
  /** categories declared (categorical columns), 2 for bool */
  categories?: number;
}

export interface EmbeddingInfo {
  key: string;
  dims: number;
}

/** How one gene can be read. */
export type GeneAccess =
  /** a gene-major copy (CSC): a few small range reads per gene */
  | 'gene-major'
  /** X by cell (CSR, or dense) under the gene cap: the first gene reads all of X (CSR) or a column of chunks (dense) */
  | 'cell-ordered'
  /** X by cell, over the gene cap: no gene reads */
  | 'over-cap'
  /** no X (a labels-only preview), or an X the reader refuses */
  | 'none';

export interface Summary {
  /** the store's address and host (with port) */
  address: string;
  host: string;
  format: 2 | 3;
  nObs: number;
  nVars: number;
  /** nObs over limits.maxCells: nothing else should be read */
  tooLarge: boolean;
  /** obs columns the reader can read, in the store's order */
  obs: ColumnInfo[];
  /** obsm arrays of 2 or more components */
  embeddings: EmbeddingInfo[];
  /** sclab's preview flag (root attributes `sclab: {preview: true, x}`); null: a full store */
  preview: { x: 'csc' | 'none' } | null;
  x: {
    kind: 'none' | 'csc' | 'csr' | 'dense' | 'refused';
    /** X/csc (full store) or X itself (csc preview) */
    geneMajor: boolean;
    /** what a gene read of a cell-ordered X fetches (decoded bytes); 0 when gene-major or none */
    cellOrderedBytes: number;
  };
  genes: GeneAccess;
  /** layers with a gene-major copy, besides X */
  layers: string[];
  /** every layer, readable or not, in the store's order */
  layerNames: string[];
  /** var columns that hold gene symbols (gene-names.md §5's names, present and of strings) */
  symbolColumns: string[];
  /** nodes the reader refused at open, and why (a codec off the allowlist, a size over a cap) */
  refused: { path: string; reason: string }[];
}

export type Column =
  | { kind: 'category'; codes: Int32Array; categories: string[] }
  | { kind: 'number'; values: Float32Array };

export interface OpenOptions {
  limits?: Partial<Limits>;
  /** hosts refused besides the private ones (exact or a parent domain) */
  blocked?: readonly string[];
  /** the fetch to use (tests, a measurement's throttle); the request options are the reader's own */
  fetch?: FetchLike;
  signal?: AbortSignal;
}

export type OpenResult = { ok: true; dataset: Dataset } | { ok: false; why: 'not-zarr' | 'not-consolidated' | 'not-anndata' };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const enc = (n: Node | undefined) => (n && isObj(n.attrs) ? n.attrs['encoding-type'] : undefined);

/** The symbol columns gene-names.md §5 names, in its order. */
export const SYMBOL_COLUMNS = ['symbol', 'gene_symbols', 'gene_symbol', 'gene_name', 'feature_name', 'gene_names', 'Name', 'name', 'gene'];

/**
 * Open an AnnData Zarr store by its https address: one request for the metadata (zarr.json; for Zarr v2 .zmetadata),
 * nothing else. Throws ZarrError for an address the reader refuses and for network failures (unreachable, timeout,
 * http); answers `ok: false` for a store that is not Zarr, has no consolidated metadata, or is not AnnData.
 */
export async function open(address: string, opts: OpenOptions = {}): Promise<OpenResult> {
  const chk = checkAddress(address, opts.blocked ?? []);
  if (!chk.ok) throw refused('address', `address refused (${chk.why})`);
  const limits = limitsWith(opts.limits);
  const base = storeBase(chk.url);
  const fetchImpl: FetchLike = opts.fetch ?? ((u, i) => globalThis.fetch(u, i));
  const ctx: HttpContext = {
    fetch: fetchImpl,
    timeoutMs: limits.timeoutMs,
    deadlineMs: limits.requestDeadlineMs,
    maxRequestBytes: limits.maxRequestBytes,
    budget: new Budget(limits.maxMetadataBytes * 2),
    gate: new Gate(Math.max(1, Math.floor(limits.maxConcurrentRequests))),
    signal: opts.signal,
  };
  const r = await openStore(base, ctx, limits);
  if (!r.ok) return r;
  const ds = Dataset.fromStore(r.store, r.rootAttrs, chk.host, ctx, limits);
  return ds ? { ok: true, dataset: ds } : { ok: false, why: 'not-anndata' };
}

/** The node of an array (not refused), or null. */
const arrayAt = (s: Store, p: string): ArrayNode | null => {
  const n = s.nodes.get(p);
  return n && n.kind === 'array' ? n : null;
};

/** The length of a 1D string / number element at `p` (array, or a nullable-* group's values); null if none. */
function lengthOf(s: Store, p: string): number | null {
  const n = s.nodes.get(p);
  if (!n) return null;
  if (n.kind === 'array') return n.shape.length === 1 ? n.shape[0] : null;
  if (n.kind === 'group') {
    const v = arrayAt(s, `${p}/values`);
    return v && v.shape.length === 1 ? v.shape[0] : null;
  }
  return null;
}

/** A csc_matrix group at `p` of shape [nObs, nVars] whose arrays the reader takes. */
function cscOk(s: Store, p: string, nObs: number, nVars: number | null): boolean {
  const g = s.nodes.get(p);
  if (!g || g.kind !== 'group' || enc(g) !== 'csc_matrix') return false;
  const shape = g.attrs.shape;
  if (!Array.isArray(shape) || shape[0] !== nObs || (nVars !== null && shape[1] !== nVars)) return false;
  const data = arrayAt(s, `${p}/data`);
  const idx = arrayAt(s, `${p}/indices`);
  const ptr = arrayAt(s, `${p}/indptr`);
  return !!data && !!idx && !!ptr && data.shape[0] === idx.shape[0] && ptr.shape[0] === Number(shape[1]) + 1 && idx.dtype !== 'string' && data.dtype !== 'string';
}

const ITEM: Record<string, number> = { bool: 1, int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, int64: 8, uint64: 8, float32: 4, float64: 8 };

export class Dataset {
  readonly summary: Summary;
  private ctx: HttpContext;
  private readonly store: Store;
  private readonly limits: Limits;
  /** the obs index's name (not a column) */
  readonly indexName: string;
  /** reads kept for the dataset's life (the var names, symbol columns, a CSR X): once done, for every view; while
   *  pending, only for the view that started them (an aborted view's reads are not handed to the next) */
  private kept = new Map<string, { p: Promise<unknown>; ctx: HttpContext; ok: boolean }>();
  /** bytes and requests over the dataset's life (all views) */
  readonly totals = { bytes: 0, requests: 0 };

  private constructor(store: Store, summary: Summary, ctx: HttpContext, limits: Limits, indexName: string) {
    this.store = store;
    this.summary = summary;
    this.ctx = ctx;
    this.limits = limits;
    this.indexName = indexName;
    this.totals.bytes = ctx.budget.used;
    this.totals.requests = ctx.budget.requests;
    this.newView(ctx.signal);
  }

  private keep<T>(key: string, f: () => Promise<T>): Promise<T> {
    const k = this.kept.get(key);
    if (k && (k.ok || k.ctx === this.ctx)) return k.p as Promise<T>;
    const p = f();
    const e = { p: p as Promise<unknown>, ctx: this.ctx, ok: false };
    this.kept.set(key, e);
    p.then(
      () => (e.ok = true),
      () => this.kept.get(key) === e && this.kept.delete(key),
    );
    return p;
  }

  /** Build the summary from the metadata alone; null when the store is not AnnData. */
  static fromStore(s: Store, root: Obj, host: string, ctx: HttpContext, limits: Limits): Dataset | null {
    const obs = s.nodes.get('obs');
    if (root['encoding-type'] !== 'anndata' || !obs || obs.kind !== 'group') return null;
    const indexName = typeof obs.attrs._index === 'string' ? obs.attrs._index : '_index';
    const nObs = lengthOf(s, `obs/${indexName}`);
    if (nObs === null) return null;
    const refusedList = [...s.nodes.values()].filter((n) => n.kind === 'refused').map((n) => ({ path: n.path, reason: (n as { detail: string }).detail }));
    const varG = s.nodes.get('var');
    const varIndex = varG && varG.kind === 'group' && typeof varG.attrs._index === 'string' ? varG.attrs._index : '_index';
    const nVarsIdx = lengthOf(s, `var/${varIndex}`);
    const sclab = isObj(root.sclab) ? root.sclab : null;
    const preview = sclab && sclab.preview === true && (sclab.x === 'csc' || sclab.x === 'none') ? { x: sclab.x as 'csc' | 'none' } : null;
    const summary: Summary = {
      address: s.base,
      host,
      format: s.format,
      nObs,
      nVars: nVarsIdx ?? 0,
      tooLarge: nObs > limits.maxCells,
      obs: [],
      embeddings: [],
      preview,
      x: { kind: 'none', geneMajor: false, cellOrderedBytes: 0 },
      genes: 'none',
      layers: [],
      layerNames: [],
      symbolColumns: [],
      refused: refusedList,
    };
    const ds = new Dataset(s, summary, ctx, limits, indexName);
    if (summary.tooLarge) return ds;
    // columns
    const order = Array.isArray(obs.attrs['column-order']) ? obs.attrs['column-order'] : [];
    for (const name of order) {
      if (typeof name !== 'string' || !name || name.length > 512 || name === indexName) continue;
      const info = columnInfo(s, `obs/${name}`, name, nObs, limits);
      if (info) summary.obs.push(info);
    }
    // embeddings
    for (const [p, n] of s.nodes) {
      const m = /^obsm\/([^/]+)$/.exec(p);
      if (!m || n.kind !== 'array' || n.dtype === 'string' || n.dtype === 'bool') continue;
      if (n.shape.length === 2 && n.shape[0] === nObs && n.shape[1] >= 2) summary.embeddings.push({ key: m[1], dims: n.shape[1] });
    }
    summary.embeddings.sort((a, b) => a.key.localeCompare(b.key));
    // X
    const X = s.nodes.get('X');
    const nVars = summary.nVars;
    if (X?.kind === 'refused') summary.x.kind = 'refused';
    else if (X?.kind === 'array') {
      if (X.shape.length === 2 && X.shape[0] === nObs && X.dtype !== 'string') {
        summary.x.kind = 'dense';
        summary.x.cellOrderedBytes = nObs * X.chunks[1] * (ITEM[X.dtype] ?? 8);
      } else summary.x.kind = 'refused';
    } else if (X?.kind === 'group') {
      const e = enc(X);
      if (e === 'csc_matrix') {
        summary.x.kind = cscOk(s, 'X', nObs, nVars || null) ? 'csc' : 'refused';
        summary.x.geneMajor = summary.x.kind === 'csc';
      } else if (e === 'csr_matrix') {
        const data = arrayAt(s, 'X/data');
        const idx = arrayAt(s, 'X/indices');
        const ptr = arrayAt(s, 'X/indptr');
        if (data && idx && ptr && ptr.shape[0] === nObs + 1 && data.shape[0] === idx.shape[0] && data.dtype !== 'string' && idx.dtype !== 'string') {
          summary.x.kind = 'csr';
          summary.x.geneMajor = cscOk(s, 'X/csc', nObs, nVars || null);
          summary.x.cellOrderedBytes = data.shape[0] * ((ITEM[data.dtype] ?? 8) + (ITEM[idx.dtype] ?? 8)) + ptr.shape[0] * (ITEM[ptr.dtype] ?? 8);
        } else summary.x.kind = 'refused';
      } else summary.x.kind = 'refused';
    }
    if (summary.x.geneMajor) summary.x.cellOrderedBytes = 0;
    summary.genes =
      summary.x.kind === 'none' || summary.x.kind === 'refused' || !nVars
        ? 'none'
        : summary.x.geneMajor
          ? 'gene-major'
          : summary.x.cellOrderedBytes <= limits.maxCellOrderedGeneBytes
            ? 'cell-ordered'
            : 'over-cap';
    if (summary.genes !== 'none' && nVars > limits.maxGenes) summary.genes = 'over-cap';
    // gene-major layers (a full store's layers/<name>/csc, or a csc_matrix layer)
    for (const [p, n] of s.nodes) {
      const m = /^layers\/([^/]+)$/.exec(p);
      if (m && n.kind !== 'refused') summary.layerNames.push(m[1]);
      if (!m || n.kind !== 'group') continue;
      if (cscOk(s, p, nObs, nVars || null) || cscOk(s, `${p}/csc`, nObs, nVars || null)) summary.layers.push(m[1]);
    }
    // symbol columns: strings in var, by gene-names.md §5's names
    const varOrder = varG && varG.kind === 'group' && Array.isArray(varG.attrs['column-order']) ? varG.attrs['column-order'] : [];
    for (const c of SYMBOL_COLUMNS) if (varOrder.includes(c) && (columnInfo(s, `var/${c}`, c, nVars, limits)?.kind ?? 'number') !== 'number') summary.symbolColumns.push(c);
    return ds;
  }

  /** Start a new view: its budget (limits.maxViewBytes, maxViewDecodedBytes, maxViewRequests) counts from here;
   *  `signal` aborts its requests. open() starts the first. */
  newView(signal?: AbortSignal) {
    const l = this.limits;
    this.ctx = { ...this.ctx, budget: new Budget(l.maxViewBytes, l.maxViewDecodedBytes, l.maxViewRequests), signal };
  }

  /** Bytes and requests of the current view so far. */
  viewStats() {
    return { bytes: this.ctx.budget.used, requests: this.ctx.budget.requests, decoded: this.ctx.budget.decoded };
  }

  private async read(path: string, sel?: [number, number][]): Promise<Values> {
    const b0 = this.ctx.budget.used;
    const r0 = this.ctx.budget.requests;
    const budget = this.ctx.budget;
    try {
      return await readArray(this.store, this.ctx, path, sel);
    } finally {
      this.totals.bytes += budget.used - b0;
      this.totals.requests += budget.requests - r0;
    }
  }

  /** Components `dims` (0-based, two or three) of embedding `key`, as float32: x, y and, for three, z. Components
   *  close together are one read (the block between them), others a read each. */
  async embedding(key: string, dims: [number, number]): Promise<{ x: Float32Array; y: Float32Array }>;
  async embedding(key: string, dims: [number, number, number]): Promise<{ x: Float32Array; y: Float32Array; z: Float32Array }>;
  async embedding(key: string): Promise<{ x: Float32Array; y: Float32Array }>;
  async embedding(key: string, dims: number[] = [0, 1]): Promise<{ x: Float32Array; y: Float32Array; z?: Float32Array }> {
    const e = this.summary.embeddings.find((x) => x.key === key);
    if (!e) throw new ZarrError('missing', `no embedding ${key}`);
    if (!(dims.length === 2 || dims.length === 3) || !dims.every((d) => Number.isInteger(d) && d >= 0 && d < e.dims))
      throw new ZarrError('missing', `no component ${dims.map((d) => d + 1).join(' / ')} of ${key}`);
    const n = this.summary.nObs;
    const lo = Math.min(...dims);
    const hi = Math.max(...dims);
    const pick = async (a: number, b: number) => {
      const w = b - a + 1;
      const v = (await this.read(`obsm/${key}`, [
        [0, n],
        [a, b + 1],
      ])) as Exclude<Values, string[]>;
      return (d: number) => {
        const out = new Float32Array(n);
        for (let i = 0; i < n; i++) out[i] = v[i * w + d - a];
        return out;
      };
    };
    let cols: Float32Array[];
    if (hi - lo <= 8) {
      const at = await pick(lo, hi);
      cols = dims.map(at);
    } else cols = await Promise.all(dims.map(async (d) => (await pick(d, d))(d)));
    return cols.length === 3 ? { x: cols[0], y: cols[1], z: cols[2] } : { x: cols[0], y: cols[1] };
  }

  /** An obs column: categories (categorical, bool, strings) with codes (-1 missing), or numbers (NaN missing). */
  async column(name: string): Promise<Column> {
    const info = this.summary.obs.find((c) => c.name === name);
    if (!info) throw new ZarrError('missing', `no column ${name}`);
    return this.readColumn(`obs/${name}`);
  }

  private async readColumn(p: string): Promise<Column> {
    const s = this.store;
    const n = s.nodes.get(p);
    if (!n || n.kind === 'refused') throw new ZarrError('missing', `no column ${p}`);
    const e = enc(n);
    if (n.kind === 'array') {
      const v = await this.read(p);
      if (Array.isArray(v)) return categoriesOf(v, null, this.limits);
      if (n.dtype === 'bool') return boolColumn(v as Uint8Array, null);
      return { kind: 'number', values: toF32(v, null) };
    }
    if (e === 'categorical') {
      const [codes, cats] = await Promise.all([this.read(`${p}/codes`), this.read(`${p}/categories`)]);
      const categories = Array.isArray(cats) ? cats : Array.from(cats as Float64Array, (x) => String(x));
      const out = new Int32Array(codes.length);
      const k = categories.length;
      const c = codes as Int32Array;
      for (let i = 0; i < out.length; i++) out[i] = c[i] >= 0 && c[i] < k ? c[i] : -1;
      return { kind: 'category', codes: out, categories };
    }
    const [vals, mask] = await Promise.all([this.read(`${p}/values`), arrayAt(s, `${p}/mask`) ? this.read(`${p}/mask`) : Promise.resolve(null)]);
    const m = mask as Uint8Array | null;
    if (e === 'nullable-boolean') return boolColumn(vals as Uint8Array, m);
    if (e === 'nullable-integer') return { kind: 'number', values: toF32(vals, m) };
    return categoriesOf(vals as string[], m, this.limits);
  }

  /** The var index (gene IDs), read once. */
  varNames(): Promise<string[]> {
    const g = this.store.nodes.get('var');
    const idx = g && g.kind === 'group' && typeof g.attrs._index === 'string' ? g.attrs._index : '_index';
    if (this.summary.nVars > this.limits.maxGenes) return Promise.reject(refused('shape', `${this.summary.nVars} genes`));
    return this.keep('var', () => this.strings(`var/${idx}`, false).then((v) => v.map((x) => x ?? '')));
  }

  /** A var column of strings (symbols), null for missing values. */
  symbols(column: string): Promise<(string | null)[]> {
    if (!this.summary.symbolColumns.includes(column)) return Promise.reject(new ZarrError('missing', `no var column ${column}`));
    return this.keep(`symbols|${column}`, () => this.strings(`var/${column}`, false));
  }

  /** Strings of a string-array, a nullable-string-array, or a categorical of strings (missing: null). `mask` false: a
   *  nullable-string-array's mask is not read and '' stands for missing (gene names and symbols: a mask with nothing
   *  masked is stored as no chunk at all, and asking for it is a 404 in the browser's console). */
  private async strings(p: string, mask = true): Promise<(string | null)[]> {
    const n = this.store.nodes.get(p);
    if (!n || n.kind === 'refused') throw new ZarrError('missing', `no ${p}`);
    if (n.kind === 'array') {
      const v = await this.read(p);
      return Array.isArray(v) ? v : Array.from(v as Float64Array, String);
    }
    if (enc(n) === 'categorical') {
      const col = await this.readColumn(p);
      if (col.kind !== 'category') throw new ZarrError('missing', `${p} is not strings`);
      return Array.from(col.codes, (c) => (c >= 0 ? col.categories[c] : null));
    }
    const [vals, masked] = await Promise.all([this.read(`${p}/values`), mask && arrayAt(this.store, `${p}/mask`) ? this.read(`${p}/mask`) : Promise.resolve(null)]);
    const v = vals as string[];
    const m = masked as Uint8Array | null;
    return v.map((x, i) => (m && m[i] ? null : !mask && x === '' ? null : String(x)));
  }

  /**
   * A gene's index by its ID (the var index), else by a symbol unique in the first symbol column; null when not found
   * or the symbol is not unique.
   */
  async findGene(q: string): Promise<number | null> {
    const ids = await this.varNames();
    const j = ids.indexOf(q);
    if (j >= 0) return j;
    const col = this.summary.symbolColumns[0];
    if (!col) return null;
    const sym = await this.symbols(col);
    let hit = -1;
    for (let i = 0; i < sym.length; i++) {
      if (sym[i] !== q) continue;
      if (hit >= 0) return null;
      hit = i;
    }
    return hit >= 0 ? hit : null;
  }

  /** The gene-major group to read genes of `layer` from ('X' or null: X). */
  private geneGroup(layer: string | null): string | null {
    const s = this.store;
    const { nObs } = this.summary;
    const nVars = this.summary.nVars || null;
    if (!layer || layer === 'X') return this.summary.x.kind === 'csc' ? 'X' : this.summary.x.geneMajor ? 'X/csc' : null;
    if (!this.summary.layers.includes(layer)) return null;
    return cscOk(s, `layers/${layer}`, nObs, nVars) ? `layers/${layer}` : `layers/${layer}/csc`;
  }

  /** Gene `j`'s value in every cell (float32, 0 where X stores nothing). Layers: gene-major copies only. */
  async gene(j: number, layer: string | null = null): Promise<Float32Array> {
    const { nObs, nVars } = this.summary;
    if (!(Number.isInteger(j) && j >= 0 && j < nVars)) throw new ZarrError('missing', `no gene ${j}`);
    const out = new Float32Array(nObs);
    const g = this.geneGroup(layer);
    if (g) {
      const ptr = (await this.read(`${g}/indptr`, [[j, j + 2]])) as Exclude<Values, string[]>;
      const a = Number(ptr[0]);
      const b = Number(ptr[1]);
      // a column: integers, in order, within the stored values, at most one value per cell
      const nnz = arrayAt(this.store, `${g}/data`)?.shape[0] ?? 0;
      if (!(Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= a && b <= nnz && b - a <= nObs)) throw malformed(`bad indptr of ${g}`);
      if (b === a) return out;
      const [data, idx] = await Promise.all([this.read(`${g}/data`, [[a, b]]), this.read(`${g}/indices`, [[a, b]])]);
      const d = data as Float32Array;
      const ix = idx as Int32Array;
      if (ix.length !== b - a || d.length !== b - a) throw malformed(`bad column of ${g}`);
      for (let k = 0; k < ix.length; k++) {
        const i = ix[k];
        if (!(Number.isInteger(i) && i >= 0 && i < nObs)) throw malformed(`a cell index out of range in ${g}`);
        out[i] = d[k];
      }
      return out;
    }
    if (layer && layer !== 'X') throw new ZarrError('missing', `no gene-major copy of layer ${layer}`);
    if (this.summary.genes !== 'cell-ordered') throw refused('gene-cap', 'X is stored by cell and over the gene cap');
    if (this.summary.x.kind === 'dense') {
      const col = (await this.read('X', [
        [0, nObs],
        [j, j + 1],
      ])) as Exclude<Values, string[]>;
      for (let i = 0; i < nObs; i++) out[i] = col[i];
      return out;
    }
    // CSR: all of X once (under the gene cap), then a scan per gene
    const { ptr, idx, data } = await this.keep('csr', () =>
      Promise.all([this.read('X/indptr'), this.read('X/indices'), this.read('X/data')]).then(([ptr, idx, data]) => {
        checkCsr(ptr as Exclude<Values, string[]>, idx as Exclude<Values, string[]>, data.length, nObs, nVars);
        return { ptr, idx, data };
      }),
    );
    const p = ptr as Float64Array;
    const ix = idx as Int32Array;
    const d = data as Float32Array;
    for (let r = 0; r < nObs; r++) {
      const end = Math.min(p[r + 1], ix.length);
      for (let k = p[r]; k < end; k++) {
        if (ix[k] === j) {
          out[r] = d[k];
          break;
        }
      }
    }
    return out;
  }
}

/** A CSR X as read: indptr of nRows + 1 integers from 0, in order, ending at the number of stored values (indices and
 *  data alike); every column index within nCols. Throws malformed otherwise (a gene scan then never runs). */
function checkCsr(ptr: Exclude<Values, string[]>, idx: Exclude<Values, string[]>, nData: number, nRows: number, nCols: number) {
  if (ptr.length !== nRows + 1 || ptr[0] !== 0) throw malformed('bad indptr of X');
  for (let r = 0; r < nRows; r++) {
    const a = ptr[r];
    const b = ptr[r + 1];
    if (!(Number.isInteger(b) && b >= a)) throw malformed('bad indptr of X');
  }
  if (ptr[nRows] !== idx.length || idx.length !== nData) throw malformed('indptr of X does not match its values');
  for (let k = 0; k < idx.length; k++) {
    const j = idx[k];
    if (!(Number.isInteger(j) && j >= 0 && j < nCols)) throw malformed('a gene index out of range in X');
  }
}

function columnInfo(s: Store, p: string, name: string, n: number, limits: Limits): ColumnInfo | null {
  const node = s.nodes.get(p);
  if (!node || node.kind === 'refused') return null;
  const e = enc(node);
  if (node.kind === 'array') {
    if (node.shape.length !== 1 || node.shape[0] !== n) return null;
    if (node.dtype === 'string') return { name, kind: 'string' };
    if (node.dtype === 'bool') return { name, kind: 'category', categories: 2 };
    return { name, kind: 'number' };
  }
  if (e === 'categorical') {
    const codes = arrayAt(s, `${p}/codes`);
    const cats = arrayAt(s, `${p}/categories`);
    if (!codes || !cats || codes.shape.length !== 1 || codes.shape[0] !== n || codes.dtype === 'string' || codes.dtype === 'float32' || codes.dtype === 'float64') return null;
    if (cats.shape.length !== 1 || cats.shape[0] > limits.maxCategories) return null;
    return { name, kind: 'category', categories: cats.shape[0] };
  }
  const vals = arrayAt(s, `${p}/values`);
  const mask = s.nodes.get(`${p}/mask`);
  if (!vals || vals.shape.length !== 1 || vals.shape[0] !== n || (mask && mask.kind !== 'array')) return null;
  if (e === 'nullable-integer' && vals.dtype !== 'string' && vals.dtype !== 'bool') return { name, kind: 'number' };
  if (e === 'nullable-boolean' && vals.dtype === 'bool') return { name, kind: 'category', categories: 2 };
  if (e === 'nullable-string-array' && vals.dtype === 'string') return { name, kind: 'string' };
  return null;
}

function toF32(v: Values, mask: Uint8Array | null): Float32Array {
  const out = new Float32Array(v.length);
  const src = v as Float64Array;
  for (let i = 0; i < out.length; i++) out[i] = mask && mask[i] ? NaN : src[i];
  return out;
}

function boolColumn(v: Uint8Array, mask: Uint8Array | null): Column {
  const codes = new Int32Array(v.length);
  for (let i = 0; i < v.length; i++) codes[i] = mask && mask[i] ? -1 : v[i] ? 1 : 0;
  return { kind: 'category', codes, categories: ['False', 'True'] };
}

/** Strings as categories, sorted (as pandas sorts a categorical's categories); over maxCategories distinct: refused. */
function categoriesOf(v: string[], mask: Uint8Array | null, limits: Limits): Column {
  const seen = new Map<string, number>();
  for (let i = 0; i < v.length; i++) {
    if (mask && mask[i]) continue;
    if (!seen.has(v[i])) {
      seen.set(v[i], 0);
      if (seen.size > limits.maxCategories) throw refused('categories', `more than ${limits.maxCategories} distinct values`);
    }
  }
  const categories = [...seen.keys()].sort();
  categories.forEach((c, k) => seen.set(c, k));
  const codes = new Int32Array(v.length);
  for (let i = 0; i < v.length; i++) codes[i] = mask && mask[i] ? -1 : seen.get(v[i])!;
  return { kind: 'category', codes, categories };
}
