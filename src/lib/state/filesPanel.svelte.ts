// The Files library's two sides (state for the Files page, state/filesPage.svelte.ts; the left panel that once showed it
// is gone, 2026-12-20). Its files come from two places: this browser's library (storage/library.ts in OPFS: through the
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
import { KernelBackend } from '../backend/kernel/client';
import type { TransferOptions } from '../backend/kernel/contents';
import { saveBlob } from '../download';
import { detectKind, fileParamField, FILES_TEXT as T, freeName, PANEL_TEXT as P, refsIn, type FileKind, type LibraryFile } from '../files';
import {
  folderOf,
  mergeItems,
  srvGuessKey,
  type FileItem,
  type Location,
  type ServerFile,
  type ServerFolder,
  type StepUse,
} from '../filesView';
import { cleanTag, organismOf, type Guess } from '../organisms';
import { findGenome, genomeById, tagId, tagIds } from '../genomes';
import { dataset } from './dataset.svelte';
import { geneInfoUi, type MakeSource } from './geneInfo.svelte';
import { browserFiles, localLibrary, pageFiles, type Files } from './files.svelte';
import { genomeOrgs, guessable, orgGuesses } from './organism.svelte';
import { genomeForm, genomeStore } from './genomes.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];
const isCancel = (e: unknown) => toErrorInfo(e).type === 'Cancelled';
const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

// ---------------------------------------------------------------- the server's files

/** What the Files page needs of a server (a kernel's: kernelServer; tests: a fake). */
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
  /** false: a delete here can't be held back and taken back (no Undo, the Files page confirms); absent: it can */
  canUndoDelete?: boolean;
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

/** A kernel's server as the Files page's store. */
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
    const tags = tagIds(item.tags, genomeStore.reg);
    this.chips = item.guess ? tags.map((t) => ({ tag: t, guessed: true })) : tags.map((t) => ({ tag: t, guessed: false }));
  }

  /** the registry's genomes (ids) under their organisms (the user's first, then the built-ins) */
  get presets(): { organism: string; genomes: string[] }[] {
    const reg = genomeStore.reg;
    return reg.organisms.map((o) => ({ organism: o.name, genomes: reg.genomes.filter((g) => g.organism === o.id && !g.organism_level).map((g) => g.id) })).filter((x) => x.genomes.length);
  }

  /** the free-text chips (no registry genome): each gets an organism select */
  get custom(): string[] {
    return this.chips.map((c) => c.tag).filter((t) => !genomeById(genomeStore.reg, t));
  }

  /** "Add genome…": the genome form as a dialog; the new genome is tagged here */
  addGenome() {
    genomeForm.open(this.text.trim(), (id) => {
      this.text = '';
      if (!this.has(id)) {
        this.changed = true;
        this.chips = [...this.chips, { tag: id, guessed: false }];
      }
    });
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
    tag = tagId(tag, genomeStore.reg);
    return this.chips.some((c) => c.tag === tag);
  }

  /** a genome (its id, or a built-in's name) on or off */
  toggle(tag: string) {
    tag = tagId(tag, genomeStore.reg);
    this.changed = true;
    this.chips = this.has(tag) ? this.chips.filter((c) => c.tag !== tag) : [...this.chips, { tag, guessed: false }];
  }

  /** a dashed chip clicked: confirmed */
  confirm(tag: string) {
    tag = tagId(tag, genomeStore.reg);
    this.changed = true;
    this.chips = this.chips.map((c) => (c.tag === tag ? { tag, guessed: false } : c));
  }

  remove(tag: string) {
    tag = tagId(tag, genomeStore.reg);
    this.changed = true;
    this.chips = this.chips.filter((c) => c.tag !== tag);
  }

  /** free text (Enter, comma): one genome or several */
  addText() {
    // a registry genome's name or alias: its id; anything else plain text
    const parts = this.text
      .split(',')
      .map(cleanTag)
      .filter((t): t is string => !!t)
      .map((t) => findGenome(genomeStore.reg, t)?.id ?? t);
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
  /** items keys of files whose delete waits for its Undo toast (the Files page): out of every list meanwhile */
  hidden = $state.raw<string[]>([]);

  transfers = $state<Transfer[]>([]);
  private seq = 0;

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

  // ------------------------------------------------------------ loading

  /** Load both sides (the section shows, the backend changed). */
  async refresh() {
    const store = this.browser;
    await Promise.all([store.load(), this.syncServer(true), genomeStore.sync()]);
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
    const all = this.allItems;
    return this.hidden.length ? all.filter((i) => !this.hidden.includes(i.key)) : all;
  }

  private get allItems(): FileItem[] {
    return mergeItems({
      browser: this.browser.list,
      server: this.server ? this.srvFiles : null,
      srvTags: this.srvTags,
      guessOf: (k) => orgGuesses.get(k),
      steps: this.stepList,
      dataset: dataset.summary?.name ?? null,
      history: this.historyFiles,
      reg: genomeStore.reg,
    });
  }

  /** the item of a key */
  item(key: string): FileItem | null {
    return this.items.find((i) => i.key === key) ?? null;
  }

  /** nothing at all, by side ("No files · drop them here or use Add files") */
  get empty(): boolean {
    if (this.hidden.length) return this.browser.loaded && (!this.server || this.srvStatus === 'ok') && !this.items.length;
    return this.browser.loaded && !this.browser.list.length && (!this.server || (this.srvStatus === 'ok' && !this.srvFiles.length));
  }

  // ------------------------------------------------------------ file actions

  /** "Make gene table…" (a GFF / GTF the backend can read): the dialog on it */
  makeTable(it: FileItem) {
    const src = makeSourceOf(it);
    if (src) geneInfoUi.openMake(src);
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

  /** a file's copy: this browser's when there is one, else the server's */
  async download(it: FileItem) {
    if (it.browser) return this.browser.download(it.browser);
    const s = this.server;
    if (!s || !it.server) return;
    try {
      saveBlob(it.name, await s.download(it.server.path));
    } catch (e) {
      toasts.push('error', T.cantDo(`download ${it.name}`, firstLine(e)));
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
    const f = it.browser;
    if (!f || !this.server) return null;
    return this.startTransfer('server', f.name, async (t) => {
      const blob = await this.browserBlob(f);
      const path = await this.upload(t, blob, f.name, dir);
      if (Array.isArray(f.organisms)) await this.server!.setTags(path, f.organisms).catch(() => {});
      await this.loadServer();
      toasts.push('success', P.copied(path.split('/').pop()!, 'server'));
    });
  }

  /** "Copy to this browser": downloaded in pieces, added to the library (a name taken there: a free one; the same
   *  contents: "Already in Files as …"), its tags along. */
  copyToBrowser(it: FileItem): Transfer | null {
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
    });
  }

  /** A server file into a server folder (the Files page's Folder select). */
  async moveServer(it: FileItem, dir: string) {
    const s = this.server;
    const sf = it.server;
    if (!s || !sf || folderOf(sf.path) === dir) return;
    try {
      await s.move(sf.path, dir);
      await this.loadServer();
    } catch (e) {
      toasts.push('error', T.cantDo(`move ${it.name}`, firstLine(e)));
    }
  }

  /** Several files at once into this browser's library (kind detected; a taken name: a free one). */
  async addToBrowser(list: File[]) {
    const store = this.browser;
    for (const f of list) {
      try {
        const head = guessable(f.name) ? await f.slice(0, 64 * 1024).text() : '';
        const r = await store.call('files.add', { file: f, name: f.name, kind: detectKind(f.name, head) });
        if (r.existing) toasts.push('info', T.already(r.file.name));
      } catch (e) {
        toasts.push('error', T.cantAdd(f.name, firstLine(e)));
      }
    }
    await store.load();
    void orgGuesses.ensureLibrary(store, store.list);
  }

  /** "To server": each file uploaded to the server's root (progress rows on the Files page). */
  addToServer(list: File[]) {
    for (const f of list)
      this.startTransfer('server', f.name, async (t) => {
        await this.upload(t, f, f.name, '');
        await this.loadServer();
      });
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
