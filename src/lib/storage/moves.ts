// Moving stored data between browser storage and the folder (HANDOFF "Moving"): item by item, each copied, checked
// (size and fingerprint, storage/backing.ts; a check that can't read either side is a mismatch) and only then deleted
// from its old place (a move; a copy keeps it). A copy of the same id already in the other place is never written
// over: the same (size and saved time): the source only goes; different: both stay, with a note. A file dropped in the
// folder by hand (adopted) is copied and left where it is, with a note. Run on the page over the same root as the
// worker (storage/place.ts), the worker's storage calls held meanwhile (storage/lock.ts); the worker opens its Files
// library again after. Pure (no Svelte): the tests run it over fake directory handles.
import { fingerprint } from './backing';
import { BROWSER_TEXT, copyStem, listCopiesIn, makeRecord, readRecord, removeRecord, writeRecord, type CopyMeta } from './copies';
import { blobSource, deleteFolderCopy, folderCopyFile, isRestoreName, isStartOverName, listFolderCopies, scanFolder, writeFolderCopy, writeStream } from './folderCopies';
import { FileLibrary, opfsDir, type Entry } from './library';
import { folderError, writeFileSafe, type Place, type StorageRoot, type StoreKind } from './place';

export interface MoveItem {
  kind: 'dataset' | 'file' | 'restore' | 'start-over';
  /** a copy's id, a file's fingerprint, a snapshot's file name */
  id: string;
  name: string;
  bytes: number;
}

/** What a move left as it was: a file dropped in the folder by hand (copied, left there), a copy of the same id that
 *  differs in the other place (both kept). */
export interface MoveNote {
  kind: 'adopted' | 'differs';
  name: string;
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

/** The new copy is the old one: same size and fingerprint. A fingerprint that can't be read is a mismatch (the old
 *  one is never deleted on a check that didn't run). */
async function same(a: Blob, b: Blob, name: string) {
  const bad = () => new MoveError('read', `${name} couldn't be read`);
  if (a.size !== b.size) throw bad();
  const [x, y] = await Promise.all([fingerprint(a).catch(() => null), fingerprint(b).catch(() => null)]);
  if (!x || !y || x !== y) throw bad();
}

/** `src` written to file `name` in `dir` (streamed; a file made for it removed again on failure). */
async function writeTo(dir: FileSystemDirectoryHandle, name: string, src: Blob, onProgress?: (done: number, total: number) => void): Promise<File> {
  let out: FileSystemFileHandle | null = null;
  await writeFileSafe(dir, name, async (fh) => {
    out = fh;
    await writeStream(fh, blobSource(src), onProgress);
  });
  return (out as unknown as FileSystemFileHandle).getFile();
}

/** A file in `dir`; null: none. */
async function fileOrNull(dir: FileSystemDirectoryHandle, name: string): Promise<File | null> {
  try {
    return await (await dir.getFileHandle(name)).getFile();
  } catch (e) {
    if ((e as Error)?.name === 'NotFoundError') return null;
    throw e;
  }
}

/** Two copies of one id are the same save: same size and saved time. */
const sameSave = (a: { bytes: number; saved_at: string }, b: { bytes: number; saved_at: string }) => a.bytes === b.bytes && Date.parse(a.saved_at) === Date.parse(b.saved_at);
/** The same bytes (size and fingerprint; one that can't be read: not the same). */
const sameBytes = (a: Blob, b: Blob) =>
  same(a, b, '').then(
    () => true,
    () => false,
  );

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

/** One item from `from` to `to`: copied, checked, then (a move) deleted where it was. Failures as MoveError; what was
 *  left as it was: a note. */
export async function moveItem(root: StorageRoot, it: MoveItem, from: Place, to: Place, mode: 'copy' | 'move', onProgress?: (done: number, total: number) => void): Promise<MoveNote | null> {
  try {
    return await moveOne(root, it, from, to, mode, onProgress);
  } catch (e) {
    if (e instanceof MoveError) throw e;
    const f = folderError(e, root.name);
    if (f?.type === 'DiskFull') throw new MoveError('disk', f.message);
    if (f?.type === 'FolderLost') throw new MoveError('lost', f.message);
    throw e;
  }
}

async function moveOne(root: StorageRoot, it: MoveItem, from: Place, to: Place, mode: 'copy' | 'move', onProgress?: (done: number, total: number) => void): Promise<MoveNote | null> {
  if (it.kind === 'dataset') {
    const src = await root.dir('datasets', from);
    const dst = await root.dir('datasets', to, true);
    const stem = `${copyStem(it.id)}.h5ad`;
    if (from === 'browser') {
      const file = await readSrc(it.name, async () => (await src.getFileHandle(stem)).getFile());
      const rec = await readRecord(src, it.id);
      const here = { bytes: file.size, saved_at: rec?.saved_at ?? new Date(file.lastModified).toISOString() };
      // the folder holds this id already: never written over
      const there = (await scanFolder(dst)).get(it.id);
      if (there) {
        const f = await there.handle.getFile();
        // the same save, checked byte for byte before the source goes
        const same_ = !there.adopted && sameSave(here, { bytes: f.size, saved_at: there.record?.saved_at ?? '' }) && (await sameBytes(file, f));
        if (!same_) return { kind: 'differs', name: it.name };
        if (mode === 'move') {
          await src.removeEntry(stem);
          await removeRecord(src, it.id);
        }
        return null;
      }
      const meta: CopyMeta = rec ? { name: rec.name, n_obs: rec.n_obs, n_vars: rec.n_vars, source: rec.source ?? null } : { name: it.name, n_obs: null as unknown as number, n_vars: null as unknown as number };
      await writeFolderCopy(dst, it.id, blobSource(file), meta, onProgress, new Date(here.saved_at));
      await same(file, await folderCopyFile(dst, it.id), it.name);
      if (mode === 'move') {
        await src.removeEntry(stem);
        await removeRecord(src, it.id);
      }
      return null;
    }
    const item = (await scanFolder(src)).get(it.id);
    const file = await readSrc(it.name, () => folderCopyFile(src, it.id));
    const rec = item?.record ?? null;
    const adopted = !item || item.adopted;
    const here = { bytes: file.size, saved_at: rec?.saved_at ?? new Date(file.lastModified).toISOString() };
    // browser storage holds this id already: never written over
    const had = await fileOrNull(dst, stem);
    if (had) {
      const theirs = await readRecord(dst, it.id);
      if (!sameSave(here, { bytes: had.size, saved_at: theirs?.saved_at ?? new Date(had.lastModified).toISOString() }) || !(await sameBytes(file, had))) return { kind: 'differs', name: it.name };
    } else {
      const copied = await writeTo(dst, stem, file, onProgress);
      await same(file, copied, it.name);
      const back = rec ? { v: 1 as const, id: it.id, name: rec.name, n_obs: rec.n_obs, n_vars: rec.n_vars, bytes: file.size, saved_at: rec.saved_at, ...(rec.source ? { source: rec.source } : {}) } : makeRecord(it.id, { name: it.name, n_obs: null as unknown as number, n_vars: null as unknown as number }, file.size, new Date(file.lastModified));
      await writeRecord(dst, back);
    }
    // a file dropped in the folder by hand: copied, never deleted
    if (adopted) return { kind: 'adopted', name: it.name };
    if (mode === 'move') await deleteFolderCopy(src, it.id);
    return null;
  }
  if (it.kind === 'file') {
    const a = await libOf(root, from);
    const b = await libOf(root, to);
    const e = (await a.entries()).find((x) => x.entry.sha256 === it.id);
    if (!e) throw new MoveError('read', `${it.name} couldn't be read`);
    const blob = await readSrc(it.name, e.blob);
    // its fingerprint computed from the bytes (the index isn't trusted)
    const { sha256 } = await b.adopt(e.entry as Entry, blob);
    await same(blob, (await b.blob(sha256)).blob, it.name);
    onProgress?.(blob.size, blob.size);
    if (mode === 'move') await a.forget(it.id);
    return null;
  }
  const kind: StoreKind = it.kind;
  const src = await root.dir(kind, from);
  const dst = await root.dir(kind, to, true);
  const file = await readSrc(it.name, async () => (await src.getFileHandle(it.id)).getFile());
  const ours = from === 'browser' || (kind === 'restore' ? isRestoreName(it.id) : isStartOverName(it.id));
  // a file of that name there already: never written over (the same: the source only goes)
  const had = await fileOrNull(dst, it.id);
  if (had) {
    try {
      await same(file, had, it.name);
    } catch {
      return null;
    }
  } else await same(file, await writeTo(dst, it.id, file, onProgress), it.name);
  if (mode === 'move' && ours) await src.removeEntry(it.id);
  return null;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
