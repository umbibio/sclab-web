// The genome registry in the app (docs/contracts/genomes.md; rules: src/lib/genomes.ts): the user's entries, kept in
// this browser (localStorage) and, with a kernel connected, on the server too (<root>/.sclab/genomes.json through
// genomes.saved / genomes.save; per entry the newer copy wins, deletes as tombstones); the merged registry every tag,
// picker and guess reads; the live counts of gene ID patterns on the open dataset's genes (sclab's count_matches through
// genomes.count when the backend has it, else the JS matcher); the GFF/GTF sniff (sniff_annotation through
// genomes.sniff, else the JS sniff).
import { KernelBackend } from '../backend/kernel/client';
import type { GenomesFileWire } from '../backend/protocol';
import {
  countMatches,
  emptyDoc,
  forSclab,
  GENOMES_TEXT as T,
  merge,
  mergeNewer,
  newId,
  patternText,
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
  type Registry,
  type Section,
  type Sniff,
} from '../genomes';
import { dataset } from './dataset.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

const KEY = 'sclab.genomes.v1';

function readLocal(): GenomesDoc {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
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
  /** the merged registry: built-ins and the user's */
  reg: Registry = $derived(merge(this.user));
  /** the server copy is in use */
  onServer = $state(false);
  /** tests: a fake server (else the connected kernel's) */
  serverOverride = $state.raw<GenomeServer | null>(null);
  /** what the backend's sclab has (sclab.genomes): count_matches, sniff_annotation, load */
  features = $state.raw<{ count: boolean; sniff: boolean; load: boolean }>({ count: false, sniff: false, load: false });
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

  /** What the backend's sclab offers (once per backend). */
  async detect() {
    const b = runtime.backend;
    if (this.featuresFor === b) return;
    this.featuresFor = b;
    try {
      const f = await b.call('genomes.features', {});
      this.features = { count: !!f.count, sniff: !!f.sniff, load: !!f.load };
    } catch {
      this.features = { count: false, sniff: false, load: false };
    }
  }

  /** called after the user's entries change (the guesses read with their patterns go stale) */
  readonly listeners: (() => void)[] = [];

  private setLocal(doc: GenomesDoc) {
    this.user = doc;
    for (const f of this.listeners) f();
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

  /** Replace the whole document (Import). */
  replaceAll(doc: GenomesDoc) {
    return this.write(doc);
  }

  /** The user's entries as sclab's load() takes them (dataset_info.get's registry): null without any. */
  get forBackend(): ReturnType<typeof forSclab> | null {
    const d = forSclab(this.user);
    return d.organisms.length || d.genomes.length || d.annotations.length ? d : null;
  }

  /** tests */
  reload() {
    this.user = readLocal();
    this.onServer = false;
    this.syncedFor = null;
    this.featuresFor = null;
  }
}

export const genomeStore = new GenomeStore();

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
      if (genomeStore.features.count) {
        const r = await runtime.backend.call('genomes.count', { patterns: patterns as IdPattern[] });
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
  if (!genomeStore.features.sniff) return { head, sniff: js };
  try {
    const r = await runtime.backend.call('genomes.sniff', { name: file.name, head });
    if (!r.available) return { head, sniff: js };
    const taxon = r.taxon_id != null && /^\d+$/.test(String(r.taxon_id)) ? Number(r.taxon_id) : null;
    return { head, sniff: { taxon_id: taxon ?? js.taxon_id, build: r.build ?? js.build, id_prefix: r.id_prefix ?? js.id_prefix, source: r.source ?? js.source, organism: r.organism ?? js.organism, release: js.release } };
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
  strain: string;
}

const rowOf = (p: IdPattern): PatternRow => ({ mode: p.regex != null ? 'regex' : 'prefix', text: p.regex ?? p.prefix ?? '', label: p.label ?? '', strain: p.strain ?? '' });

/** A pattern row as stored: a regex typed between slashes loses them; empty label / strain left out. */
export function rowPattern(r: PatternRow): IdPattern {
  const t = r.text.trim();
  const slashed = /^\/(.*)\/$/s.exec(t);
  const base: IdPattern = r.mode === 'regex' ? { regex: slashed ? slashed[1] : t } : slashed ? { regex: slashed[1] } : { prefix: t };
  if (r.label.trim()) base.label = r.label.trim();
  if (r.strain.trim()) base.strain = r.strain.trim();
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
  strain = $state('');
  organism = $state('');
  aliases = $state<string[]>([]);
  aliasText = $state('');
  source = $state('');
  rows = $state<PatternRow[]>([]);
  build = $state('');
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

  constructor(section: Section, entry?: Partial<Entry> & { id?: string }, isNew = !entry?.id) {
    this.section = section;
    this.isNew = isNew;
    const e = (entry ?? {}) as Record<string, unknown>;
    this.id = String(e.id ?? '');
    this.name = String(e.name ?? '');
    this.taxon = e.taxon_id != null ? String(e.taxon_id) : '';
    this.strain = String(e.strain ?? '');
    this.organism = String(e.organism ?? '');
    this.aliases = Array.isArray(e.aliases) ? [...(e.aliases as string[])] : [];
    this.source = String(e.source ?? '');
    this.rows = Array.isArray(e.id_patterns) ? (e.id_patterns as IdPattern[]).map(rowOf) : [];
    this.build = String(e.build_regex ?? '');
    this.moreOpen = !!this.build;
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

  /** a row's error: "Not a valid pattern · <detail>" ('' fine; an empty row is left out, no error) */
  rowError(i: number): string {
    const r = this.rows[i];
    if (!r || !r.text.trim()) return '';
    const p = rowPattern(r);
    if (p.regex == null) return '';
    const d = p.regex ? regexError(p.regex) : T.emptyPattern;
    return d ? T.badPattern(d) : '';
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
    if (!this.named || this.taxonError || this.buildError) return false;
    if (this.section === 'genomes') return !!this.organism && this.rows.every((_, i) => !this.rowError(i));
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
      if (this.taxon.trim()) o.taxon_id = Number(this.taxon.trim());
      if (this.strain.trim()) o.strain = this.strain.trim();
      return o;
    }
    if (this.section === 'genomes') {
      const g: GenomeEntry = { id, name: this.name.trim(), organism: this.organism, aliases: [...this.aliases], id_patterns: this.patterns };
      if (opt(this.build)) g.build_regex = this.build.trim();
      if (opt(this.source)) g.source = this.source.trim();
      return g;
    }
    const a: AnnotationEntry = { id, genome: this.genome, release: this.release.trim() };
    for (const k of ['date', 'source', 'url', 'table'] as const) if (opt(this[k])) a[k] = this[k].trim();
    return a;
  }

  /** Blur: save when valid and changed (a new entry gets its id now). The id, or null when not saved. */
  commit(): Promise<string | null> {
    if (!this.named && !this.isNew) this.triedEmpty = true;
    if (!this.valid) return Promise.resolve(null);
    this.triedEmpty = false;
    if (this.isNew) {
      const taken = [...genomeStore.reg[this.section].map((e) => e.id), ...Object.keys(genomeStore.user.deleted ?? {})];
      this.id = newId(this.section, this.section === 'annotations' ? this.release : this.name, taken);
    }
    const e = this.entry();
    const was = (genomeStore.user[this.section] as Entry[]).find((x) => x.id === e.id);
    if (!this.isNew && was && stripStamp(was) === stripStamp(e)) return Promise.resolve(e.id);
    this.isNew = false;
    return genomeStore.put(this.section, e).then(() => e.id);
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
    this.rows = [...this.rows, { mode: 'prefix', text: '', label: '', strain: '' }];
  }
  setRow(i: number, part: Partial<PatternRow>) {
    this.rows = this.rows.map((r, j) => {
      if (j !== i) return r;
      const n = { ...r, ...part };
      // a prefix typed between slashes is a regex
      if (part.text != null && n.mode === 'prefix' && /^\/.+\/$/s.test(n.text.trim())) n.mode = 'regex';
      return n;
    });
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

  close() {
    this.draft = null;
    this.done = null;
  }
}

export const genomeForm = new GenomeForm();
