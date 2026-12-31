// The records store (docs/contracts/datasets-page.md): every dataset the app knows, kept in this browser across
// sessions (localStorage "sclab.datasetRecords"), one entry per list row (storage/records.ts). The session's datasets
// (state/datasets.svelte.ts) link to their entry (`DsRecord.entry`) and report here what happens to them: opened (a raw
// file known by its exact hash, a re-saved one by its content signature), left (shape, History, info, samples,
// signature), a browser copy written, saved (under the same name: the same entry; under a new one: a new entry), merged,
// duplicated, split, renamed, removed. The lineage record of each entry is sclab's (src/lib/lineage.ts): read from the open
// dataset (lineage.read), the entry's written into it when the data was linked to another entry (lineage.write), a new
// one on Save under a new name (lineage.save_as, its steps sclab's), a merge's naming the inputs' entries (merge.create's
// lineage_ids, `mergeIds`). A large file opened in view only is not signed on open (sclab dev97 read_adata(sign=False)):
// it is matched by its content once loaded (`loaded`).
import type { DsRecord } from './datasets.svelte';
import type { HistoryEntry, ParamsOf } from '../backend';
import { duplicateOf, fileHashes, forSclab, isPlaceholder, isUuid, mintId, parseLineage, placeholder, rawContent, rawSignatures, type LineageRecord } from '../lineage';
import {
  dayText,
  DSP_TEXT as T,
  entrySource,
  mergeRecords,
  migrateCopies,
  readEntry,
  writableInfo,
  type DatasetEntry,
  type EntryTable,
  type HistoryBrief,
  type PendingColumns,
  type SourceRead,
} from '../storage/records';
import type { StoredCopy } from '../storage/copies';
import { baseName } from '../download';
import { dataset } from './dataset.svelte';
import { runtime } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

/** Info with any value set (an obs column's summary doesn't count). */
function hasValues(info: Record<string, unknown> | null | undefined): boolean {
  return Object.values(writableInfo(info ?? {})).some((v) => v != null && v !== '' && !(Array.isArray(v) && !v.length) && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length));
}

export const RECORDS_KEY = 'sclab.datasetRecords';

/** History entries that changed the data. */
/** Info written into the open dataset: the number of values written (0: it held them), false when not written. */
type Restore = (info: Record<string, unknown>) => Promise<number | false>;
/** What an open does to the session dataset: its name (a recognized file keeps its entry's), info restored. */
type OpenHooks = { rename: (name: string) => void; restoreInfo: Restore };

const INFO_STEP = 'dataset_info';
const INFO_LABEL = 'Edit Dataset Info';
const done = (h: HistoryEntry[] | undefined) => (h ?? []).filter((e) => !e.status || e.status === 'success');
/** How the read of a session dataset's source went (its History length, cap and shape at open). */
const readOf = (r: DsRecord): SourceRead => ({ hist: r.openHistLen, cap: r.maxBarcodes, shape: r.openShape ? [r.openShape[0], r.openShape[1]] : null });

/** A History entry's details: a few of its params ("resolution 1.0 · n_neighbors 15"). */
export function historyDetails(e: HistoryEntry): string {
  const p = e.params ?? {};
  if (Array.isArray(p.columns) && typeof p.path === 'string') return `${(p.columns as unknown[]).join(', ')} from ${String(p.path).split('/').pop()}`;
  const parts = Object.entries(p)
    .filter(([, v]) => v != null && v !== '' && (typeof v !== 'object' || Array.isArray(v)))
    .slice(0, 3)
    .map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(', ') : String(v)}`);
  return parts.join(' · ');
}

/** Storage for the entries (tests replace it). */
export interface RecordsStorage {
  read(): string | null;
  write(text: string): void;
}

const localStore: RecordsStorage = {
  read: () => {
    try {
      return globalThis.localStorage?.getItem(RECORDS_KEY) ?? null;
    } catch {
      return null;
    }
  },
  write: (text) => {
    try {
      globalThis.localStorage?.setItem(RECORDS_KEY, text);
    } catch {
      /* full or off: the session keeps them */
    }
  },
};

class Records {
  list = $state<DatasetEntry[]>([]);
  /** work under way (hashing a file, reading a signature): tests wait for it */
  private work = new Set<Promise<unknown>>();
  private storage: RecordsStorage = localStore;
  /** the History label of a step (state/steps: its title) */
  label: (e: HistoryEntry) => string = (e) => e.step;

  constructor() {
    this.load();
  }

  /** Read the entries again (another storage: tests). */
  load(storage: RecordsStorage = this.storage) {
    this.storage = storage;
    let parsed: unknown[] = [];
    try {
      const doc = JSON.parse(storage.read() ?? 'null') as { v?: number; records?: unknown[] } | null;
      parsed = Array.isArray(doc?.records) ? doc.records : [];
    } catch {
      parsed = [];
    }
    this.list = parsed.map(readEntry).filter((e): e is DatasetEntry => !!e);
  }

  /** A session open view only in this tab (another tab holds it): nothing is written (sessions.svelte.ts). */
  frozen = false;
  /** entries loading without "Loaded <name>" (a Resume: no toast on success) */
  quiet = new Set<string>();

  save() {
    if (this.frozen) return;
    this.storage.write(JSON.stringify({ v: 1, records: $state.snapshot(this.list) }));
  }

  get(id: string | null | undefined): DatasetEntry | undefined {
    return id ? this.list.find((e) => e.id === id) : undefined;
  }

  of(r: DsRecord | undefined): DatasetEntry | undefined {
    return r ? this.get(r.entry) : undefined;
  }

  /** Wait for the work under way (tests). */
  async idle(): Promise<void> {
    while (this.work.size) await Promise.allSettled([...this.work]);
  }

  private track<X>(p: Promise<X>): Promise<X> {
    this.work.add(p);
    void p.finally(() => this.work.delete(p));
    return p;
  }

  update(id: string, patch: Partial<DatasetEntry> | ((e: DatasetEntry) => void)) {
    const e = this.get(id);
    if (!e) return;
    if (typeof patch === 'function') patch(e);
    else Object.assign(e, patch);
    this.save();
  }

  private add(e: DatasetEntry) {
    this.list = [...this.list, e];
    this.save();
    return this.get(e.id)!;
  }

  private blank(r: DsRecord, lineage: LineageRecord, raw = false): DatasetEntry {
    return {
      v: 1,
      id: lineage.id,
      name: r.name,
      raw,
      source: entrySource(r.source),
      ...(r.source ? { sourceRead: readOf(r) } : {}),
      shape: r.shape,
      bytes: r.bytes || null,
      copy: null,
      openedAt: r.openedAt ?? Date.now(),
      lineage,
      info: null,
      history: [],
      events: [],
      samples: null,
      tables: [],
      pending: [],
    };
  }

  /** A stand-in entry for a session dataset not linked yet (not stored). */
  blankFor(r: DsRecord): DatasetEntry {
    return this.blank(r, { ...placeholder(), id: `session:${r.id}` });
  }

  /** History details (a few params). */
  details(h: HistoryEntry): string {
    return historyDetails(h);
  }

  /** Open… / Load of an entry not in this session: the next dataset opened is linked to it ("Loaded x · linked file"). */
  expect: string | null = null;

  /** A table seen for this dataset: its match figures and columns, or attached now. */
  noteTable(id: string, t: EntryTable) {
    this.update(id, (x) => {
      const old = x.tables.find((y) => y.path === t.path);
      x.tables = [...x.tables.filter((y) => y.path !== t.path), { ...old, ...t }];
    });
  }

  /** The entry of a session dataset, made if it has none (a dataset adopted from a kernel, one opened before records). */
  ensure(r: DsRecord): DatasetEntry {
    const e = this.of(r);
    if (e) return e;
    const made = this.add(this.blank(r, placeholder()));
    r.entry = made.id;
    return made;
  }

  /** The session's datasets linked to an entry other than `r`. */
  private linkedElsewhere: (id: string, r: DsRecord) => boolean = () => false;
  setLinked(fn: (id: string, r: DsRecord) => boolean) {
    this.linkedElsewhere = fn;
  }

  /** The open dataset's lineage record (sclab's); `refresh`: signed again first. null: none, or it can't be read. */
  private read(refresh = false): Promise<LineageRecord | null> {
    return runtime.backend.call('lineage.read', { refresh }).then((x) => parseLineage(x.record), () => null);
  }

  /** `rec` made the open dataset's record (validated and signed again by sclab): as stored; null when refused. */
  private write(rec: LineageRecord): Promise<LineageRecord | null> {
    return runtime.backend.call('lineage.write', { record: $state.snapshot(forSclab(rec)) as unknown as Record<string, unknown> }).then((x) => parseLineage(x.record), () => null);
  }

  /** The open dataset (linked to entry `id`) carries the entry's record: its own when it is the entry's (`refresh`:
   *  signed again), else the entry's written into it (a placeholder entry takes the data's record under its id). The
   *  entry keeps what sclab stored. */
  private async sync(id: string, refresh: boolean): Promise<void> {
    const e = this.get(id);
    if (!e) return;
    const got = await this.read(refresh);
    let rec = got;
    if (!got || got.id !== e.id) rec = await this.write(got && isPlaceholder(e.lineage) ? { ...got, id: e.id } : e.lineage);
    if (rec && rec.id === id) this.update(id, (x) => {
      x.lineage = rec;
    });
  }

  /** A session dataset with no entry, adopted from a kernel (after a reload or a reattach), now the open one: the entry
   *  whose record the data carries (its id), unless another session dataset has it. Returns it, linked. */
  claim(r: DsRecord): Promise<DatasetEntry | undefined> {
    if (r.entry) return Promise.resolve(this.of(r));
    return this.track(
      (async () => {
        const rec = await this.read();
        const e = rec ? this.get(rec.id) : undefined;
        if (!e || r.entry || this.linkedElsewhere(e.id, r)) return this.of(r);
        r.entry = e.id;
        return e;
      })(),
    );
  }

  /** Loaded from its browser copy or source, or made current again: the data carries the entry's record. */
  linked(r: DsRecord): Promise<void> {
    const e = this.of(r);
    return e ? this.track(this.sync(e.id, false)) : Promise.resolve();
  }

  // ---------------------------------------------------------------- hooks from the session

  /** A dataset was opened from a source (the picker; a Not loaded row read again): its raw file's hash and the content
   *  signature find its entry: the same file (exact hash), or a re-saved one (signature of a raw entry): "Recognized
   *  pbmc_10k_v3.h5ad · opened Dec 20 as pbmc_raw.h5ad · info restored"; else a new entry. `rename`: give the session
   *  dataset the entry's name. Returns once known (work tracked for tests). */
  opened(r: DsRecord, hooks: OpenHooks): Promise<void> {
    return this.track(this.identify(r, hooks));
  }

  /** Session datasets opened in view only without a signature (a large file: sclab's read_adata(sign=False)), by id:
   *  matched again once loaded (`loaded`). */
  private unsigned = new Map<string, OpenHooks>();

  /** The dataset opened in view only was loaded. Opened unsigned (a large file), it is signed now (lineage.read
   *  refresh) and matched as on open: a raw entry with the same content takes it ("Recognized …"; the entry made on
   *  open, which has nothing of its own yet, is dropped); else its entry keeps the signed record. */
  loaded(r: DsRecord): Promise<void> {
    const hooks = this.unsigned.get(r.id);
    this.unsigned.delete(r.id);
    if (!hooks) return Promise.resolve();
    return this.track(
      (async () => {
        const rec = await this.read(true);
        const made = this.of(r);
        if (!rec?.content_signature || !made) return;
        if (made.id === rec.id) this.update(made.id, (x) => {
      x.lineage = rec;
    });
        const cs = rec.content_signature;
        const match = this.list.find((x) => x.id !== made.id && x.raw && !this.linkedElsewhere(x.id, r) && rawSignatures(x.lineage).includes(cs));
        if (!match || made.copy || made.infoEdits || made.tables.length || made.history.length) return;
        this.remove(made.id);
        r.entry = undefined;
        await this.identify(r, hooks);
      })(),
    );
  }

  private async identify(r: DsRecord, hooks: OpenHooks) {
    const src = r.source;
    const file = src?.kind === 'file' ? src.file : null;
    const summary = dataset.summary;
    // sclab's record: made by read_adata for a raw file (its sha256 and name), or the one the file carries
    const rec = await this.read();
    const fileName = file?.name ?? (src ? (entrySource(src)?.label ?? '') : '');
    const free = (e: DatasetEntry) => !this.linkedElsewhere(e.id, r);
    let e = r.entry ? this.get(r.entry) : undefined;
    let recognized: DatasetEntry | undefined;
    if (!e && rec) {
      // a file saved by the app carries its entry's record: that entry (a file saved under a new name, before the new
      // entry took its record: the entry made from it then)
      const savedAs = this.list.find((x) => free(x) && x.lineage.activity.type === 'save_as' && x.lineage.derived_from[0]?.id === rec.id && x.lineage.derived_from[0]?.content_signature === rec.content_signature);
      e = savedAs ?? this.list.find((x) => free(x) && x.id === rec.id);
    }
    // the raw content: the same file (exact hash) after a reload, or a re-saved one (the signature of a raw entry)
    const sha = rec && rawContent(rec) ? (rec.sources[0]?.file_sha256 ?? null) : null;
    if (!e && sha) recognized = e = this.list.find((x) => free(x) && fileHashes(x.lineage).includes(sha));
    if (!e && rec?.content_signature) {
      recognized = this.list.find((x) => free(x) && x.raw && rawSignatures(x.lineage).includes(rec.content_signature!));
      e = recognized;
    }
    // Open… / Load on an entry: what opened now is linked to it
    const expected = this.expect ? this.get(this.expect) : undefined;
    this.expect = null;
    let linked = false;
    if (!e && expected && free(expected)) {
      e = expected;
      linked = true;
    }
    const n = summary?.n_obs ?? r.shape[0];
    const event: HistoryBrief = { time: new Date().toISOString(), label: T.openStep, details: `${fileName} · ${n.toLocaleString('en-US')} cells` };
    if (e) {
      const was = e.openedAt;
      const prevName = e.name;
      r.entry = e.id;
      // a re-saved file joins the entry's sources (sclab's source of it: its hash and name)
      const joins = recognized && sha && !fileHashes(e.lineage).includes(sha) ? rec!.sources.filter((x) => x.file_sha256 === sha) : [];
      this.update(e.id, (x) => {
        if (src) Object.assign(x, { source: entrySource(src), sourceRead: readOf(r) });
        x.openedAt = Date.now();
        x.shape = summary ? [summary.n_obs, summary.n_vars] : x.shape;
        x.copyLost = undefined;
        x.sourceMissing = undefined;
        if (joins.length) x.lineage = { ...x.lineage, sources: [...x.lineage.sources, ...joins] };
        x.events = [...x.events, recognized ? { ...event, details: T.recognizedHist(fileName, n, prevName) } : event];
      });
      // the data carries the entry's record from now on (its id; signed again)
      await this.sync(e.id, false);
      // a link's name for this open (`datasets.nameFromLink`) stays, and the entry takes it
      if (r.titled) this.renamed(r);
      else if (r.name !== prevName) hooks.rename(prevName);
      this.adoptCopy(r, e);
      if (recognized) {
        const info = { ...writableInfo(e.info ?? {}), ...(e.infoEdits ?? {}) };
        let restored = 0;
        if (Object.keys(info).length) {
          // not written: kept as edits, on top of what the next Unload reads, written at the next load
          const n = await hooks.restoreInfo(info).catch(() => false as const);
          this.update(e.id, { infoEdits: n === false ? info : undefined });
          restored = n || 0;
        }
        // "· info restored" only when a value was written
        toasts.push('success', restored ? T.recognized(fileName, dayText(was), prevName) : T.recognizedPlain(fileName, dayText(was), prevName));
      } else if (linked || expected === e) {
        await this.applyEdits(e.id, hooks.restoreInfo);
        if (!this.quiet.has(e.id)) toasts.push('success', file ? T.loadedLinked(prevName, fileName) : T.loaded(prevName));
      }
      return;
    }
    const raw = !!src && done(summary?.history).length === 0;
    // sclab's record (none: an sclab that keeps none; the next sync fills the placeholder). Its id taken by an entry
    // linked to another session dataset (the same saved file opened twice): this one gets an id of its own
    let lineage = rec ?? placeholder(src ? fileName : null);
    if (this.get(lineage.id)) {
      const own = { ...lineage, id: mintId() };
      lineage = (rec ? await this.write(own) : null) ?? own;
    }
    const made = this.add({ ...this.blank(r, lineage, raw), events: [event], loadSteps: done(summary?.history).length });
    r.entry = made.id;
    // not signed on open (a large file in view only): no hash, no signature to match it by until it is loaded
    if (rec && !rec.content_signature && summary?.lazy) this.unsigned.set(r.id, hooks);
  }

  /** `r` (opened now, no browser copy of its own) linked to `e`: when `e`'s browser copy holds the same data, give or
   *  take Edit Dataset Info steps (its info is restored from the entry), `r` writes to that copy, so Unload replaces it
   *  (one Stored row) instead of writing a second one beside it. A copy with other steps is left alone (the next
   *  Unload's copy is a new one; the old one stays, as its own row). */
  private adoptCopy(r: DsRecord, e: DatasetEntry) {
    // a file dropped in the folder by hand is never written over: the next Unload writes a copy of sclab's
    if (!e.copy || e.copyLost || e.copy.adopted || r.copy != null || r.copyKey) return;
    const n = done(dataset.summary?.history).length;
    const info = [INFO_STEP, INFO_LABEL, this.label({ step: INFO_STEP } as HistoryEntry)];
    if (e.history.length < n || !e.history.slice(n).every((h) => info.includes(h.label))) return;
    r.copyKey = e.copy.id;
    r.copyAt = e.copy.place === 'folder' ? 'folder' : 'browser';
  }

  /** The current dataset is about to leave memory, or was saved: what the page shows of it while not open. */
  captured(r: DsRecord, extra: { info?: Record<string, unknown> | null; samples?: DatasetEntry['samples']; checklist?: DatasetEntry['checklist'] } = {}): Promise<void> {
    const e = this.ensure(r);
    const s = dataset.summary;
    const hist = done(s?.history).map((h) => ({ time: h.time ?? '', label: this.label(h), details: historyDetails(h) }));
    // tables Attach Metadata read: attachable to this dataset and its relatives
    const attachedTables = done(s?.history)
      .filter((h) => /^attach[_ ]metadata$/i.test(h.step) && typeof h.params?.path === 'string')
      .map((h): EntryTable => ({ path: String(h.params.path), name: String(h.params.path).split('/').pop() ?? '', attached: h.time ?? new Date().toISOString() }));
    this.update(e.id, (x) => {
      x.name = r.name;
      if (s) x.shape = [s.n_obs, s.n_vars];
      if (r.bytes) x.bytes = r.bytes;
      x.history = hist;
      for (const t of attachedTables) if (!x.tables.some((y) => y.path === t.path)) x.tables = [...x.tables, t];
      if (extra.info !== undefined && extra.info) {
        // edits not written into the data yet stay on top
        const info = $state.snapshot(extra.info) as Record<string, unknown>;
        for (const [k, v] of Object.entries(x.infoEdits ?? {})) {
          if (v == null) delete info[k];
          else info[k] = v;
        }
        // an empty read never replaces the record's info
        if (hasValues(info) || !hasValues(x.info)) x.info = info;
        this.noteRef(x);
      }
      if (extra.samples !== undefined) x.samples = extra.samples;
      if (extra.checklist?.length) x.checklist = extra.checklist;
    });
    if (!s) return Promise.resolve();
    // the content signed again (not in view only), or the entry's record written into the data
    return this.track(this.sync(e.id, !s.lazy));
  }

  /** Its stored copy was written (or is gone: null): `place` 'folder' with the folder's key (absent: browser storage). */
  copySaved(r: DsRecord, copy: { id: string; bytes: number; place?: 'folder'; folder?: string } | null) {
    const e = this.ensure(r);
    const at = copy?.place === 'folder' ? { place: 'folder' as const, folder: copy.folder ?? '' } : {};
    // a copy written holds every step so far: none waits for a replay any more; the recipe from the source keeps them
    // (the copy's own steps and those then pending; pending on the source: they are the whole recipe)
    // (docs/contracts/sessions.md)
    const p = e.pendingSteps;
    const recipe = p?.from === 'source' ? p.steps : [...(e.sourceSteps?.steps ?? []), ...(p?.steps ?? [])];
    const sourceSteps = recipe.length ? { steps: recipe, sclab: p?.sclab || e.sourceSteps?.sclab || '' } : undefined;
    // the shape the copy holds (the open data's): what the start page and Sessions show of it until it is open again
    const s = dataset.summary;
    const shape: [number, number] | undefined = copy && s ? [s.n_obs, s.n_vars] : undefined;
    this.update(e.id, { copy: copy ? { id: copy.id, bytes: copy.bytes, saved_at: new Date().toISOString(), ...at } : null, copyLost: undefined, ...(copy ? { pendingSteps: undefined, sourceSteps } : {}), ...(shape ? { shape } : {}) });
  }

  /** Saved as a file (Save…, Export…). Under the entry's own name: the same entry. Under a new one: a new entry made
   *  from this one ("processed"); the session dataset moves to it and takes its name; the old entry keeps its record
   *  without the data. */
  saved(r: DsRecord, file: string | undefined, rename: (name: string) => void): Promise<void> {
    const e = this.ensure(r);
    const name = file ? baseName(file) : '';
    if (!name || name === e.name || name === baseName(e.name)) return this.captured(r);
    return this.track(
      (async () => {
        // the data carries this entry's record, signed now; then sclab's save_as: a new id, "processed" from it
        await this.sync(e.id, true);
        // sclab's record: its steps the History entries run under the old id
        const got = await runtime.backend.call('lineage.save_as', { name: e.name }).then((x) => parseLineage(x.record), () => null);
        const total = done(dataset.summary?.history).length;
        const lin = got ?? duplicateOf(e.lineage, e.name);
        const made = this.add({ ...this.blank(r, lin), name, source: null, sourceRead: undefined, events: [], info: e.info, loadSteps: total, tables: e.tables.map((t) => ({ ...t })) });
        // the old entry keeps its record; the data (and browser copy) go with the session dataset
        this.update(e.id, { copy: null });
        r.entry = made.id;
        if (made.name !== r.name) rename(made.name);
        await this.captured(r);
        if (r.copy != null) this.update(made.id, { copy: { ...(e.copy ?? {}), id: e.copy?.id ?? '', bytes: r.copy, saved_at: e.copy?.saved_at ?? new Date().toISOString() } });
      })(),
    );
  }

  /** merge.create's `lineage_ids`: each input's entry (its id and name), by its value in the label column. An input
   *  read again from its file for the merge has a fresh id of its own there: sclab records the entry's instead. Its
   *  content signature is left to sclab (of the data merged). */
  mergeIds(inputs: { rec: DsRecord; value: string }[]): NonNullable<ParamsOf<'merge.create'>['lineage_ids']> {
    const out: NonNullable<ParamsOf<'merge.create'>['lineage_ids']> = {};
    for (const i of inputs) {
      const e = this.ensure(i.rec);
      if (isUuid(e.id)) out[i.value] = { id: e.id, name: e.name };
    }
    return out;
  }

  /** A merge made `r` from `inputs` (each with its value in the label column): sclab's record of it (merge_datasets:
   *  a merge_input per input, by its value, naming the input's entry: `mergeIds`). */
  merged(r: DsRecord, inputs: { rec: DsRecord; value: string }[], label: string): Promise<void> {
    return this.track(
      (async () => {
        const got = await this.read();
        let lin: LineageRecord;
        if (got) lin = got;
        else {
          lin = { ...placeholder(), activity: { type: 'merge', sclab_version: null }, derived_from: inputs.map((i) => ({ id: this.ensure(i.rec).id, content_signature: null, name: i.value, relation: 'merge_input' as const, steps: null, cells: { label, value: i.value, barcode: { suffix: `-${i.value}` } } })) };
        }
        // the cells each input gave (its value's count in the label column)
        const res = await runtime.backend.call('dataset_info.samples', { by: label, columns: [] }).catch(() => null);
        const inputCells: Record<string, number> = {};
        for (const p of lin.derived_from) {
          const n = res?.rows.find((x) => x.key === p.cells?.value)?.n;
          if (n != null && p.id) inputCells[p.id] = n;
        }
        const made = this.add({ ...this.blank(r, lin), events: [], ...(Object.keys(inputCells).length ? { inputCells } : {}) });
        r.entry = made.id;
      })(),
    );
  }

  /** A duplicate of `src`: one new entry derived from it ("processed", no steps), with its browser copy (`copy`: the
   *  copy's storage id; set at once, so a storage read under way doesn't take the copy for one with no entry). */
  duplicated(src: DsRecord, made: DsRecord, copy: string | null = null) {
    const e = this.ensure(src);
    // the copy is not the open dataset: its record made here, written into its data on its next load
    const lin = duplicateOf(e.lineage, e.name);
    const stored = copy && made.copy != null ? { id: copy, bytes: made.copy, saved_at: new Date().toISOString() } : null;
    const x = this.add({ ...this.blank(made, lin), copy: stored, loadSteps: e.history.length, info: e.info, history: e.history.map((h) => ({ ...h })), samples: e.samples, tables: e.tables.map((t) => ({ ...t })) });
    made.entry = x.id;
  }

  /** A library reference's name ('' none; set by the Datasets page's state). */
  refName: (id: string) => string = () => '';

  /** Info's reference by name, while the library has it. */
  private noteRef(x: DatasetEntry) {
    const id = typeof x.info?.reference === 'string' ? x.info.reference : '';
    const name = id ? this.refName(id) : '';
    if (name) x.refName = name;
  }

  /** The current dataset's info and samples as the Info editor last read them (set by the Datasets page's state). */
  snapshotInfo: () => { info?: Record<string, unknown> | null; samples?: DatasetEntry['samples']; checklist?: DatasetEntry['checklist'] } = () => ({});

  /** Opened now (from its browser copy or source). */
  entered(id: string) {
    this.update(id, { openedAt: Date.now(), copyLost: undefined, sourceMissing: undefined });
  }

  /** Its browser copy was deleted (Delete browser copy). */
  dropCopy(id: string) {
    this.update(id, { copy: null, copyLost: undefined });
  }

  renamed(r: DsRecord) {
    const e = this.of(r);
    if (e && e.name !== r.name) this.update(e.id, { name: r.name });
  }

  rename(id: string, name: string) {
    this.update(id, { name });
  }

  remove(id: string) {
    this.list = this.list.filter((e) => e.id !== id);
    this.save();
  }

  /** Its info, edited on the Info tab while not open: kept here and written into the dataset on its next load. */
  setInfo(id: string, patch: Record<string, unknown>, edited = true) {
    this.update(id, (x) => {
      const info = { ...(x.info ?? {}) };
      for (const [k, v] of Object.entries(patch)) {
        if (v == null || v === '') delete info[k];
        else info[k] = v;
      }
      x.info = info;
      this.noteRef(x);
      if (edited) x.infoEdits = { ...(x.infoEdits ?? {}), ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === '' ? null : v])) };
    });
  }

  /** The info edited while not open, written into the dataset now open (`restore`: the dataset_info step); kept until
   *  that worked. */
  async applyEdits(id: string, restore: Restore): Promise<void> {
    const edits = this.get(id)?.infoEdits;
    if (!edits || !Object.keys(edits).length) return;
    const n = await restore($state.snapshot(edits) as Record<string, unknown>).catch(() => false as const);
    if (n !== false) this.update(id, (x) => void (x.infoEdits = undefined));
  }

  /** Copy this entry's info to its raw source (Update source) / remember that it differs on purpose (Keep). */
  setKept(id: string, key: string | null) {
    this.update(id, { infoKept: key });
  }

  addTable(id: string, t: EntryTable) {
    this.update(id, (x) => {
      x.tables = [...x.tables.filter((y) => y.path !== t.path), t];
    });
  }

  setPending(id: string, p: PendingColumns | null, path: string) {
    this.update(id, (x) => {
      x.pending = [...x.pending.filter((y) => y.path !== path), ...(p && p.columns.length ? [p] : [])];
    });
  }

  /** The stored copies now in storage: copies stored before records (or whose entry went) become Stored entries; an
   *  entry whose copy is gone is marked (except `keep`: the session's current dataset, in memory). A copy is matched by
   *  its id and its place: both places may hold a copy of one id (Copy), each its own entry. An entry whose copy left
   *  its place for the other one (a move) follows it there when no entry has it; "changed outside sclab" follows the
   *  listing. `folder`: the connected folder's key, name and whether it was read; an entry of another folder, or of this one
   *  while it can't be read, is left as it is. */
  syncCopies(copies: StoredCopy[], keep: (copyId: string, place: 'browser' | 'folder') => boolean = () => false, folder: { key: string; read: boolean; name?: string } = { key: '', read: false }) {
    const placeOf = (c: { place?: 'folder' }) => (c.place === 'folder' ? 'folder' : 'browser');
    // no folder (Stop using while it was read): its copies aren't listed under an empty key
    if (!folder.key) copies = copies.filter((c) => c.place !== 'folder');
    const keyOf = (place: string, id: string) => `${place}:${id}`;
    const byKey = new Map(copies.map((c) => [keyOf(placeOf(c), c.id), c]));
    // an entry of another folder: not this folder's copies
    const ours = (e: DatasetEntry) => !!e.copy && (e.copy.place !== 'folder' || e.copy.folder === folder.key);
    // dropped files' entries of this folder without their origin yet (recorded before it was kept)
    let changed = false;
    for (const e of this.list) {
      if (!folder.name || e.addedOutside || !e.copy?.adopted || e.copy.folder !== folder.key) continue;
      e.addedOutside = folder.name.slice(0, 200);
      changed = true;
    }
    const claimed = new Set<string>();
    for (const e of this.list) if (ours(e) && byKey.has(keyOf(placeOf(e.copy!), e.copy!.id))) claimed.add(keyOf(placeOf(e.copy!), e.copy!.id));
    // moved: its copy now in the other place, which no entry has
    const moved = new Map<string, string>();
    for (const e of this.list) {
      if (!ours(e)) continue;
      const here = placeOf(e.copy!);
      if (byKey.has(keyOf(here, e.copy!.id)) || (here === 'folder' && !folder.read)) continue;
      const other = keyOf(here === 'folder' ? 'browser' : 'folder', e.copy!.id);
      if (byKey.has(other) && !claimed.has(other)) {
        claimed.add(other);
        moved.set(e.id, other);
      }
    }
    // their data not read: a placeholder record each, the data's own on the next load
    const rest = copies.filter((c) => !claimed.has(keyOf(placeOf(c), c.id)));
    const added = migrateCopies(this.list, rest, (c) => placeholder(c.source?.label ?? null), folder.key, folder.name);
    changed ||= added.length > 0;
    const next = [...this.list, ...added].map((e) => {
      if (!e.copy || !ours(e)) return e;
      const c = byKey.get(moved.get(e.id) ?? keyOf(placeOf(e.copy), e.copy.id));
      // a folder's copy not read now (no access): nothing learned
      if (!c && placeOf(e.copy) === 'folder' && !folder.read) return e;
      if (!c && !keep(e.copy.id, placeOf(e.copy)) && !e.copyLost) {
        changed = true;
        return { ...e, copyLost: true };
      }
      if (!c) return e;
      const place = c.place === 'folder' ? { place: 'folder' as const, folder: folder.key, ...(c.changed ? { changed: true as const } : {}), ...(c.adopted ? { adopted: true as const } : {}) } : {};
      const copy = { id: e.copy.id, bytes: c.bytes, saved_at: e.copy.saved_at, ...place };
      if (e.copyLost || JSON.stringify(copy) !== JSON.stringify(e.copy)) {
        changed = true;
        return { ...e, copy, copyLost: undefined };
      }
      return e;
    });
    if (changed) {
      this.list = next;
      this.save();
    }
  }

  /** Import records (Replace / Skip existing). */
  import(incoming: DatasetEntry[], mode: 'replace' | 'skip') {
    const m = mergeRecords(this.list, incoming, mode);
    this.list = m.list;
    this.save();
    return m;
  }

  /** The current dataset's step ended: nothing to do until it leaves (the signature is read then). */
  get busy(): boolean {
    return this.work.size > 0 || steps.busy;
  }
}

export const records = new Records();
