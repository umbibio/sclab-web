// The reference library and gene sets in the app (rules: src/lib/references.ts; docs/contracts/genomes.md, "Reference
// library"), over sclab 0.5.0.dev96 through the backend:
// - references are the genome registry's `references` section (genomeStore: this browser, and the server with a
//   kernel); sclab's load() checks them (genomes.check / genomes.load); assign_summary splits the open dataset's genes
//   over a reference's components (genomes.summary; by the components' gene tables read here, else their ID patterns); gtf_gene_ids reads an extra's GTF (genomes.gene_ids). The app-side
//   references of earlier versions (localStorage `sclab.references.v1`) move into the registry once.
// - gene sets are sclab.gene_sets' JSON, kept by the app: custom sets in localStorage `sclab.references.v1`, GO
//   collections (MBs) in IndexedDB `sclab-gene-sets`; validate checks each before it is stored, parse_gene_list and
//   match check a typed list, read_obo + read_gaf + go_collections import a GAF (gene_sets.*).
//
// A gene table read for the gene set checks (each row's ID and name) comes from Files (files.read). Reading an annotation
// (the assistant's GFF or GTF file, URL) goes the Make gene table way: files.add, gene_table.scan / make, the table to
// Files.
import type { CallOptions } from '../backend/backend';
import { libRef } from '../files';
import type { GenomesFileWire } from '../backend/protocol';
import { forSclab, genomeById, merge, referenceErrors, referenceForSclab, type GenomesDoc, type Registry } from '../genomes';
import {
  applyLibraryImport,
  checkGenes,
  componentView,
  emptyLibrary,
  geneIndexOf,
  geneTableWire,
  isCollection,
  isRule,
  migrateRegistry,
  newRefId,
  readLibrary,
  readReference,
  REF_TEXT as T,
  type ExtraFile,
  type GeneCheck,
  type GeneIndex,
  type GeneSet,
  type GeneSetCollection,
  type GeneSetItem,
  type LibraryDoc,
  type LibraryImport,
  type Reference,
  type SummaryRow,
  type TableInfo,
} from '../references';
import { dataset } from './dataset.svelte';
import { files } from './files.svelte';
import { defaultTableName } from './geneTable.svelte';
import { genomeStore } from './genomes.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';

const KEY = 'sclab.references.v1';
const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];

function readStored(): LibraryDoc | null {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return v ? readLibrary(JSON.parse(v)) : null;
  } catch {
    return null;
  }
}

const sameRef = (a: Reference, b: Reference) => JSON.stringify(referenceForSclab(a)) === JSON.stringify(referenceForSclab(b));

/** References to add to the registry, once: the registry's user entries as references (a first visit), and the app-side
 *  references of earlier versions; one the registry already has (same id, same content) is skipped, one whose id it has
 *  with other content gets a new id, so nothing is lost. */
export function toMove(stored: LibraryDoc | null, user: GenomesDoc, reg: Registry): Reference[] {
  const have = user.references ?? [];
  const taken = new Set([...have.map((r) => r.id), ...Object.keys(user.deleted ?? {})]);
  const out: Reference[] = [];
  const old = stored?.moved ? [] : (stored?.references ?? []);
  const fromRegistry = stored?.migrated ? [] : migrateRegistry(user, reg, [...taken, ...old.map((r) => r.id)]);
  for (const r of [...old, ...fromRegistry]) {
    const same = have.find((x) => x.id === r.id);
    if (same && sameRef(same, r)) continue;
    if (taken.has(r.id) || out.some((x) => x.id === r.id)) {
      const id = newRefId('reference', r.name, [...taken, ...out.map((x) => x.id)]);
      out.push({ ...structuredClone(r), id });
    } else out.push(structuredClone(r));
    taken.add(out.at(-1)!.id);
  }
  return out;
}

// ---------------------------------------------------------------- GO collections (IndexedDB; this page's memory without it)

const IDB = 'sclab-gene-sets';
const STORE = 'collections';
let dbp: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  dbp ??= new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const r = indexedDB.open(IDB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbp;
}

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const rq = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(rq ? rq.result : null);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// ---------------------------------------------------------------- the store

/** An open dataset's assign_summary of a reference: its rows, the dataset's name ('' none); null while asked. */
export interface RefSummary {
  dataset: string;
  rows: SummaryRow[] | null;
  error: string;
}

class LibraryStore {
  doc = $state.raw<LibraryDoc>(emptyLibrary());
  /** the GO collections (IndexedDB) */
  collections = $state.raw<GeneSetCollection[]>([]);
  /** gene tables read for the checks, by Files path (null: not a library file) */
  indexes = $state.raw<Record<string, GeneIndex | null>>({});
  /** why a gene table couldn't be read, by Files path (read again on the next check) */
  indexErrors = $state.raw<Record<string, string>>({});
  private loading = new Map<string, Promise<GeneIndex | null>>();
  private summaries = $state.raw<Record<string, RefSummary>>({});
  private asked = new Set<string>();

  constructor() {
    this.reload();
  }

  private write(doc: LibraryDoc): string {
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(doc));
    } catch (e) {
      if (globalThis.localStorage) return firstLine(e);
    }
    this.doc = doc;
    return '';
  }

  // ------------------------------------------------------------ references (the registry's)

  get refs(): Reference[] {
    return genomeStore.user.references ?? [];
  }

  get(id: string): Reference | null {
    return this.refs.find((r) => r.id === id) ?? null;
  }

  /** A reference's problems as sclab's load() sees them, the user's other entries kept (genomes.check; without Python
   *  the JS mirror): [] fine. */
  async check(r: Reference): Promise<string[]> {
    await genomeStore.detect();
    if (genomeStore.python) {
      try {
        const res = await runtime.backend.call('genomes.check', { doc: genomeStore.forBackend, section: 'references', entry: referenceForSclab(r) as unknown as Record<string, unknown> });
        return res.error ? [res.error] : [];
      } catch (e) {
        return [firstLine(e)];
      }
    }
    const reg = genomeStore.reg;
    return referenceErrors(r, new Map(reg.genomes.map((g) => [g.id, g])), new Map(reg.annotations.map((a) => [a.id, a]))).map((e) => e.message);
  }

  putRef(r: Reference) {
    return genomeStore.putRefs([r]);
  }

  /** A reference removed; gene sets of genomes no other reference has go with it. */
  removeRef(id: string) {
    const p = genomeStore.removeRef(id);
    const genomes = new Set(this.refs.flatMap((r) => r.components.map((c) => c.genome)));
    for (const s of this.sets) if (s.component && !genomes.has(s.component)) void this.removeSet(s.id);
    return p;
  }

  /** The open dataset's genes over the reference's components (sclab's assign_summary), asked once per dataset,
   *  reference and registry; null: no dataset open. The components' gene tables are read first and passed on
   *  (`gene_tables`): a component with one is matched by it (IDs and names), one without by its ID patterns. */
  summary(r: Reference): RefSummary | null {
    const s = dataset.summary;
    if (!s) return null;
    const doc = genomeStore.forBackend;
    const k = `${s.name}|${s.n_vars}|${s.live_id ?? ''}|${r.id}|${JSON.stringify(doc)}`;
    const got = this.summaries[k];
    if (got) return got;
    if (!this.asked.has(k)) {
      this.asked.add(k);
      void (async () => {
        let out: RefSummary = { dataset: s.name, rows: null, error: '' };
        try {
          const gene_tables = await this.geneTables(r);
          const res = await runtime.backend.call('genomes.summary', { doc, reference: r.id, ...(gene_tables ? { gene_tables } : {}) });
          if (!res.available) return;
          out = { dataset: s.name, rows: res.rows ?? null, error: res.error ?? '' };
        } catch (e) {
          out = { dataset: s.name, rows: null, error: firstLine(e) };
        }
        this.summaries = { ...this.summaries, [k]: out };
      })();
    }
    return { dataset: s.name, rows: null, error: '' };
  }

  /** The gene tables of a reference's components that have one, read (a table that can't be read is left out: that
   *  component goes by its ID patterns), as assign_summary's `gene_tables`; null: none. */
  private async geneTables(r: Reference): Promise<Record<string, Record<string, (string | null)[]>> | null> {
    const reg = genomeStore.reg;
    const got = await Promise.all(r.components.map(async (c) => [c.genome, await this.loadIndex(componentView(reg, c).table ?? '')] as const));
    const out = Object.fromEntries(got.filter(([, ix]) => !!ix).map(([g, ix]) => [g, geneTableWire(ix!)]));
    return Object.keys(out).length ? out : null;
  }

  /** The gene tables already read of a reference's components (no read started), as gene_set_scores' `gene_tables`;
   *  null: none read. */
  loadedTables(r: Reference): Record<string, Record<string, (string | null)[]>> | null {
    const reg = genomeStore.reg;
    const out: Record<string, Record<string, (string | null)[]>> = {};
    for (const c of r.components) {
      const t = componentView(reg, c).table;
      const ix = t ? this.indexes[t] : null;
      if (ix) out[c.genome] = geneTableWire(ix);
    }
    return Object.keys(out).length ? out : null;
  }

  /** Where a replay reads each read gene table again (gene_set_scores' `gene_table_sources`, sclab dev97: it records a
   *  table by reference, {source, n, sha}, and re-reads `source` with gtf_genes). The app's gene tables are TSV files
   *  gtf_genes doesn't read, so a table's source is the GFF / GTF it was made from (Make gene table, kept in Files: its
   *  path here), else its release's URL (an annotation read from a URL); none for a table that came from neither (an
   *  upload, a hosted table): recorded without a source. The backend keeps only those that read back to the same table
   *  (genomes.table_sources). null: none. */
  tableSources(r: Reference): Record<string, string> | null {
    const reg = genomeStore.reg;
    const bySha = files.bySha;
    const out: Record<string, string> = {};
    for (const c of r.components) {
      const t = componentView(reg, c).table;
      if (!t || !this.indexes[t]) continue;
      const made = bySha.get(libRef(t)?.sha256 ?? '')?.meta?.source?.sha256;
      const gff = made ? bySha.get(made) : undefined;
      const url = c.annotation ? reg.annotations.find((a) => a.id === c.annotation)?.url : null;
      if (gff) out[c.genome] = gff.path;
      else if (typeof url === 'string' && /^https?:\/\//.test(url)) out[c.genome] = url;
    }
    return Object.keys(out).length ? out : null;
  }

  /** A gene table's rows and an example ID (a component's genes without an open dataset). */
  setTable(path: string, info: TableInfo) {
    this.write({ ...this.doc, tables: { ...this.doc.tables, [path]: info } });
  }

  setExtraFile(id: string, f: ExtraFile) {
    this.write({ ...this.doc, extra_files: { ...this.doc.extra_files, [id]: f } });
  }

  /** An extra's GTF / GFF3 gene ids (sclab's gtf_gene_ids of the file's text). */
  async gtfGeneIds(text: string): Promise<string[]> {
    return (await runtime.backend.call('genomes.gene_ids', { text })).ids;
  }

  // ------------------------------------------------------------ gene sets (sclab.gene_sets' JSON)

  get sets(): GeneSetItem[] {
    const ids = new Set(this.collections.map((c) => c.id));
    return [...this.doc.gene_sets.filter((s) => !ids.has(s.id)), ...this.collections];
  }

  /** sclab's validate of each item: the first problem, '' fine. */
  async validate(items: GeneSetItem[]): Promise<string> {
    if (!items.length) return '';
    try {
      const r = await runtime.backend.call('gene_sets.validate', { items: items as unknown as Record<string, unknown>[] });
      return r.errors.find((e) => !!e) ?? '';
    } catch (e) {
      return firstLine(e);
    }
  }

  /** A set or collection stored in sclab's shape, checked by sclab's validate first; `rule`: a custom set's list as
   *  typed (the app's, kept apart). '' stored, else the problem (nothing stored). */
  async putSet(s: GeneSetItem, rule?: string[]): Promise<string> {
    const bad = await this.validate([s]);
    if (bad) return bad;
    if (isCollection(s)) {
      try {
        await idb('readwrite', (st) => st.put(structuredClone(s), s.id));
      } catch (e) {
        return firstLine(e);
      }
      this.collections = [...this.collections.filter((c) => c.id !== s.id), s];
      return '';
    }
    const i = this.doc.gene_sets.findIndex((x) => x.id === s.id);
    const gene_sets = [...this.doc.gene_sets];
    if (i >= 0) gene_sets[i] = s;
    else gene_sets.push(s);
    const set_rules = { ...this.doc.set_rules };
    if (rule) set_rules[s.id] = [...rule];
    else delete set_rules[s.id];
    return this.write({ ...this.doc, gene_sets, set_rules });
  }

  /** A set's list as typed (prefix rules kept), else its genes. */
  rule(id: string): string[] {
    return this.doc.set_rules[id] ?? (this.doc.gene_sets.find((s) => s.id === id) as GeneSet | undefined)?.genes ?? [];
  }

  async removeSet(id: string) {
    if (this.collections.some((c) => c.id === id)) {
      this.collections = this.collections.filter((c) => c.id !== id);
      await idb('readwrite', (st) => st.delete(id)).catch(() => null);
    }
    const { [id]: _drop, ...set_rules } = this.doc.set_rules;
    void _drop;
    this.write({ ...this.doc, gene_sets: this.doc.gene_sets.filter((s) => s.id !== id), set_rules });
  }

  /** A pasted list's genes (sclab's parse_gene_list). */
  async parse(text: string): Promise<string[]> {
    return (await runtime.backend.call('gene_sets.parse', { text })).genes;
  }

  /** A typed list checked against a gene table: sclab's parse_gene_list, then match of the plain entries against the
   *  table's IDs and names; "X*" prefix rules expanded by the app. */
  async checkList(text: string, index: GeneIndex | null): Promise<GeneCheck> {
    const entries = await this.parse(text);
    const plain = entries.filter((t) => !isRule(t));
    const unmatched = index && plain.length ? (await runtime.backend.call('gene_sets.match', { genes: plain, var_names: [...index.ids, ...index.names.filter(Boolean)] })).unmatched : [];
    return checkGenes(entries, index, unmatched);
  }

  /** GAF file…: a GAF and go.obo of this computer into Files, then sclab's read_obo + read_gaf + go_collections for
   *  `component`; the collections BP, MF, CC stored (named as the board's rows). Returns the term count. */
  async importGo(gaf: Blob & { name: string }, obo: Blob & { name: string }, component: string, opts?: CallOptions): Promise<number> {
    const g = (await files.call('files.add', { file: gaf, name: gaf.name, kind: 'other' })).file;
    const o = (await files.call('files.add', { file: obo, name: obo.name, kind: 'other' })).file;
    void files.load();
    const r = await runtime.backend.call('gene_sets.go', { gaf: g.path, obo: o.path, component, gaf_name: gaf.name, obo_name: obo.name }, opts);
    const terms = Object.values(r.terms).reduce((a, n) => a + n, 0);
    if (!terms) throw new Error(T.noGoTerms);
    const cols = (r.collections as unknown as GeneSetCollection[]).filter((c) => c.sets.length).map((c) => ({ ...c, name: T.goNames[c.source.kind === 'gaf' ? c.source.namespace : ''] ?? c.name }));
    const bad = await this.validate(cols);
    if (bad) throw new Error(bad);
    for (const c of cols) {
      const e = await this.putSet(c);
      if (e) throw new Error(e);
    }
    return terms;
  }

  /** Import's checks by sclab: the file's gene sets (validate) and references (load() of the user's entries with the
   *  file's registry entries and the reference, as written: genomes.check; without Python the JS mirror). The first
   *  problem, '' fine. */
  async importError(plan: LibraryImport): Promise<string> {
    const bad = await this.validate(plan.raw.gene_sets as GeneSetItem[]);
    if (bad) return bad;
    const combined = applyLibraryImport(plan, this.doc, genomeStore.user, 'replace', 0).user;
    await genomeStore.detect();
    for (const raw of plan.raw.references) {
      const r = readReference(raw);
      if (!r) return T.notLibrary;
      if (genomeStore.python) {
        const others = { ...combined, references: (combined.references ?? []).filter((x) => x.id !== r.id) };
        try {
          const res = await runtime.backend.call('genomes.check', { doc: forSclab(others) as unknown as GenomesFileWire, section: 'references', entry: raw as Record<string, unknown> });
          if (res.error) return res.error;
        } catch (e) {
          return firstLine(e);
        }
      } else {
        const reg = merge(combined, genomeStore.presets);
        const errs = referenceErrors(r, new Map(reg.genomes.map((g) => [g.id, g])), new Map(reg.annotations.map((a) => [a.id, a])));
        if (errs.length) return errs[0].message;
      }
    }
    return '';
  }

  /** Replace the gene sets and the app's tables (Import): GO collections to IndexedDB. */
  async replaceAll(doc: LibraryDoc) {
    const cols = doc.gene_sets.filter(isCollection);
    for (const c of cols) {
      await idb('readwrite', (st) => st.put(structuredClone(c), c.id)).catch(() => null);
    }
    if (cols.length) this.collections = [...this.collections.filter((c) => !cols.some((x) => x.id === c.id)), ...cols];
    return this.write({ ...doc, gene_sets: doc.gene_sets.filter((s) => !isCollection(s)) });
  }

  // ------------------------------------------------------------ gene tables

  /** A component's gene table read (ids and names), once; its row count kept as the component's gene count. A read
   *  that fails is not kept: its reason in indexErrors, and the next call reads again. */
  loadIndex(path: string): Promise<GeneIndex | null> {
    if (!path) return Promise.resolve(null);
    if (path in this.indexes) return Promise.resolve(this.indexes[path]);
    let p = this.loading.get(path);
    if (!p) {
      p = (async () => {
        const ref = libRef(path);
        let ix: GeneIndex | null = null;
        const { [path]: _was, ...errs } = this.indexErrors;
        void _was;
        try {
          if (ref) ix = geneIndexOf(new TextDecoder().decode((await files.call('files.read', { sha256: ref.sha256 })).bytes));
          this.indexes = { ...this.indexes, [path]: ix };
          this.indexErrors = errs;
        } catch (e) {
          ix = null;
          this.indexErrors = { ...errs, [path]: firstLine(e) };
        }
        this.loading.delete(path);
        if (ix && !this.doc.tables[path]) this.setTable(path, { genes: ix.ids.length, example: ix.ids[0] ?? '' });
        return ix;
      })();
      this.loading.set(path, p);
    }
    return p;
  }

  /** The gene tables of a reference's components, read. */
  loadRef(reg: Registry, r: Reference) {
    for (const c of r.components) {
      if (!genomeById(reg, c.genome)) continue;
      const t = c.annotation ? reg.annotations.find((a) => a.id === c.annotation)?.table : null;
      if (t) void this.loadIndex(t);
    }
  }

  private async loadCollections() {
    try {
      const all = await idb('readonly', (st) => st.getAll() as IDBRequest<GeneSetCollection[]>);
      if (all) this.collections = all;
    } catch {
      /* no IndexedDB: this page only */
    }
  }

  /** tests: read this browser's copy again. The registry's user entries (a first visit) and the references of earlier
   *  versions move into the registry's references once. */
  reload() {
    this.indexes = {};
    this.indexErrors = {};
    this.loading.clear();
    this.summaries = {};
    this.asked.clear();
    const stored = readStored();
    const doc = stored ?? emptyLibrary();
    if (!stored?.migrated || !stored.moved) {
      const refs = toMove(stored, genomeStore.user, genomeStore.reg);
      if (refs.length) void genomeStore.putRefs(refs);
      this.write({ ...doc, migrated: true, moved: true });
    } else this.doc = doc;
    void this.loadCollections();
  }

  /** tests: forget the GO collections (this page and IndexedDB) */
  async clearCollections() {
    this.collections = [];
    await idb('readwrite', (st) => st.clear()).catch(() => null);
  }
}

export const library = new LibraryStore();

// ---------------------------------------------------------------- reading an annotation

export interface ReadAnnotation {
  /** the gene table's Files path */
  path: string;
  genes: number;
  example: string;
  /** the GFF / GTF's name */
  source: string;
}

/** A GFF / GTF (this computer's file, or a URL: downloaded by the backend on Read) made into a gene table, as Make gene
 *  table does with its defaults (the default feature type, its default ID, the columns filled in over half the rows);
 *  both kept in Files. */
export async function readAnnotation(src: { file: Blob & { name: string } } | { url: string }): Promise<ReadAnnotation> {
  const added = 'file' in src ? await files.call('files.add', { file: src.file, name: src.file.name, kind: 'gene_table' }) : await files.call('files.add', { url: src.url, kind: 'gene_table' });
  const gff = added.file;
  let scan = await runtime.backend.call('gene_table.scan', { path: gff.path });
  const feature = scan.default_feature;
  if (!scan.attributes[feature]) scan = await runtime.backend.call('gene_table.scan', { path: gff.path, feature });
  const attrs = scan.attributes[feature] ?? [];
  const id_from = scan.id_default[feature] ?? attrs[0]?.key ?? '';
  const columns = attrs.filter((a) => a.key !== id_from && a.filled > 0.5).map((a) => a.key);
  const made = await runtime.backend.call('gene_table.make', { path: gff.path, feature, id_from, columns, location: false });
  const name = made.name || defaultTableName(gff.name);
  let table = (await files.call('files.add', { file: new File([made.text], name, { type: 'text/tab-separated-values' }), name, kind: 'gene_table' })).file;
  table = (await files.call('files.set_meta', { sha256: table.sha256, meta: { ...(table.meta ?? {}), source: { name: gff.name, sha256: gff.sha256, feature, id_from, columns, location: false } } })).file;
  await files.load();
  const first = made.text.split(/\r?\n/)[1] ?? '';
  const info = { genes: made.n_rows, example: first.split('\t')[0] ?? '' };
  library.setTable(table.path, info);
  return { path: table.path, ...info, source: gff.name };
}
