// Dataset copies in the folder (storage/place.ts): sclab/datasets/<name> (<short id>).h5ad and its record beside it,
// <name> (<short id>).json (copies.ts CopyRecord, plus `mtime`: the file's modified time when sclab last wrote or read
// it). The record, not the name, maps a file to its id; a .h5ad without a record (dropped there by hand) is a copy
// named after its file, id "file-<stem>", its record written on its first Load. A size or modified time other than the
// record's: "Changed outside sclab" (Load allowed, the record updated).
//
// Writes go through createWritable (atomic: a swap file, the old file kept on failure) a slice at a time; nothing is
// deleted without a record of sclab's naming that id. Shared by the worker, the page (listing, moves) and the tests.
import { copyStem, makeRecord, type CopyMeta, type CopyRecord, type CopySource, type StoredCopy } from './copies';
import { readJson, safeName, writeJson, type PlaceError } from './place';
import type { ByteSource } from './s3upload';

/** A folder copy's record: the copy's record plus the file's modified time (ms). */
export interface FolderRecord extends CopyRecord {
  mtime?: number;
}

export interface FolderItem {
  id: string;
  /** the file name without .h5ad (the record's too) */
  stem: string;
  handle: FileSystemFileHandle;
  /** null: none, or not one this version reads */
  record: FolderRecord | null;
}

/** Bytes written per createWritable write. */
export const CHUNK = 16 * 2 ** 20;

/* eslint-disable @typescript-eslint/no-explicit-any */
const isRecord = (r: any): r is FolderRecord => !!r && r.v === 1 && typeof r.id === 'string' && !!r.id && typeof r.name === 'string';

/** The copies in a datasets folder by id. A record naming an id met already (a copied pair): that file is listed by its
 *  stem instead. */
export async function scanFolder(dir: FileSystemDirectoryHandle): Promise<Map<string, FolderItem>> {
  const h5 = new Map<string, FileSystemFileHandle>();
  const js = new Set<string>();
  for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (h.kind !== 'file') continue;
    if (name.endsWith('.h5ad')) h5.set(name.slice(0, -5), h as FileSystemFileHandle);
    else if (name.endsWith('.json')) js.add(name.slice(0, -5));
  }
  const out = new Map<string, FolderItem>();
  for (const [stem, handle] of [...h5].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    let record: FolderRecord | null = null;
    if (js.has(stem)) {
      try {
        const r = await readJson(dir, `${stem}.json`);
        record = isRecord(r) ? r : null;
      } catch {
        record = null;
      }
    }
    let id = record?.id ?? `file-${stem}`;
    if (out.has(id)) {
      id = `file-${stem}`;
      record = null;
    }
    out.set(id, { id, stem, handle, record });
  }
  return out;
}

/** The short id in a copy's file name: "d1" of "ds-k3f9qa-d1" (the page-local part), else the id without "ds-". */
export function shortIds(id: string): string[] {
  const long = id.replace(/^ds-/, '');
  const short = /^ds-[^-]+-(.+)$/.exec(id)?.[1];
  return short && short !== long ? [short, long] : [long];
}

/** A free stem for copy `id` named `name`: "pbmc 3k (d1)", "pbmc 3k (k3f9qa-d1)" when "(d1)" is taken, then a number. */
export function stemFor(id: string, name: string, taken: (stem: string) => boolean): string {
  const base = safeName(name);
  const ids = shortIds(safeName(id, 60, 'copy'));
  for (const s of ids) if (!taken(`${base} (${s})`)) return `${base} (${s})`;
  for (let i = 2; ; i++) {
    const s = `${base} (${ids.at(-1)}) ${i}`;
    if (!taken(s)) return s;
  }
}

async function namesIn(dir: FileSystemDirectoryHandle): Promise<Set<string>> {
  const out = new Set<string>();
  for await (const k of (dir as any).keys() as AsyncIterable<string>) out.add(k);
  return out;
}

const stemTaken = (names: Set<string>) => (s: string) => names.has(`${s}.h5ad`) || names.has(`${s}.json`);

/** Copies as listed (copies.ts StoredCopy, `place: 'folder'`), the newest first; `changed`: size or modified time
 *  differ from the record. */
export async function listFolderCopies(dir: FileSystemDirectoryHandle): Promise<StoredCopy[]> {
  const out: StoredCopy[] = [];
  for (const it of (await scanFolder(dir)).values()) {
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
    });
  }
  return out.sort((a, b) => b.saved_at.localeCompare(a.saved_at));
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

/** Write copy `id` (replacing it: same file name; new: a free one named after `meta.name`), then its record. The old
 *  record goes first, so it never describes other bytes; a failed write puts it back (the old file is untouched) and
 *  leaves no file of a new copy. Returns the bytes written and the file name. */
export async function writeFolderCopy(
  dir: FileSystemDirectoryHandle,
  id: string,
  src: ByteSource,
  meta?: CopyMeta,
  onProgress?: (done: number, total: number) => void,
  now = new Date(),
): Promise<{ bytes: number; file: string }> {
  const items = await scanFolder(dir);
  const cur = items.get(id);
  const stem = cur?.stem ?? stemFor(id, meta?.name ?? id, stemTaken(await namesIn(dir)));
  const old = cur?.record ?? null;
  if (old) await dir.removeEntry(`${stem}.json`).catch(() => {});
  const fh = cur?.handle ?? (await dir.getFileHandle(`${stem}.h5ad`, { create: true }));
  try {
    await writeStream(fh, src, onProgress);
  } catch (e) {
    if (old) await writeJson(dir, `${stem}.json`, old).catch(() => {});
    if (!cur) await dir.removeEntry(`${stem}.h5ad`).catch(() => {});
    throw e;
  }
  const f = await fh.getFile();
  const m: CopyMeta | null = meta ?? (old ? { name: old.name, n_obs: old.n_obs, n_vars: old.n_vars, source: old.source ?? null } : null);
  if (m) {
    const rec: FolderRecord = { ...makeRecord(id, m, f.size, now), mtime: f.lastModified };
    await writeJson(dir, `${stem}.json`, rec).catch((e) => console.warn('stored copy: record not written', e));
  }
  return { bytes: f.size, file: `${stem}.h5ad` };
}

/** After a read of copy `id`: a record that no longer matches its file (changed outside sclab) learns its size and
 *  time; one without a record (dropped there) gets one from `meta`. */
export async function touchFolderRecord(dir: FileSystemDirectoryHandle, id: string, meta?: CopyMeta): Promise<void> {
  const it = (await scanFolder(dir)).get(id);
  if (!it) return;
  const f = await it.handle.getFile();
  let r = it.record;
  if (!r) {
    if (!meta) return;
    r = { ...makeRecord(id, meta, f.size, new Date(f.lastModified)), mtime: f.lastModified };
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
    r = { ...makeRecord(id, meta, f.size, new Date(f.lastModified)), mtime: f.lastModified };
  }
  const renamed = patch.name !== undefined && patch.name !== r.name;
  if (patch.name !== undefined) r.name = patch.name;
  if (patch.source !== undefined) {
    if (patch.source) r.source = { kind: patch.source.kind, label: patch.source.label, ...(patch.source.format === 'zarr' ? { format: 'zarr' as const } : {}) };
    else delete r.source;
  }
  let stem = it.stem;
  if (renamed && it.record && typeof (it.handle as any).move === 'function') {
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

/** Delete copy `id`: only one whose record (sclab's) names it; a file without one is refused (NotOurs). */
export async function deleteFolderCopy(dir: FileSystemDirectoryHandle, id: string): Promise<boolean> {
  const it = (await scanFolder(dir)).get(id);
  if (!it) return false;
  if (!it.record || it.record.id !== id) throw { type: 'NotOurs', message: `${it.stem}.h5ad wasn't stored by sclab · delete it in the folder` } satisfies PlaceError;
  await dir.removeEntry(`${it.stem}.h5ad`);
  await dir.removeEntry(`${it.stem}.json`).catch(() => {});
  return true;
}

/** A restore point's or kept columns' file name is sclab's (the only names deleted from snapshots/). */
export const isRestoreName = (name: string) => /^before-[\w.-]*\.h5ad$/.test(name) || /^ds-[\w.-]*\.h5ad$/.test(name);
export const isStartOverName = (name: string) => /^[A-Za-z0-9_]+\.h5$/.test(name);
export { copyStem };
/* eslint-enable @typescript-eslint/no-explicit-any */
