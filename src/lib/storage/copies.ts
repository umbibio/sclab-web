// The browser copies of datasets (OPFS sclab-datasets/<id>.h5ad, written by the Pyodide worker): the small record kept
// next to each one (<id>.json) and the listing of what is stored there (docs/contracts/browser-storage.md). The record
// helpers take the folder, so the worker and the tests (a fake OPFS) share them; listStoredCopies reads this origin's
// storage, from the page or a worker.
import { opfsDir } from './library';

export const COPIES_DIR = 'sclab-datasets';

/** Where a dataset came from: DatasetSource's kind and the name shown for it (never a full URL or a key). */
export interface CopySource {
  kind: string;
  label: string;
  /** 'zarr': a Zarr store whose label may lack .zarr (the generated code reads it with format="zarr") */
  format?: 'zarr';
}

/** The record's copy of a source: kind, label and a Zarr store's format. */
const keptSource = (s: CopySource): CopySource => ({ kind: s.kind, label: s.label, ...(s.format === 'zarr' ? { format: 'zarr' } : {}) });

/** What the app knows of a copy; the worker adds the rest of its record. */
export interface CopyMeta {
  name: string;
  n_obs: number;
  n_vars: number;
  source?: CopySource | null;
}

export interface CopyRecord {
  v: 1;
  id: string;
  name: string;
  n_obs: number;
  n_vars: number;
  bytes: number;
  /** ISO 8601 */
  saved_at: string;
  source?: CopySource;
}

/** A copy as found in storage. One without a record (saved before records, or its record unreadable): name, shape null,
 *  saved_at the file's lastModified. */
export interface StoredCopy {
  id: string;
  name: string | null;
  n_obs: number | null;
  n_vars: number | null;
  /** the file's size */
  bytes: number;
  saved_at: string;
  source?: CopySource;
  /** where it is stored (absent: browser storage) */
  place?: 'folder';
  /** a folder copy's file name in datasets/ */
  file?: string;
  /** a folder copy whose size or modified time differ from its record ("Changed outside sclab") */
  changed?: true;
  /** a folder copy dropped there by hand: never deleted or overwritten by sclab */
  adopted?: true;
}

export interface StoredCopies {
  /** the newest first */
  copies: StoredCopy[];
  /** navigator.storage.persisted(); null: not known */
  persisted: boolean | null;
  /** navigator.storage.estimate(); null: not known */
  usage_bytes: number | null;
  quota_bytes: number | null;
}

/** A copy's file name without its extension. */
export const copyStem = (id: string) => id.replace(/[^\w.-]/g, '_');
const recordName = (id: string) => `${copyStem(id)}.json`;

export function makeRecord(id: string, meta: CopyMeta, bytes: number, now = new Date()): CopyRecord {
  const { name, n_obs, n_vars, source } = meta;
  return { v: 1, id, name, n_obs, n_vars, bytes, saved_at: now.toISOString(), ...(source ? { source: keptSource(source) } : {}) };
}

export async function writeRecord(dir: FileSystemDirectoryHandle, record: CopyRecord): Promise<void> {
  await opfsDir(dir).write(recordName(record.id), new TextEncoder().encode(JSON.stringify(record)));
}

/** null: none, or not one this version reads. */
export async function readRecord(dir: FileSystemDirectoryHandle, id: string): Promise<CopyRecord | null> {
  try {
    const r = JSON.parse(await (await opfsDir(dir).file(recordName(id))).text()) as CopyRecord;
    return r?.v === 1 && typeof r.name === 'string' ? r : null;
  } catch {
    return null;
  }
}

/** A rename, a new source: the record changed in place. A copy without one gets it from `meta` (opened: it has a name
 *  now), saved_at the file's; without `meta`, nothing. */
export async function annotateRecord(dir: FileSystemDirectoryHandle, id: string, patch: { name?: string; source?: CopySource | null }, meta?: CopyMeta): Promise<void> {
  let r = await readRecord(dir, id);
  if (!r) {
    if (!meta) return;
    const file = await opfsDir(dir)
      .file(`${copyStem(id)}.h5ad`)
      .catch(() => null);
    if (!file) return;
    r = makeRecord(id, meta, file.size, new Date((file as File).lastModified ?? Date.now()));
  }
  if (patch.name !== undefined) r.name = patch.name;
  if (patch.source !== undefined) {
    if (patch.source) r.source = keptSource(patch.source);
    else delete r.source;
  }
  await writeRecord(dir, r);
}

export async function removeRecord(dir: FileSystemDirectoryHandle, id: string): Promise<void> {
  await opfsDir(dir).remove(recordName(id));
}

/** Every copy in the folder, recorded or not; a record without its copy is left out. */
export async function listCopiesIn(dir: FileSystemDirectoryHandle): Promise<StoredCopy[]> {
  const out: StoredCopy[] = [];
  for await (const [name, handle] of (dir as any).entries()) {
    if (!name.endsWith('.h5ad') || handle.kind !== 'file') continue;
    let file: File;
    try {
      file = await handle.getFile();
    } catch {
      continue; // gone meanwhile
    }
    const id = name.slice(0, -5);
    const r = await readRecord(dir, id);
    out.push({
      id,
      name: r?.name ?? null,
      n_obs: r?.n_obs ?? null,
      n_vars: r?.n_vars ?? null,
      bytes: file.size,
      saved_at: r?.saved_at ?? new Date(file.lastModified).toISOString(),
      ...(r?.source ? { source: r.source } : {}),
    });
  }
  return out.sort((a, b) => b.saved_at.localeCompare(a.saved_at));
}

/** The browser copies stored for this origin, with whether storage is persistent and how full it is. No folder yet: no
 *  copies (none is created). Throws when storage can't be read. */
export async function listStoredCopies(storage: StorageManager | undefined = globalThis.navigator?.storage): Promise<StoredCopies> {
  if (!storage?.getDirectory) throw new Error('not supported by this browser');
  const out: StoredCopies = { copies: [], persisted: null, usage_bytes: null, quota_bytes: null };
  try {
    out.persisted = (await storage.persisted?.()) ?? null;
  } catch {
    /* not known */
  }
  try {
    const e = await storage.estimate?.();
    out.usage_bytes = e?.usage ?? null;
    out.quota_bytes = e?.quota ?? null;
  } catch {
    /* not known */
  }
  const root = await storage.getDirectory();
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await root.getDirectoryHandle(COPIES_DIR);
  } catch (e) {
    if ((e as Error)?.name === 'NotFoundError') return out;
    throw e;
  }
  out.copies = await listCopiesIn(dir);
  return out;
}

/** The "In this browser" section's words (designer, verbatim), the usage line's with them. */
export const BROWSER_TEXT = {
  head: 'In this browser',
  colName: 'Name',
  colShape: 'Cells × genes',
  colSize: 'Size',
  colSaved: 'Saved',
  colStatus: 'Status',
  unnamed: 'Unnamed dataset',
  inSession: 'In this session',
  open: 'Open',
  more: (name: string) => `More for ${name}`,
  download: 'Download .h5ad',
  delete: 'Delete',
  cancel: 'Cancel',
  opened: (name: string) => `Opened ${name} from this browser`,
  deleteTitle: (name: string) => `Delete the browser copy of ${name}?`,
  freed: (size: string) => `${size} freed`,
  loses: (name: string) => `${name} in this session loses its copy`,
  deleted: (size: string) => `Deleted browser copy · ${size} freed`,
  empty: 'No datasets stored in this browser',
  readError: (detail: string) => `Can't read browser storage · ${detail}`,
  retry: 'Retry',
  count: (n: number) => `${n} ${n === 1 ? 'dataset' : 'datasets'}`,
  usage: (used: string, quota: string) => `${used} of ${quota}`,
  kept: 'kept by the browser',
  keptTip: "The browser won't clear these on its own",
  atRisk: 'the browser may clear these when space runs low',
  keep: 'Keep them',
  granted: 'The browser will keep these',
  refused: "The browser didn't allow it · download the copies you need",
};
