// The Datasets page (docs/contracts/datasets-files-pages.md §1): a table of the datasets held (the switcher's records,
// state/datasets.svelte.ts) with what each holds and costs, a details panel for the selected row, and the switcher's
// actions in one place (Open, Rename, Save…, Export…, Duplicate, Start over…, Close). The memory figures come from
// memory.report (Settings › Memory's, state/memoryPage.svelte.ts). New here: Duplicate's memory ask and the genome tags
// of a dataset (kept on its record for the session: the data isn't changed).
import type { HistoryEntry } from '../backend';
import { duplicateCheck, DS_TEXT, savedState } from '../pages';
import { clock } from './clock.svelte';
import { dataset } from './dataset.svelte';
import { datasets, LIVE_TEXT, type DsRecord } from './datasets.svelte';
import type { FileItem } from '../filesView';
import { OrgDialog } from './filesPanel.svelte';
import { memoryPage } from './memoryPage.svelte';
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
}

class DatasetsPage {
  /** the selected row (its details panel) */
  sel = $state<string | null>(null);
  /** the row whose ⋯ menu is open */
  menu = $state<string | null>(null);
  /** Genomes… for a dataset (the file tags' dialog) */
  orgDialog = $state.raw<OrgDialog | null>(null);
  /** Duplicate's memory ask: "Duplicate pbmc-12k? · uses about 1.4 GB · 3.5 of 4.0 GB after" */
  ask = $state<{ id: string; line: string } | null>(null);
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
    if (Array.isArray(r.genomes)) return { tags: r.genomes, guess: false };
    const g = this.isCurrent(r) ? datasetOrg.genomes : (r.guessed ?? []);
    return { tags: g, guess: g.length > 0 };
  }

  setGenomes(id: string, tags: string[] | null) {
    const r = datasets.rec(id);
    if (r) r.genomes = tags ? [...tags] : null;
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

  /** The actions of a row (the details panel's buttons, the ⋯ menu): the switcher's, in the spec's order. */
  actions(r: DsRecord): DsAction[] {
    const cur = this.isCurrent(r);
    const block = datasets.block;
    const live = !cur && datasets.isLive(r);
    const parked = datasets.isParked(r);
    return [
      { label: DS_TEXT.actOpen, dis: cur ? DS_TEXT.alreadyOpen : parked ? LIVE_TEXT.parkedTip : block, run: () => this.open(r.id) },
      { label: DS_TEXT.actRename, dis: '', run: () => this.rename(r.id) },
      {
        label: DS_TEXT.actSave,
        dis: live ? block : cur ? steps.exportH5adBlock : r.copy == null ? DS_TEXT.dupNotLoaded : block || steps.exportCopyBlock,
        run: () => void datasets.openExport(r.id),
      },
      {
        label: DS_TEXT.actExport,
        dis: live ? block : cur ? steps.exportH5adBlock : r.copy == null ? DS_TEXT.dupNotLoaded : block || steps.exportCopyBlock,
        run: () => void datasets.exportRow(r.id),
      },
      { label: DS_TEXT.actDuplicate, dis: datasets.dupBlock(r), run: () => void this.duplicate(r.id) },
      { label: DS_TEXT.actStartOver, dis: cur ? startOver.block : DS_TEXT.openFirst, run: () => void startOver.open() },
      // the current one: the switcher's Close (nothing open after); another one leaves the list (the switcher's Remove,
      // with Undo)
      { label: DS_TEXT.actClose, dis: cur ? block : datasets.removeBlock() || (parked ? LIVE_TEXT.parkedTip : ''), run: () => (cur ? void datasets.close(r.id) : datasets.remove(r.id)) },
    ];
  }

  act(r: DsRecord, label: string) {
    this.menu = null;
    const a = this.actions(r).find((x) => x.label === label);
    if (a && !a.dis) a.run();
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
