// The Datasets page (docs/contracts/datasets-page.md; Mockups layouts/datasets-page-mock.md, board
// project/Datasets.dc.html): one list of every dataset the app knows (the records store, state/records.svelte.ts, with
// the session's datasets, state/datasets.svelte.ts) in three sections that partition it, Open · Stored · Not stored,
// and the dataset view (a row click) with the tabs Summary · Info · Samples · History · Storage. Actions are the
// switcher's (load, switch, unload, remove, duplicate, export) on the session dataset; an entry not in this session is
// loaded from its browser copy or its source (a raw file is picked again: Open…).
import { tagIds } from '../genomes';
import type { DatasetSource, HistoryEntry, TableColumns } from '../backend';
import { saveBlob } from '../download';
import { COMMON_NAMES, shortName, speciesLabel } from '../references';
import { sizeText } from '../memory';
import { BACKING_TEXT, pickFile } from '../storage/backing';
import { START_TEXT } from '../startPage';
import { duplicateCheck, DS_TEXT } from '../pages';
import { memoryPage } from './memoryPage.svelte';
import type { StoredCopy } from '../storage/copies';
import {
  chainOf,
  childrenOf,
  differsFromRaw,
  DSP_TEXT as T,
  exportRecords,
  infoKey,
  lineageLine,
  listCsv,
  parseRecords,
  RECORDS_FILE,
  reloadSource,
  restageLocal,
  sectionOf,
  sourceLine,
  statusTags,
  treeOf,
  whenText,
  writableInfo,
  type DatasetEntry,
  type SampleSpecies,
  type EntryStatus,
  type EntryTable,
  type Section,
} from '../storage/records';
import { browserCopies } from './browserCopies.svelte';
import { placeSize, PLACE_TEXT, storagePlace } from './storagePlace.svelte';
import { dataset } from './dataset.svelte';
import { dsInfo } from './datasetInfo.svelte';
import { copyId, datasets, LOAD_KERNEL_TEXT, type DsRecord } from './datasets.svelte';
import { genomeStore } from './genomes.svelte';
import { library } from './references.svelte';
import { datasetOrg } from './organism.svelte';
import { picker } from './picker.svelte';
import { localFolders } from './localFolders.svelte';
import { openView } from './session';
import type { LocalRef } from '../storage/localFolders';
import { records } from './records.svelte';
import { s3 } from './s3.svelte';
import { s3conn } from './s3conn.svelte';
import { s3connect } from './s3connect.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { startOver } from './startOver.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

export type DsTab = 'summary' | 'info' | 'samples' | 'history' | 'storage';
export type Seg = 'all' | Section;
export const TABS: { id: DsTab; label: string }[] = [
  { id: 'summary', label: T.tabSummary },
  { id: 'info', label: T.tabInfo },
  { id: 'samples', label: T.tabSamples },
  { id: 'history', label: T.tabHistory },
  { id: 'storage', label: T.tabStorage },
];
export const SECTIONS: { id: Section; label: string; empty: string }[] = [
  { id: 'open', label: T.segOpen, empty: T.noOpen },
  { id: 'stored', label: T.segStored, empty: T.noStored },
  { id: 'notStored', label: T.segNotStored, empty: T.allStored },
];

/** One row of the list (and the dataset view's header). */
export interface DsRow {
  id: string;
  e: DatasetEntry;
  /** the session dataset, if any */
  r: DsRecord | undefined;
  status: EntryStatus;
  section: Section;
  current: boolean;
  /** changed since opened or exported: the warnings before it is lost */
  unsaved: boolean;
  /** "Unsaved changes" as a status (datasets.unsavedShown: not beside "Session saved") */
  unsavedShown: boolean;
  name: string;
  raw: boolean;
  line: string;
  src: string;
  shape: [number, number] | null;
  species: { text: string; tip: string; muted: boolean };
  reference: { text: string; tip: string; muted: boolean };
  opened: number;
  /** a folder copy's tag: "Not connected", "Folder not found", "Changed outside sclab" ('' none) */
  placeTag: string;
  /** a stored row's place when both places hold data: "in this browser", "in pbmc-lab" ('' otherwise) */
  placeNote: string;
}

export interface MenuItem {
  label: string;
  run: () => void;
  danger?: boolean;
  /** why it is off (its tooltip); '' or none: on */
  off?: string;
}

export type Confirm =
  | { kind: 'remove'; id: string }
  | { kind: 'delete-copy'; id: string }
  | { kind: 'import'; records: DatasetEntry[]; existing: number }
  | { kind: 'duplicate'; id: string; line: string }
  | { kind: 'species'; id: string; line: string; run: () => void }
  | null;

/** The column picker (a dialog on Summary). */
export interface Picker {
  entry: string;
  path: string;
  name: string;
  /** the dataset is open and current: Attach; else Add on open */
  open: boolean;
  data: TableColumns | null;
  error: string;
  ticked: string[];
  replace: string[];
  /** a choice was saved before (Add on open): 0 ticked is "Clear choice" */
  had: boolean;
}

const lc = (s: string) => s.toLowerCase();

class DatasetsPage {
  /** the dataset shown (its entry id); null: the list */
  view = $state<string | null>(null);
  tab = $state<DsTab>('summary');
  query = $state('');
  seg = $state<Seg>('all');
  collapsed = $state<Record<Section, boolean>>({ open: false, stored: false, notStored: false });
  sort = $state<{ by: 'name' | 'opened'; desc: boolean }>({ by: 'opened', desc: true });
  /** the open menu: 'list', 'ds', or a row's entry id */
  menu = $state<string | null>(null);
  confirm = $state<Confirm>(null);
  picker = $state<Picker | null>(null);
  /** Summary's lineage tree shown */
  treeOpen = $state(false);
  /** Info's checklist popover */
  checkOpen = $state(false);
  /** Samples tab: the samples ticked (their keys) */
  picked = $state<string[]>([]);

  constructor() {
    // the records' copy of the current dataset's info and samples (the Info editor's last read)
    records.refName = (id) => library.get(id)?.name ?? '';
    // Info typed on the open dataset: in its record at once (as edits, written into the data at its next load when
    // the browser copy is older); per-cell maps ({from, map}) stay in the data only
    dsInfo.onSave = (info) => {
      const e = records.of(datasets.current ?? undefined);
      if (!e) return;
      const plain = Object.fromEntries(Object.entries($state.snapshot(info) as Record<string, unknown>).filter(([, v]) => !(v && typeof v === 'object' && !Array.isArray(v) && ('map' in v || 'from' in v))));
      if (Object.keys(plain).length) records.setInfo(e.id, plain, true);
    };
    records.snapshotInfo = () => {
      const d = dsInfo.data;
      if (!d || dsInfo.forCurrent === false) return {};
      return { info: d.info, samples: this.samplesOf(), checklist: dsInfo.items.map((i) => ({ ...i })) };
    };
    // info kept in the records goes into the dataset through sclab's dataset_info step
    // (only the values: an obs column's summary is not one); the number of values written (0: it held them all
    // already), false when not written
    datasets.restoreInfo = async (id, info) => {
      await this.until(() => datasets.currentId !== id || (steps.canRunBasic && !dataset.pending), 120000);
      if (id !== datasets.currentId) return false;
      await dsInfo.ensure();
      const want = writableInfo(info);
      const same = (k: string) => JSON.stringify(dsInfo.info[k] ?? null) === JSON.stringify(want[k] ?? null);
      const patch = Object.fromEntries(Object.keys(want).filter((k) => !same(k)).map((k) => [k, want[k] ?? null]));
      dsInfo.error = '';
      if (Object.keys(patch).length) await dsInfo.save(patch);
      // written is enough: an obs field (a value for every cell, a per-sample map) reads back as the column's summary
      return id === datasets.currentId && !dsInfo.error ? Object.keys(patch).length : false;
    };
  }

  // ------------------------------------------------------------ rows

  /** The session dataset of an entry. */
  sessionOf(id: string): DsRecord | undefined {
    return datasets.list.find((d) => d.entry === id);
  }

  statusOf(e: DatasetEntry, r: DsRecord | undefined): EntryStatus {
    if (r) {
      if (datasets.isOpen(r)) return 'open';
      const st = datasets.stateOf(r);
      if (st === 'copy-lost') return 'copy-lost';
      if (st === 'source-missing') return 'source-missing';
      if (r.copy != null && !e.copyLost) return 'stored';
      if (r.source || datasets.isParked(r)) return 'available';
      if (e.copy && !e.copyLost) return 'stored';
      return 'record';
    }
    if (e.copy && !e.copyLost) return 'stored';
    if (e.copy && e.copyLost) return 'copy-lost';
    if (e.sourceMissing) return 'source-missing';
    if (this.localRef(e)) return 'available';
    if (e.source?.kind === 's3') return 's3';
    if (reloadSource(e.source)) return 'available';
    return 'record';
  }

  /** "Human + T. gondii" (tooltip with strains: "Homo sapiens + Toxoplasma gondii · RH"); none: Not set. */
  speciesOf(info: Record<string, unknown> | null): DsRow['species'] {
    const list = Array.isArray(info?.organisms) ? (info!.organisms as { organism?: string; strain?: string }[]) : [];
    if (!list.length) return { text: T.notSet, tip: T.noSpecies, muted: true };
    const reg = genomeStore.reg;
    const names = list.map((o) => {
      const org = reg.organisms.find((x) => x.id === o.organism || lc(x.name) === lc(String(o.organism ?? '')));
      const full = org?.name ?? speciesLabel(String(o.organism ?? ''));
      const common = org ? COMMON_NAMES[org.id] : undefined;
      const strain = o.strain ? (reg.strains.find((s) => s.id === o.strain)?.name ?? o.strain) : '';
      return { text: common ? common.charAt(0).toUpperCase() + common.slice(1) : shortName(full), tip: strain ? `${full} · ${strain}` : full };
    });
    return { text: names.map((n) => n.text).join(' + '), tip: names.map((n) => n.tip).join(' + '), muted: false };
  }

  referenceOf(info: Record<string, unknown> | null, e?: DatasetEntry): DsRow['reference'] {
    const id = typeof info?.reference === 'string' ? info.reference : '';
    if (!id) return { text: T.notSet, tip: T.noReference, muted: true };
    const ref = library.get(id);
    if (ref) return { text: ref.name, tip: ref.name, muted: false };
    const name = this.refNameOf(id, e);
    return { text: name, tip: `${name} ${T.notInLibrary}`, muted: false };
  }

  /** A reference not in the library: its name as last seen ("GRCh38 · Ensembl 110"), else its id. */
  refNameOf(id: string, e?: DatasetEntry): string {
    return library.get(id)?.name ?? (e?.refName || id);
  }

  /** The info a row shows: the current dataset's as the editor read it, else the entry's copy. */
  infoFor(e: DatasetEntry, r: DsRecord | undefined): Record<string, unknown> | null {
    if (r && r.id === datasets.currentId && dsInfo.data && dsInfo.forCurrent !== false) return dsInfo.info;
    return e.info;
  }

  rowOf(e: DatasetEntry, r = this.sessionOf(e.id)): DsRow {
    const status = this.statusOf(e, r);
    const current = !!r && r.id === datasets.currentId;
    const info = this.infoFor(e, r);
    return {
      id: e.id,
      e,
      r,
      status,
      section: sectionOf(status),
      current,
      unsaved: !!r && datasets.editOf(r) === 'Modified',
      unsavedShown: !!r && datasets.unsavedShown(r),
      name: r?.name ?? e.name,
      raw: e.raw,
      line: lineageLine(e, records.list),
      src: sourceLine(e.source),
      shape: r ? datasets.shapeOf(r) : e.shape,
      species: this.speciesOf(info),
      reference: this.referenceOf(info, e),
      opened: Math.max(e.openedAt, r?.openedAt ?? 0),
      placeTag: this.placeTag(e, status),
      placeNote: this.placeNote(e),
    };
  }

  /** Both places hold data (a folder connected): each stored row says where it is. */
  private get twoPlaces(): boolean {
    const c = browserCopies.data?.copies ?? [];
    return !!storagePlace.saved && storagePlace.shown && c.some((x) => x.place === 'folder') && c.some((x) => x.place !== 'folder');
  }

  /** "in this browser" or "in pbmc-lab" for a stored row while both places hold data; '' otherwise. */
  placeNote(e: DatasetEntry): string {
    if (!e.copy || e.copyLost || !this.twoPlaces) return '';
    return e.copy.place === 'folder' ? PLACE_TEXT.rowInFolder(storagePlace.name) : PLACE_TEXT.rowInBrowser;
  }

  /** Its Load is off: its folder isn't found (the tooltip "Folder not found"). */
  loadOff(row: DsRow): boolean {
    return row.placeTag === PLACE_TEXT.folderNotFound && this.action(row).label === T.load;
  }

  /** The copy's words by place: "Browser copy" / "Delete browser copy" / "Delete the browser copy of x?" for browser
   *  storage; "Stored copy" / "Delete stored copy" / "Delete the stored copy of x?" for the folder. */
  copyWords(row: DsRow): { label: string; delete: string; title: string } {
    if (row.e.copy?.place === 'folder') return { label: PLACE_TEXT.storedCopy, delete: PLACE_TEXT.deleteStored, title: PLACE_TEXT.deleteStoredTitle(row.name) };
    return { label: T.browserCopy, delete: T.deleteCopy, title: T.deleteCopyTitle(row.name) };
  }

  /** Delete stored copy is offered: a copy that is there, not a file dropped in the folder by hand. */
  canDeleteCopy(row: DsRow): boolean {
    return !!row.e.copy && !row.e.copyLost && !row.e.copy.adopted;
  }

  /** A folder copy's tag (storagePlace): its folder not readable, or its file changed outside sclab. */
  placeTag(e: DatasetEntry, status: EntryStatus): string {
    if (e.copy?.place !== 'folder' || e.copyLost || status === 'open') return '';
    return storagePlace.entryTag || (e.copy.changed ? PLACE_TEXT.changed : '');
  }

  /** Listed: every entry but those of a folder not connected now (Stop using; another folder chosen). */
  private listed(e: DatasetEntry): boolean {
    // (no folder connected: no folder entry, an old one without its folder's key neither)
    return e.copy?.place !== 'folder' || !storagePlace.shown || (!!storagePlace.key && e.copy.folder === storagePlace.key);
  }

  /** An entry's copy is in the folder. */
  inFolder(e: DatasetEntry): boolean {
    return e.copy?.place === 'folder' && !e.copyLost;
  }

  /** The Storage tab's place line and its move button; null: no folder connected or no copy. */
  placeOf(row: DsRow): { text: string; move: { label: string; run: () => void; block: string; busy: boolean } } | null {
    const e = row.e;
    if (!storagePlace.saved || !storagePlace.shown || !e.copy || e.copyLost) return null;
    const folder = this.inFolder(e);
    const to = folder ? 'browser' : 'folder';
    // off while a move runs (no tooltip: the strip says it) and for a folder that isn't found
    // a step running: no move ("Wait for the running step")
    const block = folder && storagePlace.access === 'not-found' ? PLACE_TEXT.folderNotFound : storagePlace.moveOff;
    return {
      text: folder ? PLACE_TEXT.storedIn(storagePlace.name) : PLACE_TEXT.storedInBrowser,
      move: { label: folder ? PLACE_TEXT.moveToBrowser : PLACE_TEXT.moveToFolder, block, busy: !!storagePlace.moving || storagePlace.waiting, run: () => void this.moveCopy(row, to) },
    };
  }

  /** Move to folder · Move to browser (an entry's Storage tab): the copy in this row's place. */
  async moveCopy(row: DsRow, to: 'browser' | 'folder') {
    const e = row.e;
    if (!e.copy || storagePlace.moving) return;
    if ((e.copy.place === 'folder' ? 'browser' : 'folder') !== to) return;
    if (to === 'browser' && !(await storagePlace.ensure('folder'))) return;
    await storagePlace.moveCopy(e.copy.id, to);
  }

  /** Every row: the records' entries (a session dataset not linked yet shows from a stand-in entry). */
  get rows(): DsRow[] {
    const out = records.list.filter((e) => this.listed(e)).map((e) => this.rowOf(e));
    for (const r of datasets.list) {
      if (r.entry && records.get(r.entry)) continue;
      const e = { ...records.blankFor(r) };
      out.push(this.rowOf(e, r));
    }
    return out;
  }

  private matches(row: DsRow): boolean {
    const q = lc(this.query.trim());
    if (!q) return true;
    return [row.name, row.src, row.species.text, row.species.tip, row.reference.text].some((s) => lc(s).includes(q));
  }

  private sorted(rows: DsRow[]): DsRow[] {
    const { by, desc } = this.sort;
    const k = desc ? -1 : 1;
    return [...rows].sort((a, b) => (by === 'name' ? k * a.name.localeCompare(b.name) : k * (a.opened - b.opened)) || a.name.localeCompare(b.name));
  }

  /** The rows the filter keeps. */
  get filtered(): DsRow[] {
    return this.rows.filter((r) => this.matches(r));
  }

  /** Segment counts (follow the filter text). */
  get counts(): Record<Seg, number> {
    const f = this.filtered;
    return { all: f.length, open: f.filter((r) => r.section === 'open').length, stored: f.filter((r) => r.section === 'stored').length, notStored: f.filter((r) => r.section === 'notStored').length };
  }

  /** The sections shown (all three, or the segment's), each with its rows in the sort. */
  get sections(): { id: Section; label: string; rows: DsRow[]; n: number; empty: string; expanded: boolean }[] {
    const f = this.filtered;
    return SECTIONS.filter((s) => this.seg === 'all' || this.seg === s.id).map((s) => {
      const rows = this.sorted(f.filter((r) => r.section === s.id));
      return { id: s.id, label: s.label, rows, n: rows.length, empty: this.query.trim() ? T.noMatches : s.empty, expanded: !this.collapsed[s.id] };
    });
  }

  /** Nothing at all: the empty state. */
  get none(): boolean {
    return this.rows.length === 0;
  }

  /** What shows when the filter and segment leave no row: "No datasets match" + Clear filter, or a segment's empty
   *  text + Show all; '' rows show. */
  get nothingShown(): { text: string; action: string; run: () => void } | null {
    if (this.none) return null;
    const shown = this.sections.reduce((n, s) => n + s.n, 0);
    if (shown) return null;
    if (this.query.trim()) return { text: T.noMatch, action: T.clearFilter, run: () => (this.query = '') };
    const s = SECTIONS.find((x) => x.id === this.seg);
    return { text: s?.empty ?? T.noMatch, action: T.showAll, run: () => (this.seg = 'all') };
  }

  toggleSection(id: Section) {
    this.collapsed = { ...this.collapsed, [id]: !this.collapsed[id] };
  }

  sortBy(by: 'name' | 'opened') {
    this.sort = this.sort.by === by ? { by, desc: !this.sort.desc } : { by, desc: by === 'opened' };
  }

  // ------------------------------------------------------------ storage line

  /** "4 stored · 2.9 GB of 10.9 GB" (every browser copy); at risk: the browser may clear them. */
  get storage(): { text: string; atRisk: boolean; lines?: string[] } {
    const d = browserCopies.data;
    // a folder connected: a line per place that holds data ("4 stored in pbmc-lab · 2.9 GB")
    const lines = d ? storagePlace.usageLines(d.copies) : null;
    if (lines) return { text: lines.join(' · '), lines, atRisk: false };
    const n = d?.copies.length ?? records.list.filter((e) => e.copy && !e.copyLost).length;
    const text = d?.usage_bytes != null && d.quota_bytes != null ? T.storeLine(n, sizeText(d.usage_bytes), sizeText(d.quota_bytes)) : T.storeCount(n);
    return { text, atRisk: d?.persisted === false };
  }

  /** The Storage tab's place section: browser storage's line (and its "may clear" note), or for a copy in the folder
   *  "Stored in pbmc-lab" with the folder's own line (the browser's note doesn't apply). */
  storageOf(row: DsRow): { heading: string; text: string; atRisk: boolean; folder: boolean } {
    if (row.e.copy?.place !== 'folder') {
      const s = this.storage;
      return { heading: T.thisBrowser, text: s.text, atRisk: s.atRisk, folder: false };
    }
    const c = (browserCopies.data?.copies ?? []).filter((x) => x.place === 'folder');
    return { heading: PLACE_TEXT.storedIn(storagePlace.name), text: PLACE_TEXT.folderLine(c.length, placeSize(c.reduce((s, x) => s + x.bytes, 0))), atRisk: false, folder: true };
  }

  async keep() {
    await browserCopies.keep();
  }

  /** Read storage: the copies there (migrated into records when stored before them), the usage line. */
  async refresh() {
    if (datasets.noStore) return;
    await browserCopies.refresh();
    const d = browserCopies.data;
    // the folder's key as it was read (Stop using while this read: its copies stay that folder's, not listed)
    if (d) records.syncCopies(d.copies, (id, place) => datasets.list.some((r) => r.id === datasets.currentId && r.copy != null && copyId(r) === id && datasets.copyPlace(r) === place), { key: browserCopies.folderKey, read: browserCopies.folderRead, name: storagePlace.name });
    await this.probeLocal();
  }

  // ------------------------------------------------------------ actions

  /** The one action a row shows, by its status (`short`: the list's button, the label its tooltip). */
  action(row: DsRow): { label: string; short: string; run: () => void } {
    const { r, e } = row;
    const again = { label: T.openSource, short: T.openSourceShort, run: () => void this.openSourceAgain(row) };
    const act = (label: string, run: () => void) => ({ label, short: label, run });
    switch (row.status) {
      case 'open':
        return row.current ? act(T.analyze, () => ui.goto('analyze')) : act(T.switchTo, () => void this.switchTo(row));
      case 'stored':
        return act(T.load, () => void this.load(row));
      case 'available':
        // from a folder added on This computer, nothing of it here: read from there again (no dialog)
        if (!r?.source && !e.copy && this.localRef(e)) return again;
        return act(T.load, () => void this.load(row));
      case 's3':
        return again;
      case 'copy-lost':
        if (r?.source || reloadSource(e.source) || e.source?.kind === 's3' || this.localRef(e)) return again;
        return this.openAction(row);
      case 'source-missing':
        return act(T.locate, () => void this.locate(row));
      default:
        return this.openAction(row);
    }
  }

  /** No data here to load: "Open…" (the loader). A kernel, whose Open page reads files from this computer but no
   *  folder: a picked file is "Locate file…" (chosen again, uploaded to the kernel); a folder says why, and offers the
   *  browser. */
  private openAction(row: DsRow): { label: string; short: string; run: () => void } {
    const src = row.e.source;
    const back = datasets.toBrowser();
    if (this.kernel && src?.kind === 'file') return { label: T.locate, short: T.locate, run: () => void this.chooseFile(row, true) };
    if (this.kernel && back && (src?.kind === 'dir' || (src?.kind === 'mtx' && !src.url)))
      return {
        label: LOAD_KERNEL_TEXT.useBrowser,
        short: LOAD_KERNEL_TEXT.useBrowser,
        run: () => {
          toasts.push('info', START_TEXT.cantLoad(row.name, LOAD_KERNEL_TEXT.folder));
          back();
        },
      };
    return { label: T.openFile, short: T.openFile, run: () => this.openFile(row) };
  }

  /** No data: record only, browser copy lost, source file not found (the banner). */
  noData(row: DsRow): boolean {
    return row.status === 'record' || row.status === 'copy-lost' || row.status === 'source-missing';
  }

  /** The ⋯ menu: Download .h5ad (open or stored), Duplicate (the data is there), Start over…, divider, Unload (open),
   *  Remove from list…. Start over works on the current dataset only (off as History's button is, `startOver.block`):
   *  another open one "Open it first", one not loaded "Load it first". */
  menuItems(row: DsRow): (MenuItem | 'sep')[] {
    const hasData = row.status === 'open' || row.status === 'stored';
    const out: (MenuItem | 'sep')[] = [];
    if (hasData) out.push({ label: T.download, run: () => void this.download(row) });
    if (hasData) out.push({ label: T.duplicate, run: () => void this.duplicate(row) });
    const off = row.status !== 'open' ? DS_TEXT.loadFirst : row.current ? startOver.block : DS_TEXT.openFirst;
    out.push({ label: DS_TEXT.actStartOver, run: () => void startOver.open(), off }, 'sep');
    if (row.status === 'open') out.push({ label: T.unload, run: () => void this.unload(row) });
    out.push({ label: T.removeFromList, run: () => this.askRemove(row), danger: true });
    return out;
  }

  get listMenu(): (MenuItem | 'sep')[] {
    return [
      { label: T.merge, run: () => datasets.openMerge() },
      { label: T.exportList, run: () => this.exportList() },
      'sep',
      { label: T.exportRecords, run: () => this.exportRecords() },
      { label: T.importRecords, run: () => void this.importRecords() },
    ];
  }

  run(item: MenuItem) {
    this.menu = null;
    item.run();
  }

  toggleMenu(id: string) {
    this.menu = this.menu === id ? null : id;
  }

  openData() {
    this.menu = null;
    datasets.add('datasets');
  }

  /** A row: the dataset view, on Summary. */
  show(id: string, tab: DsTab = 'summary') {
    this.menu = null;
    this.view = id;
    this.tab = tab;
    this.treeOpen = false;
    this.checkOpen = false;
    this.picked = [];
    this.pop = null;
    if (tab !== 'summary' || this.sessionOf(id)?.id === datasets.currentId) void dsInfo.ensure();
  }

  back() {
    this.view = null;
    this.menu = null;
    this.picker = null;
  }

  /** Esc: a menu, the checklist, a dialog, then the dataset view. */
  /** Escape: the top one only (a dialog, then a popover or menu); with none open, the dataset view goes back. */
  escape(): boolean {
    if (this.confirm) this.confirm = null;
    else if (this.picker) this.picker = null;
    else if (this.pop) this.pop = null;
    else if (this.menu) this.menu = null;
    else if (dsInfo.checkOpen || this.checkOpen) dsInfo.checkOpen = this.checkOpen = false;
    else if (this.view) this.back();
    else return false;
    return true;
  }

  async switchTo(row: DsRow) {
    const r = row.r;
    if (!r || datasets.block) return;
    if (datasets.isLive(r)) await datasets.activate(r.id);
    if (datasets.currentId === r.id) toasts.push('success', T.switched(r.name));
  }

  /** Load: a stored one from its browser copy, one with a source from there (the size check may ask); then the
   *  columns chosen for it are attached (one Attach Metadata step per table). With nothing open (this page, the start
   *  page's Stored in this browser): the progress and an error show on the row, then Analyze (docs/contracts/start-page.md). */
  async load(row: DsRow) {
    if (datasets.block) return;
    const { e } = row;
    // a folder copy: its folder allowed in this click (Load asks, then loads); a folder not found can't load
    if (this.inFolder(e) && row.status !== 'open' && !(await storagePlace.ensure('folder'))) return;
    // a file dropped in the folder by hand, not in this session: opened as a file is (the size and memory checks, the
    // loader), linked to its entry; the file itself is never written
    // (one listed this session by Download or Duplicate, never loaded, the same: its stand-in goes)
    const listedOnly = !row.r || (row.r.adopting && row.r.id !== datasets.currentId && !datasets.isLive(row.r));
    if (listedOnly && e.copy?.adopted && e.copy.place === 'folder' && !e.copyLost) {
      const file = await storagePlace.droppedFile(e.copy.id);
      if (file) {
        if (row.r) datasets.list = datasets.list.filter((x) => x !== row.r);
        if (datasets.rowError && datasets.rowError.id === e.id) datasets.rowError = null;
        await this.readAgain(e, { kind: 'file', file });
        return;
      }
    }
    let r = row.r;
    if (!r && e.copy && !e.copyLost) r = this.adopt(e) ?? undefined;
    if (datasets.rowError && datasets.rowError.id === r?.id) datasets.rowError = null;
    // (awaited to its end: a Resume follows the load through, the copy's check included)
    if (r) await datasets.pick(r.id, 'datasets', datasets.none);
    else {
      const src = reloadSource(e.source);
      if (!src && this.localRef(e)) {
        await this.reopenLocal(row);
        return;
      }
      if (!src) return this.openFile(row);
      if (e.pending.length) void this.afterLoad(e.id, true);
      await this.readAgain(e, src);
      return;
    }
    if (e.pending.length) void this.afterLoad(e.id);
  }

  /** Once the entry is loaded and current: the columns chosen before (Add on open), one Attach Metadata step per
   *  table, and the toast "Loaded pbmc-12k · attached 2 columns from lab-pool". */
  async afterLoad(id: string, viaLoader = false) {
    // through the loader: gives up when nothing is being opened for it any more (the loader closed)
    const gaveUp = () => viaLoader && records.expect !== id && datasets.current?.entry !== id && !datasets.loaderOpen && !dataset.pending && !dataset.opening;
    await this.until(() => (datasets.current?.entry === id && !steps.busy && !dataset.pending && !records.busy) || gaveUp());
    const e = records.get(id);
    const pend = e?.pending ?? [];
    if (datasets.current?.entry !== id || !pend.length) return;
    records.update(id, { pending: [] });
    let n = 0;
    const tables: string[] = [];
    for (const p of pend) {
      if (await this.attach(id, p.path, p.name, p.columns, p.replace, false)) {
        n += p.columns.length;
        tables.push(p.name);
      }
    }
    const name = datasets.current?.name ?? e?.name ?? '';
    if (n) toasts.push('success', tables.length > 1 ? T.loadedAttachedN(name, n, tables.length) : T.loadedAttached(name, n, tables[0]));
  }

  private until(cond: () => boolean, ms = 600000): Promise<void> {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const tick = () => (cond() || Date.now() - t0 > ms ? resolve() : setTimeout(tick, 30));
      setTimeout(tick, 30);
    });
  }

  /** A stored entry not in this session: a session dataset for its browser copy (not read yet). */
  adopt(e: DatasetEntry): DsRecord | null {
    if (!e.copy) return null;
    const c: StoredCopy = { id: e.copy.id, name: e.name, n_obs: e.shape?.[0] ?? null, n_vars: e.shape?.[1] ?? null, bytes: e.copy.bytes, saved_at: e.copy.saved_at, ...(e.source ? { source: { kind: e.source.kind, label: e.source.label } } : {}) };
    return datasets.listStored(c, e.id);
  }

  /** "Open source again": a session dataset reads its source; an entry not in this session: the loader on it. */
  async openSourceAgain(row: DsRow) {
    if (row.e.source?.kind === 's3' && !row.r?.source) return this.openS3(row);
    if (row.e.pending.length) void this.afterLoad(row.e.id, !row.r?.source);
    if (row.r?.source) return datasets.openSourceAgain(row.r.id);
    const src = reloadSource(row.e.source);
    if (!src && this.localRef(row.e)) {
      await this.reopenLocal(row);
      return;
    }
    if (!src) return this.openFile(row);
    await this.readAgain(row.e, src);
  }

  /** The local reference of an entry from a folder added on This computer, when the folder is still in the list and
   *  this backend can read it (a kernel: a file, uploaded); null: none (removed from the list: Locate file… / Open…). */
  localRef(e: DatasetEntry): LocalRef | null {
    const ref = restageLocal(e.source, { kernelHost: this.kernel ? 'kernel' : null });
    return ref && localFolders.knows(ref) ? ref : null;
  }

  /** Open source again of an entry from an added folder: read from there (no dialog; a folder not connected asks in
   *  this click), then the loader on it as for any source (a Zarr opens in view only). Declined: "Can't load <name> ·
   *  <folder> isn't allowed" · Allow access; the folder gone: "… isn't found · moved or deleted" · Locate file… / Open…;
   *  nothing at its path: Source file not found. true: it is opening. */
  async reopenLocal(row: DsRow): Promise<boolean> {
    const e = row.e;
    const ref = this.localRef(e);
    const src = e.source;
    if (!ref || !src) return false;
    if (datasets.block) {
      toasts.push('info', START_TEXT.cantLoad(e.name, datasets.block));
      return false;
    }
    const got = await localFolders.reopen(ref, src.kind as 'file' | 'dir' | 'mtx', src.label, true);
    if ('why' in got) {
      const text = localFolders.reopenText(got.why, e.name, ref);
      if (got.why === 'missing') {
        records.update(e.id, { sourceMissing: true });
        toasts.push('error', BACKING_TEXT.loadSource(e.name), { label: T.locate, run: () => void this.locate(row) });
      } else if (got.why === 'prompt' || got.why === 'denied')
        toasts.push('error', text, { label: PLACE_TEXT.allow, run: () => void localFolders.allow(ref.folder).then((ok) => ok && this.reopenLocal(row)) });
      else if (got.why === 'not-found')
        toasts.push('error', text, src.kind === 'file' ? { label: T.locate, run: () => void this.chooseFile(row, true) } : { label: T.openFile, run: () => this.openFile(row) });
      else this.openFile(row);
      return false;
    }
    if (e.sourceMissing) records.update(e.id, { sourceMissing: undefined });
    if (e.pending.length) void this.afterLoad(e.id, true);
    if (ui.screen === 'boot') ui.screen = 'picker';
    await this.readAgain(e, got.source);
    // a Zarr skips the size check: it opens in view only (as the picker's Open)
    if (dataset.pending?.info.format === 'zarr') await openView();
    return true;
  }

  /** The entries from added folders with nothing of them here: still at their path? (only while their folder is
   *  readable; never a prompt) "Source file not found" follows. */
  async probeLocal() {
    for (const e of records.list) {
      if ((e.copy && !e.copyLost) || this.sessionOf(e.id)?.source) continue;
      const ref = this.localRef(e);
      if (!ref) continue;
      const ok = await localFolders.there(ref);
      const cur = records.get(e.id);
      if (!cur) continue;
      if (ok === false && !cur.sourceMissing) records.update(e.id, { sourceMissing: true });
      else if (ok === true && cur.sourceMissing) records.update(e.id, { sourceMissing: undefined });
    }
  }

  /** The loader on an entry's source (a server file, a URL); unreadable: "Source file not found" (the loader shows why). */
  private async readAgain(e: DatasetEntry, src: DatasetSource) {
    records.expect = e.id;
    datasets.add('datasets');
    try {
      await dataset.prepare(src);
    } catch {
      records.update(e.id, { sourceMissing: true });
    }
  }

  /** "Open source again" of an S3 source: the S3 access dialog on its bucket and folder (the key ID of a known
   *  connection; no secret is kept), then the picker lists that folder; what opens is linked to this entry. */
  openS3(row: DsRow) {
    const m = /^s3:\/\/([^/]+)\/(.*)$/.exec(row.e.source?.label ?? '');
    if (!m) return this.openFile(row);
    const [, bucket, key] = m;
    const dir = key.slice(0, key.lastIndexOf('/') + 1);
    const conn = s3conn.list.find((c) => c.bucket === bucket);
    const id = row.e.id;
    s3connect.open({
      mode: conn ? (s3conn.secretOf(conn) ? 'edit' : 'reconnect') : 'new',
      conn,
      done: (loc) => {
        records.expect = id;
        datasets.add('datasets');
        picker.tab = 's3';
        void s3.open(loc, false);
        if (records.get(id)?.pending.length) void this.afterLoad(id, true);
      },
    });
    if (s3connect.form) s3connect.form.bucket = `s3://${bucket}/${dir}`;
  }

  /** "Locate file…": pick the source file again (linked, not loaded). A file this page doesn't hold any more (after a
   *  reload; a session dataset listed from its copy): the chooser, then it opens linked to its entry. */
  async locate(row: DsRow) {
    if (row.r?.source?.kind === 'file') await datasets.locate(row.r.id);
    else await this.chooseFile(row, true);
  }

  /** "Locate file…" / "Open…" of an entry whose data this page can't read (a picked file after a reload, a copy
   *  lost): the file chooser at once (from the click), then the file opens linked to the entry (the size check on the
   *  start page; from the boot screen the start page first). `match`: the same name and size as its source, else
   *  "This file differs from the original · use it anyway?" (Use it). Never silent: blocked, it says why. */
  async chooseFile(row: DsRow, match: boolean) {
    if (datasets.block) {
      toasts.push('info', START_TEXT.cantLoad(row.e.name, datasets.block));
      return;
    }
    const file = await datasets.pickFile();
    if (!file) return; // the chooser closed
    const want = row.e.source;
    const same = !match || !want || (file.name === want.label && (want.bytes == null || file.size === want.bytes));
    const go = () => void this.openChosen(row, file);
    if (same) go();
    else toasts.push('warning', BACKING_TEXT.differs, { label: BACKING_TEXT.useIt, run: go });
  }

  private async openChosen(row: DsRow, file: File) {
    if (datasets.block) {
      toasts.push('info', START_TEXT.cantLoad(row.e.name, datasets.block));
      return;
    }
    // its row from the copy that isn't there: the file opened takes its place
    const r = row.r;
    if (r && r.id !== datasets.currentId && !datasets.isLive(r)) datasets.list = datasets.list.filter((x) => x !== r);
    if (ui.screen === 'boot') ui.screen = 'picker';
    await this.readAgain(row.e, { kind: 'file', file });
  }

  /** "Open…" (a record only): the loader; the file opened is linked to this entry ("Loaded x · linked file"), then its
   *  Add on open columns are attached. */
  openFile(row: DsRow) {
    if (datasets.block) return;
    records.expect = row.e.id;
    datasets.add('datasets');
    if (row.e.pending.length) void this.afterLoad(row.e.id, true);
  }

  async download(row: DsRow) {
    this.menu = null;
    const r = row.r ?? this.adopt(row.e) ?? undefined;
    if (!r) return;
    await datasets.exportRow(r.id);
  }

  /** Duplicate: a copy of stored data is made without loading (no ask); a second copy in memory (a kernel) asks only
   *  when it would go over the memory limit ("Duplicate pbmc-12k? · uses about 1.4 GB · 3.5 of 4.0 GB after"). */
  async duplicate(row: DsRow, confirmed = false) {
    this.menu = null;
    const r = row.r ?? this.adopt(row.e) ?? undefined;
    if (!r) return;
    if (!confirmed && datasets.noStore && datasets.isLive(r)) {
      await memoryPage.refresh();
      const rep = memoryPage.report;
      const live = datasets.liveOf(r);
      const bytes = rep?.datasets.find((x) => (live && x.id === live) || (r.id === datasets.currentId && x.active))?.bytes ?? r.bytes ?? 0;
      const c = duplicateCheck(rep?.used, rep?.limit, bytes);
      if (c.after != null && rep?.limit && c.after > rep.limit) {
        this.confirm = { kind: 'duplicate', id: row.id, line: DS_TEXT.dupConfirm(r.name, bytes, c.after, rep.limit) };
        return;
      }
    }
    const made = await datasets.duplicate(r.id);
    if (made?.entry) records.update(made.entry, { openedAt: Date.now() });
  }

  async unload(row: DsRow) {
    this.menu = null;
    if (row.r) await datasets.unload(row.r.id);
  }

  askRemove(row: DsRow) {
    this.menu = null;
    this.confirm = { kind: 'remove', id: row.id };
  }

  askDeleteCopy(row: DsRow) {
    this.confirm = { kind: 'delete-copy', id: row.id };
  }

  /** The confirm on screen: title, line, its buttons. */
  get confirmView(): { title: string; line: string; buttons: { label: string; run: () => void; kind: 'secondary' | 'danger' | 'primary' }[] } | null {
    const c = this.confirm;
    if (!c) return null;
    const cancel = { label: T.cancel, run: () => (this.confirm = null), kind: 'secondary' as const };
    if (c.kind === 'import') {
      return {
        title: T.importTitle(c.records.length),
        line: c.existing ? T.importHere(c.existing) : '',
        buttons: [cancel, ...(c.existing ? [{ label: T.replace, run: () => this.doImport('replace'), kind: 'secondary' as const }] : []), { label: T.skipExisting, run: () => this.doImport('skip'), kind: 'primary' as const }],
      };
    }
    const row = this.row(c.id);
    if (!row) return null;
    if (c.kind === 'species') {
      return { title: c.line, line: '', buttons: [cancel, { label: T.remove, run: () => ((this.confirm = null), c.run()), kind: 'danger' }] };
    }
    if (c.kind === 'duplicate') {
      return { title: c.line, line: '', buttons: [cancel, { label: T.duplicate, run: () => ((this.confirm = null), void this.duplicate(row, true)), kind: 'primary' }] };
    }
    if (c.kind === 'remove') {
      const copy = row.e.copy && !row.e.copyLost ? (row.e.copy.bytes ?? row.r?.copy ?? 0) : (row.r?.copy ?? null);
      const parts = [copy != null ? T.removeCopy(sizeText(copy)) : T.removeInfo, ...(row.unsaved ? [T.removeUnsaved] : []), row.status === 'source-missing' ? T.sourceMissingAlready : T.sourceStays];
      return { title: T.removeTitle(row.name), line: parts.join(' · '), buttons: [cancel, { label: T.remove, run: () => void this.doRemove(c.id), kind: 'danger' }] };
    }
    if (c.kind === 'delete-copy') {
      const bytes = row.e.copy?.bytes ?? row.r?.copy ?? 0;
      const line = [T.freed(sizeText(bytes)), ...(row.status === 'open' ? [T.loses(row.name)] : [])].join(' · ');
      return { title: this.copyWords(row).title, line, buttons: [cancel, { label: T.delete, run: () => void this.doDeleteCopy(c.id), kind: 'danger' }] };
    }
    return null;
  }

  row(id: string | null): DsRow | null {
    if (!id) return null;
    const e = records.get(id);
    if (e) return this.rowOf(e);
    return this.rows.find((x) => x.id === id) ?? null;
  }

  /** Remove from list: the entry, its browser copy, the session dataset (the current one: the next open becomes
   *  current). The source file is not touched. */
  async doRemove(id: string) {
    this.confirm = null;
    const row = this.row(id);
    if (!row) return;
    if (this.view === id) this.view = null;
    if (row.r) {
      await datasets.doRemove([row.r.id]);
      records.remove(id);
      return;
    }
    // its copy in its own place; a file dropped in the folder by hand keeps its file (its record goes)
    if (row.e.copy) await runtime.backend.call('snapshot.delete', { id: row.e.copy.id, dir: 'datasets', place: row.e.copy.place === 'folder' ? 'folder' : 'browser', record_only: true }).catch(() => {});
    records.remove(id);
    datasets.stored++;
    toasts.push('info', T.removed(row.name));
    void this.refresh();
  }

  async doDeleteCopy(id: string) {
    this.confirm = null;
    const row = this.row(id);
    const c = row?.e.copy;
    if (!row || !c) return;
    // never a file dropped in the folder by hand (not offered)
    if (c.adopted) return;
    const stored: StoredCopy = { id: c.id, name: row.name, n_obs: null, n_vars: null, bytes: c.bytes, saved_at: c.saved_at, ...(c.place === 'folder' ? { place: 'folder' as const } : {}) };
    if (row.r) {
      datasets.askDeleteCopy(stored);
      await datasets.deleteStored();
    } else {
      // the copy in this row's place only
      await runtime.backend.call('snapshot.delete', { id: c.id, dir: 'datasets', place: c.place === 'folder' ? 'folder' : 'browser' }).catch(() => {});
      toasts.push('info', c.place === 'folder' ? PLACE_TEXT.deletedStored(placeSize(c.bytes)) : T.deletedCopy(placeSize(c.bytes)));
    }
    records.dropCopy(id);
    void this.refresh();
  }

  // ------------------------------------------------------------ list ⋯

  exportList() {
    const rows = this.sorted(this.rows).map((r) => ({ name: r.name, shape: r.shape, species: r.species.muted ? '' : r.species.text, reference: r.reference.muted ? '' : r.reference.text, status: statusTags(r.status, r.unsavedShown).map((t) => t.label).join(' · '), opened: r.opened }));
    saveBlob('datasets.csv', new Blob([listCsv(rows)], { type: 'text/csv' }));
    toasts.push('success', T.exportedList);
  }

  /** sclab-records.json: every entry, without secrets (no tokens, keys or presigned URLs). */
  exportText(): string {
    return exportRecords($state.snapshot(records.list) as DatasetEntry[]);
  }

  exportRecords() {
    saveBlob(RECORDS_FILE, new Blob([this.exportText()], { type: 'application/json' }));
    toasts.push('success', T.exportedRecords(records.list.length));
  }

  /** the file dialog of Import records… (tests replace it) */
  pickRecords: () => Promise<File | null> = () => pickFile('.json,application/json');

  async importRecords() {
    const f = await this.pickRecords();
    if (!f) return;
    try {
      this.importText(await f.text());
    } catch (e) {
      toasts.push('error', toErrorInfo(e).message);
    }
  }

  importText(text: string) {
    const p = parseRecords(text, records.list);
    this.confirm = { kind: 'import', records: p.records, existing: p.existing };
  }

  doImport(mode: 'replace' | 'skip') {
    const c = this.confirm;
    this.confirm = null;
    if (c?.kind !== 'import') return;
    const m = records.import(c.records, mode);
    toasts.push('success', T.imported(m.added + m.replaced, mode === 'replace' ? m.replaced : m.skipped, mode === 'replace' ? 'replaced' : 'skipped'));
  }

  // ------------------------------------------------------------ the dataset view

  get shown(): DsRow | null {
    return this.row(this.view);
  }

  /** The name field: empty reverts ("Name can't be empty"). */
  async setName(row: DsRow, text: string) {
    const t = text.trim();
    if (!t) {
      toasts.push('error', T.nameEmpty);
      return false;
    }
    if (t === row.name) return true;
    if (row.r) await datasets.setName(row.r.id, t);
    records.rename(row.id, t);
    return true;
  }

  /** A row's Source (Summary and Storage): its own, else where a file dropped into a folder by hand was added,
   *  wherever its copy is now; '' none. */
  private sourceText(row: DsRow): string {
    return row.src || (row.e.addedOutside ? PLACE_TEXT.addedOutside(row.e.addedOutside) : '');
  }

  /** Summary's overview rows: Size, Source, Last opened. */
  overview(row: DsRow): { label: string; value: string; muted: boolean }[] {
    const bytes = row.r ? (row.current ? row.r.bytes : row.r.bytes) || row.e.bytes : row.e.bytes;
    const size = row.shape ? T.sizeLine(row.shape[0], row.shape[1], bytes ? sizeText(bytes) : null) : bytes ? sizeText(bytes) : '—';
    const source = this.sourceText(row);
    return [
      { label: T.size, value: size, muted: false },
      { label: T.source, value: source || '—', muted: !source },
      { label: T.lastOpened, value: whenText(row.opened), muted: false },
    ];
  }

  chain(row: DsRow) {
    return chainOf(row.e, records.list);
  }

  tree(row: DsRow) {
    return treeOf(row.e, records.list);
  }

  /** A merged dataset's inputs: name (a link when listed), its status, its cells. */
  inputs(row: DsRow): { id: string; name: string; listed: boolean; note: string; cells: number | null }[] {
    const d = row.e.lineage.derived_from;
    if (!d.length || d[0].relation !== 'merge_input') return [];
    return d.map((p) => {
      const e = records.get(p.id);
      const r = e ? this.rowOf(e) : null;
      return { id: p.id, name: e?.name ?? p.name ?? '', listed: !!e, note: r ? statusTags(r.status, false)[0].label : T.notInList, cells: row.e.inputCells?.[p.id] ?? e?.shape?.[0] ?? null };
    });
  }

  get isMerged(): boolean {
    return (this.shown?.e.lineage.derived_from[0]?.relation ?? '') === 'merge_input';
  }

  /** The tables known to fit this dataset: its own, then its relatives' (parents, children, inputs, the raw source). */
  attachable(row: DsRow): (EntryTable & { own: boolean })[] {
    const e = row.e;
    const rel = new Set<string>([...e.lineage.derived_from.map((p) => p.id), ...childrenOf(records.list, e.id).map((k) => k.id)]);
    const out: (EntryTable & { own: boolean })[] = e.tables.map((t) => ({ ...t, own: true }));
    for (const id of rel) for (const t of records.get(id)?.tables ?? []) if (!out.some((x) => x.path === t.path)) out.push({ ...t, own: false });
    return out;
  }

  /** "cells match 98% · 4 new columns" (· "attached Dec 21"); unknown: the attach date only. */
  tableMeta(t: EntryTable): string {
    const parts: string[] = [];
    if (t.attached) parts.push(T.attachedOn(new Date(t.attached).toLocaleString('en-US', { month: 'short', day: 'numeric' })));
    if (t.match) parts.push(t.match.matched ? T.matchMeta(Math.round((100 * t.match.matched) / Math.max(1, t.match.total)), t.match.fresh) : T.noCellsMatch);
    return parts.join(' · ');
  }

  /** Open Attach Metadata (an open dataset): it becomes current, the step opens. */
  async openAttach(row: DsRow) {
    if (row.r && row.r.id !== datasets.currentId && datasets.isLive(row.r)) await datasets.activate(row.r.id);
    const key = steps.items.find((i) => i.step.name === 'attach_metadata')?.key;
    ui.section = 'analyze';
    if (key) steps.pick(key);
  }

  // ------------------------------------------------------------ the column picker

  /** Choose columns… / Attach… / Change: the picker, nothing ticked (Change on a dataset not open: its Add on open
   *  choice ticked again). Columns already in the dataset are off ("in dataset") and never ticked. */
  async openPicker(row: DsRow, t: { path: string; name: string }) {
    const open = row.current;
    const had = open ? undefined : row.e.pending.find((p) => p.path === t.path);
    this.picker = { entry: row.id, path: t.path, name: t.name, open, data: null, error: '', ticked: had ? [...had.columns] : [], replace: had ? [...had.replace] : [], had: !!had };
    const known = this.attachable(row).find((x) => x.path === t.path);
    if (open) {
      try {
        const data = await runtime.backend.call('table.columns', { path: t.path });
        if (this.picker?.path !== t.path) return;
        this.picker.data = data;
        this.dropUnpickable();
        const fresh = data.columns.filter((c) => !c.in_dataset).length;
        records.noteTable(row.id, { path: t.path, name: t.name, ...(known?.own ? { attached: known.attached } : {}), match: { matched: data.matched, total: data.total, fresh }, cols: data });
      } catch (e) {
        if (this.picker) this.picker.error = toErrorInfo(e).message;
      }
    } else if (known?.cols) {
      this.picker.data = known.cols;
      this.dropUnpickable();
    }
  }

  /** Ticks only on columns that can be ticked. */
  private dropUnpickable() {
    const p = this.picker;
    if (p) p.ticked = p.ticked.filter((x) => this.pickable(x));
  }

  /** Columns that can be ticked: not in the dataset, or in it with other values and Replace ticked. */
  pickable(name: string): boolean {
    const c = this.picker?.data?.columns.find((x) => x.name === name);
    return !!c && (!c.in_dataset || this.picker!.replace.includes(name));
  }

  toggleCol(name: string) {
    const p = this.picker;
    if (!p || !this.pickable(name)) return;
    p.ticked = p.ticked.includes(name) ? p.ticked.filter((x) => x !== name) : [...p.ticked, name];
  }

  toggleReplace(name: string) {
    const p = this.picker;
    if (!p) return;
    const on = p.replace.includes(name);
    p.replace = on ? p.replace.filter((x) => x !== name) : [...p.replace, name];
    p.ticked = on ? p.ticked.filter((x) => x !== name) : [...p.ticked, name];
  }

  selectNew() {
    const p = this.picker;
    if (p?.data) p.ticked = [...new Set([...p.ticked, ...p.data.columns.filter((c) => !c.in_dataset).map((c) => c.name)])];
  }

  clearPicks() {
    if (this.picker) {
      this.picker.ticked = [];
      this.picker.replace = [];
    }
  }

  /** The footer button: "Attach 2 columns" (open) / "Add on open · 2 columns"; 0: off, or "Clear choice". */
  get pickerGo(): { label: string; off: boolean } | null {
    const p = this.picker;
    if (!p) return null;
    const n = p.ticked.length;
    if (p.open) return { label: T.attachN(n), off: !n || !p.data?.matched };
    if (!n && p.had) return { label: T.clearChoice, off: false };
    return { label: T.addOnOpenN(n), off: !n };
  }

  async confirmPicker() {
    const p = this.picker;
    const go = this.pickerGo;
    if (!p || !go || go.off) return;
    this.picker = null;
    if (!p.open) {
      records.setPending(p.entry, p.ticked.length ? { path: p.path, name: p.name, columns: [...p.ticked], replace: p.replace.filter((x) => p.ticked.includes(x)) } : null, p.path);
      return;
    }
    await this.attach(p.entry, p.path, p.name, p.ticked, p.replace, true);
  }

  /** Attach Metadata with the columns chosen (one step; Replace: overwrite). */
  async attach(entry: string, path: string, name: string, columns: string[], replace: string[], toast: boolean): Promise<boolean> {
    if (!columns.length) return false;
    const params = { path, target: 'obs', on: null, key: null, columns: [...columns], overwrite: replace.some((x) => columns.includes(x)) };
    const ok = await steps.runBasic('attach_metadata', params, 'Attach Metadata');
    if (!ok) return false;
    records.noteTable(entry, { path, name, attached: new Date().toISOString() });
    if (toast) toasts.push('success', T.attached(columns.length, name));
    return true;
  }

  /** "Not open": one line per chosen table, "Add on open: cell_type, leiden from lab-pool ·" Change. */
  pending(row: DsRow) {
    return row.e.pending.map((p) => ({ text: T.addOnOpen(p.columns, p.name), path: p.path, name: p.name }));
  }

  // ------------------------------------------------------------ Info, Samples, History, Storage

  /** "Differs from the raw source": the raw record, or null. */
  differs(row: DsRow) {
    const info = this.infoFor(row.e, row.r);
    return differsFromRaw({ ...row.e, info }, records.list);
  }

  /** Update source: this dataset's description goes into the raw record. */
  updateSource(row: DsRow) {
    const raw = this.differs(row);
    if (!raw) return;
    const info = this.infoFor(row.e, row.r) ?? {};
    records.setInfo(raw.id, Object.fromEntries(['title', 'description', 'tissue', 'assay', 'suspension_type', 'donor_id', 'development_stage'].map((k) => [k, info[k] ?? null])), false);
    records.setKept(row.id, null);
    toasts.push('success', T.updatedSource(raw.name));
  }

  keepInfo(row: DsRow) {
    const raw = this.differs(row);
    if (raw) records.setKept(row.id, infoKey(raw.info));
  }

  /** The current dataset's samples as the editor read them: sample_id, strain, cells. */
  samplesOf(): DatasetEntry['samples'] {
    const s = dsInfo.samples;
    if (!s) return { col: null, rows: [] };
    const strain = s.values.strain ?? [];
    return { col: s.by, rows: s.rows.map((r, i) => ({ id: r.key, strain: typeof strain[i] === 'string' ? (strain[i] as string) : '', cells: r.n })) };
  }

  /** The Samples tab's rows: the current dataset's now, another's as last read. */
  samples(row: DsRow): DatasetEntry['samples'] {
    if (row.current && dsInfo.data) return this.samplesOf();
    return row.e.samples;
  }

  /** Info › Species in sample of a dataset. */
  speciesIn(row: DsRow): { organism: string; strain: string }[] {
    const info = this.infoFor(row.e, row.r);
    return Array.isArray(info?.organisms) ? (info!.organisms as { organism?: unknown; strain?: unknown }[]).map((o) => ({ organism: String(o.organism ?? ''), strain: String(o.strain ?? '') })).filter((o) => o.organism) : [];
  }

  /** A species' short name ("Human", "T. gondii"). */
  speciesName(organism: string): string {
    const reg = genomeStore.reg;
    const org = reg.organisms.find((x) => x.id === organism || lc(x.name) === lc(organism));
    const common = org ? COMMON_NAMES[org.id] : undefined;
    return common ? common.charAt(0).toUpperCase() + common.slice(1) : shortName(org?.name ?? speciesLabel(organism));
  }

  /** A species' full name ("Toxoplasma gondii"). */
  speciesFull(organism: string): string {
    const reg = genomeStore.reg;
    return reg.organisms.find((x) => x.id === organism || lc(x.name) === lc(organism))?.name ?? speciesLabel(organism);
  }

  /** The strains known for a species (the strain list), by name. */
  strainsOf(organism: string): string[] {
    const reg = genomeStore.reg;
    const org = reg.organisms.find((x) => x.id === organism || lc(x.name) === lc(organism));
    return reg.strains.filter((x) => x.organism === organism || (org && x.organism === org.id)).map((x) => x.name);
  }

  /** A sample's species and strains: the ones set for it (those still in Info), else every species in Info, the obs
   *  strain on the species it belongs to (the strain list's, else the last one). */
  sampleSpecies(row: DsRow, key: string): SampleSpecies[] {
    const list = this.speciesIn(row).map((o) => o.organism);
    const set = row.e.sampleSpecies?.[key];
    if (set) return set.filter((x) => list.includes(x.species));
    const strain = this.samples(row)?.rows.find((r) => r.id === key)?.strain ?? '';
    const home = strain ? (list.find((o) => this.strainsOf(o).includes(strain)) ?? list.at(-1)) : undefined;
    return list.map((o) => (o === home ? { species: o, strain } : { species: o }));
  }

  /** The species and strain popover (a cell, or the bar for the samples ticked): one row per species in Info. */
  pop = $state<{ id: string; at: string; keys: string[]; rows: { species: string; on: boolean; strain: string }[] } | null>(null);

  /** `at`: where it opens (a sample's key; '' the bar) */
  openPop(row: DsRow, keys: string[], at = keys[0]) {
    if (!keys.length) return;
    const lists = keys.map((k) => this.sampleSpecies(row, k));
    this.pop = {
      id: row.id,
      at,
      keys: [...keys],
      rows: this.speciesIn(row).map((o) => {
        const got = lists.map((l) => l.find((x) => x.species === o.organism));
        const strains = new Set(got.map((g) => g?.strain ?? ''));
        return { species: o.organism, on: got.every(Boolean), strain: strains.size === 1 ? [...strains][0] : '' };
      }),
    };
  }

  /** Apply: the samples get the species ticked, each with its strain. */
  async applyPop(row: DsRow) {
    const p = this.pop;
    if (!p) return;
    this.pop = null;
    if (!p.at) this.picked = [];
    const val: SampleSpecies[] = p.rows.filter((r) => r.on).map((r) => (r.strain.trim() ? { species: r.species, strain: r.strain.trim() } : { species: r.species }));
    await this.setSamples(row, Object.fromEntries(p.keys.map((k) => [k, val])));
  }

  /** Set samples' species and strains (in the record); the strains also go into obs `strain` when every sample has at
   *  most one (the open dataset's through Edit Dataset Info, another's on its next load); else only here. */
  async setSamples(row: DsRow, set: Record<string, SampleSpecies[]>) {
    const keys = this.samples(row)?.rows.map((r) => r.id) ?? [];
    const all = Object.fromEntries(keys.map((k) => [k, set[k] ?? this.sampleSpecies(row, k)]));
    records.update(row.id, (x) => {
      x.sampleSpecies = { ...(x.sampleSpecies ?? {}), ...($state.snapshot(set) as Record<string, SampleSpecies[]>) };
    });
    const strains = Object.fromEntries(keys.map((k) => [k, [...new Set(all[k].map((x) => x.strain).filter(Boolean))] as string[]]));
    if (!keys.length || Object.values(strains).some((v) => v.length > 1)) return;
    const map = Object.fromEntries(keys.map((k) => [k, strains[k][0] ?? null]));
    const now = this.samples(row)?.rows ?? [];
    if (now.every((r) => (r.strain || null) === map[r.id])) return;
    await this.writeStrain(row, map);
  }

  /** The obs strain of each sample: the open dataset's now, another's on its next load. */
  private async writeStrain(row: DsRow, map: Record<string, string | null>) {
    if (row.current && dsInfo.data && dsInfo.forCurrent) {
      await dsInfo.writeRows({ strain: map }, true);
      return;
    }
    const s = row.e.samples;
    if (!s?.col) return;
    const col = s.col;
    records.update(row.id, (x) => {
      x.samples = { col, rows: s.rows.map((r) => ({ ...r, strain: map[r.id] ?? '' })) };
      x.infoEdits = { ...(x.infoEdits ?? {}), strain: { from: col, map } };
    });
  }

  togglePick(key: string) {
    this.picked = this.picked.includes(key) ? this.picked.filter((k) => k !== key) : [...this.picked, key];
  }

  pickAll(keys: string[]) {
    this.picked = this.picked.length === keys.length ? [] : [...keys];
  }

  /** Info's × on a species: samples set to use it by hand ask first ("2 samples use Toxoplasma gondii · remove it
   *  from them too?", Cancel keeps it); samples left at the default follow Info. Then the toast "Removed Toxoplasma
   *  gondii · Undo": Undo puts back Info and every sample's setting, strains included. `remove`: the Info edit;
   *  `restore`: Info as it was. */
  removeSpecies(row: DsRow, organism: string, name: string, remove: () => unknown, restore: () => unknown = () => {}) {
    const set = row.e.sampleSpecies ?? {};
    const keys = Object.keys(set).filter((k) => set[k].some((x) => x.species === organism));
    const before = $state.snapshot(set) as Record<string, SampleSpecies[]>;
    const had = row.e.sampleSpecies != null;
    const go = async () => {
      if (keys.length) await this.setSamples(row, Object.fromEntries(keys.map((k) => [k, set[k].filter((x) => x.species !== organism)])));
      await remove();
      toasts.push('success', T.removed(name), {
        label: T.undo,
        run: () =>
          void (async () => {
            await restore();
            const now = this.rowOf(records.get(row.id) ?? row.e);
            await this.setSamples(now, before);
            if (!had) records.update(row.id, (x) => void (x.sampleSpecies = undefined));
          })(),
      });
    };
    if (!keys.length) return void go();
    this.confirm = { kind: 'species', id: row.id, line: T.speciesUsed(keys.length, name), run: () => void go() };
  }

  /** Info › Species in sample: another species picked on a row. Samples set by hand to use the old one ask first (the
   *  × line, Cancel / Remove: they lose it); then `replace` saves Info. No toast. */
  replaceSpecies(row: DsRow, organism: string, name: string, replace: () => unknown) {
    const set = row.e.sampleSpecies ?? {};
    const keys = Object.keys(set).filter((k) => set[k].some((x) => x.species === organism));
    const go = async () => {
      if (keys.length) await this.setSamples(row, Object.fromEntries(keys.map((k) => [k, set[k].filter((x) => x.species !== organism)])));
      await replace();
    };
    if (!keys.length) return void go();
    this.confirm = { kind: 'species', id: row.id, line: T.speciesUsed(keys.length, name), run: () => void go() };
  }

  /** History, newest first: the current dataset's now (with the records' events), another's as last open. */
  history(row: DsRow): { time: string; label: string; details: string }[] {
    const steps_ = row.current ? (dataset.summary?.history ?? []).filter((h) => !h.status || h.status === 'success').map((h) => ({ time: h.time ?? '', label: steps.historyLabel(h.step, h.slot, h.slot_label), details: historyDetailsOf(h) })) : row.e.history;
    return [...row.e.events, ...steps_].sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0));
  }

  /** The Storage tab's rows. */
  storageRows(row: DsRow): { label: string; value: string; note: string; warn: boolean; locate?: boolean }[] {
    const e = row.e;
    const copy = e.copy && !e.copyLost ? e.copy : row.r?.copy != null && !e.copyLost ? { bytes: row.r.copy, saved_at: '' } : null;
    const out: { label: string; value: string; note: string; warn: boolean; locate?: boolean }[] = [];
    const label = this.copyWords(row).label;
    if (row.status === 'copy-lost') out.push({ label, value: e.copy?.place === 'folder' ? T.copyLost : T.lost, note: '', warn: true });
    else if (copy) out.push({ label, value: placeSize(copy.bytes), note: copy.saved_at ? (row.unsavedShown ? T.savedUnsaved(whenText(copy.saved_at)) : T.savedOn(whenText(copy.saved_at))) : '', warn: row.unsavedShown });
    else out.push({ label, value: T.none, note: '', warn: false });
    const srcNote = row.status === 'source-missing' ? T.notFound : !e.source ? '' : e.source.kind === 'file' || e.source.kind === 'dir' || e.source.kind === 'mtx' ? T.localFile : T.availableShort;
    out.push({ label: T.source, value: this.sourceText(row) || '—', note: srcNote, warn: row.status === 'source-missing', locate: row.status === 'source-missing' });
    const bytes = row.r?.bytes || e.bytes;
    // not loaded yet (a folder copy, a dropped file): its file's size
    out.push({ label: T.size, value: bytes ? sizeText(bytes) : copy ? placeSize(copy.bytes) : '—', note: bytes ? (row.current ? T.inMemoryCurrent : row.status === 'open' ? T.inMemory : T.inMemoryWhenLoaded) : '', warn: false });
    out.push({ label: T.lastOpened, value: whenText(row.opened), note: '', warn: false });
    return out;
  }

  // ------------------------------------------------------------ kept for other pages

  /** genome tags of a session dataset (the Genomes page's "Used by") */
  genomes(r: DsRecord): { tags: string[]; guess: boolean } {
    const reg = genomeStore.reg;
    const cur = r.id === datasets.currentId;
    const info = cur ? (dsInfo.data ? dsInfo.genomeTags : []) : (r.infoBrief?.genomes ?? []);
    if (info.length) return { tags: tagIds(info, reg), guess: false };
    if (Array.isArray(r.genomes)) return { tags: tagIds(r.genomes, reg), guess: false };
    const g = tagIds(cur ? datasetOrg.genomes : (r.guessed ?? []), reg);
    return { tags: g, guess: g.length > 0 };
  }

  /** The Export dialog's "Dataset info · 6 of 15" */
  infoOf(r: DsRecord): { title: string; done: number; total: number } | null {
    if (r.id === datasets.currentId) {
      if (!dsInfo.data) return null;
      const it = dsInfo.items;
      return { title: typeof dsInfo.info.title === 'string' ? dsInfo.info.title : '', done: it.filter((i) => i.done).length, total: it.length };
    }
    return r.infoBrief ?? null;
  }

  /** the Export dialog's Review: the dataset's Info tab */
  openInfo(r: DsRecord | undefined) {
    const e = r ? records.ensure(r) : undefined;
    if (!e) return;
    ui.goto('datasets');
    this.show(e.id, 'info');
  }

  /** tests: the backend changed */
  get kernel(): boolean {
    return runtime.backend.kind === 'kernel';
  }
}

/** History details, as the records keep them. */
function historyDetailsOf(h: HistoryEntry): string {
  return records.details(h);
}

export const datasetsPage = new DatasetsPage();
export type { DatasetSource };

// stored data changed (a folder chosen, allowed, a move): read storage again
storagePlace.onChange = () => {
  datasets.stored++;
  return datasetsPage.refresh();
};
