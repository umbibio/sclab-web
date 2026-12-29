// Where stored data lives (HANDOFF "Storage in a folder on this computer"; docs/contracts/browser-storage.md): browser
// storage (OPFS, its layout unchanged) or one folder on this computer the user picked (File System Access API,
// Chromium on a computer). The app works only inside the picked folder's `sclab/` subfolder, marked by
// sclab-storage.json; a picked folder that holds the marker itself is used directly. One place is active: new saves,
// copies, restore points and Files go there. Both places can hold dataset copies.
//
// Folder layout (relative names only, so a copied `sclab/` folder reads the same elsewhere):
//   sclab-storage.json        {"v":1,"created":"…"}
//   datasets/<name> (<short id>).h5ad + .json   a stored copy and its record (storage/folderCopies.ts)
//   files.json + files/<original name>          the Files library (storage/library.ts, flat layout)
//   snapshots/<id>.h5ad                         restore points
//   snapshots/start-over/<id>.h5                Start over's kept columns
//
// Shared by the page, the Pyodide worker and the tests (a fake directory handle): no DOM, no Svelte.

export type Place = 'browser' | 'folder';
/** What is stored: dataset copies, the Files library, restore points, Start over's kept columns. */
export type StoreKind = 'datasets' | 'files' | 'restore' | 'start-over';

export const SCLAB_DIR = 'sclab';
export const MARKER = 'sclab-storage.json';
/** The Files library's index in the folder (beside files/). */
export const FOLDER_FILES_INDEX = 'files.json';

export interface Marker {
  v: 1;
  /** ISO 8601; also tells this folder from another sclab folder */
  created: string;
}

/** OPFS folders (unchanged) and the folder's, by what they hold. */
export const OPFS_PATH: Record<StoreKind, string[]> = {
  datasets: ['sclab-datasets'],
  files: ['sclab-files'],
  restore: ['sclab-restore-points'],
  'start-over': ['sclab-start-over'],
};
export const FOLDER_PATH: Record<StoreKind, string[]> = {
  datasets: ['datasets'],
  files: ['files'],
  restore: ['snapshots'],
  'start-over': ['snapshots', 'start-over'],
};

/** An error the app shows as it is ({type, message}, as a backend's). */
export interface PlaceError {
  type: 'FolderLost' | 'DiskFull' | 'FolderForeign' | 'NotOurs' | 'CopyLost';
  message: string;
}

const err = (type: PlaceError['type'], message: string): PlaceError => ({ type, message });

/** A failure of a folder read or write as the move's reasons say it (HANDOFF "Moving"); null: not one of those. */
export function folderError(e: unknown, folder: string): PlaceError | null {
  const x = e as { name?: string; type?: string; message?: string } | null;
  if (x?.type === 'FolderLost' || x?.type === 'DiskFull') return x as PlaceError;
  const name = x?.name ?? '';
  if (name === 'QuotaExceededError' || /no space left|disk is full|quota/i.test(x?.message ?? '')) return err('DiskFull', 'the disk is full');
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotFoundError' || name === 'InvalidStateError') return err('FolderLost', `access to ${folder} was lost`);
  return null;
}

// ------------------------------------------------------------------ names

/** Windows' reserved device names (with or without an extension). */
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i;

/** A name as a file name on every OS: characters illegal on Windows or macOS (and control characters) become "-",
 *  no leading dot, no trailing dot or space, a reserved Windows name gets "-", at most `maxBytes` bytes of UTF-8 (whole
 *  characters). Empty: `fallback`. */
export function safeName(name: string, maxBytes = 150, fallback = 'dataset'): string {
  let s = String(name ?? '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '-')
    .trim()
    .replace(/^\.+/, (m) => '-'.repeat(m.length));
  let out = '';
  let bytes = 0;
  for (const ch of s) {
    const b = new TextEncoder().encode(ch).length;
    if (bytes + b > maxBytes) break;
    out += ch;
    bytes += b;
  }
  s = out.replace(/[. ]+$/, '');
  if (!s) s = fallback;
  if (RESERVED.test(s)) s = s.replace(/^([^.]*)/, '$1-');
  return s;
}

/** A name as an OS that ignores case compares it (macOS, Windows): NFC, lower case. Names are compared this way before
 *  any write, so "Markers.csv" never opens "markers.csv". */
export const nameKey = (name: string) => String(name ?? '').normalize('NFC').toLowerCase();

/** `name`, or "name (2)", "name (3)" … before the extension, the first not in `taken`. */
export function freeFileName(name: string, taken: (n: string) => boolean): string {
  if (!taken(name)) return name;
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let i = 2; ; i++) {
    const n = `${stem} (${i})${ext}`;
    if (!taken(n)) return n;
  }
}

// ------------------------------------------------------------------ the marker, the sclab folder

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function writeJson(dir: FileSystemDirectoryHandle, name: string, value: unknown): Promise<void> {
  await writeFileSafe(dir, name, async (fh) => {
    const w = await (fh as any).createWritable();
    try {
      await w.write(new TextEncoder().encode(JSON.stringify(value)));
      await w.close();
    } catch (e) {
      await w.abort?.().catch(() => {});
      throw e;
    }
  });
}

/** The most bytes a .json of the folder is read for (a record, files.json, the marker): a larger one isn't read. */
export const MAX_JSON = 2 ** 20;

/** A .json of the folder (its contents untrusted: the caller checks them). Over MAX_JSON: NotReadableError. */
export async function readJson(dir: FileSystemDirectoryHandle, name: string): Promise<unknown> {
  const f = await (await dir.getFileHandle(name)).getFile();
  if (f.size > MAX_JSON) throw Object.assign(new Error(`${name} is over 1 MB`), { name: 'NotReadableError' });
  return JSON.parse(await f.text());
}

/** A file written whole through createWritable; a file made for it is removed again when the write fails (no empty
 *  or partial file left). */
export async function writeFileSafe(dir: FileSystemDirectoryHandle, name: string, write: (fh: FileSystemFileHandle) => Promise<void>): Promise<void> {
  let had = true;
  try {
    await dir.getFileHandle(name);
  } catch (e) {
    if ((e as Error)?.name !== 'NotFoundError') throw e;
    had = false;
  }
  const fh = await dir.getFileHandle(name, { create: true });
  try {
    await write(fh);
  } catch (e) {
    if (!had) await dir.removeEntry(name).catch(() => {});
    throw e;
  }
}

/** The folder's marker; null: none (or not one this version reads). Throws when the folder can't be read. */
export async function readMarker(dir: FileSystemDirectoryHandle): Promise<Marker | null> {
  let v: any;
  try {
    v = await readJson(dir, MARKER);
  } catch (e) {
    const n = (e as Error)?.name;
    if (n === 'NotFoundError' || n === 'TypeMismatchError' || n === 'NotReadableError' || e instanceof SyntaxError) return null;
    throw e;
  }
  return v && v.v === 1 && typeof v.created === 'string' ? { v: 1, created: v.created } : null;
}

export type OpenSclab =
  | { ok: true; dir: FileSystemDirectoryHandle; marker: Marker; created: boolean }
  | { ok: false; reason: 'foreign' };

/** The sclab folder of a picked folder: the picked folder itself when it holds the marker, else its `sclab/` (made
 *  with the marker when missing). A `sclab/` without the marker (someone else's): refused, nothing written. */
export async function openSclab(picked: FileSystemDirectoryHandle, now = () => new Date().toISOString()): Promise<OpenSclab> {
  const own = await readMarker(picked);
  if (own) return { ok: true, dir: picked, marker: own, created: false };
  let sub: FileSystemDirectoryHandle | null = null;
  try {
    sub = await picked.getDirectoryHandle(SCLAB_DIR);
  } catch (e) {
    const n = (e as Error)?.name;
    if (n === 'TypeMismatchError') return { ok: false, reason: 'foreign' }; // a file named sclab
    if (n !== 'NotFoundError') throw e;
  }
  if (sub) {
    const m = await readMarker(sub);
    return m ? { ok: true, dir: sub, marker: m, created: false } : { ok: false, reason: 'foreign' };
  }
  sub = await picked.getDirectoryHandle(SCLAB_DIR, { create: true });
  const marker: Marker = { v: 1, created: now() };
  await writeJson(sub, MARKER, marker);
  return { ok: true, dir: sub, marker, created: true };
}

/** Walk `path` under `dir` (made when `create`). */
export async function subDir(dir: FileSystemDirectoryHandle, path: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
  let d = dir;
  for (const p of path) d = await d.getDirectoryHandle(p, { create });
  return d;
}

// ------------------------------------------------------------------ the active root

/**
 * The two places and which one is active. Every read and write of stored data goes through here (the worker; the
 * page's listing and moves): browser storage is navigator.storage.getDirectory(); the folder is the sclab folder's
 * handle (permission granted on the page), its marker checked before the first use of each handle, so nothing is
 * ever written outside a marked sclab folder.
 */
export class StorageRoot {
  folder: FileSystemDirectoryHandle | null = null;
  /** the picked folder's name, for messages */
  name = '';
  active: Place = 'browser';
  private checked: Promise<void> | null = null;

  constructor(private readonly opfs: () => Promise<FileSystemDirectoryHandle> = () => navigator.storage.getDirectory()) {}

  set(folder: FileSystemDirectoryHandle | null, active: Place, name = '') {
    this.folder = folder;
    this.name = name || folder?.name || '';
    // the folder stays active without access: its writes fail (FolderLost), none goes to the browser unasked
    this.active = active;
    this.checked = null;
  }

  /** The sclab folder, its marker checked. Throws FolderLost (no folder, no access, the marker gone). */
  async folderDir(): Promise<FileSystemDirectoryHandle> {
    const f = this.folder;
    if (!f) throw err('FolderLost', `access to ${this.name || 'the folder'} was lost`);
    if (!this.checked)
      this.checked = readMarker(f).then(
        (m) => {
          if (!m) throw err('FolderLost', `access to ${this.name} was lost`);
        },
        (e) => {
          throw folderError(e, this.name) ?? e;
        },
      );
    const c = this.checked;
    try {
      await c;
    } catch (e) {
      if (this.checked === c) this.checked = null; // checked again next time (access allowed again)
      throw e;
    }
    return f;
  }

  /** The folder of `kind` in `place` (made when `create`; not made: NotFoundError). */
  async dir(kind: StoreKind, place: Place = this.active, create = true): Promise<FileSystemDirectoryHandle> {
    if (place === 'folder') return subDir(await this.folderDir(), FOLDER_PATH[kind], create);
    return subDir(await this.opfs(), OPFS_PATH[kind], create);
  }

  /** The Files library's root: OPFS sclab-files/ (one folder per fingerprint), or the sclab folder (files.json and
   *  files/). */
  async libRoot(place: Place = this.active): Promise<FileSystemDirectoryHandle> {
    return place === 'folder' ? this.folderDir() : this.dir('files', 'browser');
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
