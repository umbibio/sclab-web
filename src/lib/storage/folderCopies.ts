// Dataset copies in the folder (storage/place.ts): sclab/datasets/<name> (<short id>).h5ad and its record beside it,
// <name> (<short id>).json (copies.ts CopyRecord, plus `mtime`: the file's modified time when sclab last wrote or read
// it). The record, not the name, maps a file to its id; a .h5ad without a record (dropped there by hand) is a copy
// named after its file, id "file-<stem>", its record written on its first Load. A size or modified time other than the
// record's: "Changed outside sclab" (Load allowed, the record updated).
//
// Writes go through createWritable (atomic: a swap file, the old file kept on failure) a slice at a time; nothing is
// deleted without a record of sclab's naming that id. A file dropped there by hand is "adopted" (no record, or a record
// with `adopted: true` once loaded): sclab never deletes or overwrites it (Remove drops its record only; a move copies
// it and leaves it). Records are read as untrusted (types, lengths; 1 MB at most): a bad one is skipped and named.
// Shared by the worker, the page (listing, moves) and the tests.
import { copyStem, makeRecord, type CopyMeta, type CopyRecord, type CopySource, type StoredCopy } from './copies';
import { nameKey, readJson, safeName, writeFileSafe, writeJson, type PlaceError } from './place';
import type { ByteSource } from './s3upload';

/** A folder copy's record: the copy's record plus the file's modified time (ms); `adopted`: the file was dropped there
 *  by hand (never deleted or overwritten by sclab). */
export interface FolderRecord extends CopyRecord {
  mtime?: number;
  adopted?: true;
}

export interface FolderItem {
  id: string;
  /** the file name without .h5ad (the record's too) */
  stem: string;
  handle: FileSystemFileHandle;
  /** null: none (a file dropped there) */
  record: FolderRecord | null;
  /** dropped there by hand: no record, or one marked adopted */
  adopted: boolean;
}

/** Bytes written per createWritable write. */
export const CHUNK = 16 * 2 ** 20;

/* eslint-disable @typescript-eslint/no-explicit-any */
const str = (v: unknown, max: number, min = 0): v is string => typeof v === 'string' && v.length >= min && v.length <= max && !/[\u0000-\u001f]/.test(v);
const count = (v: unknown) => v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 2 ** 40);

/** A record as this version reads it: every field of the right type and length; null: not one (skipped). */
export function checkRecord(r: any): FolderRecord | null {
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.v !== 1) return null;
  if (!str(r.id, 300, 1) || !str(r.name, 1000) || !count(r.n_obs) || !count(r.n_vars)) return null;
  if (typeof r.bytes !== 'number' || !Number.isFinite(r.bytes) || r.bytes < 0) return null;
  if (!str(r.saved_at, 64, 1) || !Number.isFinite(Date.parse(r.saved_at))) return null;
  if (r.mtime !== undefined && (typeof r.mtime !== 'number' || !Number.isFinite(r.mtime))) return null;
  if (r.adopted !== undefined && r.adopted !== true) return null;
  let source: CopySource | undefined;
  if (r.source != null) {
    const x = r.source;
    if (typeof x !== 'object' || !str(x.kind, 32, 1) || !str(x.label, 1000) || (x.format !== undefined && x.format !== 'zarr')) return null;
    source = { kind: x.kind, label: x.label, ...(x.format === 'zarr' ? { format: 'zarr' as const } : {}) };
  }
  return {
    v: 1,
    id: r.id,
    name: r.name,
    n_obs: r.n_obs,
    n_vars: r.n_vars,
    bytes: r.bytes,
    saved_at: r.saved_at,
    ...(source ? { source } : {}),
    ...(r.mtime !== undefined ? { mtime: r.mtime } : {}),
    ...(r.adopted ? { adopted: true as const } : {}),
  };
}

/** The copies in a datasets folder by id, and the files skipped (`bad`: a .h5ad whose record can't be read: never
 *  listed, deleted or written; its name for "<name> couldn't be read"). A record naming an id met already (a copied
 *  pair): that file is listed as dropped (by its stem). */
export async function scanFolderAll(dir: FileSystemDirectoryHandle): Promise<{ items: Map<string, FolderItem>; bad: string[] }> {
  const h5 = new Map<string, FileSystemFileHandle>();
  const js = new Set<string>();
  for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (h.kind !== 'file') continue;
    if (name.endsWith('.h5ad')) h5.set(name.slice(0, -5), h as FileSystemFileHandle);
    else if (name.endsWith('.json')) js.add(name.slice(0, -5));
  }
  const items = new Map<string, FolderItem>();
  const bad: string[] = [];
  for (const [stem, handle] of [...h5].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    let record: FolderRecord | null = null;
    if (js.has(stem)) {
      try {
        record = checkRecord(await readJson(dir, `${stem}.json`));
      } catch {
        record = null;
      }
      if (!record) {
        bad.push(`${stem}.h5ad`);
        continue;
      }
    }
    let id = record?.id ?? `file-${stem}`;
    if (items.has(id)) {
      id = `file-${stem}`;
      record = null;
    }
    if (items.has(id)) {
      bad.push(`${stem}.h5ad`);
      continue;
    }
    items.set(id, { id, stem, handle, record, adopted: !record || !!record.adopted });
  }
  return { items, bad };
}

/** The copies in a datasets folder by id (scanFolderAll without the skipped ones). */
export async function scanFolder(dir: FileSystemDirectoryHandle): Promise<Map<string, FolderItem>> {
  return (await scanFolderAll(dir)).items;
}

/** The short id in a copy's file name: "d1" of "ds-k3f9qa-d1" (the page-local part), the first 8 characters of a
 *  20-character id ("7k3f9qa2" of "ds-7k3f9qa2m4x8p1dzc0vt"), else the id without "ds-". */
export function shortIds(id: string): string[] {
  const long = id.replace(/^ds-/, '');
  const short = /^ds-[0-9a-hjkmnp-tv-z]{20}$/.test(id) ? long.slice(0, 8) : /^ds-[^-]+-(.+)$/.exec(id)?.[1];
  return short && short !== long ? [short, long] : [long];
}

/** A free stem for copy `id` named `name`: "pbmc 3k (d1)", "pbmc 3k (k3f9qa-d1)" when "(d1)" is taken, then a number. */
export function stemFor(id: string, name: string, taken: (stem: string) => boolean): string {
  const base = safeName(name);
  const ids = shortIds(safeName(id, 60, 'copy'));
  // `taken` compares as the OS does (stemTaken: any case)
  for (const s of ids) if (!taken(`${base} (${s})`)) return `${base} (${s})`;
  for (let i = 2; ; i++) {
    const s = `${base} (${ids.at(-1)}) ${i}`;
    if (!taken(s)) return s;
  }
}

/** The names in a folder as an OS that ignores case compares them (place.ts nameKey). */
async function namesIn(dir: FileSystemDirectoryHandle): Promise<Set<string>> {
  const out = new Set<string>();
  for await (const k of (dir as any).keys() as AsyncIterable<string>) out.add(nameKey(k));
  return out;
}

/** A stem taken: its .h5ad or .json there, in any case. */
export const stemTaken = (names: Set<string>) => (s: string) => names.has(nameKey(`${s}.h5ad`)) || names.has(nameKey(`${s}.json`));

/** Copies as listed (copies.ts StoredCopy, `place: 'folder'`), the newest first; `changed`: size or modified time
 *  differ from the record; `adopted`: dropped there by hand. */
export async function listFolderCopies(dir: FileSystemDirectoryHandle): Promise<StoredCopy[]> {
  return (await listFolderCopiesAll(dir)).copies;
}

/** listFolderCopies and the files skipped (scanFolderAll's `bad`). */
export async function listFolderCopiesAll(dir: FileSystemDirectoryHandle): Promise<{ copies: StoredCopy[]; bad: string[] }> {
  const out: StoredCopy[] = [];
  const { items, bad } = await scanFolderAll(dir);
  for (const it of items.values()) {
    let file: File;
    try {
      file = await it.handle.getFile();
    } catch {
      continue; // gone meanwhile
    }
    const r = it.record;
    const changed = !!r && (r.bytes !== file.size || (r.mtime != null && r.mtime !== file.lastModified));
    out.push({
      id: it.id,
      name: r?.name ?? it.stem,
      n_obs: r?.n_obs ?? null,
      n_vars: r?.n_vars ?? null,
      bytes: file.size,
      saved_at: r?.saved_at ?? new Date(file.lastModified).toISOString(),
      ...(r?.source ? { source: r.source } : {}),
      place: 'folder',
      file: `${it.stem}.h5ad`,
      ...(changed ? { changed: true } : {}),
      ...(it.adopted ? { adopted: true } : {}),
    });
  }
  return { copies: out.sort((a, b) => b.saved_at.localeCompare(a.saved_at)), bad };
}

/** A Blob read a slice at a time. */
export function blobSource(blob: Blob): ByteSource {
  return { size: blob.size, read: async (at, n) => new Uint8Array(await blob.slice(at, at + n).arrayBuffer()) };
}

/** `src` written to `fh` through createWritable, `chunk` bytes at a time (aborted on failure: the old file stays).
 *  `stop`: checked between slices (throws what it returns). */
export async function writeStream(fh: FileSystemFileHandle, src: ByteSource, onProgress?: (done: number, total: number) => void, chunk = CHUNK): Promise<void> {
  const w = await (fh as any).createWritable({ keepExistingData: false });
  try {
    for (let at = 0; at < src.size; ) {
      const n = Math.min(chunk, src.size - at);
      const buf = await src.read(at, n);
      if (buf.byteLength !== n) throw Object.assign(new Error(`Read ${buf.byteLength} of ${n} bytes`), { name: 'NotReadableError' });
      await w.write(buf);
      at += n;
      onProgress?.(at, src.size);
    }
    await w.close();
  } catch (e) {
    await w.abort?.().catch(() => {});
    throw e;
  }
}

const lost = (): PlaceError => ({ type: 'CopyLost', message: 'its stored copy is gone' });
const notOurs = (stem: string): PlaceError => ({ type: 'NotOurs', message: `${stem}.h5ad wasn't stored by sclab · it stays in the folder` });

/** A copy's file; CopyLost when it isn't there. */
export async function folderCopyFile(dir: FileSystemDirectoryHandle, id: string): Promise<File> {
  const it = (await scanFolder(dir)).get(id);
  if (!it) throw lost();
  try {
    return await it.handle.getFile();
  } catch (e) {
    if ((e as Error)?.name === 'NotFoundError') throw lost();
    throw e;
  }
}

/** Write copy `id` (replacing it: same file name; new: a free one named after `meta.name`), then its record. The
 *  write is atomic (createWritable's swap file): the old file and its record stay until it commits, the new record is
 *  written after it; a failed write leaves no file of a new copy. An adopted file (dropped there by hand) is never
 *  overwritten (NotOurs: the page saves it as a new copy). Returns the bytes written and the file name. */
export async function writeFolderCopy(
  dir: FileSystemDirectoryHandle,
  id: string,
  src: ByteSource,
  meta?: CopyMeta,
  onProgress?: (done: number, total: number) => void,
  now = new Date(),
): Promise<{ bytes: number; file: string }> {
  const { items, bad } = await scanFolderAll(dir);
  const cur = items.get(id);
  if (cur?.adopted) throw notOurs(cur.stem);
  const stem = cur?.stem ?? stemFor(id, meta?.name ?? id, stemTaken(await namesIn(dir)));
  // a file whose record can't be read is never written over
  if (!cur && bad.some((b) => nameKey(b) === nameKey(`${stem}.h5ad`))) throw notOurs(stem);
  const old = cur?.record ?? null;
  let fh: FileSystemFileHandle = cur?.handle as FileSystemFileHandle;
  if (cur) await writeStream(cur.handle, src, onProgress);
  else
    await writeFileSafe(dir, `${stem}.h5ad`, async (h) => {
      fh = h;
      await writeStream(h, src, onProgress);
    });
  const f = await fh.getFile();
  const m: CopyMeta | null = meta ?? (old ? { name: old.name, n_obs: old.n_obs, n_vars: old.n_vars, source: old.source ?? null } : null);
  if (m) {
    const rec: FolderRecord = { ...makeRecord(id, m, f.size, now), mtime: f.lastModified };
    await writeJson(dir, `${stem}.json`, rec).catch((e) => console.warn('stored copy: record not written', e));
  }
  return { bytes: f.size, file: `${stem}.h5ad` };
}

/** After a read of copy `id`: a record that no longer matches its file (changed outside sclab) learns its size and
 *  time; one without a record (dropped there) gets one from `meta`, marked adopted. */
export async function touchFolderRecord(dir: FileSystemDirectoryHandle, id: string, meta?: CopyMeta): Promise<void> {
  const it = (await scanFolder(dir)).get(id);
  if (!it) return;
  const f = await it.handle.getFile();
  let r = it.record;
  if (!r) {
    if (!meta) return;
    r = { ...makeRecord(id, meta, f.size, new Date(f.lastModified)), mtime: f.lastModified, adopted: true };
  } else if (r.bytes === f.size && r.mtime === f.lastModified) return;
  else r = { ...r, bytes: f.size, mtime: f.lastModified };
  await writeJson(dir, `${it.stem}.json`, r);
}

/** A rename or a new source: the record changed in place (a copy without one gets it from `meta`); a new name renames
 *  its files too (best effort: move() where the browser has it). */
export async function annotateFolderCopy(dir: FileSystemDirectoryHandle, id: string, patch: { name?: string; source?: CopySource | null }, meta?: CopyMeta): Promise<void> {
  const items = await scanFolder(dir);
  const it = items.get(id);
  if (!it) return;
  let r = it.record;
  if (!r) {
    if (!meta) return;
    const f = await it.handle.getFile();
    r = { ...makeRecord(id, meta, f.size, new Date(f.lastModified)), mtime: f.lastModified, adopted: true };
  }
  const renamed = patch.name !== undefined && patch.name !== r.name;
  if (patch.name !== undefined) r.name = patch.name;
  if (patch.source !== undefined) {
    if (patch.source) r.source = { kind: patch.source.kind, label: patch.source.label, ...(patch.source.format === 'zarr' ? { format: 'zarr' as const } : {}) };
    else delete r.source;
  }
  let stem = it.stem;
  // an adopted file keeps its own name (the record only)
  if (renamed && it.record && !it.adopted && typeof (it.handle as any).move === 'function') {
    const names = await namesIn(dir);
    const next = stemFor(id, r.name, (s) => s !== it.stem && stemTaken(names)(s));
    if (next !== it.stem) {
      try {
        await (it.handle as any).move(`${next}.h5ad`);
        await dir.removeEntry(`${it.stem}.json`).catch(() => {});
        stem = next;
      } catch (e) {
        console.warn('stored copy: not renamed', e);
      }
    }
  }
  await writeJson(dir, `${stem}.json`, r);
}

/** Delete copy `id`: only one whose record (sclab's, not adopted) names it. An adopted file (dropped there by hand):
 *  `recordOnly` (Remove from list) drops its record and leaves the file; else refused (NotOurs). Never recursive. */
export async function deleteFolderCopy(dir: FileSystemDirectoryHandle, id: string, recordOnly = false): Promise<boolean> {
  const it = (await scanFolder(dir)).get(id);
  if (!it) return false;
  if (it.adopted) {
    if (!recordOnly) throw notOurs(it.stem);
    if (it.record) await dir.removeEntry(`${it.stem}.json`).catch(() => {});
    return false;
  }
  if (!it.record || it.record.id !== id) throw notOurs(it.stem);
  await dir.removeEntry(`${it.stem}.h5ad`);
  await dir.removeEntry(`${it.stem}.json`).catch(() => {});
  return true;
}

/** A restore point's or kept columns' file name is sclab's (the only names deleted from snapshots/). */
export const isRestoreName = (name: string) => /^before-[\w.-]*\.h5ad$/.test(name) || /^ds-[\w.-]*\.h5ad$/.test(name);
export const isStartOverName = (name: string) => /^[A-Za-z0-9_]+\.h5$/.test(name);
export { copyStem };
/* eslint-enable @typescript-eslint/no-explicit-any */
