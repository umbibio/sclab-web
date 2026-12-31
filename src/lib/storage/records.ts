// The Datasets page's records (docs/contracts/datasets-page.md): one entry per dataset the app knows, kept in this
// browser across sessions (state/records.svelte.ts persists them), with what the page shows of a dataset that is not
// open: its name, source, shape, info, History, samples, browser copy, lineage (src/lib/lineage.ts) and attachable
// tables. Pure: the shapes, the source labels (never a full URL with a query, a key or a token), the list's sections,
// lineage lines, chain and tree, the "differs from the raw source" check, records export / import (secrets dropped),
// the migration of browser copies stored before records, and the page's words (Mockups, verbatim).
import type { DatasetSource } from '../backend';
import { csvSafe } from '../csvSafe';
import { parseLineage, type LineageRecord } from '../lineage';
import type { StoredCopy } from './copies';
import { formatOf, objectUrl, type S3Location } from './s3';
import { checkRef, type LocalRef } from './localFolders';

export const RECORDS_FILE = 'sclab-records.json';
export const RECORDS_FORMAT = 'sclab-records/1';

/** Where an entry reads from again. `label`: shown; `path` / `where`: a server file's; `url`: a plain public URL
 *  (no query, no credentials), kept only so "source available" can load it again; `format: 'zarr'`: that URL is a Zarr
 *  store whatever its name (read again as one). */
export interface EntrySource {
  kind: 'file' | 'dir' | 'mtx' | 'url' | 's3' | 'server';
  label: string;
  path?: string;
  where?: string;
  url?: string;
  bytes?: number | null;
  format?: 'zarr';
  /** a file, Zarr store or 10x mtx set opened from a folder added on This computer: the folder's id and the path
   *  inside it (storage/localFolders.ts). This browser's only: never in a records export or a session's synced part. */
  local?: LocalRef;
}

/** What a read of an entry's source gives, noted when the dataset was opened from it: the History rows the file itself
 *  carries (`hist`; the app's steps come after), the barcode cap it was read with and the shape it gave. A dataset loaded
 *  from its stored copy, or adopted from a kernel, takes them back with the source (Start over, Stop's and Restore's
 *  reopen replay what came after `hist`). */
export interface SourceRead {
  hist: number;
  cap: number | null;
  shape: [number, number] | null;
}

export interface HistoryBrief {
  /** ISO 8601 ('' unknown) */
  time: string;
  /** the step's label as History shows it */
  label: string;
  details: string;
}

export interface SampleBrief {
  id: string;
  strain: string;
  cells: number;
}

/** A cell table known to fit this dataset: a library table (`path`, Attach Metadata's), attached to it or to a
 *  relative (`attached`: when, ISO; `on`: the entry it was attached to). Match figures when last computed. */
export interface EntryTable {
  path: string;
  name: string;
  attached?: string;
  on?: string;
  match?: { matched: number; total: number; fresh: number } | null;
  /** its columns as last read against this dataset (the picker of a dataset not open shows them) */
  cols?: import('../backend').TableColumns;
}

/** Columns chosen before the dataset is open (Add on open): attached on Load, one Attach Metadata step per table. */
export interface PendingColumns {
  path: string;
  name: string;
  columns: string[];
  replace: string[];
}

/** One species of a sample, with its strain (Samples tab). */
export interface SampleSpecies {
  species: string;
  strain?: string;
}

/** sampleSpecies as stored (an older record: sample → one organism id). */
function readSampleSpecies(m: Record<string, unknown>): Record<string, SampleSpecies[]> {
  const out: Record<string, SampleSpecies[]> = {};
  for (const [k, v] of Object.entries(m)) {
    if (typeof v === 'string') out[k] = v ? [{ species: v }] : [];
    else if (Array.isArray(v)) out[k] = v.filter((x) => x && typeof x.species === 'string').map((x) => ({ species: String(x.species), ...(x.strain ? { strain: String(x.strain) } : {}) }));
  }
  return out;
}

export interface DatasetEntry {
  v: 1;
  /** the lineage record's id */
  id: string;
  name: string;
  /** a raw source: read from a file with no History yet (the file as first opened) */
  raw: boolean;
  source: EntrySource | null;
  /** how a read of `source` went (absent: not known, an entry from before: its source is not read again after a reload) */
  sourceRead?: SourceRead;
  shape: [number, number] | null;
  /** size in memory when last measured */
  bytes: number | null;
  /** its stored copy: browser storage (OPFS sclab-datasets/<id>.h5ad) or, `place: 'folder'`, the folder whose marker
   *  says `folder` (storage/place.ts); `changed`: the folder's file differs from its record */
  copy: { id: string; bytes: number; saved_at: string; place?: 'folder'; folder?: string; changed?: true; adopted?: true } | null;
  /** the copy was there and is gone */
  copyLost?: boolean;
  /** its source file can't be read any more */
  sourceMissing?: boolean;
  /** it was first seen as a file dropped by hand into this folder (its name then): its Source while it has none of its
   *  own, wherever its copy goes */
  addedOutside?: string;
  /** ms since epoch */
  openedAt: number;
  lineage: LineageRecord;
  /** its own copy of the dataset info (sclab dataset_info keys) */
  info: Record<string, unknown> | null;
  /** fields edited here while not open (null: removed): written into the dataset on its next load */
  infoEdits?: Record<string, unknown>;
  /** "Keep" on Differs from the raw source: the source's info key it was kept against */
  infoKept?: string | null;
  /** data steps its data had when this entry began (a load, Save as): Save as counts the steps since */
  loadSteps?: number;
  /** History (data steps) when last open, and the app's own events (Open, recognized, Split) */
  history: HistoryBrief[];
  events: HistoryBrief[];
  samples: { col: string | null; rows: SampleBrief[] } | null;
  tables: EntryTable[];
  pending: PendingColumns[];
  /** each sample's species and strains, set in the Samples tab (sample key → its species, each with an optional strain;
   *  a sample not here has every species in Info, no strain). Kept here: sclab has no per-sample species field; the
   *  strains also go into obs `strain` when every sample has at most one. */
  sampleSpecies?: Record<string, SampleSpecies[]>;
  /** a merge: the cells each input gave (by the input's entry id) */
  inputCells?: Record<string, number>;
  /** Info's reference by name, as the library named it when last seen ("GRCh38 · Ensembl 110"): shown when the
   *  library no longer has it */
  refName?: string;
  /** the publish checklist as last read (Info shows it while not open) */
  checklist?: import('../datasetInfo').CheckItem[];
  /** steps since its stored copy (docs/contracts/sessions.md): the History entries its copy lacks and the sclab that
   *  recorded them; a Resume or a Load offers to replay them. Cleared when a copy is written. (`pending` is Add on
   *  open's columns.) */
  pendingSteps?: { steps: import('../backend').HistoryEntry[]; sclab: string; from?: 'copy' | 'source' };
  /** the steps its stored copy holds since the source was read (each copy written adds the steps then pending): with
   *  the pending ones, the recipe from the source when the copy is lost ("Opened from the source · 12 steps to
   *  replay"). Not in records exports. */
  sourceSteps?: { steps: import('../backend').HistoryEntry[]; sclab: string };
}

/** The longest folder name kept in `addedOutside` (a longer one read back is dropped). */
const FOLDER_NAME_MAX = 200;

// ------------------------------------------------------------------ sources

/** A source's label and what can be kept of it (no presigned URL, no query string, no key). */
export function entrySource(src: DatasetSource | null): EntrySource | null {
  if (!src) return null;
  const local = (src.kind === 'file' || src.kind === 'dir' || src.kind === 'mtx') && src.local ? checkRef(src.local) : null;
  const ref = local ? { local } : {};
  if (src.kind === 'file') return { kind: 'file', label: src.file.name, bytes: src.file.size, ...ref };
  if (src.kind === 'dir' || src.kind === 'mtx') {
    if (src.kind === 'mtx' && src.s3) return { kind: 's3', label: `s3://${src.s3.bucket}/${src.s3.prefix}${src.name}` };
    return { kind: src.kind, label: src.name, ...ref };
  }
  if (src.kind === 'server') return { kind: 'server', label: src.name, path: src.path, where: src.where, bytes: src.bytes };
  const plain = src.url.split(/[?#]/)[0];
  const name = src.name || plain.split('/').filter(Boolean).pop() || 'dataset';
  if (src.s3) return { kind: 's3', label: `s3://${src.s3.bucket}/${src.s3.prefix}${name}` };
  const withQuery = plain !== src.url;
  const zarr = src.format === 'zarr' ? { format: 'zarr' as const } : {};
  return { kind: 'url', label: name, ...(withQuery || /\/\/[^/]*@/.test(plain) ? {} : { url: plain, ...zarr }) };
}

/** A local file or folder: it can't be read again after the page closes. */
export const isLocalKind = (s: EntrySource | null) => !!s && (s.kind === 'file' || s.kind === 'dir' || (s.kind === 'mtx' && !s.where));

/** The muted line under a name: "pbmc-12k.h5ad · local file", "s3://lab-data/lung/x.h5ad", "Server · /data/x.h5ad". */
export function sourceLine(s: EntrySource | null): string {
  if (!s) return '';
  if (s.kind === 'file' || s.kind === 'dir' || s.kind === 'mtx') return `${s.label} · local file`;
  if (s.kind === 'server') return `Server · ${s.path?.startsWith('/') ? s.path : `/${s.path ?? s.label}`}`;
  return s.label;
}

/** Where restageSource looks: the host of the Jupyter server whose kernel is in use (null: the browser's Python), and
 *  the S3 connection of a bucket when exactly one is known here and can be read now (a session-only key not lost). */
export interface RestageHere {
  kernelHost: string | null;
  s3: (bucket: string) => Pick<S3Location, 'endpoint' | 'bucket' | 'style'> | null;
}

/** The source a dataset loaded from its stored copy, or adopted from a kernel, reads again (Start over, Stop's and
 *  Restore's reopen), when this backend can: a server file on the kernel of its own server, a plain URL, an S3 object
 *  (.h5ad, .h5) in a bucket connected here (an unsigned URL: the backend signs where it fetches). Never a file or
 *  folder of this computer (gone with the page; one from an added folder reads again by restageLocal), a server file
 *  in the browser or on another server, a 10x folder or Zarr in a bucket. null: none. */
export function restageSource(s: EntrySource | null, here: RestageHere): DatasetSource | null {
  if (!s) return null;
  if (s.kind === 'server') {
    const host = here.kernelHost;
    return host && s.where?.startsWith(`${host}/`) ? reloadSource(s) : null;
  }
  if (s.kind === 'url') return reloadSource(s);
  if (s.kind !== 's3') return null;
  const m = /^s3:\/\/([^/]+)\/(.+)$/.exec(s.label);
  if (!m) return null;
  const [, bucket, key] = m;
  const name = key.slice(key.lastIndexOf('/') + 1);
  const conn = here.s3(bucket);
  if (!conn || !name || !formatOf(name)) return null;
  const loc: S3Location = { endpoint: conn.endpoint, bucket: conn.bucket, style: conn.style, prefix: key.slice(0, key.length - name.length) };
  return { kind: 'url', url: objectUrl(loc, key), name, s3: loc };
}

/** The local reference a dataset from an added folder reads again by (Start over, Stop's and Restore's reopen, Open
 *  source again), where this backend can: in the browser any of its kinds; on a kernel a file (uploaded), never a Zarr
 *  store or a 10x mtx set. null: none. The folder itself is read by state/localFolders.svelte.ts. */
export function restageLocal(s: EntrySource | null, here: Pick<RestageHere, 'kernelHost'>): LocalRef | null {
  if (!s?.local || (s.kind !== 'file' && s.kind !== 'dir' && s.kind !== 'mtx')) return null;
  if (here.kernelHost && s.kind !== 'file') return null;
  return checkRef(s.local);
}

/** The DatasetSource an entry not in this session loads from again (a server file, a plain URL); null: none. */
export function reloadSource(s: EntrySource | null): DatasetSource | null {
  if (s?.kind === 'server' && s.path) return { kind: 'server', path: s.path, name: s.label, where: s.where ?? '', bytes: s.bytes ?? null };
  if (s?.kind === 'url' && s.url) return { kind: 'url', url: s.url, name: s.label, ...(s.format === 'zarr' ? { format: 'zarr' } : {}) };
  return null;
}

// ------------------------------------------------------------------ status and sections

export type EntryStatus = 'open' | 'stored' | 'available' | 's3' | 'copy-lost' | 'source-missing' | 'record';
export type Section = 'open' | 'stored' | 'notStored';

/** The list's sections partition the datasets: Open = loaded, Stored = a browser copy and not loaded, Not stored =
 *  the rest. */
export const sectionOf = (s: EntryStatus): Section => (s === 'open' ? 'open' : s === 'stored' ? 'stored' : 'notStored');

/** A row's tags, as the board shows them (`short`: the list's cell, the full label its tooltip). */
export function statusTags(s: EntryStatus, unsaved: boolean): { label: string; short: string; kind: 'open' | 'unsaved' | 'stored' | 'muted' | 'warn' }[] {
  const T = DSP_TEXT;
  const tag = (label: string, kind: 'open' | 'unsaved' | 'stored' | 'muted' | 'warn', short = label) => ({ label, short, kind });
  if (s === 'open') return [tag(T.open, 'open'), ...(unsaved ? [tag(T.unsaved, 'unsaved')] : [])];
  if (s === 'stored') return [tag(T.stored, 'stored')];
  if (s === 'available') return [tag(T.available, 'muted', T.availableCell)];
  if (s === 's3') return [tag(T.availableS3, 'muted', T.availableS3Cell)];
  if (s === 'record') return [tag(T.recordOnly, 'muted')];
  return [tag(s === 'copy-lost' ? T.copyLost : T.sourceMissing, 'warn')];
}

// ------------------------------------------------------------------ lineage views

const byId = (list: DatasetEntry[], id: string) => list.find((e) => e.id === id);
/** The History entries a "processed" entry names (sclab's save_as steps: from and to both included). */
const stepCount = (p: DatasetEntry['lineage']['derived_from'][number]) => (p.steps ? Math.max(0, p.steps.to - p.steps.from + 1) : 0);

/** The muted line under a name: "from pbmc_raw.h5ad · 6 steps", "merged · 3 datasets", "split from lab-pool". */
export function lineageLine(e: DatasetEntry, list: DatasetEntry[]): string {
  const d = e.lineage.derived_from;
  if (!d.length) return '';
  if (d[0].relation === 'merge_input') return DSP_TEXT.mergedN(d.length);
  const p = byId(list, d[0].id);
  const name = p?.name ?? d[0].name ?? '';
  if (d[0].relation === 'split_of') return DSP_TEXT.splitFrom(name);
  const n = stepCount(d[0]);
  return DSP_TEXT.fromSteps(name, n);
}

export interface ChainNode {
  id: string;
  name: string;
  note: string;
  /** listed: a link; else plain text with "not in the list" */
  listed: boolean;
  cur: boolean;
}

/** A dataset's note in the chain: "(raw)", "(processed · 6 steps)", "(merged · 3 datasets)", "(split)". */
function chainNote(e: DatasetEntry | undefined, list: DatasetEntry[], forKid = false): string {
  if (!e) return '';
  const d = e.lineage.derived_from;
  if (e.raw && !d.length) return 'raw';
  if (!d.length) return '';
  if (d[0].relation === 'merge_input') return forKid ? DSP_TEXT.mergedWith(d.length - 1) : DSP_TEXT.mergedN(d.length);
  if (d[0].relation === 'split_of') return 'split';
  const n = stepCount(d[0]);
  return n ? `processed · ${n} ${n === 1 ? 'step' : 'steps'}` : 'processed';
}

const node = (list: DatasetEntry[], id: string, name: string | null, cur: string): ChainNode => {
  const e = byId(list, id);
  return { id, name: e?.name ?? name ?? '', note: '', listed: !!e, cur: id === cur };
};

/** The entries made from `id` (processed, merged, split). */
export const childrenOf = (list: DatasetEntry[], id: string) => list.filter((e) => e.lineage.derived_from.some((p) => p.id === id));

/** The chain (Summary › Lineage): the parents up to the raw source or a merge (a merge's inputs share one step), then
 *  the dataset, then its direct children. Each step: its nodes. Empty: no related datasets. */
export function chainOf(e: DatasetEntry, list: DatasetEntry[]): ChainNode[][] {
  const up: ChainNode[][] = [];
  let at: DatasetEntry | undefined = e;
  const seen = new Set([e.id]);
  while (at) {
    const d: DatasetEntry['lineage']['derived_from'] = at.lineage.derived_from;
    if (!d.length) break;
    if (d[0].relation === 'merge_input') {
      up.unshift(d.map((p) => ({ ...node(list, p.id, p.name, e.id), note: chainNote(byId(list, p.id), list) })));
      break;
    }
    const p = byId(list, d[0].id);
    if (seen.has(d[0].id)) break;
    seen.add(d[0].id);
    up.unshift([{ ...node(list, d[0].id, d[0].name, e.id), note: chainNote(p, list) }]);
    at = p;
  }
  const self: ChainNode = { ...node(list, e.id, e.name, e.id), note: chainNote(e, list) };
  const kids = childrenOf(list, e.id);
  const down = kids.map((k) => [{ ...node(list, k.id, k.name, e.id), note: chainNote(k, list, true) }]);
  if (!up.length && !down.length) return [];
  // the children share one step
  return [...up, [self], ...(down.length ? [down.flat()] : [])];
}

export interface TreeNode extends ChainNode {
  depth: number;
}

/** The whole family (Show all): roots first, each child indented under its first parent; a merge's other inputs are
 *  roots with "input of <merge>". */
export function treeOf(e: DatasetEntry, list: DatasetEntry[]): TreeNode[] {
  // the family: everything reachable through parent and child links
  const fam = new Set<string>([e.id]);
  const queue = [e.id];
  while (queue.length) {
    const id = queue.shift()!;
    const x = byId(list, id);
    const links = [...(x?.lineage.derived_from.map((p) => p.id) ?? []), ...childrenOf(list, id).map((k) => k.id)];
    for (const l of links) if (l && !fam.has(l) && byId(list, l)) (fam.add(l), queue.push(l));
  }
  const members = list.filter((x) => fam.has(x.id));
  const firstParent = (x: DatasetEntry) => x.lineage.derived_from.find((p) => fam.has(p.id))?.id ?? null;
  const out: TreeNode[] = [];
  const walk = (x: DatasetEntry, depth: number, note?: string) => {
    out.push({ id: x.id, name: x.name, note: note ?? chainNote(x, list, true), listed: true, cur: x.id === e.id, depth });
    for (const k of members.filter((m) => firstParent(m) === x.id)) walk(k, depth + 1);
  };
  const roots = members.filter((m) => !firstParent(m));
  const inputsOf = new Map<string, string>();
  for (const m of members) for (const p of m.lineage.derived_from.slice(1)) if (p.relation === 'merge_input') inputsOf.set(p.id, m.name);
  for (const r of roots.filter((r) => !inputsOf.has(r.id))) walk(r, 0);
  for (const r of roots.filter((r) => inputsOf.has(r.id))) out.push({ id: r.id, name: r.name, note: DSP_TEXT.inputOf(inputsOf.get(r.id)!), listed: true, cur: r.id === e.id, depth: 0 });
  return out;
}

// ------------------------------------------------------------------ info vs the raw source

/** The info keys compared with the raw source's record (not species or reference). */
export const DESCRIPTION_KEYS = ['title', 'description', 'tissue', 'assay', 'suspension_type', 'donor_id', 'development_stage'] as const;

/** The raw source an entry was made from (following "processed" links); null: none, or it is one itself. */
export function rawSourceOf(e: DatasetEntry, list: DatasetEntry[]): DatasetEntry | null {
  let at: DatasetEntry | undefined = e;
  const seen = new Set<string>();
  while (at && !seen.has(at.id)) {
    seen.add(at.id);
    const p: DatasetEntry['lineage']['derived_from'][number] | undefined = at.lineage.derived_from[0];
    if (!p || p.relation !== 'processed') return null;
    at = byId(list, p.id);
    if (at?.raw && !at.lineage.derived_from.length) return at;
  }
  return null;
}

const infoText = (v: unknown) => (v == null ? '' : typeof v === 'string' ? v.trim() : JSON.stringify(v));
/** The compared part of an info, as one key ("Keep" remembers it). */
export const infoKey = (info: Record<string, unknown> | null) => JSON.stringify(DESCRIPTION_KEYS.map((k) => infoText(info?.[k])));

/** "Differs from the raw source": the description differs from the raw record's, and was not kept against it. */
export function differsFromRaw(e: DatasetEntry, list: DatasetEntry[]): DatasetEntry | null {
  const raw = rawSourceOf(e, list);
  if (!raw || !e.info) return null;
  const a = infoKey(e.info);
  const b = infoKey(raw.info);
  if (a === b || e.infoKept === b) return null;
  return raw;
}

/** The part of a dataset info that can be written back (sclab's dataset_info step): an obs column's summary
 *  ({values, n_values, missing}, as dataset_info.get reads a column) is not a value. */
export function writableInfo(info: Record<string, unknown>): Record<string, unknown> {
  const summary = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v) && 'n_values' in (v as object);
  return Object.fromEntries(Object.entries(info).filter(([, v]) => !summary(v)));
}

// ------------------------------------------------------------------ export / import

const SECRET_KEY = /^(secret|secret_?key|secret_?access_?key|session_?token|token|access_?token|password|passwd|access_?key(_?id)?|authorization|credentials?|presigned(_?url)?|signed_?url)$/i;
const SIGNED = /[?&](x-amz-[a-z-]+|signature|awsaccesskeyid|sig|se|sp|sv|token|expires)=/i;

/** A deep copy without secrets: keys that name a secret are dropped, URLs lose their query string and user info. */
export function scrub<T>(x: T): T {
  if (Array.isArray(x)) return x.map((v) => scrub(v)) as T;
  if (x && typeof x === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) if (!SECRET_KEY.test(k)) out[k] = scrub(v);
    return out as T;
  }
  if (typeof x === 'string' && /^[a-z][a-z0-9+.-]*:\/\//i.test(x)) {
    const plain = x.replace(/\/\/[^/@]*@/, '//');
    return (SIGNED.test(plain) || plain.includes('?') ? plain.split(/[?#]/)[0] : plain) as T;
  }
  return x;
}

/** sclab-records.json: every entry (a browser copy's place is left out: it is this browser's). */
export function exportRecords(list: DatasetEntry[], at = new Date()): string {
  // a local reference is this browser's (a folder on this computer): never exported
  const records = list.map((e) => scrub({ ...e, source: e.source ? withoutLocal(e.source) : null, copy: null, copyLost: undefined, pendingSteps: undefined, sourceSteps: undefined }));
  return JSON.stringify({ format: RECORDS_FORMAT, exported: at.toISOString(), records }, null, 1);
}

/** A source without its local reference (what leaves this browser). */
export function withoutLocal(s: EntrySource): EntrySource {
  if (!('local' in s)) return s;
  const { local: _local, ...rest } = s;
  return rest;
}

/** A stored source, scrubbed, its local reference checked (dropped when malformed). */
function readEntrySource(x: unknown): EntrySource | null {
  if (!x || typeof x !== 'object') return null;
  const s = scrub(withoutLocal(x as EntrySource));
  const local = checkRef((x as EntrySource).local);
  return local && (s.kind === 'file' || s.kind === 'dir' || s.kind === 'mtx') ? { ...s, local } : s;
}

/** A stored SourceRead, checked; null when malformed. */
function readSourceRead(x: unknown): SourceRead | null {
  const r = x as SourceRead | null | undefined;
  if (!r || typeof r !== 'object' || !Number.isInteger(r.hist) || r.hist < 0) return null;
  const cap = typeof r.cap === 'number' && r.cap > 0 ? r.cap : null;
  const shape: [number, number] | null = Array.isArray(r.shape) && r.shape.length === 2 && r.shape.every((v) => Number.isInteger(v) && v >= 0) ? [r.shape[0], r.shape[1]] : null;
  return { hist: r.hist, cap, shape };
}

/** One entry read back; null: not one this version reads. */
export function readEntry(x: unknown): DatasetEntry | null {
  const e = x as DatasetEntry;
  if (!e || typeof e !== 'object' || typeof e.name !== 'string') return null;
  const lineage = parseLineage(e.lineage);
  if (!lineage) return null;
  const read = readSourceRead(e.sourceRead);
  return {
    v: 1,
    id: lineage.id,
    name: e.name,
    raw: !!e.raw,
    source: readEntrySource(e.source),
    ...(read ? { sourceRead: read } : {}),
    shape: Array.isArray(e.shape) && e.shape.length === 2 ? [Number(e.shape[0]), Number(e.shape[1])] : null,
    bytes: typeof e.bytes === 'number' ? e.bytes : null,
    copy: e.copy && typeof e.copy.id === 'string' ? e.copy : null,
    ...(e.copyLost ? { copyLost: true } : {}),
    ...(e.sourceMissing ? { sourceMissing: true } : {}),
    ...(typeof e.addedOutside === 'string' && e.addedOutside && e.addedOutside.length <= FOLDER_NAME_MAX ? { addedOutside: e.addedOutside } : {}),
    openedAt: Number(e.openedAt) || 0,
    lineage,
    info: e.info && typeof e.info === 'object' ? e.info : null,
    ...(e.infoEdits && typeof e.infoEdits === 'object' ? { infoEdits: e.infoEdits } : (e as { infoEdited?: boolean }).infoEdited && e.info ? { infoEdits: writableInfo(e.info) } : {}),
    ...(typeof e.infoKept === 'string' ? { infoKept: e.infoKept } : {}),
    ...(typeof e.loadSteps === 'number' ? { loadSteps: e.loadSteps } : {}),
    history: Array.isArray(e.history) ? e.history : [],
    events: Array.isArray(e.events) ? e.events : [],
    samples: e.samples && Array.isArray(e.samples.rows) ? e.samples : null,
    tables: Array.isArray(e.tables) ? e.tables : [],
    pending: Array.isArray(e.pending) ? e.pending : [],
    ...(e.inputCells && typeof e.inputCells === 'object' ? { inputCells: e.inputCells } : {}),
    ...(typeof e.refName === 'string' && e.refName ? { refName: e.refName } : {}),
    ...(e.sampleSpecies && typeof e.sampleSpecies === 'object' ? { sampleSpecies: readSampleSpecies(e.sampleSpecies as Record<string, unknown>) } : {}),
    ...(Array.isArray(e.checklist) ? { checklist: e.checklist } : {}),
    ...(e.pendingSteps && Array.isArray(e.pendingSteps.steps) && e.pendingSteps.steps.length ? { pendingSteps: { steps: scrub(e.pendingSteps.steps), sclab: typeof e.pendingSteps.sclab === 'string' ? e.pendingSteps.sclab : '', ...(e.pendingSteps.from === 'source' || e.pendingSteps.from === 'copy' ? { from: e.pendingSteps.from } : {}) } } : {}),
    ...(e.sourceSteps && Array.isArray(e.sourceSteps.steps) && e.sourceSteps.steps.length ? { sourceSteps: { steps: scrub(e.sourceSteps.steps), sclab: typeof e.sourceSteps.sclab === 'string' ? e.sourceSteps.sclab : '' } } : {}),
  };
}

/** A records file read: its entries and how many are here already. Throws on a file that is not one. */
export function parseRecords(text: string, here: DatasetEntry[]): { records: DatasetEntry[]; existing: number } {
  let doc: { format?: string; records?: unknown[] } | null;
  try {
    doc = JSON.parse(text) as { format?: string; records?: unknown[] } | null;
  } catch {
    doc = null;
  }
  if (doc?.format !== RECORDS_FORMAT || !Array.isArray(doc.records)) throw new Error(DSP_TEXT.notRecords);
  const records = doc.records.map(readEntry).filter((e): e is DatasetEntry => !!e);
  return { records, existing: records.filter((r) => here.some((h) => h.id === r.id)).length };
}

/** Import: new entries added; ones here already replaced (their browser copy kept) or skipped. */
export function mergeRecords(here: DatasetEntry[], incoming: DatasetEntry[], mode: 'replace' | 'skip'): { list: DatasetEntry[]; added: number; replaced: number; skipped: number } {
  const list = [...here];
  let added = 0;
  let replaced = 0;
  let skipped = 0;
  for (const r of incoming) {
    const i = list.findIndex((h) => h.id === r.id);
    if (i < 0) {
      list.push({ ...r, copy: null });
      added++;
    } else if (mode === 'replace') {
      list[i] = { ...r, copy: list[i].copy };
      replaced++;
    } else skipped++;
  }
  return { list, added, replaced, skipped };
}

// ------------------------------------------------------------------ migration

/** Browser copies stored before records (or whose entry is gone) become Stored entries: their record's name, shape,
 *  source label and date; nothing is deleted. `mint`: the lineage record of each (lineage.onLoad). A dropped file's
 *  entry takes `folderName` as `addedOutside`; a copy of one (the same id in the other place) takes the other's. */
export function migrateCopies(here: DatasetEntry[], copies: StoredCopy[], mint: (c: StoredCopy) => LineageRecord, folder = '', folderName = ''): DatasetEntry[] {
  const out: DatasetEntry[] = [];
  for (const c of copies) {
    // an entry of this copy: the same id in the same place (both places may hold a copy of one id: two entries)
    if (here.some((e) => e.copy?.id === c.id && (c.place === 'folder' ? e.copy.place === 'folder' && e.copy.folder === folder : e.copy.place !== 'folder'))) continue;
    const lineage = mint(c);
    const others = here.filter((e) => e.copy?.id === c.id && e.addedOutside);
    const addedOutside = c.adopted ? folderName.slice(0, FOLDER_NAME_MAX) : (others.find((e) => e.copy?.folder === folder) ?? others.at(-1))?.addedOutside;
    const src = c.source ? { kind: (['file', 'dir', 'mtx', 'url', 's3', 'server'].includes(c.source.kind) ? c.source.kind : 'file') as EntrySource['kind'], label: c.source.label } : null;
    out.push({
      v: 1,
      id: lineage.id,
      name: c.name ?? DSP_TEXT.unnamed,
      raw: false,
      source: src,
      ...(addedOutside ? { addedOutside } : {}),
      shape: c.n_obs != null && c.n_vars != null ? [c.n_obs, c.n_vars] : null,
      bytes: null,
      copy: { id: c.id, bytes: c.bytes, saved_at: c.saved_at, ...(c.place === 'folder' ? { place: 'folder' as const, folder, ...(c.changed ? { changed: true as const } : {}), ...(c.adopted ? { adopted: true as const } : {}) } : {}) },
      openedAt: Date.parse(c.saved_at) || 0,
      lineage,
      info: null,
      history: [],
      events: [],
      samples: null,
      tables: [],
      pending: [],
    });
  }
  return out;
}

// ------------------------------------------------------------------ the page's words

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** Mockups' strings (layouts/datasets-page-mock.md, verbatim; invented ones marked). */
export const DSP_TEXT = {
  title: 'Datasets',
  openData: 'Open data…',
  listActions: 'List actions',
  merge: 'Merge…',
  exportList: 'Export list…',
  exportRecords: 'Export records…',
  importRecords: 'Import records…',
  filter: 'Filter datasets',
  segAll: 'All',
  segOpen: 'Open',
  segStored: 'Stored',
  segNotStored: 'Not stored',
  show: 'Show',
  storeLine: (n: number, used: string, quota: string) => `${n} stored · ${used} of ${quota}`,
  storeCount: (n: number) => `${n} stored`,
  keptTip: "The browser won't clear these on its own",
  atRisk: 'the browser may clear these when space runs low ·',
  atRiskTip: 'The browser may clear these when space runs low',
  keep: 'Keep them',
  granted: 'The browser will keep these',
  colName: 'Name',
  colShape: 'Cells × genes',
  colSpecies: 'Species',
  colReference: 'Reference',
  colStatus: 'Status',
  colOpened: 'Last opened',
  colActions: 'Actions',
  open: 'Open',
  unsaved: 'Unsaved changes',
  stored: 'Stored',
  available: 'Not stored · source available',
  availableCell: 'Source available',
  availableS3: 'Not stored · source in S3',
  availableS3Cell: 'Source in S3',
  recordOnly: 'No data · record only',
  copyLost: 'Stored copy lost',
  sourceMissing: 'Source file not found',
  notSet: 'Not set',
  noSpecies: 'No species set',
  noReference: 'No reference set',
  raw: 'raw',
  rawTip: 'Raw source · the file as first opened',
  analyze: 'Analyze',
  switchTo: 'Switch to',
  load: 'Load',
  openSource: 'Open source again',
  openSourceShort: 'Open source',
  locate: 'Locate file…',
  openFile: 'Open…',
  rowMenu: (name: string) => `Actions for ${name}`,
  moreActions: 'More actions',
  download: 'Download .h5ad',
  duplicate: 'Duplicate',
  unload: 'Unload',
  removeFromList: 'Remove from list…',
  emptyTitle: 'No datasets yet',
  emptyText: 'Open data to start',
  noMatch: 'No datasets match',
  clearFilter: 'Clear filter',
  noOpen: 'No datasets open', // the start page spec (HANDOFF "Start page reaches stored data"), with Open…
  noStored: 'No stored datasets',
  allStored: 'Every dataset is stored',
  noMatches: 'No matches',
  showAll: 'Show all',
  hide: 'Hide',
  unnamed: 'Unnamed dataset',
  // lineage
  fromSteps: (name: string, n: number) => `from ${name} · ${plural(n, 'step')}`,
  mergedN: (n: number) => `merged · ${plural(n, 'dataset')}`,
  mergedWith: (n: number) => `merged with ${plural(n, 'other')}`,
  splitFrom: (name: string) => `split from ${name}`,
  inputOf: (name: string) => `input of ${name}`,
  notInList: 'not in the list',
  // confirms
  cancel: 'Cancel',
  remove: 'Remove',
  removeTitle: (name: string) => `Remove ${name} from the list?`,
  removeCopy: (size: string) => `Its stored copy (${size}) is deleted`,
  removeInfo: 'Its info and history are deleted',
  removeUnsaved: 'unsaved changes are lost',
  sourceStays: 'the source file stays',
  sourceMissingAlready: 'the source file was already missing',
  unloadTitle: (name: string) => `Unload ${name}?`,
  unloadLine: 'Unsaved changes are lost',
  save: 'Save…',
  deleteCopyTitle: (name: string) => `Delete the browser copy of ${name}?`,
  freed: (size: string) => `${size} freed`,
  loses: (name: string) => `${name} in this session loses its copy`,
  delete: 'Delete',
  importTitle: (n: number) => `Import records for ${plural(n, 'dataset')}?`,
  importHere: (n: number) => `${n} already here`,
  replace: 'Replace',
  skipExisting: 'Skip existing',
  // toasts
  switched: (name: string) => `Switched to ${name}`,
  loaded: (name: string) => `Loaded ${name}`,
  loadedLinked: (name: string, file: string) => `Loaded ${name} · linked ${file}`,
  duplicated: (name: string) => `Duplicated as ${name}`,
  downloaded: (file: string) => `Downloaded ${file}`,
  unloaded: (name: string, size: string) => `Unloaded ${name} · ${size} freed`,
  switchedTo: (name: string) => ` · switched to ${name}`,
  removed: (name: string) => `Removed ${name}`,
  undo: 'Undo',
  deletedCopy: (size: string) => `Deleted browser copy · ${size} freed`,
  exportedList: 'Exported datasets.csv',
  exportedRecords: (n: number) => `Exported ${plural(n, 'record')}`,
  imported: (n: number, k: number, how: 'skipped' | 'replaced') => `Imported ${plural(n, 'record')} · ${how} ${k}`,
  nameEmpty: "Name can't be empty",
  notRecords: 'Not a records file · choose a sclab-records.json file',
  recognized: (file: string, date: string, name: string) => `Recognized ${file} · opened ${date} as ${name} · info restored`,
  recognizedPlain: (file: string, date: string, name: string) => `Recognized ${file} · opened ${date} as ${name}`,
  recognizedHist: (file: string, cells: number, name: string) => `${file} · ${plural(cells, 'cell')} · recognized as ${name}`,
  // dataset view
  banner: 'No data stored · info and history are kept',
  back: '← Datasets',
  name: 'Name',
  dsActions: 'Dataset actions',
  tabSummary: 'Summary',
  tabInfo: 'Info',
  tabSamples: 'Samples',
  tabHistory: 'History',
  tabStorage: 'Storage',
  // summary
  overview: 'Overview',
  status: 'Status',
  size: 'Size',
  source: 'Source',
  lastOpened: 'Last opened',
  sizeLine: (cells: number, genes: number, size: string | null) => [`${cells.toLocaleString('en-US')} cells × ${genes.toLocaleString('en-US')} genes`, ...(size ? [size] : [])].join(' · '),
  lineage: 'Lineage',
  noRelated: 'No related datasets',
  tree: 'Lineage tree',
  inputs: 'Inputs',
  split: 'Split…',
  splitOff: (action: string) => `No data stored · ${action} first`,
  splitTip: 'One dataset per input',
  cells: (n: number) => plural(n, 'cell'),
  attachable: 'Attachable tables',
  openAttach: 'Open Attach Metadata',
  matchMeta: (pct: number, fresh: number) => `cells match ${pct}% · ${fresh ? plural(fresh, 'new column') : 'no new columns'}`,
  noCellsMatch: 'no cells match',
  attachedOn: (date: string) => `attached ${date}`,
  attachBtn: 'Attach…',
  chooseBtn: 'Choose columns…',
  noTables: 'No tables for this dataset',
  noColumnsChosen: 'No columns chosen ·',
  addOnOpen: (cols: string[], table: string) => `Add on open: ${cols.join(', ')} from ${table} ·`,
  change: 'Change',
  loadedAttached: (name: string, n: number, table: string) => `Loaded ${name} · attached ${plural(n, 'column')} from ${table}`,
  loadedAttachedN: (name: string, n: number, k: number) => `Loaded ${name} · attached ${plural(n, 'column')} from ${k} tables`,
  // info
  differs: 'Differs from the raw source ·',
  updateSource: 'Update source',
  keepInfo: 'Keep',
  updatedSource: (name: string) => `Updated ${name} info`,
  // split
  splitTitle: (name: string, n: number) => `Split ${name} by input · ${plural(n, 'dataset')}`,
  splitNote: (name: string) => `Each keeps ${name}'s columns · stored in this browser`,
  splitGo: 'Split',
  splitDone: (name: string, n: number) => `Split ${name} into ${plural(n, 'dataset')}`,
  splitHist: (name: string, input: string, n: number) => `from ${name} · input ${input} · ${plural(n, 'cell')}`,
  // column picker
  pickerTitle: (table: string) => `Columns from ${table}`,
  pickerMatch: (m: number, n: number) => `${m.toLocaleString('en-US')} of ${n.toLocaleString('en-US')} cells match`,
  pickerNone: 'No cells match · the first column must hold cell barcodes',
  selectNew: 'Select new columns',
  clear: 'Clear',
  inDataset: 'in dataset',
  replaceCol: 'Replace',
  attachN: (n: number) => (n ? `Attach ${plural(n, 'column')}` : 'Attach columns'),
  addOnOpenN: (n: number) => (n ? `Add on open · ${plural(n, 'column')}` : 'Add on open'),
  clearChoice: 'Clear choice',
  attached: (n: number, table: string) => `Attached ${plural(n, 'column')} from ${table}`,
  // storage tab
  thisDataset: 'This dataset',
  browserCopy: 'Browser copy',
  savedOn: (date: string) => `Saved ${date}`,
  savedUnsaved: (date: string) => `Saved ${date} · unsaved changes since`,
  none: 'None',
  lost: 'Lost · the browser cleared it',
  localFile: 'Local file · pick it again to read it',
  availableShort: 'Available',
  notFound: 'Not found · Locate file…',
  inMemoryWhenLoaded: 'In memory when loaded',
  inMemory: 'In memory',
  inMemoryCurrent: 'In memory · current dataset',
  deleteCopy: 'Delete browser copy',
  nothingStored: 'Nothing stored in this browser',
  thisBrowser: 'This browser',
  allDatasets: 'All datasets',
  keptBy: 'Kept by the browser',
  mayClear: 'The browser may clear these when space runs low ·',
  // samples tab
  sampleId: 'sample_id',
  strain: 'Strain',
  cellsCol: 'Cells',
  samplesFoot: (n: number, cells: number, col: string) => `${plural(n, 'sample')} · ${plural(cells, 'cell')} · from obs column ${col}`,
  noSampleCol: 'No sample_id column',
  speciesStrain: 'Species and strain',
  noSpeciesInfo: 'No species · add them in Info',
  notInLibrary: '· not in your library',
  setForN: (n: number) => `Set species and strain for ${plural(n, 'sample')}…`,
  speciesUsed: (n: number, species: string) => (n === 1 ? `1 sample uses ${species} · remove it from that sample too?` : `${plural(n, 'sample')} use ${species} · remove it from them too?`),
  apply: 'Apply',
  selectSample: (id: string) => `Select ${id}`,
  selectAll: 'Select all samples',
  // history tab
  replayNote: 'Steps are kept · load the data to replay them',
  openStep: 'Open',
  splitStep: 'Split',
} as const;

/** "Dec 24, 11:40" */
export function whenText(ms: number | string | null | undefined): string {
  const t = typeof ms === 'string' ? Date.parse(ms) : (ms ?? NaN);
  if (!Number.isFinite(t) || !t) return '—';
  return new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

/** "Dec 20" */
export function dayText(ms: number | string | null | undefined): string {
  const t = typeof ms === 'string' ? Date.parse(ms) : (ms ?? NaN);
  if (!Number.isFinite(t) || !t) return '—';
  return new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric' });
}

/** Export list…: datasets.csv */
export function listCsv(rows: { name: string; shape: [number, number] | null; species: string; reference: string; status: string; opened: number }[]): string {
  const q = (v: string) => {
    const s = String(csvSafe(v));
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['name', 'cells', 'genes', 'species', 'reference', 'status', 'last_opened'];
  const body = rows.map((r) => [r.name, String(r.shape?.[0] ?? ''), String(r.shape?.[1] ?? ''), r.species, r.reference, r.status, r.opened ? new Date(r.opened).toISOString() : ''].map(q).join(','));
  return [head.join(','), ...body].join('\n') + '\n';
}
