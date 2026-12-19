// The Files section of the left panel (designer's specs 2026-12-17: "Files in the left panel and organism tags" and the
// grouping spec). Its files come from two places: this browser's library (storage/library.ts in OPFS: through the
// Pyodide worker, or read on this page while a kernel is the backend, files.svelte.ts pageFiles) and, with a kernel
// connected, the server's files under its root (server_files.list: the tree with fingerprints; uploads through the
// contents API, downloads through dataset.read_file; moves, renames, deletes and tags through server_files.*,
// sclab_web/serverfiles.py). The pure model (filesView.ts) merges them by fingerprint and groups and filters them.
//
// Copies stream: an upload goes up in 8 MB chunks (contents API), a download comes in 8 MB pieces over the comm; neither
// passes through Pyodide (the 2 GB heap bug concerns Python → JS buffers in the worker), and no file is read whole
// except a download's pieces put together and a library add's fingerprint. While one runs: "Uploading markers.csv ·
// 340 of 1,200 MB", a thin bar and × (cancel); then "Copied markers.csv to server", or "Can't copy markers.csv · <detail>"
// with Retry. Names taken get a free one ("markers (2).csv").
//
// Genome tags (organisms.ts; plain strings, stored under the field name `organisms`): a library file keeps them in the
// library's index (files.set_organisms); a server file in the sidecar <root>/.sclab/organisms.json keyed by contents
// path (server_files.set_tags), chosen over an app-side store so they stay with the files for every browser that
// connects; moves, renames and deletes made here carry them. A free-text genome's organism is remembered per browser
// (genomeOrgs).
//
// Remembered per browser (sclab.filesView): Group by, the collapsed groups per grouping, the Show checkboxes.
import { KernelBackend } from '../backend/kernel/client';
import type { TransferOptions } from '../backend/kernel/contents';
import { saveBlob } from '../download';
import { detectKind, fileParamField, FILES_TEXT as T, freeName, libRef, PANEL_TEXT as P, refsIn, type FileKind, type LibraryFile } from '../files';
import {
  buildView,
  DEFAULT_GROUP,
  DEFAULT_SHOW,
  folderOf,
  GROUP_BYS,
  isDefaultView,
  mergeItems,
  srvGuessKey,
  type FileItem,
  type FilesView,
  type GroupBy,
  type Location,
  type ServerFile,
  type ServerFolder,
  type ShowOpts,
  type StepUse,
} from '../filesView';
import { cleanTag, GENOME_PRESETS, ORGANISMS, organismOf, PRESET_GENOMES, type Guess } from '../organisms';
import { dataset } from './dataset.svelte';
import { geneInfoUi, type MakeSource } from './geneInfo.svelte';
import { GENE_TABLE_TEXT } from './geneTable.svelte';
import { browserFiles, localLibrary, pageFiles, type Files } from './files.svelte';
import { leftPanel } from './leftPanel.svelte';
import { genomeOrgs, guessable, orgFilter, orgGuesses } from './organism.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];
const isCancel = (e: unknown) => toErrorInfo(e).type === 'Cancelled';
const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

// ---------------------------------------------------------------- the server's files

/** What the Files panel needs of a server (a kernel's: kernelServer; tests: a fake). */
export interface ServerStore {
  /** the root as shown: "~/sclab-data" */
  readonly root: string;
  list(): Promise<{ dirs: ServerFolder[]; files: ServerFile[] }>;
  upload(path: string, blob: Blob, o?: TransferOptions): Promise<void>;
  download(path: string, o?: TransferOptions): Promise<Blob>;
  head(path: string, bytes: number): Promise<string>;
  move(path: string, dir: string): Promise<{ path: string; name: string }>;
  rename(path: string, name: string): Promise<{ path: string; name: string }>;
  remove(path: string): Promise<{ token: string }>;
  restore(token: string): Promise<{ path: string }>;
  tags(): Promise<Record<string, string[]>>;
  setTags(path: string, organisms: string[] | null): Promise<void>;
  /** the Files page's notes (the sidecar <root>/.sclab/notes.json); absent: none kept */
  notes?(): Promise<Record<string, string>>;
  setNotes?(path: string, notes: string | null): Promise<void>;
}

/** "/home/ana/sclab-data" with home "/home/ana" → "~/sclab-data"; elsewhere as it is. */
export function rootLabel(root: string | null | undefined, home: string | null | undefined): string {
  const r = (root ?? '').replace(/\/+$/, '');
  const h = (home ?? '').replace(/\/+$/, '');
  if (!r) return '~';
  if (h && r === h) return '~';
  if (h && r.startsWith(`${h}/`)) return `~${r.slice(h.length)}`;
  return r;
}

const kernelStores = new WeakMap<KernelBackend, ServerStore>();

/** A kernel's server as the Files panel's store. */
export function kernelServer(b: KernelBackend): ServerStore {
  const known = kernelStores.get(b);
  if (known) return known;
  const s: ServerStore = {
    get root() {
      return rootLabel(b.hello?.root, (b.hello as { home?: string } | null)?.home);
    },
    list: () => b.call('server_files.list', {}),
    upload: (path, blob, o) => b.files().upload(path, blob, o),
    download: (path, o) => b.download(path, o),
    async head(path, bytes) {
      const r = await b.call('dataset.read_file', { path, offset: 0, length: bytes });
      return r.data ? new TextDecoder().decode(r.data) : '';
    },
    move: (path, dir) => b.call('server_files.move', { path, dir }),
    rename: (path, name) => b.call('server_files.rename', { path, name }),
    remove: (path) => b.call('server_files.remove', { path }),
    restore: (token) => b.call('server_files.restore', { token }),
    tags: async () => (await b.call('server_files.tags', {})).tags,
    setTags: async (path, organisms) => {
      await b.call('server_files.set_tags', { path, organisms });
    },
    notes: async () => (await b.call('server_files.notes', {})).notes,
    setNotes: async (path, notes) => {
      await b.call('server_files.set_notes', { path, notes });
    },
  };
  kernelStores.set(b, s);
  return s;
}

// ---------------------------------------------------------------- copies

/** A copy (or an upload from "+") under way or failed. */
export interface Transfer {
  id: number;
  to: Location;
  name: string;
  done: number;
  total: number;
  status: 'running' | 'error';
  error: string;
  ac: AbortController;
  run: (t: Transfer) => Promise<void>;
}

// ---------------------------------------------------------------- the Genomes… dialog

/** The Genomes… dialog of a file: chips (presets toggle, under their organisms; free text adds others, each with an
 *  optional organism), the guess as dashed chips until confirmed. */
export class OrgDialog {
  chips = $state<{ tag: string; guessed: boolean }[]>([]);
  text = $state('');
  /** organisms chosen here for free-text genomes (saved with the tags) */
  orgs = $state<Record<string, string>>({});
  changed = $state(false);
  busy = $state(false);

  constructor(
    readonly item: FileItem,
    private readonly write: (tags: string[]) => Promise<void>,
    readonly close: () => void,
  ) {
    this.chips = item.guess ? item.tags.map((t) => ({ tag: t, guessed: true })) : item.tags.map((t) => ({ tag: t, guessed: false }));
  }

  /** the presets under their organisms */
  get presets(): { organism: string; genomes: string[] }[] {
    return ORGANISMS.map((o) => ({ organism: o, genomes: GENOME_PRESETS.filter((p) => p.organism === o).map((p) => p.genome) }));
  }

  /** the free-text chips (not presets): each gets an organism select */
  get custom(): string[] {
    return this.chips.map((c) => c.tag).filter((t) => !PRESET_GENOMES.includes(t));
  }

  /** a free-text genome's organism: chosen here, remembered, or known ("GT1": toxoplasma); '' none */
  organismOf(tag: string): string {
    return this.orgs[tag] ?? organismOf(tag, genomeOrgs.map) ?? '';
  }

  setOrganism(tag: string, organism: string) {
    this.changed = true;
    this.orgs = { ...this.orgs, [tag]: organism };
  }

  has(tag: string): boolean {
    return this.chips.some((c) => c.tag === tag);
  }

  toggle(tag: string) {
    this.changed = true;
    this.chips = this.has(tag) ? this.chips.filter((c) => c.tag !== tag) : [...this.chips, { tag, guessed: false }];
  }

  /** a dashed chip clicked: confirmed */
  confirm(tag: string) {
    this.changed = true;
    this.chips = this.chips.map((c) => (c.tag === tag ? { tag, guessed: false } : c));
  }

  remove(tag: string) {
    this.changed = true;
    this.chips = this.chips.filter((c) => c.tag !== tag);
  }

  /** free text (Enter, comma): one genome or several */
  addText() {
    const parts = this.text
      .split(',')
      .map(cleanTag)
      .filter((t): t is string => !!t);
    for (const t of parts) if (!this.has(t)) this.chips = [...this.chips, { tag: t, guessed: false }];
    if (parts.length) this.changed = true;
    this.text = '';
  }

  /** Save: the chips left (a suggestion left in too, once anything changed), the organisms chosen; nothing changed:
   *  nothing written. */
  async save() {
    if (this.text.trim()) this.addText();
    if (!this.changed) {
      this.close();
      return;
    }
    this.busy = true;
    try {
      for (const [g, o] of Object.entries(this.orgs)) if (this.has(g)) genomeOrgs.set(g, o || null);
      await this.write(this.chips.map((c) => c.tag));
      this.close();
    } finally {
      this.busy = false;
    }
  }
}

// ---------------------------------------------------------------- remembered view

const VIEW_KEY = 'sclab.filesView';

interface SavedView {
  groupBy: GroupBy;
  show: ShowOpts;
  collapsed: Partial<Record<GroupBy, string[]>>;
}

function readView(): SavedView {
  const base: SavedView = { groupBy: DEFAULT_GROUP, show: { ...DEFAULT_SHOW }, collapsed: {} };
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(VIEW_KEY) ?? 'null');
    if (!v || typeof v !== 'object') return base;
    const g = GROUP_BYS.includes(v.groupBy) ? (v.groupBy as GroupBy) : base.groupBy;
    const s = v.show && typeof v.show === 'object' ? v.show : {};
    const show = { browser: s.browser !== false, server: s.server !== false, usedHere: s.usedHere === true };
    const collapsed: SavedView['collapsed'] = {};
    for (const k of GROUP_BYS) if (Array.isArray(v.collapsed?.[k])) collapsed[k] = v.collapsed[k].filter((x: unknown) => typeof x === 'string');
    return { groupBy: g, show, collapsed };
  } catch {
    return base;
  }
}

const HIGHLIGHT_MS = 1600;

/** The steps whose File params take each kind (steps.list; Attach Metadata's table too). */
export function stepUses(list: readonly { name: string; label: string; params: { type: string; [k: string]: unknown }[]; sub?: unknown }[]): StepUse[] {
  const out: StepUse[] = [];
  for (const s of list) {
    const kinds = new Set<FileKind>();
    for (const p of s.params ?? []) if (p.type === 'File') for (const k of fileParamField(p).kinds) kinds.add(k);
    if (kinds.size) out.push({ name: s.name, label: s.label, kinds: [...kinds] });
  }
  return out;
}

class FilesPanel {
  /** tests: a fake server (else the connected kernel's) */
  serverOverride = $state.raw<ServerStore | null>(null);
  /** tests: the steps (else steps.list's) */
  stepsOverride = $state.raw<StepUse[] | null>(null);
  srvFiles = $state.raw<ServerFile[]>([]);
  srvDirs = $state.raw<ServerFolder[]>([]);
  srvTags = $state.raw<Record<string, string[]>>({});
  srvStatus = $state<'idle' | 'loading' | 'ok' | 'error'>('idle');
  srvError = $state('');
  private srvFor: ServerStore | null = null;

  // the view (remembered)
  groupBy = $state<GroupBy>(DEFAULT_GROUP);
  show = $state<ShowOpts>({ ...DEFAULT_SHOW });
  collapsed = $state<Partial<Record<GroupBy, string[]>>>({});
  viewMenu = $state(false);
  addMenu = $state(false);
  /** groups showing what the active genomes hide (dimmed), by group id */
  showHidden = $state<Record<string, boolean>>({});
  /** Location: open server folders */
  opened = $state.raw<string[]>([]);

  /** the row whose ⋯ menu is open, whose details show */
  menu = $state<string | null>(null);
  details = $state<string | null>(null);
  /** a file in rename (the row id), its text and error */
  renaming = $state<{ row: string; key: string; text: string; error: string } | null>(null);
  orgDialog = $state.raw<OrgDialog | null>(null);
  transfers = $state<Transfer[]>([]);
  /** the item a drag carries; the drop target under the pointer */
  drag = $state.raw<{ key: string; row: string } | null>(null);
  over = $state<string | null>(null);
  /** an item hovered: its other copies (Step, Organism) light up */
  hoverKey = $state<string | null>(null);
  /** the item flashed (Show in Files, a copy done) */
  highlight = $state<string | null>(null);
  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  private seq = 0;

  constructor() {
    this.reloadView();
  }

  /** read the remembered view again (tests) */
  reloadView() {
    const v = readView();
    this.groupBy = v.groupBy;
    this.show = v.show;
    this.collapsed = v.collapsed;
  }

  private saveView() {
    try {
      globalThis.localStorage?.setItem(VIEW_KEY, JSON.stringify({ groupBy: this.groupBy, show: this.show, collapsed: this.collapsed }));
    } catch {
      /* for this page only */
    }
  }

  /** "This browser" */
  get browser(): Files {
    return browserFiles();
  }

  /** the server: a fake, or the connected kernel's; null without one */
  get server(): ServerStore | null {
    if (this.serverOverride) return this.serverOverride;
    const b = runtime.backend;
    return b instanceof KernelBackend && runtime.status === 'ready' ? kernelServer(b) : null;
  }

  get serverRoot(): string {
    return this.server?.root ?? '';
  }

  // ------------------------------------------------------------ loading

  /** Load both sides (the section shows, the backend changed). */
  async refresh() {
    const store = this.browser;
    await Promise.all([store.load(), this.syncServer(true)]);
    void orgGuesses.ensureLibrary(store, store.list);
  }

  /** The server changed (or `force`): its files and tags again. */
  async syncServer(force = false) {
    const s = this.server;
    if (s !== this.srvFor) {
      this.srvFor = s;
      this.srvFiles = [];
      this.srvDirs = [];
      this.srvTags = {};
      this.opened = [];
      this.srvStatus = 'idle';
      force = true;
    }
    if (!s || !force) return;
    await this.loadServer();
  }

  async loadServer() {
    const s = this.server;
    if (!s) return;
    if (this.srvStatus !== 'ok') this.srvStatus = 'loading';
    try {
      const [l, tags] = await Promise.all([s.list(), s.tags().catch(() => ({}))]);
      if (s !== this.server) return;
      this.srvFiles = l.files;
      this.srvDirs = l.dirs;
      this.srvTags = tags;
      this.srvStatus = 'ok';
      this.srvError = '';
      for (const f of l.files) {
        if (f.store || !guessable(f.name)) continue;
        const key = f.sha256 ? `sha:${f.sha256}` : srvGuessKey(f);
        void orgGuesses.ensure(key, f.name, (n) => s.head(f.path, n));
      }
    } catch (e) {
      this.srvStatus = 'error';
      this.srvError = firstLine(e);
    }
  }

  // ------------------------------------------------------------ the model

  /** the steps whose params take a kind */
  get stepList(): StepUse[] {
    return this.stepsOverride ?? stepUses(steps.list);
  }

  /** The open dataset's History files: fingerprint and the step's label. */
  private get historyFiles(): { sha256: string; label: string }[] {
    const out: { sha256: string; label: string }[] = [];
    for (const h of dataset.summary?.history ?? []) {
      for (const r of refsIn(h.params)) out.push({ sha256: r.sha256, label: steps.list.find((s) => s.description === h.step || s.name === h.step)?.label ?? String(h.step) });
      // sclab's own record of a run's file (<prefix>_sha256)
      for (const [k, v] of Object.entries(h.params ?? {})) if (k.endsWith('_sha256') && typeof v === 'string' && !out.some((o) => o.sha256 === v)) out.push({ sha256: v, label: steps.list.find((s) => s.description === h.step || s.name === h.step)?.label ?? String(h.step) });
    }
    return out;
  }

  /** Every file, both sides merged (filesView.mergeItems). */
  get items(): FileItem[] {
    return mergeItems({
      browser: this.browser.list,
      server: this.server ? this.srvFiles : null,
      srvTags: this.srvTags,
      guessOf: (k) => orgGuesses.get(k),
      steps: this.stepList,
      dataset: dataset.summary?.name ?? null,
      history: this.historyFiles,
    });
  }

  get view(): FilesView {
    return buildView(this.items, {
      groupBy: this.groupBy,
      show: this.show,
      server: !!this.server,
      active: orgFilter.active,
      organisms: genomeOrgs.map,
      showHidden: this.showHidden,
      steps: this.stepList,
      folders: this.srvDirs,
      opened: this.opened,
    });
  }

  /** the item of a key */
  item(key: string): FileItem | null {
    return this.items.find((i) => i.key === key) ?? null;
  }

  /** "1.2 GB" after "This browser" (Location) */
  get browserBytes(): number {
    return this.browser.list.reduce((s, f) => s + f.size, 0);
  }

  /** the tags in use (the organism menu lists them after the presets) */
  get tagsInUse(): string[] {
    return [...new Set(this.items.flatMap((i) => i.tags))];
  }

  /** nothing at all, by side ("No files · drop them here or use +") */
  get empty(): boolean {
    return this.browser.loaded && !this.browser.list.length && (!this.server || (this.srvStatus === 'ok' && !this.srvFiles.length));
  }

  // ------------------------------------------------------------ view controls

  setGroupBy(g: GroupBy) {
    this.groupBy = g;
    this.saveView();
  }

  toggleShow(k: keyof ShowOpts) {
    this.show = { ...this.show, [k]: !this.show[k] };
    this.saveView();
  }

  /** "Reset view", the filtered line's "Reset" */
  resetView() {
    this.groupBy = DEFAULT_GROUP;
    this.show = { ...DEFAULT_SHOW };
    this.viewMenu = false;
    this.saveView();
  }

  /** the View button's dot */
  get changed(): boolean {
    return !isDefaultView(this.groupBy, this.show, !!this.server);
  }

  isCollapsed(group: string): boolean {
    return (this.collapsed[this.groupBy] ?? []).includes(group);
  }

  toggleGroup(group: string) {
    const cur = this.collapsed[this.groupBy] ?? [];
    this.collapsed = { ...this.collapsed, [this.groupBy]: cur.includes(group) ? cur.filter((g) => g !== group) : [...cur, group] };
    this.saveView();
  }

  toggleHidden(group: string) {
    this.showHidden = { ...this.showHidden, [group]: !this.showHidden[group] };
  }

  toggleFolder(path: string) {
    this.opened = this.opened.includes(path) ? this.opened.filter((p) => p !== path) : [...this.opened, path];
  }

  // ------------------------------------------------------------ row actions

  /** the side an action on a row works on: its group's (Location), else this browser's copy when there is one */
  side(it: FileItem, group?: string): Location {
    if (group === 'server' && it.server) return 'server';
    if (group === 'browser' && it.browser) return 'browser';
    return it.browser ? 'browser' : 'server';
  }

  openMenu(row: string | null) {
    this.menu = this.menu === row ? null : row;
  }

  /** a row's click: its details (again: closed) */
  toggleDetails(row: string) {
    this.menu = null;
    this.details = this.details === row ? null : row;
  }

  /** the ⋯ menu of a row */
  actions(it: FileItem, group?: string): { label: string; danger?: boolean; run: () => void }[] {
    const toServer = !!it.browser && !it.server && !!this.server;
    const toBrowser = !!it.server && !it.browser && !it.server.store;
    return [
      { label: P.rename, run: () => this.startRename(it, group) },
      { label: P.organisms, run: () => this.openOrganisms(it) },
      ...(makeSourceOf(it) ? [{ label: GENE_TABLE_TEXT.menu, run: () => this.makeTable(it) }] : []),
      ...(toServer ? [{ label: P.copyTo('server'), run: () => void this.copyToServer(it) }] : []),
      ...(toBrowser ? [{ label: P.copyTo('browser'), run: () => void this.copyToBrowser(it) }] : []),
      ...(!it.server?.store || it.browser ? [{ label: P.download, run: () => void this.download(it, group) }] : []),
      { label: P.delete, danger: true, run: () => void this.remove(it, group) },
    ];
  }

  act(it: FileItem, label: string, group?: string) {
    this.menu = null;
    this.actions(it, group)
      .find((a) => a.label === label)
      ?.run();
  }

  /** "Make gene table…" (a GFF / GTF the backend can read): the dialog on it */
  makeTable(it: FileItem) {
    this.menu = null;
    const src = makeSourceOf(it);
    if (src) geneInfoUi.openMake(src);
  }

  startRename(it: FileItem, group?: string) {
    this.menu = null;
    this.renaming = { row: `${group ?? ''}|${it.key}`, key: it.key, text: it.name, error: '' };
    this.renameSide = this.side(it, group);
  }
  private renameSide: Location = 'browser';

  cancelRename() {
    this.renaming = null;
  }

  /** Enter: "Name required", "Name already used" stay on the row until fixed or canceled. */
  async commitRename(): Promise<boolean> {
    const rn = this.renaming;
    const it = rn && this.item(rn.key);
    if (!rn || !it) return false;
    const name = rn.text.trim();
    if (!name) {
      this.renaming = { ...rn, error: T.nameRequired };
      return false;
    }
    if (name === it.name) {
      this.renaming = null;
      return true;
    }
    try {
      if (this.renameSide === 'browser' && it.browser) {
        if (this.browser.list.some((x) => x.sha256 !== it.browser!.sha256 && x.name === name)) throw new Error(T.nameUsed);
        await this.browser.call('files.rename', { sha256: it.browser.sha256, name });
        await this.browser.load();
      } else if (it.server && this.server) {
        await this.server.rename(it.server.path, name);
        await this.loadServer();
      }
      this.renaming = null;
      return true;
    } catch (e) {
      this.renaming = { ...rn, error: firstLine(e) };
      return false;
    }
  }

  openOrganisms(it: FileItem) {
    this.menu = null;
    const d: OrgDialog = new OrgDialog(
      it,
      (tags) => this.setTags(it, tags),
      () => {
        if (this.orgDialog === d) this.orgDialog = null;
      },
    );
    this.orgDialog = d;
  }

  /** Write a file's tags on each side it is on (null: never set). */
  async setTags(it: FileItem, tags: string[] | null) {
    if (it.browser) await this.browser.setOrganisms(it.browser, tags);
    const s = this.server;
    if (it.server && s) {
      try {
        await s.setTags(it.server.path, tags);
        this.srvTags = await s.tags();
      } catch (e) {
        toasts.push('error', T.cantDo(`tag ${it.name}`, firstLine(e)));
      }
    }
  }

  /** a suggested tag clicked: confirmed as it is */
  confirmGuess(it: FileItem) {
    if (it.guess) void this.setTags(it, [...it.tags]);
  }

  async download(it: FileItem, group?: string) {
    this.menu = null;
    if (this.side(it, group) === 'browser' && it.browser) return this.browser.download(it.browser);
    const s = this.server;
    if (!s || !it.server) return;
    try {
      saveBlob(it.name, await s.download(it.server.path));
    } catch (e) {
      toasts.push('error', T.cantDo(`download ${it.name}`, firstLine(e)));
    }
  }

  /** Delete: a library file as Settings › Files did (a used one asks first, else at once with Undo); a server file at
   *  once into the server's trash, Undo. A file on both sides: the copy of the row's side. */
  async remove(it: FileItem, group?: string) {
    this.menu = null;
    this.details = null;
    if (this.side(it, group) === 'browser' && it.browser) return this.browser.remove(it.browser);
    const s = this.server;
    if (!s || !it.server) return;
    const path = it.server.path;
    try {
      const { token } = await s.remove(path);
      await this.loadServer();
      toasts.push('success', T.deleted(it.name), {
        label: T.undo,
        run: () =>
          void s
            .restore(token)
            .then(() => this.loadServer())
            .catch((e) => toasts.push('error', T.cantDo(`restore ${it.name}`, firstLine(e)))),
      });
    } catch (e) {
      toasts.push('error', T.cantDo(`delete ${it.name}`, firstLine(e)));
    }
  }

  // ------------------------------------------------------------ copies

  private startTransfer(to: Location, name: string, run: (t: Transfer) => Promise<void>): Transfer {
    const t: Transfer = { id: ++this.seq, to, name, done: 0, total: 0, status: 'running', error: '', ac: new AbortController(), run };
    this.transfers = [...this.transfers, t];
    void this.runTransfer(t.id);
    return t;
  }

  /** the live (reactive) transfer */
  private live(id: number): Transfer | undefined {
    return this.transfers.find((x) => x.id === id);
  }

  private async runTransfer(id: number) {
    const t = this.live(id);
    if (!t) return;
    try {
      await t.run(t);
      this.transfers = this.transfers.filter((x) => x.id !== id);
    } catch (e) {
      if (isCancel(e) || t.ac.signal.aborted) {
        this.transfers = this.transfers.filter((x) => x.id !== id);
        return;
      }
      const x = this.live(id);
      if (x) {
        x.status = 'error';
        x.error = firstLine(e);
      }
    }
  }

  /** a transfer's row text */
  line(t: Transfer): string {
    return t.status === 'error' ? P.cantCopy(t.name, t.error) : P.progress(t.to, t.name, t.done, t.total);
  }

  /** × on a running copy: stopped (a partial upload is deleted by the contents client), its row gone */
  cancel(t: Transfer) {
    t.ac.abort();
    this.transfers = this.transfers.filter((x) => x.id !== t.id);
  }

  dismiss(t: Transfer) {
    this.transfers = this.transfers.filter((x) => x.id !== t.id);
  }

  retry(t: Transfer) {
    this.transfers = this.transfers.filter((x) => x.id !== t.id);
    this.startTransfer(t.to, t.name, t.run);
  }

  /** A library file's contents: this page's library hands its OPFS file (read in slices); a backend's reads it whole. */
  async browserBlob(f: LibraryFile): Promise<Blob> {
    if (this.browser === pageFiles) return (await (await localLibrary()).blob(f.sha256)).blob;
    const r = await this.browser.call('files.read', { sha256: f.sha256 });
    return new Blob([r.bytes as Uint8Array<ArrayBuffer>]);
  }

  /** the names in a server folder now (the clash rule) */
  private async namesIn(dir: string): Promise<{ name: string }[]> {
    const l = await this.server!.list();
    return [...l.dirs, ...l.files].filter((x) => folderOf(x.path) === dir);
  }

  private async upload(t: Transfer, blob: Blob, name0: string, dir: string): Promise<string> {
    const s = this.server;
    if (!s) throw new Error('Not connected');
    t.total = blob.size;
    const name = freeName(name0, await this.namesIn(dir));
    const path = joinPath(dir, name);
    await s.upload(path, blob, {
      signal: t.ac.signal,
      onProgress: (done, total) => {
        t.done = done;
        if (total) t.total = total;
      },
    });
    return path;
  }

  /** "Copy to server": uploaded in chunks to the root (a name taken: a free one), its tags along. */
  copyToServer(it: FileItem, dir = ''): Transfer | null {
    this.menu = null;
    const f = it.browser;
    if (!f || !this.server) return null;
    return this.startTransfer('server', f.name, async (t) => {
      const blob = await this.browserBlob(f);
      const path = await this.upload(t, blob, f.name, dir);
      if (Array.isArray(f.organisms)) await this.server!.setTags(path, f.organisms).catch(() => {});
      await this.loadServer();
      toasts.push('success', P.copied(path.split('/').pop()!, 'server'));
      this.flash(it.key);
    });
  }

  /** "Copy to this browser": downloaded in pieces, added to the library (a name taken there: a free one; the same
   *  contents: "Already in Files as …"), its tags along. */
  copyToBrowser(it: FileItem): Transfer | null {
    this.menu = null;
    const sf = it.server;
    if (!sf || sf.store || !this.server) return null;
    const tags = this.srvTags[sf.path];
    return this.startTransfer('browser', sf.name, async (t) => {
      const s = this.server;
      if (!s) throw new Error('Not connected');
      t.total = sf.size ?? 0;
      const blob = await s.download(sf.path, {
        signal: t.ac.signal,
        onProgress: (done, total) => {
          t.done = done;
          if (total) t.total = total;
        },
      });
      if (t.ac.signal.aborted) throw Object.assign(new Error('Canceled'), { type: 'Cancelled' });
      const head = guessable(sf.name) ? await blob.slice(0, 64 * 1024).text() : '';
      const store = this.browser;
      const added = await store.call('files.add', { file: new File([blob], sf.name), name: sf.name, kind: detectKind(sf.name, head) });
      if (Array.isArray(tags) && added.file.organisms == null) await store.call('files.set_organisms', { sha256: added.file.sha256, organisms: tags }).catch(() => {});
      await store.load();
      void orgGuesses.ensureLibrary(store, store.list);
      if (added.existing) toasts.push('info', T.already(added.file.name));
      else toasts.push('success', P.copied(added.file.name, 'browser'));
      this.flash(`sha:${added.file.sha256}`);
    });
  }

  /** A server file into a server folder (Location: a drop on a folder). */
  async moveServer(it: FileItem, dir: string) {
    const s = this.server;
    const sf = it.server;
    if (!s || !sf || folderOf(sf.path) === dir) return;
    try {
      await s.move(sf.path, dir);
      if (dir && !this.opened.includes(dir)) this.opened = [...this.opened, dir];
      await this.loadServer();
      this.flash(it.key);
    } catch (e) {
      toasts.push('error', T.cantDo(`move ${it.name}`, firstLine(e)));
    }
  }

  // ------------------------------------------------------------ drag and drop

  startDrag(it: FileItem, row: string) {
    this.drag = { key: it.key, row };
    this.menu = null;
  }

  endDrag() {
    this.drag = null;
    this.over = null;
  }

  /** While a row is dragged: the drop targets that make sense, at the top of the section. */
  get dropTargets(): Location[] {
    const it = this.drag && this.item(this.drag.key);
    if (!it) return [];
    const out: Location[] = [];
    if (it.server && !it.browser && !it.server.store) out.push('browser');
    if (it.browser && !it.server && this.server) out.push('server');
    return out;
  }

  /** a server folder takes the dragged file (it is on the server, elsewhere) */
  canMoveInto(dir: string): boolean {
    const it = this.drag && this.item(this.drag.key);
    return !!it?.server && folderOf(it.server.path) !== dir;
  }

  /** A drop on a target ("Copy to server" / "Copy to this browser") or a server folder. */
  async drop(target: { copy: Location } | { folder: string }) {
    const it = this.drag && this.item(this.drag.key);
    this.endDrag();
    if (!it) return;
    if ('copy' in target) {
      if (target.copy === 'server') this.copyToServer(it);
      else this.copyToBrowser(it);
    } else if (it.server) await this.moveServer(it, target.folder);
  }

  /** Files from the desktop (anywhere in the section): into this browser. */
  async dropFiles(list: File[]) {
    await this.addToBrowser(list);
  }

  /** Several files at once into this browser's library (kind detected; a taken name: a free one). */
  async addToBrowser(list: File[]) {
    const store = this.browser;
    let last = '';
    for (const f of list) {
      try {
        const head = guessable(f.name) ? await f.slice(0, 64 * 1024).text() : '';
        const r = await store.call('files.add', { file: f, name: f.name, kind: detectKind(f.name, head) });
        if (r.existing) toasts.push('info', T.already(r.file.name));
        last = `sha:${r.file.sha256}`;
      } catch (e) {
        toasts.push('error', T.cantAdd(f.name, firstLine(e)));
      }
    }
    await store.load();
    void orgGuesses.ensureLibrary(store, store.list);
    if (last) this.flash(last);
  }

  /** "+" (or "Add to this browser"): one file through Add file, several at once. */
  add(list: File[], to: Location = 'browser') {
    this.addMenu = false;
    if (to === 'server') {
      for (const f of list)
        this.startTransfer('server', f.name, async (t) => {
          await this.upload(t, f, f.name, '');
          await this.loadServer();
        });
      return;
    }
    if (list.length === 1) this.browser.openAdd(list[0], null, (f) => this.flash(`sha:${f.sha256}`));
    else if (list.length) void this.addToBrowser(list);
  }

  // ------------------------------------------------------------ Show in Files

  flash(key: string) {
    this.highlight = key;
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      if (this.highlight === key) this.highlight = null;
    }, HIGHLIGHT_MS);
  }

  /** "Show in Files" (a file picker): the panel open, Files expanded, the file (a library file by fingerprint or its
   *  path, a server file by path; else by name) scrolled to and flashed; its group expanded, a hiding filter lifted
   *  for it (the organism one shows it dimmed). */
  async reveal(t: { sha256?: string | null; path?: string | null; name?: string | null } = {}) {
    leftPanel.openFiles();
    await this.refresh();
    const sha = t.sha256 ?? libRef(t.path)?.sha256 ?? null;
    const items = this.items;
    const it =
      (sha && items.find((i) => i.sha256 === sha)) ||
      (t.path && items.find((i) => i.server?.path === t.path)) ||
      (t.name && items.find((i) => i.name === t.name)) ||
      null;
    if (!it) return;
    // every row, the ones the active organisms hide too
    const everything = () =>
      buildView(this.items, {
        groupBy: this.groupBy,
        show: this.show,
        server: !!this.server,
        active: orgFilter.active,
        organisms: genomeOrgs.map,
        showHidden: new Proxy({}, { get: () => true }),
        steps: this.stepList,
        folders: this.srvDirs,
        opened: this.opened,
      });
    const has = (g: { rows: { item: FileItem | null }[] }) => g.rows.some((r) => r.item?.key === it.key);
    // the Show filters hide it: back to the default view
    if (!everything().groups.some(has)) this.resetView();
    const g = everything().groups.find(has);
    if (g) {
      if (this.isCollapsed(g.id)) this.toggleGroup(g.id);
      if (g.rows.find((r) => r.item?.key === it.key)?.hidden) this.showHidden = { ...this.showHidden, [g.id]: true };
    }
    if (this.groupBy === 'location' && it.folder) {
      const segs = it.folder.split('/').filter(Boolean);
      for (let i = 1; i <= segs.length; i++) {
        const d = segs.slice(0, i).join('/');
        if (!this.opened.includes(d)) this.opened = [...this.opened, d];
      }
    }
    this.flash(it.key);
  }
}

export const filesPanel = new FilesPanel();

// ---------------------------------------------------------------- Make gene table's sources

/** A GFF / GTF by its name (.gff, .gff3, .gtf, and their .gz) */
export const isGffName = (name: string) => /\.(gff3?|gtf)(\.gz)?$/i.test(name);

/** A Files row as Make gene table's source: a GFF / GTF the backend reads (this browser's copy, the backend's library
 *  when it runs here; a kernel's server file by its contents path); null for other files. The tags copied are the
 *  confirmed ones. */
export function makeSourceOf(it: FileItem): MakeSource | null {
  if (!isGffName(it.name)) return null;
  const tags = it.guess ? [] : [...it.tags];
  const kernel = runtime.isKernel;
  const lib = it.browser && !kernel ? it.browser : null;
  if (lib) return { path: lib.path, name: lib.name, sha256: lib.sha256, tags };
  if (kernel && it.server && !it.server.store) return { path: it.server.path, name: it.server.name, sha256: it.server.sha256, tags, server: true };
  return null;
}

/** Make gene table opened without a file: the GFF / GTF files it can read */
export function makeSources(): MakeSource[] {
  return filesPanel.items.map((it) => makeSourceOf(it)).filter((s): s is MakeSource => !!s);
}

export type { Guess };
