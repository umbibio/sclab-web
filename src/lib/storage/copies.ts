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
}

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
  return { v: 1, id, name, n_obs, n_vars, bytes, saved_at: now.toISOString(), ...(source ? { source: { kind: source.kind, label: source.label } } : {}) };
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

/** A rename, a new source: the record changed in place. Nothing when the copy has none. */
export async function annotateRecord(dir: FileSystemDirectoryHandle, id: string, patch: { name?: string; source?: CopySource | null }): Promise<void> {
  const r = await readRecord(dir, id);
  if (!r) return;
  if (patch.name !== undefined) r.name = patch.name;
  if (patch.source !== undefined) {
    if (patch.source) r.source = { kind: patch.source.kind, label: patch.source.label };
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

/** The browser copies stored for this origin, with whether storage is persistent and how full it is. No storage here:
 *  no copies, nulls. Never creates the folder. */
export async function listStoredCopies(storage: StorageManager | undefined = globalThis.navigator?.storage): Promise<StoredCopies> {
  const out: StoredCopies = { copies: [], persisted: null, usage_bytes: null, quota_bytes: null };
  if (!storage) return out;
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
  try {
    const dir = await (await storage.getDirectory()).getDirectoryHandle(COPIES_DIR);
    out.copies = await listCopiesIn(dir);
  } catch {
    /* no folder yet, or no OPFS here */
  }
  return out;
}
