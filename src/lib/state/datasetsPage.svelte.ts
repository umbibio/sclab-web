// The Datasets page (docs/contracts/datasets-files-pages.md §1): a table of the datasets held (the switcher's records,
// state/datasets.svelte.ts) with what each holds and costs, a details panel for the selected row, and the dataset
// actions in one place (docs/contracts/dataset-switcher.md §2: the ⋯ menu Open / Load and open, Rename, Duplicate,
// Save…, Export…, Start over…, Unload, Remove; the details panel's primary, secondary and quiet buttons; a Not loaded
// row's "Load it first"; the bulk bar for checked rows: Merge datasets…, Unload, Remove). The memory figures come from
// memory.report (Settings › Memory's, state/memoryPage.svelte.ts). New here: Duplicate's memory ask and the genome tags
// of a dataset: the dataset info's `genome` (docs/contracts/dataset-info.md; state/datasetInfo.svelte.ts) for the
// current one; another one's as it was when last current; tags set before dataset info (kept on the record for the
// session) go into the record on its first edit.
import { tagIds } from '../genomes';
import { genomeStore } from './genomes.svelte';
import type { HistoryEntry } from '../backend';
import { duplicateCheck, DS_TEXT, savedState } from '../pages';
import { clock } from './clock.svelte';
import { dataset } from './dataset.svelte';
import { datasets, LIVE_TEXT, type DsRecord } from './datasets.svelte';
import type { FileItem } from '../filesView';
import { OrgDialog } from './filesPanel.svelte';
import { memoryPage } from './memoryPage.svelte';
import { dsInfo } from './datasetInfo.svelte';
import { datasetOrg } from './organism.svelte';
import { runtime } from './runtime.svelte';
import { startOver } from './startOver.svelte';
import { steps } from './steps.svelte';
import { ui } from './ui.svelte';

/** Source files up to this size get a fingerprint here (read and hashed once). */
const HASH_MAX = 64 * 2 ** 20;

export interface DsAction {
  label: string;
  /** why it is off ('' on) */
  dis: string;
  run: () => void;
  /** Remove: the danger color */
  danger?: boolean;
}

/** The ⋯ menu: actions and dividers. */
export type DsMenuItem = DsAction | 'sep';

class DatasetsPage {
  /** the selected row (its details panel) */
  sel = $state<string | null>(null);
  /** the row whose ⋯ menu is open */
  menu = $state<string | null>(null);
  /** Genomes… for a dataset (the file tags' dialog) */
  orgDialog = $state.raw<OrgDialog | null>(null);
  /** Duplicate's memory ask: "Duplicate pbmc-12k? · uses about 1.4 GB · 3.5 of 4.0 GB after" */
  ask = $state<{ id: string; line: string } | null>(null);
  /** the checked rows (the bulk bar) */
  checked = $state<string[]>([]);
  private hashing = new Set<string>();

  get selected(): DsRecord | null {
    return this.sel ? (datasets.rec(this.sel) ?? null) : null;
  }

  select(id: string) {
    this.menu = null;
    this.sel = id;
  }

  toggleMenu(id: string) {
    this.menu = this.menu === id ? null : id;
  }

  // ------------------------------------------------------------ what a row shows

  isCurrent(r: DsRecord): boolean {
    return r.id === datasets.currentId;
  }

  /** its size in memory (the report's, else the record's); null: not in memory */
  memory(r: DsRecord): number | null {
    const rep = memoryPage.report;
    const live = datasets.liveOf(r);
    const inMem = this.isCurrent(r) || datasets.isLive(r);
    if (!inMem) return null;
    const d = rep?.datasets.find((x) => (live && x.id === live) || (this.isCurrent(r) && x.active));
    return d?.bytes ?? r.bytes ?? null;
  }

  /** a kernel's (server icon) or this browser's */
  location(r: DsRecord): 'browser' | 'server' {
    return (datasets.noStore && datasets.isLive(r)) || datasets.isParked(r) ? 'server' : 'browser';
  }

  /** History entries that changed the data (the current one's now) */
  steps(r: DsRecord): number {
    if (this.isCurrent(r)) return (dataset.summary?.history ?? []).filter((e) => !e.status || e.status === 'success').length;
    return r.hist ?? 0;
  }

  /** the restore points it can go back to: the current one's (the backend's latest, the one before a start over); another
   *  one's browser copy (its restore point once it is current again) */
  restorePoints(r: DsRecord): number {
    if (this.isCurrent(r)) return (steps.restorePointAt != null ? 1 : 0) + (steps.beforeOf(r.id)?.snapId ? 1 : 0);
    return r.copy != null && !datasets.noStore ? 1 : 0;
  }

  saved(r: DsRecord) {
    return savedState(datasets.editOf(r), r.savedAt, clock.now);
  }

  /** its genome tags: the ones set, else the guess (the current one's now, another one's when it was last current) */
  genomes(r: DsRecord): { tags: string[]; guess: boolean } {
    const reg = genomeStore.reg;
    const info = this.isCurrent(r) ? (dsInfo.data ? dsInfo.genomeTags : []) : (r.infoBrief?.genomes ?? []);
    if (info.length) return { tags: tagIds(info, reg), guess: false };
    if (Array.isArray(r.genomes)) return { tags: tagIds(r.genomes, reg), guess: false };
    const g = tagIds(this.isCurrent(r) ? datasetOrg.genomes : (r.guessed ?? []), reg);
    return { tags: g, guess: g.length > 0 };
  }

  /** The current dataset's: its dataset info's `genome`; another one's: tags for the session (into its record on its
   *  first dataset info edit). */
  async setGenomes(id: string, tags: string[] | null) {
    const r = datasets.rec(id);
    if (!r) return;
    if (this.isCurrent(r) && runtime.status === 'ready') {
      await dsInfo.ensure();
      await dsInfo.setGenomeTags(tags);
      return;
    }
    r.genomes = tags ? [...tags] : null;
  }

  /** The details panel's "Dataset info": the title ('' none) and the checklist count (null: not known yet) */
  infoOf(r: DsRecord): { title: string; done: number; total: number } | null {
    if (this.isCurrent(r)) {
      if (!dsInfo.data) return null;
      const it = dsInfo.items;
      return { title: typeof dsInfo.info.title === 'string' ? dsInfo.info.title : '', done: it.filter((i) => i.done).length, total: it.length };
    }
    return r.infoBrief ?? null;
  }

  /** "Edit…": the Info page (another dataset becomes current first) */
  async editInfo(id: string) {
    this.menu = null;
    await dsInfo.openPage(id);
  }

  /** Genome(s), editable like a file's tags: the Genomes… dialog on the dataset (the guess as dashed chips) */
  editGenomes(id: string) {
    const r = datasets.rec(id);
    if (!r) return;
    this.menu = null;
    const g = this.genomes(r);
    // a stand-in item: the dialog edits tags and shows a name; the guess (any non-null) makes its chips dashed
    const stand: FileItem = { key: `ds:${r.id}`, name: r.name, kind: 'reference', size: null, sha256: null, locations: [], browser: null, server: null, folder: null, tags: g.tags, guess: g.guess ? [] : null, steps: [], used: [], usedHere: false };
    const d: OrgDialog = new OrgDialog(
      stand,
      async (tags) => this.setGenomes(id, tags),
      () => {
        if (this.orgDialog === d) this.orgDialog = null;
      },
    );
    this.orgDialog = d;
  }

  /** the last 3 History entries (the latest first) */
  recent(r: DsRecord): HistoryEntry[] {
    const h = this.isCurrent(r) ? (dataset.summary?.history ?? []).slice(-3) : (r.recent ?? []);
    return [...h].reverse();
  }

  label(e: HistoryEntry): string {
    return steps.historyLabel(e.step, e.slot, e.slot_label);
  }

  /** the source file's name ('' a merge or a dataset adopted from a kernel) */
  sourceName(r: DsRecord): string {
    const s = r.source;
    if (!s) return '';
    if (s.kind === 'file') return s.file.name;
    if (s.kind === 'url') return s.name || s.url.split('?')[0].split('/').pop() || s.url;
    return s.name;
  }

  /** The source file's fingerprint: known (its record), else computed once for a local file up to 64 MB. */
  fingerprint(r: DsRecord): string | null {
    if (r.sha256 !== undefined) return r.sha256;
    const s = r.source;
    if (s?.kind !== 'file' || s.file.size > HASH_MAX || this.hashing.has(r.id) || typeof crypto === 'undefined' || !crypto.subtle) return null;
    this.hashing.add(r.id);
    void (async () => {
      try {
        const d = await crypto.subtle.digest('SHA-256', await s.file.arrayBuffer());
        const rec = datasets.rec(r.id);
        if (rec) rec.sha256 = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
      } catch {
        const rec = datasets.rec(r.id);
        if (rec) rec.sha256 = null;
      } finally {
        this.hashing.delete(r.id);
      }
    })();
    return null;
  }

  /** "Opened 2 h ago" ('' unknown) */
  opened(r: DsRecord): string {
    if (!r.openedAt) return '';
    return DS_TEXT.opened(new Date(r.openedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }));
  }

  // ------------------------------------------------------------ actions

  /** The ⋯ menu of a row, in the spec's order: Open (Load and open), Rename, Duplicate · Save…, Export… · Start over… ·
   *  Unload, Remove. A Not loaded row: Duplicate, Save, Export and Start over off ("Load it first"). */
  menuItems(r: DsRecord): DsMenuItem[] {
    const a = this.acts(r);
    return [a.open, a.rename, a.duplicate, 'sep', a.save, a.export, 'sep', a.startOver, 'sep', a.unload, a.remove];
  }

  /** The details panel's buttons: the primary (Open, hidden on the current row; Load for a Not loaded one), the
   *  secondary ones (Save…, Export…, Duplicate, Start over…), the quiet text buttons at the bottom (Unload, Remove). */
  details(r: DsRecord): { primary: DsAction | null; secondary: DsAction[]; quiet: DsAction[] } {
    const a = this.acts(r);
    const primary = this.isCurrent(r) ? null : datasets.notLoaded(r) ? { ...a.open, label: DS_TEXT.actLoad } : a.open;
    return { primary, secondary: [a.save, a.export, a.duplicate, a.startOver], quiet: [a.unload, a.remove] };
  }

  /** Every action of a row (act() finds one by its label). */
  actions(r: DsRecord): DsAction[] {
    return this.menuItems(r).filter((x): x is DsAction => x !== 'sep');
  }

  private acts(r: DsRecord) {
    const cur = this.isCurrent(r);
    const block = datasets.block;
    const live = !cur && datasets.isLive(r);
    const parked = datasets.isParked(r);
    const nl = datasets.notLoaded(r);
    const saveDis = nl ? DS_TEXT.loadFirst : live ? block : cur ? steps.exportH5adBlock : r.copy == null ? DS_TEXT.dupNotLoaded : block || steps.exportCopyBlock;
    return {
      open: { label: nl ? DS_TEXT.actLoadOpen : DS_TEXT.actOpen, dis: cur ? DS_TEXT.alreadyOpen : parked ? LIVE_TEXT.parkedTip : block, run: () => this.open(r.id) },
      rename: { label: DS_TEXT.actRename, dis: '', run: () => this.rename(r.id) },
      duplicate: { label: DS_TEXT.actDuplicate, dis: nl ? DS_TEXT.loadFirst : datasets.dupBlock(r), run: () => void this.duplicate(r.id) },
      save: { label: DS_TEXT.actSave, dis: saveDis, run: () => void datasets.openExport(r.id) },
      export: { label: DS_TEXT.actExport, dis: saveDis, run: () => void datasets.exportRow(r.id) },
      startOver: { label: DS_TEXT.actStartOver, dis: nl ? DS_TEXT.loadFirst : cur ? startOver.block : DS_TEXT.openFirst, run: () => void startOver.open() },
      unload: { label: DS_TEXT.actUnload, dis: datasets.unloadBlock(r), run: () => void datasets.unload(r.id) },
      remove: { label: DS_TEXT.actRemove, dis: datasets.removeBlock(r), run: () => datasets.remove(r.id), danger: true },
    } satisfies Record<string, DsAction>;
  }

  act(r: DsRecord, label: string) {
    this.menu = null;
    const a = this.actions(r).find((x) => x.label === label) ?? (label === DS_TEXT.actLoad ? this.details(r).primary : null);
    if (a && !a.dis) a.run();
  }

  // ------------------------------------------------------------ bulk (checked rows)

  /** the checked rows still listed, in list order */
  get checkedRecs(): DsRecord[] {
    return datasets.list.filter((d) => this.checked.includes(d.id));
  }

  get allChecked(): boolean {
    return datasets.list.length > 0 && this.checkedRecs.length === datasets.list.length;
  }

  toggleCheck(id: string) {
    this.checked = this.checked.includes(id) ? this.checked.filter((x) => x !== id) : [...this.checked, id];
  }

  /** the header checkbox: all, or none when all are checked */
  toggleAll() {
    this.checked = this.allChecked ? [] : datasets.list.map((d) => d.id);
  }

  clearSelection() {
    this.checked = [];
  }

  /** Why each bulk action is off ('' on). */
  get bulkBlock(): { merge: string; unload: string; remove: string } {
    const rows = this.checkedRecs;
    return {
      merge: rows.length < 2 ? DS_TEXT.mergeTwo : datasets.mergeBlock,
      unload: rows.some((d) => !datasets.unloadBlock(d)) ? '' : (rows.map((d) => datasets.unloadBlock(d))[0] ?? ''),
      remove: rows.some((d) => !datasets.removeBlock(d)) ? '' : (rows.map((d) => datasets.removeBlock(d))[0] ?? ''),
    };
  }

  /** Merge datasets… with the checked rows preselected (the merge reads Not loaded ones). */
  bulkMerge() {
    if (this.bulkBlock.merge) return;
    datasets.openMerge(this.checkedRecs.map((d) => d.id));
  }

  bulkUnload() {
    if (this.bulkBlock.unload) return;
    void datasets.unload(this.checkedRecs.map((d) => d.id));
  }

  bulkRemove() {
    if (this.bulkBlock.remove) return;
    datasets.remove(this.checkedRecs.map((d) => d.id));
  }

  open(id: string) {
    datasets.pick(id);
  }

  rename(id: string) {
    this.menu = null;
    this.sel = id;
    datasets.startRename(id);
  }

  /** "Open History": History & tables on History (another dataset becomes current first: at once from memory or
   *  browser storage; one to load from its source asks first, as a switch does). */
  async openHistory(id: string) {
    const r = datasets.rec(id);
    if (!r) return;
    if (!this.isCurrent(r)) {
      if (datasets.isLive(r)) await datasets.activate(id);
      else if (r.copy != null && !datasets.noStore) await datasets.switchTo(id, false);
      else {
        datasets.pick(id);
        return;
      }
      if (!this.isCurrent(r)) return;
    }
    ui.secTab = 'history';
    ui.goto('data');
  }

  /** Duplicate: over 80 % of the memory limit after it, ask first ("Duplicate pbmc-12k? · uses about 1.4 GB · 3.5 of
   *  4.0 GB after"); else at once. */
  async duplicate(id: string) {
    const r = datasets.rec(id);
    if (!r || datasets.dupBlock(r)) return;
    this.menu = null;
    await memoryPage.refresh();
    const rep = memoryPage.report;
    const bytes = this.memory(r) ?? r.bytes ?? 0;
    const c = duplicateCheck(rep?.used, rep?.limit, bytes);
    if (c.ask && c.after != null && rep?.limit) {
      this.ask = { id, line: DS_TEXT.dupConfirm(r.name, bytes, c.after, rep.limit) };
      return;
    }
    await this.runDuplicate(id);
  }

  async confirmDuplicate() {
    const a = this.ask;
    this.ask = null;
    if (a) await this.runDuplicate(a.id);
  }

  cancelDuplicate() {
    this.ask = null;
  }

  private async runDuplicate(id: string) {
    const made = await datasets.duplicate(id);
    if (made) {
      this.sel = made.id;
      void memoryPage.refresh();
    }
  }

  /** Memory settings */
  openMemory() {
    ui.openSettings('memory');
  }

  /** the empty page's Open…: the loader */
  openLoader() {
    datasets.add();
  }

  /** tests: the backend changed */
  get kernel(): boolean {
    return runtime.backend.kind === 'kernel';
  }
}

export const datasetsPage = new DatasetsPage();
