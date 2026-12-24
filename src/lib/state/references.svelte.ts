// The reference library and gene sets in the app (rules: src/lib/references.ts; docs/contracts/genomes.md, "Reference
// library"). Kept in this browser (localStorage `sclab.references.v1`).
//
// STAND-IN (sclab batch 1): sclab's registry gets a `references` section with `assign_components` and `assign_summary`.
// This module is the one place to swap: `refs` / `putRef` / `removeRef` become the registry's references section
// (genomeStore), `check` becomes assign_components, `genes` (a gene table's rows) assign_summary.
// STAND-IN (sclab batch 2): gene sets (`sets` / `putSet` / `removeSet`) become `sclab.gene_sets`.
//
// A gene table read for the checks (each row's ID and name) comes from Files (files.read). Reading an annotation (the
// assistant's GFF or GTF file, URL) goes the Make gene table way: files.add, gene_table.scan / make, the table to Files.
import { libRef } from '../files';
import { genomeById, type Registry } from '../genomes';
import {
  checkReference,
  emptyLibrary,
  geneIndexOf,
  migrateRegistry,
  readLibrary,
  type ExtraFile,
  type GeneIndex,
  type GeneSet,
  type GeneSetItem,
  type LibraryDoc,
  type Reference,
  type TableInfo,
} from '../references';
import { files } from './files.svelte';
import { defaultTableName } from './geneTable.svelte';
import { genomeStore } from './genomes.svelte';
import { runtime } from './runtime.svelte';

const KEY = 'sclab.references.v1';

function readStored(): LibraryDoc | null {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return v ? readLibrary(JSON.parse(v)) : null;
  } catch {
    return null;
  }
}

/** A first visit: the registry's user entries (v1 or v2) as references, one component each. */
function initial(): LibraryDoc {
  const stored = readStored();
  if (stored?.migrated) return stored;
  const doc = stored ?? emptyLibrary();
  const refs = migrateRegistry(genomeStore.user, genomeStore.reg, doc.references.map((r) => r.id));
  return { ...doc, references: [...doc.references, ...refs], migrated: true };
}

class LibraryStore {
  doc = $state.raw<LibraryDoc>(emptyLibrary());
  /** gene tables read for the checks, by Files path (null: can't be read) */
  indexes = $state.raw<Record<string, GeneIndex | null>>({});
  private loading = new Map<string, Promise<GeneIndex | null>>();

  constructor() {
    this.reload();
  }

  private write(doc: LibraryDoc) {
    this.doc = doc;
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(doc));
    } catch {
      /* no storage: this page only */
    }
  }

  // ------------------------------------------------------------ references (STAND-IN, sclab batch 1)

  get refs(): Reference[] {
    return this.doc.references;
  }

  get(id: string): Reference | null {
    return this.doc.references.find((r) => r.id === id) ?? null;
  }

  /** STAND-IN for assign_components' checks: a genome twice, an extra gene id twice (or one of the gene tables' ids). */
  check(reg: Registry, r: Reference): string[] {
    const ids = new Set<string>();
    for (const c of r.components) {
      const a = c.annotation ? reg.annotations.find((x) => x.id === c.annotation) : null;
      const ix = a?.table ? this.indexes[a.table] : null;
      if (ix) for (const id of ix.ids) ids.add(id);
    }
    return checkReference(reg, r, ids);
  }

  putRef(r: Reference) {
    const i = this.doc.references.findIndex((x) => x.id === r.id);
    const references = [...this.doc.references];
    if (i >= 0) references[i] = r;
    else references.push(r);
    this.write({ ...this.doc, references });
  }

  /** A reference removed; gene sets of genomes no other reference has go with it. */
  removeRef(id: string) {
    const references = this.doc.references.filter((r) => r.id !== id);
    const genomes = new Set(references.flatMap((r) => r.components.map((c) => c.genome)));
    const gene_sets = this.doc.gene_sets.filter((s) => !s.component || genomes.has(s.component));
    const set_rules = Object.fromEntries(Object.entries(this.doc.set_rules).filter(([k]) => gene_sets.some((s) => s.id === k)));
    this.write({ ...this.doc, references, gene_sets, set_rules });
  }

  /** STAND-IN for assign_summary: a gene table's rows and an example ID. */
  setTable(path: string, info: TableInfo) {
    this.write({ ...this.doc, tables: { ...this.doc.tables, [path]: info } });
  }

  setExtraFile(id: string, f: ExtraFile) {
    this.write({ ...this.doc, extra_files: { ...this.doc.extra_files, [id]: f } });
  }

  // ------------------------------------------------------------ gene sets (STAND-IN, sclab batch 2)

  get sets(): GeneSetItem[] {
    return this.doc.gene_sets;
  }

  /** A set or collection stored in sclab's shape; `rule`: a custom set's list as typed (the app's, kept apart). */
  putSet(s: GeneSetItem, rule?: string[]) {
    const i = this.doc.gene_sets.findIndex((x) => x.id === s.id);
    const gene_sets = [...this.doc.gene_sets];
    if (i >= 0) gene_sets[i] = s;
    else gene_sets.push(s);
    const set_rules = { ...this.doc.set_rules };
    if (rule) set_rules[s.id] = [...rule];
    else delete set_rules[s.id];
    this.write({ ...this.doc, gene_sets, set_rules });
  }

  /** A set's list as typed (prefix rules kept), else its genes. */
  rule(id: string): string[] {
    return this.doc.set_rules[id] ?? (this.doc.gene_sets.find((s) => s.id === id) as GeneSet | undefined)?.genes ?? [];
  }

  removeSet(id: string) {
    const { [id]: _drop, ...set_rules } = this.doc.set_rules;
    void _drop;
    this.write({ ...this.doc, gene_sets: this.doc.gene_sets.filter((s) => s.id !== id), set_rules });
  }

  /** Replace the whole document (Import). */
  replaceAll(doc: LibraryDoc) {
    this.write(doc);
  }

  // ------------------------------------------------------------ gene tables

  /** A component's gene table read (ids and names), once; its row count kept as the component's gene count. */
  loadIndex(path: string): Promise<GeneIndex | null> {
    if (!path) return Promise.resolve(null);
    if (path in this.indexes) return Promise.resolve(this.indexes[path]);
    let p = this.loading.get(path);
    if (!p) {
      p = (async () => {
        const ref = libRef(path);
        let ix: GeneIndex | null = null;
        try {
          if (ref) ix = geneIndexOf(new TextDecoder().decode((await files.call('files.read', { sha256: ref.sha256 })).bytes));
        } catch {
          ix = null;
        }
        this.indexes = { ...this.indexes, [path]: ix };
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

  /** tests: read this browser's copy again (a first visit migrates the registry) */
  reload() {
    this.indexes = {};
    this.loading.clear();
    const doc = initial();
    this.doc = doc;
    if (!readStored()?.migrated) this.write(doc);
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
