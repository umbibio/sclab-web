// Storage in a folder on this computer (HANDOFF "Storage in a folder on this computer"; docs/contracts/browser-storage.md
// "Folder"): Settings › Storage's "Keep new data in" (Browser storage | A folder), the connected folder (its handle kept
// in IndexedDB, never in the folder), its access on later visits (queryPermission; requestPermission only inside a
// click: Allow access, Load, Save), the first-time Move dialog, moves item by item (storage/moves.ts) with their strip,
// Stop and Retry, Stop using, the band on the Datasets and Start pages, and the place's words. The worker gets the
// folder's handle and the active place (backend.setStorageRoot); this page lists and moves through its own root.
// Not on hub or kernel setups (server files there): the option isn't shown. Folders need showDirectoryPicker (Chrome
// or Edge on a computer); elsewhere a muted line says so.
import { pageProfile } from '../backend';
import { sizeText } from '../memory';
import { listFolderCopies } from '../storage/folderCopies';
import { itemsIn, moveItem, MoveError, type MoveItem } from '../storage/moves';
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
  moveBody: (n: number, size: string) => `${n} ${n === 1 ? 'dataset' : 'datasets'} · ${size} · Files and snapshots included`,
  notNow: 'Not now',
  copy: 'Copy',
  move: 'Move',
  moveToFolder: 'Move to folder',
  moveToBrowser: 'Move to browser',
  moving: (i: number, n: number, name: string, size: string) => `Moving ${i} of ${n} · ${name} · ${size}`,
  stopped: (i: number, n: number) => `Stopped · moved ${i} of ${n}`,
  failed: (i: number, n: number, reason: string) => `Moved ${i} of ${n} · ${reason}`,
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
};
const T = PLACE_TEXT;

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

/** A move: its items, how far it got, Stop asked. */
interface Moving {
  to: Place;
  mode: 'copy' | 'move';
  items: MoveItem[];
  /** items done */
  done: number;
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
  /** a move that stopped on a failure: "Moved 2 of 4 · the disk is full" and Retry */
  failure = $state.raw<{ text: string; retry: () => Promise<unknown> } | null>(null);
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

  /** Save while the folder is active: allowed in this click, else the toast and false (nothing saved). */
  async ensureSave(): Promise<boolean> {
    if (this.active !== 'folder' || !this.saved || !this.shown) return true;
    if (await this.ensure('folder')) return true;
    toasts.push('warning', T.notSaved(this.name));
    return false;
  }

  /** Stored data changed (a folder chosen, a move): the listing is read again. */
  onChange: () => void = () => {};
  private changed() {
    this.onChange();
  }

  // ------------------------------------------------------------ the folder's copies

  /** The folder's dataset copies (none while it isn't readable: its state goes to `access`). */
  async folderCopies(): Promise<StoredCopy[]> {
    if (!this.granted || !this.shown) return [];
    try {
      return await listFolderCopies(await this.root.dir('datasets', 'folder', true));
    } catch (e) {
      const n = (e as { name?: string; type?: string })?.name ?? (e as { type?: string })?.type;
      this.access = n === 'NotAllowedError' || n === 'SecurityError' ? 'prompt' : 'not-found';
      this.push();
      return [];
    }
  }

  // ------------------------------------------------------------ moving

  /** The first-time dialog's buttons. */
  answerMove(choice: 'not-now' | 'copy' | 'move') {
    this.moveAsk = null;
    if (choice !== 'not-now') void this.moveAll('folder', choice);
  }

  /** Everything in the other place to `to` (Move or Copy), item by item. */
  async moveAll(to: Place, mode: 'copy' | 'move' = 'move'): Promise<boolean> {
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

  /** One dataset copy to the other place (an entry's Storage tab: Move to folder · Move to browser). */
  async moveCopy(id: string, to: Place): Promise<boolean> {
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
      return free < bytes * 1.1 ? T.noRoom(sizeText(bytes), sizeText(free)) : '';
    } catch {
      return '';
    }
  }

  private async run(items: MoveItem[], from: Place, to: Place, mode: 'copy' | 'move', retry: () => Promise<unknown>): Promise<boolean> {
    if (this.moving) return false;
    this.failure = null;
    if (!items.length) return true;
    if (to === 'browser') {
      const no = await this.roomFor(items.reduce((s, i) => s + i.bytes, 0));
      if (no) {
        this.failure = { text: no, retry };
        return false;
      }
    }
    const m: Moving = { to, mode, items, done: 0 };
    this.stopReq = false;
    this.moving = m;
    try {
      for (const it of items) {
        if (this.stopReq) {
          toasts.push('info', T.stopped(m.done, items.length));
          return false;
        }
        this.movingNow = { item: it, done: 0 };
        try {
          await moveItem(this.root, it, from, to, mode, (done) => (this.movingNow = { item: it, done }));
        } catch (e) {
          this.fail(m.done, items.length, e, retry, it);
          return false;
        }
        m.done++;
        this.moving = { ...m };
      }
      return true;
    } finally {
      this.moving = null;
      this.movingNow = null;
      this.push(); // the worker opens its Files library again
      this.changed();
    }
  }

  private fail(done: number, n: number, e: unknown, retry: () => Promise<unknown>, it?: MoveItem) {
    const reason = e instanceof MoveError ? e.message : it ? T.unreadable(it.name) : T.lost(this.name);
    if (!(e instanceof MoveError)) console.warn('storage move', e);
    if (e instanceof MoveError && e.reason === 'lost') {
      this.access = 'prompt';
      this.push();
    }
    this.failure = { text: T.failed(done, n, reason), retry: () => ((this.failure = null), retry()) };
  }

  /** Stop: the move ends after the item in progress. */
  stopMove() {
    if (this.moving) this.stopReq = true;
  }
  private stopReq = false;

  /** The strip's text ('' none). */
  get strip(): string {
    const m = this.moving;
    const now = this.movingNow;
    if (!m || !now) return '';
    return T.moving(m.done + 1, m.items.length, now.item.name, sizeText(now.item.bytes));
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
    if (ask.moveFirst && !ask.block && !(await this.moveAll('browser', 'move'))) return;
    await this.useBrowser();
  }

  // ------------------------------------------------------------ status words

  /** Usage lines by place ("4 stored in pbmc-lab · 2.9 GB", "2 stored in this browser · 0.4 GB"), each only when that
   *  place holds data; null: no folder (the usual line). */
  usageLines(copies: StoredCopy[]): string[] | null {
    if (!this.saved || !this.shown) return null;
    const f = copies.filter((c) => c.place === 'folder');
    const b = copies.filter((c) => c.place !== 'folder');
    const sum = (l: StoredCopy[]) => sizeText(l.reduce((s, c) => s + c.bytes, 0));
    return [...(f.length ? [T.inFolderUsage(f.length, this.name, sum(f))] : []), ...(b.length ? [T.inBrowserUsage(b.length, sum(b))] : [])];
  }

  /** Where new Files go: "In pbmc-lab" or "In this browser" ('' no folder option here). */
  get filesHead(): string {
    if (!this.shown || !this.saved) return '';
    return this.active === 'folder' ? T.inFolder(this.name) : T.inBrowser;
  }
}

export const storagePlace = new StoragePlace();
