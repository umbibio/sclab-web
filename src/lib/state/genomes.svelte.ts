// The genome registry in the app (docs/contracts/genomes.md; rules: src/lib/genomes.ts): the user's entries, kept in
// this browser (localStorage) and, with a kernel connected, on the server too (<root>/.sclab/genomes.json through
// genomes.saved / genomes.save; per entry the newer copy wins, deletes as tombstones); the merged registry every tag,
// picker and guess reads (sclab's load() through genomes.load, over its presets() through genomes.presets; until Python
// answers, or without it, the JS merge over the bundled snapshot); the forms' checks (genomes.check); the live counts of
// gene ID patterns on the open dataset's genes (count_matches through genomes.count, else the JS matcher); the GFF/GTF
// sniff (sniff_annotation through genomes.sniff, else the JS sniff).
import { KernelBackend } from '../backend/kernel/client';
import type { GenomesFileWire } from '../backend/protocol';
import {
  ACCESSION,
  countMatches,
  derivedBuildRegex,
  emptyDoc,
  fromWire,
  forSclab,
  GENOMES_TEXT as T,
  merge,
  mergeNewer,
  newId,
  patternText,
  PRESETS,
  readDoc,
  regexError,
  sniffAnnotation,
  tagLabel,
  type AnnotationEntry,
  type Entry,
  type GenomeEntry,
  type GenomesDoc,
  type OrganismEntry,
  type IdPattern,
  type ReferenceEntry,
  type Registry,
  type Section,
  type Sniff,
  wirePattern,
} from '../genomes';
import { dataset } from './dataset.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { mockReference, urlMockGenes } from '../backend/mockGeneSwitch';
import { toasts } from './toasts.svelte';

const KEY = 'sclab.genomes.v2';
/** the format-v1 document of earlier versions: read (and migrated) while there is no v2 one, never written, so an earlier
 *  version of the app on this origin keeps its own */
const KEY_V1 = 'sclab.genomes.v1';

function readLocal(): GenomesDoc {
  try {
    const v = globalThis.localStorage?.getItem(KEY) ?? globalThis.localStorage?.getItem(KEY_V1);
    return v ? readDoc(JSON.parse(v)) : emptyDoc();
  } catch {
    return emptyDoc();
  }
}

/** The server's copy (tests: a fake). */
export interface GenomeServer {
  load(): Promise<GenomesDoc>;
  save(doc: GenomesDoc): Promise<GenomesDoc>;
}

function kernelGenomes(b: KernelBackend): GenomeServer {
  return {
    load: async () => readDoc((await b.call('genomes.saved', {})).doc),
    save: async (doc) => readDoc((await b.call('genomes.save', { doc: doc as unknown as GenomesFileWire })).doc),
  };
}

const sameDoc = (a: GenomesDoc, b: GenomesDoc) => JSON.stringify(a) === JSON.stringify(b);

class GenomeStore {
  /** the user's entries (with tombstones) */
  user = $state.raw<GenomesDoc>(readLocal());
  /** sclab's built-ins: the bundled snapshot, then the backend's presets() */
  presets = $state.raw<Registry>(PRESETS);
  /** the merged registry, built-ins and the user's: the JS merge at once, sclab's load() when it answers */
  reg = $state.raw<Registry>(merge(this.user, PRESETS));
  private loadSeq = 0;
  /** the server copy is in use */
  onServer = $state(false);
  /** tests: a fake server (else the connected kernel's) */
  serverOverride = $state.raw<GenomeServer | null>(null);
  /** the backend's sclab has sclab.genomes (the mock and older servers don't: the JS fallbacks) */
  python = $state(false);
  private featuresFor: unknown = null;
  private syncedFor: GenomeServer | null = null;

  get server(): GenomeServer | null {
    if (this.serverOverride) return this.serverOverride;
    const b = runtime.backend;
    return b instanceof KernelBackend && runtime.status === 'ready' ? kernelGenomes(b) : null;
  }

  /** The page's header line. */
  get savedLine(): string {
    return this.onServer ? T.savedBoth : T.savedBrowser;
  }

  /** Read the server's copy (once per server, or `force`): merged with this browser's, the newer entry wins; written
   *  back to both when they differ. No server: this browser only. */
  async sync(force = false) {
    const s = this.server;
    if (!s) {
      this.onServer = false;
      this.syncedFor = null;
      return;
    }
    if (s === this.syncedFor && !force && this.onServer) return;
    this.syncedFor = s;
    try {
      const theirs = await s.load();
      const merged = mergeNewer(this.user, theirs);
      if (!sameDoc(merged, this.user)) this.setLocal(merged);
      if (!sameDoc(merged, theirs)) await s.save(merged);
      this.onServer = true;
    } catch {
      this.onServer = false;
    }
  }

  /** Whether the backend's sclab has sclab.genomes, and its presets (once per backend). */
  detect(): Promise<void> {
    const b = runtime.backend;
    if (this.featuresFor === b && this.detecting) return this.detecting;
    this.featuresFor = b;
    this.detecting = (async () => {
      try {
        this.python = !!(await b.call('genomes.features', {})).available;
        if (this.python) this.presets = fromWire((await b.call('genomes.presets', {})).registry);
      } catch {
        this.python = false;
      }
      await this.refresh();
    })();
    return this.detecting;
  }
  private detecting: Promise<void> | null = null;

  /** The merged registry again: the JS merge now, then sclab's load() (entries it refuses left out, with its message). */
  async refresh(notify = false) {
    const seq = ++this.loadSeq;
    const doc = this.user;
    this.reg = merge(doc, this.presets);
    if (notify) for (const f of this.listeners) f();
    if (!this.python) return;
    try {
      const r = await runtime.backend.call('genomes.load', { doc: forSclab(doc) as unknown as GenomesFileWire });
      if (seq !== this.loadSeq) return;
      this.reg = fromWire(
        r.registry,
        r.errors.map((e) => ({ id: e.id, section: e.section as Section | 'references', field: '', message: e.message })),
      );
      if (notify) for (const f of this.listeners) f();
    } catch {
      /* the JS merge stays */
    }
  }

  /** called after the user's entries change (the guesses read with their patterns go stale) */
  readonly listeners: (() => void)[] = [];

  private setLocal(doc: GenomesDoc) {
    this.user = doc;
    void this.refresh(true);
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify(doc));
    } catch {
      /* no storage: this page only */
    }
  }

  /** Keep `doc` here and on the server (its answer merged back). */
  private write(doc: GenomesDoc) {
    this.setLocal(doc);
    const s = this.server;
    if (!s || !this.onServer) return Promise.resolve();
    return s
      .save(doc)
      .then((d) => {
        const m = mergeNewer(this.user, d);
        if (!sameDoc(m, this.user)) this.setLocal(m);
      })
      .catch((e) => {
        toasts.push('error', T.saveFailed(toErrorInfo(e).message.split('\n')[0]));
      });
  }

  /** Add or change one of the user's entries (stamped now; a tombstone of its id lifted). */
  put(section: Section, entry: Entry, now = Date.now()) {
    const doc: GenomesDoc = { ...this.user, deleted: { ...(this.user.deleted ?? {}) } };
    const list = [...(doc[section] as Entry[])];
    const i = list.findIndex((e) => e.id === entry.id);
    const e = { ...entry, modified: Math.max(now, (i >= 0 ? (list[i].modified ?? 0) : 0) + 1) };
    if (i >= 0) list[i] = e;
    else list.push(e);
    (doc[section] as Entry[]) = list;
    delete doc.deleted![entry.id];
    return this.write(doc);
  }

  /** Remove user entries (tombstones, so the server's copy goes too). */
  remove(items: { section: Section; id: string }[], now = Date.now()) {
    const doc: GenomesDoc = { ...this.user, deleted: { ...(this.user.deleted ?? {}) } };
    for (const { section, id } of items) {
      (doc[section] as Entry[]) = (doc[section] as Entry[]).filter((e) => e.id !== id);
      doc.deleted![id] = now;
    }
    return this.write(doc);
  }

  /** Add or change references (the registry's `references` section; stamped now, tombstones of their ids lifted). */
  putRefs(refs: ReferenceEntry[], now = Date.now()) {
    const doc: GenomesDoc = { ...this.user, references: [...(this.user.references ?? [])], deleted: { ...(this.user.deleted ?? {}) } };
    const list = doc.references!;
    for (const r of refs) {
      const i = list.findIndex((e) => e.id === r.id);
      const e = { ...r, modified: Math.max(now, (i >= 0 ? (list[i].modified ?? 0) : 0) + 1) };
      if (i >= 0) list[i] = e;
      else list.push(e);
      delete doc.deleted![r.id];
    }
    return this.write(doc);
  }

  /** Remove a reference (a tombstone, so the server's copy goes too). */
  removeRef(id: string, now = Date.now()) {
    const doc: GenomesDoc = { ...this.user, references: (this.user.references ?? []).filter((e) => e.id !== id), deleted: { ...(this.user.deleted ?? {}), [id]: now } };
    return this.write(doc);
  }

  /** Replace the whole document (Import). */
  replaceAll(doc: GenomesDoc) {
    return this.write(doc);
  }

  /** The user's entries as sclab's load() takes them (the registry= of dataset_info.get, genomes.guess, …). */
  get forBackend(): GenomesFileWire {
    return forSclab(this.user) as unknown as GenomesFileWire;
  }

  /** tests */
  reload() {
    this.user = readLocal();
    this.onServer = false;
    this.syncedFor = null;
    this.featuresFor = null;
    this.detecting = null;
    this.python = false;
    this.presets = PRESETS;
    this.reg = merge(this.user, PRESETS);
  }
}

export const genomeStore = new GenomeStore();
// the mock's genes=mixed and skip layouts (development, UX shots): their reference in the library
const mockRef = mockReference(urlMockGenes());
if (mockRef && !genomeStore.user.references?.some((r) => r.id === mockRef.id)) void genomeStore.putRefs([mockRef]);

// ---------------------------------------------------------------- live counts

/** The open dataset's gene names (once per dataset) and the pattern counts on them. */
class PatternCounts {
  private dsKey = '';
  private names: Promise<string[]> | null = null;
  private byKey = $state.raw<Record<string, { matched: number; total: number } | null>>({});
  private pending = new Set<string>();

  /** the open dataset's name ('' none) */
  get datasetName(): string {
    return dataset.summary?.name ?? '';
  }

  private key(): string {
    const s = dataset.summary;
    return s ? `${s.name}|${s.n_vars}|${s.live_id ?? ''}` : '';
  }

  private geneNames(): Promise<string[]> {
    const k = this.key();
    if (k !== this.dsKey || !this.names) {
      this.dsKey = k;
      const s = dataset.summary;
      this.names = (async () => {
        if (!s?.n_vars) return [];
        const page = await runtime.backend.call('var.table', { offset: 0, limit: s.n_vars, columns: [] });
        return page.rows.map((r) => String(r[0] ?? ''));
      })().catch(() => []);
    }
    return this.names;
  }

  /** The count of `patterns` on the open dataset's genes; null: no dataset, not counted yet, or nothing to count. */
  get(patterns: readonly IdPattern[]): { matched: number; total: number } | null {
    const k = this.key();
    if (!k) return null;
    const pk = `${k}#${JSON.stringify(patterns)}`;
    if (pk in this.byKey) return this.byKey[pk];
    if (!this.pending.has(pk)) {
      this.pending.add(pk);
      void this.count(pk, patterns);
    }
    return null;
  }

  private async count(pk: string, patterns: readonly IdPattern[]) {
    let out: { matched: number; total: number } | null = null;
    try {
      await genomeStore.detect();
      if (genomeStore.python) {
        const r = await runtime.backend.call('genomes.count', { patterns: patterns.map(wirePattern) });
        if (r.available && r.matched != null && r.total != null) out = { matched: r.matched, total: r.total };
      }
      if (!out) out = countMatches(patterns, await this.geneNames());
    } catch {
      out = null;
    } finally {
      this.pending.delete(pk);
    }
    this.byKey = { ...this.byKey, [pk]: out };
  }

  /** tests */
  reset() {
    this.dsKey = '';
    this.names = null;
    this.byKey = {};
    this.pending.clear();
  }
}

export const patternCounts = new PatternCounts();

/** A GFF/GTF's head (decompressed: a .gz through DecompressionStream) and what it says: sclab's sniff_annotation when
 *  the backend has it (its answer completed by the JS sniff), else the JS sniff. */
export async function sniffFile(file: Blob & { name: string }, bytes = 256 * 1024): Promise<{ head: string; sniff: Sniff }> {
  let head: string;
  if (/\.gz$/i.test(file.name) && typeof DecompressionStream !== 'undefined') {
    const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const parts: Uint8Array[] = [];
    let n = 0;
    while (n < bytes) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      n += value.length;
    }
    void reader.cancel().catch(() => {});
    const all = new Uint8Array(n);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    head = new TextDecoder().decode(all);
  } else head = await file.slice(0, bytes).text();
  // the last line may be cut
  if (head.length >= bytes) head = head.slice(0, head.lastIndexOf('\n') + 1);
  const js = sniffAnnotation(file.name, head);
  await genomeStore.detect();
  if (!genomeStore.python) return { head, sniff: js };
  try {
    const r = await runtime.backend.call('genomes.sniff', { name: file.name, head, doc: genomeStore.forBackend });
    if (!r.available) return { head, sniff: js };
    // sclab reads the head; a VEuPathDB file name adds the release (and the build it names)
    return { head, sniff: { taxon_id: r.taxon_id ?? null, build: r.build ?? js.build, id_prefix: r.id_prefix ?? null, source: r.source ?? null, organism: r.organism ?? null, release: js.release } };
  } catch {
    return { head, sniff: js };
  }
}

/** A tag as shown (its genome's current name; plain text as it is). */
export const tagName = (t: string): string => tagLabel(t, genomeStore.reg);
export const tagNames = (ts: readonly string[]): string[] => ts.map(tagName);

// ---------------------------------------------------------------- the forms (the details panel, the Add genome… dialog)

export interface PatternRow {
  mode: 'prefix' | 'regex';
  text: string;
  label: string;
}

/** A row from a pattern (a label equal to its prefix or regex, sclab's default, shows empty). */
const rowOf = (p: IdPattern): PatternRow => {
  const text = p.regex ?? p.prefix ?? '';
  return { mode: p.regex != null ? 'regex' : 'prefix', text, label: p.label && p.label !== text ? p.label : '' };
};

/** A pattern row as stored: a regex typed between slashes loses them; an empty label left out. */
export function rowPattern(r: PatternRow): IdPattern {
  const t = r.text.trim();
  const slashed = /^\/(.*)\/$/s.exec(t);
  const base: IdPattern = r.mode === 'regex' ? { regex: slashed ? slashed[1] : t } : slashed ? { regex: slashed[1] } : { prefix: t };
  if (r.label.trim()) base.label = r.label.trim();
  return base;
}

const stripStamp = (e: Entry) => JSON.stringify({ ...e, modified: 0 });

/** An entry's form: the fields as typed, their errors, saved on blur once valid (a new entry: once named). */
export class GenomeDraft {
  section: Section;
  id = $state('');
  isNew = $state(true);
  name = $state('');
  taxon = $state('');
  organism = $state('');
  /** a genome's strain (id) and accessions; the paired RefSeq one goes when the accession changes */
  strain = $state('');
  accession = $state('');
  private refseq = '';
  private accessionWas = '';
  aliases = $state<string[]>([]);
  aliasText = $state('');
  source = $state('');
  rows = $state<PatternRow[]>([]);
  build = $state('');
  /** the build pattern follows the name and aliases (none typed, or the derived one): re-derived on save */
  buildAuto = $state(true);
  organismLevel = $state(false);
  genome = $state('');
  release = $state('');
  date = $state('');
  url = $state('');
  table = $state('');
  /** the row whose ⋯ menu is open (-1 none) */
  rowMenu = $state(-1);
  moreOpen = $state(false);
  /** the user tried to save without a name */
  triedEmpty = $state(false);
  /** sclab's check of the entry (genomes.check; Python only): its error, each pattern's */
  pyError = $state('');
  pyPatterns = $state.raw<(string | null)[]>([]);
  private checkSeq = 0;

  constructor(section: Section, entry?: Partial<Entry> & { id?: string }, isNew = !entry?.id) {
    this.section = section;
    this.isNew = isNew;
    const e = (entry ?? {}) as Record<string, unknown>;
    this.id = String(e.id ?? '');
    this.name = String(e.name ?? '');
    this.taxon = e.taxon_id != null ? String(e.taxon_id) : '';
    this.organism = String(e.organism ?? '');
    this.strain = String(e.strain ?? '');
    this.accession = this.accessionWas = String(e.accession ?? '');
    this.refseq = String(e.refseq_accession ?? '');
    this.aliases = Array.isArray(e.aliases) ? [...(e.aliases as string[])] : [];
    this.source = String(e.source ?? '');
    this.rows = Array.isArray(e.id_patterns) ? (e.id_patterns as IdPattern[]).map(rowOf) : [];
    this.build = String(e.build_regex ?? '');
    this.buildAuto = !this.build || this.build === derivedBuildRegex(this.name, this.aliases);
    this.organismLevel = !!e.organism_level;
    this.moreOpen = (!!this.build && !this.buildAuto) || this.organismLevel;
    this.genome = String(e.genome ?? '');
    this.release = String(e.release ?? '');
    this.date = String(e.date ?? '');
    this.url = String(e.url ?? '');
    this.table = String(e.table ?? '');
  }

  /** the taxon field's error ('' fine) */
  get taxonError(): string {
    return this.taxon.trim() && !/^\d+$/.test(this.taxon.trim()) ? T.digitsOnly : '';
  }

  /** the accession field's error ('' fine) */
  get accessionError(): string {
    return !this.organismLevel && this.accession.trim() && !ACCESSION.test(this.accession.trim()) ? T.badAccession : '';
  }

  /** the organism chosen: a strain of another one goes */
  setOrganism(id: string) {
    this.organism = id;
    if (this.strain && !genomeStore.reg.strains.some((s) => s.id === this.strain && s.organism === id)) this.strain = '';
  }

  /** a row's error: "Not a valid pattern · <detail>" ('' fine; an empty row is left out, no error): sclab's (Python's
   *  regex) when it has checked, else the browser's */
  rowError(i: number): string {
    const r = this.rows[i];
    if (!r || !r.text.trim()) return '';
    const p = rowPattern(r);
    const k = this.rowIndexInPatterns(i);
    const py = k >= 0 ? this.pyPatterns[k] : null;
    if (py) return T.badPattern(py);
    if (p.regex == null) return '';
    const d = p.regex ? regexError(p.regex) : T.emptyPattern;
    return d ? T.badPattern(d) : '';
  }

  /** a row's index among the stored patterns (empty rows left out) */
  private rowIndexInPatterns(i: number): number {
    if (!this.rows[i]?.text.trim()) return -1;
    return this.rows.slice(0, i).filter((r) => r.text.trim()).length;
  }

  /** Ask sclab about the entry as typed (genomes.check; nothing without Python): its patterns' errors, its own. */
  async recheck(): Promise<void> {
    if (!genomeStore.python) return;
    const seq = ++this.checkSeq;
    const id = this.id || newId(this.section, (this.section === 'annotations' ? this.release : this.name) || 'new', []);
    try {
      const r = await runtime.backend.call('genomes.check', { doc: genomeStore.forBackend, section: this.section, entry: this.entry(id) as unknown as Record<string, unknown> });
      if (seq !== this.checkSeq) return;
      this.pyPatterns = r.patterns;
      // the patterns' errors show on their rows
      this.pyError = r.error && !r.patterns.some((x) => x && r.error!.includes(x)) ? r.error : '';
    } catch {
      /* the browser's checks stay */
    }
  }

  /** a row's duplicate: "Also used by GT1" (other genomes with the same pattern) */
  rowDuplicate(i: number): string {
    const r = this.rows[i];
    if (!r || !r.text.trim() || this.rowError(i)) return '';
    const key = patternText(rowPattern(r));
    const others = genomeStore.reg.genomes.filter((g) => g.id !== this.id && (g.id_patterns ?? []).some((p) => patternText(p) === key));
    return others.length ? T.alsoUsedBy(others.map((g) => g.name).join(', ')) : '';
  }

  get buildError(): string {
    const d = this.build.trim() ? regexError(this.build.trim()) : '';
    return d ? T.badPattern(d) : '';
  }

  /** the name (organism, genome) or release (annotation) is there */
  get named(): boolean {
    return !!(this.section === 'annotations' ? this.release : this.name).trim();
  }

  get valid(): boolean {
    if (!this.named || this.taxonError || this.buildError || this.pyError) return false;
    if (this.section === 'genomes') return !!this.organism && !this.accessionError && this.rows.every((_, i) => !this.rowError(i));
    if (this.section === 'annotations') return !!this.genome;
    return true;
  }

  /** the patterns as stored (empty rows left out) */
  get patterns(): IdPattern[] {
    return this.rows.filter((r) => r.text.trim()).map(rowPattern);
  }

  /** the entry as stored */
  entry(id = this.id): Entry {
    const opt = (v: string) => v.trim() || null;
    if (this.section === 'organisms') {
      const o: OrganismEntry = { id, name: this.name.trim() };
      if (this.taxon.trim()) o.taxon_id = this.taxon.trim();
      return o;
    }
    if (this.section === 'genomes') {
      const g: GenomeEntry = { id, name: this.name.trim(), organism: this.organism, aliases: [...this.aliases], id_patterns: this.patterns };
      // sclab matches build names only through build_regex: none typed, one from the name and aliases
      const build = this.buildAuto ? derivedBuildRegex(this.name, this.aliases) : this.build.trim();
      if (build) g.build_regex = build;
      if (this.organismLevel) g.organism_level = true;
      else {
        const accession = this.accession.trim();
        if (this.strain) g.strain = this.strain;
        if (accession) g.accession = accession;
        if (accession && accession === this.accessionWas && this.refseq) g.refseq_accession = this.refseq;
      }
      if (opt(this.source)) g.source = this.source.trim();
      return g;
    }
    const a: AnnotationEntry = { id, genome: this.genome, release: this.release.trim() };
    for (const k of ['date', 'source', 'url', 'table'] as const) if (opt(this[k])) a[k] = this[k].trim();
    return a;
  }

  /** The build pattern field typed in: it no longer follows the name. */
  setBuild(v: string) {
    this.build = v;
    this.buildAuto = !v.trim();
  }

  /** Blur: save when valid (sclab's check too, with Python) and changed (a new entry gets its id now). The id, or null
   *  when not saved. */
  async commit(): Promise<string | null> {
    if (!this.named && !this.isNew) this.triedEmpty = true;
    if (!this.valid) return null;
    await this.recheck();
    if (!this.valid) return null;
    this.triedEmpty = false;
    if (this.isNew) {
      const taken = [...genomeStore.reg[this.section].map((e) => e.id), ...Object.keys(genomeStore.user.deleted ?? {})];
      this.id = newId(this.section, this.section === 'annotations' ? this.release : this.name, taken);
    }
    const e = this.entry();
    if (this.section === 'genomes' && this.buildAuto) this.build = (e as GenomeEntry).build_regex ?? '';
    const was = (genomeStore.user[this.section] as Entry[]).find((x) => x.id === e.id);
    if (!this.isNew && was && stripStamp(was) === stripStamp(e)) return e.id;
    this.isNew = false;
    await genomeStore.put(this.section, e);
    return e.id;
  }

  // aliases (chips)
  addAlias() {
    const parts = this.aliasText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    for (const p of parts) if (!this.aliases.includes(p)) this.aliases = [...this.aliases, p];
    this.aliasText = '';
  }
  removeAlias(a: string) {
    this.aliases = this.aliases.filter((x) => x !== a);
  }

  // pattern rows
  addRow() {
    this.rows = [...this.rows, { mode: 'prefix', text: '', label: '' }];
  }
  setRow(i: number, part: Partial<PatternRow>) {
    this.rows = this.rows.map((r, j) => {
      if (j !== i) return r;
      const n = { ...r, ...part };
      // a prefix typed between slashes is a regex
      if (part.text != null && n.mode === 'prefix' && /^\/.+\/$/s.test(n.text.trim())) n.mode = 'regex';
      return n;
    });
    this.pyPatterns = [];
    void this.recheck();
  }
  /** the row ⋯: "Use a regex" (the prefix escaped into one) / back to a prefix, "Remove" */
  toggleRegex(i: number) {
    const r = this.rows[i];
    this.rowMenu = -1;
    if (!r) return;
    if (r.mode === 'prefix') this.setRow(i, { mode: 'regex', text: r.text ? `^${r.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` : '' });
    else this.setRow(i, { mode: 'prefix', text: r.text.replace(/^\^/, '').replace(/\\(.)/g, '$1') });
  }
  removeRow(i: number) {
    this.rowMenu = -1;
    this.rows = this.rows.filter((_, j) => j !== i);
    this.pyPatterns = [];
    void this.recheck();
  }
}

/** "Add genome…" (the genome pickers: file tags, Dataset info): the genome form as a dialog; Add saves it and hands its
 *  id back. */
class GenomeForm {
  draft = $state.raw<GenomeDraft | null>(null);
  private done: ((id: string) => void) | null = null;
  busy = $state(false);

  open(name = '', done: ((id: string) => void) | null = null, organism = '') {
    const d = new GenomeDraft('genomes');
    d.name = name;
    d.organism = organism || genomeStore.reg.organisms[0]?.id || '';
    this.draft = d;
    this.done = done;
  }

  async add() {
    const d = this.draft;
    if (!d) return;
    if (!d.named) {
      d.triedEmpty = true;
      return;
    }
    this.busy = true;
    try {
      const id = await d.commit();
      if (!id) return;
      const cb = this.done;
      this.close();
      cb?.(id);
    } finally {
      this.busy = false;
    }
  }

  /** Enter in the Name field: Add, when the entry is valid. True when it does. */
  submit(): boolean {
    if (!this.draft?.valid || this.busy) return false;
    void this.add();
    return true;
  }

  close() {
    this.draft = null;
    this.done = null;
  }
}

export const genomeForm = new GenomeForm();
