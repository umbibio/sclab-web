// Datasets of the session: the switcher and the merge (requirements §4.13, HANDOFF "Dataset switcher and merge",
// LayoutB.dc.html dataset module). Several datasets, ONE in memory: the current one. Leaving a dataset that changed
// writes it to browser storage first (a copy in OPFS, worker snapshot dir "datasets"); a dataset left without a copy
// is "Not loaded" and loads from its source again. Each keeps its own History (in its data), step statuses (from that
// History) and plot color. A merge reads its inputs into memory together, temporarily (rpc merge.*), and the merged
// dataset becomes the current one with one "merge" History entry and the label column as its batch key.
//
// With a Jupyter kernel several datasets stay in its memory ("live", rpc's registry): opening another one adds it, a
// live row switches at once (dataset.activate, no save, no reload), a merge reads live inputs where they are and adds the
// merged dataset. Unload frees one; when an open, a load or a merge needs more memory than is free (the kernel's limit
// minus the live datasets), "Not enough kernel memory" offers to unload others first. Leaving the kernel for the browser
// moves the current dataset only: the others stay in the kernel (detached, not shut down) and show "In kernel" until the
// kernel is back; a kernel that restarted or is gone loses them (Not loaded).
//
// Unload and Remove (docs/contracts/dataset-switcher.md): Unload drops what is stored (browser copy, kernel memory, the
// current one's memory) and the row turns Not loaded, reloading from its source (one without a source leaves the list);
// Remove takes rows off the list with their History. Either on the current one switches to the next loaded dataset.
// Clicking a Not loaded row runs the size check (loadNotLoaded).
import { viewerMode } from '../viewer/mode';
import { BACKING_TEXT, backingError, backingStatus, backingTag, fingerprint, isLocalSource, pickFile, sourceReadable, type Backing } from '../storage/backing';
import { BROWSER_TEXT, copyStem, type CopyMeta, type CopySource, type StoredCopy } from '../storage/copies';
import { folderCopyFile } from '../storage/folderCopies';
import type { BackendEvent, DatasetInfo, DatasetSource, DatasetSummary, ExpressionChoice, HistoryEntry, LiveDataset, MergeInput, MergePreview } from '../backend';
import { BackendError } from '../backend/protocol';
import { choiceParams, reopenChoice } from './expression';
import { baseName } from '../download';
import { BASELINE, estimate, gb, memoryLimit, type Level } from '../sizing';
import { sizeText } from '../memory';
import { setCurrentName, setLiveOthers } from './kernelRestart.svelte';
import { code } from './code.svelte';
import { fmtInt, fmtSize } from './clock.svelte';
import { sizePair } from '../nb';
import { KC_NA } from './kernelLock.svelte';
import { KERNELS_TEXT } from './kernelsText';
import { dataset, plainSource, sameSource, sourceFormat, sourceName } from './dataset.svelte';
import { datasetOrg } from './organism.svelte';
import { copyName, DS_TEXT } from '../pages';
import { log } from './log.svelte';
import { plotData } from './plotData.svelte';
import { plots, withScales, type PlotControls } from './plots.svelte';
import { storagePersist } from './storagePersist.svelte';
import { placeSize, PLACE_TEXT, storagePlace } from './storagePlace.svelte';
import { records } from './records.svelte';
import { restageLocal, restageSource, type SourceRead } from '../storage/records';
import { localFolders } from './localFolders.svelte';
import { s3conn } from './s3conn.svelte';
import { results } from './results.svelte';
import { runtime, toErrorInfo, type ErrorInfo } from './runtime.svelte';
import { bytesPair, LOAD_TITLE, steps, type H5adCopy } from './steps.svelte';
import { tables } from './tables.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { views } from './views.svelte';
import { workflows } from './workflows.svelte';
import { START_TEXT } from '../startPage';
import { newCopyId, SESSION_TEXT, UNSAVED_BESIDE_SAVED } from '../sessions';
import { latestByGenome, type GeneInfoRun } from './geneInfoRecords';

/** '' clean · Modified: changed since opened or last exported · Saved: exported (HANDOFF "Saved means exported"). */
export type EditState = '' | 'Modified' | 'Saved';

/** What the main plot showed when its dataset was left. */
interface PlotState {
  main: PlotControls;
  followData: boolean;
  followColor: boolean;
  /** the user changed the plot's data or color by hand (the workflow's plot defaults stopped); absent in older records */
  handEdited?: boolean;
}

export interface DsRecord {
  id: string;
  name: string;
  /** where it loads from again; null for a merge */
  source: DatasetSource | null;
  info: DatasetInfo | null;
  maxBarcodes: number | null;
  /** opened lazily (a Zarr): its source reopens in view only */
  lazy: boolean;
  /** shape when last current */
  shape: [number, number];
  /** size in memory, measured when last current (the load ask, the merge's memory check) */
  bytes: number;
  /** seconds its first read took (the load ask), the shape it gave, the history its source had */
  openSecs: number | null;
  openShape: [number, number] | null;
  openHistLen: number;
  /** the obs columns when first opened (Start over); absent: not known */
  openObs?: string[] | null;
  /** its browser copy: bytes (null: none) and the history length it holds */
  copy: number | null;
  copyHist: number;
  /** what it loads from is gone, as last checked (checkBacking, a failed load or merge); absent: ok */
  backing?: Backing;
  /** its browser copy's id when not this page's own (opened from "In this browser") */
  copyKey?: string;
  /** where its stored copy is (storage/place.ts; absent: its entry says, else browser storage) */
  copyAt?: 'browser' | 'folder';
  /** opened from storage: the source its copy's record named (no source to read; the generated code's) */
  storedSource?: CopySource;
  /** opened from storage, not read yet */
  adopting?: boolean;
  /** its picked file's fingerprint (storage/backing.ts), to know it again for "Locate file…" */
  fp?: string | null;
  /** history length when clean (-1: never, a merge until exported) and at the last export */
  baseHist: number;
  savedHist: number | null;
  /** edit state while not current (the current one's follows its history) */
  edit: EditState;
  /** named by a link's `title=` for this open: the records don't give it their entry's name */
  titled?: boolean;
  /** the datasets a merge came from: the app's own record (ids, and names when merged), not sclab's History entry,
   *  whose parent names are the label column's values (editable in the merge dialog) */
  parents: { id: string; name: string }[] | null;
  plot: PlotState | null;
  /** its id in a Jupyter kernel's memory (rpc dataset.live): live there (the current one's follows its summary); kept
   *  while the browser is in use (the kernel was left with it); null: not in a kernel */
  live: string | null;
  /** the kernel it was live in restarted or is gone: its data was lost (the row's tooltip) */
  lost?: boolean;
  /** the layer roles it was opened with (`summary.expression.open`): a read of its source sends them again */
  expression?: ExpressionChoice;
  /** the Datasets page (docs/contracts/datasets-files-pages.md): when it was opened here and last exported (ms since
   *  epoch; null: never), its genome tags (null: never set, the guess shows) and the guess when last current, its
   *  History count and last entries when last current, its source file's fingerprint once known */
  openedAt?: number;
  savedAt?: number | null;
  genomes?: string[] | null;
  guessed?: string[];
  hist?: number;
  recent?: HistoryEntry[];
  sha256?: string | null;
  /** its dataset info when last current (docs/contracts/dataset-info.md; state/datasetInfo.svelte.ts): the title, the
   *  genome assemblies, the checklist's count */
  infoBrief?: { title: string; genomes: string[]; done: number; total: number } | null;
  /** Info › Alignment › Gene info when last current (specs gene-aliases.md §7): the latest Attach gene info run per
   *  genome, as History recorded it (geneInfoRecords.latestByGenome) */
  geneInfo?: GeneInfoRun[] | null;
  /** its entry in the records store (state/records.svelte.ts; the lineage record's id) */
  entry?: string;
}

/** "Not enough kernel memory": the other live datasets to unload before `run` goes on (an open, a load, a merge's
 *  preview). `need`: what it needs, `free`: what is free now; `keep`: rows not offered (the inputs of a merge). */
export interface MemAsk {
  name: string;
  need: number;
  free: number;
  verb: 'open' | 'preview';
  sel: Record<string, boolean>;
  keep: string[];
  run: () => void;
  busy: boolean;
}

/** The merge dialog's choices (LayoutB `mg`) and its preview. Any change drops the preview; Create needs one without
 *  blocking errors. */
export interface MergeForm {
  sel: Record<string, boolean>;
  /** value in the label column, per dataset id */
  vals: Record<string, string>;
  label: string;
  join: 'inner' | 'outer';
  equal: boolean;
  name: string;
  /** the preview and the choices it was made for */
  preview: MergePreview | null;
  /** the memory check of the last Preview: too large shows only the error */
  mem: { need: number; free: number; warn: boolean } | null;
  previewKey: string;
  /** reading inputs or previewing: the line under the form */
  busy: string;
  error: string;
  /** the last lowest median counts (Equalize depth's hint) and the inputs it was for */
  lowMedian: { key: string; value: number } | null;
  /** the input the error is about (its browser copy or source file is gone): the dialog offers its way out */
  fix?: string | null;
}

/** The asks of Unload and Remove (one dataset or several: the Datasets page's bulk bar) and a Not loaded dataset whose
 *  source is gone (docs/contracts/dataset-switcher.md). */
export type DsDialog =
  | { kind: 'unload' | 'remove'; ids: string[] }
  | { kind: 'gone'; id: string }
  | { kind: 'delete-copy'; copy: StoredCopy }
  /** "Locate file…" picked another file: use it anyway? `retry`: what goes on then */
  | { kind: 'differs'; id: string; file: File; retry?: () => void }
  | null;

/** Unload's and Remove's words (docs/contracts/dataset-switcher.md, verbatim unless marked invented). */
export const DS_ACT_TEXT = {
  cancel: 'Cancel',
  save: 'Save…',
  unload: 'Unload',
  remove: 'Remove',
  open: 'Open…',
  notLoaded: 'Not loaded',
  alreadyUnloaded: 'Already unloaded',
  saved: 'Saved',
  unsaved: 'Unsaved changes',
  unloadTitle: (name: string) => `Unload ${name}?`,
  unloadTitleN: (n: number) => `Unload ${n} datasets?`,
  removeTitle: (name: string) => `Remove ${name}?`,
  removeTitleN: (n: number) => `Remove ${n} datasets?`,
  lost: 'unsaved changes are lost',
  /** Unload with unsaved changes (Datasets page 2026-12-24) */
  lostAll: 'Unsaved changes are lost',
  noSource: 'it has no source file, so it leaves the list · save it first to keep it',
  removeLine: "its History and restore points go too · the file itself isn't touched",
  removeLineN: "their History and restore points go too · the files aren't touched",
  unsavedN: (n: number) => `${n} ${n === 1 ? 'has' : 'have'} unsaved changes`,
  theyreLost: "they're lost",
  noSourceN: (n: number) => (n === 1 ? '1 has no source file and leaves the list' : `${n} have no source file and leave the list`),
  /** a merge came from it (kept from the earlier Remove ask) */
  kids: (names: string[]) => `${names.map((k) => `“${k}”`).join(', ')} ${names.length > 1 ? 'use' : 'uses'} this dataset · its history can't replay without it`,
  unloaded: (name: string, bytes: number) => `Unloaded ${name} · ${sizeText(bytes)} freed`,
  unloadedN: (n: number, bytes: number) => `Unloaded ${n} datasets · ${sizeText(bytes)} freed`,
  unloadedGone: (name: string) => `Unloaded ${name} · removed from the list`,
  switched: (name: string) => ` · switched to ${name}`,
  removed: (name: string) => `Removed ${name}`,
  removedN: (n: number) => `Removed ${n} datasets`,
  gone: (name: string) => `Can't load ${name} · the original file isn't available · Remove also drops its History`,
  loading: (name: string) => `Loading ${name}`,
};

/** The ask on screen: its title, the line under it, a note, and whether it offers Save… (one dataset to save). */
export interface DsAskView {
  kind: 'unload' | 'remove' | 'gone' | 'delete-copy' | 'differs';
  title: string;
  line: string;
  note: string;
  save: string | null;
}

/** The words of datasets live in a Jupyter kernel's memory (design 2026-12-10; sizes decimal, NBSP from gb). */
export const LIVE_TEXT = {
  tag: (bytes: number) => `In kernel · ${gb(bytes)}`,
  /** a row kept in the kernel while the browser is in use */
  parked: 'In kernel',
  parkedTip: 'Switch back to the kernel to open',
  lostTip: 'Kernel data lost · Reopen the dataset',
  unloadTip: 'Free kernel memory',
  notLive: 'Not in kernel memory',
  unloadTitle: (name: string) => `Unload ${name}?`,
  unload: 'Unload',
  /** Remove on a Modified dataset live in the kernel: asks like Unload */
  removeTitle: (name: string) => `Remove ${name}?`,
  remove: 'Remove',
  changesLost: 'Changes since the last export are lost',
  unloaded: (name: string, bytes: number) => `Unloaded ${name} · ${gb(bytes)} freed`,
  unloadedN: (n: number, bytes: number) => `Unloaded ${n} datasets · ${gb(bytes)} freed`,
  memTitle: 'Not enough kernel memory',
  memLine: (name: string, need: number, free: number) => `${name} needs about ${gb(need)} · ${gb(free)} free`,
  memLost: 'Changes are lost · export first',
  memGo: (verb: string, n: number, frees: number | null) => (frees != null && n ? `Unload ${n} and ${verb} · frees ${gb(frees)}` : `Unload and ${verb}`),
};

/** The job of Open dataset… (the loader's size check Open). */
export const OPEN_TITLE = 'Opening dataset';

/** Peak memory of a merge against its inputs' size: the inputs, the result and the join (mock values, accepted). */
const MERGE_FACTOR = { inner: 1.8, outer: 2.4 };
/** amber from this share of the free memory */
const MERGE_WARN = 0.75;
const COPY_DIR = 'datasets' as const;

/** A new stored copy's id: `ds-` + 20 base32 characters, unique across browsers and pages (sessions.ts newCopyId; sync
 *  can carry it unchanged). Made once per session dataset; copies stored by older versions keep their `ds-<page>-<n>`
 *  ids (`copyKey`). */
const freshIds = new Map<string, string>();
export const copyId = (r: DsRecord) => {
  if (r.copyKey) return r.copyKey;
  let id = freshIds.get(r.id);
  if (!id) freshIds.set(r.id, (id = newCopyId()));
  return id;
};
/** History entries that changed the data (cancelled and failed runs changed nothing). */
const doneLen = (h: HistoryEntry[] | undefined) => (h ?? []).filter((e) => !e.status || e.status === 'success').length;
const firstLine = (s: string) => s.split('\n')[0];
const isInterrupt = (t: string) => t === 'Cancelled' || t === 'KeyboardInterrupt';

/** A load's progress: bytes read (or sent), and the job card's line when it isn't "Loading <name> · 12 of 40 MB". */
type OnLoad = (done: number, total: number, line?: string) => void;

/** The browser backend by name, as the app says it elsewhere ("use Python in this browser"). */
export const PY_IN_BROWSER = 'Python in this browser';

/** A load on a Jupyter kernel (Mockups, 2026-12-30). */
export const LOAD_KERNEL_TEXT = {
  uploading: (done: number, total: number) => `Uploading to the kernel · ${sizePair(done, total)}`,
  reading: (name: string) => `Reading ${name} on the kernel`,
  folder: "folders from this computer don't open on a kernel",
  useBrowser: `Use ${PY_IN_BROWSER}`,
};

/** dataset.stage's progress as a load's: an upload to a kernel says so ("Uploading to the kernel · 12 of 40 MB", then
 *  "Reading pbmc on the kernel"). */
const uploading =
  (name: string, onLoad?: OnLoad) =>
  (e: BackendEvent): void => {
    if (e.type !== 'progress' || !e.total) return;
    const done = e.done ?? 0;
    if (e.label !== 'Uploading') onLoad?.(done, e.total);
    else onLoad?.(done, e.total, done >= e.total ? LOAD_KERNEL_TEXT.reading(name) : LOAD_KERNEL_TEXT.uploading(done, e.total));
  };
/** A read that failed because its source isn't there (a file moved or deleted, a URL gone). */
const isGone = (e: { type: string; message: string }) =>
  /^(SourceMissing|FileNotFoundError|NotFoundError|NotReadableError)$/.test(e.type) || /\b404\b|not found|no such file/i.test(e.message);

/** Rename and merge names (LayoutB dsNameErr): not empty, no "/", not used (case-insensitive). */
export function nameError(name: string, list: DsRecord[], exceptId = ''): string {
  const t = name.trim();
  if (!t) return 'Name required';
  if (t.includes('/')) return "Name can't contain /";
  if (list.some((d) => d.id !== exceptId && d.name.toLowerCase() === t.toLowerCase())) return 'Name already used';
  return '';
}

/** The memory check of a merge: peak about need, free = the memory limit (WebAssembly's, or the kernel's) minus the app's
 *  baseline. A kernel: `inMemory`, the inputs live there already (not needed again), and `free` the kernel's free memory. */
export function mergeMemory(bytes: number, join: 'inner' | 'outer', inMemory = 0, free = memoryLimit() - BASELINE) {
  const need = bytes * MERGE_FACTOR[join] - inMemory;
  return { need, free, tooBig: need > free, warn: need <= free && need / free >= MERGE_WARN };
}

/** Where a dataset came from (the row's tooltip). */
export function sourceTip(src: DatasetSource | null): string {
  if (!src) return '';
  if (src.kind === 'url') return src.url;
  if (src.kind === 'dir') return `Local folder: ${src.name}`;
  if (src.kind === 'mtx') return src.where ? `10x mtx folder: ${src.where}` : `Local folder: ${src.name}`;
  if (src.kind === 'server') return `Jupyter server: ${src.where}${src.name}`;
  return `Local file: ${src.file.name}`;
}

class Datasets {
  list = $state<DsRecord[]>([]);
  /** the dataset in memory; null before the first open, or after leaving one for an open that failed */
  currentId = $state<string | null>(null);
  /** the switcher menu and the row being renamed (the Datasets page) */
  menu = $state(false);
  rename = $state<{ id: string; text: string } | null>(null);
  dialog = $state<DsDialog>(null);
  merge = $state<MergeForm | null>(null);
  /** the last dataset left (Back from the loader when an open failed after leaving it) */
  lastId = $state<string | null>(null);
  /** Open dataset… (the switcher's footer): the loader replaces Analyze, the current dataset stays until the new one opens */
  loaderOpen = $state(false);
  /** the page the loader was opened from: 'datasets' (the Datasets page's Open…, a Load that asks first) shows it over that
   *  page and returns there; anything else (the top bar, the empty state, examples, ?open=) shows it in Analyze */
  loaderFrom = $state<'analyze' | 'datasets'>('analyze');
  /** the page the last row click came from (a Not loaded row's size check, its "source gone" ask: their Open… follows) */
  private pickFrom: 'analyze' | 'datasets' = 'analyze';
  /** "Not enough kernel memory" */
  memAsk = $state<MemAsk | null>(null);
  /** A Load from a row with nothing open (the start page's Stored in this browser, a Datasets page row;
   *  docs/contracts/start-page.md): its progress shows on that row (the record's id; `done` null before the first
   *  progress), not in the job card over the page */
  rowLoad = $state<{ id: string; done: number | null; total: number | null } | null>(null);
  /** such a Load that failed: "Can't load <name> · <detail>" on its row with Retry (the record's id) */
  rowError = $state<{ id: string; text: string } | null>(null);
  private seq = 0;
  /** merge inputs Python holds (merge.stage), by dataset id */
  private read = new Set<string>();
  /** browser copies written so far: a check that started before one is out of date */
  private writes = 0;
  /** bumped when the stored copies or their records changed: "In this browser" reads storage again */
  stored = $state(0);
  /** the file dialog of "Locate file…" (tests replace it) */
  pickFile: () => Promise<File | null> = () => pickFile();
  /** A session open in another tab, view only here (state/sessions.svelte.ts): nothing is written, no stored copy. */
  readOnly = $state(false);
  /** The session (state/sessions.svelte.ts): told when a dataset leaves (its UI state is kept) and when one is the
   *  current one (a resumed session's state applies, the replay offer); asked whether the top bar says it is saved. */
  sessionHooks: { leaving: (r: DsRecord) => void; entered: (r: DsRecord, how: 'load' | 'startover' | 'open') => Promise<void>; saved: () => boolean } = { leaving: () => {}, entered: async () => {}, saved: () => false };

  constructor() {
    steps.exportedHooks.push((file) => this.markSaved(file));
    records.setLinked((id, r) => this.list.some((d) => d !== r && d.entry === id));
    // loaded from view only: a large file, not signed on open, is matched by its content now
    dataset.onLoaded(() => {
      const cur = this.current;
      if (cur) void records.loaded(cur);
    });
    records.label = (e) => steps.historyLabel(e.step, e.slot, e.slot_label);
    runtime.keepKernel = () => this.list.some((d) => d.id !== this.currentId && d.live != null);
    runtime.onDataLost = () => this.lostAll();
    setLiveOthers(() => this.liveRecs.filter((d) => d.id !== this.currentId));
    setCurrentName(() => this.current?.name);
    runtime.onBackend = () => void this.syncLive();
    // a session started, or Python restarted: are the listed datasets' copies and files still there?
    runtime.onReady(() => void this.checkBacking());
    runtime.onKernelChanged = (how) => this.kernelChanged(how);
  }

  rec(id: string | null): DsRecord | undefined {
    return id ? this.list.find((d) => d.id === id) : undefined;
  }

  get current(): DsRecord | undefined {
    return this.rec(this.currentId);
  }

  /** No dataset is open (after Close; Python holds none): the top bar reads "No dataset", Analyze shows the loader. */
  get none(): boolean {
    return !dataset.summary;
  }

  /** Analyze shows the loader (the start-screen Picker, embedded) instead of the step row, plot and inspector. */
  get loader(): boolean {
    return this.none || this.loaderOpen;
  }

  /** The loader shows in this workspace section: Analyze (always, with no dataset or Open dataset…), or over the Datasets page
   *  when it was opened from there. */
  loaderIn(section: string): boolean {
    return section === 'datasets' ? this.loaderOpen && this.loaderFrom === 'datasets' : section === 'analyze' && this.loader;
  }

  /** The embedded loader's Back link text: "Datasets" when opened from that page (even with no dataset open), else the
   *  current dataset's name (backLink). */
  get backTitle(): string | null {
    return this.loaderOpen && this.loaderFrom === 'datasets' ? 'Datasets' : (this.backLink?.name ?? null);
  }

  /** The embedded loader's "Back to <name>" link: only after Open dataset… with a dataset open, never in the No-dataset
   *  state (nothing to go back to there, even if a leftover loaderOpen is set). */
  get backLink(): DsRecord | null {
    return this.loaderOpen && this.none === false ? (this.current ?? null) : null;
  }

  /** The current dataset's edit state follows its history; the others keep theirs. */
  editOf(r: DsRecord): EditState {
    if (r.id !== this.currentId) return r.edit;
    const n = doneLen(dataset.summary?.history);
    if (r.savedHist === n) return 'Saved';
    return n !== r.baseHist ? 'Modified' : '';
  }

  /** "Unsaved changes" as a row's status: left out beside the top bar's "Session saved" (UNSAVED_BESIDE_SAVED). */
  unsavedShown(r: DsRecord): boolean {
    return this.editOf(r) === 'Modified' && (UNSAVED_BESIDE_SAVED || !this.sessionHooks.saved());
  }

  /** Shape: live for the current dataset. */
  shapeOf(r: DsRecord): [number, number] {
    const s = dataset.summary;
    return r.id === this.currentId && s ? [s.n_obs, s.n_vars] : r.shape;
  }

  /** A switcher row's second line: "8,057 × 18,210 · Saved", "… · Unsaved changes" (amber; unsavedShown, else the
   *  shape alone), "Not loaded"; a row kept in a kernel left: "… · In kernel". */
  rowLine(r: DsRecord): { shape: string; status: string; amber: boolean } {
    const gone = backingTag(this.stateOf(r));
    if (gone) return { shape: '', status: gone, amber: true };
    if (this.notLoaded(r)) return { shape: '', status: DS_ACT_TEXT.notLoaded, amber: false };
    const [n, g] = this.shapeOf(r);
    const shape = `${fmtInt(n)} × ${fmtInt(g)}`;
    if (this.isParked(r)) return { shape, status: LIVE_TEXT.parked, amber: false };
    if (this.editOf(r) !== 'Modified') return { shape, status: DS_ACT_TEXT.saved, amber: false };
    const shown = this.unsavedShown(r);
    return { shape, status: shown ? DS_ACT_TEXT.unsaved : '', amber: shown };
  }

  // ---------------------------------------------------------------- what a dataset loads from

  /** What a row shows as gone ('ok' for one in memory or kept in a kernel left). */
  stateOf(r: DsRecord): Backing {
    if (r.id === this.currentId || this.isLive(r) || this.isParked(r)) return 'ok';
    return r.backing ?? 'ok';
  }

  /** Its stored copy is gone (the record still says it had one, so nothing reads its source in its place unasked). */
  private copyGone(r: DsRecord): boolean {
    return r.backing === 'copy-lost' && r.id !== this.currentId;
  }

  /**
   * Check every listed dataset's backing (a session started or restored, the Datasets page opened): a browser copy still
   * in storage, a local file still readable. The current one's lost copy is only marked out of date (its data is in
   * memory: it is written again when it leaves).
   */
  async checkBacking(): Promise<void> {
    const writes = this.writes;
    let stored: Set<string> | null = null;
    if (!this.noStore && this.list.some((d) => d.copy != null)) {
      try {
        stored = new Set((await runtime.backend.call('snapshot.list', { dir: COPY_DIR })).map((s) => `${s.place ?? 'browser'}:${s.id}`));
      } catch {
        /* storage can't be read now: nothing learned */
      }
    }
    const probed = await Promise.all(this.list.filter((r) => this.readsSource(r)).map(async (r) => ({ id: r.id, source: r.source, ok: await sourceReadable(r.source!) })));
    if (writes !== this.writes) return;
    for (const r of this.list) {
      if (r.live != null) continue;
      const p = probed.find((x) => x.id === r.id && x.source === r.source);
      if (p && this.readsSource(r)) this.setBacking(r, p.ok ? 'ok' : 'source-missing');
      else if (stored && r.copy != null && !this.unreachable(r)) {
        const has = stored.has(`${this.copyPlace(r)}:${copyId(r)}`);
        if (r.id === this.currentId) {
          if (!has) r.copyHist = -1;
          this.setBacking(r, 'ok');
        } else this.setBacking(r, has ? 'ok' : 'copy-lost');
      }
    }
  }

  /** It loads from a file or folder on this computer. */
  private readsSource(r: DsRecord): boolean {
    return r.id !== this.currentId && r.live == null && r.copy == null && isLocalSource(r.source);
  }

  /** Its browser copy as a file, read by this page (a kernel: uploaded to it). Gone: CopyLost. */
  private async copyFile(r: DsRecord): Promise<File> {
    if (this.copyPlace(r) === 'folder') return folderCopyFile(await storagePlace.root.dir('datasets', 'folder'), copyId(r));
    try {
      const dir = await storagePlace.root.dir('datasets', 'browser', false);
      return await (await dir.getFileHandle(`${copyStem(copyId(r))}.h5ad`)).getFile();
    } catch (e) {
      if ((e as Error)?.name === 'NotFoundError') throw new BackendError({ type: 'CopyLost', message: 'its stored copy is gone' });
      throw e;
    }
  }

  /** A folder from this computer (a .zarr, a 10x mtx folder): a kernel can't read it (only files are uploaded). */
  private localFolder(r: DsRecord): boolean {
    const s = r.source;
    return s?.kind === 'dir' || (s?.kind === 'mtx' && s.files.some((f) => !!f.file));
  }

  /** The same check of one dataset, before it is opened or merged. */
  private async checkOne(r: DsRecord): Promise<Backing> {
    if (r.id === this.currentId || r.live != null) return 'ok';
    if (r.copy != null && !this.unreachable(r)) {
      const writes = this.writes;
      try {
        const at = this.copyPlace(r);
        // a kernel keeps no browser storage: this page reads it
        const has = this.noStore
          ? await this.copyFile(r).then(
              () => true,
              (e) => (toErrorInfo(e).type === 'CopyLost' ? false : Promise.reject(e)),
            )
          : (await runtime.backend.call('snapshot.list', { dir: COPY_DIR })).some((s) => s.id === copyId(r) && (s.place ?? 'browser') === at);
        if (writes === this.writes) this.setBacking(r, has ? 'ok' : 'copy-lost');
      } catch {
        /* storage can't be read now: the load says */
      }
    } else if (this.readsSource(r)) this.setBacking(r, (await sourceReadable(r.source!)) ? 'ok' : 'source-missing');
    return r.backing ?? 'ok';
  }

  private setBacking(r: DsRecord, b: Backing) {
    if ((r.backing ?? 'ok') === b) return;
    r.backing = b;
    if (b !== 'ok') log.event(`${r.name} · ${backingTag(b)}`);
    // the records keep "Source file not found" past this session
    if (r.entry && (b === 'source-missing' || b === 'ok')) records.update(r.entry, { sourceMissing: b === 'source-missing' ? true : undefined });
  }

  /** A load or a merge input of `r` failed: when what it read is gone, `r` is marked and the error is the typed one that
   *  names it (storage/backing.ts); the browser's own words go to the log only. null: another failure. */
  private noteMissing(r: DsRecord, e: ErrorInfo, from: 'copy' | 'source', action: 'load' | 'merge' = 'load') {
    // a URL or a server file keeps its own errors (the source-gone ask)
    if (from === 'source' && !isLocalSource(r.source)) return null;
    const x = backingError(e, { name: r.name, from, action });
    if (!x) return null;
    log.event(`${x.message} · ${e.type}${e.traceback ? ` · ${firstLine(e.traceback)}` : ''}`);
    this.setBacking(r, x.backing);
    return x;
  }

  /** The way out of a gone copy ("Open source again"; no source: "Open…") or file ("Locate file…"; a folder: "Open…").
   *  `after`: what goes on once the file is located. */
  private wayOut(r: DsRecord, state: Backing, after?: () => void): { label: string; run: () => void } {
    const open = { label: BACKING_TEXT.open, run: () => this.add(this.pickFrom) };
    if (state === 'copy-lost') return r.source ? { label: BACKING_TEXT.openSource, run: () => void this.openSourceAgain(r.id) } : open;
    return r.source?.kind === 'file' ? { label: BACKING_TEXT.locate, run: () => void this.locate(r.id, after) } : open;
  }

  /** The details panel's action for a gone dataset (null: nothing gone). "Locate file…" relinks, no more. */
  goneAction(r: DsRecord): { status: string; label: string; dis: string; run: () => void } | null {
    const state = this.stateOf(r);
    return state === 'ok' ? null : { status: backingStatus(state), dis: this.block, ...this.wayOut(r, state) };
  }

  /** "Can't load pbmc · its stored copy is gone" (a kernel: "… · no stored copy") · "… · source file not found", with the way out. */
  private loadError(r: DsRecord, state: Backing) {
    // a kernel: "Can't load pbmc · no stored copy" (the sessions' words)
    const text = state === 'copy-lost' ? (this.noStore ? START_TEXT.cantLoad(r.name, SESSION_TEXT.noCopy) : BACKING_TEXT.loadCopy(r.name)) : BACKING_TEXT.loadSource(r.name);
    toasts.push('error', text, this.wayOut(r, state, () => void this.loadNotLoaded(r.id)));
  }

  /** "Open source again": the dataset loads from its source into its row. */
  async openSourceAgain(id: string): Promise<void> {
    const r = this.rec(id);
    if (!r || r.id === this.currentId) return;
    // never silent: blocked, it says why; no source in this page, the loader (Open…)
    if (this.block) {
      toasts.push('info', START_TEXT.cantLoad(r.name, this.block));
      return;
    }
    if (!r.source) {
      this.add(this.pickFrom);
      return;
    }
    // its entry knows the copy is gone (a page before this one found it)
    if (!this.copyGone(r) && r.entry && records.get(r.entry)?.copyLost) this.setBacking(r, 'copy-lost');
    if (!this.copyGone(r)) {
      await this.switchTo(id, true, false, this.none);
      return;
    }
    this.toNotLoaded(r);
    await this.loadNotLoaded(id, this.none);
  }

  /**
   * "Locate file…": pick the dataset's source file again. The same contents (fingerprint): it is linked ("Linked
   * <file>"); another one asks first ("This file differs from the original · use it anyway?"). Then `retry` (the load or
   * the merge preview that failed). Call from a click: the file dialog needs it.
   */
  async locate(id: string, retry?: () => void): Promise<void> {
    const r = this.rec(id);
    if (r?.source?.kind !== 'file' || this.block) return;
    const file = await this.pickFile();
    if (!file || !this.list.includes(r) || r.source?.kind !== 'file') return;
    const was = r.source.file;
    const same = r.fp ? (await fingerprint(file)) === r.fp : was.name === file.name && was.size === file.size && was.lastModified === file.lastModified;
    if (!same) {
      this.dialog = { kind: 'differs', id, file, retry };
      return;
    }
    this.relink(r, file, false);
    retry?.();
  }

  /** "Use it": the picked file that differs. */
  useDiffering() {
    const d = this.dialog;
    if (d?.kind !== 'differs') return;
    this.dialog = null;
    const r = this.rec(d.id);
    if (r?.source?.kind !== 'file' || this.block) return;
    this.relink(r, d.file, true);
    d.retry?.();
  }

  private relink(r: DsRecord, file: File, differs: boolean) {
    const src: DatasetSource = { kind: 'file', file };
    // another file: what was known of the old one's contents goes
    Object.assign(r, { source: src, backing: 'ok' as Backing, ...(differs ? { info: null, openSecs: null, sha256: undefined, fp: undefined } : {}) });
    if (r.id === this.currentId) dataset.source = src;
    void this.noteFingerprint(r);
    if (r.copy != null) this.annotate(r, { source: this.copyMeta(r).source });
    log.event(`${r.name} · its source is ${file.name}`);
    toasts.push('success', BACKING_TEXT.linked(file.name));
  }

  /** A picked file's fingerprint, taken while it can still be read. */
  private async noteFingerprint(r: DsRecord) {
    const s = r.source;
    if (s?.kind !== 'file') return;
    const fp = await fingerprint(s.file);
    if (r.source === s) r.fp = fp;
  }

  // ---------------------------------------------------------------- "In this browser" (state/browserCopies.svelte.ts)

  /** The session dataset that uses stored copy `key` (in `place`, when given). */
  sessionOf(key: string, place?: 'browser' | 'folder'): DsRecord | undefined {
    return this.list.find((d) => d.copy != null && copyId(d) === key && (!place || this.copyPlace(d) === place) && !this.copyGone(d));
  }

  /** Open a stored copy: the session dataset that uses it, else a new one read from it ("Opened <name> from this
   *  browser"). */
  async openStored(c: StoredCopy): Promise<void> {
    if (this.block || this.noStore) return;
    const at = c.place === 'folder' ? 'folder' : 'browser';
    const entryOf = () => records.list.find((e) => e.copy?.id === c.id && (e.copy.place === 'folder' ? 'folder' : 'browser') === at);
    const used = this.sessionOf(c.id, at);
    if (used) {
      this.pick(used.id, 'datasets');
      return;
    }
    const rec: DsRecord = {
      id: `d${++this.seq}`,
      name: this.uniqueName(c.name ?? 'dataset'),
      source: null,
      info: null,
      maxBarcodes: null,
      lazy: false,
      shape: [c.n_obs ?? 0, c.n_vars ?? 0],
      bytes: 0,
      openSecs: null,
      openShape: null,
      openHistLen: 0,
      copy: c.bytes,
      copyKey: c.id,
      copyAt: at,
      copyHist: 0,
      baseHist: 0,
      savedHist: null,
      edit: '',
      parents: null,
      plot: null,
      live: null,
      storedSource: c.source,
      adopting: true,
      openedAt: Date.now(),
      savedAt: null,
      ...(entryOf() ? { entry: entryOf()!.id, name: entryOf()!.name } : {}),
    };
    this.list = [...this.list, rec];
    await this.switchTo(rec.id, false, true);
    const r = this.rec(rec.id);
    if (!r) return;
    if (this.currentId !== r.id) {
      this.list = this.list.filter((d) => d.id !== r.id);
      this.stored++;
      return;
    }
    await this.measure(r);
    toasts.push('success', BROWSER_TEXT.opened(r.name));
  }

  /** A stored copy listed for the session without reading it (the Datasets page's Load, Download, Duplicate of an entry
   *  not in this session): its session dataset, linked to `entry`. */
  listStored(c: StoredCopy, entry: string): DsRecord {
    const at = c.place === 'folder' ? 'folder' : 'browser';
    const had = this.list.find((d) => d.entry === entry) ?? this.sessionOf(c.id, at);
    if (had) return had;
    const rec: DsRecord = {
      id: `d${++this.seq}`,
      name: this.uniqueName(c.name ?? 'dataset'),
      source: null,
      info: null,
      maxBarcodes: null,
      lazy: false,
      shape: [c.n_obs ?? 0, c.n_vars ?? 0],
      bytes: 0,
      openSecs: null,
      openShape: null,
      openHistLen: 0,
      copy: c.bytes,
      copyKey: c.id,
      copyAt: at,
      copyHist: 0,
      baseHist: 0,
      savedHist: null,
      edit: '',
      parents: null,
      plot: null,
      live: null,
      storedSource: c.source,
      adopting: true,
      // not opened yet: its entry's day stays until a load succeeds (records.entered); a Load in progress or failed
      // leaves its row where it was
      openedAt: records.get(entry)?.openedAt ?? 0,
      savedAt: null,
      entry,
    };
    this.list = [...this.list, rec];
    return this.rec(rec.id)!;
  }

  askDeleteCopy(copy: StoredCopy) {
    this.dialog = { kind: 'delete-copy', copy };
  }

  /** Delete confirmed: the stored copy goes; a session dataset that used it has lost it. */
  async deleteStored(): Promise<void> {
    const d = this.dialog;
    this.dialog = null;
    if (d?.kind !== 'delete-copy' || this.block) return;
    // only the copy in its own place (the row's): the other place's copy of the same id stays
    const at = d.copy.place === 'folder' ? 'folder' : 'browser';
    const r = this.sessionOf(d.copy.id, at);
    this.writes++;
    await this.deleteCopy(d.copy.id, at);
    if (r && r.id === this.currentId) Object.assign(r, { copy: null, copyHist: 0, copyAt: undefined });
    else if (r) Object.assign(r, { copy: null, copyHist: 0, copyAt: undefined, backing: 'ok' as Backing });
    for (const e of records.list.filter((x) => x.copy?.id === d.copy.id && (x.copy.place === 'folder' ? 'folder' : 'browser') === at)) records.dropCopy(e.id);
    toasts.push('info', at === 'folder' ? PLACE_TEXT.deletedStored(placeSize(d.copy.bytes)) : BROWSER_TEXT.deleted(placeSize(d.copy.bytes)));
  }

  /** Delete stored copy `id` in `place` only. `recordOnly` (Remove from list): a file dropped in the folder by hand
   *  keeps its file. */
  private async deleteCopy(id: string, place: 'browser' | 'folder', recordOnly = false): Promise<void> {
    await runtime.backend.call('snapshot.delete', { id, dir: COPY_DIR, place, ...(recordOnly ? { record_only: true } : {}) }).catch(() => {});
    this.stored++;
  }

  /** What a browser copy's record says of `r` (storage/copies.ts). */
  private copyMeta(r: DsRecord, name = r.name): CopyMeta {
    const [n_obs, n_vars] = this.shapeOf(r);
    const zarr = r.source?.kind === 'url' && sourceFormat(r.source) ? { format: 'zarr' as const } : {};
    return { name, n_obs, n_vars, source: r.source ? { kind: r.source.kind, label: sourceName(r.source), ...zarr } : (r.storedSource ?? null) };
  }

  private annotate(r: DsRecord, patch: { name?: string; source?: CopyMeta['source']; meta?: CopyMeta }) {
    if (this.noStore) return;
    void runtime.backend
      .call('snapshot.annotate', { id: copyId(r), place: this.copyPlace(r), ...patch })
      .then(() => this.stored++)
      .catch(() => {});
  }

  /** Where a row lives (the switcher's and the Datasets page's location icon): a kernel's memory or this browser. */
  where(r: DsRecord): 'server' | 'browser' {
    return this.noStore || this.isParked(r) ? 'server' : 'browser';
  }

  /** The switcher can't change datasets now: why ('' = it can). */
  get block(): string {
    if (steps.busy || steps.queueHold) return 'Unavailable while a step runs · stop it or wait'; // the step queue too
    if (runtime.status !== 'ready') return 'Python not ready';
    return '';
  }

  /** A dataset loading or being switched to (its job): "Loading pbmc-12k" (the chip's text), '' none. One load at a
   *  time: the start page's Load, Example datasets' Open and Selected data's Open are off with it as their tooltip; the
   *  Datasets page's Load and Switch to show it too. */
  get loadingNow(): string {
    const d = steps.job.dataset;
    return d?.name && (d.kind === 'load' || d.kind === 'switch') ? DS_ACT_TEXT.loading(d.name) : '';
  }

  // ---------------------------------------------------------------- menu

  toggleMenu() {
    if (this.menu) this.closeMenu();
    else {
      ui.closeCatalog();
      this.menu = true;
      // a kernel: the current dataset's size as it is now (its row's "In kernel · 1.1 GB")
      if (this.noStore && this.current && !steps.busy) void this.measure(this.current);
    }
  }

  closeMenu() {
    this.menu = false;
    this.rename = null;
  }

  /** Manage datasets… (the switcher's footer): the Datasets page. */
  manage() {
    this.closeMenu();
    ui.goto('datasets');
  }

  /** A Jupyter kernel: no browser copy is written (a stored one, read by this page, is uploaded to the kernel to load);
   *  its datasets stay live in its memory. */
  get noStore(): boolean {
    return runtime.backend.kind === 'kernel';
  }

  // ---------------------------------------------------------------- datasets live in a kernel

  /** `r`'s id in the kernel's memory: the current one's from its summary (a reopen gives it a new one). */
  liveOf(r: DsRecord): string | null {
    if (r.id === this.currentId) return dataset.summary?.live_id ?? r.live;
    return r.live;
  }

  /** In the memory of the kernel in use. */
  isLive(r: DsRecord): boolean {
    return this.noStore && !!this.liveOf(r);
  }

  /** Kept in the kernel the browser left: listed, opened only once the kernel is back. */
  isParked(r: DsRecord): boolean {
    return !this.noStore && r.id !== this.currentId && r.live != null;
  }

  /** The datasets live in the kernel in use, the current one included. */
  get liveRecs(): DsRecord[] {
    return this.noStore ? this.list.filter((d) => !!this.liveOf(d)) : [];
  }

  /** Kernel memory free for another dataset: the limit minus the baseline and the live datasets (`except` not counted). */
  kernelFree(except: string[] = []): number {
    return memoryLimit() - BASELINE - this.liveRecs.filter((d) => !except.includes(d.id)).reduce((a, d) => a + d.bytes, 0);
  }

  /** Not live any more (unloaded, or the kernel lost it): Not loaded, its changes gone. */
  private dropLive(r: DsRecord, lost = false) {
    Object.assign(r, { live: null, lost, edit: '' as EditState, savedHist: null, plot: null });
  }

  /** The kernel's data is gone (it restarted, Stop restarted it): every dataset it held is lost. The current one's
   *  summary stays until it is reopened (Reopen). */
  lostAll() {
    for (const r of this.list) {
      if (r.id === this.currentId) {
        r.live = null;
        const s = dataset.summary;
        if (s?.live_id) s.live_id = null;
      } else if (r.live != null) {
        log.event(`Kernel data lost · ${r.name}`);
        this.dropLive(r, true);
      }
    }
  }

  /** The kernel in use (after boot, a switch, a reattach) against the records: those it no longer holds are lost (a new
   *  kernel, or one that restarted while the browser was in use); datasets it holds that no record knows (a reload, a
   *  restored tab, a kernel attached from Running kernels) are adopted: listed as they are in the kernel, and with no
   *  dataset open the one used last there becomes current. Sizes are refreshed. Resolves the names adopted. */
  async syncLive(): Promise<string[]> {
    if (!this.noStore) return [];
    let res;
    try {
      res = await runtime.backend.call('dataset.live', {});
    } catch {
      return [];
    }
    const sizes = new Map(res.datasets.map((d) => [d.id, d.bytes]));
    const known = new Set<string>();
    for (const r of this.list) {
      const id = this.liveOf(r);
      if (!id) continue;
      if (sizes.has(id)) {
        known.add(id);
        r.bytes = sizes.get(id)!;
      } else if (r.id !== this.currentId) {
        log.event(`Kernel data lost · ${r.name}`);
        this.dropLive(r, true);
      }
    }
    const orphans = res.datasets.filter((d) => !known.has(d.id));
    const adopted = orphans.map((d) => this.adoptLive(d));
    if (adopted.length && !this.current && !dataset.summary && !steps.busy) {
      const last = adopted.find((r) => r.live === res.active) ?? adopted[adopted.length - 1];
      try {
        await this.enter(last, 'live');
        ui.section = 'analyze';
        ui.screen = 'workspace';
      } catch (e) {
        log.event(`Kernel · ${last.name} · ${firstLine(toErrorInfo(e).message)}`);
      }
    }
    return adopted.map((r) => r.name);
  }

  /** A record for live dataset `d` of the kernel (no source: it lives in the kernel; its edit state as the kernel
   *  counts it: History steps since its last export). */
  private adoptLive(d: LiveDataset): DsRecord {
    const done = d.done ?? 0;
    const base = d.base_hist ?? (d.unsaved === false ? done : -1);
    const r: DsRecord = {
      id: `d${++this.seq}`,
      name: this.uniqueName(baseName(d.name)),
      source: null,
      info: null,
      maxBarcodes: null,
      lazy: d.lazy,
      shape: [d.n_obs ?? 0, d.n_vars ?? 0],
      bytes: d.bytes,
      openSecs: null,
      openShape: null,
      openHistLen: 0,
      copy: null,
      copyHist: 0,
      baseHist: base,
      savedHist: d.saved_hist ?? null,
      edit: d.unsaved ? 'Modified' : d.saved_hist != null && d.saved_hist === done ? 'Saved' : '',
      parents: null,
      plot: null,
      live: d.id,
      openedAt: Date.now(),
      hist: done,
    };
    this.list = [...this.list, r];
    log.event(`Kernel · ${r.name} · in the kernel`);
    return this.list[this.list.length - 1];
  }

  /**
   * This tab changed kernels (runtime.attachKernel, newKernel after the kernel moved): the datasets live in the kernel
   * left stay there and leave this tab's list (attaching it again brings them back); the workspace is reset without
   * touching any kernel; then the new kernel's datasets are adopted (Attach: toast "Attached · a, b").
   */
  async kernelChanged(how: 'attach' | 'new'): Promise<void> {
    this.closeMenu();
    this.list = this.list.filter((d) => this.liveOf(d) == null);
    this.currentId = null;
    this.lastId = null;
    this.loaderOpen = false;
    dataset.close();
    steps.reset(true);
    code.reset();
    results.reset();
    tables.reset();
    plots.reset();
    plotData.reset();
    views.reset();
    ui.setViewOnly(false);
    if (ui.section === 'data') ui.section = 'analyze';
    const names = await this.syncLive();
    if (how === 'attach') toasts.push('success', KERNELS_TEXT.attached(names));
  }

  /**
   * Make a dataset live in the kernel the current one: at once, no job, nothing written or read (dataset.activate); the
   * one left stays live as it is. Toast "Switched to <name>". Not in memory any more: Not loaded, the error toast, the
   * dataset left current again.
   */
  async activate(id: string, quiet = false): Promise<boolean> {
    const r = this.rec(id);
    if (!r || this.block || !this.isLive(r)) return false;
    if (id === this.currentId) return true;
    this.closeMenu();
    views.autosave();
    const prev = this.current;
    try {
      await this.leave();
      await this.enter(r, 'live');
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped') return false;
      this.dropLive(r, true);
      if (prev && prev !== r && this.isLive(prev)) {
        try {
          await this.enter(prev, 'live');
        } catch {
          steps.stale = true;
        }
      }
      toasts.push('error', `Can't load ${r.name} · ${firstLine(err.message) || err.type}`, { label: 'Open log', run: () => ui.openLog('errors') });
      return false;
    }
    log.event(`Switched to ${r.name}`);
    if (!quiet) toasts.push('success', `Switched to ${r.name}`);
    return true;
  }

  /** Export… of a dataset: a live one that isn't current becomes current first (the export writes the open one). */
  async openExport(id: string) {
    const r = this.rec(id);
    if (!r) return;
    this.closeMenu();
    this.memAsk = null;
    if (id !== this.currentId && this.isLive(r) && !(await this.activate(id))) return;
    const { s3save } = await import('./s3save.svelte');
    s3save.open(id);
  }

  /** With a kernel, before `run` (an open, a load, a merge's preview) that needs `need` bytes: true when "Not enough
   *  kernel memory" was asked instead (unloading other live datasets can make room; the current one and `keep` are not
   *  offered). Fits, or no unload would help (the size check said so): false, the caller goes on. */
  askMemory(name: string, need: number, verb: MemAsk['verb'], run: () => void, keep: string[] = []): boolean {
    if (!this.noStore || !need) return false;
    const free = this.kernelFree();
    const can = free + this.memRows(keep).reduce((a, d) => a + d.bytes, 0);
    if (need <= free || need > can) return false;
    this.memAsk = { name, need, free, verb, sel: {}, keep, run, busy: false };
    return true;
  }

  /** The ask's checklist: the live datasets but the current one and `keep`. */
  memRows(keep = this.memAsk?.keep ?? []): DsRecord[] {
    return this.liveRecs.filter((d) => d.id !== this.currentId && !keep.includes(d.id));
  }

  /** What the checked rows free, and whether that is enough. */
  get memPlan(): { n: number; frees: number; enough: boolean; label: string } | null {
    const a = this.memAsk;
    if (!a) return null;
    const rows = this.memRows().filter((d) => a.sel[d.id]);
    const frees = rows.reduce((x, d) => x + d.bytes, 0);
    const enough = rows.length > 0 && a.free + frees >= a.need;
    return { n: rows.length, frees, enough, label: LIVE_TEXT.memGo(a.verb, rows.length, enough ? frees : null) };
  }

  cancelMemory() {
    this.memAsk = null;
  }

  /** "Unload 2 and open": the checked datasets leave the kernel's memory, then what was asked for goes on. */
  async confirmMemory() {
    const a = this.memAsk;
    const plan = this.memPlan;
    if (!a || !plan?.enough || a.busy) return;
    a.busy = true;
    const rows = this.memRows().filter((d) => a.sel[d.id]);
    try {
      const freed = await this.unloadLive(rows);
      toasts.push('info', rows.length === 1 ? LIVE_TEXT.unloaded(rows[0].name, freed) : LIVE_TEXT.unloadedN(rows.length, freed));
    } catch (e) {
      a.busy = false;
      if (toErrorInfo(e).type !== 'NotSaved') toasts.push('error', `Can't unload · ${firstLine(toErrorInfo(e).message)}`);
      return;
    }
    this.memAsk = null;
    a.run();
  }

  /** Free live datasets (not the current one) in the kernel: they turn Not loaded. Returns the bytes freed. */
  private async unloadLive(rows: DsRecord[]): Promise<number> {
    const ids = rows.map((d) => this.liveOf(d)).filter((x): x is string => !!x);
    const res = await runtime.backend.call('dataset.unload', { ids });
    for (const d of rows) {
      this.dropLive(d);
      log.event(`Unloaded ${d.name} · kernel memory`);
    }
    return res.bytes || rows.reduce((x, d) => x + d.bytes, 0);
  }

  /** Loaded: in memory (the current one; live in the kernel) or in browser storage. */
  isLoaded(r: DsRecord): boolean {
    if (r.id === this.currentId) return true;
    if (this.noStore) return this.isLive(r);
    return r.copy != null && !this.isParked(r) && !this.copyGone(r);
  }

  /** Not loaded: it loads from its source again (a row kept in a kernel left is neither). */
  notLoaded(r: DsRecord): boolean {
    return !this.isLoaded(r) && !this.isParked(r);
  }

  /** A row (the switcher, the Datasets page's Open): the current one closes the menu, a live one (kernel) switches at
   *  once, one kept in a kernel left is not available, one in browser storage switches (a kernel: its copy uploaded,
   *  after the kernel memory ask); a Not loaded one runs the size check (loadNotLoaded). Resolves once the load is over
   *  (loaded, failed, or waiting on a dialog); a click needn't wait for it, a Resume does (sessions.svelte.ts). */
  async pick(id: string, from: 'analyze' | 'datasets' = 'analyze', row = false): Promise<void> {
    const r = this.rec(id);
    if (!r || this.block) return;
    this.pickFrom = from;
    if (id === this.currentId) {
      this.closeMenu();
      return;
    }
    if (this.isParked(r)) return;
    if (this.isLive(r)) {
      await this.activate(id);
      return;
    }
    this.closeMenu();
    if (this.copyGone(r)) {
      // the row's Open / Load is the panel's "Open source again" (no source: "Open…")
      this.wayOut(r, 'copy-lost').run();
      return;
    }
    if (r.copy != null) {
      const go = () => void this.openCopy(id, row);
      if (this.askMemory(r.name, r.bytes, 'open', go)) return;
      await this.openCopy(id, row);
      return;
    }
    await this.loadNotLoaded(id, row);
  }

  /** A row in browser storage: is its copy there? Then switch to it. `row`: a row's Load (switchTo). */
  private async openCopy(id: string, row = false): Promise<void> {
    const r = this.rec(id);
    if (!r) return;
    const state = await this.checkOne(r);
    if (!this.list.includes(r)) return;
    if (state === 'copy-lost') this.loadError(r, state);
    else await this.switchTo(id, false, false, row);
  }

  /** Its size check without reading anything: the first read's estimate (dataset.inspect's headers), else the size it
   *  had in memory; null: nothing known (the full size check runs). A Zarr opens in view only (no check). */
  sizeLevel(r: DsRecord): Level | null {
    if (r.lazy) return 'ok';
    if (r.info) return estimate(r.info, r.maxBarcodes).level;
    if (!r.bytes) return null;
    const max = memoryLimit();
    return r.bytes > max ? 'over' : r.bytes >= 0.75 * max ? 'warn' : 'ok';
  }

  /** Its source can be read: a local file (or a folder's first file) still there; a URL or a server file is tried by the
   *  load itself (a failure to find it asks as here). */
  async sourceThere(r: DsRecord): Promise<boolean> {
    if (!r.source) return false;
    if (await sourceReadable(r.source)) return true;
    // from a folder added on This computer: the file read again at its path (changed since: a new File), no prompt
    const s = r.source;
    if ((s.kind === 'file' || s.kind === 'dir' || s.kind === 'mtx') && s.local) {
      const name = s.kind === 'file' ? s.file.name : s.name;
      const got = await localFolders.reopen(s.local, s.kind, name, false).catch(() => null);
      if (got && 'source' in got && r.source === s) {
        r.source = got.source;
        return true;
      }
    }
    return false;
  }

  /**
   * A Not loaded dataset clicked (the switcher, the Datasets page): its source gone asks "Can't load pbmc-12k · the
   * original file isn't available" (Remove, Open…); the size check passes: it loads at once (chip "Loading pbmc-12k"),
   * then is the current one (a kernel short of memory asks to unload others first); it warns (or nothing is known): the
   * size check dialog as on first open (the loader; its Open loads into this row: reusableFor).
   */
  async loadNotLoaded(id: string, row = false): Promise<void> {
    const r = this.rec(id);
    if (!r || this.block || !this.notLoaded(r)) return;
    if (this.noStore && this.localFolder(r)) {
      this.kernelRefused(r, row);
      return;
    }
    if (!(await this.sourceThere(r))) {
      if (isLocalSource(r.source)) {
        this.setBacking(r, 'source-missing');
        this.loadError(r, 'source-missing');
      } else this.dialog = { kind: 'gone', id };
      return;
    }
    this.setBacking(r, 'ok');
    const level = this.sizeLevel(r);
    if (level !== 'ok') {
      this.add(this.pickFrom);
      try {
        await dataset.prepare(r.source!);
      } catch (e) {
        if (isGone(toErrorInfo(e))) {
          const missing = this.noteMissing(r, toErrorInfo(e), 'source');
          dataset.error = null;
          this.loaderOpen = false;
          if (missing) this.loadError(r, missing.backing);
          else this.dialog = { kind: 'gone', id };
        }
      }
      return;
    }
    const go = () => void this.switchTo(id, true, false, row);
    if (this.askMemory(r.name, r.bytes, 'open', go)) return;
    go();
  }

  /** "Can't load heart · folders from this computer don't open on a kernel", with the way that works: the browser
   *  (the row too, with nothing open). */
  private kernelRefused(r: DsRecord, row: boolean) {
    const text = START_TEXT.cantLoad(r.name, LOAD_KERNEL_TEXT.folder);
    log.event(text);
    if (row && this.none) this.rowError = { id: r.id, text };
    const back = this.toBrowser();
    toasts.push('warning', text, back ? { label: LOAD_KERNEL_TEXT.useBrowser, run: back } : null);
  }

  /** The way back to the browser (kernel.svelte.ts sets it: its Disconnect; none on a page the Jupyter server serves). */
  toBrowser: () => (() => void) | null = () => () => ui.openSettings('backend');

  closeDialog() {
    this.dialog = null;
  }

  /** The source-gone ask's Open…: the loader. */
  goneOpen() {
    this.dialog = null;
    this.add(this.pickFrom);
  }

  // ---------------------------------------------------------------- open, leave, enter

  /** A dataset opened from the picker is about to replace the current one: leave it first (written to browser storage
   *  if it changed). Throws when it can't be saved (nothing changes then). `line`: what is happening, for the dialog. */
  async beforeOpen(line?: (s: string) => void): Promise<void> {
    if (!this.current) return;
    views.autosave();
    await this.leave(line);
  }

  /** The entry a file opened now would load into: Not loaded (not current, no browser copy) with the same source. A
   *  copy in the browser (Modified or not) is never replaced: that file gets a new entry "<name> (2)". Ask before the
   *  current dataset leaves (a clean one turns Not loaded then, and opening it again stays a new entry). */
  reusableFor(src: DatasetSource | undefined): string | null {
    if (!src) return null;
    return this.list.find((d) => d.id !== this.currentId && (d.copy == null || d.backing === 'copy-lost') && d.live == null && d.source && sameSource(d.source, src))?.id ?? null;
  }

  /** The picker opened a new dataset (dataset.summary is it): a record, now the current one. `reuse`: the Not loaded
   *  entry it loads into (reusableFor): it keeps its id and name and starts its History fresh from the source. */
  async opened(reuse: string | null = null): Promise<void> {
    const s = dataset.summary;
    if (!s) return;
    const old = reuse ? this.rec(reuse) : undefined;
    if (old) steps.dropBefore(old.id); // its History starts fresh
    const name = old ? old.name : this.uniqueName(baseName(s.name));
    const n = doneLen(s.history);
    const r: DsRecord = {
      id: old ? old.id : `d${++this.seq}`,
      name,
      source: dataset.source,
      info: dataset.sourceInfo,
      maxBarcodes: dataset.maxBarcodes,
      lazy: !!s.lazy,
      shape: [s.n_obs, s.n_vars],
      bytes: s.load_bytes ?? 0,
      openSecs: dataset.openSecs,
      openShape: dataset.openShape,
      openHistLen: dataset.openHistLen,
      openObs: dataset.openObs,
      copy: null,
      copyHist: 0,
      baseHist: n,
      savedHist: null,
      edit: '',
      parents: null,
      plot: null,
      live: s.live_id ?? null,
      expression: reopenChoice(s.expression),
      openedAt: Date.now(),
      savedAt: null,
      ...(old?.entry ? { entry: old.entry } : {}),
    };
    this.list = old ? this.list.map((d) => (d.id === old.id ? r : d)) : [...this.list, r];
    this.currentId = r.id;
    this.lastId = null;
    await this.measure(this.current!); // the list's own (reactive) record, not the plain object
    void this.noteFingerprint(this.current!);
    // its entry in the records: the same raw file, a re-saved one (content signature), else a new one
    const cur = this.current!;
    void records.opened(cur, { rename: (name) => void this.setName(cur.id, name), restoreInfo: (info) => this.restoreInfo(cur.id, info) });
    // the session follows its steps from here (a first open from the start page doesn't pass prepare)
    await this.sessionHooks.entered(cur, 'open');
  }

  /** A link's name for this open (`?open=…&title=`): it wins over the name the
   *  records have, whether they find the dataset's entry before this or after. */
  async nameFromLink(id: string, name: string) {
    const r = this.rec(id);
    if (!r || !name) return;
    r.titled = true;
    await this.setName(id, name);
  }

  /** A name given by the records (a recognized file keeps its entry's name; Save as a new name). */
  async setName(id: string, name: string) {
    const r = this.rec(id);
    if (!r || !name || r.name === name) return;
    r.name = this.list.some((d) => d !== r && d.name.toLowerCase() === name.toLowerCase()) ? this.uniqueName(name) : name;
    records.renamed(r);
    if (r.copy != null) this.annotate(r, { name: r.name });
    if (r.id === this.currentId && !steps.busy) {
      try {
        dataset.summary = await runtime.backend.call('dataset.rename', { name: r.name });
      } catch {
        /* the record has the name */
      }
    }
  }

  /** Info kept in the records (a recognized raw file; edits made on the Info tab while it was not open) written into
   *  the current dataset (state/datasetInfo.svelte.ts saves through sclab's dataset_info step). */
  restoreInfo: (id: string, info: Record<string, unknown>) => Promise<number | false> = async () => false;

  private uniqueName(base: string): string {
    const used = (n: string) => this.list.some((d) => d.name.toLowerCase() === n.toLowerCase());
    if (!used(base)) return base;
    for (let i = 2; ; i++) if (!used(`${base} (${i})`)) return `${base} (${i})`;
  }

  /** The record's size in memory (it is current). */
  private async measure(r: DsRecord) {
    try {
      r.bytes = (await runtime.backend.call('dataset.bytes', {})).bytes;
    } catch {
      /* keep the last size */
    }
  }

  /** The current dataset must be written to browser storage before it leaves memory: it changed since opened or
   *  exported, it has no source (a merge), or its copy is older than it. A Zarr in view only never changed, nor does
   *  one waiting for its layer roles (Python writes no copy of it). A kernel: never (it stays live there). */
  private mustWrite(r: DsRecord): boolean {
    if (dataset.lazy || dataset.rolesPending || this.noStore || this.readOnly) return false;
    const n = doneLen(dataset.summary?.history);
    return this.editOf(r) === 'Modified' || !r.source || (r.copy != null && r.copyHist !== n);
  }

  /** The current dataset differs from its stored copy (a session's idle copy is due): steps since the copy, a History
   *  replaced, or no copy yet of one changed since opened (or with no source to read again). */
  copyDirty(r: DsRecord): boolean {
    if (r.id !== this.currentId || dataset.lazy || dataset.rolesPending || this.noStore || this.readOnly) return false;
    if (r.copy != null && !this.copyGone(r)) return r.copyHist !== doneLen(dataset.summary?.history);
    return this.editOf(r) === 'Modified' || !r.source;
  }

  /** A session's copy of the current dataset (state/sessions.svelte.ts): written where it is (a new one: the active
   *  place). Throws as the write does. */
  async saveCopy(r: DsRecord, first = false): Promise<void> {
    // `first`: its first copy, changed or not (a session's dataset with no copy yet)
    const can = r.id === this.currentId && !dataset.lazy && !dataset.rolesPending && !this.noStore && !this.readOnly;
    if (!(first ? can && r.copy == null : this.copyDirty(r))) return;
    await this.writeCopy(r);
  }

  /** Where `r`'s copy is: its entry says (a move updates it), else where it was written or opened from, else where a
   *  new one goes (the active place). */
  copyPlace(r: DsRecord): 'browser' | 'folder' {
    const e = r.entry ? records.get(r.entry) : undefined;
    if (e?.copy && e.copy.id === copyId(r)) return e.copy.place === 'folder' ? 'folder' : 'browser';
    if (r.copyAt && (r.copy != null || r.copyKey)) return r.copyAt;
    return r.copy != null ? 'browser' : storagePlace.active;
  }

  /** Its copy is a file dropped in the folder by hand (never written over: a save makes a copy of sclab's). */
  private copyAdopted(r: DsRecord): boolean {
    const e = r.entry ? records.get(r.entry) : undefined;
    return !!e?.copy?.adopted && e.copy.id === copyId(r) && this.copyPlace(r) === 'folder';
  }

  /** Its copy is in the folder, which can't be read now (not allowed yet, not found): not known to be lost. */
  private unreachable(r: DsRecord): boolean {
    return r.copy != null && this.copyPlace(r) === 'folder' && !storagePlace.granted;
  }

  /** A save into the folder asks for its permission in the click; declined: nothing saved ("Not saved · <folder>
   *  isn't allowed"). */
  async allowSave(place: 'browser' | 'folder') {
    // refused: the toast is ensureSave's (one toast; callers leave NotSaved unsaid)
    if (place === 'folder' && !(await storagePlace.ensureSave('folder'))) throw new BackendError({ type: 'NotSaved', message: storagePlace.access === 'not-found' ? PLACE_TEXT.notSavedGone(storagePlace.name) : PLACE_TEXT.notSaved(storagePlace.name) });
  }

  /** Write the current dataset to its stored copy (where it is; a new one: the active place). */
  private async writeCopy(r: DsRecord) {
    // a file dropped in the folder by hand is never written over: a new copy of sclab's instead
    if (this.copyAdopted(r)) Object.assign(r, { copyKey: undefined, copyAt: undefined, copy: null });
    const place = this.copyPlace(r);
    await this.allowSave(place);
    const st = await runtime.backend.call('snapshot.status', {});
    if (!st.available && place === storagePlace.active) throw new Error(`Can't save ${r.name} · no browser storage · export it first`);
    this.writes++;
    const info = await runtime.backend.call('snapshot.save', { id: copyId(r), dir: COPY_DIR, meta: this.copyMeta(r), place });
    this.writes++;
    r.copy = info.bytes;
    r.copyAt = place;
    r.copyHist = doneLen(dataset.summary?.history);
    r.backing = 'ok';
    records.copySaved(r, { id: copyId(r), bytes: info.bytes, ...(place === 'folder' ? { place: 'folder' as const, folder: storagePlace.key } : {}) });
    this.stored++;
    this.seed(r);
    void storagePersist.afterSave();
    log.event(`${r.name} · saved to browser storage · ${gb(info.bytes)}`);
  }

  /** The current dataset's browser copy (just read or written: it is the data as it is) is Stop's restore point. */
  private seed(r: DsRecord) {
    if (r.copy == null || r.id !== this.currentId) return;
    const own = { dir: COPY_DIR, name: r.name, source: this.codeSource(r), source_format: this.codeFormat(r), max_barcodes: r.maxBarcodes };
    steps.seedRestorePoint(copyId(r), dataset.summary?.history.length ?? 0, r.copy, own);
  }

  /** What the generated code reads for `r` (a restored copy is told); `src`: its source, when not `r.source`. */
  private codeSource(r: DsRecord, src = r.source): string | null {
    return src ? sourceName(src) : (r.storedSource?.label ?? null);
  }

  /** The format of what the generated code reads for `r` ('zarr': a Zarr store, whatever its name). */
  private codeFormat(r: DsRecord, src = r.source): 'zarr' | null {
    if (src) return sourceFormat(src);
    const s = r.storedSource;
    return s && (s.kind === 'dir' || s.format === 'zarr') ? 'zarr' : null;
  }

  /** `r`'s entry's source, when this backend can read it again (restageSource: a server file on its own server's kernel,
   *  a plain URL, an S3 object in a bucket connected here), with how a read of it went. A dataset loaded from its stored
   *  copy or adopted from a kernel takes it back (Start over, Stop's and Restore's reopen). null: none, or an entry from
   *  before that read was noted. */
  private async sourceBack(r: DsRecord): Promise<{ source: DatasetSource; read: SourceRead } | null> {
    const e = records.of(r);
    if (!e?.sourceRead) return null;
    const b = runtime.backend as { kind: string; host?: string };
    const kernelHost = b.kind === 'kernel' ? (b.host ?? null) : null;
    // a file, Zarr store or 10x mtx set of a folder added on This computer: read again from there while it is readable
    // (never a prompt here: the folder not allowed now, no source)
    const ref = restageLocal(e.source, { kernelHost });
    if (ref && e.source) {
      const got = await localFolders.reopen(ref, e.source.kind as 'file' | 'dir' | 'mtx', e.source.label, false).catch(() => null);
      return got && 'source' in got ? { source: got.source, read: e.sourceRead } : null;
    }
    const source = restageSource(e.source, {
      kernelHost,
      s3: (bucket) => {
        // one connection of that name (another endpoint's bucket of the same name: not known which), its key here
        const cs = s3conn.list.filter((c) => c.bucket === bucket);
        return cs.length === 1 && !s3conn.isLost(cs[0]) ? cs[0] : null;
      },
    });
    return source ? { source, read: e.sourceRead } : null;
  }

  /** `r` (just read: `summary`) takes its source back (sourceBack), with what a read of it gives: History from its
   *  `hist` on is what was done since (replayed by a reopen), the cap, the shape at open, the layer roles. Not when the
   *  data's History is shorter than the file's (not read from it), nor in view only. */
  private takeSource(r: DsRecord, back: { source: DatasetSource; read: SourceRead }, summary: DatasetSummary) {
    if (summary.lazy || back.read.hist > summary.history.length) return;
    const { hist, cap, shape } = back.read;
    Object.assign(r, { source: back.source, maxBarcodes: cap, openHistLen: hist, openShape: shape ?? r.openShape, expression: reopenChoice(summary.expression) });
    log.event(`${r.name} · its source is ${sourceName(back.source)}`);
  }

  /** What the record keeps of the current session: shape, size, edit state, plot. */
  private async capture(r: DsRecord) {
    const s = dataset.summary;
    if (s) r.shape = [s.n_obs, s.n_vars];
    // what the Datasets page shows of it while not current
    r.hist = doneLen(s?.history);
    r.recent = $state.snapshot(s?.history ?? []).slice(-3) as HistoryEntry[];
    r.geneInfo = latestByGenome($state.snapshot(s?.history ?? []) as HistoryEntry[]);
    r.guessed = [...datasetOrg.genomes];
    r.edit = this.editOf(r);
    r.plot = { main: $state.snapshot(plots.main) as PlotControls, followData: plots.followData, followColor: plots.followColor, handEdited: plots.handEdited };
    if (this.noStore) r.live = dataset.summary?.live_id ?? r.live;
    await this.measure(r);
    void records.captured(r, records.snapshotInfo());
  }

  /** Leave the current dataset: written to browser storage first when it must be; then nothing is current. */
  private async leave(line?: (s: string) => void) {
    const r = this.current;
    if (!r) return;
    const write = this.mustWrite(r);
    this.sessionHooks.leaving(r);
    await this.capture(r);
    steps.restorePointReplaced(); // the restore point is the dataset's while current: "Before start over" reopens instead
    if (write) {
      line?.(`Saving ${r.name} to browser storage`);
      await this.writeCopy(r);
    }
    this.currentId = null;
    this.lastId = r.id;
  }

  /** Make `r` the current dataset: from its browser copy or its source (Python's open dataset is replaced; a kernel adds
   *  it to its datasets in memory), or a live one in the kernel (activated as it is). */
  private async enter(r: DsRecord, from: 'copy' | 'source' | 'live', onLoad?: OnLoad): Promise<void> {
    let summary: DatasetSummary;
    // a stored copy read the first time (after a reload): its entry's source, when this backend can read it again; the
    // backend reads the copy with it (what the generated code reads, the cap)
    const back = from === 'copy' && r.adopting && !r.source ? await this.sourceBack(r) : null;
    if (from === 'live') {
      summary = await runtime.backend.call('dataset.activate', { id: this.liveOf(r)!, workflow: await workflows.refFor() });
    } else if (from === 'copy') {
      // a copy in the folder: its folder allowed first (in the click that loads it), else nothing is read
      if (this.copyPlace(r) === 'folder' && !(await storagePlace.ensure('folder')))
        throw new BackendError({ type: 'FolderLost', message: storagePlace.access === 'not-found' ? PLACE_TEXT.folderNotFound : PLACE_TEXT.notConnected });
      if (this.noStore) {
        // a kernel: the copy, read here, goes up to it (as the backend switch moves a dataset) and opens there under its
        // name, the generated code reading its source as before (the copy is capped already: its cap goes as the origin's)
        const staged = await runtime.backend.call('dataset.stage', { source: { kind: 'file', file: await this.copyFile(r) } }, { onEvent: uploading(r.name, onLoad) });
        summary = await runtime.backend.call('dataset.open', {
          staged: { ...staged, name: r.name },
          max_barcodes: null,
          workflow: await workflows.refFor(),
          origin: { source: this.codeSource(r, back?.source), max_barcodes: back ? back.read.cap : r.maxBarcodes, source_format: this.codeFormat(r, back?.source) },
        });
      } else {
        // its progress (a share of the read) as bytes of the copy
        const size = r.copy ?? r.bytes;
        summary = await runtime.backend.call(
          'snapshot.restore',
          {
            id: copyId(r),
            dir: COPY_DIR,
            place: this.copyPlace(r),
            workflow: await workflows.refFor(),
            name: r.name,
            source: this.codeSource(r, back?.source),
            source_format: this.codeFormat(r, back?.source),
            max_barcodes: back ? back.read.cap : r.maxBarcodes,
          },
          { onEvent: (e) => e.type === 'progress' && !!e.total && size > 0 && onLoad?.(Math.round((size * Math.min(e.done ?? 0, e.total)) / e.total), size) },
        );
      }
    } else {
      summary = await this.readSource(r, true, onLoad);
    }
    if (summary.name !== r.name) summary = await runtime.backend.call('dataset.rename', { name: r.name });
    if (r.adopting) {
      // the first read of a stored copy: the record learns what it holds, the copy its name
      const n = doneLen(summary.history);
      Object.assign(r, { adopting: false, openHistLen: summary.history.length, shape: [summary.n_obs, summary.n_vars], openShape: [summary.n_obs, summary.n_vars], copyHist: n, baseHist: n });
      if (back) this.takeSource(r, back, summary);
      this.annotate(r, { name: r.name, meta: { name: r.name, n_obs: summary.n_obs, n_vars: summary.n_vars, source: r.storedSource ?? null } });
    }
    // adopted from a kernel (after a reload or a reattach): its entry (the record the data carries), and its source back
    if (from === 'live' && !r.entry && !r.source) {
      const e = await records.claim(r);
      const got = e ? await this.sourceBack(r) : null;
      if (got) this.takeSource(r, got, summary);
    }
    if (summary.live_id !== undefined) Object.assign(r, { live: summary.live_id ?? null, lost: false });
    if (from === 'source') r.baseHist = doneLen(summary.history); // as its source holds it: clean
    dataset.adopt({ source: r.source, info: r.info, maxBarcodes: r.maxBarcodes, summary, openHistLen: r.openHistLen, openSecs: r.openSecs, openShape: r.openShape, openObs: r.openObs });
    this.currentId = r.id;
    this.lastId = null;
    this.loaderOpen = false;
    r.backing = 'ok';
    await this.prepare(r);
    // a dataset open: the workspace (from the start page: a row's Load, a kernel's dataset)
    if (ui.screen === 'picker') ui.screen = 'workspace';
    if (from === 'copy' && !this.noStore) this.seed(r); // a kernel has no restore points
    // the records: opened now; info edited on the Info tab while it was not open goes into the data
    const e = records.of(r);
    if (e) {
      records.entered(e.id);
      // the data carries its entry's lineage record (a copy of an older app, a duplicate, a source read again)
      void records.linked(r);
      // once this load's job is over (Edit Dataset Info is a step of its own)
      void records.applyEdits(e.id, (info) => this.restoreInfo(r.id, info));
    }
  }

  /** Read `r` from its source (staged first): Python's open dataset is replaced (a kernel adds it to its datasets in
   *  memory). `activate` false (a kernel): the dataset that was active stays active; the summary is the new one's, with
   *  its `live_id` and `bytes`. */
  private async readSource(r: DsRecord, activate: boolean, onLoad?: OnLoad): Promise<DatasetSummary> {
    if (!r.source) throw new Error(`${r.name} has no source`);
    const staged = await runtime.backend.call('dataset.stage', { source: plainSource(r.source) }, { onEvent: uploading(r.name, onLoad) });
    const quiet = { ...(activate ? {} : { activate: false }), ...choiceParams(r.expression ?? {}) };
    return r.lazy
      ? await runtime.backend.call('dataset.view', { staged, workflow: await workflows.refFor(), ...quiet })
      : await runtime.backend.call('dataset.open', { staged, max_barcodes: r.maxBarcodes, workflow: await workflows.refFor(), ...quiet });
  }

  /** The workspace on the current dataset: steps, results, tables, views; its plot as it was left. */
  /** Start over (state/startOver.svelte.ts): the current dataset was read from its source again. Its browser copy and
   *  last export no longer hold it (written again when it leaves, Modified until exported), and it starts as opened:
   *  steps, results, tables, plots and views from the new data. */
  async startedOver(): Promise<void> {
    const r = this.current;
    if (!r) return;
    this.historyReplaced();
    r.plot = null;
    r.shape = dataset.summary ? [dataset.summary.n_obs, dataset.summary.n_vars] : r.shape;
    await this.prepare(r, 'startover');
  }

  /** The current dataset's History was replaced (a start over, or one undone from History): its copy and last export
   *  no longer hold it. */
  historyReplaced() {
    const r = this.current;
    if (!r) return;
    r.savedHist = null;
    if (r.copy != null) r.copyHist = -1;
  }

  private async prepare(r: DsRecord, how: 'load' | 'startover' = 'load') {
    steps.reset(true);
    code.reset();
    results.reset();
    tables.reset();
    plots.reset();
    plotData.reset();
    views.reset();
    await steps.load();
    await views.load();
    if (r.plot) {
      plots.main = withScales(r.plot.main);
      plots.followData = r.plot.followData;
      plots.followColor = r.plot.followColor;
      plots.handEdited = r.plot.handEdited ?? false;
    } else plots.applyWorkflowPlot(workflows.active?.plot);
    ui.setViewOnly(!!dataset.lazy);
    await this.sessionHooks.entered(r, how);
  }

  /**
   * Switch to dataset `id`. From its browser copy: the job "Switching dataset" (no Cancel: the data changes hands), the
   * current one written to browser storage first when it changed ("Saving <name> to browser storage"). From its source
   * (`fromSource`, after the load ask; or no copy): that save, if any, as the switch job, then the job "Loading dataset"
   * with Cancel and Stop, both back to the dataset left ("Loading cancelled · back to X", "Loading stopped · back to
   * X"). Toast "Switched to <name>" (not when `quiet`: the caller says it). A source that isn't there any more asks
   * "Can't load pbmc-12k · the original file isn't available" instead of the error toast. `row`: a row's Load (the
   * start page, the Datasets page); with nothing open its progress and error show on the row (rowLoad, rowError, no
   * error toast), and Analyze follows.
   */
  async switchTo(id: string, fromSource: boolean, quiet = false, row = false) {
    const r = this.rec(id);
    if (!r || this.block || id === this.currentId) return;
    if (this.isLive(r)) {
      await this.activate(id, quiet);
      return;
    }
    const from = fromSource || r.copy == null ? 'source' : 'copy';
    if (from === 'source' && !r.source) return;
    this.closeMenu();
    const prev = this.current;
    // a row's Load with nothing open: the progress and an error on the row, then Analyze
    const onRow = row && !prev;
    if (onRow) {
      this.rowLoad = { id: r.id, done: null, total: from === 'copy' ? (r.copy ?? null) : null };
      this.rowError = null;
    }
    try {
      const loading = () => `Loading ${r.name} · ${gb(r.copy ?? r.bytes)}`;
      views.autosave();
      const save = !!prev && this.mustWrite(prev);
      const load = from === 'source';
      const beginLoad = () =>
        steps.beginDatasetJob({ kind: 'load', title: LOAD_TITLE, cancel: true, back: prev?.name ?? '', name: r.name, chip: DS_ACT_TEXT.loading(r.name) }, loading(), () => this.stopLoad(prev));
      let t =
        load && !save
          ? beginLoad()
          : steps.beginDatasetJob({ kind: 'switch', title: 'Switching dataset', cancel: false, name: r.name }, save ? `Saving ${prev!.name} to browser storage` : loading());
      const line = (s: string) => {
        if (steps.datasetJobIs(t)) steps.job.lastLine = s;
      };
      try {
        await this.leave(line);
      } catch (e) {
        steps.endDatasetJob();
        toasts.push('error', firstLine(toErrorInfo(e).message), { label: 'Open log', run: () => ui.openLog('errors') });
        return;
      }
      if (load && save) t = beginLoad(); // the dataset left is safe: loading can be cancelled or stopped now
      try {
        line(loading());
        await this.enter(r, from, (done, total, text) => {
          line(text ?? `Loading ${r.name} · ${bytesPair(done, total)}`);
          if (steps.datasetJobIs(t)) steps.job.progress = done / total;
          if (onRow && this.rowLoad?.id === r.id) this.rowLoad = { id: r.id, done, total };
        });
        if (!steps.datasetJobIs(t)) return;
        steps.endDatasetJob();
        if (onRow) ui.section = 'analyze'; // then Analyze (the start page's or the Datasets page's Load)
        log.event(`${prev ? 'Switched to' : 'Loaded'} ${r.name}`);
        // (a Resume's load says nothing on success: records.quiet)
        if (!quiet && !(r.entry && records.quiet.has(r.entry))) toasts.push('success', `${prev ? 'Switched to' : 'Loaded'} ${r.name}`);
      } catch (e) {
        const err = toErrorInfo(e);
        if (err.type === 'Stopped' || !steps.datasetJobIs(t)) return; // Stop brings back the dataset left (stopLoad)
        const cancelled = isInterrupt(err.type);
        const missing = cancelled ? null : this.noteMissing(r, err, from === 'copy' ? 'copy' : 'source');
        log.event(cancelled ? `${LOAD_TITLE} · ${r.name} · canceled` : `Switch to ${r.name} · failed · ${err.type}: ${firstLine(err.message)}`);
        steps.resumeDatasetJob();
        // the dataset left is no longer in Python: bring it back
        const back = this.backTo(prev, r);
        if (back) {
          try {
            line(`Loading ${back.name} · ${gb(back.copy ?? back.bytes)}`);
            await this.enter(back, this.fromOf(back));
          } catch (e2) {
            if (toErrorInfo(e2).type === 'Stopped' || !steps.datasetJobIs(t)) return;
            this.noteMissing(back, toErrorInfo(e2), back.copy != null ? 'copy' : 'source');
            steps.stale = true;
          }
        } else steps.stale = true;
        if (!steps.datasetJobIs(t)) return;
        steps.endDatasetJob();
        if (cancelled) toasts.push('info', `Loading canceled · ${back ? `back to ${back.name}` : 'nothing loaded'}`);
        else if (missing) this.loadError(r, missing.backing);
        else if (load && isGone(err) && this.list.includes(r)) this.dialog = { kind: 'gone', id: r.id };
        else if (onRow) this.rowError = { id: r.id, text: START_TEXT.cantLoad(r.name, firstLine(err.message) || err.type) };
        else toasts.push('error', `Can't load ${r.name} · ${firstLine(err.message) || err.type}`, { label: 'Open log', run: () => ui.openLog('errors') });
      }
    } finally {
      if (onRow && this.rowLoad?.id === r.id) this.rowLoad = null;
    }
  }

  /** The dataset to return to after a load from source stopped, was cancelled or failed: the one left, if it can load. */
  private backTo(prev: DsRecord | undefined, r?: DsRecord): DsRecord | undefined {
    return prev && prev.id !== r?.id && this.list.includes(prev) && !this.copyGone(prev) && (prev.copy != null || prev.source || this.isLive(prev)) ? prev : undefined;
  }

  /** Where a dataset comes back from: live in the kernel, its browser copy, else its source. */
  private fromOf(r: DsRecord): 'live' | 'copy' | 'source' {
    return this.isLive(r) ? 'live' : r.copy != null ? 'copy' : 'source';
  }

  /** Stop during "Loading dataset": Python restarts, then the dataset left loads again (its copy, else its source). */
  private async stopLoad(prev: DsRecord | undefined) {
    const back = this.backTo(prev);
    const fromCopy = back?.copy != null;
    steps.job = {
      ...steps.job,
      phase: 'restoring',
      progress: null,
      restore: { stop: true, kind: fromCopy ? 'snapshot' : 'replay', stage: 'boot', to: back?.name ?? '', replay: '' },
    };
    const st = steps.job.restore!;
    log.event(`${LOAD_TITLE} · stop requested · restarting Python`);
    this.read.clear();
    try {
      await runtime.restart();
      if (back) {
        st.stage = fromCopy ? 'snapshot' : 'reopen';
        await this.enter(back, fromCopy ? 'copy' : 'source');
      } else {
        this.currentId = null;
        steps.stale = true;
      }
      steps.endDatasetJob();
      toasts.push('warning', `Loading stopped · ${back ? `back to ${back.name}` : 'nothing loaded'}`);
    } catch (e) {
      const err = toErrorInfo(e);
      this.currentId = null;
      steps.stale = true;
      steps.endDatasetJob();
      const missing = back && this.noteMissing(back, err, fromCopy ? 'copy' : 'source');
      if (back && missing) this.loadError(back, missing.backing);
      else toasts.push('error', `Can't load ${back?.name ?? 'dataset'} · ${firstLine(err.message) || err.type}`, { label: 'Open log', run: () => ui.openLog('errors') });
    }
  }

  /** The loader's Back link: the dataset left for an open that failed loads again; else the current one is shown again. */
  back() {
    if (this.loaderFrom === 'datasets' && this.loaderOpen) {
      this.loaderOpen = false; // the Datasets page was under it
      return;
    }
    if (this.current) {
      this.loaderOpen = false;
      return;
    }
    const r = this.rec(this.lastId) ?? this.list[this.list.length - 1];
    if (!r || this.isParked(r)) return;
    this.loaderOpen = false;
    void this.switchTo(r.id, r.copy == null);
  }

  /** Open dataset… (the switcher's footer): the loader replaces Analyze; the current dataset stays until another one
   *  opens. `from` 'datasets' (the Datasets page): the loader shows over that page instead and what ends it without
   *  opening (Back, a canceled or failed open) stays there; a successful open goes to Analyze. */
  add(from: 'analyze' | 'datasets' = 'analyze') {
    if (this.block || viewerMode.on) return; // the viewer opens its own datasets only
    this.closeMenu();
    ui.closeCatalog();
    ui.closePeek();
    if (ui.screen !== 'workspace') {
      // nothing open: Analyze is the start page, the loader itself (docs/contracts/start-page.md)
      this.loaderFrom = 'analyze';
      ui.section = 'analyze';
      return;
    }
    this.loaderFrom = from;
    if (from === 'analyze') ui.section = 'analyze';
    this.loaderOpen = true;
  }

  // ---------------------------------------------------------------- open from the loader

  /**
   * The loader's size check Open (Open dataset… or no dataset; HANDOFF "Close and Open dataset…"): one job, "Opening
   * dataset". The current dataset (if any) is left first by the switch rule (written to browser storage when it
   * changed), then the staged file is read and becomes the current dataset; toast "Opened <name>". Cancel (Python
   * interrupt) and Stop go back to the dataset left ("Opening canceled · back to X"); a failed read goes back to it too
   * and shows the error in the size check (Try again, Choose another dataset). `view`: a Zarr, opened lazily. `toast`:
   * the success toast's text in place of "Opened <name>" (an example: "Opened example PBMC 3k").
   */
  async openFromLoader(o: { view: boolean; maxBarcodes: number | null; keepHvg: boolean; toast?: string }, memChecked = false): Promise<void> {
    const p = dataset.pending;
    if (!p) return;
    if (this.block) {
      toasts.push('error', `Can't open ${p.staged.name} · ${this.block}`);
      return;
    }
    const reuse = this.reusableFor(p.source);
    const name = (reuse && this.rec(reuse)?.name) || this.uniqueName(baseName(p.staged.name));
    // a kernel: the other datasets stay in its memory; not enough left asks to unload some first
    if (!memChecked && !o.view && this.askMemory(name, Math.max(0, (estimate(p.info, o.maxBarcodes).load_bytes ?? 0) - BASELINE), 'open', () => void this.openFromLoader(o, true))) return;
    const size = p.info.load_bytes ?? p.staged.bytes;
    const loading = () => `Loading ${name} · ${gb(size)}`;
    // a Jupyter kernel: its phases by their names in the size check ("Downloading to the kernel", "Reading on the kernel")
    const kernel = runtime.backend.kind === 'kernel';
    const reading = () => (kernel ? `Reading on the kernel · ${name} · ${gb(size)}` : loading());
    const prev = this.current;
    p.phase = 'reading'; // the size check steps aside for the job
    this.loaderOpen = false;
    views.autosave();
    const save = !!prev && this.mustWrite(prev);
    const beginLoad = () => steps.beginDatasetJob({ kind: 'load', title: OPEN_TITLE, cancel: true, back: prev?.name ?? '', name }, loading(), () => this.stopOpen(prev));
    let t = save ? steps.beginDatasetJob({ kind: 'switch', title: OPEN_TITLE, cancel: false, name }, `Saving ${prev!.name} to browser storage`) : beginLoad();
    const line = (s: string) => {
      if (steps.datasetJobIs(t)) steps.job.lastLine = s;
    };
    try {
      await this.leave(line);
    } catch (e) {
      steps.endDatasetJob();
      p.phase = 'check';
      this.loaderOpen = !!prev;
      toasts.push('error', firstLine(toErrorInfo(e).message), { label: 'Open log', run: () => ui.openLog('errors') });
      return;
    }
    if (save) t = beginLoad(); // the dataset left is safe: opening can be canceled or stopped now
    try {
      line(loading());
      if (o.view) await dataset.openView(await workflows.refFor());
      else
        await dataset.openPending(o.maxBarcodes, await workflows.refFor(), (dl) =>
          line(dl ? (kernel ? `Downloading to the kernel · ${dl.total ? sizePair(dl.done, dl.total) : fmtSize(dl.done)}` : loading()) : reading()),
        );
      if (!steps.datasetJobIs(t)) return;
      await this.opened(reuse);
      const r = this.current!;
      await this.prepare(r);
      if (o.keepHvg) await steps.keepOnlyHvgs();
      dataset.pending = null;
      ui.section = 'analyze'; // a successful open goes to Analyze, wherever the loader was opened from
      this.loaderFrom = 'analyze';
      steps.endDatasetJob();
      log.event(`Opened ${r.name}`);
      toasts.push('success', o.toast ?? `Opened ${r.name}`);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped' || !steps.datasetJobIs(t)) return; // Stop brings back the dataset left (stopOpen)
      const cancelled = isInterrupt(err.type);
      log.event(cancelled ? `${OPEN_TITLE} · ${name} · canceled` : `Open ${name} · failed · ${err.type}: ${firstLine(err.message)}`);
      steps.resumeDatasetJob();
      // the dataset left is no longer in Python: bring it back
      const back = this.backTo(prev);
      if (back) {
        try {
          line(`Loading ${back.name} · ${gb(back.copy ?? back.bytes)}`);
          await this.enter(back, this.fromOf(back));
        } catch (e2) {
          if (toErrorInfo(e2).type === 'Stopped' || !steps.datasetJobIs(t)) return;
          this.noteMissing(back, toErrorInfo(e2), back.copy != null ? 'copy' : 'source');
          steps.stale = true;
        }
      } else steps.stale = true;
      if (!steps.datasetJobIs(t)) return;
      steps.endDatasetJob();
      if (cancelled) {
        dataset.pending = null;
        toasts.push('info', `Opening canceled · ${back ? `back to ${back.name}` : 'nothing loaded'}`);
      } else {
        // the error shows in the size check, over the loader
        dataset.pending = p;
        Object.assign(p, { phase: 'error', error: err });
        this.loaderOpen = !!back;
      }
    }
  }

  /** Stop during "Opening dataset": Python restarts, then the dataset left loads again (its copy, else its source). */
  private async stopOpen(prev: DsRecord | undefined) {
    await this.stopLoad(prev);
    dataset.pending = null; // the staged file went with Python
  }

  // ---------------------------------------------------------------- leave without a dataset

  /**
   * Nothing open once the work is over (Unload or Close of the last dataset, Remove, a kernel change, a load that
   * failed): the start page, the rail on, the page in view kept (History & tables needs a dataset: Analyze). The app's
   * root calls it whenever these change (docs/contracts/start-page.md). True when it moved there.
   */
  toStartPage(): boolean {
    if (ui.screen !== 'workspace' || viewerMode.on || !this.none) return false;
    if (dataset.pending || dataset.opening || steps.busy || steps.job.dataset || steps.job.phase === 'restoring') return false;
    this.loaderOpen = false;
    this.loaderFrom = 'analyze';
    if (ui.section === 'data') ui.section = 'analyze';
    ui.screen = 'picker';
    return true;
  }

  /** The backend switch without the dataset (backendSwitch "bare"): the current one closes at once, nothing written.
   *  Its browser copy is cleared: one with a source turns Not loaded, one without (a merge) leaves the list. */
  async discard(id: string): Promise<void> {
    this.dialog = null;
    const r = this.rec(id);
    if (!r || id !== this.currentId || this.block) return;
    const hadCopy = r.copy != null;
    const at = this.copyPlace(r);
    steps.dropBefore(id); // its History before a start over goes with it
    if (r.source) {
      this.toNotLoaded(r);
      this.lastId = r.id;
    } else {
      this.list = this.list.filter((d) => d.id !== id);
      this.lastId = null;
    }
    this.currentId = null;
    await this.toNone();
    if (hadCopy) await this.deleteCopy(copyId(r), at, true);
    log.event(`Unloaded ${r.name}`);
  }

  /**
   * The clean "no dataset open" state: Python's dataset is freed, the workspace stores are reset, Analyze shows the
   * loader, the top bar reads "No dataset". Unload and Remove of the current dataset land here (then switch to the next
   * loaded one, if any); the dataset left is the caller's business. Keeps a running dataset job (the caller ends it).
   * `stay`: the page in view stays (the Datasets page, Settings), else Analyze.
   */
  async toNone(stay = false): Promise<void> {
    steps.dropBefore(this.currentId); // closed: its History before a start over goes
    this.currentId = null;
    this.loaderOpen = false;
    this.closeMenu();
    ui.closeCatalog();
    ui.closePeek();
    await runtime.backend.call('dataset.close', {}).catch(() => {});
    dataset.close();
    steps.reset(true);
    code.reset();
    results.reset();
    tables.reset();
    plots.reset();
    plotData.reset();
    views.reset();
    ui.setViewOnly(false);
    if (!stay || ui.section === 'data') ui.section = 'analyze';
  }

  // ---------------------------------------------------------------- rename, export, save

  startRename(id: string) {
    const r = this.rec(id);
    if (!r) return;
    this.rename = { id, text: r.name };
  }

  /** Enter or ✓: a valid, changed name is saved; an unchanged one just closes; an invalid one stays with its error. */
  async commitRename() {
    const rn = this.rename;
    const r = rn && this.rec(rn.id);
    if (!rn || !r) return;
    const t = rn.text.trim();
    if (t === r.name) {
      this.rename = null;
      return;
    }
    if (nameError(t, this.list, r.id)) return;
    this.rename = null;
    r.name = t;
    records.renamed(r);
    if (r.copy != null) this.annotate(r, { name: t });
    if (r.id === this.currentId && !steps.busy) {
      try {
        dataset.summary = await runtime.backend.call('dataset.rename', { name: t });
      } catch {
        /* the record has the name; the next summary may not */
      }
    }
  }

  /** Export… (.h5ad): the current dataset as the export job; a dataset in browser storage as the same job on its copy,
   *  gzip-compressed by Python like every export (the open dataset stays in memory alone). */
  async exportRow(id: string) {
    const r = this.rec(id);
    if (!r) return;
    if (id !== this.currentId && this.isLive(r) && !(await this.activate(id))) return;
    if (id === this.currentId) {
      this.closeMenu();
      void steps.exportH5ad();
      return;
    }
    const copy = this.copyOf(id);
    if (!copy || this.block || steps.exportCopyBlock) return;
    this.closeMenu();
    await steps.exportH5ad(copy);
  }

  /** A dataset's browser copy as an export takes it (not the current one: it's in memory); done marks it Saved. */
  copyOf(id: string): H5adCopy | null {
    const r = this.rec(id);
    if (!r || id === this.currentId || r.copy == null || this.copyGone(r)) return null;
    const hist = r.copyHist;
    return {
      id: copyId(r),
      dir: COPY_DIR,
      place: this.copyPlace(r),
      name: r.name,
      done: () => {
        r.savedHist = hist;
        r.savedAt = Date.now();
        if (r.edit === 'Modified') r.edit = 'Saved';
      },
    };
  }

  /** The current dataset was exported: Saved. */
  private markSaved(file?: string) {
    const r = this.current;
    if (r) Object.assign(r, { savedHist: doneLen(dataset.summary?.history), savedAt: Date.now() });
    // the records: the same name updates its entry; a new name is a new entry made from it
    if (r) void records.saved(r, file, (name) => void this.setName(r.id, name));
    // the kernel keeps it too: another tab's Running kernels reads it as saved
    if (r && this.noStore) void runtime.backend.call('dataset.mark_saved', {}).catch(() => {});
  }

  /**
   * A dataset without a source (a merge, one adopted from a kernel) was saved where it can be read again (S3, the
   * Jupyter server; a download can't be): the saved file is its source now, holding its History as saved, so Unload
   * keeps it listed as Not loaded and it reloads clean from there. Call after the export hooks (Saved). A dataset with a
   * source keeps its own.
   */
  savedAs(id: string, src: DatasetSource) {
    const r = this.rec(id);
    if (!r || r.source) return;
    const cur = id === this.currentId;
    const done = r.savedHist ?? (cur ? doneLen(dataset.summary?.history) : r.copyHist);
    Object.assign(r, { source: src, info: null, lazy: false, sha256: undefined, openSecs: null, baseHist: done });
    if (cur) {
      r.openHistLen = dataset.summary?.history.length ?? r.openHistLen;
      dataset.source = src;
    }
    if (r.copy != null) this.annotate(r, { source: this.copyMeta(r).source });
    log.event(`${r.name} · its source is ${sourceName(src)}`);
  }

  // ---------------------------------------------------------------- unload, remove

  /** Why Unload is off for `r` ('' = on): Not loaded already, kept in a kernel left, the current one while a step runs. */
  unloadBlock(r: DsRecord): string {
    if (r.id === this.currentId) return this.block;
    if (this.isParked(r)) return KC_NA;
    if (!this.isOpen(r)) return DS_ACT_TEXT.alreadyUnloaded;
    return '';
  }

  /** Open: in memory (the current one; live in a kernel). A browser copy alone is Stored, not open. */
  isOpen(r: DsRecord): boolean {
    return r.id === this.currentId || this.isLive(r);
  }

  /** Why Remove is off for `r` ('' = on): the current one while a step runs. */
  removeBlock(r: DsRecord): string {
    return r.id === this.currentId ? this.block : '';
  }

  /** The rows of `ids` an action takes, in list order. */
  private rows(ids: string[], off: (r: DsRecord) => string): DsRecord[] {
    return this.list.filter((d) => ids.includes(d.id) && !off(d));
  }

  /** The next loaded dataset after `from` (list order, around the end), not one of `skip`: the current one after an
   *  Unload or a Remove of it. */
  private nextLoaded(from: DsRecord, skip: string[]): DsRecord | undefined {
    const at = this.list.indexOf(from);
    const order = [...this.list.slice(at + 1), ...this.list.slice(0, Math.max(0, at))];
    return order.find((d) => !skip.includes(d.id) && d.id !== from.id && this.isOpen(d));
  }

  /** Not loaded: nothing stored, nothing in memory; it reloads from its source (History from there). */
  private toNotLoaded(r: DsRecord) {
    Object.assign(r, { copy: null, copyHist: 0, savedHist: null, edit: '' as EditState, plot: null, live: null, lost: false, backing: 'ok' as Backing });
  }

  /** Unloaded (docs/contracts/datasets-page.md): out of memory; its last saved browser copy stays (Stored), else it
   *  reloads from its source, else it is a record only. Unsaved changes are gone: it is as its copy holds it. */
  private toUnloaded(r: DsRecord) {
    Object.assign(r, { savedHist: null, edit: '' as EditState, live: null, lost: false, backing: 'ok' as Backing, baseHist: r.copy != null ? r.copyHist : r.baseHist });
  }

  /**
   * Unload (the Datasets page, Settings › Memory; one or several): the stored copy goes (browser storage, or the kernel's
   * memory; the current one's memory), unsaved changes with it; it reloads from its source. One without a source leaves
   * the list. Unsaved changes or no source ask first (Cancel / Save… / Unload); else at once (its promise; null: asked
   * or nothing to unload).
   */
  unload(ids: string | string[]): Promise<void> | null {
    const rows = this.rows(typeof ids === 'string' ? [ids] : ids, (d) => this.unloadBlock(d));
    if (!rows.length) return null;
    this.closeMenu();
    // a dataset with no browser copy gets one (nothing is lost); changes since a copy are
    if (rows.some((d) => this.editOf(d) === 'Modified' && !this.copiedOnUnload(d))) {
      this.dialog = { kind: 'unload', ids: rows.map((d) => d.id) };
      return null;
    }
    return this.doUnload(rows.map((d) => d.id));
  }

  /**
   * Unload confirmed (or asked for none): the others first, then the current one (its memory freed; the next loaded
   * dataset becomes current, else the empty state). Toast "Unloaded pbmc-12k · 1.4 GB freed" (" · switched to Bladder"),
   * "Unloaded merged-1 · removed from the list", "Unloaded 3 datasets · 2.1 GB freed".
   */
  async doUnload(ids?: string[]): Promise<void> {
    const d = this.dialog;
    this.dialog = null;
    const rows = this.rows(ids ?? (d?.kind === 'unload' ? d.ids : []), (x) => this.unloadBlock(x));
    if (!rows.length) return;
    const cur = rows.find((x) => x.id === this.currentId);
    const next = cur ? this.nextLoaded(cur, rows.map((x) => x.id)) : undefined;
    const others = rows.filter((x) => x !== cur);
    let freed = 0;
    try {
      // a kernel's memory frees; browser copies stay (Stored)
      const live = others.filter((x) => this.isLive(x));
      if (live.length) freed += await this.unloadLive(live);
    } catch (e) {
      if (toErrorInfo(e).type !== 'NotSaved') toasts.push('error', `Can't unload · ${firstLine(toErrorInfo(e).message)}`);
      return;
    }
    if (cur) {
      views.autosave();
      // Unload keeps the last browser copy (Stored); one with none is written first
      if (this.copiedOnUnload(cur)) {
        try {
          await this.writeCopy(cur);
        } catch (e) {
          if (toErrorInfo(e).type !== 'NotSaved') toasts.push('error', `Can't unload · ${firstLine(toErrorInfo(e).message)}`);
          return;
        }
      }
      await this.measure(cur);
      freed += cur.bytes;
      // what the page shows of it while not open
      await this.capture(cur);
      steps.dropBefore(cur.id);
      await this.toNone(true);
      this.lastId = null;
    }
    for (const x of rows) {
      this.toUnloaded(x);
      log.event(`Unloaded ${x.name}`);
    }
    let text = rows.length > 1 ? DS_ACT_TEXT.unloadedN(rows.length, freed) : DS_ACT_TEXT.unloaded(rows[0].name, freed);
    if (next) {
      await this.switchTo(next.id, false, true);
      if (this.currentId === next.id) text += DS_ACT_TEXT.switched(next.name);
    }
    toasts.push('info', text);
  }

  /** Unload writes `r`'s browser copy first: the current one, with none yet, where browser storage is used. */
  private copiedOnUnload(r: DsRecord): boolean {
    return r.id === this.currentId && r.copy == null && !this.noStore && !dataset.lazy && !dataset.rolesPending && !this.readOnly;
  }

  /** Remove (one or several): always asks. */
  remove(ids: string | string[]) {
    const rows = this.rows(typeof ids === 'string' ? [ids] : ids, (d) => this.removeBlock(d));
    if (!rows.length) return;
    this.closeMenu();
    this.dialog = { kind: 'remove', ids: rows.map((d) => d.id) };
  }

  /**
   * Remove confirmed (or the source-gone ask's Remove): the rows leave the list with their History and restore points
   * (browser copies deleted, kernel memory freed); the files are not touched. The current one: the next loaded dataset
   * becomes current, else the empty state. Toast "Removed pbmc-12k" (" · switched to Bladder"), "Removed 3 datasets".
   * No Undo.
   */
  async doRemove(ids?: string[]): Promise<void> {
    const d = this.dialog;
    this.dialog = null;
    const want = ids ?? (d?.kind === 'remove' ? d.ids : d?.kind === 'gone' ? [d.id] : []);
    const rows = this.rows(want, (x) => this.removeBlock(x));
    if (!rows.length) return;
    const cur = rows.find((x) => x.id === this.currentId);
    const next = cur ? this.nextLoaded(cur, rows.map((x) => x.id)) : undefined;
    const live = this.noStore ? rows.filter((x) => x !== cur).map((x) => this.liveOf(x)).filter((x): x is string => !!x) : [];
    if (cur) views.autosave();
    this.list = this.list.filter((x) => !rows.includes(x));
    for (const x of rows) {
      steps.dropBefore(x.id); // its History before a start over goes with it
      if (x.copy != null) void this.deleteCopy(copyId(x), this.copyPlace(x), true);
      if (x.entry) records.remove(x.entry);
      log.event(`Removed ${x.name}`);
    }
    if (live.length) void runtime.backend.call('dataset.unload', { ids: live }).catch(() => {});
    if (cur) {
      await this.toNone(true);
      this.lastId = null;
    }
    let text = rows.length > 1 ? DS_ACT_TEXT.removedN(rows.length) : DS_ACT_TEXT.removed(rows[0].name);
    if (next) {
      await this.switchTo(next.id, false, true);
      if (this.currentId === next.id) text += DS_ACT_TEXT.switched(next.name);
    }
    toasts.push('info', text);
  }

  /** The ask's Save…: the Save dialog on that dataset (a live one becomes current first); the ask closes. */
  async saveFromAsk(id: string) {
    this.dialog = null;
    await this.openExport(id);
  }

  /** The ask on screen (DatasetDialog): Unload's and Remove's variants, the source-gone ask. */
  get askView(): DsAskView | null {
    const d = this.dialog;
    if (!d) return null;
    const T = DS_ACT_TEXT;
    if (d.kind === 'gone') {
      const r = this.rec(d.id);
      if (!r) return null;
      const [title, ...rest] = T.gone(r.name).split(' · ');
      return { kind: 'gone', title, line: rest.join(' · '), note: '', save: null };
    }
    if (d.kind === 'differs') {
      const [title, line] = BACKING_TEXT.differs.split(' · ');
      return { kind: 'differs', title, line, note: '', save: null };
    }
    if (d.kind === 'delete-copy') {
      const B = BROWSER_TEXT;
      const folder = d.copy.place === 'folder';
      const used = this.sessionOf(d.copy.id, folder ? 'folder' : 'browser');
      const line = [B.freed(placeSize(d.copy.bytes)), ...(used ? [B.loses(used.name)] : [])].join(' · ');
      const name = d.copy.name ?? B.unnamed;
      return { kind: 'delete-copy', title: folder ? PLACE_TEXT.deleteStoredTitle(name) : B.deleteTitle(name), line, note: '', save: null };
    }
    const rows = this.list.filter((x) => d.ids.includes(x.id));
    if (!rows.length) return null;
    const unsaved = (x: DsRecord) => this.editOf(x) === 'Modified';
    if (rows.length === 1) {
      const r = rows[0];
      if (d.kind === 'unload') {
        return { kind: 'unload', title: T.unloadTitle(r.name), line: T.lostAll, note: '', save: r.id };
      }
      const kids = this.kids(r.id).map((k) => k.name);
      return {
        kind: 'remove',
        title: T.removeTitle(r.name),
        line: unsaved(r) ? `${T.removeLine} · ${T.lost}` : T.removeLine,
        note: kids.length ? T.kids(kids) : '',
        save: unsaved(r) ? r.id : null,
      };
    }
    if (d.kind === 'remove') return { kind: 'remove', title: T.removeTitleN(rows.length), line: T.removeLineN, note: '', save: null };
    // several to unload: only the clauses that apply
    // (nothing leaves the list: an unloaded dataset stays as its browser copy or its record)
    const u = rows.filter((x) => unsaved(x)).length;
    const parts = u ? [T.unsavedN(u), T.theyreLost] : [];
    return { kind: 'unload', title: T.unloadTitleN(rows.length), line: parts.join(' · '), note: '', save: null };
  }

  /** Datasets merged from `id` (the app's record of each merge, never the label values). */
  kids(id: string): DsRecord[] {
    return this.list.filter((d) => d.parents?.some((p) => p.id === id));
  }

  /** "Merged from pbmc-12k, Bladder" (a merged dataset's tooltip): its parents' names now, else as merged. */
  mergedFrom(r: DsRecord | undefined): string {
    if (!r?.parents) return '';
    return `Merged from ${r.parents.map((p) => this.rec(p.id)?.name ?? p.name).join(', ')}`;
  }

  // ---------------------------------------------------------------- duplicate (the Datasets page)

  /** Why Duplicate is off for `r` ('' = on). The copy needs the data: in memory (the current one, or live in a kernel)
   *  or in browser storage; a dataset in view only, or Not loaded, can't. */
  dupBlock(r: DsRecord): string {
    if (this.block) return this.block;
    if (this.isParked(r)) return LIVE_TEXT.parkedTip;
    if (r.id === this.currentId) return dataset.lazy || dataset.rolesPending ? DS_TEXT.dupViewOnly : '';
    if (this.noStore) return this.isLive(r) ? (r.lazy ? DS_TEXT.dupViewOnly : '') : DS_TEXT.dupNotLoaded;
    return r.copy != null && !this.copyGone(r) ? '' : DS_TEXT.dupNotLoaded;
  }

  /**
   * Duplicate (docs/contracts/datasets-files-pages.md §1): "pbmc-12k copy", its data and History (they travel in the
   * data), a new row after it; the current dataset stays current. A kernel deep-copies it in memory under a new live id
   * (dataset.duplicate); the browser holds one dataset at a time, so the copy goes to browser storage: the current
   * dataset written there (snapshot.save), another one's browser copy copied (snapshot.copy). Its restore point is its
   * browser copy, as for any dataset switched to (the backend keeps one restore point, the current dataset's). The job
   * "Duplicating dataset" (no Cancel). Toast "Duplicated as pbmc-12k copy". Returns the new record, null when nothing
   * was made.
   */
  async duplicate(id: string, quiet = false): Promise<DsRecord | null> {
    const r = this.rec(id);
    if (!r || this.dupBlock(r)) return null;
    this.closeMenu();
    // against the records too: an earlier copy not in this session (after a reload) keeps its name
    const name = copyName(r.name, [...this.list.map((d) => d.name), ...records.list.map((e) => e.name)]);
    const cur = r.id === this.currentId;
    if (cur) await this.measure(r);
    const t = steps.beginDatasetJob({ kind: 'switch', title: 'Duplicating dataset', cancel: false, name }, DS_TEXT.duplicating(r.name));
    const nid = `d${++this.seq}`;
    const s = dataset.summary;
    const plot: PlotState | null = cur ? { main: $state.snapshot(plots.main) as PlotControls, followData: plots.followData, followColor: plots.followColor, handEdited: plots.handEdited } : r.plot ? ($state.snapshot(r.plot) as PlotState) : null;
    const copy: DsRecord = {
      ...($state.snapshot(r) as DsRecord),
      id: nid,
      name,
      shape: this.shapeOf(r),
      copy: null,
      copyHist: 0,
      savedHist: null,
      savedAt: null,
      edit: this.editOf(r) === 'Modified' ? 'Modified' : '',
      plot,
      live: null,
      lost: false,
      backing: 'ok',
      copyKey: undefined,
      openedAt: Date.now(),
      hist: cur ? doneLen(s?.history) : r.hist,
      recent: cur ? ($state.snapshot(s?.history ?? []).slice(-3) as HistoryEntry[]) : r.recent,
      geneInfo: cur ? latestByGenome($state.snapshot(s?.history ?? []) as HistoryEntry[]) : r.geneInfo,
      guessed: cur ? [...datasetOrg.genomes] : r.guessed,
    };
    try {
      if (this.noStore) {
        const res = await runtime.backend.call('dataset.duplicate', { name, id: this.liveOf(r), workflow: await workflows.refFor() });
        Object.assign(copy, { live: res.id, bytes: res.bytes || r.bytes });
      } else if (cur) {
        const place = storagePlace.active;
        await this.allowSave(place);
        this.writes++;
        const info = await runtime.backend.call('snapshot.save', { id: copyId(copy), dir: COPY_DIR, meta: this.copyMeta(r, name), place });
        Object.assign(copy, { copy: info.bytes, copyHist: doneLen(s?.history), copyAt: place });
        void storagePersist.afterSave();
      } else {
        const place = storagePlace.active;
        const from = this.copyPlace(r);
        await this.allowSave(place);
        if (from === 'folder' && place !== 'folder') await this.allowSave(from);
        this.writes++;
        const info = await runtime.backend.call('snapshot.copy', { from: copyId(r), to: copyId(copy), dir: COPY_DIR, meta: this.copyMeta(r, name), from_place: from, place });
        Object.assign(copy, { copy: info.bytes, copyHist: r.copyHist, copyAt: place });
        void storagePersist.afterSave();
      }
    } catch (e) {
      if (steps.datasetJobIs(t)) steps.endDatasetJob();
      const err = toErrorInfo(e);
      const missing = !cur && !this.noStore ? this.noteMissing(r, err, 'copy') : null;
      if (missing) toasts.push('error', DS_TEXT.cantDuplicate(r.name, 'its stored copy is gone'), this.wayOut(r, missing.backing));
      else if (err.type !== 'Stopped' && err.type !== 'NotSaved') toasts.push('error', DS_TEXT.cantDuplicate(r.name, firstLine(err.message) || err.type), { label: 'Open log', run: () => ui.openLog('errors') });
      return null;
    }
    // the dataset History & tables shows before a start over goes with it too
    steps.copyBefore(r.id, nid);
    const at = this.list.findIndex((d) => d.id === r.id);
    this.writes++; // the list gets the new copy now: a check under way doesn't know it
    const l = [...this.list];
    l.splice(at < 0 ? l.length : at + 1, 0, copy);
    this.list = l;
    // its entry (with the browser copy) before the storage read that `stored` starts
    const made = this.rec(nid);
    if (made) records.duplicated(r, made, made.copy != null ? copyId(made) : null);
    this.stored++;
    if (steps.datasetJobIs(t)) steps.endDatasetJob();
    log.event(`Duplicated ${r.name} as ${name}`);
    if (!quiet) toasts.push('success', DS_TEXT.duplicated(name));
    return made ?? null;
  }

  /** Open a copy (a session open in another tab, state/sessions.svelte.ts): `orig` leaves this tab's list for its
   *  duplicate `made`. The current one's duplicate was written from memory just now: it becomes the current dataset
   *  as it is (nothing reloads), named as the copy, carrying the copy's entry record. */
  async takeCopy(orig: DsRecord, made: DsRecord): Promise<void> {
    if (orig.id === this.currentId) {
      this.currentId = made.id;
      if (!steps.busy) {
        try {
          dataset.summary = await runtime.backend.call('dataset.rename', { name: made.name });
        } catch {
          /* the record has the name */
        }
      }
      this.seed(made);
      void records.linked(made);
    }
    this.list = this.list.filter((d) => d.id !== orig.id);
  }

  // ---------------------------------------------------------------- merge

  get mergeBlock(): string {
    return this.list.length < 2 ? 'Needs 2 datasets' : this.block;
  }

  /** Merge datasets…: the current dataset and those in browser storage (a kernel: those in its memory) are checked (else
   *  the first two); `ids` (the Datasets page's checked rows): those (Not loaded ones are read by the preview). */
  openMerge(ids?: string[]) {
    if (this.mergeBlock) return;
    this.closeMenu();
    const ready = ids ? this.list.filter((d) => ids.includes(d.id)) : this.list.filter((d) => d.id === this.currentId || (this.noStore ? this.isLive(d) : d.copy != null && !this.copyGone(d)));
    const sel: Record<string, boolean> = {};
    for (const d of ready.length >= 2 || ids ? ready : this.list.slice(0, 2)) sel[d.id] = true;
    const vals: Record<string, string> = {};
    for (const d of this.list) vals[d.id] = d.name;
    this.merge = { sel, vals, label: 'sample', join: 'inner', equal: false, name: 'merged', preview: null, mem: null, previewKey: '', busy: '', error: '', lowMedian: null };
  }

  /** Cancel or close: the inputs read for the preview are freed. */
  closeMerge() {
    this.merge = null;
    if (this.read.size) void this.release([]);
  }

  private async release(keep: string[]) {
    try {
      const res = await runtime.backend.call('merge.release', { keep });
      this.read = new Set(res.kept);
    } catch {
      this.read.clear();
    }
  }

  /** Change a choice: the preview is dropped (previewKey no longer matches). */
  setMerge(patch: Partial<Pick<MergeForm, 'sel' | 'vals' | 'label' | 'join' | 'equal' | 'name'>>) {
    if (this.merge) Object.assign(this.merge, patch, { error: '', fix: null });
  }

  /** The checked datasets, in list order. */
  mergeRecs(m = this.merge): DsRecord[] {
    return m ? this.list.filter((d) => m.sel[d.id]) : [];
  }

  /** What changes the preview: the inputs, their values and the options. */
  private formKey(m: MergeForm): string {
    const recs = this.mergeRecs(m);
    return JSON.stringify([recs.map((d) => [d.id, (m.vals[d.id] ?? d.name).trim()]), m.label.trim(), m.join, m.equal, m.name.trim()]);
  }

  /** Errors under the form (LayoutB mgState): too few, values, label, name. */
  mergeCheck(m = this.merge) {
    const recs = this.mergeRecs(m);
    const vals = recs.map((d) => (m?.vals[d.id] ?? d.name).trim());
    const empty = vals.some((v) => !v);
    const dup = new Set(vals.filter(Boolean)).size < vals.filter(Boolean).length;
    const label = (m?.label ?? '').trim();
    const nameErr = m ? nameError(m.name, this.list) : '';
    return { recs, vals, empty, dup, few: recs.length < 2, labelErr: label ? '' : 'Name required', nameErr, canPreview: recs.length >= 2 && !!label && !dup && !empty };
  }

  /** The preview shown: made for the choices as they are now. */
  get mergeShown(): { preview: MergePreview | null; mem: { need: number; free: number; warn: boolean } | null } | null {
    const m = this.merge;
    if (!m || !m.previewKey || m.previewKey !== this.formKey(m)) return null;
    return { preview: m.preview, mem: m.mem };
  }

  get canCreate(): boolean {
    const m = this.merge;
    const shown = this.mergeShown;
    const c = this.mergeCheck();
    if (!m || !shown?.preview || !c.canPreview || c.nameErr || m.busy || this.block) return false;
    return !(shown.mem && shown.mem.need > shown.mem.free) && shown.preview.errors.length === 0;
  }

  /** Equalize depth's hint number: the lowest median counts of the last preview of these inputs. */
  get lowMedian(): number | null {
    const m = this.merge;
    if (!m?.lowMedian) return null;
    return m.lowMedian.key === JSON.stringify(this.mergeRecs(m).map((d) => d.id)) ? m.lowMedian.value : null;
  }

  private inputs(m: MergeForm): MergeInput[] {
    // a dataset live in the kernel goes by its live id: read where it is
    const key = (d: DsRecord) => (d.id === this.currentId ? 'current' : this.isLive(d) ? this.liveOf(d)! : d.id);
    return this.mergeRecs(m).map((d) => ({ key: key(d), value: (m.vals[d.id] ?? d.name).trim(), name: d.name }));
  }

  /** Preview: the memory check first (all inputs in memory together); then the inputs not in memory are read (their
   *  browser copy, else their source) and sclab's merge preview runs. */
  async previewMerge(memChecked = false) {
    const m = this.merge;
    const c = this.mergeCheck();
    if (!m || !c.canPreview || m.busy || this.block) return;
    const key = this.formKey(m);
    const recs = c.recs;
    const cur = this.current;
    if (cur && recs.includes(cur)) await this.measure(cur);
    const bytes = recs.reduce((a, d) => a + d.bytes, 0);
    // a kernel: inputs live there already count once, and the free memory is what the live datasets leave
    const mem = this.noStore
      ? mergeMemory(bytes, m.join, recs.filter((d) => this.isLive(d)).reduce((a, d) => a + d.bytes, 0), this.kernelFree())
      : mergeMemory(bytes, m.join);
    Object.assign(m, { error: '', fix: null });
    const ids = recs.map((d) => d.id);
    if (mem.tooBig && !memChecked && this.askMemory(m.name.trim() || 'merged', mem.need, 'preview', () => void this.previewMerge(true), ids)) return;
    if (mem.tooBig) {
      Object.assign(m, { preview: null, mem: { need: mem.need, free: mem.free, warn: mem.warn }, previewKey: key });
      return;
    }
    try {
      // every input to read is there, before anything is read
      m.busy = 'Previewing';
      for (const d of recs) {
        if (d.id === this.currentId || this.read.has(d.id) || this.isLive(d) || this.isParked(d)) continue;
        const state = await this.checkOne(d);
        if (this.merge !== m) return;
        if (state !== 'ok') {
          this.mergeGone(m, d, state);
          return;
        }
      }
      const keep = recs.filter((d) => d.id !== this.currentId).map((d) => d.id);
      await this.release(keep);
      for (const d of recs) {
        if (d.id === this.currentId || this.read.has(d.id) || this.isLive(d)) continue;
        if (this.isParked(d)) throw new Error(`${d.name} · ${LIVE_TEXT.parkedTip}`);
        if (d.copy == null && !d.source) throw new Error(`Can't load ${d.name} · not in browser storage`);
        m.busy = `Reading ${d.name}`;
        const from = d.copy != null ? 'copy' : 'source';
        try {
          await runtime.backend.call('merge.stage', {
            key: d.id,
            name: d.name,
            ...(d.copy != null ? { snapshot: copyId(d), snapshot_place: this.copyPlace(d) } : { source: plainSource(d.source!), max_barcodes: d.maxBarcodes }),
          });
        } catch (e) {
          const missing = this.noteMissing(d, toErrorInfo(e), from, 'merge');
          if (!missing) throw e;
          if (this.merge === m) this.mergeGone(m, d, missing.backing);
          return;
        }
        d.backing = 'ok';
        this.read.add(d.id);
      }
      m.busy = 'Previewing';
      const pv = await runtime.backend.call('merge.preview', { inputs: this.inputs(m), join: m.join, label: m.label.trim(), equalize_depth: m.equal });
      if (this.merge !== m) return;
      Object.assign(m, { preview: pv, mem: { need: mem.need, free: mem.free, warn: mem.warn }, previewKey: key, busy: '' });
      m.lowMedian = { key: JSON.stringify(recs.map((d) => d.id)), value: pv.min_median_counts };
    } catch (e) {
      if (this.merge !== m) return;
      Object.assign(m, { busy: '', preview: null, previewKey: '', error: firstLine(toErrorInfo(e).message) || 'Preview failed' });
    }
  }

  /** "Can't merge · pbmc's stored copy is gone" · "… source file isn't found": no preview, the form as it was. */
  private mergeGone(m: MergeForm, d: DsRecord, state: Backing) {
    const error = state === 'copy-lost' ? BACKING_TEXT.mergeCopy(d.name) : BACKING_TEXT.mergeSource(d.name);
    Object.assign(m, { busy: '', preview: null, previewKey: '', error, fix: d.id });
    log.event(error);
  }

  /** The merge error's button. "Open source again" reads the input from its source for this merge (the current dataset
   *  stays) and previews again; "Locate file…" too, once located; "Open…" closes the dialog for the loader. */
  get mergeFix(): { label: string; run: () => void } | null {
    const m = this.merge;
    const r = m?.fix ? this.rec(m.fix) : undefined;
    if (!m || !r || !r.backing || r.backing === 'ok') return null;
    const again = () => void this.previewMerge();
    if (r.backing === 'copy-lost' && r.source)
      return {
        label: BACKING_TEXT.openSource,
        run: () => {
          this.toNotLoaded(r);
          again();
        },
      };
    if (r.backing === 'source-missing' && r.source?.kind === 'file') return { label: BACKING_TEXT.locate, run: () => void this.locate(r.id, again) };
    return {
      label: BACKING_TEXT.open,
      run: () => {
        this.closeMerge();
        this.add(this.pickFrom);
      },
    };
  }

  /**
   * Create: the job "Merging datasets" (line "pbmc-12k + Bladder"). The current dataset is written to browser storage
   * first when it must be (it leaves memory: the merged dataset takes its place). Then sclab merges; the merged dataset
   * becomes current, colored by the label column. Toast "Created merged · 16,046 × 17,402". Cancel or Stop: nothing
   * written, the current dataset stays.
   */
  async createMerge() {
    const m = this.merge;
    if (!m || !this.canCreate) return;
    const recs = this.mergeRecs(m);
    const inputs = this.inputs(m);
    const name = m.name.trim();
    const label = m.label.trim();
    const opts = { join: m.join, label, equalize_depth: m.equal };
    this.merge = null;
    const cur = this.current;
    views.autosave();
    const names = recs.map((d) => d.name).join(' + ');
    const t = steps.beginDatasetJob({ kind: 'merge', title: 'Merging datasets', cancel: true }, cur && this.mustWrite(cur) ? `Saving ${cur.name} to browser storage` : names);
    const mine = () => steps.datasetJobIs(t);
    try {
      if (cur) {
        if (this.mustWrite(cur)) await this.writeCopy(cur);
        await this.capture(cur);
      }
      if (!mine()) return;
      steps.job.lastLine = names;
      // each input's merge_input entry names its entry in the records (its record up to date: captured above)
      await records.idle();
      const lineage_ids = records.mergeIds(recs.map((d) => ({ rec: d, value: (m.vals[d.id] ?? d.name).trim() })));
      const summary = await runtime.backend.call('merge.create', { inputs, name, ...opts, workflow: await workflows.refFor(), lineage_ids });
      this.read.clear();
      if (cur) {
        this.currentId = null;
        this.lastId = cur.id;
      }
      const n = doneLen(summary.history);
      let r: DsRecord = {
        id: `d${++this.seq}`,
        name,
        source: null,
        info: null,
        maxBarcodes: null,
        lazy: false,
        shape: [summary.n_obs, summary.n_vars],
        bytes: 0,
        openSecs: null,
        openShape: [summary.n_obs, summary.n_vars],
        openHistLen: summary.history.length,
        copy: null,
        copyHist: 0,
        baseHist: n - 1, // Modified until exported: the merge itself is the change
        savedHist: null,
        edit: 'Modified',
        parents: recs.map((d) => ({ id: d.id, name: d.name })),
        plot: null,
        live: summary.live_id ?? null,
        openedAt: Date.now(),
        savedAt: null,
      };
      this.list = [...this.list, r];
      r = this.list[this.list.length - 1]; // the list's own (reactive) record
      dataset.adopt({ source: null, info: null, maxBarcodes: null, summary, openHistLen: r.openHistLen, openSecs: null, openShape: r.openShape });
      // its entry: a merge of the inputs' entries (the label column's value of each)
      await records.merged(r, recs.map((d) => ({ rec: d, value: m.vals[d.id] ?? d.name })), label);
      this.currentId = r.id;
      this.lastId = null;
      await this.prepare(r);
      plots.pickColumn(label);
      await this.measure(r);
      // no source to reopen: its browser copy now is Stop's restore point (without browser storage Stop stays off,
      // "No source · export to keep it"); a kernel keeps it live
      if (mine() && !this.noStore) {
        steps.job.lastLine = `Saving ${name} to browser storage`;
        try {
          await this.writeCopy(r);
        } catch (e) {
          if (toErrorInfo(e).type === 'Stopped') throw e;
        }
      }
      steps.endDatasetJob();
      log.event(`Merged ${names} into ${name} · ${opts.join} · label ${label}${opts.equalize_depth ? ' · depth equalized' : ''}`);
      toasts.push('success', `Created ${name} · ${fmtInt(summary.n_obs)} × ${fmtInt(summary.n_vars)}`);
    } catch (e) {
      const err = toErrorInfo(e);
      this.read.clear();
      if (err.type === 'Stopped' || !mine()) return; // Stop restores the current dataset and says so
      steps.endDatasetJob();
      void this.release([]);
      if (isInterrupt(err.type)) {
        log.event('Merge · canceled');
        toasts.push('info', 'Merge canceled · nothing written');
      } else {
        const why = firstLine(err.message) || err.type;
        log.event(`Merge · failed · ${err.type}: ${why}`);
        toasts.push('error', `Can't merge datasets · ${why}`, { label: 'Open log', run: () => ui.openLog('errors') });
      }
    }
  }
}

export const datasets = new Datasets();
