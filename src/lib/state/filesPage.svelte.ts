// The Files page (docs/contracts/datasets-files-pages.md §2): every file of the Files panel (state/filesPanel.svelte.ts:
// this browser's library and, with a kernel, the server's files, merged by fingerprint) as a table with a filter field,
// filter chips, Group by, sortable columns and a column menu; rows checked for bulk actions; a details panel for one
// file (rename in place, genome tags, notes, what it was made from, where it is, who used it, actions by kind) or for
// several (their genome, their size). The pure model: src/lib/pages.ts.
//
// Reused: the panel's files, copies (Copy to server / to this browser), downloads, genome tags (filesPanel.setTags),
// the Genomes… dialog, Make gene table. Notes live with the file's metadata: a library file's meta (files.set_meta,
// `notes`), a server file's sidecar <root>/.sclab/notes.json (server_files.set_notes); renames through files.rename and
// server_files.rename. Remembered per browser, apart from the panel's: Group by, filters, sort, columns, collapsed
// groups (sclab.filesPage).
import { libRef, type FileKind } from '../files';
import { folderOf, type FileItem, type Location } from '../filesView';
import {
  anyFilter,
  DEFAULT_PAGE_GROUP,
  DEFAULT_SORT,
  EXTRA_COLS,
  FP_TEXT,
  NO_FILTERS,
  nextSort,
  PAGE_GROUP_BYS,
  pageItem,
  pageRows,
  type ChipKey,
  type ExtraCol,
  type PageFilters,
  type PageGroupBy,
  type PageItem,
  type PageRow,
  type Sort,
  type SortKey,
} from '../pages';
import { datasets } from './datasets.svelte';
import { files } from './files.svelte';
import { filesPanel, makeSourceOf, OrgDialog } from './filesPanel.svelte';
import { GENE_INFO_STEP, geneInfoUi } from './geneInfo.svelte';
import { genomeOrgs } from './organism.svelte';
import { genomeStore } from './genomes.svelte';
import { tagId } from '../genomes';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

const KEY = 'sclab.filesPage';
const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];
const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
/** how long the delete's toast (Undo) stays, ms: the delete runs when it is gone */
export const UNDO_MS = 8000;
export const ATTACH_STEP = 'attach_metadata';
/** the table's row height (px): every row, group headers too (the virtualized window counts on it) */
export const ROW_H = 36;

interface Saved {
  groupBy: PageGroupBy;
  filters: PageFilters;
  sort: Sort;
  cols: ExtraCol[];
  collapsed: Partial<Record<PageGroupBy, string[]>>;
}

function readSaved(): Saved {
  const base: Saved = { groupBy: DEFAULT_PAGE_GROUP, filters: { ...NO_FILTERS }, sort: { ...DEFAULT_SORT }, cols: [], collapsed: {} };
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null');
    if (!v || typeof v !== 'object') return base;
    const str = (x: unknown) => (typeof x === 'string' && x ? x : null);
    const f = v.filters && typeof v.filters === 'object' ? v.filters : {};
    const filters: PageFilters = { text: typeof f.text === 'string' ? f.text : '', genome: str(f.genome), kind: str(f.kind) as PageFilters['kind'], location: f.location === 'browser' || f.location === 'server' ? f.location : null, usedBy: str(f.usedBy) };
    const sort: Sort = v.sort && typeof v.sort.key === 'string' ? { key: v.sort.key as SortKey, desc: !!v.sort.desc } : base.sort;
    const collapsed: Saved['collapsed'] = {};
    for (const k of PAGE_GROUP_BYS) if (Array.isArray(v.collapsed?.[k])) collapsed[k] = v.collapsed[k].filter((x: unknown) => typeof x === 'string');
    return {
      groupBy: PAGE_GROUP_BYS.includes(v.groupBy) ? v.groupBy : base.groupBy,
      filters,
      sort,
      cols: Array.isArray(v.cols) ? EXTRA_COLS.filter((c) => v.cols.includes(c)) : [],
      collapsed,
    };
  } catch {
    return base;
  }
}

interface PendingDelete {
  id: number;
  keys: string[];
  items: PageItem[];
  toast: number;
  /** set when the delete started: Undo is over */
  ran: Promise<void> | null;
}

export type PageMenu = ChipKey | 'group' | 'add' | 'cols' | null;

class FilesPage {
  groupBy = $state<PageGroupBy>(DEFAULT_PAGE_GROUP);
  filters = $state<PageFilters>({ ...NO_FILTERS });
  sort = $state<Sort>({ ...DEFAULT_SORT });
  cols = $state<ExtraCol[]>([]);
  collapsed = $state<Partial<Record<PageGroupBy, string[]>>>({});
  /** the menu open: a chip's, Group by, Add files, the column menu */
  menu = $state<PageMenu>(null);
  /** the rows checked (bulk), by item key */
  checked = $state<string[]>([]);
  /** the row clicked (its details, when none is checked) */
  focus = $state<string | null>(null);
  /** the name in edit (details panel): its text and error */
  naming = $state<{ key: string; text: string; error: string } | null>(null);
  /** server notes by contents path */
  srvNotes = $state.raw<Record<string, string>>({});
  /** files dropped with a server connected: where they go */
  dropAsk = $state.raw<File[] | null>(null);
  /** the delete confirm: the items and the line */
  delAsk = $state.raw<{ keys: string[]; line: string } | null>(null);
  /** Genomes… for one file or several (this page's own: the panel may be open beside it) */
  orgDialog = $state.raw<OrgDialog | null>(null);
  /** Show in Files: the row to scroll into view (the table's element does it); the count makes a repeat count */
  scrollTo = $state<{ key: string; n: number } | null>(null);
  /** the virtualized table: where it is scrolled to, how tall it is */
  scrollTop = $state(0);
  viewH = $state(720);
  private notesFor: unknown = null;

  constructor() {
    this.reload();
    // the app unloads: a delete waiting for its toast runs now (best effort, see flushDeletes)
    const w = globalThis as { addEventListener?: (t: string, f: () => void) => void };
    w.addEventListener?.('pagehide', () => void this.flushDeletes());
  }

  /** read the remembered view again (tests) */
  reload() {
    const v = readSaved();
    this.groupBy = v.groupBy;
    this.filters = v.filters;
    this.sort = v.sort;
    this.cols = v.cols;
    this.collapsed = v.collapsed;
  }

  private save() {
    try {
      globalThis.localStorage?.setItem(KEY, JSON.stringify({ groupBy: this.groupBy, filters: this.filters, sort: this.sort, cols: this.cols, collapsed: this.collapsed }));
    } catch {
      /* for this page only */
    }
  }

  // ------------------------------------------------------------ the files

  /** Load both sides and the server's notes (the page shows, the backend changed). */
  async refresh() {
    await filesPanel.refresh();
    await this.loadNotes(true);
  }

  async loadNotes(force = false) {
    const s = filesPanel.server;
    if (s !== this.notesFor) force = true;
    this.notesFor = s;
    if (!force) return;
    if (!s?.notes) {
      this.srvNotes = {};
      return;
    }
    try {
      this.srvNotes = await s.notes();
    } catch {
      this.srvNotes = {};
    }
  }

  notesOf(it: FileItem): string {
    return it.browser?.meta?.notes ?? (it.server ? (this.srvNotes[it.server.path] ?? '') : '');
  }

  get items(): PageItem[] {
    return filesPanel.items.map((it) => pageItem(it, this.notesOf(it), genomeOrgs.map, genomeStore.reg));
  }

  get rows(): PageRow[] {
    return pageRows(this.items, { filters: this.filters, groupBy: this.groupBy, sort: this.sort, collapsed: this.collapsed[this.groupBy] ?? [], orgMap: genomeOrgs.map, steps: filesPanel.stepList, reg: genomeStore.reg });
  }

  item(key: string): PageItem | null {
    return this.items.find((p) => p.it.key === key) ?? null;
  }

  /** no file anywhere: "No files yet · drop them here or use Add files" */
  get empty(): boolean {
    return filesPanel.empty;
  }

  /** files, none passing the filters: "No files match · Clear filters" */
  get noMatch(): boolean {
    return !this.empty && this.items.length > 0 && !this.rows.some((r) => r.type === 'file') && anyFilter(this.filters);
  }

  // ------------------------------------------------------------ view controls

  setGroupBy(g: PageGroupBy) {
    this.groupBy = g;
    this.menu = null;
    this.save();
  }

  setText(text: string) {
    this.filters = { ...this.filters, text };
    this.save();
  }

  setChip(k: ChipKey, v: string | null) {
    // a genome: its registry id (a built-in's name typed or remembered: its id)
    if (k === 'genome' && v != null) v = tagId(v, genomeStore.reg);
    this.filters = { ...this.filters, [k]: v };
    this.menu = null;
    this.save();
  }

  clearFilters() {
    this.filters = { ...NO_FILTERS };
    this.menu = null;
    this.save();
  }

  sortBy(key: SortKey) {
    this.sort = nextSort(this.sort, key);
    this.save();
  }

  toggleCol(c: ExtraCol) {
    this.cols = this.cols.includes(c) ? this.cols.filter((x) => x !== c) : EXTRA_COLS.filter((x) => x === c || this.cols.includes(x));
    this.save();
  }

  isCollapsed(group: string): boolean {
    return (this.collapsed[this.groupBy] ?? []).includes(group);
  }

  toggleGroup(group: string) {
    const cur = this.collapsed[this.groupBy] ?? [];
    this.collapsed = { ...this.collapsed, [this.groupBy]: cur.includes(group) ? cur.filter((g) => g !== group) : [...cur, group] };
    this.save();
  }

  openMenu(m: PageMenu) {
    this.menu = this.menu === m ? null : m;
  }

  // ------------------------------------------------------------ selection

  isChecked(key: string): boolean {
    return this.checked.includes(key);
  }

  toggleCheck(key: string) {
    this.checked = this.isChecked(key) ? this.checked.filter((k) => k !== key) : [...this.checked, key];
    this.naming = null;
  }

  /** the header checkbox: every file shown, or none */
  get allChecked(): boolean {
    const shown = this.shownKeys;
    return shown.length > 0 && shown.every((k) => this.checked.includes(k));
  }

  get shownKeys(): string[] {
    return [...new Set(this.rows.flatMap((r) => (r.type === 'file' ? [r.p.it.key] : [])))];
  }

  toggleAll() {
    this.checked = this.allChecked ? [] : this.shownKeys;
  }

  clearSelection() {
    this.checked = [];
  }

  /** a row's click: its details */
  open(key: string) {
    this.focus = key;
    this.naming = null;
  }

  /** "Show in Files" (a file picker): the Files page with the file selected. Found by fingerprint (a library file's or
   *  its path), by server path, else by name; the filters that hide it lifted, its group expanded, the row scrolled to. */
  async reveal(t: { sha256?: string | null; path?: string | null; name?: string | null } = {}) {
    ui.goto('files');
    await this.refresh();
    const sha = t.sha256 ?? libRef(t.path)?.sha256 ?? null;
    const items = this.items;
    const p =
      (sha && items.find((i) => i.it.sha256 === sha)) || (t.path && items.find((i) => i.it.server?.path === t.path)) || (t.name && items.find((i) => i.it.name === t.name)) || null;
    if (!p) return;
    this.checked = [];
    this.open(p.it.key);
    const shown = () => this.rows.some((r) => r.type === 'file' && r.p.it.key === p.it.key);
    if (!shown() && anyFilter(this.filters)) this.clearFilters();
    // a collapsed group holds it: expanded (one at a time, until the row shows)
    for (const r of this.rows) {
      if (shown()) break;
      if (r.type === 'group' && r.collapsed) this.toggleGroup(r.group);
    }
    this.scrollTo = { key: p.it.key, n: (this.scrollTo?.n ?? 0) + 1 };
  }

  /** the checked files that still exist */
  get selected(): PageItem[] {
    const items = this.items;
    return this.checked.map((k) => items.find((p) => p.it.key === k)).filter((p): p is PageItem => !!p);
  }

  /** the details panel: one file (exactly one checked, else the row clicked), several, or none */
  get panel(): { one: PageItem } | { many: PageItem[] } | null {
    const sel = this.selected;
    if (sel.length > 1) return { many: sel };
    if (sel.length === 1) return { one: sel[0] };
    const f = this.focus ? this.item(this.focus) : null;
    return f ? { one: f } : null;
  }

  /** the bulk bar's copies make sense for some checked file */
  get canCopyToServer(): boolean {
    return !!filesPanel.server && this.selected.some((p) => p.it.browser && !p.it.server);
  }

  get canCopyToBrowser(): boolean {
    return this.selected.some((p) => p.it.server && !p.it.browser && !p.it.server.store);
  }

  // ------------------------------------------------------------ one file

  startName(p: PageItem) {
    this.naming = { key: p.it.key, text: p.it.name, error: '' };
  }

  cancelName() {
    this.naming = null;
  }

  /** The name, in place: every copy renamed (this browser's library, the server's file through server_files.rename);
   *  "Name required", "Name already used" stay until fixed or canceled. */
  async commitName(): Promise<boolean> {
    const n = this.naming;
    const p = n && this.item(n.key);
    if (!n || !p) return false;
    const name = n.text.trim();
    if (!name) {
      this.naming = { ...n, error: 'Name required' };
      return false;
    }
    if (name === p.it.name) {
      this.naming = null;
      return true;
    }
    const fp = filesPanel;
    try {
      if (p.it.browser) {
        if (fp.browser.list.some((x) => x.sha256 !== p.it.browser!.sha256 && x.name === name)) throw new Error('Name already used');
        await fp.browser.call('files.rename', { sha256: p.it.browser.sha256, name });
        await fp.browser.load();
      }
      if (p.it.server && fp.server) {
        const r = await fp.server.rename(p.it.server.path, name);
        // a server file known by its path: its key follows the new one
        const old = `srv:${p.it.server.path}`;
        const key = `srv:${r.path}`;
        if (this.focus === old) this.focus = key;
        this.checked = this.checked.map((k) => (k === old ? key : k));
        await fp.loadServer();
        // the notes went with it (the sidecar)
        await this.loadNotes(true);
      }
      this.naming = null;
      return true;
    } catch (e) {
      this.naming = { ...n, error: firstLine(e) };
      return false;
    }
  }

  /** Notes: saved with each copy's metadata ('' none). */
  async setNotes(p: PageItem, text: string) {
    const t = text.trim();
    if (t === p.notes) return;
    const fp = filesPanel;
    try {
      const f = p.it.browser;
      if (f) {
        const meta = { ...(f.meta ?? {}) };
        if (t) meta.notes = t;
        else delete meta.notes;
        await fp.browser.call('files.set_meta', { sha256: f.sha256, meta: Object.keys(meta).length ? meta : null });
        await fp.browser.load();
      }
      const s = fp.server;
      if (p.it.server && s?.setNotes) {
        await s.setNotes(p.it.server.path, t || null);
        await this.loadNotes(true);
      }
    } catch (e) {
      toasts.push('error', `Can't save notes · ${firstLine(e)}`); // invented
    }
  }

  /** the step a file goes to ("Use in Attach Metadata" for tables, "Use in Attach gene info" for gene tables) */
  useStep(p: PageItem): { label: string; step: string } | null {
    if (p.kind === 'table') return { label: FP_TEXT.useAttach, step: ATTACH_STEP };
    if (p.kind === 'gene_table') return { label: FP_TEXT.useGeneInfo, step: GENE_INFO_STEP };
    return null;
  }

  /** why "Use in …" is off ('' on) */
  useBlock(p: PageItem): string {
    const u = this.useStep(p);
    if (!u) return '';
    if (datasets.none) return FP_TEXT.openDatasetFirst;
    if (!steps.items.some((i) => i.step.name === u.step)) return FP_TEXT.noStep;
    return '';
  }

  /** "Use in Attach Metadata" / "Use in Attach gene info": the file in the backend's library (a kernel takes a server
   *  file or this browser's copy into its own), then the step opens with it picked. */
  async useIn(p: PageItem) {
    const u = this.useStep(p);
    if (!u || this.useBlock(p)) return;
    const it = p.it;
    const kind: FileKind = it.kind;
    let path: string | null = null;
    try {
      if (!runtime.isKernel) path = it.browser?.path ?? null;
      else if (it.server && !it.server.store) path = (await files.addServer(it.server.path, it.name, kind))?.path ?? null;
      else if (it.browser) {
        const blob = await filesPanel.browserBlob(it.browser);
        path = (await files.call('files.add', { file: new File([blob], it.name), name: it.name, kind })).file.path;
        void files.load();
      }
    } catch (e) {
      toasts.push('error', `Can't use ${it.name} · ${firstLine(e)}`); // invented
      return;
    }
    if (!path) return;
    if (u.step === GENE_INFO_STEP) {
      geneInfoUi.openAttach(path);
      return;
    }
    const key = steps.items.find((i) => i.step.name === ATTACH_STEP)?.key;
    if (!key) return;
    steps.setValue(key, 'path', path);
    ui.section = 'analyze';
    steps.pick(key);
  }

  /** "Make gene table…" (a GFF / GTF) */
  makeTable(p: PageItem) {
    if (makeSourceOf(p.it)) filesPanel.makeTable(p.it);
  }

  canMakeTable(p: PageItem): boolean {
    return !!makeSourceOf(p.it);
  }

  /** the server's folders for the details panel's Folder select: the root, then each folder by path */
  get folders(): { path: string; label: string }[] {
    const s = filesPanel.server;
    if (!s) return [];
    return [{ path: '', label: s.root }, ...filesPanel.srvDirs.map((d) => ({ path: d.path, label: `${s.root}/${d.path}` })).sort((a, b) => a.path.localeCompare(b.path))];
  }

  /** a server file into another server folder (the Folder select; the drop on a folder of the old panel) */
  async moveTo(p: PageItem, dir: string) {
    const sf = p.it.server;
    if (!sf || sf.store || folderOf(sf.path) === dir) return;
    const old = p.it.key;
    await filesPanel.moveServer(p.it, dir);
    // a server-only file known by its path: its key follows the new one
    if (old.startsWith('srv:')) {
      const key = `srv:${joinPath(dir, sf.name)}`;
      if (this.focus === old) this.focus = key;
      this.checked = this.checked.map((k) => (k === old ? key : k));
    }
    await this.loadNotes(true);
  }

  /** a file's genome tags: the Genomes… dialog (the details panel's Edit) */
  editGenomes(p: PageItem) {
    this.setGenomeAll([p]);
  }

  // ------------------------------------------------------------ several files (bulk)

  /** "Set genome…" (bulk, or the several-files panel): the Genomes… dialog for all of them (their common tags) */
  setGenomeAll(list: PageItem[] = this.selected) {
    this.menu = null;
    if (!list.length) return;
    const common = list[0].it.tags.filter((t) => list.every((p) => p.it.tags.includes(t)));
    const stand: FileItem = list.length === 1 ? list[0].it : { ...list[0].it, name: FP_TEXT.nFiles(list.length), tags: common, guess: null };
    const d: OrgDialog = new OrgDialog(
      stand,
      async (tags) => {
        for (const p of list) await filesPanel.setTags(p.it, tags);
      },
      () => {
        if (this.orgDialog === d) this.orgDialog = null;
      },
    );
    this.orgDialog = d;
  }

  copyToServer(list: PageItem[] = this.selected) {
    for (const p of list) if (p.it.browser && !p.it.server) filesPanel.copyToServer(p.it);
  }

  copyToBrowser(list: PageItem[] = this.selected) {
    for (const p of list) if (p.it.server && !p.it.browser && !p.it.server.store) filesPanel.copyToBrowser(p.it);
  }

  async download(list: PageItem[] = this.selected) {
    for (const p of list) await filesPanel.download(p.it);
  }

  /** Delete. Every location involved can take an Undo (browser library, a server that can hold a delete back): no
   *  confirm; the files leave every list at once, a toast "Deleted markers.csv" · Undo stays 8 s, and the delete runs
   *  when it is gone (time up, replaced by another toast, another delete, the page left, pagehide). Else it asks first,
   *  naming only the locations involved ("Delete 3 files? · they're removed from this browser and the server"), no Undo. */
  askDelete(list: PageItem[] = this.selected) {
    if (!list.length) return;
    if (this.undoable(list)) {
      this.startDelete(list);
      return;
    }
    const locs: Location[] = (['browser', 'server'] as Location[]).filter((l) => list.some((p) => p.it.locations.includes(l)));
    this.delAsk = { keys: list.map((p) => p.it.key), line: FP_TEXT.deleteConfirm(list.length, locs) };
  }

  /** every location of every file takes an Undo: this browser's library always (the delete is only held back); the
   *  server unless its store says it can't (`canUndoDelete: false`: a remote store with nothing to hold a delete) */
  undoable(list: PageItem[]): boolean {
    const s = filesPanel.server;
    return !list.some((p) => p.it.server && (!s || s.canUndoDelete === false));
  }

  cancelDelete() {
    this.delAsk = null;
  }

  /** the delete waiting for its toast (at most one: a new delete first runs the one before) */
  private pending: PendingDelete | null = null;
  private pendingSeq = 0;

  /** the confirm's Delete (a location without Undo): every copy of each, at once */
  async confirmDelete() {
    const a = this.delAsk;
    this.delAsk = null;
    if (!a) return;
    const items = a.keys.map((k) => this.item(k)).filter((p): p is PageItem => !!p);
    const n = await this.removeAll(items);
    this.settle(a.keys);
    if (n) toasts.push('success', FP_TEXT.deleted(n, items.length === 1 ? items[0].it.name : undefined));
  }

  /** hold the delete back: hide the files, show the toast with Undo */
  private startDelete(list: PageItem[]) {
    void this.flushDeletes();
    const keys = list.map((p) => p.it.key);
    const d: PendingDelete = { id: ++this.pendingSeq, keys, items: list, toast: 0, ran: null };
    this.pending = d;
    filesPanel.hidden = [...new Set([...filesPanel.hidden, ...keys])];
    this.settle(keys);
    d.toast = toasts.push('success', FP_TEXT.deleted(list.length, list[0].it.name), { label: FP_TEXT.undo, run: () => this.undoDelete(d.id) }, undefined, false, {
      ms: UNDO_MS,
      onClose: () => void this.runDelete(d),
    });
  }

  /** Undo: nothing was deleted, the files show again */
  private undoDelete(id: number) {
    const d = this.pending;
    if (!d || d.id !== id || d.ran) return;
    this.pending = null;
    filesPanel.hidden = filesPanel.hidden.filter((k) => !d.keys.includes(k));
  }

  /** a delete waiting for its toast runs now and the toast closes (the Files page left, pagehide, a new delete). On
   *  pagehide this is best effort: the requests are sent, but the page may be gone before they finish. */
  flushDeletes(): Promise<void> {
    const d = this.pending;
    if (!d) return Promise.resolve();
    if (d.toast) toasts.close(d.toast, false);
    return this.runDelete(d);
  }

  private runDelete(d: PendingDelete): Promise<void> {
    if (d.ran) return d.ran;
    if (this.pending === d) this.pending = null;
    d.ran = (async () => {
      await this.removeAll(d.items);
      filesPanel.hidden = filesPanel.hidden.filter((k) => !d.keys.includes(k));
    })();
    return d.ran;
  }

  /** Every copy of each: this browser's library (forced: History's uses keep its name and fingerprint), the server's
   *  file (into its trash). A failure toasts and the rest go on. Returns how many were deleted. */
  private async removeAll(items: PageItem[]): Promise<number> {
    const fp = filesPanel;
    // the requests go out together (a page being hidden gets them sent before it is gone)
    const done = await Promise.all(
      items.map(async (p) => {
        try {
          if (p.it.browser) await fp.browser.call('files.remove', { sha256: p.it.browser.sha256, force: true });
          if (p.it.server && fp.server) await fp.server.remove(p.it.server.path);
          return true;
        } catch (e) {
          toasts.push('error', `Can't delete ${p.it.name} · ${firstLine(e)}`);
          return false;
        }
      }),
    );
    await fp.browser.load();
    if (fp.server) await fp.loadServer();
    return done.filter(Boolean).length;
  }

  /** deleted (or held back): not checked, not in the details */
  private settle(keys: string[]) {
    this.checked = this.checked.filter((k) => !keys.includes(k));
    if (this.focus && keys.includes(this.focus)) this.focus = null;
  }

  // ------------------------------------------------------------ adding

  /** "Add files": to this browser (several at once, kinds detected), or to the server */
  add(list: File[], to: Location = 'browser') {
    this.menu = null;
    if (!list.length) return;
    if (to === 'server') filesPanel.addToServer(list);
    else void filesPanel.addToBrowser(list);
  }

  /** files dropped anywhere on the page: to this browser, or asked where with a server */
  drop(list: File[]) {
    if (!list.length) return;
    if (filesPanel.server) this.dropAsk = list;
    else this.add(list, 'browser');
  }

  dropTo(to: Location) {
    const l = this.dropAsk;
    this.dropAsk = null;
    if (l) this.add(l, to);
  }

  cancelDrop() {
    this.dropAsk = null;
  }

}

export const filesPage = new FilesPage();
