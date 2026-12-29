// Storage in a folder on this computer (HANDOFF "Storage in a folder on this computer"; docs/contracts/browser-storage.md
// "Folder"): Settings › Storage's "Keep new data in" (Browser storage | A folder), the connected folder (its handle kept
// in IndexedDB, never in the folder), its access on later visits (queryPermission; requestPermission only inside a
// click: Allow access, Load, Save), the first-time Move dialog, moves item by item (storage/moves.ts) with their strip,
// Stop and Retry, Stop using, the band on the Datasets and Start pages, and the place's words. The worker gets the
// folder's handle and the active place (backend.setStorageRoot); this page lists and moves through its own root.
// Not on hub or kernel setups (server files there): the option isn't shown. Folders need showDirectoryPicker (Chrome
// or Edge on a computer); elsewhere a muted line says so.
import { MAKE_BUSY } from './columns';
import { pageProfile } from '../backend';
import { sizeText } from '../memory';
import { fmtSize } from '../nb';
import { folderCopyFile, listFolderCopies, listFolderCopiesAll } from '../storage/folderCopies';
import { FileLibrary, opfsDir } from '../storage/library';
import { storageLock } from '../storage/lock';
import { itemsIn, moveItem, MoveError, type MoveItem, type MoveNote } from '../storage/moves';
import { openSclab, readMarker, StorageRoot, type Place } from '../storage/place';
import type { StoredCopy } from '../storage/copies';
import { runtime } from './runtime.svelte';
import { toasts } from './toasts.svelte';

/** The designer's words (verbatim). */
export const PLACE_TEXT = {
  keepIn: 'Keep new data in',
  browser: 'Browser storage',
  folder: 'A folder',
  changeFolder: 'Change folder…',
  stopFolder: 'Stop using folder…',
  unsupported: 'Folders need Chrome or Edge on a computer · data stays in browser storage',
  /** "pbmc-lab · 4 stored · 2.9 GB" (the name in mono, apart) */
  folderLine: (n: number, size: string) => `${n} stored · ${size}`,
  found: (n: number, folder: string) => `Found ${n} stored ${n === 1 ? 'dataset' : 'datasets'} in ${folder}`,
  foreign: (folder: string) => `${folder}/sclab holds other files · choose another folder`,
  moveTitle: (folder: string) => `Move browser storage to ${folder}?`,
  moveBody: (n: number, size: string) => (n ? `${n} ${n === 1 ? 'dataset' : 'datasets'} · ${size} · Files and snapshots included` : `Files · ${size}`),
  notNow: 'Not now',
  copy: 'Copy',
  move: 'Move',
  moveToFolder: 'Move to folder',
  moveToBrowser: 'Move to browser',
  moving: (i: number, n: number, name: string, size: string) => `Moving ${i} of ${n} · ${name} · ${size}`,
  stopped: (i: number, n: number) => `Stopped · moved ${i} of ${n}`,
  failed: (i: number, n: number, reason: string) => `Moved ${i} of ${n} · ${reason}`,
  /** the datasets moved, a file or restore point not (*invented*) */
  filesNotMoved: (reason: string) => `Files not moved · ${reason}`,
  /** a dropped file's Source */
  addedOutside: (folder: string) => `Added to ${folder} outside sclab`,
  diskFull: 'the disk is full',
  lost: (folder: string) => `access to ${folder} was lost`,
  unreadable: (name: string) => `${name} couldn't be read`,
  noRoom: (need: string, free: string) => `Not enough browser storage · needs ${need} · ${free} free`,
  stopTitle: (folder: string) => `Stop using ${folder}?`,
  stopBody: 'Its data stays in the folder · new data goes to browser storage',
  moveFirst: 'Move its data to this browser first',
  stopUsing: 'Stop using',
  cancel: 'Cancel',
  needsPermission: (folder: string) => `${folder} needs your permission again`,
  allow: 'Allow access',
  notConnected: 'Not connected',
  notSaved: (folder: string) => `Not saved · ${folder} isn't allowed`,
  notSavedGone: (folder: string) => `Not saved · ${folder} isn't found · moved or deleted`,
  denied: (folder: string) => `Access to ${folder} was denied`,
  notFound: (folder: string) => `${folder} isn't found · moved or deleted`,
  chooseFolder: 'Choose folder…',
  useBrowser: 'Use browser storage',
  folderNotFound: 'Folder not found',
  inFolderUsage: (n: number, folder: string, size: string) => `${n} stored in ${folder} · ${size}`,
  inBrowserUsage: (n: number, size: string) => `${n} stored in this browser · ${size}`,
  inFolder: (folder: string) => `In ${folder}`,
  inBrowser: 'In this browser',
  storedIn: (folder: string) => `Stored in ${folder}`,
  storedInBrowser: 'Stored in this browser',
  changed: 'Changed outside sclab',
  retry: 'Retry',
  stop: 'Stop',
  /** the end of a stored row's second line when both places hold data: "· in this browser" */
  rowInBrowser: 'in this browser',
  rowInFolder: (folder: string) => `in ${folder}`,
  movingFiles: (name: string) => `Moving files · ${name}`,
  movingRestore: 'Moving restore points',
  waitingToMove: 'Waiting to move · saving',
  moveCanceled: 'Stopped · nothing moved',
  /** the app's reason (state/columns.ts) */
  waitStep: MAKE_BUSY,
  /** a file dropped in the folder by hand: copied, left there */
  leftIn: (name: string, where: string) => `${name} left in ${where}`,
  /** invented: the other place holds another copy of the same dataset (both kept) */
  differs: (name: string, _where: string, other: string) => `${name} not moved · a different copy is already in ${other}`,
  thisBrowser: 'this browser',
  savingRestore: (size: string) => `Saving restore point · ${size}`,
  restoreFailed: (reason: string) => `Restore point not saved · ${reason}`,
  storedCopy: 'Stored copy',
  deleteStored: 'Delete stored copy',
  deleteStoredTitle: (name: string) => `Delete the stored copy of ${name}?`,
  deletedStored: (size: string) => `Deleted stored copy · ${size} freed`,
};
const T = PLACE_TEXT;

/** A stored size: "28 B", "24 KB" under 1 MB (sizeText's "0 MB" says nothing there), else sizeText's. */
export const placeSize = (bytes: number) => (bytes < 1e6 ? fmtSize(Math.max(0, Math.round(bytes))) : sizeText(bytes));

/** 'granted': readable; 'prompt': Chrome needs a click to allow it again; 'denied': refused; 'not-found': moved or
 *  deleted. */
export type Access = 'granted' | 'prompt' | 'denied' | 'not-found';

/** What is kept between visits (IndexedDB): the picked folder (its name), the sclab folder's handle, the marker's
 *  created time (tells this folder's entries from another's) and the active place. */
export interface SavedPlace {
  picked: FileSystemDirectoryHandle;
  dir: FileSystemDirectoryHandle;
  name: string;
  key: string;
  active: Place;
}

/** A small key-value store (IndexedDB; tests: a Map). */
export interface PlaceStore {
  get(): Promise<SavedPlace | null>;
  set(v: SavedPlace | null): Promise<void>;
}

const DB = 'sclab-storage-place';
function idbStore(): PlaceStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  const run = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const req = fn(db.transaction('kv', mode).objectStore('kv'));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  };
  return {
    get: () => run<SavedPlace | undefined>('readonly', (s) => s.get('folder')).then((v) => v ?? null),
    set: (v) => run<void>('readwrite', (s) => (v ? s.put(v, 'folder') : s.delete('folder'))),
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Stand-ins for the picker and the permission answers: the dev server and node tests only (a production page uses
 *  the browser's; a test there can still replace window.showDirectoryPicker). */
const hooks = (): any => (import.meta.env.DEV || typeof window === 'undefined' ? globalThis : {});

/** The browser's folder picker; dev builds and tests may stand in (window.__sclabPickFolder). */
function picker(): ((o: object) => Promise<FileSystemDirectoryHandle>) | null {
  const g = globalThis as any;
  if (typeof hooks().__sclabPickFolder === 'function') return hooks().__sclabPickFolder;
  return typeof g.showDirectoryPicker === 'function' ? (o) => g.showDirectoryPicker(o) : null;
}

/** A handle's access: queryPermission, or (dev and tests) window.__sclabFolderAccess. */
async function queryAccess(h: FileSystemDirectoryHandle): Promise<PermissionState> {
  const g = hooks();
  if (typeof g.__sclabFolderAccess === 'string') return g.__sclabFolderAccess;
  return typeof (h as any).queryPermission === 'function' ? (h as any).queryPermission({ mode: 'readwrite' }) : 'granted';
}
async function requestAccess(h: FileSystemDirectoryHandle): Promise<PermissionState> {
  const g = hooks();
  if (typeof g.__sclabFolderRequest === 'function') return g.__sclabFolderRequest();
  return typeof (h as any).requestPermission === 'function' ? (h as any).requestPermission({ mode: 'readwrite' }) : 'granted';
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** A move: its items, how far it got (datasets: the counts say datasets; files and restore points move along). */
interface Moving {
  to: Place;
  mode: 'copy' | 'move';
  items: MoveItem[];
  /** items done */
  done: number;
  /** datasets done, of `datasets` */
  doneDatasets: number;
  datasets: number;
}

class StoragePlace {
  /** where new data goes */
  active = $state<Place>('browser');
  /** the connected folder (null: none) */
  saved = $state.raw<SavedPlace | null>(null);
  /** its access now (null: no folder) */
  access = $state<Access | null>(null);
  /** read from IndexedDB */
  ready = $state(false);
  /** a foreign sclab folder picked: the line under the control */
  error = $state('');
  /** the first-time dialog (browser storage holds data) */
  moveAsk = $state.raw<{ n: number; bytes: number } | null>(null);
  /** Stop using's dialog: its option, and why it is off ('' on) */
  stopAsk = $state.raw<{ moveFirst: boolean; block: string } | null>(null);
  /** a move under way */
  moving = $state.raw<Moving | null>(null);
  /** the item moving and its bytes done */
  movingNow = $state.raw<{ item: MoveItem; done: number } | null>(null);
  /** a move waiting for the storage calls under way (a save) before it starts: the strip "Waiting to move · saving" */
  waiting = $state(false);
  /** why no move can start now ('' it can): a step running (set by steps.svelte.ts) */
  moveBlock: () => string = () => '';
  private abortWait: AbortController | null = null;
  /** a move that stopped on a failure: "Moved 2 of 4 · the disk is full" and Retry; a restore point not saved (Retry
   *  null: nothing to retry now) */
  failure = $state.raw<{ text: string; retry: (() => Promise<unknown>) | null } | null>(null);
  /** what the last move left as it was ("<name> left in <folder>"), under the strip until the next move */
  notes = $state.raw<string[]>([]);
  /** a restore point being written to the folder for over 2 s: the strip's text */
  saving = $state('');
  /** the folder's files that can't be read (a record or a files.json entry): "<name> couldn't be read" */
  unreadable = $state.raw<string[]>([]);
  /** the page's root (listing, moves); the worker has its own */
  readonly root = new StorageRoot();
  /** where the folder is kept between visits (tests: another) */
  store: PlaceStore = idbStore();

  /** The browser has a folder picker (Chrome or Edge on a computer). */
  get supported(): boolean {
    return !!picker();
  }

  /** Hub and kernel setups use server files: no option. */
  get shown(): boolean {
    return runtime.backend.kind !== 'kernel' && !pageProfile();
  }

  /** The folder's name ('' none). */
  get name(): string {
    return this.saved?.name ?? '';
  }

  /** The connected folder's key (its marker's created time; '' none). */
  get key(): string {
    return this.saved?.key ?? '';
  }

  /** The folder is connected and readable. */
  get granted(): boolean {
    return !!this.saved && this.access === 'granted';
  }

  /** The band on the Datasets and Start pages; null: none. */
  get band(): { text: string; actions: { label: string; run: () => void }[] } | null {
    if (!this.saved || !this.shown || this.access === 'granted' || !this.access) return null;
    const f = this.name;
    if (this.access === 'not-found')
      return {
        text: T.notFound(f),
        actions: [
          { label: T.chooseFolder, run: () => void this.choose() },
          { label: T.useBrowser, run: () => void this.useBrowser() },
        ],
      };
    return { text: this.access === 'denied' ? T.denied(f) : T.needsPermission(f), actions: [{ label: T.allow, run: () => void this.allow() }] };
  }

  /** A folder entry's tag while the folder isn't readable ('' readable). */
  get entryTag(): string {
    if (!this.saved || this.access === 'granted') return '';
    return this.access === 'not-found' ? T.folderNotFound : T.notConnected;
  }

  // ------------------------------------------------------------ start, the worker's root

  /** Read the folder kept from the last visit and its access now (no prompt: queryPermission). */
  async init(): Promise<void> {
    try {
      const s = this.shown ? await this.store.get() : null;
      if (s?.dir) {
        this.saved = s;
        this.active = s.active === 'folder' ? 'folder' : 'browser';
        this.access = await this.check(s.dir, await queryAccess(s.dir).catch(() => 'prompt' as PermissionState));
      }
    } catch (e) {
      console.warn('storage folder: not read', e);
    } finally {
      this.ready = true;
      this.push();
    }
  }

  /** Access to a folder: a granted one still there with its marker, else not found. */
  private async check(dir: FileSystemDirectoryHandle, state: PermissionState): Promise<Access> {
    if (state !== 'granted') return state === 'denied' ? 'denied' : 'prompt';
    try {
      return (await readMarker(dir)) ? 'granted' : 'not-found';
    } catch (e) {
      const n = (e as Error)?.name;
      return n === 'NotAllowedError' || n === 'SecurityError' ? 'prompt' : 'not-found';
    }
  }

  /** Read the folder's access again (the Datasets page opened, the window focused): moved or deleted shows. */
  async recheck(): Promise<void> {
    const s = this.saved;
    if (!s || this.access !== 'granted') return;
    const a = await this.check(s.dir, 'granted');
    if (a !== this.access) {
      this.access = a;
      this.push();
    }
  }

  /** The worker's root and the page's: the folder only while readable; the active place as chosen. */
  push() {
    const dir = this.granted ? this.saved!.dir : null;
    const active: Place = this.shown && this.saved ? this.active : 'browser';
    this.root.set(dir, active, this.name);
    runtime.backend.setStorageRoot?.(dir, active, this.name);
  }

  private async persist() {
    await this.store.set(this.saved ? { ...this.saved, active: this.active } : null).catch((e) => console.warn('storage folder: not kept', e));
  }

  // ------------------------------------------------------------ choosing a folder

  /** "A folder", "Change folder…", "Choose folder…": the browser's folder picker (in the click). A refused or closed
   *  picker: nothing changes. */
  async choose(): Promise<void> {
    const pick = picker();
    if (!pick || this.moving) return;
    let picked: FileSystemDirectoryHandle;
    try {
      picked = await pick({ id: 'sclab-storage', mode: 'readwrite', startIn: 'documents' });
    } catch {
      return; // closed, or a system folder the browser refused (it says so itself)
    }
    this.error = '';
    let r;
    try {
      r = await openSclab(picked);
    } catch (e) {
      toasts.push('error', T.lost(picked.name));
      console.warn('storage folder: not opened', e);
      return;
    }
    if (!r.ok) {
      this.error = T.foreign(picked.name);
      return;
    }
    this.saved = { picked, dir: r.dir, name: picked.name, key: r.marker.created, active: 'folder' };
    this.access = 'granted';
    this.active = 'folder';
    await this.persist();
    this.push();
    const found = r.created ? 0 : await listFolderCopies(await this.root.dir('datasets', 'folder', true)).then((c) => c.length, () => 0);
    if (found) toasts.push('info', T.found(found, picked.name));
    this.changed();
    // browser storage holds data: Move, Copy or Not now
    const items = await itemsIn(this.root, 'browser').catch(() => [] as MoveItem[]);
    if (items.length) this.moveAsk = { n: items.filter((i) => i.kind === 'dataset').length, bytes: items.reduce((s, i) => s + i.bytes, 0) };
  }

  /** "Browser storage": new data goes there; the folder stays connected and listed. */
  async useBrowserPlace() {
    if (this.active === 'browser') return;
    this.active = 'browser';
    await this.persist();
    this.push();
    this.changed();
  }

  /** "A folder" picked while a folder is connected: it is active again (a folder that needs a click: allowed first). */
  async useFolderPlace() {
    if (!this.saved) return this.choose();
    if (this.access !== 'granted' && !(await this.allow())) return;
    this.active = 'folder';
    await this.persist();
    this.push();
    this.changed();
  }

  /** The band's "Use browser storage" (the folder not found): the folder forgotten, browser storage active. */
  async useBrowser() {
    this.saved = null;
    this.access = null;
    this.active = 'browser';
    await this.persist();
    this.push();
    this.changed();
  }

  /** Allow access (in the click): requestPermission. */
  async allow(): Promise<boolean> {
    const s = this.saved;
    if (!s) return false;
    // no answer (no user gesture left, the folder gone): the access as it was
    const st = await requestAccess(s.dir).catch(() => null);
    if (st == null) return false;
    this.access = st === 'granted' ? await this.check(s.dir, 'granted') : st === 'denied' ? 'denied' : 'prompt';
    this.push();
    this.changed();
    return this.access === 'granted';
  }

  /** Before a Load or a Save from a click: a folder that needs permission asks in that click. false: not allowed. */
  async ensure(place: Place | null = this.active): Promise<boolean> {
    if (place !== 'folder' || !this.saved || !this.shown) return true;
    if (this.access === 'granted') return true;
    if (this.access === 'not-found') return false;
    return this.allow();
  }

  /** Save into `place` (a copy's own place, else the active one): the folder allowed in this click, else the toast and
   *  false (nothing saved). A folder copy asks even when browser storage is active; a folder not found refuses. */
  async ensureSave(place: Place = this.active): Promise<boolean> {
    if (place !== 'folder' || !this.saved || !this.shown) return true;
    if (await this.ensure('folder')) return true;
    toasts.push('warning', this.access === 'not-found' ? T.notSavedGone(this.name) : T.notSaved(this.name));
    return false;
  }

  /** Stored data changed (a folder chosen, a move): the listing is read again. */
  onChange: () => void | Promise<void> = () => {};
  private changed() {
    this.onChange();
  }

  // ------------------------------------------------------------ the folder's copies

  /** The folder's dataset copies (none while it isn't readable: its state goes to `access`). A file that can't be read
   *  (its record, a files.json entry) is skipped and named in `unreadable`; only the folder itself gone or not allowed
   *  changes its state. */
  async folderCopies(): Promise<StoredCopy[]> {
    if (!this.granted || !this.shown) return [];
    let out: StoredCopy[];
    try {
      const { copies, bad } = await listFolderCopiesAll(await this.root.dir('datasets', 'folder', true));
      const lib = new FileLibrary(opfsDir(await this.root.libRoot('folder')), (sha, n) => `/files/${sha}/${n}`, undefined, 'flat');
      await lib.list().catch(() => []);
      this.unreadable = [...bad, ...lib.unreadable];
      out = copies;
    } catch (e) {
      const x = e as { name?: string; type?: string };
      const n = x?.name ?? x?.type;
      if (n === 'NotAllowedError' || n === 'SecurityError') this.access = 'prompt';
      else if (n === 'NotFoundError' || n === 'FolderLost') this.access = 'not-found';
      else {
        console.warn('storage folder: not read', e);
        return [];
      }
      this.push();
      return [];
    }
    return out;
  }

  /** A file dropped in the folder by hand (copy `id`), to open as a file is; null: not readable now. */
  async droppedFile(id: string): Promise<File | null> {
    if (!this.granted) return null;
    try {
      return await folderCopyFile(await this.root.dir('datasets', 'folder'), id);
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------ moving

  /** The first-time dialog's buttons. */
  answerMove(choice: 'not-now' | 'copy' | 'move') {
    // Copy and Move are off while a step runs (the dialog stays)
    if (choice !== 'not-now' && this.moveOff) return;
    this.moveAsk = null;
    if (choice !== 'not-now') void this.moveAll('folder', choice);
  }

  /** Why Move / Copy / Move to folder are off now ('' on): a step running ("Wait for the running step"). */
  get moveOff(): string {
    return this.moveBlock();
  }

  /** Everything in the other place to `to` (Move or Copy), item by item. */
  async moveAll(to: Place, mode: 'copy' | 'move' = 'move'): Promise<boolean> {
    if (this.moveOff) return false;
    const from: Place = to === 'folder' ? 'browser' : 'folder';
    let items: MoveItem[];
    try {
      items = await itemsIn(this.root, from);
    } catch (e) {
      this.fail(0, 0, e, () => this.moveAll(to, mode));
      return false;
    }
    return this.run(items, from, to, mode, () => this.moveAll(to, mode));
  }

  /** One dataset copy to the other place (an entry's Storage tab: Move to folder · Move to browser): the copy in the
   *  row's place (`to`'s other). */
  async moveCopy(id: string, to: Place): Promise<boolean> {
    if (this.moveOff) return false;
    if (to === 'folder' && !(await this.ensure('folder'))) return false;
    const from: Place = to === 'folder' ? 'browser' : 'folder';
    const it = (await itemsIn(this.root, from).catch(() => [] as MoveItem[])).find((i) => i.kind === 'dataset' && i.id === id);
    if (!it) return false;
    return this.run([it], from, to, 'move', () => this.moveCopy(id, to));
  }

  /** Room in browser storage for `bytes` ('' enough or not known; else the refusal). */
  async roomFor(bytes: number): Promise<string> {
    try {
      const e = await navigator.storage?.estimate?.();
      if (e?.quota == null || e.usage == null) return '';
      const free = Math.max(0, e.quota - e.usage);
      return free < bytes * 1.1 ? T.noRoom(placeSize(bytes), placeSize(free)) : '';
    } catch {
      return '';
    }
  }

  private async run(items: MoveItem[], from: Place, to: Place, mode: 'copy' | 'move', retry: () => Promise<unknown>): Promise<boolean> {
    if (this.moving || this.waiting || this.moveOff) return false;
    this.failure = null;
    this.notes = [];
    if (!items.length) return true;
    if (to === 'browser') {
      const no = await this.roomFor(items.reduce((s, i) => s + i.bytes, 0));
      if (no) {
        this.failure = { text: no, retry };
        return false;
      }
    }
    // counted: datasets (files and restore points move along uncounted); none: the items themselves
    const datasets = items.filter((i) => i.kind === 'dataset').length || items.length;
    const m: Moving = { to, mode, items, done: 0, doneDatasets: 0, datasets };
    this.stopReq = false;
    const abort = (this.abortWait = new AbortController());
    const notes: string[] = [];
    let started = false;
    try {
      // one writer of stored data: Python's storage calls wait for the move, the move for a save under way (the strip
      // "Waiting to move · saving"; Stop gives up the wait: nothing moved, "Move canceled")
      return await storageLock.exclusive(
        async () => {
          this.waiting = false;
          started = true;
          for (const it of items) {
            if (this.stopReq) {
              toasts.push('info', T.stopped(m.doneDatasets, datasets));
              return false;
            }
            // the counts and the item together (a copy: the strip never reads a count ahead of its item)
            this.moving = { ...m };
            this.movingNow = { item: it, done: 0 };
            let note: MoveNote | null;
            try {
              note = await moveItem(this.root, it, from, to, mode, (done) => (this.movingNow = { item: it, done }));
            } catch (e) {
              // the datasets all moved, a file or restore point not: "Files not moved · <reason>"
              const filesOnly = it.kind !== 'dataset' && !items.slice(m.done).some((i) => i.kind === 'dataset');
              this.fail(m.doneDatasets, datasets, e, retry, it, filesOnly);
              return false;
            }
            if (note) notes.push(this.noteText(note, from, to));
            m.done++;
            if (it.kind === 'dataset' || datasets === items.length) m.doneDatasets++;
          }
          return true;
        },
        () => (this.waiting = true),
        abort.signal,
      );
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') throw e;
      toasts.push('info', T.moveCanceled);
      return false;
    } finally {
      this.abortWait = null;
      this.waiting = false;
      this.notes = notes;
      this.moving = null;
      this.movingNow = null;
      if (started) {
        this.push(); // the worker opens its Files library again
        this.changed();
      }
    }
  }

  private where(place: Place): string {
    return place === 'folder' ? this.name : T.thisBrowser;
  }

  private noteText(n: MoveNote, from: Place, to: Place): string {
    return n.kind === 'adopted' ? T.leftIn(n.name, this.where(from)) : T.differs(n.name, this.where(from), this.where(to));
  }

  private fail(done: number, n: number, e: unknown, retry: () => Promise<unknown>, it?: MoveItem, filesOnly = false) {
    const reason = e instanceof MoveError ? e.message : it ? T.unreadable(it.name) : T.lost(this.name);
    if (!(e instanceof MoveError)) console.warn('storage move', e);
    if (e instanceof MoveError && e.reason === 'lost') {
      this.access = 'prompt';
      this.push();
    }
    this.failure = { text: filesOnly ? T.filesNotMoved(reason) : T.failed(done, n, reason), retry: () => ((this.failure = null), retry()) };
  }

  /** Stop: a move ends after the item in progress; one still waiting for a save gives up (nothing moved). */
  stopMove() {
    if (this.moving) this.stopReq = true;
    else if (this.waiting) this.abortWait?.abort();
  }
  private stopReq = false;

  /** The strip's text ('' none): a dataset "Moving 2 of 4 · pbmc · 1.2 GB" (datasets counted), a file "Moving files ·
   *  labels.csv", a restore point "Moving restore points"; a slow restore point "Saving restore point · 1.2 GB". */
  get strip(): string {
    const m = this.moving;
    const now = this.movingNow;
    if (this.waiting) return T.waitingToMove;
    if (!m || !now) return this.saving;
    const it = now.item;
    if (it.kind === 'file') return T.movingFiles(it.name);
    if (it.kind !== 'dataset') return T.movingRestore;
    return T.moving(m.doneDatasets + 1, m.datasets, it.name, placeSize(it.bytes));
  }

  /** Stop shows (a move; a restore point being saved has none). */
  get stoppable(): boolean {
    return !!this.moving || this.waiting;
  }

  /** The strip's share done (0–1). */
  get stripShare(): number {
    const m = this.moving;
    const now = this.movingNow;
    if (!m || !now) return 0;
    const total = m.items.reduce((s, i) => s + i.bytes, 0) || 1;
    const before = m.items.slice(0, m.done).reduce((s, i) => s + i.bytes, 0);
    return Math.min(1, (before + now.done) / total);
  }

  /** A restore point being written into the folder (steps.svelte.ts): over 2 s, the strip "Saving restore point ·
   *  1.2 GB" until it ends; a failure: "Restore point not saved · <reason>" with Retry (`retry`: null when there is
   *  nothing to retry any more). */
  async restorePoint<T>(bytes: number | null, save: () => Promise<T>, retry: (() => Promise<unknown>) | null, ms = 2000): Promise<T> {
    if (this.active !== 'folder' || !this.saved || !this.shown) return save();
    const timer = setTimeout(() => (this.saving = bytes ? T.savingRestore(placeSize(bytes)) : T.savingRestore('…')), ms);
    try {
      const out = await save();
      if (this.failure?.text.startsWith('Restore point not saved')) this.failure = null;
      return out;
    } catch (e) {
      const x = e as { message?: string; type?: string };
      const reason = x?.type === 'FolderLost' || x?.type === 'DiskFull' ? String(x.message) : String(x?.message ?? e);
      this.failure = { text: T.restoreFailed(reason), retry: retry ? () => ((this.failure = null), retry()) : null };
      throw e;
    } finally {
      clearTimeout(timer);
      this.saving = '';
    }
  }

  // ------------------------------------------------------------ stop using the folder

  async askStop() {
    let block = '';
    try {
      const items = this.granted ? await itemsIn(this.root, 'folder') : [];
      block = items.length ? await this.roomFor(items.reduce((s, i) => s + i.bytes, 0)) : '';
    } catch {
      block = T.lost(this.name);
    }
    this.stopAsk = { moveFirst: false, block };
  }

  /** "Stop using": its data moved first when asked (a failed move: still connected); then forgotten, browser storage
   *  active. The folder's entries leave the list (choosing it again brings them back). */
  async confirmStop() {
    const ask = this.stopAsk;
    this.stopAsk = null;
    if (!ask) return;
    if (ask.moveFirst && !ask.block) {
      if (this.moveOff || !(await this.moveAll('browser', 'move'))) return;
      // read again while the folder is still connected: the moved entries follow their data into this browser
      await this.onChange();
    }
    await this.useBrowser();
  }

  // ------------------------------------------------------------ status words

  /** Usage lines by place ("4 stored in pbmc-lab · 2.9 GB", "2 stored in this browser · 0.4 GB"), each only when that
   *  place holds data; null: no folder (the usual line). */
  usageLines(copies: StoredCopy[]): string[] | null {
    if (!this.saved || !this.shown) return null;
    const f = copies.filter((c) => c.place === 'folder');
    const b = copies.filter((c) => c.place !== 'folder');
    const sum = (l: StoredCopy[]) => placeSize(l.reduce((s, c) => s + c.bytes, 0));
    return [...(f.length ? [T.inFolderUsage(f.length, this.name, sum(f))] : []), ...(b.length ? [T.inBrowserUsage(b.length, sum(b))] : [])];
  }

  /** Where new Files go: "In pbmc-lab" or "In this browser" ('' no folder option here). */
  get filesHead(): string {
    if (!this.shown || !this.saved) return '';
    return this.active === 'folder' ? T.inFolder(this.name) : T.inBrowser;
  }
}

export const storagePlace = new StoragePlace();
