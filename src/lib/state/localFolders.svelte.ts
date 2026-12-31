// The Open page's This computer tab (spec open-folders.md; docs/contracts/browser-storage.md "Folders added on the Open
// page"): folders on this computer the user added (File System Access, read only), their list (Folders · Add folder… ·
// ×, Undo), their access (Not connected · Allow access, Folder not found · Choose folder…), and one of them browsed as
// Server files is: breadcrumb, filter, Datasets only, sort, a virtual list of at most 50,000 items. A row click selects
// into Selected data; a row's Open opens at once (a 10x mtx set that needs its roles: Selected data). A dataset opened
// here keeps a local reference (its folder's id and the path inside it): Open source again, Start over and Resume read
// it again from there, without a dialog (storage/records.ts restageLocal).
//
// Permission is asked only inside a click (a Not connected row, Allow access, Open source again, Resume); at start only
// queryPermission. The storage folder (Settings › Storage) is never one of these: adding it is refused, and inside an
// added folder its row is off, tagged Storage folder. On a kernel: the same list; a file uploads on Open (Single
// dataset's upload), Zarr and 10x mtx rows are listed, off.
import type { DatasetSource, LocalSourceRef } from '../backend';
import {
  LIST_MAX,
  checkRef,
  dirAt,
  directoryPicker,
  idbFolderStore,
  isZarrStore,
  labels,
  listDir,
  memoryFolderStore,
  mtxSets,
  naturalCompare,
  nearestDir,
  newFolderId,
  peekDir,
  queryRead,
  requestRead,
  resolvePath,
  setFiles,
  shownName,
  walkStore,
  type FolderStore,
  type ListedEntry,
  type LocalRef,
  type MtxSet,
  type Peek,
  type SavedFolder,
} from '../storage/localFolders';
import { MTX_NAME_RE, stagePlan, type MtxRoles } from '../storage/mtx';
import { nameKey } from '../storage/place';
import { fmtInt } from './clock.svelte';
import { log } from './log.svelte';
import { datasetReaders, formatOf, picker, type Format, type MtxChoice } from './picker.svelte';
import { runtime } from './runtime.svelte';
import { PLACE_TEXT, storagePlace } from './storagePlace.svelte';
import { toasts } from './toasts.svelte';

/** The designer's words (verbatim; spec open-folders.md §10). */
export const FOLDERS_TEXT = {
  tab: 'This computer',
  single: 'Single dataset',
  unsupported: 'Browsing folders needs Chrome or Edge on a computer',
  folders: 'Folders',
  add: 'Add folder…',
  removeTip: 'Remove from list',
  removeName: (folder: string) => `Remove ${folder} from list`,
  removed: (folder: string) => `Removed ${folder} from the list`,
  undo: 'Undo',
  already: (folder: string) => `${folder} is already in the list`,
  isStorage: (folder: string) => `${folder} is the storage folder · its datasets are on the Datasets page`,
  emptyTitle: 'No folders yet',
  emptySub: 'Add a folder to browse its datasets · not uploaded',
  emptySubKernel: 'Add a folder to browse its datasets · files upload to the kernel on Open',
  bar: 'Files on this computer',
  datasetsOnly: 'Datasets only',
  filterName: 'Filter this folder',
  table: 'Folder listing',
  sets: (n: number) => `10x mtx · ${n} sets`,
  storageTag: 'Storage folder',
  storageTip: 'Stored datasets are on the Datasets page',
  gzTip: 'Gzip files not supported',
  listing: (n: number) => `Listing… ${fmtInt(n)} items`,
  readingSizes: (done: number, n: number) => `Reading sizes · ${fmtInt(done)} of ${fmtInt(n)}`,
  capped: (n: number) => `First ${fmtInt(n)} items shown · this folder holds more`,
  noMatch: 'No matches in this folder',
  noFiles: 'No files in this folder',
  pathGone: (path: string, parent: string) => `${path} isn't found · showing ${parent}`,
  cantRead: (folder: string) => `Can't read ${folder}`,
  gone: (name: string) => `Can't open · ${name} isn't found · moved or deleted`,
  readingFolder: (n: number) => `Reading folder · ${fmtInt(n)} files`,
  notAllowed: (name: string, folder: string) => `Can't load ${name} · ${folder} isn't allowed`,
  notFoundLoad: (name: string, folder: string) => `Can't load ${name} · ${folder} isn't found · moved or deleted`,
  kernelOff: "Folders from this computer don't open on a kernel · use Server files",
  remove: 'Remove',
};
const T = FOLDERS_TEXT;

/** how long Remove's toast (Undo) stays, ms */
export const REMOVE_UNDO_MS = 8000;
/** a listing or a size read taking longer shows its count */
const SLOW_MS = 1000;
/** what this tab keeps between visits (localStorage): the folder in view, its path, the sort, Datasets only */
const VIEW_KEY = 'sclab-folders-view';

export type FolderAccess = 'granted' | 'prompt' | 'denied' | 'not-found';
export interface Folder extends SavedFolder {
  access: FolderAccess;
}

/** A row's kind (spec §3's table). */
export type RowType = 'dir' | 'h5ad' | 'h5' | 'plugin' | 'zarr' | 'mtx' | 'sets' | 'matrix' | 'part' | 'storage' | 'other';

export interface FolderRow {
  name: string;
  /** the name as shown (direction-override and control characters left out) */
  shown: string;
  kind: 'dir' | 'file';
  type: RowType;
  badge: string;
  /** "Maybe 10x mtx" */
  maybe: boolean;
  /** a 10x mtx set (a folder of one; a matrix file's) */
  set: MtxSet | null;
  /** a click enters it */
  enters: boolean;
  /** a dataset: a click selects it, Open opens it */
  opens: boolean;
  /** a Zarr store or a 10x mtx folder: Browse enters it */
  browse: boolean;
  /** on a kernel: listed, its name and Open off */
  off: boolean;
  /** nothing to do with it (muted) */
  greyed: boolean;
  tip: string;
  /** a storage folder row's tag */
  tag: string;
  size: number | null;
  modified: number | null;
}

export type SortKey = 'name' | 'size' | 'modified';
export interface Sort {
  key: SortKey;
  dir: 'asc' | 'desc';
}

interface Kept {
  id: string | null;
  path: string[];
  sort: Sort;
  only: boolean;
}

function readKept(): Kept {
  const none: Kept = { id: null, path: [], sort: { key: 'name', dir: 'asc' }, only: false };
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(VIEW_KEY) ?? 'null') as Partial<Kept> | null;
    if (!v || typeof v !== 'object') return none;
    const ref = typeof v.id === 'string' ? checkRef({ folder: v.id, path: Array.isArray(v.path) ? v.path : [], roles: { matrix: 'm', features: 'f', barcodes: 'b' } }) : null;
    const key = v.sort?.key === 'size' || v.sort?.key === 'modified' ? v.sort.key : 'name';
    return { id: ref?.folder ?? null, path: ref?.path ?? [], sort: { key, dir: v.sort?.dir === 'desc' ? 'desc' : 'asc' }, only: v.only === true };
  } catch {
    return none;
  }
}

const errName = (e: unknown) => (e as { name?: string } | null)?.name ?? '';
const denied = (e: unknown) => errName(e) === 'NotAllowedError' || errName(e) === 'SecurityError';
const notFound = (e: unknown) => errName(e) === 'NotFoundError' || errName(e) === 'TypeMismatchError';

/** A handle's read access, a granted one checked still there (no prompt). */
async function accessOf(h: FileSystemDirectoryHandle): Promise<FolderAccess> {
  const st = await queryRead(h).catch(() => 'prompt' as PermissionState);
  if (st !== 'granted') return st === 'denied' ? 'denied' : 'prompt';
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (h as any).entries()[Symbol.asyncIterator]().next();
    return 'granted';
  } catch (e) {
    return denied(e) ? 'prompt' : 'not-found';
  }
}

/** Two handles name one entry (false when the browser can't tell). */
async function same(a: FileSystemHandle, b: FileSystemHandle): Promise<boolean> {
  try {
    return await a.isSameEntry(b);
  } catch {
    return false;
  }
}

/** The dev server's stand-in store (`?folders=demo`, dev/demoFolders.ts; never in a production build). */
function devStore(): FolderStore | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  return import.meta.env.DEV && g.__sclabFolderStore ? (g.__sclabFolderStore as FolderStore) : null;
}

class LocalFolders {
  /** the added folders, newest first */
  list = $state.raw<Folder[]>([]);
  ready = $state(false);
  /** where they are kept (tests, the dev stub: another) */
  store: FolderStore = devStore() ?? (typeof indexedDB === 'undefined' ? memoryFolderStore() : idbFolderStore());

  /** the folder in view and the path inside it */
  viewId = $state<string | null>(null);
  path = $state.raw<string[]>([]);
  status = $state<'idle' | 'listing' | 'listed' | 'error'>('idle');
  /** the listing's items (names first; sizes, dates and looks inside come later) */
  entries = $state.raw<ListedEntry[]>([]);
  /** the folder holds more than LIST_MAX */
  more = $state(false);
  /** items read so far, once a listing takes over 1 s (null: not shown) */
  counting = $state<number | null>(null);
  /** "<path> isn't found · showing <parent>" ('' none) */
  pathNote = $state('');
  /** the folder in view is inside a Zarr store: its files are not datasets */
  inStore = $state(false);
  q = $state('');
  only = $state(false);
  sort = $state<Sort>({ key: 'name', dir: 'asc' });
  /** the sort the rows show (Size and Modified wait for every size) */
  shownSort = $state<Sort>({ key: 'name', dir: 'asc' });
  /** sizes being read for a sort, once it takes over 1 s */
  sizing = $state.raw<{ done: number; total: number } | null>(null);
  /** a Zarr store being read for opening, once over 1 s: its files so far */
  reading = $state<number | null>(null);
  /** Open's error in Selected data ('' none) */
  openError = $state('');
  /** Open is reading the picked file or store (before the load's own progress) */
  opening = $state(false);
  /** bumped when sizes, dates or looks inside arrive */
  metaV = $state(0);
  /** a folder whose row in the list takes the focus (Undo of a Remove); FoldersSource clears it */
  focusFolder = $state<string | null>(null);

  private meta = new Map<string, { size: number; modified: number }>();
  private peeks = new Map<string, Peek & { storage: boolean; bytes: number | null }>();
  private pending = new Set<string>();
  private seq = 0;
  private sizeSeq = 0;
  /** a folder removed, while its toast offers Undo: where it was */
  private undo: { folder: Folder; index: number } | null = null;

  /** The browser can browse folders (storagePlace.supported: a showDirectoryPicker). */
  get supported(): boolean {
    return storagePlace.supported;
  }

  get kernel(): boolean {
    return runtime.backend.kind === 'kernel';
  }

  /** each folder's label: its name, "data (2)" for a second one of that name */
  get labels(): Map<string, string> {
    return labels(this.list);
  }

  label(id: string): string {
    return this.labels.get(id) ?? '';
  }

  get view(): Folder | null {
    return this.list.find((f) => f.id === this.viewId) ?? null;
  }

  // ------------------------------------------------------------ start

  /** The folders kept from the last visit, their access (no prompt), the one last in view at its path. */
  async init(): Promise<void> {
    if (!this.supported) {
      this.ready = true;
      return;
    }
    try {
      const all = (await this.store.all()).sort((a, b) => b.added - a.added);
      const list: Folder[] = [];
      for (const f of all) list.push({ ...f, access: await accessOf(f.handle) });
      this.list = list;
      const k = readKept();
      this.sort = k.sort;
      this.shownSort = k.sort.key === 'name' ? k.sort : { key: 'name', dir: 'asc' };
      this.only = k.only;
      // the folder last in view, at its path; none kept (or removed since): the first in the list, at its root (its
      // state's panel when it can't be listed: Not connected, denied, not found)
      const id = k.id && list.some((f) => f.id === k.id) ? k.id : (list[0]?.id ?? null);
      if (id) {
        this.viewId = id;
        this.path = id === k.id ? k.path : [];
        this.status = 'idle';
        if (this.view?.access === 'granted') await this.listView();
      }
    } catch (e) {
      console.warn('folders: not read', e);
    } finally {
      this.ready = true;
    }
  }

  private keep() {
    try {
      globalThis.localStorage?.setItem(VIEW_KEY, JSON.stringify({ id: this.viewId, path: this.path, sort: this.sort, only: this.only }));
    } catch {
      /* not kept */
    }
  }

  private set(id: string, patch: Partial<Folder>) {
    this.list = this.list.map((f) => (f.id === id ? { ...f, ...patch } : f));
  }

  private async persist(f: Folder) {
    await this.store.put({ id: f.id, handle: f.handle, name: f.name, added: f.added, used: f.used }).catch((e) => console.warn('folders: not kept', e));
  }

  // ------------------------------------------------------------ the list

  /** Add folder…: the browser's folder picker (read only; its own place). Canceled or refused: nothing (false). The
   *  storage folder is refused; a folder in the list already is opened. */
  async add(): Promise<boolean> {
    const pick = directoryPicker();
    if (!pick) return false;
    let picked: FileSystemDirectoryHandle;
    try {
      picked = await pick({ id: 'sclab-folders', mode: 'read', startIn: 'documents' });
    } catch {
      return false; // closed, or a system folder the browser refused (it says so itself)
    }
    if (await this.isStorage(picked, true)) {
      toasts.push('warning', T.isStorage(shownName(picked.name)));
      return false;
    }
    for (const f of this.list) {
      if (await same(f.handle, picked)) {
        toasts.push('info', T.already(this.label(f.id)));
        await this.open(f.id);
        return true;
      }
    }
    const t = Date.now();
    const f: Folder = { id: newFolderId(), handle: picked, name: picked.name, added: t, used: t, access: 'granted' };
    this.list = [f, ...this.list];
    await this.persist(f);
    await this.show(f.id, []);
    return true;
  }

  /** The storage folder (Settings › Storage's sclab folder), or (`inside`) a folder in it. */
  private async isStorage(h: FileSystemDirectoryHandle, inside = false): Promise<boolean> {
    const sd = storagePlace.saved?.dir;
    if (!sd) return false;
    if (await same(sd, h)) return true;
    if (!inside) return false;
    try {
      return (await sd.resolve(h)) != null;
    } catch {
      return false;
    }
  }

  /** A row of the list clicked: that folder at its root; not connected, its permission asked first (in the click). */
  async open(id: string): Promise<void> {
    const f = this.list.find((x) => x.id === id);
    if (!f) return;
    if (f.access === 'prompt' || f.access === 'denied') {
      this.viewId = id;
      this.status = 'idle';
      this.keep();
      if (!(await this.allow(id))) return;
    }
    await this.show(id, []);
  }

  /** Allow access (in the click): requestPermission (read). true: readable now (listed when in view). */
  async allow(id: string): Promise<boolean> {
    const f = this.list.find((x) => x.id === id);
    if (!f) return false;
    const st = await requestRead(f.handle).catch(() => null);
    if (st == null) return false;
    const access: FolderAccess = st === 'granted' ? await accessOf(f.handle) : st === 'denied' ? 'denied' : 'prompt';
    this.set(id, { access });
    if (access === 'granted' && this.viewId === id) await this.listView();
    return access === 'granted';
  }

  /** Choose folder… (a folder not found): the picker; the folder picked takes this row's place and id. */
  async choose(id: string): Promise<boolean> {
    const pick = directoryPicker();
    const f = this.list.find((x) => x.id === id);
    if (!pick || !f) return false;
    let picked: FileSystemDirectoryHandle;
    try {
      picked = await pick({ id: 'sclab-folders', mode: 'read', startIn: 'documents' });
    } catch {
      return false;
    }
    if (await this.isStorage(picked, true)) {
      toasts.push('warning', T.isStorage(shownName(picked.name)));
      return false;
    }
    for (const o of this.list) {
      if (o.id !== id && (await same(o.handle, picked))) {
        toasts.push('info', T.already(this.label(o.id)));
        await this.open(o.id);
        return false;
      }
    }
    const next: Folder = { ...f, handle: picked, name: picked.name, used: Date.now(), access: 'granted' };
    this.list = this.list.map((x) => (x.id === id ? next : x));
    await this.persist(next);
    await this.show(id, []);
    return true;
  }

  /** × (Remove from list): no confirm; the toast "Removed <folder> from the list" · Undo. Its datasets lose Open source
   *  again (Locate file… / Open…). A selection from it leaves Selected data; the folder in view: the next readable one. */
  remove(id: string) {
    const index = this.list.findIndex((f) => f.id === id);
    if (index < 0) return;
    const folder = this.list[index];
    const name = this.label(id);
    this.list = this.list.filter((f) => f.id !== id);
    void this.store.del(id).catch((e) => console.warn('folders: not forgotten', e));
    if (picker.folderSel?.local.folder === id || picker.folderMtx?.local?.folder === id) {
      picker.setFolderPick(null);
    }
    if (this.viewId === id) {
      const next = this.list.find((f) => f.access === 'granted');
      if (next) void this.show(next.id, []);
      else this.clearView();
    }
    const undo = { folder, index };
    this.undo = undo;
    toasts.push(
      'info',
      T.removed(name),
      { label: T.undo, run: () => void this.restore(undo) },
      undefined,
      false,
      {
        ms: REMOVE_UNDO_MS,
        onClose: () => {
          if (this.undo === undo) this.undo = null; // the handle is forgotten
        },
      },
    );
  }

  /** Undo: the folder back in its place, in view again (as it was before the Remove moved on), its row focused. */
  private async restore(u: { folder: Folder; index: number }) {
    if (this.undo !== u) return;
    this.undo = null;
    if (this.list.some((f) => f.id === u.folder.id)) return;
    const list = [...this.list];
    list.splice(Math.min(u.index, list.length), 0, u.folder);
    this.list = list;
    this.focusFolder = u.folder.id;
    await this.persist(u.folder);
    const access = await accessOf(u.folder.handle);
    this.set(u.folder.id, { access });
    if (access === 'granted') await this.show(u.folder.id, []);
    else {
      this.viewId = u.folder.id;
      this.path = [];
      this.status = 'idle';
      this.keep();
    }
  }

  private clearView() {
    this.viewId = null;
    this.path = [];
    this.status = 'idle';
    this.entries = [];
    this.pathNote = '';
    this.keep();
  }

  // ------------------------------------------------------------ browsing

  /** `id` in view at `path` (its last use noted). */
  private async show(id: string, path: string[]) {
    const fresh = this.viewId !== id;
    this.viewId = id;
    this.path = path;
    this.pathNote = '';
    if (fresh) this.forget();
    const f = this.view;
    if (f) {
      const used = { ...f, used: Date.now() };
      this.set(id, { used: used.used });
      void this.persist(used);
    }
    await this.listView();
  }

  /** Into a folder, or up to a breadcrumb. */
  async go(path: string[]) {
    if (!this.viewId) return;
    this.path = path;
    this.pathNote = '';
    this.q = '';
    await this.listView();
  }

  /** Up one folder (Backspace). */
  async up() {
    if (this.path.length) await this.go(this.path.slice(0, -1));
  }

  /** The listing again (the window focused, the tab shown): scroll and selection kept. */
  async refresh() {
    if (this.view?.access === 'granted' && this.status !== 'listing') await this.listView(true);
  }

  /** Retry (Can't read <folder>). */
  retry() {
    void this.listView();
  }

  private forget() {
    this.meta.clear();
    this.peeks.clear();
    this.pending.clear();
    this.metaV++;
  }

  /** List the folder in view at its path (the nearest parent that is still there, with the amber line). */
  private async listView(quiet = false): Promise<void> {
    const f = this.view;
    if (!f) return;
    this.keep();
    if (f.access !== 'granted') {
      this.status = 'idle';
      return;
    }
    const n = ++this.seq;
    if (!quiet) {
      this.status = 'listing';
      this.counting = null;
    }
    const slow = setTimeout(() => n === this.seq && this.status === 'listing' && (this.counting = this.counting ?? 0), SLOW_MS);
    try {
      const want = this.path;
      const near = await nearestDir(f.handle, want);
      if (n !== this.seq) return;
      if (near.path.length < want.length) {
        const parent = near.path.length ? near.path.map(shownName).join('/') : this.label(f.id);
        this.pathNote = T.pathGone(want.map(shownName).join('/'), parent);
        this.path = near.path;
        this.keep();
      }
      let inStore = false;
      for (let i = 0; i <= near.path.length && !inStore; i++) inStore = await isZarrStore(i === near.path.length ? near.dir : await dirAt(f.handle, near.path.slice(0, i))).catch(() => false);
      if (!near.path.length) inStore = false; // the added folder itself is browsed as a folder
      const res = await listDir(near.dir, {
        max: LIST_MAX,
        onCount: (c) => {
          if (n === this.seq && this.counting != null) this.counting = c;
        },
        stop: () => n !== this.seq,
      });
      if (n !== this.seq) return;
      if (res.skipped) log.event(`${this.label(f.id)} · ${fmtInt(res.skipped)} ${res.skipped === 1 ? 'name' : 'names'} skipped · not plain names`);
      // the same folder listed again keeps what was read of it (sizes, looks inside)
      if (!quiet) this.forget();
      this.inStore = inStore;
      this.entries = res.entries;
      this.more = res.more;
      this.status = 'listed';
      if (this.shownSort.key !== 'name' || this.sort.key !== 'name') void this.sortBy(this.sort.key, this.sort.dir);
    } catch (e) {
      if (n !== this.seq) return;
      this.entries = [];
      if (denied(e)) this.set(f.id, { access: 'prompt' });
      else if (notFound(e) && !(await accessOf(f.handle).then((a) => a === 'granted'))) this.set(f.id, { access: 'not-found' });
      else console.warn('folders: not listed', e);
      this.status = 'error';
    } finally {
      clearTimeout(slow);
      if (n === this.seq) this.counting = null;
    }
  }

  /** The crumbs: the folder (its label), then the path. */
  get crumbs(): { label: string; path: string[] }[] {
    const f = this.view;
    if (!f) return [];
    return [{ label: this.label(f.id), path: [] }, ...this.path.map((s, i) => ({ label: shownName(s), path: this.path.slice(0, i + 1) }))];
  }

  /** "<folder>/<path>/": the Source line of what is picked in the folder in view. */
  get where(): string {
    const f = this.view;
    return f ? `${[this.label(f.id), ...this.path.map(shownName)].join('/')}/` : '';
  }

  // ------------------------------------------------------------ rows

  /** The folder's 10x mtx sets (by its file names). */
  private get sets(): MtxSet[] {
    if (this.inStore) return [];
    return mtxSets(this.entries.filter((e) => e.kind === 'file').map((e) => e.name));
  }

  /** Every row of the listing, classified (before the filter and Datasets only), folders first by name. */
  get all(): FolderRow[] {
    void this.metaV;
    const sets = this.sets;
    const byMatrix = new Map(sets.map((s) => [s.matrix, s]));
    const parts = new Set(sets.flatMap((s) => [s.roles.features, s.roles.barcodes].filter((x): x is string => !!x)));
    const kernel = this.kernel;
    const sd = storagePlace.saved?.dir;
    const out: FolderRow[] = [];
    for (const e of this.entries) {
      const m = this.meta.get(e.name);
      const base = { name: e.name, shown: shownName(e.name), kind: e.kind === 'directory' ? ('dir' as const) : ('file' as const), maybe: false, set: null, tip: '', tag: '', size: m?.size ?? null, modified: m?.modified ?? null };
      if (e.kind === 'directory') {
        const p = this.peeks.get(e.name);
        if (p?.storage || (!p && sd && nameKey(e.name) === nameKey(sd.name) && this.storageGuess(e.name))) {
          out.push({ ...base, type: 'storage', badge: '', enters: false, opens: false, browse: false, off: false, greyed: true, tip: T.storageTip, tag: T.storageTag, size: null, modified: null });
          continue;
        }
        const zarr = !this.inStore && (/\.zarr$/i.test(e.name) || !!p?.zarr);
        if (zarr) {
          out.push({ ...base, type: 'zarr', badge: 'Zarr · view only', enters: false, opens: !kernel, browse: true, off: kernel, greyed: false, tip: kernel ? T.kernelOff : '', size: null, modified: null });
          continue;
        }
        const s = !this.inStore ? (p?.sets ?? []) : [];
        if (s.length === 1) {
          const maybe = s[0].status !== 'mtx';
          out.push({ ...base, type: 'mtx', badge: maybe ? 'Maybe 10x mtx' : '10x mtx', maybe, set: s[0], enters: false, opens: !kernel, browse: true, off: kernel, greyed: false, tip: kernel ? T.kernelOff : '', size: p?.bytes ?? null, modified: null });
          continue;
        }
        // a folder of several sets: Browse too (enter it, pick a set); a plain folder: the row click only
        out.push({ ...base, type: s.length > 1 ? 'sets' : 'dir', badge: s.length > 1 ? T.sets(s.length) : '', enters: true, opens: false, browse: s.length > 1, off: false, greyed: false, size: null, modified: null });
        continue;
      }
      if (this.inStore) {
        out.push({ ...base, type: 'other', badge: '', enters: false, opens: false, browse: false, off: false, greyed: true });
        continue;
      }
      const set = byMatrix.get(e.name);
      if (set) {
        const maybe = set.status !== 'mtx';
        const bytes = setFiles(set).reduce<number | null>((sum, n) => (sum == null || !this.meta.has(n) ? null : sum + this.meta.get(n)!.size), 0);
        out.push({ ...base, type: 'matrix', badge: maybe ? 'Maybe 10x mtx' : '10x mtx', maybe, set, enters: false, opens: !kernel, browse: false, off: kernel, greyed: false, tip: kernel ? T.kernelOff : '', size: bytes });
        continue;
      }
      if (parts.has(e.name)) {
        out.push({ ...base, type: 'part', badge: '', enters: false, opens: false, browse: false, off: false, greyed: true });
        continue;
      }
      const fmt = formatOf(e.name);
      if (fmt === 'h5ad' || fmt === 'h5' || fmt === 'plugin') {
        const badge = fmt === 'plugin' ? (datasetReaders.of(e.name)?.suffix ?? '') : fmt === 'h5ad' ? '.h5ad' : '10x h5';
        out.push({ ...base, type: fmt, badge, enters: false, opens: true, browse: false, off: false, greyed: false });
        continue;
      }
      const gz = /\.(h5ad|h5|loom)\.gz$/i.test(e.name) || (/\.gz$/i.test(e.name) && !!datasetReaders.of(e.name.replace(/\.gz$/i, '')));
      out.push({ ...base, type: 'other', badge: '', enters: false, opens: false, browse: false, off: false, greyed: true, tip: gz ? T.gzTip : '' });
    }
    return out;
  }

  /** A folder named as the storage folder whose look inside hasn't come yet: taken as it until then (no flash of a
   *  live row). */
  private storageGuess(name: string): boolean {
    return !this.peeks.has(name);
  }

  /** The rows shown: the filter, Datasets only (folders and the rows that open), the sort (folders first). */
  get rows(): FolderRow[] {
    const q = this.q.trim().toLowerCase();
    let rows = this.all;
    if (q) rows = rows.filter((r) => r.shown.toLowerCase().includes(q));
    if (this.only) rows = rows.filter((r) => (r.kind === 'dir' && !r.greyed) || (r.opens && !r.off));
    const s = this.shownSort;
    const sign = s.dir === 'asc' ? 1 : -1;
    const by = (a: FolderRow, b: FolderRow) => {
      if (s.key === 'name') return naturalCompare(a.name, b.name);
      const av = s.key === 'size' ? a.size : a.modified;
      const bv = s.key === 'size' ? b.size : b.modified;
      return (av ?? -1) - (bv ?? -1) || naturalCompare(a.name, b.name);
    };
    const dirs = rows.filter((r) => r.kind === 'dir').sort((a, b) => (s.key === 'name' ? sign : 1) * naturalCompare(a.name, b.name));
    const files = rows.filter((r) => r.kind === 'file').sort((a, b) => sign * by(a, b));
    return [...dirs, ...files];
  }

  /** Items in the folder (before the filter). */
  get loaded(): number {
    return this.entries.length;
  }

  /** "214 items", "3 of 214 items" */
  get count(): string {
    const n = this.loaded;
    const shown = this.rows.length;
    const items = `${fmtInt(n)} ${n === 1 ? 'item' : 'items'}`;
    return this.q.trim() || this.only ? `${fmtInt(shown)} of ${items}` : items;
  }

  /** Sizes and dates of the files in view, looks inside the folders in view (kept for the listing). */
  async readMeta(rows: FolderRow[]): Promise<void> {
    const n = this.seq;
    const want = rows.filter((r) => !this.pending.has(r.name) && (r.kind === 'file' ? !this.meta.has(r.name) : !this.peeks.has(r.name)));
    // a matrix row's size: its set's files
    const extra = rows.filter((r) => r.type === 'matrix' && r.set).flatMap((r) => setFiles(r.set!)).filter((x) => !this.meta.has(x) && !this.pending.has(x));
    if (!want.length && !extra.length) return;
    for (const r of want) this.pending.add(r.name);
    for (const x of extra) this.pending.add(x);
    const entryOf = new Map(this.entries.map((e) => [e.name, e]));
    await Promise.all([
      ...[...new Set([...want.filter((r) => r.kind === 'file').map((r) => r.name), ...extra])].map(async (name) => {
        const e = entryOf.get(name);
        if (!e || e.kind !== 'file') return;
        try {
          const file = await (e.handle as FileSystemFileHandle).getFile();
          if (n === this.seq) this.meta.set(name, { size: file.size, modified: file.lastModified });
        } catch {
          /* gone since: the next listing drops it */
        }
      }),
      ...want
        .filter((r) => r.kind === 'dir')
        .map(async (r) => {
          const e = entryOf.get(r.name);
          if (!e) return;
          const h = e.handle as FileSystemDirectoryHandle;
          try {
            const storage = await this.isStorage(h);
            const p = storage ? { zarr: false, sets: [] } : this.inStore ? { zarr: false, sets: [] } : await peekDir(h);
            let bytes: number | null = null;
            if (p.sets.length === 1) {
              bytes = 0;
              for (const x of setFiles(p.sets[0])) bytes += (await (await h.getFileHandle(x)).getFile()).size;
            }
            if (n === this.seq) this.peeks.set(r.name, { ...p, storage, bytes });
          } catch {
            if (n === this.seq) this.peeks.set(r.name, { zarr: false, sets: [], storage: false, bytes: null });
          }
        }),
    ]);
    for (const r of want) this.pending.delete(r.name);
    for (const x of extra) this.pending.delete(x);
    if (n === this.seq) this.metaV++;
  }

  private async viewDir(): Promise<FileSystemDirectoryHandle> {
    const f = this.view;
    if (!f) throw Object.assign(new Error('no folder'), { name: 'NotFoundError' });
    return dirAt(f.handle, this.path);
  }

  /** A sort header: ascending, again descending. Size and Modified read every file's size first (over 1 s: "Reading
   *  sizes · 2,400 of 10,000"); the rows keep their order until then. */
  async sortBy(key: SortKey, dir?: 'asc' | 'desc') {
    const next: Sort = { key, dir: dir ?? (this.sort.key === key && this.sort.dir === 'asc' ? 'desc' : 'asc') };
    this.sort = next;
    this.keep();
    if (key === 'name') {
      this.shownSort = next;
      return;
    }
    const files = this.entries.filter((e) => e.kind === 'file' && !this.meta.has(e.name));
    if (!files.length) {
      this.shownSort = next;
      return;
    }
    const s = ++this.sizeSeq;
    const n = this.seq;
    const total = files.length;
    let done = 0;
    const slow = setTimeout(() => s === this.sizeSeq && (this.sizing = { done, total }), SLOW_MS);
    try {
      for (let i = 0; i < files.length; i += 200) {
        await Promise.all(
          files.slice(i, i + 200).map(async (e) => {
            try {
              const f = await (e.handle as FileSystemFileHandle).getFile();
              this.meta.set(e.name, { size: f.size, modified: f.lastModified });
            } catch {
              /* gone since */
            }
          }),
        );
        if (s !== this.sizeSeq || n !== this.seq) return;
        done = Math.min(total, i + 200);
        if (this.sizing) this.sizing = { done, total };
      }
      this.metaV++;
      this.shownSort = next;
    } finally {
      clearTimeout(slow);
      if (s === this.sizeSeq) this.sizing = null;
    }
  }

  setOnly(v: boolean) {
    this.only = v;
    this.keep();
  }

  // ------------------------------------------------------------ selecting and opening

  /** The reference of a row of the folder in view. */
  private refOf(name: string): LocalSourceRef | null {
    const f = this.view;
    return f ? { folder: f.id, path: [...this.path, name], where: this.where } : null;
  }

  /** The row is the selection in Selected data. */
  isSelected(r: FolderRow): boolean {
    const f = this.view;
    if (!f) return false;
    const same = (l: LocalSourceRef | undefined, path: string[]) => !!l && l.folder === f.id && l.path.join('/') === path.join('/');
    if (r.type === 'matrix') return same(picker.folderMtx?.local, this.path) && picker.folderMtx?.picks.matrix === r.name;
    if (r.type === 'mtx') return same(picker.folderMtx?.local, [...this.path, r.name]);
    return same(picker.folderSel?.local, [...this.path, r.name]);
  }

  /** A row clicked: a folder entered, a dataset selected into Selected data. */
  async click(r: FolderRow): Promise<void> {
    if (r.enters) return this.go([...this.path, r.name]);
    if (r.opens && !r.off) await this.select(r);
  }

  /** A row's Open: at once (the size check, then the load); a 10x mtx set whose roles need choosing: Selected data. */
  async openRow(r: FolderRow, open: () => boolean): Promise<void> {
    if (!r.opens || r.off) return;
    if (!(await this.select(r))) return;
    if ((r.type === 'mtx' || r.type === 'matrix') && r.set?.status !== 'mtx') return;
    open();
  }

  /** Select a dataset row into Selected data; false: it is gone (the listing refreshes). */
  async select(r: FolderRow): Promise<boolean> {
    this.openError = '';
    const dir = await this.viewDir().catch(() => null);
    const local = this.refOf(r.name);
    if (!dir || !local) return false;
    try {
      if (r.type === 'h5ad' || r.type === 'h5' || r.type === 'plugin') {
        const file = await (await dir.getFileHandle(r.name)).getFile();
        picker.setFolderPick({ kind: 'file', name: r.shown, where: this.where, file, fmt: r.type as Format, local });
        return true;
      }
      if (r.type === 'zarr') {
        picker.setFolderPick({ kind: 'zarr', name: r.shown, where: this.where, handle: await dir.getDirectoryHandle(r.name), local });
        return true;
      }
      if (r.type === 'mtx' && r.set) {
        const sub = await dir.getDirectoryHandle(r.name);
        picker.setFolderMtx(await this.mtxChoice(sub, r.shown, r.set, { ...local, where: `${this.where}${r.shown}/` }, await this.mtxNames(sub)));
        return true;
      }
      if (r.type === 'matrix' && r.set) {
        const names = this.entries.filter((e) => e.kind === 'file').map((e) => e.name);
        const f = this.view!;
        picker.setFolderMtx(await this.mtxChoice(dir, setName(r.set, this.path.at(-1) ?? f.name), r.set, { folder: f.id, path: [...this.path], where: this.where }, names));
        return true;
      }
    } catch (e) {
      if (notFound(e)) {
        this.openError = T.gone(r.shown);
        void this.listView(true);
      } else if (denied(e)) this.set(this.view!.id, { access: 'prompt' });
      return false;
    }
    return false;
  }

  /** A subfolder's file names that can be a role (the role selects' options). */
  private async mtxNames(dir: FileSystemDirectoryHandle): Promise<string[]> {
    const res = await listDir(dir, { max: 500 });
    return res.entries.filter((e) => e.kind === 'file').map((e) => e.name);
  }

  /** The 10x mtx choice of a set: the role files' candidates (read now), the roles detected. */
  private async mtxChoice(dir: FileSystemDirectoryHandle, name: string, set: MtxSet, local: LocalSourceRef, names: string[]): Promise<MtxChoice> {
    const cands = names.filter((n) => MTX_NAME_RE.matrix.test(n) || MTX_NAME_RE.features.test(n) || MTX_NAME_RE.barcodes.test(n));
    const files = [];
    for (const n of cands) {
      const file = await (await dir.getFileHandle(n)).getFile();
      files.push({ name: n, size: file.size, file });
    }
    return {
      origin: 'local',
      name,
      where: '',
      local,
      files,
      det: { status: set.status, roles: set.roles, missing: set.missing, prefix: set.prefix, candidates: set.candidates },
      picks: { ...set.roles },
      expanded: false,
    };
  }

  /** Selected data's Open on this tab: the file read again (moved or deleted since: "Can't open · … isn't found"), a
   *  Zarr store read through its folder (over 1 s: "Reading folder · 12,000 files"), then `prepare` (the size check; a
   *  Zarr opens view only). */
  async openSelected(prepare: (src: DatasetSource) => Promise<void>): Promise<boolean> {
    if (this.opening) return false;
    this.opening = true;
    try {
      return await this.openNow(prepare);
    } finally {
      this.opening = false;
    }
  }

  private async openNow(prepare: (src: DatasetSource) => Promise<void>): Promise<boolean> {
    this.openError = '';
    const p = picker.folderSel;
    let src: DatasetSource | null = picker.source;
    try {
      if (p?.kind === 'file') {
        const file = await this.fileAgain(p.local, p.file);
        src = { kind: 'file', file, local: p.local };
      } else if (p?.kind === 'zarr') {
        if (this.kernel) return false;
        let count = 0;
        const slow = setTimeout(() => (this.reading = count), SLOW_MS);
        try {
          const files = await walkStore(p.handle, (c) => {
            count = c;
            if (this.reading != null) this.reading = c;
          });
          if (!files.length) throw Object.assign(new Error('empty'), { name: 'NotFoundError' });
          src = { kind: 'dir', name: p.name, files, local: p.local };
        } finally {
          clearTimeout(slow);
          this.reading = null;
        }
      }
    } catch (e) {
      if (notFound(e)) {
        this.openError = T.gone(p?.name ?? '');
        void this.listView(true);
      } else this.openError = T.cantRead(this.label(p?.local.folder ?? ''));
      return false;
    }
    if (!src) return false;
    await prepare(src);
    return true;
  }

  /** The file a reference names, read now (`was`: the File read when it was selected, when still the same). */
  private async fileAgain(ref: LocalRef, was?: File): Promise<File> {
    const f = this.list.find((x) => x.id === ref.folder);
    if (!f) {
      if (was) return was;
      throw Object.assign(new Error('folder removed'), { name: 'NotFoundError' });
    }
    const h = await resolvePath(f.handle, ref.path);
    if (h.kind !== 'file') throw Object.assign(new Error('not a file'), { name: 'TypeMismatchError' });
    return (h as FileSystemFileHandle).getFile();
  }

  // ------------------------------------------------------------ a dataset's local reference

  /** The folder a reference names is in the list (removed: no). */
  knows(ref: LocalRef | null | undefined): boolean {
    return !!ref && this.list.some((f) => f.id === ref.folder);
  }

  /** The folder a reference names (in the list), its access. */
  folderOf(ref: LocalRef | null | undefined): Folder | null {
    return (ref && this.list.find((f) => f.id === ref.folder)) ?? null;
  }

  /** The DatasetSource a reference reads again: a file, a Zarr store (its files), or a 10x mtx set (its roles). `ask`:
   *  inside a click, a folder not connected asks first. Else why not: 'removed' (not in the list), 'prompt' / 'denied'
   *  (not allowed), 'not-found' (the folder moved or deleted), 'missing' (nothing at its path). */
  async reopen(ref: LocalRef, kind: 'file' | 'dir' | 'mtx', name: string, ask: boolean): Promise<{ source: DatasetSource } | { why: 'removed' | 'prompt' | 'denied' | 'not-found' | 'missing' }> {
    const r = checkRef(ref);
    const f = r ? this.list.find((x) => x.id === r.folder) : null;
    if (!r || !f) return { why: 'removed' };
    if (f.access !== 'granted') {
      if (f.access === 'not-found') return { why: 'not-found' };
      if (!ask || !(await this.allow(f.id))) return { why: this.list.find((x) => x.id === f.id)?.access === 'denied' ? 'denied' : 'prompt' };
    }
    const folder = this.list.find((x) => x.id === f.id)!;
    const where = `${[this.label(f.id), ...(kind === 'mtx' ? r.path : r.path.slice(0, -1)).map(shownName)].join('/')}/`;
    const local: LocalSourceRef = { ...r, where };
    try {
      if (kind === 'file') return { source: { kind: 'file', file: await this.fileAgain(r), local } };
      if (kind === 'dir') {
        const d = await dirAt(folder.handle, r.path);
        const files = await walkStore(d);
        if (!files.length) return { why: 'missing' };
        return { source: { kind: 'dir', name, files, local } };
      }
      if (!r.roles) return { why: 'missing' };
      const d = await dirAt(folder.handle, r.path);
      const roles: MtxRoles = r.roles;
      const files = [];
      for (const { from, to } of stagePlan(roles)) {
        const file = await (await d.getFileHandle(from)).getFile();
        files.push({ name: to, file, bytes: file.size });
      }
      return { source: { kind: 'mtx', name, files, local } };
    } catch (e) {
      if (denied(e)) {
        this.set(f.id, { access: 'prompt' });
        return { why: 'prompt' };
      }
      if (notFound(e)) {
        const a = await accessOf(folder.handle);
        if (a !== 'granted') {
          this.set(f.id, { access: a });
          return { why: a === 'not-found' ? 'not-found' : 'prompt' };
        }
        return { why: 'missing' };
      }
      throw e;
    }
  }

  /** Its source is still at its path (the probe: never prompts; null: not known now, the folder not readable). */
  async there(ref: LocalRef): Promise<boolean | null> {
    const f = this.folderOf(ref);
    if (!f || f.access !== 'granted') return null;
    try {
      await resolvePath(f.handle, ref.roles ? [...ref.path, ref.roles.matrix] : ref.path);
      return true;
    } catch (e) {
      return notFound(e) ? ((await accessOf(f.handle)) === 'granted' ? false : null) : null;
    }
  }

  /** The words of a failed reopen ("Can't load <name> · <folder> isn't allowed" …), '' for a removed folder. */
  reopenText(why: string, name: string, ref: LocalRef): string {
    const folder = this.label(ref.folder);
    if (why === 'prompt' || why === 'denied') return T.notAllowed(name, folder);
    if (why === 'not-found') return T.notFoundLoad(name, folder);
    return '';
  }

  /** The panel for the folder in view that can't be listed (null: it lists). */
  get panel(): { icon: 'lock' | 'circle-x' | 'folder-open'; title: string; actions: ('allow' | 'choose' | 'remove' | 'retry')[] } | null {
    const f = this.view;
    if (!f) return null;
    const name = this.label(f.id);
    // Allow access is the panel's only (the list's row keeps its Not connected tag; Mockups 2026-12-30)
    if (f.access === 'prompt') return { icon: 'lock', title: PLACE_TEXT.needsPermission(name), actions: ['allow'] };
    if (f.access === 'denied') return { icon: 'lock', title: PLACE_TEXT.denied(name), actions: ['allow'] };
    if (f.access === 'not-found') return { icon: 'circle-x', title: PLACE_TEXT.notFound(name), actions: ['choose', 'remove'] };
    if (this.status === 'error') return { icon: 'circle-x', title: T.cantRead(name), actions: ['retry'] };
    if (this.status === 'listed' && !this.loaded) return { icon: 'folder-open', title: T.noFiles, actions: [] };
    return null;
  }

  /** Forget the listing (tests; Reset app state reloads). */
  reset() {
    this.seq++;
    this.list = [];
    this.clearView();
    this.forget();
    this.q = '';
    this.only = false;
    this.sort = { key: 'name', dir: 'asc' };
    this.shownSort = { key: 'name', dir: 'asc' };
    this.undo = null;
    this.focusFolder = null;
  }
}

/** A set's name: its matrix prefix ("GSM1" of "GSM1_matrix.mtx.gz"), else its folder's name. */
function setName(set: MtxSet, folder: string): string {
  const p = set.prefix.replace(/[_\-. ]+$/, '');
  return shownName(p || folder);
}

export const localFolders = new LocalFolders();
