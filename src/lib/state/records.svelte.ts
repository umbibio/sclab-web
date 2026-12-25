// The records store (docs/contracts/datasets-page.md): every dataset the app knows, kept in this browser across
// sessions (localStorage "sclab.datasetRecords"), one entry per list row (storage/records.ts). The session's datasets
// (state/datasets.svelte.ts) link to their entry (`DsRecord.entry`) and report here what happens to them: opened (a raw
// file known by its exact hash, a re-saved one by its content signature), left (shape, History, info, samples,
// signature), a browser copy written, saved (under the same name: the same entry; under a new one: a new entry), merged,
// duplicated, split, renamed, removed. The lineage record of each entry is built by the stand-in module (src/lib/lineage.ts).
import type { DsRecord } from './datasets.svelte';
import type { HistoryEntry, LineageSignature } from '../backend';
import { contentChanged, fileHashes, mintId, onLoad, merged as mergedLineage, rawSignatures, saveAs as saveAsLineage, type LineageCells, type LineageRecord } from '../lineage';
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

const INFO_STEP = 'dataset_info';
const INFO_LABEL = 'Edit Dataset Info';
const done = (h: HistoryEntry[] | undefined) => (h ?? []).filter((e) => !e.status || e.status === 'success');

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

  save() {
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
    return this.blank(r, { ...onLoad(null, null), id: `session:${r.id}` });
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
    const made = this.add(this.blank(r, onLoad(null, null)));
    r.entry = made.id;
    return made;
  }

  /** The session's datasets linked to an entry other than `r`. */
  private linkedElsewhere: (id: string, r: DsRecord) => boolean = () => false;
  setLinked(fn: (id: string, r: DsRecord) => boolean) {
    this.linkedElsewhere = fn;
  }

  private signature(): Promise<LineageSignature | null> {
    return runtime.backend.call('lineage.signature', {}).catch(() => null);
  }

  // ---------------------------------------------------------------- hooks from the session

  /** A dataset was opened from a source (the picker; a Not loaded row read again): its raw file's hash and the content
   *  signature find its entry: the same file (exact hash), or a re-saved one (signature of a raw entry): "Recognized
   *  pbmc_10k_v3.h5ad · opened Dec 20 as pbmc_raw.h5ad · info restored"; else a new entry. `rename`: give the session
   *  dataset the entry's name. Returns once known (work tracked for tests). */
  opened(r: DsRecord, hooks: { rename: (name: string) => void; restoreInfo: Restore }): Promise<void> {
    return this.track(this.identify(r, hooks));
  }

  private async identify(r: DsRecord, hooks: { rename: (name: string) => void; restoreInfo: Restore }) {
    const src = r.source;
    const file = src?.kind === 'file' ? src.file : null;
    const summary = dataset.summary;
    const [sha, sig] = await Promise.all([
      file ? runtime.backend.call('file.sha256', { file }).then((x) => x.sha256, () => null) : Promise.resolve(null),
      this.signature(),
    ]);
    const fileName = file?.name ?? (src ? (entrySource(src)?.label ?? '') : '');
    const free = (e: DatasetEntry) => !this.linkedElsewhere(e.id, r);
    let e = r.entry ? this.get(r.entry) : undefined;
    let recognized: DatasetEntry | undefined;
    // the same file (exact hash) after a reload: its entry, as a re-saved one
    if (!e && sha) recognized = e = this.list.find((x) => free(x) && fileHashes(x.lineage).includes(sha));
    if (!e && sig) {
      recognized = this.list.find((x) => free(x) && x.raw && rawSignatures(x.lineage).includes(sig.content_signature));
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
      this.update(e.id, (x) => {
        x.source = entrySource(src) ?? x.source;
        x.openedAt = Date.now();
        x.shape = summary ? [summary.n_obs, summary.n_vars] : x.shape;
        x.copyLost = undefined;
        x.sourceMissing = undefined;
        if (recognized && sha && !fileHashes(x.lineage).includes(sha) && x.lineage.sources[0]) x.lineage = { ...x.lineage, sources: [{ ...x.lineage.sources[0] }, { ...x.lineage.sources[0], id: `urn:sha256:${sha}`, file_sha256: sha, file_name: fileName, size: file?.size ?? null }] };
        x.events = [...x.events, recognized ? { ...event, details: T.recognizedHist(fileName, n, prevName) } : event];
      });
      if (r.name !== prevName) hooks.rename(prevName);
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
        toasts.push('success', file ? T.loadedLinked(prevName, fileName) : T.loaded(prevName));
      }
      return;
    }
    const raw = !!src && done(summary?.history).length === 0;
    const lineage = onLoad(src ? { file_sha256: sha, file_name: fileName, size: file?.size ?? (src.kind === 'server' ? src.bytes : null) } : null, sig);
    const made = this.add({ ...this.blank(r, lineage, raw), events: [event], loadSteps: done(summary?.history).length });
    r.entry = made.id;
  }

  /** `r` (opened now, no browser copy of its own) linked to `e`: when `e`'s browser copy holds the same data, give or
   *  take Edit Dataset Info steps (its info is restored from the entry), `r` writes to that copy, so Unload replaces it
   *  (one Stored row) instead of writing a second one beside it. A copy with other steps is left alone (the next
   *  Unload's copy is a new one; the old one stays, as its own row). */
  private adoptCopy(r: DsRecord, e: DatasetEntry) {
    if (!e.copy || e.copyLost || r.copy != null || r.copyKey) return;
    const n = done(dataset.summary?.history).length;
    const info = [INFO_STEP, INFO_LABEL, this.label({ step: INFO_STEP } as HistoryEntry)];
    if (e.history.length < n || !e.history.slice(n).every((h) => info.includes(h.label))) return;
    r.copyKey = e.copy.id;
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
    if (!s || s.lazy) return Promise.resolve();
    return this.track(
      this.signature().then((sig) => {
        if (!sig) return;
        const last = done(s.history).at(-1);
        this.update(e.id, (x) => (x.lineage = contentChanged(x.lineage, sig)));
      }),
    );
  }

  /** Its browser copy was written (or is gone: null). */
  copySaved(r: DsRecord, copy: { id: string; bytes: number } | null) {
    const e = this.ensure(r);
    this.update(e.id, { copy: copy ? { ...copy, saved_at: new Date().toISOString() } : null, copyLost: undefined });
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
        const sig = await this.signature();
        const s = dataset.summary;
        const total = done(s?.history).length;
        const lin = saveAsLineage(e.lineage, e.name, sig, { from: Math.min(e.loadSteps ?? 0, total), to: total });
        const made = this.add({ ...this.blank(r, lin), name, source: null, events: [], info: e.info, loadSteps: total, tables: e.tables.map((t) => ({ ...t })) });
        // the old entry keeps its record; the data (and browser copy) go with the session dataset
        this.update(e.id, { copy: null });
        r.entry = made.id;
        if (made.name !== r.name) rename(made.name);
        await this.captured(r);
        if (r.copy != null) this.update(made.id, { copy: { id: e.copy?.id ?? '', bytes: r.copy, saved_at: e.copy?.saved_at ?? new Date().toISOString() } });
      })(),
    );
  }

  /** A merge made `r` from `inputs` (each with its value in the label column). */
  merged(r: DsRecord, inputs: { rec: DsRecord; value: string }[], label: string): Promise<void> {
    return this.track(
      (async () => {
        const sig = await this.signature();
        const lin = mergedLineage(
          inputs.map((i) => ({ rec: this.ensure(i.rec).lineage, name: i.rec.name, cells: { label, value: i.value, barcode: { suffix: `-${i.value}` } } as LineageCells })),
          sig,
        );
        // the cells each input gave (its value's count in the label column)
        const got = await runtime.backend.call('dataset_info.samples', { by: label, columns: [] }).catch(() => null);
        const inputCells: Record<string, number> = {};
        inputs.forEach((i, k) => {
          const n = got?.rows.find((x) => x.key === i.value)?.n;
          if (n != null) inputCells[lin.derived_from[k].id] = n;
        });
        const made = this.add({ ...this.blank(r, lin), events: [], ...(Object.keys(inputCells).length ? { inputCells } : {}) });
        r.entry = made.id;
      })(),
    );
  }

  /** A duplicate of `src`: one new entry derived from it ("processed", no steps), with its browser copy (`copy`: the
   *  copy's storage id; set at once, so a storage read under way doesn't take the copy for one with no entry). */
  duplicated(src: DsRecord, made: DsRecord, copy: string | null = null) {
    const e = this.ensure(src);
    const lin = saveAsLineage(e.lineage, e.name, null, { from: e.history.length, to: e.history.length });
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
   *  entry whose copy is gone is marked (except `keep`: the session's current dataset, in memory). */
  syncCopies(copies: StoredCopy[], keep: (copyId: string) => boolean = () => false) {
    const added = migrateCopies(this.list, copies, (c) => ({ ...onLoad(c.source ? { file_sha256: null, file_name: c.source.label, size: null } : null, null), id: mintId() }));
    let changed = added.length > 0;
    const ids = new Set(copies.map((c) => c.id));
    const next = [...this.list, ...added].map((e) => {
      if (!e.copy) return e;
      const there = ids.has(e.copy.id);
      if (!there && !keep(e.copy.id) && !e.copyLost) {
        changed = true;
        return { ...e, copyLost: true };
      }
      if (there && e.copyLost) {
        changed = true;
        return { ...e, copyLost: undefined };
      }
      const c = copies.find((x) => x.id === e.copy!.id);
      if (c && c.bytes !== e.copy.bytes) {
        changed = true;
        return { ...e, copy: { ...e.copy, bytes: c.bytes } };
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
