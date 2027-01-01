// The viewer tier's first paint without Python (sclab-web-mockups/embed-viewer/SPEC.md §3.10): the backend calls the
// app makes to show a Zarr store (its summary, plots, colors, columns, gene search and labels, the Genes tab), answered
// in JavaScript from the embed's reader (packages/anndata-zarr) and its gene statistics (src/embed/genes.ts, sclab
// parity), in the shapes Python gives them (src/py/sclab_web/rpc.py), so the app's own components draw them unchanged.
// What it can't answer (a call it doesn't know, a layer without a gene-major copy, a Genes tab of the selection, a
// sample of strips, a spline) is `PASS`: the caller asks Python instead. The reader's caps hold per call: each call is
// a view of its own (64 MB downloaded, 256 MB decoded); the reads are kept for the page's life within 256 MB.
import { ByteLru, ZarrError, type Column, type Dataset, type Summary } from '../../../packages/anndata-zarr/src/index';
import { byGroup, trend, type Cats } from '../../embed/genes';
import { bytesOf, READ_CACHE_BYTES } from '../../embed/session';
import { TooMany } from '../../embed/bounds';
import { numberColor, toPlotColor } from '../../embed/color';
import type {
  ColumnInfo,
  DatasetInfo,
  DatasetSummary,
  EnvInfo,
  FrameTable,
  GenesMiss,
  Method,
  ObsColumn,
  ObsDescribed,
  ParamsOf,
  PlotColor,
  ResultOf,
  StagedFile,
  VarLabelInfo,
  VarLabels,
} from '../backend/protocol';

/** Not answered here: ask Python. */
export const PASS = Symbol('pass');
export type Answer<M extends Method> = ResultOf<M> | typeof PASS;

/** The calls answered here (some only in part: see PASS). */
export const JS_METHODS: ReadonlySet<string> = new Set([
  'dataset.stage',
  'dataset.inspect',
  'dataset.view',
  'dataset.summary',
  'dataset.bytes',
  'plot.coords',
  'plot.color',
  'columns.list',
  'columns.categories',
  'obs.value_counts',
  'obs.describe',
  'var.table',
  'var.label_info',
  'var.labels',
  'genes.by_group',
  'genes.trend',
]);

/** Answered here until Python is ready, then by Python (its fuller answer fills in: gene labels from all var columns
 *  and the saved choice). */
export const UNTIL_PYTHON: ReadonlySet<string> = new Set(['var.label_info', 'var.labels']);

/** The environment the app sees before Python (no versions yet; the Genes tab's Split by works in JavaScript). */
export const JS_ENV: EnvInfo = { sclab: '', python: '', pyodide: null, genes_split: true };

/** A temporary column (a gene list score, SPEC §3.3): numbers kept in this page only. */
export interface TempColumn {
  name: string;
  values: Float32Array;
}

export class JsReader {
  readonly s: Summary;
  private kept: ByteLru<string, unknown>;
  private pending = new Map<string, Promise<unknown>>();
  private names: Map<string, number> | null = null;
  /** temporary columns, by name (never written anywhere) */
  readonly temp = new Map<string, TempColumn>();
  private readonly summary: DatasetSummary;

  constructor(
    readonly ds: Dataset,
    readonly url: string,
    readonly name: string,
  ) {
    this.s = ds.summary;
    this.kept = new ByteLru(READ_CACHE_BYTES, bytesOf);
    this.summary = this.makeSummary();
  }

  /** A read kept for the page's life (within the cache's bytes); a failed one is forgotten. Each new read starts a view
   *  of its own: the reader's per-plot budget. */
  private once<T>(key: string, f: () => Promise<T>): Promise<T> {
    if (this.kept.has(key)) return Promise.resolve(this.kept.get(key) as T);
    const p0 = this.pending.get(key);
    if (p0) return p0 as Promise<T>;
    this.ds.newView();
    const p = f();
    this.pending.set(key, p);
    p.then(
      (v) => {
        this.pending.delete(key);
        this.kept.set(key, v);
      },
      () => this.pending.delete(key),
    );
    return p;
  }

  column(name: string): Promise<Column> {
    const t = this.temp.get(name);
    if (t) return Promise.resolve({ kind: 'number', values: t.values });
    return this.once(`c|${name}`, () => this.ds.column(name));
  }
  private async cats(name: string): Promise<Cats | null> {
    const c = await this.column(name);
    return c.kind === 'category' ? { codes: c.codes, categories: c.categories } : null;
  }
  embedding(key: string, a: number, b: number) {
    return this.once(`e|${key}|${a}|${b}`, () => this.ds.embedding(key, [a, b]));
  }
  varNames(): Promise<string[]> {
    return this.once('var', () => this.ds.varNames());
  }
  symbols(col: string) {
    return this.once(`s|${col}`, () => this.ds.symbols(col));
  }
  /** a gene's index by its var name (the first of a duplicated one); null when not there */
  async geneIndex(gene: string): Promise<number | null> {
    if (!this.names) {
      const ids = await this.varNames();
      const m = new Map<string, number>();
      ids.forEach((g, j) => m.has(g) || m.set(g, j));
      this.names = m;
    }
    return this.names.get(gene) ?? null;
  }
  /** The layer a gene is read from here, each by its own layout: 'X' (also the default) when X is read by gene, a
   *  layer with a gene-major copy whatever X is (dense, too large, absent); null: Python's. */
  readLayer(layer: string | null | undefined): string | null {
    if (!layer || layer === 'X') return this.s.genes === 'gene-major' || this.s.genes === 'cell-ordered' ? 'X' : null;
    return this.s.layers.includes(layer) ? layer : null;
  }
  gene(j: number, layer: string): Promise<Float32Array> {
    return this.once(`g|${j}|${layer}`, () => this.ds.gene(j, layer === 'X' ? null : layer));
  }

  // ---------------------------------------------------------------- the summary

  private obsColumns(): ObsColumn[] {
    const out: ObsColumn[] = this.s.obs.map((c) =>
      c.kind === 'number'
        ? { name: c.name, kind: 'numeric', dtype: 'float32' }
        : c.kind === 'category'
          ? { name: c.name, kind: 'categorical', dtype: 'category', n_categories: c.categories ?? 0 }
          : { name: c.name, kind: 'text', dtype: 'object' },
    );
    for (const t of this.temp.values()) out.push({ name: t.name, kind: 'numeric', dtype: 'float32' });
    return out;
  }

  private makeSummary(): DatasetSummary {
    const s = this.s;
    return {
      name: this.name,
      n_obs: s.nObs,
      n_vars: s.nVars,
      x_dtype: s.x.kind === 'none' ? 'none' : 'float32',
      x_sparse: s.x.kind === 'csr' || s.x.kind === 'csc',
      x_name: null,
      obs: this.obsColumns(),
      var_columns: [...s.symbolColumns],
      layers: [...s.layerNames],
      obsm: s.embeddings.map((e) => ({ key: e.key, width: e.dims })),
      obsp: [],
      uns_keys: [],
      history: [],
      lazy: true,
      load_bytes: 0,
    };
  }

  /** The summary the app shows (a new object after a temporary column came or went). */
  get datasetSummary(): DatasetSummary {
    return this.summary;
  }

  info(): DatasetInfo {
    const s = this.s;
    return {
      format: 'zarr',
      format_label: `AnnData Zarr v${s.format}`,
      bytes: 0,
      n_obs: s.nObs,
      n_vars: s.nVars,
      matrices: [],
      obsm: s.embeddings.map((e) => e.key),
      can_cap_barcodes: false,
      load_bytes: 0,
      gene_columns: s.genes === 'gene-major',
    };
  }

  // ---------------------------------------------------------------- the calls

  /** The answer to `method`, or PASS (ask Python). Errors are the reader's (a network failure, a refusal). */
  async call<M extends Method>(method: M, params: ParamsOf<M>): Promise<Answer<M>> {
    const p = (params ?? {}) as Record<string, unknown>;
    try {
      return (await this.answer(method, p)) as Answer<M>;
    } catch (e) {
      // over the reader's limits (bytes, chunks, a codec it doesn't have, the gene cap): Python reads it instead
      if (e instanceof ZarrError && e.code === 'refused' && e.reason !== 'address' && e.reason !== 'redirect') return PASS;
      throw e;
    }
  }

  private async answer(method: string, p: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case 'dataset.stage':
        return { path: this.url, name: this.name, bytes: 0, format: 'zarr' } satisfies StagedFile;
      case 'dataset.inspect':
        return this.info();
      case 'dataset.view':
      case 'dataset.summary':
        return this.summary;
      case 'dataset.bytes':
        return { bytes: 0 };
      case 'plot.coords':
        return this.coords(p);
      case 'plot.color':
        return this.color(p);
      case 'columns.list':
        return this.columnsList(p.axis as 'obs' | 'var');
      case 'columns.categories':
        return this.categories(p.axis as string, p.column as string);
      case 'obs.value_counts':
        return this.valueCounts(p.column as string);
      case 'obs.describe':
        return this.describe();
      case 'var.table':
        return this.varTable(p);
      case 'var.label_info':
        return this.labelInfo();
      case 'var.labels':
        return this.labels(p);
      case 'genes.by_group':
        return this.byGroup(p);
      case 'genes.trend':
        return this.trend(p);
    }
    return PASS;
  }

  private range(v: Float32Array): [number, number] | null {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < v.length; i++) {
      const x = v[i];
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
    return lo <= hi && Number.isFinite(lo) && Number.isFinite(hi) ? [lo, hi] : null;
  }

  private async numbers(column: string): Promise<Float32Array> {
    const c = await this.column(column);
    if (c.kind !== 'number') throw new Error(`column '${column}' is not numeric`);
    return c.values;
  }

  private async coords(p: Record<string, unknown>): Promise<unknown> {
    const key = String(p.data_key);
    let x: Float32Array;
    let y: Float32Array;
    let z: Float32Array | undefined;
    if (key === 'metadata') {
      if (!this.s.obs.some((c) => c.name === p.x) && !this.temp.has(String(p.x))) return PASS;
      x = await this.numbers(String(p.x));
      if (p.gene_y) {
        const lay = this.readLayer(p.layer as string | null);
        const j = await this.geneIndex(String(p.y));
        if (lay === null || j === null) return PASS;
        y = await this.gene(j, lay);
      } else {
        if (!this.s.obs.some((c) => c.name === p.y) && !this.temp.has(String(p.y))) return PASS;
        y = await this.numbers(String(p.y));
      }
    } else {
      const e = this.s.embeddings.find((m) => m.key === key);
      if (!e) return PASS;
      const a = Number(p.x);
      const b = Number(p.y);
      const xy = await this.embedding(key, a, b);
      x = xy.x;
      y = xy.y;
      if (p.z !== undefined && p.z !== null) z = (await this.embedding(key, a, Number(p.z))).y;
    }
    return { n: this.s.nObs, x, y, x_range: this.range(x), y_range: this.range(y), ...(z ? { z, z_range: this.range(z) } : {}) };
  }

  private async color(p: Record<string, unknown>): Promise<unknown> {
    if (p.gene) {
      const lay = this.readLayer(p.layer as string | null);
      const gene = String(p.gene);
      const j = await this.geneIndex(gene);
      if (lay === null || j === null) return PASS;
      const c = numberColor(await this.gene(j, lay), gene, true) as Extract<PlotColor, { kind: 'numeric' }>;
      return { ...c, layer: lay, layer_label: lay };
    }
    const column = String(p.column ?? '');
    if (!column) throw new Error('Nothing to color by');
    if (!this.s.obs.some((c) => c.name === column) && !this.temp.has(column)) return PASS;
    return toPlotColor(await this.column(column), column);
  }

  private columnsList(axis: 'obs' | 'var'): unknown {
    const cols: ColumnInfo[] =
      axis === 'var'
        ? this.s.symbolColumns.map((name) => ({ name, dtype: 'string', ordered: false }))
        : this.obsColumns().map((c) =>
            c.kind === 'categorical'
              ? { name: c.name, dtype: 'category', ordered: false, n_categories: c.n_categories }
              : { name: c.name, dtype: c.kind === 'numeric' ? 'float' : 'string', ordered: false },
          );
    return {
      axis,
      columns: cols,
      total: axis === 'var' ? this.s.nVars : this.s.nObs,
      batch_key: null,
      support: { drop_columns: false, add_column: false, set_categories: false, to_categorical: false, drop_embeddings: false },
    };
  }

  private async categories(axis: string, column: string): Promise<unknown> {
    if (axis !== 'obs') return PASS;
    const c = await this.column(column);
    if (c.kind !== 'category') throw new Error(`column '${column}' is not categorical`);
    const counts = new Array<number>(c.categories.length).fill(0);
    let nMissing = 0;
    for (const k of c.codes) k >= 0 ? counts[k]++ : nMissing++;
    return { categories: c.categories.map((name, i) => ({ name, n: counts[i] })), ordered: false, n_missing: nMissing };
  }

  private async valueCounts(column: string): Promise<unknown> {
    const c = await this.column(column);
    const m = new Map<string, number>();
    if (c.kind === 'category') {
      const counts = new Array<number>(c.categories.length).fill(0);
      for (const k of c.codes) if (k >= 0) counts[k]++;
      c.categories.forEach((v, i) => counts[i] > 0 && m.set(v, counts[i]));
    } else for (const v of c.values) if (!Number.isNaN(v)) m.set(String(v), (m.get(String(v)) ?? 0) + 1);
    return { values: [...m.keys()], counts: [...m.values()] };
  }

  private async describe(): Promise<unknown> {
    const out: ObsDescribed[] = [];
    for (const c of this.obsColumns()) {
      if (c.kind === 'numeric') out.push({ name: c.name, kind: 'numeric', range: this.range(await this.numbers(c.name)) });
      else if (c.kind === 'categorical' && c.n_categories) out.push({ name: c.name, kind: 'categorical', n_values: c.n_categories });
      else {
        const col = await this.column(c.name);
        out.push({ name: c.name, kind: c.kind, n_values: col.kind === 'category' ? col.categories.length : 0 });
      }
    }
    return { columns: out };
  }

  private async varTable(p: Record<string, unknown>): Promise<unknown> {
    const ids = await this.varNames();
    const asked = p.columns === null || p.columns === undefined ? this.s.symbolColumns : (p.columns as string[]).filter((c) => this.s.symbolColumns.includes(c));
    const cols = await Promise.all(asked.map((c) => this.symbols(c)));
    const q = typeof p.query === 'string' ? p.query.trim().toLowerCase() : '';
    let rows: number[] = [];
    if (q) {
      for (let j = 0; j < ids.length; j++) if (ids[j].toLowerCase().includes(q) || cols.some((c) => (c[j] ?? '').toLowerCase().includes(q))) rows.push(j);
    } else rows = Array.from({ length: ids.length }, (_, j) => j);
    const limit = Math.max(0, Number(p.limit ?? 250));
    let offset = Math.max(0, Number(p.offset ?? 0));
    if (limit && offset >= rows.length) offset = Math.max(0, Math.floor((rows.length - 1) / limit) * limit);
    const page = rows.slice(offset, offset + limit);
    const t: FrameTable = {
      columns: [{ name: 'gene', kind: 'gene', dtype: 'index' }, ...asked.map((name) => ({ name, kind: 'text' as const, dtype: 'object' }))],
      rows: page.map((j) => [ids[j], ...cols.map((c) => c[j] ?? null)]),
      total: rows.length,
      offset,
    };
    return t;
  }

  private async labelInfo(): Promise<VarLabelInfo> {
    const ids = await this.varNames();
    const n = ids.length;
    const k = Math.min(n, 500);
    const at = new Set<number>();
    for (let i = 0; i < k; i++) at.add(k === 1 ? 0 : Math.floor((i * (n - 1)) / (k - 1)));
    const columns = [];
    for (const name of this.s.symbolColumns) {
      const v = await this.symbols(name);
      let filled = 0;
      let differs = 0;
      for (let j = 0; j < n; j++) {
        if (v[j]) {
          filled++;
          if (v[j] !== ids[j]) differs++;
        }
      }
      columns.push({ name, filled: n ? filled / n : 0, differs: n ? differs / n : 0 });
    }
    return { n, sample: [...at].map((j) => ids[j]), columns, saved: null };
  }

  private async labels(p: Record<string, unknown>): Promise<VarLabels> {
    const ids = await this.varNames();
    const col = async (c: unknown) => (typeof c === 'string' && this.s.symbolColumns.includes(c) ? (await this.symbols(c)).map((x) => x || null) : null);
    const [names, alt, descs] = await Promise.all([col(p.names), col(p.alt), col(p.descs)]);
    let descriptions: VarLabels['descriptions'] = null;
    if (descs) {
      const values: string[] = [];
      const at = new Map<string, number>();
      const codes = descs.map((d) => {
        if (!d) return -1;
        let i = at.get(d);
        if (i === undefined) at.set(d, (i = values.push(d) - 1));
        return i;
      });
      descriptions = { codes, values };
    }
    return { ids, names, alt, descriptions };
  }

  private miss(reason: GenesMiss['reason'], message: string, extra: Partial<GenesMiss> = {}): GenesMiss {
    return { state: 'miss', reason, message, why: null, ...extra };
  }

  /** A gene's values for the Genes tab, or why not (a miss), or PASS. */
  private async geneFor(p: Record<string, unknown>): Promise<{ values: Float32Array; layer: string } | GenesMiss | typeof PASS> {
    if (p.cells === 'selection') return PASS;
    const lay = this.readLayer(p.layer as string | null);
    if (lay === null) return PASS;
    const gene = String(p.gene);
    const j = await this.geneIndex(gene);
    if (j === null) return this.miss('gene', `${gene} not in the data`, { gene });
    return { values: await this.gene(j, lay), layer: lay };
  }

  private async byGroup(p: Record<string, unknown>): Promise<unknown> {
    if (Number(p.n_points ?? 0) > 0) return PASS; // a sample of strips: Python's
    const groupby = String(p.groupby);
    if (!this.s.obs.some((c) => c.name === groupby)) return this.miss('column', `column '${groupby}' missing`, { groupby });
    const split = p.split_by ? String(p.split_by) : null;
    const [group, sp] = await Promise.all([this.cats(groupby), split ? this.cats(split) : Promise.resolve(null)]);
    if (!group || (split && !sp)) return this.miss('not_categorical', `${!group ? groupby : split} is not categorical`, { groupby });
    const g = await this.geneFor(p);
    if (g === PASS || 'state' in g) return g;
    try {
      const r = byGroup(g.values, group, sp, { gene: String(p.gene), groupby, split_by: split, layer: g.layer, ...(p.n_grid ? { nGrid: Number(p.n_grid) } : {}), ...(p.expr_threshold !== undefined ? { exprThreshold: Number(p.expr_threshold) } : {}) });
      return r.groups.length ? r : this.miss('no_cells', 'No cells');
    } catch (e) {
      if (e instanceof TooMany) return PASS; // over the embed's bounds: Python's own limits decide
      throw e;
    }
  }

  private async trend(p: Record<string, unknown>): Promise<unknown> {
    if (p.fit === 'spline' || (p.period !== undefined && p.period !== null) || (p.hist !== undefined && p.hist !== null)) return PASS;
    const xKey = String(p.x_key);
    if (!this.s.obs.some((c) => c.name === xKey) && !this.temp.has(xKey)) return this.miss('column', `column '${xKey}' missing`, { x_key: xKey });
    const xc = await this.column(xKey);
    if (xc.kind !== 'number') return this.miss('not_numeric', `${xKey} is not numeric`, { x_key: xKey });
    const g = await this.geneFor(p);
    if (g === PASS || 'state' in g) return g;
    const r = trend(g.values, xc.values, {
      gene: String(p.gene),
      xKey,
      layer: g.layer,
      fit: p.fit === null ? null : 'loess',
      ...(p.bins ? { bins: Number(p.bins) } : {}),
      ...(p.binning ? { binning: p.binning as 'quantile' | 'width' } : {}),
      ...(p.frac ? { frac: Number(p.frac) } : {}),
      ...(p.n_points !== undefined ? { nPoints: Number(p.n_points) } : {}),
      ...(p.seed !== undefined ? { seed: Number(p.seed) } : {}),
    });
    return r.n ? r : this.miss('no_cells', 'No cells');
  }
}
