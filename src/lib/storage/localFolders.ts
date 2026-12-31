// Folders on this computer the Open page's "This computer" tab browses (docs/contracts/browser-storage.md "Folders
// added on the Open page"; the spec open-folders.md): the folders' handles (File System Access, read only), kept in
// IndexedDB in a database of their own; one folder listed at a time; a dataset opened from one keeps a local reference
// (the folder's id and the path inside it), never synced or exported.
//
// Folder content is untrusted, as in folder storage (storage/place.ts, folderCopies.ts): a name that isn't one plain
// name is skipped, a shown name loses its direction-override and control characters, a stored reference is checked
// when read, a Zarr store's JSON is read up to MAX_JSON, nothing recurses but the one-level look at a subfolder (names
// only, at most PEEK_MAX) and the read of a Zarr store being opened. Nothing here writes: no createWritable, no remove,
// no rename.
//
// Shared by the page and the tests (a fake directory handle): no DOM, no Svelte.
import { MAX_JSON, nameKey } from './place';
import { MTX_NAME_RE, detectMtx, matrixPrefix, type MtxDetection, type MtxRoles } from './mtx';

/** A dataset's place in an added folder: the folder's id and the plain names down to it (a 10x mtx set: the folder
 *  that holds its files, and the files by role). */
export interface LocalRef {
  folder: string;
  path: string[];
  roles?: { matrix: string; features: string; barcodes: string };
}

/** The deepest path a reference keeps. */
export const REF_MAX_DEPTH = 32;
/** The longest plain name, in bytes of UTF-8 (what file systems allow). */
export const NAME_MAX_BYTES = 255;
/** The most items one listing reads; more: "First 50,000 items shown · this folder holds more". */
export const LIST_MAX = 50_000;
/** The most names the look inside a subfolder reads (its badge). */
export const PEEK_MAX = 500;
/** The names that make a folder a Zarr store (v3, v2, v2 consolidated). */
export const ZARR_MARKERS = ['zarr.json', '.zgroup', '.zmetadata'] as const;
/** The most files a Zarr store read for opening holds. */
export const ZARR_MAX_FILES = 1_000_000;

// ------------------------------------------------------------------ ids

const B32 = '0123456789abcdefghjkmnpqrstvwxyz';
/** A new folder's id: `lf-` + 20 base32 characters (made as session ids are). */
export function newFolderId(fill: (a: Uint8Array<ArrayBuffer>) => Uint8Array = (a) => globalThis.crypto.getRandomValues(a)): string {
  const bytes = fill(new Uint8Array(20));
  let s = '';
  for (let i = 0; i < 20; i++) s += B32[bytes[i] & 31];
  return `lf-${s}`;
}
export const isFolderId = (id: unknown): id is string => typeof id === 'string' && /^lf-[0-9abcdefghjkmnpqrstvwxyz]{20}$/.test(id);

// ------------------------------------------------------------------ names

const utf8 = (s: string) => new TextEncoder().encode(s).length;

/** One plain name: not empty, not `.` or `..`, no `/` or `\`, at most 255 bytes. Anything else is skipped. */
export function plainName(name: unknown): name is string {
  if (typeof name !== 'string' || !name || name === '.' || name === '..') return false;
  if (name.includes('/') || name.includes('\\') || name.includes('\u0000')) return false;
  return utf8(name) <= NAME_MAX_BYTES;
}

// eslint-disable-next-line no-control-regex
const UNSHOWN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** A name as shown: direction-override and control characters left out (the file type comes from the real name). */
export function shownName(name: string): string {
  const s = String(name ?? '').replace(UNSHOWN, '');
  return s || '_';
}

/** Hidden: names starting with `.`, Thumbs.db, desktop.ini. */
export const hiddenName = (name: string) => name.startsWith('.') || /^(thumbs\.db|desktop\.ini)$/i.test(name);

/** A stored reference as this version reads it: a folder id, a path of plain names (1 to 32 deep; a 10x mtx set's
 *  folder may be the added folder itself), roles of plain names; null: dropped. */
export function checkRef(x: unknown): LocalRef | null {
  const r = x as LocalRef | null;
  if (!r || typeof r !== 'object' || Array.isArray(r) || !isFolderId(r.folder) || !Array.isArray(r.path)) return null;
  if (r.path.length > REF_MAX_DEPTH || !r.path.every(plainName)) return null;
  let roles: LocalRef['roles'];
  if (r.roles !== undefined) {
    const o = r.roles as Record<string, unknown> | null;
    if (!o || typeof o !== 'object' || !plainName(o.matrix) || !plainName(o.features) || !plainName(o.barcodes)) return null;
    roles = { matrix: o.matrix, features: o.features, barcodes: o.barcodes };
  }
  if (!roles && !r.path.length) return null;
  return { folder: r.folder, path: [...r.path], ...(roles ? { roles } : {}) };
}

// ------------------------------------------------------------------ the folders kept (IndexedDB)

/** A folder kept between visits: its handle (read only), its id, its name as the browser gives it, when it was added
 *  and last used (ms). */
export interface SavedFolder {
  id: string;
  handle: FileSystemDirectoryHandle;
  name: string;
  added: number;
  used: number;
}

/** Where the folders are kept (IndexedDB; tests and the dev stub: a Map). */
export interface FolderStore {
  all(): Promise<SavedFolder[]>;
  put(f: SavedFolder): Promise<void>;
  del(id: string): Promise<void>;
}

/** The IndexedDB database of added folders (apart from the storage folder's, sclab-storage-place). */
export const FOLDERS_DB = 'sclab-local-folders';

export function idbFolderStore(): FolderStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(FOLDERS_DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('folders', { keyPath: 'id' });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction('folders', mode).objectStore('folders'));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  };
  return {
    all: () => run<unknown[]>('readonly', (s) => s.getAll()).then((v) => (v ?? []).map(checkSaved).filter((x): x is SavedFolder => !!x)),
    put: (f) => run<void>('readwrite', (s) => s.put({ id: f.id, handle: f.handle, name: f.name, added: f.added, used: f.used })),
    del: (id) => run<void>('readwrite', (s) => s.delete(id)),
  };
}

/** A kept folder read back; null: not one this version reads. */
export function checkSaved(x: unknown): SavedFolder | null {
  const f = x as SavedFolder | null;
  if (!f || typeof f !== 'object' || !isFolderId(f.id) || !f.handle || typeof f.handle !== 'object' || f.handle.kind !== 'directory') return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return { id: f.id, handle: f.handle, name: plainName(f.name) ? f.name : f.handle.name, added: num(f.added), used: num(f.used) };
}

/** In memory (tests, the dev stub). */
export function memoryFolderStore(init: SavedFolder[] = []): FolderStore & { map: Map<string, SavedFolder> } {
  const map = new Map(init.map((f) => [f.id, f]));
  return {
    map,
    all: async () => [...map.values()],
    put: async (f) => void map.set(f.id, { ...f }),
    del: async (id) => void map.delete(id),
  };
}

// ------------------------------------------------------------------ permission and the picker

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Stand-ins for the picker (the dev server and node tests only, as storage/place's: window.__sclabPickFolder). */
const hooks = (): any => (import.meta.env?.DEV || typeof window === 'undefined' ? globalThis : {});

/** The browser's folder picker; null: none (Firefox, Safari, phones). */
export function directoryPicker(): ((o: object) => Promise<FileSystemDirectoryHandle>) | null {
  const g = globalThis as any;
  if (typeof hooks().__sclabPickFolder === 'function') return hooks().__sclabPickFolder;
  return typeof g.showDirectoryPicker === 'function' ? (o) => g.showDirectoryPicker(o) : null;
}

/** A handle's read access now (no prompt). */
export async function queryRead(h: FileSystemDirectoryHandle): Promise<PermissionState> {
  return typeof (h as any).queryPermission === 'function' ? (h as any).queryPermission({ mode: 'read' }) : 'granted';
}
/** Ask for read access (inside a click). */
export async function requestRead(h: FileSystemDirectoryHandle): Promise<PermissionState> {
  return typeof (h as any).requestPermission === 'function' ? (h as any).requestPermission({ mode: 'read' }) : 'granted';
}

// ------------------------------------------------------------------ listing

export interface ListedEntry {
  name: string;
  kind: 'file' | 'directory';
  handle: FileSystemHandle;
}

export interface Listing {
  entries: ListedEntry[];
  /** names that aren't plain names (skipped) */
  skipped: number;
  /** the folder holds more than `max` items */
  more: boolean;
}

/** One folder's items (hidden names and names that aren't plain left out), at most `max`. `onCount`: the items read
 *  so far (every 500). */
export async function listDir(dir: FileSystemDirectoryHandle, o: { max?: number; onCount?: (n: number) => void; stop?: () => boolean } = {}): Promise<Listing> {
  const max = o.max ?? LIST_MAX;
  const entries: ListedEntry[] = [];
  let skipped = 0;
  let more = false;
  for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (o.stop?.()) break;
    if (!plainName(name)) {
      skipped++;
      continue;
    }
    if (hiddenName(name)) continue;
    if (entries.length >= max) {
      more = true;
      break;
    }
    entries.push({ name, kind: h.kind === 'directory' ? 'directory' : 'file', handle: h });
    if (entries.length % 500 === 0) o.onCount?.(entries.length);
  }
  return { entries, skipped, more };
}

/** A folder is a Zarr store: named .zarr, or holding one of its marker names (asked for by name, not listed). */
export async function isZarrStore(dir: FileSystemDirectoryHandle): Promise<boolean> {
  if (/\.zarr$/i.test(dir.name)) return true;
  for (const m of ZARR_MARKERS) {
    try {
      await dir.getFileHandle(m);
      return true;
    } catch {
      /* not there */
    }
  }
  return false;
}

/** A Zarr store's root metadata says it is one this app reads (consolidated v3, or a v2 .zmetadata), read up to
 *  MAX_JSON; null: none readable. */
export async function zarrMeta(dir: FileSystemDirectoryHandle): Promise<{ format: 2 | 3; consolidated: boolean } | null> {
  for (const [name, format] of [
    ['zarr.json', 3],
    ['.zmetadata', 2],
  ] as const) {
    try {
      const f = await (await dir.getFileHandle(name)).getFile();
      if (f.size > MAX_JSON) continue;
      const j = JSON.parse(await f.text()) as { zarr_format?: unknown; consolidated_metadata?: unknown; metadata?: unknown } | null;
      if (format === 3 && j?.zarr_format === 3) return { format, consolidated: !!j.consolidated_metadata };
      if (format === 2 && j && typeof j === 'object' && j.metadata) return { format, consolidated: true };
    } catch {
      /* not there, or not JSON */
    }
  }
  return null;
}

/** What a subfolder holds, from one level of names (at most PEEK_MAX) and its Zarr markers. */
export interface Peek {
  zarr: boolean;
  /** its 10x mtx sets */
  sets: MtxSet[];
}

export async function peekDir(dir: FileSystemDirectoryHandle): Promise<Peek> {
  if (await isZarrStore(dir)) return { zarr: true, sets: [] };
  const names: string[] = [];
  for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
    if (names.length >= PEEK_MAX) break;
    if (h.kind === 'file' && plainName(name) && !hiddenName(name)) names.push(name);
  }
  return { zarr: false, sets: mtxSets(names) };
}

// ------------------------------------------------------------------ 10x mtx sets

/** One 10x mtx set in a folder: a matrix file and the features (or genes) and barcodes files with its prefix. */
export interface MtxSet extends MtxDetection {
  matrix: string;
}

const lower = (s: string) => s.toLowerCase();
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** Natural order, case ignored ("sample2" before "sample10"). */
export const naturalCompare = (a: string, b: string) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** The 10x mtx sets among a folder's file names, one per matrix file (detectMtx anchored on it): with several
 *  matrices, a role file counts for a set when it has the matrix's prefix (or none). */
export function mtxSets(names: string[]): MtxSet[] {
  const files = names.filter((n) => n && !n.startsWith('.'));
  const mats = files.filter((n) => MTX_NAME_RE.matrix.test(n)).sort(naturalCompare);
  if (!mats.length) return [];
  if (mats.length === 1) return [{ matrix: mats[0], ...detectMtx(files) }];
  return mats.map((m) => {
    const p = lower(matrixPrefix(m));
    const mine = files.filter((n) => {
      if (MTX_NAME_RE.matrix.test(n)) return n === m;
      const r = MTX_NAME_RE.features.exec(n) ?? MTX_NAME_RE.barcodes.exec(n);
      if (!r) return false;
      const fp = lower(r[1]);
      return fp === p || fp === '';
    });
    const d = detectMtx(mine);
    return { matrix: m, ...d, roles: { ...d.roles, matrix: m } };
  });
}

/** The files a set names (matrix, features, barcodes found). */
export const setFiles = (s: MtxSet) => [s.roles.matrix, s.roles.features, s.roles.barcodes].filter((x): x is string => !!x);

// ------------------------------------------------------------------ references

/** The handle a reference names under its folder: the folders down its path, then a file or a folder. Throws
 *  NotFoundError (gone), NotAllowedError (no access). */
export async function resolvePath(root: FileSystemDirectoryHandle, path: string[]): Promise<FileSystemHandle> {
  if (path.length > REF_MAX_DEPTH || !path.every(plainName)) throw Object.assign(new Error('not a plain path'), { name: 'NotFoundError' });
  if (!path.length) return root;
  let d = root;
  for (const p of path.slice(0, -1)) d = await d.getDirectoryHandle(p);
  const last = path[path.length - 1];
  try {
    return await d.getFileHandle(last);
  } catch (e) {
    if ((e as Error)?.name !== 'TypeMismatchError') throw e;
    return d.getDirectoryHandle(last);
  }
}

/** A folder's folders down `path` (each must be one). */
export async function dirAt(root: FileSystemDirectoryHandle, path: string[]): Promise<FileSystemDirectoryHandle> {
  if (path.length > REF_MAX_DEPTH || !path.every(plainName)) throw Object.assign(new Error('not a plain path'), { name: 'NotFoundError' });
  let d = root;
  for (const p of path) d = await d.getDirectoryHandle(p);
  return d;
}

/** The deepest folder of `path` that is still there (the remembered path gone: its nearest parent). */
export async function nearestDir(root: FileSystemDirectoryHandle, path: string[]): Promise<{ dir: FileSystemDirectoryHandle; path: string[] }> {
  let d = root;
  const got: string[] = [];
  for (const p of path.slice(0, REF_MAX_DEPTH)) {
    if (!plainName(p)) break;
    try {
      d = await d.getDirectoryHandle(p);
      got.push(p);
    } catch {
      break;
    }
  }
  return { dir: d, path: got };
}

/** A Zarr store's files by path inside it ("X/zarr.json"), read for opening (names that aren't plain skipped; at most
 *  ZARR_MAX_FILES, REF_MAX_DEPTH deep). `onCount`: files read so far. */
export async function walkStore(dir: FileSystemDirectoryHandle, onCount?: (n: number) => void): Promise<{ path: string; file: File }[]> {
  const out: { path: string; file: File }[] = [];
  const walk = async (d: FileSystemDirectoryHandle, prefix: string, depth: number) => {
    if (depth > REF_MAX_DEPTH) return;
    for await (const [name, h] of (d as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
      if (!plainName(name) || out.length >= ZARR_MAX_FILES) continue;
      if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, `${prefix}${name}/`, depth + 1);
      else {
        out.push({ path: `${prefix}${name}`, file: await (h as FileSystemFileHandle).getFile() });
        if (out.length % 500 === 0) onCount?.(out.length);
      }
    }
  };
  await walk(dir, '', 0);
  return out;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Two names the same as an OS that ignores case compares them. */
export const sameName = (a: string, b: string) => nameKey(a) === nameKey(b);

/** "data", or "data (2)" for the second added folder of that name (the browser gives no path). */
export function labels(list: { id: string; name: string; added: number }[]): Map<string, string> {
  const out = new Map<string, string>();
  const seen = new Map<string, number>();
  for (const f of [...list].sort((a, b) => a.added - b.added || (a.id < b.id ? -1 : 1))) {
    const k = nameKey(f.name);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    out.set(f.id, n > 1 ? `${shownName(f.name)} (${n})` : shownName(f.name));
  }
  return out;
}

export type { MtxRoles };
