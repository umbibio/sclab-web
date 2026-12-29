// Moving stored data between browser storage and the folder (HANDOFF "Moving"): item by item, each copied, checked
// (size and fingerprint, storage/backing.ts) and only then deleted from its old place (a move; a copy keeps it). Run
// on the page over the same root as the worker (storage/place.ts); the worker opens its Files library again after.
// Pure (no Svelte): the tests run it over fake directory handles.
import { fingerprint } from './backing';
import { BROWSER_TEXT, copyStem, listCopiesIn, makeRecord, readRecord, removeRecord, writeRecord, type CopyMeta } from './copies';
import { blobSource, deleteFolderCopy, folderCopyFile, isRestoreName, isStartOverName, listFolderCopies, scanFolder, writeFolderCopy, writeStream } from './folderCopies';
import { FileLibrary, opfsDir, type Entry } from './library';
import { folderError, type Place, type StorageRoot, type StoreKind } from './place';

export interface MoveItem {
  kind: 'dataset' | 'file' | 'restore' | 'start-over';
  /** a copy's id, a file's fingerprint, a snapshot's file name */
  id: string;
  name: string;
  bytes: number;
}

/** Why a move stopped (HANDOFF: "the disk is full", "access to <folder> was lost", "<name> couldn't be read"). */
export class MoveError extends Error {
  constructor(
    readonly reason: 'disk' | 'lost' | 'read',
    message: string,
  ) {
    super(message);
  }
}

const libOf = async (root: StorageRoot, place: Place) => new FileLibrary(opfsDir(await root.libRoot(place)), (sha, name) => `/files/${sha}/${name}`, undefined, place === 'folder' ? 'flat' : 'sha');

/** A folder of `kind` in `place`; null: not made yet (nothing there). */
async function dirOrNull(root: StorageRoot, kind: StoreKind, place: Place, create = false): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await root.dir(kind, place, create);
  } catch (e) {
    if ((e as Error)?.name === 'NotFoundError' && (place === 'browser' || root.folder)) {
      if (place === 'folder') await root.folderDir(); // the folder itself gone: not "nothing there"
      return null;
    }
    throw e;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
async function namesIn(dir: FileSystemDirectoryHandle | null, keep: (n: string) => boolean): Promise<{ name: string; bytes: number }[]> {
  if (!dir) return [];
  const out: { name: string; bytes: number }[] = [];
  for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (h.kind !== 'file' || !keep(name)) continue;
    out.push({ name, bytes: (await (h as FileSystemFileHandle).getFile()).size });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** What `place` holds, datasets first, then Files, restore points and Start over's files. */
export async function itemsIn(root: StorageRoot, place: Place): Promise<MoveItem[]> {
  const ds = await dirOrNull(root, 'datasets', place);
  const copies = !ds ? [] : place === 'folder' ? await listFolderCopies(ds) : await listCopiesIn(ds);
  const out: MoveItem[] = copies.map((c) => ({ kind: 'dataset', id: c.id, name: c.name ?? BROWSER_TEXT.unnamed, bytes: c.bytes }));
  const hasLib = place === 'folder' || (await dirOrNull(root, 'files', 'browser'));
  if (hasLib) for (const { entry } of await (await libOf(root, place)).entries()) out.push({ kind: 'file', id: entry.sha256, name: entry.name, bytes: entry.size });
  const rest = (n: string) => n.endsWith('.h5ad') && (place === 'browser' || isRestoreName(n));
  for (const f of await namesIn(await dirOrNull(root, 'restore', place), rest)) out.push({ kind: 'restore', id: f.name, name: f.name, bytes: f.bytes });
  const so = (n: string) => place === 'browser' || isStartOverName(n);
  for (const f of await namesIn(await dirOrNull(root, 'start-over', place), so)) out.push({ kind: 'start-over', id: f.name, name: f.name, bytes: f.bytes });
  return out;
}

/** The new copy is the old one: same size and fingerprint. */
async function same(a: Blob, b: Blob, name: string) {
  if (a.size !== b.size || (await fingerprint(a)) !== (await fingerprint(b))) throw new MoveError('read', `${name} couldn't be read`);
}

/** A source read for the move ("<name> couldn't be read" when it can't be). */
async function readSrc<T>(name: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const n = (e as Error)?.name ?? (e as { type?: string })?.type;
    if (n === 'NotFoundError' || n === 'NotReadableError' || n === 'CopyLost') throw new MoveError('read', `${name} couldn't be read`);
    throw e;
  }
}

/** One item from `from` to `to`: copied, checked, then (a move) deleted where it was. Failures as MoveError. */
export async function moveItem(root: StorageRoot, it: MoveItem, from: Place, to: Place, mode: 'copy' | 'move', onProgress?: (done: number, total: number) => void): Promise<void> {
  try {
    await moveOne(root, it, from, to, mode, onProgress);
  } catch (e) {
    if (e instanceof MoveError) throw e;
    const f = folderError(e, root.name);
    if (f?.type === 'DiskFull') throw new MoveError('disk', f.message);
    if (f?.type === 'FolderLost') throw new MoveError('lost', f.message);
    throw e;
  }
}

async function moveOne(root: StorageRoot, it: MoveItem, from: Place, to: Place, mode: 'copy' | 'move', onProgress?: (done: number, total: number) => void) {
  if (it.kind === 'dataset') {
    const src = await root.dir('datasets', from);
    const dst = await root.dir('datasets', to, true);
    if (from === 'browser') {
      const file = await readSrc(it.name, async () => (await src.getFileHandle(`${copyStem(it.id)}.h5ad`)).getFile());
      const rec = await readRecord(src, it.id);
      const meta: CopyMeta = rec ? { name: rec.name, n_obs: rec.n_obs, n_vars: rec.n_vars, source: rec.source ?? null } : { name: it.name, n_obs: null as unknown as number, n_vars: null as unknown as number };
      await writeFolderCopy(dst, it.id, blobSource(file), meta, onProgress, rec ? new Date(rec.saved_at) : new Date(file.lastModified));
      await same(file, await folderCopyFile(dst, it.id), it.name);
      if (mode === 'move') {
        await src.removeEntry(`${copyStem(it.id)}.h5ad`);
        await removeRecord(src, it.id);
      }
      return;
    }
    const file = await readSrc(it.name, () => folderCopyFile(src, it.id));
    const rec = (await scanFolder(src)).get(it.id)?.record ?? null;
    const fh = await dst.getFileHandle(`${copyStem(it.id)}.h5ad`, { create: true });
    await writeStream(fh, blobSource(file), onProgress);
    await same(file, await fh.getFile(), it.name);
    const back = rec ? { v: 1 as const, id: it.id, name: rec.name, n_obs: rec.n_obs, n_vars: rec.n_vars, bytes: file.size, saved_at: rec.saved_at, ...(rec.source ? { source: rec.source } : {}) } : makeRecord(it.id, { name: it.name, n_obs: null as unknown as number, n_vars: null as unknown as number }, file.size, new Date(file.lastModified));
    await writeRecord(dst, back);
    // a file dropped in the folder by hand has no record of sclab's: copied, never deleted
    if (mode === 'move' && rec) await deleteFolderCopy(src, it.id);
    return;
  }
  if (it.kind === 'file') {
    const a = await libOf(root, from);
    const b = await libOf(root, to);
    const e = (await a.entries()).find((x) => x.entry.sha256 === it.id);
    if (!e) throw new MoveError('read', `${it.name} couldn't be read`);
    const blob = await readSrc(it.name, e.blob);
    await b.adopt(e.entry as Entry, blob);
    await same(blob, (await b.blob(it.id)).blob, it.name);
    onProgress?.(blob.size, blob.size);
    if (mode === 'move') await a.forget(it.id);
    return;
  }
  const kind: StoreKind = it.kind;
  const src = await root.dir(kind, from);
  const dst = await root.dir(kind, to, true);
  const file = await readSrc(it.name, async () => (await src.getFileHandle(it.id)).getFile());
  const fh = await dst.getFileHandle(it.id, { create: true });
  await writeStream(fh, blobSource(file), onProgress);
  await same(file, await fh.getFile(), it.name);
  const ours = from === 'browser' || (kind === 'restore' ? isRestoreName(it.id) : isStartOverName(it.id));
  if (mode === 'move' && ours) await src.removeEntry(it.id);
}
/* eslint-enable @typescript-eslint/no-explicit-any */
