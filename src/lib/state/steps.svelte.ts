// Steps: the list from `steps.list`, each step's panel state (`step.panel_state`) and form values, run status,
// the running job (install, restore point, run, Cancel, then Stop) and restore after Stop, Cancel or failure.
// The Excel export of a result and the .h5ad export of the dataset run as jobs too (Cancel, Stop, Run blocked), but add nothing to History.
// The form renders from panel_state (docs/contracts/step-schema.md); values re-fetch it on change. Steps that
// can't run here (`available: false`) or need an install first get a panel built from the schema defaults.
//
// Workflow (sclab.workflows): `steps.list` comes in the active workflow's order and each step carries its `slots`.
// The unit of the row, catalog, panel, values and status is an item: one per workflow slot, one per step outside
// the workflow. An item's key mirrors where sclab keeps its values: a step's first slot (and the step outside the
// workflow) uses the step's own values, keyed by the step's name; a further slot ("Neighbors · integrated") keeps its
// own, keyed by its slot id. History entries name the slot only when it is not the step's first (sclab's rule).
import { isSplit, SPLIT_TEXT } from '../splitGenomes';
import { PE_TEXT, PERIODIC_STEP } from '../periodic';
import { PC_STEPS } from '../pcs';
import {
  BackendError,
  type BackendEvent,
  type DatasetSummary,
  type HistoryEntry,
  type ParamSchema,
  type InstallOffer,
  type PanelState,
  type ResultInfo,
  type SnapshotDir,
  type StepResult,
  type StepSchema,
  type WorkflowInfo,
} from '../backend';
import { baseName, saveBlob, saveBytes, XLSX_MIME } from '../download';
import { fmtCount, GB, MB, sizePair } from '../nb';
import { fromSclab, stepEstimate, type StepEstimate } from '../sizing';
import { REPLAY_STEP_SECONDS, RESTART_SECONDS } from '../timings';
import { fmtSize } from './clock.svelte';
import { dataset } from './dataset.svelte';
import { PLACE_TEXT, storagePlace } from './storagePlace.svelte';
import { log } from './log.svelte';
import { packages, type InstallChoice } from './packages.svelte';
import { kernelRestart } from './kernelRestart.svelte';
import { LAB, OUTSIDE_STEP } from './labStrings';
import { colorColumns, embeddings, plots } from './plots.svelte';
import { lastRun, lastRunTip, type LastRun } from './lastRun';
import { exprMarks, ranMarks, runKey } from './ranmarks';
import { checkEntryFiles, files } from './files.svelte';
import { isUsesR, replayRest, rMethods } from './rMethods.svelte';
import { FILES_TEXT, replayRefusal } from '../files';
import { results, testedGroups } from './results.svelte';
import { runtime, toErrorInfo, type ErrorInfo } from './runtime.svelte';
import { hostLock } from './kernelLock.svelte';
import { sizeCheck } from './sizecheck.svelte';
import { tables } from './tables.svelte';
import { toasts, type ToastAction } from './toasts.svelte';
import { ui } from './ui.svelte';
import { defaultDims, dimN, doneTag, isUmapPair, normDims, UMAP_NONE, UMAP_STEP, umapPart, umapProgress, type UmapDim } from './umapDims';
import { normPresets, UMAP_TEXT } from './umapPresets';
import { detMethods } from './detMethods.svelte';
import { DET_STEP, DET_TEXT, detGroup, isDetPair, swapMethod, type DetMethod } from './doubletMulti';
import { SCTYPE_NO_CLUSTERS, SCTYPE_STEP, sctypeDefaultCluster, type AnnotateBy } from './sctype';
import { workflows } from './workflows.svelte';
import { embeddingReason, KEEP_DROP_STEP, keepDropBlock, keepDropDone } from './keepDrop';
import { QUEUE_TEXT, widthParam } from './queueModel';
import { GENE_INFO_LEGACY, GENE_INFO_STEP, namesPickup } from './geneInfoStep';
import { geneInfoGroupLabel, isGeneInfoPair } from './geneInfoRecords';
import { genomeShort } from '../geneInfoGenomes';
import { genomeStore } from './genomes.svelte';
import { offerDownload, replayDownloadFor, replayGoOn } from './replayDownload';
import { geneLabels } from './geneLabels.svelte';
import { SO_TEXT } from './startOver';
import { EMB_TEXT, MAKE_LABEL, STEP_DROP_EMBEDDINGS, STEP_MAKE } from './columns';
import { ROLES_STEP } from './expression';

/** Dedupe key of a step's failure toast: the same failure repeating on the same step replaces the earlier toast. */
const failKey = (step: string) => `step:${step}:error`;

/** A dataset's browser copy as snapshot.restore reads it: its folder, name, what the generated code reads (and its
 *  format: 'zarr' for a Zarr store) and the barcode cap. */
export interface CopyOwn {
  dir: SnapshotDir;
  name: string;
  source: string | null;
  source_format: 'zarr' | null;
  max_barcodes: number | null;
}

export type StepStatus = 'ready' | 'ok' | 'running' | 'failed' | 'cancelled' | 'unavailable';

/** Attach Metadata's params that come from its table: cleared after a successful run (clearTable) */
const ATTACH_TABLE_PARAMS = ['path', 'on', 'columns'] as const;

/** How a step's run ended, for the step queue (endHooks): `blocked` when it didn't start (it can't run now). */
export type RunEnd = 'ok' | 'failed' | 'cancelled' | 'stopped' | 'blocked';

/** A workflow slot, or a step outside the workflow: a chip or catalog row with its own values, status and panel. */
export interface StepItem {
  /** state key: the step's name for its first slot and outside the workflow, else the slot id */
  key: string;
  step: StepSchema;
  /** workflow slot id, sent as `slot`; null outside the workflow */
  slot: string | null;
  /** position in the workflow; null outside it */
  index: number | null;
  /** the slot's condition holds (always true outside the workflow) */
  active: boolean;
  when: string | null;
  label: string;
  short: string;
}

/** A catalog row: a workflow slot, or a step outside the workflow. */
export interface CatalogRow {
  key: string;
  item: StepItem;
  num: string;
  why: string;
}

/** Why a slot whose condition fails leaves the row (catalog reason). */
export function whenReason(when: string | null): string {
  if (when === 'has_batches') return 'Needs a batch column';
  if (when === 'has_counts') return 'Needs counts';
  return when ?? '';
}

/** Items of a step list: its slots (the first keyed by the step's name), or the step itself. */
function itemsOf(list: StepSchema[]): StepItem[] {
  const names = new Set(list.map((s) => s.name));
  const out: StepItem[] = [];
  for (const s of list) {
    const short = s.short_label || s.label;
    const slots = s.slots ?? [];
    if (!slots.length) {
      out.push({ key: s.name, step: s, slot: null, index: null, active: true, when: null, label: s.label, short });
      continue;
    }
    slots.forEach((sl, i) => {
      // a further slot's id that happens to be another step's name must not take that step's state
      const key = i === 0 ? s.name : names.has(sl.id) ? `slot:${sl.id}` : sl.id;
      const own = sl.label && sl.label !== s.label;
      out.push({ key, step: s, slot: sl.id, index: sl.index, active: sl.active, when: sl.when, label: sl.label || s.label, short: own ? sl.label : short });
    });
  }
  return out;
}

export interface RunRecord {
  st: 'ok' | 'failed' | 'cancelled';
  /** seconds; absent for steps found in the dataset history */
  time?: number;
  error?: ErrorInfo;
  /** the install before the run failed: the error is the whole line, the button reads Retry */
  install?: boolean;
  /** QC/Preprocess: the data was restored to before this step (label), not just left unchanged */
  restored?: string;
  /** when it ended (ms since epoch; a History entry's time), for the step strip's "Ran 4 min ago"; absent when unknown */
  at?: number;
  /** Doublet detection: the method that failed while the others' results stand ("Failed · doubletdetection · ...") */
  method?: string;
}

/** A run that did not change the data (Cancel, Stop, or an error). Shown in History & tables; never replayed or exported. */
export interface RunAttempt {
  /** history length before the run: the attempt sits before the entry at this index */
  at: number;
  /** sclab's step key ("QC") */
  step: string;
  /** workflow slot id, when not the step's first slot (as in the history) */
  slot?: string;
  params: Record<string, unknown>;
  status: 'cancelled' | 'failed' | 'stopped';
  /** wall-clock seconds */
  secs: number;
  error: string | null;
  /** ISO 8601, end of the run */
  time: string;
}

export type JobPhase = 'idle' | 'installing' | 'saving' | 'running' | 'cancelling' | 'native' | 'restoring';
export type RestoreStage = 'boot' | 'snapshot' | 'reopen' | 'replay';

/** How the data comes back (JobCard.dc.html restoring). */
export interface Restore {
  /** after Stop: Python restarts first */
  stop: boolean;
  kind: 'snapshot' | 'replay';
  stage: RestoreStage;
  /** label of the step the data returns to before */
  to: string;
  /** "2/3 · PCA" while replaying */
  replay: string;
  /** the kernel restarted and lost the data: the whole History is replayed ("Reopening <name>") */
  reopen?: string;
}

export interface Job {
  phase: JobPhase;
  step: string;
  /** step.action name, '' for step.run */
  action: string;
  startedAt: number;
  lastLine: string;
  /** several runs in one job (UMAP 2D and 3D): the one in progress, "UMAP 2D · 1 of 2"; Doublet detection's methods:
   *  "scrublet · 1 of 2"; '' otherwise */
  part: string;
  /** the chip's tail for it ("1 of 2"), '' otherwise (Doublet detection only) */
  chipPart: string;
  /** 0..1 when known (install bytes, progress events, tqdm "NN%|"), else null */
  progress: number | null;
  /** the phase sclab reports (a progress event's label: "computing neighbors"), '' none: the step strip's
   *  "Running · computing neighbors · 1:23" */
  stage: string;
  /** installing: what ("scrublet") */
  install: string;
  restore: Restore | null;
  /** an Excel export of a result (result.xlsx), the dataset as .h5ad (dataset.export_h5ad) or saved to S3 (s3save), not a
   *  step: `step` is '' */
  export: ExportJob | null;
  /** loading a Zarr opened in view only (dataset.load), not a step: `step` is ''; `total`: bytes to read */
  load: { total: number } | null;
  /** switching or merging datasets (datasets.svelte.ts), not a step: `step` is ''; the line is `lastLine` */
  dataset: DatasetJob | null;
}

/** The History before a start over (docs/contracts/start-over.md), with what History & tables shows of it and its restore
 *  point: kept for this session (History's group "Before start over"), never saved with the dataset. */
export interface BeforeGroup {
  entries: HistoryEntry[];
  attempts: RunAttempt[];
  runInfo: Record<number, { secs: number; shape: [number, number] }>;
  pairs: Record<number, true>;
  /** its restore point (null: none, or replaced since: the backend keeps one) and the History length it holds */
  snapId: string | null;
  snapAt: number;
  snapBytes: number;
}

/** A dataset job: "Switching dataset" (no Cancel: the data in Python changes hands), "Merging datasets" (Cancel, and
 *  Stop restores the open dataset as it is: nothing written), "Loading dataset" (a not-loaded dataset from its source:
 *  Cancel, and Stop brings back the dataset left, as datasets.svelte.ts does it). */
export interface DatasetJob {
  kind: 'switch' | 'merge' | 'load' | 'backend' | 'startover';
  title: string;
  cancel: boolean;
  /** load: the dataset Cancel and Stop go back to ('' none) */
  back?: string;
  /** switch and load: the dataset being opened (the top-bar chip's "Opening pbmc-12k") */
  name?: string;
  /** the top-bar chip's text instead ("Loading pbmc-12k": a Not loaded dataset clicked) */
  chip?: string;
  /** backend (the backend switch, backendSwitch.svelte.ts): Cancel calls this instead of interrupting Python (it aborts
   *  a transfer and interrupts whichever backend runs), and shows always, with this note ("pbmc stays in the browser") */
  onCancel?: () => void;
  cancelNote?: string;
}

/** Export… of a dataset that is not the open one: its browser copy, gzip-compressed by Python (snapshot.export). */
export interface H5adCopy {
  id: string;
  dir: SnapshotDir;
  /** where the copy is (storage/place.ts) */
  place?: 'browser' | 'folder';
  /** the dataset's name (the file name) */
  name: string;
  /** exported: the switcher marks it Saved */
  done: () => void;
}

/** What follows a load asked for by a step: open it (catalog, Ctrl+K) or run it. */
export interface AfterLoad {
  open?: string;
  run?: string;
}

export interface ExportJob {
  id: number;
  kind: 'excel' | 'h5ad' | 's3' | 'server';
  /** uns key ('' for .h5ad) */
  key: string;
  /** "DE · leiden · wilcoxon"; the file name for .h5ad */
  name: string;
  /** contrasts tested (sheets); 0 for .h5ad */
  contrasts: number;
}

/** What the export job writes ("Exporting Excel", "Locked while exporting .h5ad", "Exporting to S3", "Saving to the
 *  server"). */
export const exportWhat = (e: Pick<ExportJob, 'kind'>) => (e.kind === 'h5ad' ? '.h5ad' : e.kind === 's3' ? 'to S3' : e.kind === 'server' ? 'to the server' : 'Excel');
/** The export job as a status ("Exporting Excel", "Exporting to S3", "Saving to the server"); in a lock text it follows
 *  "Locked while" in lower case. */
export const exportingText = (e: Pick<ExportJob, 'kind'>) => (e.kind === 'server' ? 'Saving to the server' : `Exporting ${exportWhat(e)}`);
export const exportLockText = (e: Pick<ExportJob, 'kind'>) => `Locked while ${e.kind === 'server' ? 'saving to the server' : `exporting ${exportWhat(e)}`}`;
/** Label of the export job in logs, the job card and Stop ("Excel export", ".h5ad export", "S3 save", "Server save"). */
export const exportLabel = (e: Pick<ExportJob, 'kind'>) => (e.kind === 's3' ? 'S3 save' : e.kind === 'server' ? 'Server save' : `${exportWhat(e)} export`);
/** A download from a kernel above this many bytes is held in this tab's memory until saved: a warning says so. */
export const BIG_DOWNLOAD = 2 * GB;
const EXCEL_LABEL = exportLabel({ kind: 'excel' });
const H5AD_LABEL = exportLabel({ kind: 'h5ad' });
/** Label of the load job (LayoutB: "Cancelling Loading", "Loading cannot be interrupted"); its card title "Loading dataset". */
export const LOAD_LABEL = 'Loading';
export const LOAD_TITLE = 'Loading dataset';

/** sclab's reason for what needs a Zarr opened in view only loaded first (sclab dev31 lazy Session: a step that reads X,
 *  a layer without a gene-major copy in the store, ...); rpc's own refusals while view only start with it too. */
export const LOAD_FIRST = 'Load the data into memory first';
export const isLoadFirst = (message: string | null | undefined): boolean => !!message?.includes(LOAD_FIRST);

/** In view only, every step asks to load the dataset first (design pending: whether the steps sclab runs on the lazy
 *  data run without loading: Neighbors, UMAP, Cluster, Transfer Metadata, Guided Pseudotime, Attach Metadata, Gene
 *  Expression). true: sclab's per-step `needs_load` decides (see `needsLoad`). */
const LAZY_STEPS_RUN = false;

/** Step actions that preview (Guided Pseudotime, sclab dev49): no history entry, so no run status, no History attempt
 *  and no "done" toast; true: it writes to the data (obs["drawn_path"]). */
export const PREVIEWS: Record<string, boolean> = { preview_order: true, preview_fits: false };

/** Whether a run recorded a History entry (sclab dev75: a result without `step` is none, e.g. only {"plot": ...}). */
export const recorded = (r: Pick<StepResult, 'entry'>): boolean => !!r.entry && typeof r.entry.step === 'string' && !!r.entry.step;

/** Step actions that drop cells: hidden while a Zarr is in view only (sclab can't keep or drop cells before loading). */
const DROPS_CELLS = new Set(['drop_doublets']);

/** "0.9 / 1.8 GB" (MB below 1 GB). */
export function bytesPair(done: number, total: number): string {
  if (total >= GB) return `${(done / GB).toFixed(1)} / ${(total / GB).toFixed(1)}\u00a0GB`;
  return `${Math.round(done / MB)} / ${Math.max(1, Math.round(total / MB))}\u00a0MB`;
}

/** After Cancel, how long to wait for KeyboardInterrupt before offering Stop (JobCard "cannot be interrupted"). */
const CANCEL_GRACE_MS = 3500;
/** Debounce for re-fetching panel_state while typing. */
const PANEL_DEBOUNCE_MS = 200;

/** "Doublet Detection", "doublet-detection" -> "doublet_detection" */
const key = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '_');
/** Steps that save a restore point first (HANDOFF "Restore after Stop": long steps, plus QC and Preprocess). */
/** Long steps take a restore point first; short ones (QC, Preprocess) restore from the latest one and replay forward. */
const RESTORE_POINT = new Set(['pca', 'neighbors', 'umap', 'cluster', 'doublet_detection', 'integration', 'de', 'differential_expression']);
/** Not transactional (yet): after a Cancel or failure the data may be half-changed, so the app restores. */
const NOT_TRANSACTIONAL = new Set(['qc', 'preprocess']);

const stepKeys = (s: StepSchema) => [...new Set([key(s.name), key(s.description), key(s.label)])];
const isInterrupt = (t: string) => t === 'Cancelled' || t === 'KeyboardInterrupt' || t === 'Stopped';
const firstLine = (s: string) => s.split('\n')[0];
/** Only successful entries are replayed (cancelled and failed ones changed nothing). Older sclab has no status. */
const replayable = (h: HistoryEntry) => !h.status || h.status === 'success';
const lastLine = (text: string) =>
  text
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop() ?? '';

const idleJob = (): Job => ({ phase: 'idle', step: '', action: '', startedAt: 0, lastLine: '', part: '', chipPart: '', progress: null, stage: '', install: '', restore: null, export: null, load: null, dataset: null });

class InstallError extends Error {
  constructor(
    readonly label: string,
    readonly info: ErrorInfo,
  ) {
    super(info.message);
  }
}

/** What a run needs if it has to be undone. */
interface RunCtx {
  name: string;
  label: string;
  /** history before the step (replay source) */
  before: HistoryEntry[];
  /** the latest restore point when the step started (null: restore by reopening the source) */
  snapId: string | null;
  /** step.run was called (before that the data is untouched) */
  started: boolean;
  /** an export, not a step: Stop restores the data as it is, nothing goes to History */
  export?: boolean;
  /** loading a Zarr opened in view only: Stop reopens it in view only */
  load?: boolean;
  /** Stop, done by the job's owner after the restart (loading a dataset from the switcher) */
  onStop?: () => Promise<void>;
  /** a step run's start number (Steps.starts): Stop marks it stopped */
  start?: number;
}

/** One sclab run of a job of several (UMAP 2D, then 3D; Doublet detection's methods, each independent of the others). */
export interface RunPart {
  /** "2D", "scrublet" */
  tag: string;
  /** the params this run adds to the step's: n_components, or flavor and the options set for that method */
  over: Record<string, unknown>;
  /** the job card's / strip's line ("UMAP 2D · 1 of 2", "scrublet · 1 of 2") */
  line: string;
  /** the chip's tail ("1 of 2"; Doublet detection only) */
  chip: string;
  /** the runs are independent: one failing leaves the others to run (Doublet detection) */
  independent: boolean;
}

/** Why Stop can't restore a dataset without a source and without a restore point. */
export const NO_SOURCE_STOP = 'No source · export to keep it';

class Steps {
  list = $state.raw<StepSchema[]>([]);
  panels = $state<Record<string, PanelState>>({});
  /** Steps whose panel_state is being re-fetched (a request in flight or queued): the panel shows it's updating. */
  refreshing = $state<Record<string, boolean>>({});
  values = $state<Record<string, Record<string, unknown>>>({});
  runs = $state<Record<string, RunRecord>>({});
  sel = $state('');
  /** Last step picked from the catalog that is not in the row (its chip sits right of All steps). */
  offId = $state('');
  job = $state<Job>(idleJob());
  /** A step changed the data since the dataset was opened (leaving loses it). */
  private changed = $state(false);
  /** The plot the last runBasic asked for (StepResult.plot: sclab dev75, a hidden step's slot `plot` merged in), null:
   *  none */
  basicPlot: StepResult['plot'] = null;
  /** Attach Metadata's last run: the obs columns it added that look like categories (the Make categorical hint, columns.svelte.ts);
   *  `id` counts the runs, so a dismissal belongs to one. Emptied when the step runs again. */
  attached = $state.raw<{ id: number; columns: string[] }>({ id: 0, columns: [] });
  /** A restore failed or the source is gone: the data in Python is not trustworthy until reopened. */
  stale = $state(false);
  /** The "Load into memory" dialog is open (a Zarr in view only), with what follows the load. */
  loadAsk = $state<AfterLoad | null>(null);
  /** Called after a step run (not an action) succeeds, with its item key (Guided Pseudotime shows its fit). */
  ranHooks: ((key: string) => void)[] = [];
  /** Called with an item's key when its panel state arrived (Show on plot fetches its mask again for edited filters). */
  panelHooks: ((key: string) => void)[] = [];
  /** Called after the open dataset was exported as .h5ad (the switcher marks it Saved). */
  exportedHooks: ((file?: string) => void)[] = [];
  /** Called when a step's run (not an action) ends, with its item key and how (the step queue: a failed or stopped
   *  step's dependents don't run). After Stop, at once (the restore goes on). */
  endHooks: ((key: string, end: RunEnd) => void)[] = [];
  /** Called when the open dataset's steps are forgotten (reset: Close, another dataset). */
  resetHooks: (() => void)[] = [];
  /** App-side Run reasons by step name (Gene sets, QC's Filters, Enrichment: docs/contracts/enrichment.md), before
   *  the panel's own; null: none. */
  blockers: Record<string, (key: string) => string | null> = {};
  /** By step name: called before step.run with the item key; its answer adds step.run arguments beside `params`
   *  (QC's `qc_filters`); it may stage data first (Enrichment's collections, gene_sets.stage). */
  runExtras: Record<string, (key: string) => Promise<Record<string, unknown>>> = {};
  /** By step name: the app's runs of a job (one sclab run each; Attach gene info: one per genome), as runPlan's. */
  plans: Record<string, (key: string, label: string) => RunPart[]> = {};
  /** By step name: work inside the job before its runs (Attach gene info's downloads): `line` sets the job card's line
   *  2, `signal` aborts on Cancel. Its failure fails the run, nothing written. */
  prepares: Record<string, (key: string, job: { line: (text: string) => void; signal: AbortSignal }) => Promise<void>> = {};
  /** Steps whose app-side blocker (`blockers`) is the whole Run reason: the panel's own reason is not used. */
  ownReasons = new Set<string>();
  /** By step name: the toast after a job (Attach gene info: its runs' counts, with Show genes); null: the usual one.
   *  `landed`: the History entries this job wrote. */
  doneToasts: Record<string, (key: string, landed: number) => { text: string; act: ToastAction | null } | null> = {};
  private prepAbort: AbortController | null = null;
  /** The step queue (state/queue.svelte.ts): steps waiting or starting. The selection's Keep / Drop and Label, the column
   *  edits, step actions and exports wait for the queue (canRunBasic). */
  queueHold = $state(0);
  /** The step queue's answer: `key`'s value `value` of param `param` is what a step ahead of it in the queue will write
   *  (its label), else null. Such a value is kept though not offered yet, with no reason. */
  promisedTo: (key: string, param: string, value: unknown) => string | null = () => null;
  /** The step queue's answer: `key` is queued or was not run: a value it set that is not offered (a promise that didn't
   *  come) is kept, with its reason, instead of being dropped. */
  holds: (key: string) => boolean = () => false;
  /** Job starts (step runs), and the start Stop ended: how a run ended (run). */
  private starts = 0;
  private stoppedStart = -1;
  /** The settings of each item's last successful run here (settingsSig), by key. */
  private ranWith = $state<Record<string, string>>({});

  /** What decides a run of `key`: the values the user set (and UMAP's Dimensions). */
  private settingsSig(key: string): string {
    return JSON.stringify([this.params(key) ?? {}, this.isUmap(key) ? this.dims(key) : null, this.isDetection(key) ? [this.detChecked(key), detMethods.opts[key] ?? {}] : null]);
  }

  /** `key`'s settings changed since its last successful run here (without one here: since the dataset was opened). */
  settingsChanged(key: string): boolean {
    const now = this.settingsSig(key);
    const was = this.ranWith[key];
    return was !== undefined ? was !== now : !!this.touched.get(key)?.size || (this.isDetection(key) && detMethods.hasOptions(key));
  }

  private seq: Record<string, number> = {};
  private timers: Record<string, ReturnType<typeof setTimeout>> = {};
  private cancelTimer: ReturnType<typeof setTimeout> | null = null;
  private exportSeq = 0;
  /** The latest .h5ad export, for the toast's Download (one at a time: it can be large). */
  private exportBlob: { id: number; blob: Blob } | null = null;
  private ctx: RunCtx | null = null;
  /** The latest restore point (the backend keeps only that one). */
  private snapId: string | null = null;
  /** History length when the latest restore point was saved (entries after it are replayed). */
  private snapAt = 0;
  private snapBytes = 0;
  /** Where the latest restore point is: a restore point (null), or the dataset's browser copy (its folder, name,
   *  source and its format, for snapshot.restore) */
  private snapOwn: CopyOwn | null = null;
  /** Wall-clock seconds of the runs made here, by history index (history entries carry no duration). */
  private durations = new Map<number, number>();
  /** What the runs made here left behind, by history index: seconds and the shape after (for History & tables). */
  private runInfo = $state<Record<number, { secs: number; shape: [number, number] }>>({});
  /** Cancelled and failed runs of this session. sclab records them in the history too; the app keeps its own list
   *  because a restore (replay or restore point) drops them from the dataset's history. */
  attempts = $state<RunAttempt[]>([]);
  /** The History before the last start over of each dataset (by the switcher's record id), until it is closed. */
  private befores = $state<Record<string, BeforeGroup>>({});
  /** UMAP Dimensions the user checked, by item key (without one: the panel's n_components, see `dims`). */
  private umapDims = $state<Record<string, UmapDim[]>>({});
  /** scType's Annotate by the user chose, by item key (without one: Clusters when a cluster column is set) */
  private sctypeBy = $state<Record<string, AnnotateBy>>({});
  /** History indices of the second run of a UMAP job (2D, then 3D): History & tables draws it as a pair (`paired`). */
  private pairs = $state<Record<number, true>>({});

  /** Every slot and every step outside the workflow. */
  items = $derived(itemsOf(this.list));

  /** Earlier steps after Keep / Drop (state/ranmarks): run key → the cell count the step's last run saw, from the open
   *  dataset's history and n_obs. */
  private marks = $derived(ranMarks(dataset.summary?.history ?? [], dataset.summary?.n_obs ?? 0));

  /** The marks by item key (a history entry's step and slot, through keyOf). */
  private marksByItem = $derived.by(() => {
    const out = new Map<string, number>();
    for (const [k, n] of this.marks) {
      const [step, slot] = k.split('|');
      const key = this.keyOf({ step, slot });
      if (key) out.set(key, n);
    }
    return out;
  });

  /** Earlier steps after the layer roles changed (state/ranmarks exprMarks), by item key. */
  private exprByItem = $derived.by(() => {
    const out = new Set<string>();
    for (const k of exprMarks(dataset.summary?.history ?? [])) {
      const [step, slot] = k.split('|');
      const key = this.keyOf({ step, slot });
      if (key) out.add(key);
    }
    return out;
  });

  /** An item's last successful run came before the layer roles changed (not in view only). */
  exprMarked(key: string): boolean {
    return !ui.viewOnly && this.status(key) === 'ok' && this.exprByItem.has(key);
  }

  /** The step a History entry records (its name or description); this app's earlier Attach gene info (dev.50 and before:
   *  description "Attach gene info") is sclab's Attach Gene Info. */
  private schemaOf(step: string): StepSchema | undefined {
    return this.list.find((x) => x.name === step || x.description === step) ?? (step === GENE_INFO_LEGACY ? this.list.find((x) => x.name === GENE_INFO_STEP) : undefined);
  }

  /** The last run (state/lastRun): the item of the latest successful History entry that ran a step. */
  private lastRunOf = $derived.by<LastRun | null>(() =>
    lastRun(dataset.summary?.history ?? [], (h) => (this.schemaOf(h.step) ? (this.keyOf(h) ?? null) : undefined)),
  );

  /** Tooltip part "Last run · 14:03" when `key` is the last run's item (not in view only), else ''. */
  lastRunTip(key: string): string {
    const l = this.lastRunOf;
    return !ui.viewOnly && l?.key === key ? lastRunTip(l.at) : '';
  }

  /** The cell count an item's last run saw while it is marked (a successful run before a Keep / Drop), else 0. Not in
   *  view only. */
  ranOn(key: string): number {
    return ui.viewOnly || this.status(key) !== 'ok' ? 0 : (this.marksByItem.get(key) ?? 0);
  }

  /** The same for a result, through the history entry that wrote it (`history_id`): the cell count that run saw. */
  ranOnResult(historyId: number | null): number {
    const hist = dataset.summary?.history ?? [];
    const h = historyId === null ? undefined : hist[historyId];
    if (!h) return 0;
    const k = runKey(h);
    // an older run's result: the step's later run (the mark's) does not describe it
    if (hist.slice(historyId! + 1).some((e) => (e.status ?? 'success') === 'success' && runKey(e) === k)) return 0;
    return this.marks.get(k) ?? 0;
  }
  /** Values the user changed, by item key (counted when switching workflow: they stay). */
  private touched = new Map<string, Set<string>>();
  /** Values set since the item's panel was last requested: the edit in progress, whose sclab reason ("Gene 'XYZ' not
   *  found") shows; a value set before that is no longer offered is dropped instead (see refreshPanel). */
  private fresh = new Map<string, Set<string>>();
  /** Values the user dropped (unsetValue), sent as `unset` with the next panel_state. */
  private unsets = new Map<string, Set<string>>();

  /** The active workflow's slots in its order (inactive ones included); [] without a workflow. */
  get slotted(): StepItem[] {
    return this.items.filter((i) => i.index !== null).sort((a, b) => a.index! - b.index!);
  }

  /** The step row: the workflow's slots whose condition holds; without a workflow, sclab's pipeline steps. */
  get row(): StepItem[] {
    const slots = this.slotted;
    if (slots.length) return slots.filter((i) => i.active);
    return this.items.filter((i) => i.step.pipeline).sort((a, b) => a.step.order - b.step.order);
  }

  /**
   * Catalog groups. With a workflow: its slots first under its name (numbered like the chips; a slot whose
   * condition fails is unnumbered, with the reason), then the other steps by sclab's category (Processing,
   * Analysis, then any other; pipeline steps the workflow doesn't list go under Processing). Without one: by
   * category (Pipeline, Processing, Analysis, ...), pipeline steps numbered like the chips.
   */
  get catalog(): { id: string; label: string; rows: CatalogRow[] }[] {
    const slots = this.slotted;
    const nums = new Map(this.row.map((it, i) => [it.key, String(i + 1)]));
    const out: { id: string; label: string; rows: CatalogRow[] }[] = [];
    if (slots.length) {
      out.push({
        id: 'workflow',
        label: workflows.active?.name || 'Workflow',
        rows: slots.map((item) => ({ key: item.key, item, num: nums.get(item.key) ?? '', why: item.active ? '' : whenReason(item.when) })),
      });
    }
    const order = ['pipeline', 'processing', 'analysis', 'annotation'];
    const groups = new Map<string, CatalogRow[]>();
    const join = (it: StepItem, row: CatalogRow) => {
      let c = (it.step.category || 'other').toLowerCase();
      if (slots.length && c === 'pipeline') c = 'processing';
      if (!groups.has(c)) groups.set(c, []);
      groups.get(c)!.push(row);
    };
    // the other steps, in sclab's order
    const others = this.items.filter((i) => i.index === null);
    for (const it of others.sort((a, b) => a.step.order - b.step.order)) join(it, { key: it.key, item: it, num: nums.get(it.key) ?? '', why: '' });
    const ids = [...groups.keys()].sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    for (const id of ids) {
      out.push({
        id,
        label: id.charAt(0).toUpperCase() + id.slice(1),
        rows: groups.get(id)!,
      });
    }
    return out;
  }

  item(key: string): StepItem | undefined {
    return this.items.find((i) => i.key === key);
  }

  /** True when a step changed the data since the dataset was opened (leaving loses it). */
  get ranSinceOpen(): boolean {
    return this.changed;
  }

  /** History index the latest restore point sits right before (entries from there on are replayed on restore), or null
   *  without one (no browser storage, or no long step ran yet). */
  get restorePointAt(): number | null {
    return this.snapId ? this.snapAt : null;
  }

  /** Seconds a run made here took, by history index. */
  duration(i: number): number | undefined {
    return this.runInfo[i]?.secs;
  }

  /** Shape after a run made here, by history index. */
  shapeAfter(i: number): [number, number] | undefined {
    return this.runInfo[i]?.shape;
  }

  get busy(): boolean {
    return this.job.phase !== 'idle';
  }

  /** Stop restores from the restore point saved before the running step, else by replay. */
  get stopKind(): 'snapshot' | 'replay' {
    return this.ctx && this.useSnap(this.ctx) ? 'snapshot' : 'replay';
  }

  /** Restore from the latest restore point (then replay forward), not by reopening the source. */
  private useSnap(ctx: RunCtx): boolean {
    return !!ctx.snapId && ctx.snapId === this.snapId && this.snapAt <= ctx.before.length;
  }

  /** History index replay starts from: the restore point's position, else the source's. */
  private replayFrom(ctx: RunCtx, snap: boolean): number {
    return snap ? this.snapAt : dataset.openHistLen;
  }

  /** What Stop would take: the restart, plus the replayed steps (recorded duration, else the size model, else a default). */
  get stopSeconds(): number {
    const ctx = this.ctx;
    if (!ctx) return RESTART_SECONDS;
    const from = this.replayFrom(ctx, this.useSnap(ctx));
    let t = RESTART_SECONDS;
    ctx.before.forEach((h, i) => {
      if (i < from || !replayable(h)) return;
      const known = this.durations.get(i);
      if (known != null) {
        t += known;
        return;
      }
      const s = this.schemaOf(h.step);
      t += (s && this.estimate(s.name)?.seconds) || REPLAY_STEP_SECONDS;
    });
    return t;
  }

  /** The step of an item (by key). */
  schema(key: string): StepSchema | undefined {
    return this.item(key)?.step;
  }

  /** An item's label: the slot's ("Neighbors · PCA"), else the step's. */
  label(key: string): string {
    return this.item(key)?.label ?? key;
  }

  /** The job card's name of an item's run: a Keep / Drop slot's run_label ("Keep", "Drop"), else its label. */
  jobLabel(key: string): string {
    const it = this.item(key);
    if (it?.step.name === KEEP_DROP_STEP) return this.panels[key]?.run_label || it.step.run_label || 'Keep';
    return this.label(key);
  }

  /** An item's latest successful History entry (a Keep / Drop slot's "Kept 71 of 300 cells"), null without one. */
  lastEntry(key: string): HistoryEntry | null {
    const hist = dataset.summary?.history ?? [];
    for (let i = hist.length - 1; i >= 0; i--) if (replayable(hist[i]) && this.keyOf(hist[i]) === key) return hist[i];
    return null;
  }

  /** Slot labels seen in this session, by slot id (History rows of slots from a workflow switched away from). */
  private slotLabels = new Map<string, string>();

  /** A history entry's step (sclab key, e.g. "QC") and slot as a label: the slot label recorded with the entry (newer
   *  sclab), else the slot's label in the active workflow, else the step's. */
  historyLabel(step: string, slot?: string | null, slotLabel?: string | null): string {
    if (slotLabel) return slotLabel;
    if (step === STEP_MAKE) return MAKE_LABEL;
    if (step === STEP_DROP_EMBEDDINGS) return EMB_TEXT.step;
    if (isSplit(step)) return SPLIT_TEXT.title;
    if (PC_STEPS[step]) return PC_STEPS[step]; // hidden steps: not in steps.list
    const s = this.schemaOf(step);
    if (!s) return step;
    if (!slot && s.name === KEEP_DROP_STEP) return step; // the selection controls' Keep / Drop: not a slot's
    if (!slot) return this.item(s.name)?.label ?? s.label;
    const own = this.items.find((i) => i.step === s && i.slot === slot);
    return own?.label ?? this.slotLabels.get(slot) ?? `${s.label} · ${slot}`;
  }

  /**
   * Each item's latest run, from History (the dataset's entries and this session's cancelled and failed attempts, in
   * History order): status, and the time when the run was made here. Any step runs any number of times; the newest wins.
   */
  private historyRuns(): Record<string, RunRecord> {
    const events: { pos: number; key: string; rec: RunRecord }[] = [];
    (dataset.summary?.history ?? []).forEach((h, i) => {
      const key = this.keyOf(h);
      if (!key) return;
      const status = h.status as string | undefined;
      const time = this.runInfo[i]?.secs;
      const when = h.time ? Date.parse(h.time) : NaN;
      const at = Number.isNaN(when) ? {} : { at: when };
      const rec: RunRecord =
        status === 'failed'
          ? { st: 'failed', error: { type: 'Error', message: h.error ?? 'Failed' }, ...at }
          : status === 'cancelled'
            ? { st: 'cancelled', ...at }
            : { st: 'ok', ...(time != null ? { time } : {}), ...at };
      events.push({ pos: i, key, rec });
    });
    for (const a of this.attempts) {
      const key = this.keyOf(a);
      if (!key) continue;
      const when = Date.parse(a.time);
      const ran = { time: a.secs, ...(Number.isNaN(when) ? {} : { at: when }) };
      const rec: RunRecord = a.status === 'failed' ? { st: 'failed', error: { type: 'Error', message: a.error ?? 'Failed' }, ...ran } : { st: 'cancelled', ...ran };
      events.push({ pos: a.at - 0.5, key, rec }); // an attempt sits before the entry at its index
    }
    const out: Record<string, RunRecord> = {};
    for (const e of events.sort((x, y) => x.pos - y.pos)) out[e.key] = e.rec;
    // roles chosen at open (the size check's section, a link's roles): the step Layer roles is done, not "Not run yet"
    const opened = dataset.summary?.expression?.open;
    const roles = this.keyOf({ step: ROLES_STEP });
    if (opened && opened.analyze != null && roles && !out[roles]) {
      const when = Date.parse(dataset.summary?.history?.[0]?.time ?? '');
      out[roles] = { st: 'ok', ...(Number.isNaN(when) ? {} : { at: when }) };
    }
    return out;
  }

  /** The item a history entry belongs to: its slot, else the step's first slot (or the step). */
  private keyOf(h: { step: string; slot?: string | null }): string | undefined {
    const s = this.schemaOf(h.step);
    if (!s) return undefined;
    if (!h.slot && s.name === KEEP_DROP_STEP) return undefined; // the selection controls' Keep / Drop: no slot's run
    if (!h.slot) return s.name;
    return this.items.find((i) => i.step === s && i.slot === h.slot)?.key;
  }

  inRow(key: string): boolean {
    return this.row.some((i) => i.key === key);
  }

  /**
   * Why a step cannot run. `unavailable`: never here (steps.list `available: false` with no install offer), or a
   * workflow slot whose condition fails ("Needs a batch column"): grey chip, dashed in the catalog, muted line in
   * the panel. `blocked`: not now (panel_state `reason`, e.g. "Needs PCA", or `unavailable` for a parameter choice
   * that can't run here): Run disabled, one line under Run.
   */
  reasons(key: string): { unavailable: string | null; blocked: string | null } {
    const it = this.item(key);
    const s = it?.step;
    const p = this.panels[key];
    let unavailable = s && !s.available && !s.install ? (s.unavailable ?? 'Not available here') : null;
    if (!unavailable && it && !it.active) unavailable = whenReason(it.when);
    // a parameter choice whose package the app can install (DE's pseudobulk_deseq2): its message (panel `unavailable`)
    // doesn't block, Install and run does; other reasons still do
    // Doublet detection: the checked methods' panels decide (none checked, one that can't run, a layer without counts)
    if (this.isDetection(key)) return { unavailable, blocked: unavailable ? null : this.detBlock(key) };
    if (p?.install) return { unavailable, blocked: p.reason ?? null };
    // UMAP's Dimensions: none checked; Keep alt-preset UMAPs: no preset chosen (at once, before sclab's answer)
    const umap = this.isUmap(key);
    const none = umap && !this.dims(key).length ? UMAP_NONE : umap && this.noPreset(key) ? UMAP_TEXT.choose : null;
    // scType's Clusters with no column to pick: sclab's reason would be the Cells one
    const noClusters = s?.name === SCTYPE_STEP && this.annotateBy(key) === 'clusters' && this.clusterKey(key) == null ? SCTYPE_NO_CLUSTERS : null;
    // a Keep / Drop slot that would change nothing ("Nothing to keep · all 71 cells match")
    const nothing = s?.name === KEEP_DROP_STEP ? keepDropBlock(p) : null;
    const mine = s ? (this.blockers[s.name]?.(key) ?? null) : null;
    if (s && this.ownReasons.has(s.name)) return { unavailable, blocked: p?.unavailable ?? mine };
    if (mine) return { unavailable, blocked: p?.unavailable ?? mine };
    // a Keep / Drop slot filtering an embedding that isn't there: "Needs UMAP · run it first", not sclab's "Embedding … not found"
    const needs = s?.name === KEEP_DROP_STEP ? embeddingReason(p) : null;
    return { unavailable, blocked: p?.unavailable ?? noClusters ?? needs ?? p?.reason ?? nothing ?? none };
  }

  /** scType's cluster column now: the value set, else the panel's */
  private clusterKey(key: string): unknown {
    const v = this.values[key];
    return v && 'cluster_key' in v ? v.cluster_key : this.panels[key]?.params.cluster_key?.value;
  }

  /** scType's Annotate by: the user's, else Clusters when a cluster column is set */
  annotateBy(key: string): AnnotateBy {
    return this.sctypeBy[key] ?? (this.clusterKey(key) != null ? 'clusters' : 'cells');
  }

  /** Clusters picks the panel's default column (leiden, else the first categorical one; none: the reason); Cells sets
   *  none (sclab: each cell, pooling its neighbors) */
  setAnnotateBy(key: string, by: AnnotateBy) {
    this.sctypeBy[key] = by;
    const cur = this.clusterKey(key);
    if (by === 'cells') this.setValue(key, 'cluster_key', null);
    else if (cur == null) this.setValue(key, 'cluster_key', this.panels[key]?.sctype?.default_cluster ?? null);
  }

  /** scType's Annotate by starts at Clusters with the panel's default column (leiden, else the first categorical one)
   *  while the user chose neither: set as the user's value, so the run sends it and History records it; the panel asks
   *  again for it (its reasons were for Cells). */
  private sctypeDefault(name: string, st: PanelState) {
    const chosen = !!this.sctypeBy[name] || !!this.touched.get(name)?.has('cluster_key');
    const d = sctypeDefaultCluster(chosen, st.params.cluster_key?.value, st.sctype?.default_cluster);
    if (d === null) return;
    this.values[name].cluster_key = d;
    if (!this.touched.has(name)) this.touched.set(name, new Set());
    this.touched.get(name)!.add('cluster_key');
    this.markFresh(name, 'cluster_key');
    void this.refreshPanel(name);
  }

  /** The step is UMAP (its panel has Dimensions instead of N components). */
  isUmap(key: string): boolean {
    return this.schema(key)?.name === UMAP_STEP;
  }

  /** UMAP with Keep alt-preset UMAPs on and no preset chosen. */
  private noPreset(key: string): boolean {
    const p = this.panels[key]?.params;
    const keep = this.values[key]?.keep_alt_presets ?? p?.keep_alt_presets?.value;
    return !!keep && !!p?.preset && !normPresets(this.values[key]?.preset ?? p.preset.value).length;
  }

  /** UMAP's checked dimensions, in run order: the user's, else the one the panel's n_components names (2D). */
  dims(key: string): UmapDim[] {
    return this.umapDims[key] ?? defaultDims(this.panels[key]?.params.n_components?.value);
  }

  setDims(key: string, v: unknown) {
    this.umapDims[key] = normDims(v);
    // a failed run's error stays until an input changes
    if (this.runs[key]?.st === 'failed') delete this.runs[key];
  }

  /** History entry `i` is a later run of a job of several runs (UMAP 2D, then 3D; Doublet detection's methods; Attach
   *  gene info's genomes): drawn as a pair under the one before. */
  paired(i: number): boolean {
    const h = dataset.summary?.history;
    const marked = (j: number) => !!this.pairs[j];
    return !!this.pairs[i] && (isUmapPair(h?.[i - 1], h?.[i]) || isDetPair(h ?? [], i, marked) || isGeneInfoPair(h ?? [], i, marked));
  }

  /** The group label of History entry `i`: "Doublet detection · scrublet, doubletdetection" for the entries of a job of
   *  several methods, "Attach gene info · GRCh38, 3D7" for a job of several genomes, '' for any other. */
  groupOf(i: number): string {
    const h = dataset.summary?.history ?? [];
    const marked = (j: number) => !!this.pairs[j];
    const g = detGroup(h, i, marked);
    if (g.length) return DET_TEXT.group(this.historyLabel(h[i].step, h[i].slot, h[i].slot_label), g);
    return h[i] ? geneInfoGroupLabel(h, i, marked, this.historyLabel(h[i].step, h[i].slot, h[i].slot_label), this.genomeShort) : '';
  }

  /** A recorded genome's short label ("GRCh38"; History's gene info group label) */
  private genomeShort = (code: string) => genomeShort(genomeStore.reg, code);

  // ---------------------------------------------------------------- Doublet detection: Methods (doubletMulti.ts)

  /** The sclab runs of a step's job: one per checked UMAP dimension (n_components 2, then 3), one per checked Doublet
   *  detection method (flavor, with the options set for it); [] for any other step: one ordinary run. */
  private runPlan(name: string, label: string): RunPart[] {
    const own = this.schema(name)?.name;
    if (own && this.plans[own]) return this.plans[own](name, label);
    if (this.isUmap(name)) {
      const dims = this.dims(name);
      return dims.map((d, i) => ({ tag: d, over: { n_components: dimN(d) }, line: umapPart(label, d, i, dims.length), chip: '', independent: false }));
    }
    if (this.isDetection(name)) {
      const ms = this.detChecked(name);
      return ms.map((m, i) => ({ tag: m, over: { flavor: m, ...($state.snapshot(detMethods.options(name, m)) as Record<string, unknown>) }, line: DET_TEXT.part(m, i, ms.length), chip: DET_TEXT.chipPart(i, ms.length), independent: true }));
    }
    return [];
  }

  /** The step is Doublet detection (its panel has Methods instead of Flavor). */
  isDetection(key: string): boolean {
    return this.schema(key)?.name === DET_STEP;
  }

  /** The workflow slot's method of an item, when its workflow names one (a recipe's `flavor`). */
  private detSlotFlavor(key: string): unknown {
    const it = this.item(key);
    return it?.slot ? it.step.slots?.find((s) => s.id === it.slot)?.defaults?.flavor : undefined;
  }

  private get detMemory(): string {
    return dataset.summary?.name ?? '';
  }

  /** The checked methods, in run order: the user's, else the last choice for this dataset, else scrublet (the first
   *  available one without it). */
  detChecked(key: string): DetMethod[] {
    return detMethods.checked(key, this.detMemory, this.detSlotFlavor(key));
  }

  /** Forget the open dataset's remembered methods (the panel starts from its default again). */
  forgetDetChecked() {
    detMethods.forget(this.detMemory);
  }

  setDetChecked(key: string, v: unknown) {
    detMethods.set(key, this.detMemory, v);
    if (this.runs[key]?.st === 'failed') delete this.runs[key]; // a failed run's error stays until an input changes
  }

  /** An option of one method's section. */
  setDetOption(key: string, method: string, name: string, value: unknown) {
    detMethods.setOption(key, method, name, value, (k, p) => this.askDetection(k, p), PANEL_DEBOUNCE_MS);
    if (this.runs[key]?.st === 'failed') delete this.runs[key];
  }

  /** The panel for one method: the first checked method's, else the step's own (the panel's tool line, warnings and size
   *  model, Run's reasons come from what will run). */
  panelOf(key: string): PanelState | undefined {
    if (!this.isDetection(key)) return this.panels[key];
    const lead = this.detChecked(key)[0];
    return (lead && detMethods.panel(key, lead)) || this.panels[key];
  }

  /** step.panel_state for a method with only the options the user set for it: the options it didn't set are dropped from
   *  sclab's memory first, so one method's choices never carry into another's panel or run. */
  private askDetection(key: string, params: Record<string, unknown>): Promise<PanelState> {
    const mine = new Set(Object.keys(params));
    const unset = (this.schema(key)?.params ?? []).map((q) => q.name).filter((n) => n !== 'flavor' && !mine.has(n));
    return runtime.backend.call('step.panel_state', { ...this.target(key), params, ...(unset.length ? { unset } : {}) });
  }

  /** Why Run is off for Doublet detection, or null: none checked, else the first checked method's own reason. */
  private detBlock(key: string): string | null {
    if (!detMethods.loaded(key)) return this.panels[key]?.reason ?? null;
    const checked = this.detChecked(key);
    if (!checked.length) return DET_TEXT.none;
    for (const m of checked) {
      const p = detMethods.panel(key, m);
      if (p?.unavailable ?? p?.reason) return (p.unavailable ?? p.reason) as string;
    }
    return null;
  }

  /** The Install… of a method that is not installed: the confirm (a kernel), the install as a job, the lists again; the
   *  method is checked once it can run. */
  async installMethod(key: string, method: string): Promise<boolean> {
    const offer = detMethods.views(key).find((v) => v.method === method)?.install;
    if (!offer || this.busy || hostLock() || ui.viewOnly || this.stale || runtime.status !== 'ready') return false;
    let choice: InstallChoice | undefined;
    if (runtime.backend.kind === 'kernel') {
      const c = await packages.confirm(offer.feature);
      if (!c || this.busy) return false;
      choice = c;
    }
    const label = this.label(key);
    const ctx: RunCtx = { name: key, label, before: [], snapId: null, started: false, start: ++this.starts };
    this.ctx = ctx;
    this.job = { ...idleJob(), phase: 'running', step: key, action: '', startedAt: Date.now() };
    try {
      const usable = await this.install(key, offer.feature, offer.label, choice);
      this.endJob();
      if (usable) this.setDetChecked(key, [...this.detChecked(key), method]);
      return usable;
    } catch (e) {
      if (this.ctx !== ctx) return false;
      const info = toErrorInfo(e);
      this.endJob();
      if (info.type === 'Stopped') return false;
      if (isInterrupt(info.type)) {
        toasts.push('warning', runtime.backend.kind === 'kernel' ? 'Install stopped · the environment may be left partly installed' : `Install of ${offer.label} canceled`);
        return false;
      }
      const why = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : firstLine(info.message);
      this.runs[key] = { st: 'failed', error: { type: info.type, message: `Can't install ${offer.label} · ${why}` }, install: true, at: Date.now() };
      return false;
    }
  }

  /** Every method's panel for a Doublet detection item (the checkboxes, the sections' options, what can run here). */
  loadMethods(key: string): Promise<void> {
    return detMethods.load(key, (k, p) => this.askDetection(k, p));
  }

  reason(name: string): string | null {
    const r = this.reasons(name);
    return r.unavailable ?? r.blocked;
  }

  /** Memory and time estimate for the step on the open dataset, null without a model: sclab's (panel_state, for the
   *  panel's current values), else the app's models (sizing.stepEstimate) for a backend without it. The peak is the
   *  memory in use now (allocated bytes when the backend reports them; the wasm size never shrinks after a peak)
   *  plus the step's extra. */
  estimate(name: string): StepEstimate | null {
    const s = this.schema(name);
    const cells = dataset.summary?.n_obs;
    const used = runtime.memory ? (runtime.memory.live ?? runtime.memory.used) : undefined;
    if (!s || cells == null || used == null) return null;
    const p = this.panelOf(name);
    let e: StepEstimate | null = null;
    // UMAP 2D and 3D: two runs, the time doubles; Doublet detection's methods likewise
    const runs = this.isUmap(name) ? Math.max(1, this.dims(name).length) * this.presetRuns(name) : this.isDetection(name) ? Math.max(1, this.detChecked(name).length) : 1;
    if (p && p.estimate !== undefined) e = p.estimate ? fromSclab(p.estimate, used, runs) : null;
    else for (const k of stepKeys(s)) if ((e = stepEstimate(k, cells, used, runs))) break;
    return e;
  }

  /** UMAP's runs per dimension: one per preset with Keep alt-preset UMAPs on. */
  private presetRuns(name: string): number {
    const p = this.panels[name]?.params;
    const keep = this.values[name]?.keep_alt_presets ?? p?.keep_alt_presets?.value;
    return keep ? Math.max(1, normPresets(this.values[name]?.preset ?? p?.preset?.value).length) : 1;
  }

  /** Integration's flavor as the panel shows it (the user's value, else the panel's). */
  flavor(name: string): unknown {
    return this.values[name]?.flavor ?? this.panels[name]?.params?.flavor?.value;
  }

  /** A long step (takes a restore point first; after the size check's Continue anyway, Run carries a warning). */
  isLong(name: string): boolean {
    const s = this.schema(name);
    return !!s && stepKeys(s).some((k) => RESTORE_POINT.has(k));
  }

  status(name: string): StepStatus {
    if (this.busy && this.job.step === name && this.job.phase !== 'restoring') return 'running';
    if (this.item(name)?.active === false) return 'unavailable'; // its workflow condition fails
    const r = this.runs[name];
    if (r) return r.st;
    if (this.reasons(name).unavailable || this.catalogWhy(name)) return 'unavailable';
    return 'ready';
  }

  /** A short reason a step's catalog row is greyed with while the data lacks what it needs (not a sclab condition):
   *  Periodic genes without a periodic time; '' otherwise. */
  catalogWhy(key: string): string {
    if (this.schema(key)?.name !== PERIODIC_STEP) return '';
    return (dataset.summary?.times ?? []).some((t) => t.periodic) ? '' : PE_TEXT.catalogRow;
  }

  /** Chip and catalog tooltip fragment ("Ran 9.7 s", "Ready", "Running 7 s"). */
  statusText(name: string, elapsed: number): string {
    const st = this.status(name);
    const r = this.runs[name];
    if (st === 'ok') return r?.time !== undefined ? `Ran ${fmtSec(r.time)}` : 'Ran';
    if (st === 'ready') return this.reasons(name).blocked ?? 'Ready';
    if (st === 'running') return `Running ${elapsed}\u00a0s`;
    if (st === 'cancelled') return 'Canceled';
    if (st === 'failed') return 'Failed';
    return this.reason(name) ?? this.catalogWhy(name);
  }

  // ---------------------------------------------------------------- loading

  /** Load steps and every panel for the open dataset, the workflows, and its results. Keeps form values the user changed.
   *  `changed`: steps a plugin reload changed; the values of params they no longer have are forgotten. */
  async load(changed: string[] = []) {
    const [list] = await Promise.all([runtime.backend.call('steps.list', {}), workflows.load()]);
    this.setList(list);
    this.forgetGoneParams(changed);
    void packages.refresh(); // `used_by` follows the open dataset
    this.runs = this.historyRuns();
    await this.refreshAll();
    await results.reload(); // open and every restore come through here
    tables.prune();
    sizeCheck.sync(dataset.summary?.history ?? []);
    if (!this.sel || !this.item(this.sel)) {
      const row = this.row;
      const next = row.find((i) => this.status(i.key) === 'ready') ?? row[0] ?? this.items[0];
      this.sel = next?.key ?? '';
    }
  }

  private forgetGoneParams(steps: string[]) {
    for (const i of this.items) {
      if (!steps.includes(i.step.name)) continue;
      const names = new Set(i.step.params.map((p) => p.name));
      for (const k of Object.keys(this.values[i.key] ?? {})) {
        if (names.has(k)) continue;
        delete this.values[i.key][k];
        this.touched.get(i.key)?.delete(k);
      }
    }
  }

  private setList(list: StepSchema[]) {
    this.list = list;
    for (const i of this.items) if (i.slot && i.label !== i.step.label) this.slotLabels.set(i.slot, i.label);
  }

  /**
   * Switch workflow (a built-in by key, or a workflow file's text). sclab keeps the values the user changed and
   * moves the untouched ones to the new defaults. The current step stays if listed, else moves to the same step's
   * first slot. Returns the new workflow, the file's warnings, and how many changed values of its slots stay.
   */
  async setWorkflow(params: { key?: string; toml?: string }): Promise<{ workflow: WorkflowInfo | null; warnings: string[]; kept: number }> {
    const res = await this.changeWorkflow(() => runtime.backend.call('workflow.set', params));
    return { workflow: res.workflow, warnings: res.warnings, kept: res.kept };
  }

  /** The values the user changed, by workflow slot id (Save current as workflow). */
  changedBySlot(): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const it of this.slotted) {
      // Doublet detection: a recipe has one method (`flavor`): the first checked one, with its options
      if (this.isDetection(it.key) && detMethods.loaded(it.key)) {
        const lead = this.detChecked(it.key)[0];
        const set = lead ? detMethods.options(it.key, lead) : {};
        if (lead && detMethods.touched(it.key)) out[it.slot!] = { flavor: lead, ...$state.snapshot(set) };
        continue;
      }
      const names = this.touched.get(it.key);
      const vals = this.values[it.key];
      if (!names?.size || !vals) continue;
      out[it.slot!] = Object.fromEntries([...names].filter((n) => n in vals).map((n) => [n, $state.snapshot(vals[n])]));
    }
    return out;
  }

  /** The values the user set, by item key (a session keeps them: they differ from what step.panel_state gives). */
  userValues(): Record<string, Record<string, unknown>> {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [key, names] of this.touched) {
      const vals = this.values[key];
      if (!names.size || !vals || !this.item(key)) continue;
      const set = Object.fromEntries([...names].filter((n) => n in vals).map((n) => [n, $state.snapshot(vals[n])]));
      if (Object.keys(set).length) out[key] = set;
    }
    return out;
  }

  /** Apply a workflow change from the backend: new step list, statuses, selection, panels. */
  private async changeWorkflow<R extends { workflow: WorkflowInfo | null; steps: StepSchema[] }>(call: () => Promise<R>): Promise<R & { warnings: string[]; kept: number }> {
    const before = this.item(this.sel);
    // Keep / Drop slots' edited filters: sclab's set_workflow forgets them, so does the app (not sent again)
    const kd = this.items.filter((i) => i.step.name === KEEP_DROP_STEP).map((i) => i.key);
    const res = await call();
    for (const k of kd) {
      this.touched.get(k)?.delete('filters');
      this.fresh.get(k)?.delete('filters');
      this.unsets.get(k)?.delete('filters');
    }
    this.setList(res.steps);
    // the runs made here keep their times; slots new to this workflow get their status from the history
    this.runs = { ...this.historyRuns(), ...this.runs };
    if (!this.item(this.sel)) this.sel = before?.step.name ?? this.row[0]?.key ?? '';
    if (this.offId && !this.item(this.offId)) this.offId = '';
    if (this.sel && !this.inRow(this.sel)) this.offId = this.sel;
    const kept = this.slotted.reduce((n, i) => n + (this.touched.get(i.key)?.size ?? 0), 0);
    await this.refreshAll();
    return { ...res, warnings: (res as { warnings?: string[] }).warnings ?? [], kept };
  }

  private refreshAll() {
    return Promise.all(this.items.map((i) => this.refreshPanel(i.key)));
  }

  /** Params to send: current values, minus hidden params marked omit_hidden. */
  /** The values the user set (sclab dev26+: params passed are explicit and never follow the data or the workflow, so
   *  the others are left to sclab: e.g. Neighbors' use_rep fills in X_pca once PCA ran). */
  private params(name: string, all = false): Record<string, unknown> | undefined {
    const vals = this.values[name];
    if (!vals) return undefined;
    const schema = this.schema(name);
    const panel = this.panels[name];
    const mine = this.touched.get(name);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(vals)) {
      if (!all && !mine?.has(k)) continue;
      const p = schema?.params.find((q) => q.name === k);
      if (p?.omit_hidden && panel?.params[k] && !panel.params[k].visible) continue;
      out[k] = $state.snapshot(v);
    }
    // UMAP (sclab dev123): distances set without a preset (a saved session from before the presets) are Custom's, or
    // sclab would replace them with Default's
    if (mine && !out.preset && ('min_dist' in out || 'spread' in out) && this.isUmap(name) && panel?.params.preset && !(out.keep_alt_presets ?? vals.keep_alt_presets)) out.preset = ['custom'];
    return out;
  }

  /** step.run / step.panel_state target of an item: the step, and its workflow slot if it is one. */
  private target(key: string): { step: string; slot?: string } {
    const it = this.item(key);
    if (!it) return { step: key };
    return it.slot ? { step: it.step.name, slot: it.slot } : { step: it.step.name };
  }

  /** One step.panel_state per step at a time: edits made while one runs (a big table's Attach Metadata panel takes
   *  seconds) go as one request once it answers, with the values then; its own answer is stale. Resolves when the
   *  panel answers for the values at the time of the call. */
  refreshPanel(name: string, unset: string[] = []): Promise<void> {
    if (this.inflight.has(name)) {
      this.seq[name] = (this.seq[name] ?? 0) + 1;
      let q = this.queued.get(name);
      if (!q) {
        let resolve!: () => void;
        const done = new Promise<void>((r) => (resolve = r));
        q = { unset: new Set(), done, resolve };
        this.queued.set(name, q);
      }
      for (const k of unset) q.unset.add(k);
      return q.done;
    }
    this.inflight.add(name);
    this.refreshing[name] = true;
    return this.panelOnce(name, unset).finally(() => {
      this.inflight.delete(name);
      const q = this.queued.get(name);
      if (!q) {
        this.refreshing[name] = false;
        return;
      }
      this.queued.delete(name);
      void this.refreshPanel(name, [...q.unset]).then(q.resolve, q.resolve);
    });
  }

  private inflight = new Set<string>();
  private queued = new Map<string, { unset: Set<string>; done: Promise<void>; resolve: () => void }>();

  private async panelOnce(name: string, unset: string[]): Promise<void> {
    const n = (this.seq[name] = (this.seq[name] ?? 0) + 1);
    const fresh = this.fresh.get(name);
    this.fresh.delete(name);
    const dropped = this.unsets.get(name);
    if (dropped) {
      unset = [...new Set([...unset, ...dropped])];
      this.unsets.delete(name);
    }
    const schema = this.schema(name);
    // unavailable or not installed yet: panel_state would raise, build the form from the schema
    if (schema && !schema.available) {
      const panel = defaultPanel(schema, this.values[name]);
      this.panels[name] = panel;
      this.values[name] = Object.fromEntries(Object.entries(panel.params).map(([k, p]) => [k, p.value]));
      return;
    }
    try {
      const sent = this.params(name);
      const st = await runtime.backend.call('step.panel_state', { ...this.target(name), params: sent, ...(unset.length ? { unset } : {}) });
      if (this.seq[name] !== n) {
        // a newer request is on its way: it answers for these edits too
        if (fresh) for (const k of fresh) this.markFresh(name, k);
        return;
      }
      // sclab dev32: a value set earlier that the options no longer offer (DE's reference after another Group by, a
      // layer or column gone after a run or a restore, a workflow switch) blocks the run ("Reference 'B' not found"):
      // drop it here and in sclab (which keeps every value sent), so the param follows its default again; ask again
      const mine = this.touched.get(name);
      // the step queue: a value a step ahead will write (Neighbors on the X_pca PCA will write), or one of a queued or not
      // run step, is kept
      const held = (k: string) => !!mine?.has(k) && !!sent && k in sent && (this.holds(name) || this.promisedTo(name, k, sent[k]) !== null);
      const stale = Object.entries(st.params).filter(([k, p]) => p.reason && mine?.has(k) && !fresh?.has(k) && !held(k));
      if (stale.length) {
        for (const [k] of stale) mine!.delete(k);
        log.event(`${this.label(name)} · ${stale.map(([, p]) => p.reason).join(' · ')} · reset`);
        return this.panelOnce(name, stale.map(([k]) => k)); // still this step's request in flight
      }
      if (sent) this.keepHeld(name, st, sent, held);
      this.panels[name] = st;
      const vals: Record<string, unknown> = {};
      for (const [k, p] of Object.entries(st.params)) vals[k] = p.value;
      this.values[name] = vals;
      for (const f of this.panelHooks) f(name);
      if (schema?.name === SCTYPE_STEP) this.sctypeDefault(name, st);
      if (schema?.name === DET_STEP) void this.loadMethods(name);
    } catch (e) {
      if (this.seq[name] !== n) return;
      const info = toErrorInfo(e);
      if (info.type === 'Stopped') return;
      const prev = this.panels[name];
      this.panels[name] = {
        params: prev?.params ?? {},
        unavailable: prev?.unavailable ?? null,
        reason: prev?.reason ?? null,
        warning: prev?.warning ?? null,
        error: `${info.type}: ${info.message}`,
        tool: prev?.tool ?? null,
        running: false,
        actions: prev?.actions ?? {},
      };
    }
  }

  /** The step queue's held values (see `held` in panelOnce): a choice not offered keeps its value (a promised one loses its
   *  reason: it comes before the step starts), and a range sclab clamped to what the data has now keeps the asked one. */
  private keepHeld(name: string, st: PanelState, sent: Record<string, unknown>, held: (k: string) => boolean) {
    for (const [k, p] of Object.entries(st.params)) {
      if (!held(k)) continue;
      const v = sent[k];
      if (p.reason && v != null) {
        if (this.promisedTo(name, k, v) !== null) {
          if (st.reason === p.reason) st.reason = null;
          delete p.reason;
        }
        p.value = v;
      } else if (Array.isArray(v) && typeof p.max === 'number' && v.some((x) => typeof x === 'number' && x > (p.max as number))) {
        p.value = v;
      }
    }
  }

  /**
   * The step queue's re-check just before a queued step starts: a fresh panel for the values it will send, against the
   * data now. Why it can't run ("X_pca missing", "X_pca has 30 PCs · 50 asked", the panel's reason), or null. Its values
   * stay as they are.
   */
  async recheck(key: string): Promise<string | null> {
    clearTimeout(this.timers[key]);
    const sent = this.params(key) ?? {};
    await this.refreshPanel(key);
    const p = this.panels[key];
    if (!p) return null;
    if (p.error) return firstLine(p.error);
    const r = this.reasons(key);
    if (r.unavailable) return r.unavailable;
    const schema = this.schema(key);
    for (const [k, v] of Object.entries(sent)) {
      const ps = p.params[k];
      if (!ps) continue;
      if (ps.reason && v != null) return typeof v === 'string' ? QUEUE_TEXT.missing(v) : ps.reason;
      const max = ps.max;
      if (Array.isArray(v) && typeof max === 'number') {
        const asked = Math.max(...v.filter((x): x is number => typeof x === 'number'));
        if (asked > max) {
          const sp = schema?.params.find((q) => q.name === k);
          const wp = widthParam(sp?.max);
          const what = wp ? String(this.values[key]?.[wp] ?? '') : '';
          return QUEUE_TEXT.tooWide(what || String(ps.label ?? sp?.label ?? k), max, asked);
        }
      }
    }
    return r.blocked;
  }

  /** Resolves once no job runs (a Stop's restore included). */
  idle(): Promise<void> {
    return new Promise((resolve) => {
      const tick = () => (this.job.phase === 'idle' ? resolve() : void setTimeout(tick, 50));
      tick();
    });
  }

  private markFresh(name: string, key: string) {
    if (!this.fresh.has(name)) this.fresh.set(name, new Set());
    this.fresh.get(name)!.add(key);
  }

  /** Forget a value the user set: it follows sclab's default again (Guided Pseudotime's Categories "All" follow the
   *  column's categories). Sent as `unset` with the next panel_state. */
  unsetValue(name: string, key: string) {
    this.touched.get(name)?.delete(key);
    this.fresh.get(name)?.delete(key);
    if (!this.unsets.has(name)) this.unsets.set(name, new Set());
    this.unsets.get(name)!.add(key);
    if (this.runs[name]?.st === 'failed') delete this.runs[name];
    clearTimeout(this.timers[name]);
    this.timers[name] = setTimeout(() => this.refreshPanel(name), PANEL_DEBOUNCE_MS);
  }

  /** Attach Metadata after a successful run: the Table and what depends on it (its key column and chosen columns) back to
   *  sclab's defaults. The dataset key, the target and Overwrite stay. This item's values only (another slot keeps its own).
   *  `ran`: the table the run used; another one chosen meanwhile (for the next run) is kept. */
  private clearTable(name: string, ran: unknown) {
    const vals = (this.values[name] ??= {});
    if (vals.path != null && vals.path !== ran) return;
    for (const k of ATTACH_TABLE_PARAMS) {
      this.unsetValue(name, k);
      vals[k] = k === 'columns' ? [] : null;
    }
  }

  setValue(name: string, key: string, value: unknown) {
    this.unsets.get(name)?.delete(key);
    (this.values[name] ??= {})[key] = value;
    if (!this.touched.has(name)) this.touched.set(name, new Set());
    this.touched.get(name)!.add(key);
    this.markFresh(name, key);
    // a failed run's error stays until an input changes (States: step failed)
    if (this.runs[name]?.st === 'failed') delete this.runs[name];
    clearTimeout(this.timers[name]);
    this.timers[name] = setTimeout(() => this.refreshPanel(name), PANEL_DEBOUNCE_MS);
  }

  /** After Attach gene info: its added names / descriptions columns become the gene names setting when that was on
   *  "None (use IDs)" or auto and auto wouldn't find them (geneInfoStep namesPickup). */
  private async geneNames(params: Record<string, unknown> | null | undefined) {
    await geneLabels.refresh();
    const pick = namesPickup(params, geneLabels.saved, geneLabels.cols);
    if (pick) await geneLabels.choose(pick).catch(() => {});
  }

  // ---------------------------------------------------------------- Preprocess: Keep only HVGs

  /** Preprocess (its first slot in the row, else any) when its panel has "Keep only HVGs" (sclab dev28+). */
  private hvgItem(): StepItem | undefined {
    const has = (i: StepItem) => i.step.name === 'preprocess' && i.step.params.some((p) => p.name === 'subset_hvg');
    return this.row.find(has) ?? this.items.find(has);
  }

  /** The size notice's "Keep only HVGs" applies: Preprocess has it, it is off, and an HVG method is selected. */
  get canKeepHvgs(): boolean {
    const it = this.hvgItem();
    const vals = it && this.values[it.key];
    return !!vals && vals.subset_hvg !== true && hasHvgMethod(vals);
  }

  /** The key of Preprocess's item (the chip "Change" opens), '' without it. */
  get hvgKey(): string {
    return this.hvgItem()?.key ?? '';
  }

  /** Preprocess's "Keep only HVGs" is on and in effect: set, with an HVG method selected (the panel shows it off
   *  while no method is, keeping the value). */
  get keepHvgsOn(): boolean {
    const it = this.hvgItem();
    const vals = it && this.values[it.key];
    return !!vals && vals.subset_hvg === true && hasHvgMethod(vals);
  }

  /** Turn Preprocess's "Keep only HVGs" on as a value the user set (so it is sent), and refresh its panel at once:
   *  sclab estimates from the panel's values. false: there is nothing to turn on. */
  async keepOnlyHvgs(): Promise<boolean> {
    const it = this.hvgItem();
    if (!it) return false;
    this.setValue(it.key, 'subset_hvg', true);
    clearTimeout(this.timers[it.key]);
    await this.refreshPanel(it.key);
    return true;
  }

  // ---------------------------------------------------------------- selection

  pick(name: string) {
    this.sel = name;
    if (!this.inRow(name)) this.offId = name;
    ui.openTab('step');
  }

  // ---------------------------------------------------------------- running

  /** What to install before a run: the step's (steps.list, a step not installed) or its current params' (panel_state
   *  `needs`, a method not installed). */
  installOffer(name: string): InstallOffer | null {
    // Doublet detection: each method's own "Install…" (the Methods group), never a step-wide "Install and run"
    if (this.isDetection(name)) return this.schema(name)?.install ?? null;
    return this.schema(name)?.install ?? this.panels[name]?.install ?? null;
  }

  canRun(name: string): boolean {
    const r = this.reasons(name);
    return (
      !this.busy &&
      !hostLock() &&
      !ui.viewOnly &&
      !this.stale &&
      runtime.status === 'ready' &&
      !r.unavailable &&
      !r.blocked &&
      this.estimate(name)?.level !== 'over'
    );
  }

  /** Gene Expression's "Open in Genes tab": its gene (and layer, X) in a Genes tab; false without a gene. */
  openGenes(name: string): boolean {
    const p = this.params(name, true) ?? {};
    if (!String(p.gene_input ?? '').trim()) return false;
    plots.showGeneStep(p);
    ui.section = 'analyze';
    return true;
  }

  /** Whether Gene Expression's button can open its tab: a dataset and a gene. */
  canOpenGenes(name: string): boolean {
    return !!dataset.summary && !!String(this.values[name]?.gene_input ?? '').trim();
  }

  /** A Zarr in view only: the step asks to load the dataset first. Every step for now (LAZY_STEPS_RUN); later sclab's
   *  per-step `needs_load` (panel_state), unknown until the panel came: true. */
  needsLoad(name: string): boolean {
    if (!dataset.lazy) return false;
    return LAZY_STEPS_RUN ? (this.panels[name]?.needs_load ?? true) : true;
  }

  /** Step actions the app draws itself instead of running sclab's (a notebook figure: plotly isn't bundled). True when
   *  `action` is one: it ran here. */
  async viewAction(name: string, action: string): Promise<boolean> {
    if (action !== 'plot_variance_ratio') return false;
    try {
      plots.openVariance(await runtime.backend.call('pca.variance', {}));
    } catch (e) {
      const info = toErrorInfo(e);
      toasts.push('error', `Can't plot variance ratio · ${firstLine(info.message) || info.type}`);
    }
    return true;
  }

  /** A step action button shows: not the ones that drop cells while a Zarr is in view only. */
  actionShown(action: string): boolean {
    return !(dataset.lazy && DROPS_CELLS.has(action));
  }

  canAction(name: string, action: string): boolean {
    const a = this.panels[name]?.actions[action];
    return !!a?.enabled && !this.busy && !this.queueHold && !hostLock() && !ui.viewOnly && !this.stale && runtime.status === 'ready' && !this.reasons(name).unavailable;
  }

  /**
   * Run a step (or one of its actions): install what it needs, save a restore point before long steps, run.
   * Cancel or failure: transactional steps leave the data unchanged; QC and Preprocess restore.
   * `overrides`: values sent instead of the form's (the size check's "Subsample to 20k").
   * Resolves true when it ran and succeeded.
   */
  async run(name: string, action = '', overrides: Record<string, unknown> = {}): Promise<boolean> {
    const was = this.runs[name];
    const start = this.starts;
    const ok = await this.runOnce(name, action, overrides);
    if (action) return ok;
    const end: RunEnd = ok
      ? 'ok'
      : this.starts === start
        ? 'blocked'
        : this.stoppedStart === start + 1
          ? 'stopped'
          : this.runs[name] !== was && this.runs[name]?.st === 'cancelled'
            ? 'cancelled'
            : 'failed';
    for (const f of this.endHooks) {
      try {
        f(name, end);
      } catch {
        // a hook's failure is its own
      }
    }
    return ok;
  }

  private async runOnce(name: string, action: string, overrides: Record<string, unknown>): Promise<boolean> {
    // Gene Expression is a plot action (HANDOFF "Genes plot tab"): "Open in Genes tab", no job, no History entry
    if (!action && this.schema(name)?.name === 'gene_expression') return this.openGenes(name);
    if (action && this.canAction(name, action) && (await this.viewAction(name, action))) return true;
    // a Zarr in view only: running a step asks to load it first (too large: nothing to do)
    if (ui.viewOnly && !action && this.needsLoad(name)) {
      this.askLoad({ run: name });
      return false;
    }
    if (action ? !this.canAction(name, action) : !this.canRun(name)) return false;
    // with a kernel an install changes the user's environment: it asks first (Cancel runs nothing)
    let choice: InstallChoice | undefined;
    const ask = !action && runtime.backend.kind === 'kernel' ? this.installOffer(name) : null;
    if (ask) {
      const c = await packages.confirm(ask.feature);
      if (!c || !this.canRun(name)) return false;
      choice = c;
    }
    const preview = action in PREVIEWS;
    clearTimeout(this.timers[name]);
    const schema = this.schema(name);
    const label = action ? (schema?.actions.find((a) => a.name === action)?.label ?? action) : this.label(name);
    const before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    const ctx: RunCtx = { name, label, before, snapId: null, started: false, start: ++this.starts };
    this.ctx = ctx;
    const started = Date.now();
    this.job = { ...idleJob(), phase: 'running', step: name, action, startedAt: started };
    // UMAP: one sclab run per checked dimension (n_components 2, then 3), in this job; Doublet detection: one per checked
    // method, the others going on when one fails
    let plan: RunPart[] = [];
    let det = false;
    let landed = 0; // runs of this job that wrote their History entry
    let part: RunPart | null = null; // the run in progress
    // Doublet detection: the methods that failed while others went on (their attempts are written once the job ends)
    const failures: { part: RunPart; info: ErrorInfo; at: number; secs: number; time: string }[] = [];
    let lastFailure: unknown = null;
    let partStart = started; // the run in progress began
    const flushFailures = () => {
      for (const f of failures.splice(0)) {
        this.attempts.push({ at: f.at, step: schema?.description || name, ...this.historySlot(name), params: { ...(this.params(name, true) ?? {}), ...f.part.over }, status: 'failed', secs: f.secs, error: `${f.info.type}: ${firstLine(f.info.message)}`, time: f.time });
      }
    };
    let embeddingsBefore: string[] = []; // the plot's choices before the run (showStepPlot)
    let columnsBefore: string[] = [];
    let firstPlot: StepResult['plot'] = null; // the plot the job's first run asked for (sclab dev75 StepResult.plot)
    let plotRes: StepResult['plot'] = null; // the plot to show after the job: the first run's (Doublet detection: the last one's)
    log.event(`${label} · started`);
    const onEvent = (e: BackendEvent) => {
      if (this.ctx !== ctx) return;
      if (e.type === 'log' && e.text.trim()) {
        this.job.lastLine = lastLine(e.text);
        const pct = [...e.text.matchAll(/(\d{1,3})%\|/g)].pop();
        if (pct) this.job.progress = Math.min(100, Number(pct[1])) / 100;
      } else if (e.type === 'progress') {
        // UMAP's presets: one counter over the dimensions too, in place of "UMAP 2D · 1 of 2"
        const all = e.total && part && this.isUmap(name) ? umapProgress(e.label, e.done ?? 0, e.total, plan.map((q) => q.tag as UmapDim), part.tag as UmapDim) : null;
        if (all) this.job.part = '';
        const { label: line, done, total } = all ?? e;
        if (line) this.job.stage = line;
        // a step's own progress (Guided Pseudotime's Open fit: "Fitting path · 2 of 3", one per initialisation)
        if (total) {
          this.job.lastLine = `${line} · ${done ?? 0} of ${total}`;
          this.job.progress = (done ?? 0) / total;
        } else if (!this.job.lastLine) this.job.lastLine = line;
      }
    };
    try {
      const offer = this.installOffer(name);
      if (offer && !action) {
        const usable = await this.install(name, offer.feature, offer.label, choice);
        if (!usable || !this.canRunAfterInstall(name)) {
          this.endJob(); // still blocked (the panel says why)
          return false;
        }
      }
      if (!action && stepKeys(schema ?? ({ name, description: name, label } as StepSchema)).some((k) => RESTORE_POINT.has(k))) {
        await this.saveRestorePoint(ctx);
        // Cancel pressed while the restore point was being written
        if (this.job.phase !== 'saving' && this.job.phase !== 'running') throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
      }
      const prep = !action && schema ? this.prepares[schema.name] : undefined;
      if (prep) {
        const ac = (this.prepAbort = new AbortController());
        try {
          await prep(name, { line: (t) => (this.job.lastLine = t), signal: ac.signal });
        } catch (e) {
          if (ac.signal.aborted) throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
          throw e;
        } finally {
          this.prepAbort = null;
        }
        if (ac.signal.aborted || this.job.phase !== 'running') throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
      }
      plan = !action ? this.runPlan(name, label) : [];
      det = plan[0]?.independent === true;
      ctx.snapId = this.snapId; // the latest restore point, from before this step or earlier
      Object.assign(this.job, { phase: 'running', progress: null, lastLine: '', stage: '' });
      ctx.started = true;
      const params = { ...(this.params(name) ?? {}), ...overrides };
      // "Keep only HVGs" is shown off while no HVG method is selected (the value is kept for when one is): sclab refuses
      // it without a method, so it is not sent then
      if (!action && schema?.name === 'preprocess' && params.subset_hvg === true && !hasHvgMethod(this.values[name])) delete params.subset_hvg;
      embeddingsBefore = embeddings(dataset.summary).map((o) => o.key);
      columnsBefore = colorColumns(dataset.summary);
      if (!action && schema?.name === 'attach_metadata') this.attached = { id: this.attached.id + 1, columns: [] };
      let res!: StepResult;
      let first: StepResult | null = null; // the first run of a job of several
      // a run or an action that recorded no History entry (a preview, a plot-only action): no run status, no "done"
      let quiet = preview;
      if (action) {
        const n0 = dataset.summary?.history.length ?? null;
        res = await runtime.backend.call('step.action', { step: this.target(name).step, action, params }, { onEvent });
        dataset.summary = res.summary;
        quiet ||= !recorded(res);
        if (!quiet) this.land(res, (Date.now() - started) / 1000, false, n0);
      } else {
        for (const [i, d] of (plan.length ? plan : [null]).entries()) {
          part = d;
          // UMAP with several presets counts its runs in one line (umapProgress): no line per dimension
          if (d && plan.length > 1 && !(this.isUmap(name) && this.presetRuns(name) > 1)) Object.assign(this.job, { part: d.line, chipPart: d.chip, lastLine: '', progress: null });
          const t0 = i ? Date.now() : started; // the first run counts from the job's start, as any step
          partStart = t0;
          const n0 = dataset.summary?.history.length ?? null;
          try {
            // Doublet detection: sclab's values for this method are its own (what another method's section set is dropped)
            if (det && d) await this.askDetection(name, d.over);
            const extra = schema && this.runExtras[schema.name] ? await this.runExtras[schema.name](name) : {};
            res = await runtime.backend.call('step.run', { ...extra, ...this.target(name), params: d ? { ...(det ? {} : params), ...overrides, ...d.over } : params }, { onEvent });
          } catch (e) {
            const info = toErrorInfo(e);
            // a method that failed: the others go on (a cancel, a Stop or an install ends the job)
            if (!d?.independent || plan.length < 2 || isInterrupt(info.type) || e instanceof InstallError) throw e;
            failures.push({ part: d, info, at: dataset.summary?.history.length ?? before.length, secs: (Date.now() - t0) / 1000, time: new Date().toISOString() });
            log.event(`${label} · ${d.tag} failed · ${info.type}: ${firstLine(info.message)}`);
            lastFailure = e;
            continue;
          }
          if (!first) firstPlot = res.plot ?? null;
          first ??= res;
          plotRes = det ? (res.plot ?? null) : firstPlot;
          if (schema?.name === 'attach_metadata') this.attached = { id: this.attached.id, columns: res.looks_categorical ?? [] };
          this.land(res, (Date.now() - t0) / 1000, landed > 0, n0);
          landed++;
          // Doublet detection: Stop keeps the methods that finished (the restore replays them) and stops before the rest
          if (det && d) {
            ctx.before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
            ctx.label = plan[i + 1] ? DET_TEXT.row(label, plan[i + 1].tag) : label;
          }
        }
        // every method failed: the usual failed state (the last one's error; the earlier attempts are written here)
        if (!landed && failures.length) {
          failures.pop(); // the catch below writes this one's attempt
          flushFailures();
          throw lastFailure;
        }
      }
      // Doublet detection with a method failed: the others' results stand; the strip says which one failed
      const partial = failures.length > 0 ? failures[failures.length - 1] : null;
      const failedTags = failures.map((f) => f.part.tag);
      flushFailures();
      const secs = (Date.now() - started) / 1000;
      // the library files it read record this step (Settings → Files, Used by)
      if (!action) {
        const tg = this.target(name);
        void files.noteUse(first!.entry?.params ?? params, { dataset: dataset.summary?.name ?? '', step: tg.step, slot: tg.slot ?? null, label });
      }
      if (!action) {
        // the main plot follows the first run: 2D when 2D ran (3D alone: 3D); Doublet detection: the label column of the last
        // method that finished; the plot it asked for (its slot's merged in by sclab) overrides the built-in rule
        const wrote = (det ? res.entry?.params : first!.entry?.params) ?? this.params(name, true);
        plots.showStepPlot(embeddingsBefore, schema?.name ?? name, plan.length && !det ? { ...wrote, ...plan[0].over } : wrote, { workflow: workflows.active?.plot, requested: plotRes, columnsBefore });
      } else if (res.plot) {
        // an action that asked for a plot (a plugin's violins): shown, whatever the user did to the plot before
        plots.showStepPlot(embeddingsBefore, schema?.name ?? name, null, { requested: res.plot, columnsBefore, action: true });
      }
      if (partial) this.runs[name] = { st: 'failed', error: partial.info, method: partial.part.tag, time: secs, at: Date.now() };
      else if (!quiet) this.runs[name] = { st: 'ok', time: secs, at: Date.now() };
      if (!action) {
        // Attach Metadata: the form is ready for the next table (the run's params are in History as recorded)
        if (schema?.name === 'attach_metadata') this.clearTable(name, params.path);
        this.ranWith[name] = this.settingsSig(name);
      }
      if (!quiet || PREVIEWS[action]) this.changed = true;
      this.endJob();
      log.event(`${label} · done · ${fmtSec(secs)}`);
      // a Keep / Drop slot: "Kept 71 of 300 cells"
      const kept = !action && schema?.name === KEEP_DROP_STEP && res.entry ? keepDropDone(res.entry) : '';
      const ranTags = plan.map((q) => q.tag);
      if (partial) {
        toasts.push('error', DET_TEXT.partial(label, failedTags, ranTags.filter((t) => !failedTags.includes(t))), null, failKey(name));
      } else if (!quiet && !action && schema && this.doneToasts[schema.name]?.(name, landed)) {
        const t = this.doneToasts[schema.name](name, landed)!;
        toasts.push('success', t.text, t.act);
      } else if (!quiet) toasts.push('success', kept || (!action && res.done) || `${label} done${det ? DET_TEXT.done(ranTags) : doneTag(plan.map((q) => q.tag as UmapDim))} · ${fmtSec(secs)}`);
      // Gene Expression changes no data: its run shows the gene (the main plot, or a "CD3E vs total_counts" tab)
      if (!action && schema?.name === 'gene_expression') plots.showGeneStep(res.entry?.params ?? this.params(name, true) ?? {});
      await this.refreshAll();
      // Attach gene info: the gene names setting on "None (use IDs)" or auto picks up a names / descriptions column it added
      if (!action && schema?.name === GENE_INFO_STEP) await this.geneNames(res.entry?.params);
      await results.reload();
      tables.prune();
      // after QC or Subsample: the size check of the rest of the pipeline (notice at >= 75% of the limit)
      if (!action) void sizeCheck.ran(schema?.name ?? name, name, res.summary.history);
      if (!action) for (const f of this.ranHooks) f(name);
      return !partial;
    } catch (e) {
      flushFailures(); // the methods that failed before this one ended the job
      if (this.ctx !== ctx) return false;
      const info = toErrorInfo(e);
      if (info.type === 'Stopped' || this.job.phase === 'restoring') return false; // stop() takes over
      if (e instanceof InstallError && runtime.backend.kind === 'kernel' && isInterrupt(e.info.type)) {
        // Stop of a kernel install: the manager's processes ended, some packages may be in
        log.event(`${label} · install of ${e.label} stopped`);
        this.endJob();
        toasts.push('warning', 'Install stopped · the environment may be left partly installed');
        return false;
      }
      if (e instanceof InstallError) {
        const why = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : firstLine(e.info.message);
        this.runs[name] = { st: 'failed', error: { type: e.info.type, message: `Can't install ${e.label} · ${why}` }, install: true, at: Date.now() };
        log.event(`${label} · install of ${e.label} failed · ${why}`);
        this.endJob();
        return false;
      }
      const cancelled = info.type === 'Cancelled' || info.type === 'KeyboardInterrupt';
      const ranFor = { time: (Date.now() - started) / 1000, at: Date.now() };
      const record: RunRecord = cancelled ? { st: 'cancelled', ...ranFor } : { st: 'failed', error: info, ...ranFor };
      const errText = `${info.type}: ${firstLine(info.message)}`;
      log.event(`${label} · ${cancelled ? 'canceled' : `failed · ${errText}`}`);
      if (preview) {
        // no History attempt and no run status: the step itself didn't run
        this.endJob();
        if (cancelled) toasts.push('info', `${label} canceled`);
        else toasts.push('error', `${label} failed · ${errText}`, null, failKey(name));
        return false;
      }
      this.attempts.push({
        at: det ? (dataset.summary?.history.length ?? before.length) : before.length + landed, // after the runs of this job that landed
        step: schema?.description || name,
        ...this.historySlot(name),
        params: { ...(this.params(name, true) ?? {}), ...(part?.over ?? {}) }, // what History shows for the attempt
        status: cancelled ? 'cancelled' : 'failed',
        secs: (Date.now() - (det ? partStart : started)) / 1000,
        error: cancelled ? null : errText,
        time: new Date().toISOString(),
      });
      if (landed && landed < plan.length && !this.restoresAfter(name)) {
        // UMAP 3D failed or canceled after 2D landed: 2D stays (sclab wrote its entry), the plot follows it. Doublet detection
        // canceled in a later method: the methods that finished stay, the rest don't run; the plot follows the last one
        this.runs[name] = record;
        const lastRan = det ? (dataset.summary?.history ?? []).findLast((h) => h.step === schema?.description && (h.status ?? 'success') === 'success') : null;
        plots.showStepPlot(embeddingsBefore, schema?.name ?? name, det ? (lastRan?.params ?? null) : plan[0].over, { workflow: workflows.active?.plot, requested: det ? plotRes : firstPlot, columnsBefore });
        const at = det ? `${label} · ${part?.tag}` : `${label} ${part?.tag}`;
        const keptTags = det ? plan.slice(0, landed).map((q) => q.tag) : [plan[0].tag];
        try {
          await this.refreshAll();
          await results.reload();
          tables.prune();
        } catch {
          // panels and results refresh on their next use
        }
        this.endJob();
        // Doublet detection (designer 2026-12-21): "· doubletdetection stopped · scrublet done"; UMAP keeps its wording
        if (det) {
          if (cancelled) toasts.push('info', DET_TEXT.stopped(at, keptTags));
          else toasts.push('error', DET_TEXT.partialAt(at, keptTags), null, failKey(name));
        } else if (cancelled) toasts.push('info', `${at} canceled · ${keptTags.join(', ')} kept`);
        else toasts.push('error', `${at} failed · ${keptTags.join(', ')} kept`, null, failKey(name));
        return false;
      }
      if (!ctx.started || !this.restoresAfter(name)) {
        this.runs[name] = record;
        this.endJob();
        if (cancelled) toasts.push('info', `${label} canceled · data unchanged`);
        else toasts.push('error', `${label} failed · data unchanged · ${errText}`, null, failKey(name));
        return false;
      }
      await this.restore(ctx, { stop: false, outcome: cancelled ? 'cancelled' : 'failed', errText, record });
      return false;
    }
  }

  /** One of sclab's selection steps can run (Keep / Drop, Label): nothing running, Python ready, data trustworthy, not
   *  view only. */
  get canRunBasic(): boolean {
    return !this.queueHold && this.canFollow;
  }

  /** The second basic step of one action (Label's new column, then its cells) can start: queued steps wait for it. */
  private get canFollow(): boolean {
    return !this.busy && !hostLock() && !ui.viewOnly && !this.stale && runtime.status === 'ready';
  }

  /**
   * Run one of sclab's basic steps that the step list leaves out (filter_rows, apply_label: the Select tab's Keep /
   * Drop and Label) as a job titled `label` ("Keep selected"): History, the dataset summary, the plots and the results
   * follow as after any step. They change nothing when refused or cancelled (sclab checks before it changes the data).
   * The caller toasts on success. Resolves true when it ran and succeeded.
   */
  async runBasic(step: string, params: Record<string, unknown>, label: string, o: { follows?: boolean; left?: string } = {}): Promise<boolean> {
    if (!(o.follows ? this.canFollow : this.canRunBasic)) return false;
    this.basicPlot = null;
    const before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    const ctx: RunCtx = { name: label, label, before, snapId: this.snapId, started: true };
    this.ctx = ctx;
    const started = Date.now();
    this.job = { ...idleJob(), phase: 'running', step: label, startedAt: started };
    log.event(`${label} · started`);
    try {
      const res = await runtime.backend.call('step.run', { step, params });
      const secs = (Date.now() - started) / 1000;
      dataset.summary = res.summary;
      this.basicPlot = res.plot ?? null;
      if (recorded(res)) {
        const at = res.summary.history.length - 1;
        this.durations.set(at, secs);
        this.runInfo[at] = { secs, shape: [res.summary.n_obs, res.summary.n_vars] };
      }
      this.changed = true;
      log.event(`${label} · done · ${fmtSec(secs)}`);
      // the job card stays (and the Select tab stays locked) while the panels and results catch up with the new data:
      // those Python calls take seconds, with no other sign that anything runs. The step itself has succeeded, so a
      // failure or a Cancel here is not the step's.
      try {
        await this.refreshAll();
        await results.reload();
        tables.prune();
      } catch {
        // panels and results refresh on their next use
      }
      if (this.ctx !== ctx || this.job.phase === 'restoring') return false; // stop() took over
      this.endJob();
      return true;
    } catch (e) {
      if (this.ctx !== ctx) return false;
      const info = toErrorInfo(e);
      if (info.type === 'Stopped' || this.job.phase === 'restoring') return false; // stop() takes over
      const cancelled = info.type === 'Cancelled' || info.type === 'KeyboardInterrupt';
      const errText = `${info.type}: ${firstLine(info.message)}`;
      log.event(`${label} · ${cancelled ? 'canceled' : `failed · ${errText}`}`);
      this.attempts.push({
        at: before.length,
        step,
        params,
        status: cancelled ? 'cancelled' : 'failed',
        secs: (Date.now() - started) / 1000,
        error: cancelled ? null : errText,
        time: new Date().toISOString(),
      });
      this.endJob();
      // `left`: what stays changed, when an earlier step of the same action ran
      const left = o.left ?? 'data unchanged';
      if (cancelled) toasts.push('info', `${label} canceled · ${left}`);
      else toasts.push('error', `${label} failed · ${left} · ${errText}`, null, failKey(step));
      return false;
    }
  }

  /** Excel export can start: nothing running, Python ready, data trustworthy (View only allowed: it changes nothing). */
  get canExport(): boolean {
    return !this.busy && !this.queueHold && !this.stale && runtime.status === 'ready';
  }

  /**
   * All contrasts of a result as .xlsx (`result.xlsx`), run as a job: the job card with elapsed time and Cancel, Run
   * blocked meanwhile. Not a step: nothing in History; the log's Events record it. Saves the file when done.
   */
  async exportExcel(info: ResultInfo) {
    if (!this.canExport) return;
    const id = ++this.exportSeq;
    const n = testedGroups(info).length;
    const what = `${n} ${n === 1 ? 'contrast' : 'contrasts'}`;
    const before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    // Stop restarts Python: the restore brings the data back as it is now
    const ctx: RunCtx = { name: '', label: EXCEL_LABEL, before, snapId: this.snapId, started: true, export: true };
    this.ctx = ctx;
    const started = Date.now();
    this.job = { ...idleJob(), phase: 'running', startedAt: started, export: { id, kind: 'excel', key: info.key, name: info.name, contrasts: n } };
    log.event(`${EXCEL_LABEL} · ${info.name} · started · ${what}`);
    const mine = () => this.ctx === ctx && this.job.export?.id === id && this.job.phase !== 'restoring';
    const onEvent = (e: BackendEvent) => {
      if (mine() && e.type === 'log' && e.text.trim()) this.job.lastLine = lastLine(e.text);
    };
    try {
      const res = await runtime.backend.call('result.xlsx', { key: info.key }, { onEvent });
      if (!mine()) return; // stopped, or the dataset was closed
      this.endJob();
      const secs = (Date.now() - started) / 1000;
      saveBytes(`${baseName(dataset.summary?.name)}.${res.filename || `${info.key}.xlsx`}`, res.bytes, XLSX_MIME);
      log.event(`${EXCEL_LABEL} · ${info.name} · done · ${fmtSec(secs)} · ${fmtSize(res.bytes.byteLength)}`);
      toasts.push('success', `${info.name} saved as Excel`);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped' || !mine()) return; // stop() takes over
      this.endJob();
      if (err.type === 'Cancelled' || err.type === 'KeyboardInterrupt') {
        log.event(`${EXCEL_LABEL} · canceled`);
        toasts.push('info', 'Excel export canceled · nothing saved');
      } else {
        const why = firstLine(err.message) || err.type;
        log.event(`${EXCEL_LABEL} · failed · ${err.type}: ${why}`);
        toasts.push('error', `Can't export Excel · ${why}`, { label: 'Open log', run: () => ui.openLog('errors') });
      }
    }
  }

  /** Why the dataset can't be exported as .h5ad now ('' = it can): a Zarr in view only has to be loaded first. */
  get exportH5adBlock(): string {
    if (this.job.export) return exportingText(this.job.export);
    if (this.busy || this.queueHold) return 'Step running';
    if (this.stale || runtime.status !== 'ready') return 'Python not ready';
    if (dataset.lazy) return LOAD_FIRST;
    return '';
  }

  /** Why a dataset's browser copy can't be exported now ('' = it can): the open dataset needn't be loaded. */
  get exportCopyBlock(): string {
    if (this.job.export) return exportingText(this.job.export);
    if (this.busy || this.queueHold) return 'Step running';
    if (this.stale || runtime.status !== 'ready') return 'Python not ready';
    return '';
  }

  /**
   * The dataset with every result as `<name>.h5ad` (`dataset.export_h5ad`), run as a job like the Excel export: job card
   * with elapsed time and Cancel, Run blocked meanwhile, nothing in History, logged under Events. The file is saved when
   * done; the toast "Export ready: <file>" keeps it for another Download until the next export.
   */
  async exportH5ad(copy?: H5adCopy) {
    if (copy ? this.exportCopyBlock : this.exportH5adBlock) return;
    const id = ++this.exportSeq;
    const file = `${baseName(copy ? copy.name : dataset.summary?.name)}.h5ad`;
    const before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    const ctx: RunCtx = { name: '', label: H5AD_LABEL, before, snapId: this.snapId, started: true, export: true };
    this.ctx = ctx;
    const started = Date.now();
    this.job = { ...idleJob(), phase: 'running', startedAt: started, export: { id, kind: 'h5ad', key: '', name: file, contrasts: 0 } };
    log.event(`${H5AD_LABEL} · ${file} · started`);
    const mine = () => this.ctx === ctx && this.job.export?.id === id && this.job.phase !== 'restoring';
    // a kernel writes the file on its side, then this browser downloads it ("Downloading from the kernel · 120 of 480 MB")
    const kernel = runtime.isKernel;
    let warned = false;
    const onEvent = (e: BackendEvent) => {
      if (!mine()) return;
      if (e.type === 'log' && e.text.trim()) this.job.lastLine = lastLine(e.text);
      if (e.type !== 'progress' || !kernel || this.job.phase !== 'running') return;
      if (e.label === 'Writing') {
        this.job.progress = null;
        this.job.lastLine = 'Writing on the kernel';
      } else if (e.label === 'Downloading' && e.total) {
        this.job.progress = (e.done ?? 0) / e.total;
        this.job.lastLine = `Downloading from the kernel · ${sizePair(e.done ?? 0, e.total)}`;
        if (!warned && e.total > BIG_DOWNLOAD) {
          warned = true;
          toasts.push('warning', `Large download · ${fmtSize(e.total)} stays in browser memory until saved`);
        }
      }
    };
    try {
      const res = copy
        ? await runtime.backend.call('snapshot.export', { id: copy.id, dir: copy.dir, ...(copy.place ? { place: copy.place } : {}) }, { onEvent })
        : await runtime.backend.call('dataset.export_h5ad', {}, { onEvent });
      if (!mine()) return; // stopped, or the dataset was closed
      this.endJob();
      const secs = (Date.now() - started) / 1000;
      const blob = 'blob' in res && res.blob ? res.blob : new Blob([res.bytes as Uint8Array<ArrayBuffer>], { type: 'application/x-hdf5' });
      this.exportBlob = { id, blob };
      saveBlob(file, blob);
      if (copy) copy.done();
      else for (const h of this.exportedHooks) h(file);
      log.event(`${H5AD_LABEL} · ${file} · done · ${fmtSec(secs)} · ${fmtSize(blob.size)}${copy ? ' · from browser storage' : ''}`);
      toasts.push('success', `Export ready: ${file}`, {
        label: 'Download',
        run: () => {
          if (this.exportBlob?.id === id) saveBlob(file, this.exportBlob.blob);
          else toasts.push('info', 'Newer export made · export again');
        },
      });
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped' || !mine()) return; // stop() takes over
      this.endJob();
      if (err.type === 'Cancelled' || err.type === 'KeyboardInterrupt') {
        log.event(`${H5AD_LABEL} · canceled`);
        toasts.push('info', kernel && !copy ? 'Download canceled · temporary file removed' : '.h5ad export canceled · nothing saved');
      } else {
        const why = firstLine(err.message) || err.type;
        log.event(`${H5AD_LABEL} · failed · ${err.type}: ${why}`);
        toasts.push('error', `Can't export .h5ad · ${why}`, { label: 'Open log', run: () => ui.openLog('errors') });
      }
    }
  }

  /** Saving to S3 (state/s3save.svelte.ts runs it): an export job like the .h5ad one (Run blocked, nothing in History,
   *  Stop restores the data). Returns the job's id, 0 when an export can't start now. */
  beginS3Save(file: string, copy: boolean): number {
    if (copy ? this.exportCopyBlock : this.exportH5adBlock) return 0;
    const id = ++this.exportSeq;
    const before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    this.ctx = { name: '', label: exportLabel({ kind: 's3' }), before, snapId: this.snapId, started: true, export: true };
    this.job = { ...idleJob(), phase: 'running', startedAt: Date.now(), export: { id, kind: 's3', key: '', name: file, contrasts: 0 } };
    return id;
  }

  /** The S3 save `id` still runs (not stopped, not replaced). */
  s3SaveIs(id: number): boolean {
    return this.job.export?.kind === 's3' && this.job.export.id === id && this.job.phase !== 'restoring';
  }

  endS3Save(id: number) {
    if (this.s3SaveIs(id)) this.endJob();
  }

  /** Saving to the server's files with a kernel (state/serverSave.svelte.ts): an export job like the S3 save. Returns
   *  the job's id, 0 when an export can't start now. */
  beginServerSave(file: string): number {
    if (this.exportH5adBlock) return 0;
    const id = ++this.exportSeq;
    const before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    this.ctx = { name: '', label: exportLabel({ kind: 'server' }), before, snapId: this.snapId, started: true, export: true };
    this.job = { ...idleJob(), phase: 'running', startedAt: Date.now(), export: { id, kind: 'server', key: '', name: file, contrasts: 0 } };
    return id;
  }

  /** The server save `id` still runs (not stopped, not replaced). */
  serverSaveIs(id: number): boolean {
    return this.job.export?.kind === 'server' && this.job.export.id === id && this.job.phase !== 'restoring';
  }

  endServerSave(id: number) {
    if (this.serverSaveIs(id)) this.endJob();
  }

  // ---------------------------------------------------------------- loading a Zarr opened in view only

  /** Why a Zarr in view only can't be loaded now ('' = it can). */
  get loadBlock(): string {
    const lz = dataset.lazy;
    if (!lz) return 'Loaded';
    if (lz.tooLarge) return 'Too large to load · view only';
    if (this.job.phase === 'restoring') return 'Restoring';
    if (this.busy) return this.job.export ? exportingText(this.job.export) : this.job.load ? LOAD_TITLE : 'Step running';
    if (this.stale || runtime.status !== 'ready') return 'Python not ready';
    return '';
  }

  /** Turning View only off, or a step picked or run while a Zarr is in view only: "Load into memory · 1.8 GB · about
   *  15 s" first (LayoutB askLoad). */
  askLoad(then: AfterLoad = {}) {
    if (this.loadBlock) return;
    ui.closeCatalog();
    this.loadAsk = then;
  }

  closeLoadAsk() {
    this.loadAsk = null;
  }

  /** The dialog's Load. */
  confirmLoad() {
    const then = this.loadAsk ?? {};
    this.loadAsk = null;
    void this.loadDataset(then);
  }

  /**
   * Read the Zarr opened in view only into memory (`dataset.load`) as the job "Loading dataset": a determinate bar
   * ("0.9 / 1.8 GB"), Cancel (stays view only), Stop (Python restarts, the Zarr reopens in view only). Then a compute
   * session: View only off, toast "Dataset loaded", and the step that asked opens or runs. Not in History.
   */
  async loadDataset(then: AfterLoad = {}) {
    if (this.loadBlock) return;
    const total = dataset.lazy!.bytes;
    const before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    const ctx: RunCtx = { name: '', label: LOAD_LABEL, before, snapId: null, started: true, load: true };
    this.ctx = ctx;
    const started = Date.now();
    this.job = { ...idleJob(), phase: 'running', startedAt: started, load: { total }, progress: 0, lastLine: bytesPair(0, total) };
    log.event(`${LOAD_TITLE} · started · ${fmtSize(total)}`);
    const mine = () => this.ctx === ctx && this.job.phase !== 'restoring';
    const onEvent = (e: BackendEvent) => {
      if (!mine() || e.type !== 'progress' || !e.total) return;
      this.job.progress = (e.done ?? 0) / e.total;
      this.job.lastLine = bytesPair(e.done ?? 0, e.total);
    };
    try {
      const summary = await runtime.backend.call('dataset.load', { workflow: await workflows.refFor() }, { onEvent });
      if (!mine()) return; // stopped, or the dataset was closed
      dataset.loaded(summary);
      this.endJob();
      const secs = (Date.now() - started) / 1000;
      log.event(`${LOAD_TITLE} · done · ${fmtSec(secs)}`);
      ui.setViewOnly(false);
      toasts.push('success', 'Dataset loaded');
      await this.load(); // panels on the real data now
      const key = then.run ?? then.open;
      if (key && this.item(key)) {
        ui.section = 'analyze';
        this.pick(key);
        if (then.run) await this.run(key);
      }
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped' || !mine()) return; // stop() takes over
      this.endJob();
      if (isInterrupt(err.type)) {
        log.event(`${LOAD_TITLE} · canceled`);
        toasts.push('info', 'Loading canceled · view only');
      } else {
        const why = firstLine(err.message) || err.type;
        log.event(`${LOAD_TITLE} · failed · ${err.type}: ${why}`);
        toasts.push('error', `Can't load dataset · ${why}`, { label: 'Open log', run: () => ui.openLog('errors') });
      }
    }
  }

  /** Stop during a load (or Reopen after the source was lost): restart Python if asked, reopen the Zarr in view only. */
  private async reopenLazy(ctx: RunCtx, restart: boolean) {
    if (this.cancelTimer) clearTimeout(this.cancelTimer);
    this.cancelTimer = null;
    this.ctx = ctx;
    this.job = {
      ...this.job,
      phase: 'restoring',
      progress: null,
      restore: { stop: restart, kind: 'replay', stage: restart ? 'boot' : 'reopen', to: '', replay: '' },
    };
    const r = this.job.restore!;
    log.event(`Restore · reopen in view only${restart ? ' · after Stop' : ''}`);
    try {
      if (restart) await runtime.restart();
      r.stage = 'reopen';
      let staged;
      try {
        staged = await dataset.restage();
      } catch (e) {
        if (toErrorInfo(e).type === 'Stopped') throw e;
        this.sourceLost(ctx, restart);
        return;
      }
      await dataset.reopenView(staged, await workflows.refFor());
      this.stale = false;
      await this.load();
      this.endJob();
      ui.setViewOnly(true);
      if (restart) toasts.push('info', 'Loading canceled · view only');
      else toasts.push('info', 'Dataset reopened · view only');
    } catch (e) {
      const info = toErrorInfo(e);
      this.stale = true;
      this.endJob();
      toasts.push('error', `Restore failed · ${info.type}: ${firstLine(info.message)}`, {
        label: 'Reopen dataset',
        run: () => this.reopenAfterLoss(ctx),
      });
    }
  }

  /** An item's slot as the history records it: only a further slot (its key is not the step's name). */
  private historySlot(key: string): { slot?: string } {
    const it = this.item(key);
    // a Keep / Drop slot's: always (sclab: the selection controls' Keep / Drop records none)
    return it?.slot && (it.key !== it.step.name || it.step.name === KEEP_DROP_STEP) ? { slot: it.slot } : {};
  }

  /** QC and Preprocess are not transactional: after a Cancel or failure the app restores the data. */
  restoresAfter(name: string): boolean {
    const s = this.schema(name);
    return !!s && stepKeys(s).some((k) => NOT_TRANSACTIONAL.has(k));
  }

  /** packages.install, then steps.list again (the step is available now) and its real panel. Kernel: `choice` is the
   *  confirm's answer; an install the kernel had an old version of imported needs a restart first (toast "Installed
   *  scrublet · restart the kernel to use it" + Restart kernel): false, the step doesn't run. */
  private async install(name: string, feature: string, what: string, choice?: InstallChoice): Promise<boolean> {
    Object.assign(this.job, { phase: 'installing', install: what, progress: 0, lastLine: `Installing ${what}` });
    let restart = false;
    try {
      restart = !!(await packages.install(feature, (p) => (this.job.progress = p), choice)).restart?.length;
    } catch (e) {
      const info = toErrorInfo(e);
      if (info.type === 'Stopped') throw e;
      throw new InstallError(what, info);
    }
    this.setList(await runtime.backend.call('steps.list', {}));
    await this.refreshPanel(name);
    if (restart) toasts.push('warning', `Installed ${what} · restart the kernel to use it`, { label: 'Restart kernel', run: () => kernelRestart.ask() });
    return !restart;
  }

  private canRunAfterInstall(name: string): boolean {
    const r = this.reasons(name);
    const s = this.schema(name);
    return !!s?.available && !r.unavailable && !r.blocked && this.estimate(name)?.level !== 'over';
  }

  /** Restore point before a long step, when browser storage is usable. Skipped silently otherwise (replay is the fallback). */
  private async saveRestorePoint(ctx: RunCtx): Promise<string | null> {
    try {
      const st = await runtime.backend.call('snapshot.status', {});
      if (!st.available) return null;
      if (st.quota_bytes != null && st.usage_bytes != null && st.quota_bytes - st.usage_bytes < this.snapBytes) return null;
    } catch (e) {
      if (isInterrupt(toErrorInfo(e).type)) throw e;
      return null;
    }
    const s = this.schema(ctx.name);
    const id = `before-${ctx.before.length}-${key(s?.description || ctx.name)}`;
    this.job.phase = 'saving';
    const at = ctx.before.length;
    const save = async () => {
      const info = await runtime.backend.call('snapshot.save', { id });
      this.snapId = id;
      this.snapAt = at;
      this.snapBytes = info.bytes;
      this.snapOwn = null;
      this.restorePointReplaced();
      log.event(`Restore point saved · before ${ctx.label} · ${fmtSize(info.bytes)}`);
      return id;
    };
    // its Retry: the same restore point while the data is still as it was (no step since, none running); else the
    // next long step takes its own
    const retry = async () => {
      if (this.job.phase !== 'idle' || (dataset.summary?.history.length ?? -1) !== at) return;
      await storagePlace.restorePoint(this.snapBytes || null, save, null).catch(() => {});
    };
    try {
      // in the folder: over 2 s, the strip "Saving restore point · 1.2 GB"; a failure, "Restore point not saved · …"
      return await storagePlace.restorePoint(this.snapBytes || null, save, retry);
    } catch (e) {
      if (isInterrupt(toErrorInfo(e).type)) throw e;
      return null;
    }
  }

  /**
   * Bring the data back to before `ctx`'s step: from its restore point, else reopen the source and replay
   * the history before it, one entry at a time. After Stop, Python restarts first.
   */
  private async restore(
    ctx: RunCtx,
    o: { stop: boolean; outcome: 'cancelled' | 'failed' | 'stopped' | 'reopened' | 'back'; errText?: string; record?: RunRecord; reopen?: string; after?: () => void },
  ) {
    if (this.cancelTimer) clearTimeout(this.cancelTimer);
    this.cancelTimer = null;
    this.ctx = ctx;
    const useSnap = this.useSnap(ctx);
    this.job = {
      ...this.job,
      phase: 'restoring',
      step: ctx.name,
      progress: null,
      restore: { stop: o.stop, kind: useSnap ? 'snapshot' : 'replay', stage: o.stop ? 'boot' : useSnap ? 'snapshot' : 'reopen', to: ctx.label, replay: '', ...(o.reopen ? { reopen: o.reopen } : {}) },
    };
    const r = this.job.restore!;
    log.event(`Restore · before ${ctx.label} · ${useSnap ? 'from restore point' : 'reopen and replay'}${o.stop ? ' · after Stop' : ''}`);
    try {
      if (o.stop) await runtime.restart();
      let summary: DatasetSummary | null = null;
      let from = this.replayFrom(ctx, false);
      if (useSnap) {
        r.stage = 'snapshot';
        try {
          // the app's workflow, never the one stored in the restore point
          summary = await runtime.backend.call('snapshot.restore', { id: ctx.snapId!, workflow: await workflows.refFor(), ...(this.snapOwn ?? {}) });
          from = this.replayFrom(ctx, true);
        } catch (e) {
          if (toErrorInfo(e).type === 'Stopped') throw e;
          r.kind = 'replay'; // restore point gone or unreadable: reopen and replay instead
        }
      }
      if (!summary) {
        r.stage = 'reopen';
        let staged;
        try {
          staged = await dataset.restage();
        } catch (e) {
          if (toErrorInfo(e).type === 'Stopped') throw e;
          this.sourceLost(ctx, o.stop);
          return;
        }
        summary = await dataset.reopen(staged, await workflows.refFor());
      }
      // replay forward to just before the step (from the restore point, or from the source)
      const entries = ctx.before.slice(from).filter(replayable);
      let lostFrom = -1;
      let outside = false;
      if (entries.length) {
        r.stage = 'replay';
        for (let i = 0; i < entries.length; i++) {
          // a change made outside the app (a notebook): its code isn't recorded, the replay stops there
          if (entries[i].step === OUTSIDE_STEP) {
            lostFrom = i;
            outside = true;
            break;
          }
          const label = this.historyLabel(entries[i].step, entries[i].slot, entries[i].slot_label);
          r.replay = `${i + 1}/${entries.length} · ${label}`;
          try {
            // the library files it names: this library's copies, or the replay stops here ("changed", "missing")
            const fc = await checkEntryFiles(runtime.backend, entries[i]);
            if (fc.problem) {
              // a hosted file not in Files (gene info): Download fetches it, then the replay goes on from here
              const dl = await replayDownloadFor(entries[i], fc.problem);
              if (dl) {
                const rest = entries.slice(i);
                offerDownload(label, dl, () => this.replayOnAfterDownload(rest));
              } else toasts.push('warning', FILES_TEXT.replayStopped(label, fc.problem.name, fc.problem.status));
              lostFrom = i;
              break;
            }
            summary = await runtime.backend.call('session.replay', { entries: [fc.entry] });
          } catch (e) {
            if (toErrorInfo(e).type === 'Stopped') throw e;
            // an entry recorded with an R backend while R is off (sclab dev76): "Turn on R methods" goes on from here
            if (isUsesR(e)) {
              const rest = entries.slice(i);
              rMethods.replayStopped(label, () => this.replayOn(rest));
              lostFrom = i;
              break;
            }
            // sclab refused the entry before applying it: a file it read that is missing or changed (a File param's
            // record), a gene table whose source can't be read again: its reason
            const why = replayRefusal(toErrorInfo(e).message);
            if (why) toasts.push('warning', FILES_TEXT.replayRefused(label, why));
            // a start over whose kept columns are stored nowhere any more (docs/contracts/start-over.md): say so
            else if (toErrorInfo(e).type === 'KeptGone') toasts.push('warning', firstLine(toErrorInfo(e).message));
            lostFrom = i;
            break;
          }
        }
      }
      dataset.summary = summary;
      this.stale = false;
      await this.load();
      const to = lostFrom >= 0 ? this.historyLabel(entries[lostFrom].step, entries[lostFrom].slot, entries[lostFrom].slot_label) : ctx.label;
      if (o.record) this.runs[ctx.name] = { ...o.record, restored: to };
      o.after?.();
      this.endJob();

      const lost = lostFrom >= 0 ? entries.length - lostFrom : 0;
      const tail = lost ? ` · ${fmtCount(lost, 'later step')} lost` : '';
      if (o.reopen) {
        runtime.dataBack(); // the kernel has the data again
        toasts.push(lost ? 'warning' : 'success', `Reopened ${o.reopen}${tail}`);
      }
      else if (o.outcome === 'back') toasts.push(lost ? 'warning' : 'success', `${SO_TEXT.undone}${tail}`);
      else if (o.outcome === 'cancelled') toasts.push(lost ? 'warning' : 'info', `${ctx.label} canceled · restored to before ${to}${tail}`);
      else if (o.outcome === 'failed') toasts.push('error', `${ctx.label} failed · restored to before ${to}${tail} · ${o.errText}`, null, failKey(ctx.name));
      else if (ctx.export && o.outcome === 'stopped') toasts.push('warning', `${ctx.label} stopped · nothing saved${tail}`);
      else toasts.push('warning', `Restored to before ${to}${tail}`);
      if (outside) toasts.push('warning', LAB.replayStops);
    } catch (e) {
      const info = toErrorInfo(e);
      this.stale = true;
      this.endJob();
      toasts.push('error', `Restore failed · ${info.type}: ${firstLine(info.message)}`, {
        label: 'Reopen dataset',
        run: () => this.reopenAfterLoss(ctx),
      });
    }
  }

  /** A restore's replay that stopped (rMethods: R turned on since) goes on with `rest`, up to a change made outside the
   *  app; then the panels reload. */
  private async replayOn(rest: HistoryEntry[]) {
    const upto = rest.findIndex((e) => e.step === OUTSIDE_STEP);
    const todo = upto >= 0 ? rest.slice(0, upto) : rest;
    const summary = await replayRest(runtime.backend, todo, { label: (e) => this.historyLabel(e.step, e.slot, e.slot_label), line: (t) => log.event(t) });
    if (summary) dataset.summary = summary;
    await this.load();
  }

  /** A restore's replay stopped by a hosted file not in Files: once Download has it, the rest replays (up to a change
   *  made outside the app); another missing file offers Download again. */
  private async replayOnAfterDownload(rest: HistoryEntry[]) {
    const upto = rest.findIndex((e) => e.step === OUTSIDE_STEP);
    const todo = upto >= 0 ? rest.slice(0, upto) : rest;
    await replayGoOn(runtime.backend, todo, {
      label: (e) => this.historyLabel(e.step, e.slot, e.slot_label),
      done: async (summary) => {
        if (summary) dataset.summary = summary;
        await this.load();
      },
    });
  }

  /** The source can't be read again: the data is not trustworthy until the user reopens it. */
  private sourceLost(ctx: RunCtx, restarted: boolean) {
    this.stale = true;
    this.endJob();
    // without a restart, only QC/Preprocess restore: they may have half-modified the data
    const reopen = { label: 'Reopen dataset', run: () => this.reopenAfterLoss(ctx) };
    if (restarted) toasts.push('warning', 'Python restarted · source unavailable', reopen);
    else toasts.push('error', `Can't restore ${ctx.label} · source unavailable · data may be incomplete`, reopen);
  }

  /** The kernel restarted on its own and its data is gone: reopen the source and replay the whole History (the job
   *  "Reopening <name>", the same reopen and replay lines as Stop's). Toast "Reopened <name>". */
  reopenAll() {
    const s = dataset.summary;
    if (this.busy || !s) return;
    const before = s.history.map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    void this.restore({ name: '', label: s.name, before, snapId: null, started: true, export: true }, { stop: false, outcome: 'reopened', reopen: s.name });
  }

  /** Restart kernel · Restart and replay (a package installed while an old version was imported): restart the kernel,
   *  then reopen the source and replay the whole History (the job "Reopening <name>": restarting Python, reopening,
   *  replaying). Toast "Reopened <name>". */
  restartAndReplay() {
    const s = dataset.summary;
    if (this.busy || !s) return;
    const before = s.history.map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    void this.restore({ name: '', label: s.name, before, snapId: null, started: true, export: true }, { stop: true, outcome: 'reopened', reopen: s.name });
  }

  /** Toast "Reopen dataset": reopen the source and replay (Python already restarted, no restore point). */
  private reopenAfterLoss(ctx: RunCtx) {
    if (this.busy) return;
    if (ctx.load) {
      void this.reopenLazy(ctx, false);
      return;
    }
    this.restore({ ...ctx, snapId: null }, { stop: false, outcome: 'reopened' });
  }

  /** A run's reply is in: the dataset summary, what History & tables shows of the run (time, shape), and, for the second
   *  run of a UMAP job, the pair mark. `n0`: History's length before the run. A step that runs another after it records
   *  two entries (Doublet Detection, then its Combine Doublet Calls; one reply, one time): the time is on the step's
   *  own entry, the first new one, and the other has none. */
  private land(res: StepResult, secs: number, pair = false, n0: number | null = null) {
    dataset.summary = res.summary;
    const len = res.summary.history.length;
    const at = n0 != null && len > n0 + 1 ? n0 : len - 1;
    this.durations.set(at, secs);
    this.runInfo[at] = { secs, shape: [res.summary.n_obs, res.summary.n_vars] };
    if (pair) this.pairs[at] = true;
    else delete this.pairs[at];
  }

  private endJob() {
    if (this.cancelTimer) clearTimeout(this.cancelTimer);
    this.cancelTimer = null;
    this.ctx = null;
    this.job = idleJob();
  }

  // ---------------------------------------------------------------- dataset jobs (switch, merge)

  /** Start a dataset job (datasets.svelte.ts runs it): the job card shows `d.title` and `line` (set `job.lastLine` as it
   *  goes). With `d.cancel`, Cancel interrupts Python and Stop restores the open dataset as it is (like an export: nothing
   *  goes to History). Returns the job's start time, for `datasetJobIs`. */
  beginDatasetJob(d: DatasetJob, line: string, onStop?: () => Promise<void>): number {
    const startedAt = Date.now();
    if (onStop) this.ctx = { name: '', label: LOAD_LABEL, before: [], snapId: null, started: true, onStop };
    else if (d.cancel) {
      const before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
      this.ctx = { name: '', label: d.kind === 'merge' ? 'Merge' : 'Switch', before, snapId: this.snapId, started: true, export: true };
    } else this.ctx = null;
    this.job = { ...idleJob(), phase: 'running', startedAt, dataset: d, lastLine: line };
    log.event(`${d.title} · started`);
    return startedAt;
  }

  /** The dataset job started at `startedAt` still runs (not stopped and restored, not replaced). */
  datasetJobIs(startedAt: number): boolean {
    return !!this.job.dataset && this.job.startedAt === startedAt && this.job.phase !== 'restoring';
  }

  endDatasetJob() {
    if (this.job.dataset) this.endJob();
  }

  /** A cancelled dataset job goes on (bringing the dataset left back): running again, no Stop offer. */
  resumeDatasetJob() {
    if (!this.job.dataset) return;
    if (this.cancelTimer) clearTimeout(this.cancelTimer);
    this.cancelTimer = null;
    if (this.job.phase === 'cancelling' || this.job.phase === 'native') this.job.phase = 'running';
  }

  /** Cancel: KeyboardInterrupt at the next Python instruction. If nothing happens, offer Stop. */
  cancel() {
    if (this.job.phase !== 'running' && this.job.phase !== 'saving') return;
    if (this.job.dataset && !this.job.dataset.cancel) return;
    if (this.job.dataset?.onCancel) {
      this.job.phase = 'cancelling';
      log.event(`${this.job.dataset.title} · cancel requested`);
      this.job.dataset.onCancel();
      return;
    }
    this.job.phase = 'cancelling';
    log.event(`${this.ctx?.label || this.job.step} · cancel requested`);
    if (this.prepAbort) {
      this.prepAbort.abort();
      return;
    }
    runtime.backend.cancel();
    this.cancelTimer = setTimeout(() => {
      if (this.job.phase === 'cancelling') this.job.phase = 'native';
    }, CANCEL_GRACE_MS);
  }

  /** Keep waiting: back to the running card. */
  wait() {
    if (this.job.phase === 'native') this.job.phase = 'running';
  }

  /** Why Stop is unavailable ('' = it works): restoring a dataset without a source needs a restore point. */
  get stopBlock(): string {
    const ctx = this.ctx;
    if (!ctx || ctx.load || ctx.onStop || dataset.source || this.useSnap(ctx)) return '';
    return NO_SOURCE_STOP;
  }

  /** The open dataset's browser copy (datasets.svelte.ts, just read or written) as the restore point: Stop restores it
   *  and replays what ran since, instead of reopening the source (a merge has none). `at`: its history length. A restore
   *  point saved before a step stays (the copy can be rewritten under a running job; the restore point can't). */
  seedRestorePoint(id: string, at: number, bytes: number, own: CopyOwn) {
    if (this.snapId && !this.snapOwn) return;
    this.snapId = id;
    this.snapAt = at;
    this.snapBytes = bytes;
    this.snapOwn = own;
  }

  // ---------------------------------------------------------------- start over (docs/contracts/start-over.md)

  /** The History as it is now, with what History & tables shows of it and its restore point (a dataset's browser copy
   *  as restore point is left out: it is rewritten after the start over): Start over keeps it before reading again. */
  captureBefore(): BeforeGroup {
    const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
    const own = !!this.snapOwn;
    return {
      entries: copy(dataset.summary?.history ?? []),
      attempts: copy(this.attempts),
      runInfo: copy(this.runInfo),
      pairs: copy(this.pairs),
      snapId: own ? null : this.snapId,
      snapAt: own ? 0 : this.snapAt,
      snapBytes: own ? 0 : this.snapBytes,
    };
  }

  /** The History before dataset `id`'s last start over (null: none). */
  beforeOf(id: string | null): BeforeGroup | null {
    return (id && this.befores[id]) || null;
  }

  setBefore(id: string, g: BeforeGroup) {
    this.befores[id] = g;
  }

  /** Dataset `id` closed (or read from its source as a new one): its earlier History goes. */
  /** Duplicate: dataset `to` gets a copy of `from`'s History before a start over (not its restore point: the backend
   *  keeps one; the copy restores those rows by replay). */
  copyBefore(from: string, to: string) {
    const g = this.befores[from];
    if (g) this.befores[to] = { ...($state.snapshot(g) as BeforeGroup), snapId: null };
  }

  dropBefore(id: string | null) {
    if (id && this.befores[id]) delete this.befores[id];
  }

  /** The backend keeps one restore point: a new one (or another dataset current) replaces those of the Histories before
   *  a start over; they reopen the source and replay instead. */
  restorePointReplaced() {
    for (const g of Object.values(this.befores)) g.snapId = null;
  }

  /** History "Restore" on row `i` of the group "Before start over" of dataset `id`: the data as after that row (from its
   *  restore point, else by reopening the source and replaying the rows), the start over undone. `onBack`: after it
   *  landed (the switcher's record no longer matches its copy or last export). */
  restoreBefore(id: string, i: number, onBack: () => void) {
    const g = this.beforeOf(id);
    const e = g?.entries[i];
    if (!g || !e || this.busy) return;
    const n = i + 1;
    // its restore point stands for the dataset's own during the restore
    this.snapId = g.snapId;
    this.snapAt = g.snapAt;
    this.snapBytes = g.snapBytes;
    this.snapOwn = null;
    const before = JSON.parse(JSON.stringify(g.entries.slice(0, n))) as HistoryEntry[];
    const label = this.historyLabel(e.step, e.slot, e.slot_label);
    log.event(`Start over · back to ${label}`);
    void this.restore(
      { name: '', label, before, snapId: g.snapId, started: true, export: true },
      {
        stop: false,
        outcome: 'back',
        after: () => {
          // what History & tables showed of the rows kept
          this.attempts = g.attempts.filter((a) => a.at <= n);
          this.runInfo = Object.fromEntries(Object.entries(g.runInfo).filter(([k]) => Number(k) < n));
          this.durations = new Map(Object.entries(this.runInfo).map(([k, v]) => [Number(k), v.secs]));
          this.pairs = Object.fromEntries(Object.entries(g.pairs).filter(([k]) => Number(k) < n));
          if (this.snapAt > n) this.dropRestorePoint(); // it holds rows past this one
          this.dropBefore(id);
          onBack();
        },
      },
    );
  }

  /** The open dataset moved to the other backend (backendSwitch.svelte.ts): its restore point stays in browser storage
   *  behind it, so Stop reopens the source and replays from now on. */
  dropRestorePoint() {
    this.snapId = null;
    this.snapAt = 0;
    this.snapBytes = 0;
    this.snapOwn = null;
  }

  /** Stop: restart Python, then restore to before the running step. */
  async stop() {
    const ctx = this.ctx;
    if (!ctx || !this.busy || this.job.phase === 'restoring' || this.job.phase === 'installing' || this.stopBlock) return;
    log.event(`${ctx.label} · stop requested · restarting Python`);
    if (ctx.onStop) {
      if (this.cancelTimer) clearTimeout(this.cancelTimer);
      this.cancelTimer = null;
      await ctx.onStop();
      return;
    }
    if (ctx.load) {
      await this.reopenLazy(ctx, true);
      return;
    }
    if (ctx.start) this.stoppedStart = ctx.start;
    if (!ctx.export) {
      this.attempts.push({
        at: ctx.before.length,
        step: this.schema(ctx.name)?.description || ctx.name,
        ...this.historySlot(ctx.name),
        params: this.params(ctx.name, true) ?? {},
        status: 'stopped',
        secs: (Date.now() - this.job.startedAt) / 1000,
        error: null,
        time: new Date().toISOString(),
      });
    }
    await this.restore(ctx, { stop: true, outcome: 'stopped' });
  }

  /** Forget the open dataset's steps. `keepJob`: a dataset job (switch, merge) keeps running across it. */
  reset(keepJob = false) {
    for (const t of Object.values(this.timers)) clearTimeout(t);
    if (!keepJob && this.cancelTimer) clearTimeout(this.cancelTimer);
    if (!keepJob) this.cancelTimer = null;
    this.list = [];
    this.panels = {};
    this.values = {};
    this.runs = {};
    this.touched.clear();
    this.fresh.clear();
    this.slotLabels.clear();
    this.sel = '';
    this.offId = '';
    this.ctx = null;
    this.snapId = null;
    this.snapAt = 0;
    this.snapBytes = 0;
    this.snapOwn = null;
    this.durations.clear();
    this.runInfo = {};
    this.pairs = {};
    this.umapDims = {};
    detMethods.reset();
    this.sctypeBy = {};
    this.ranWith = {};
    this.attempts = [];
    this.changed = false;
    this.stale = false;
    this.loadAsk = null;
    if (!keepJob) this.job = idleJob();
    sizeCheck.reset();
    for (const f of this.resetHooks) f();
  }
}

const isRef = (v: unknown) => typeof v === 'object' && v !== null && 'source' in v;

/** A panel from the schema defaults, for steps without panel_state (unavailable, or not installed yet). */
function defaultPanel(schema: StepSchema, values: Record<string, unknown> | undefined): PanelState {
  const params: PanelState['params'] = {};
  for (const p of schema.params as ParamSchema[]) {
    const options = Array.isArray(p.options)
      ? (p.options as unknown[]).map((o): [string, unknown] => (Array.isArray(o) ? [String(o[0]), o[1]] : [String(o), o]))
      : undefined;
    params[p.name] = {
      value: values && p.name in values ? values[p.name] : isRef(p.default) ? null : p.default,
      visible: p.visible !== false,
      enabled: p.enabled !== false,
      ...(options && { options }),
      ...(typeof p.min === 'number' && { min: p.min }),
      ...(typeof p.max === 'number' && { max: p.max }),
    };
  }
  return { params, unavailable: null, reason: null, warning: null, error: null, tool: null, running: false, actions: {} };
}

/** "9.7 s" under 10 s, whole seconds above (mock: "Ran 9.7 s", "UMAP done · 12 s"). */
export function fmtSec(s: number): string {
  return s < 10 ? `${s.toFixed(1)}\u00a0s` : `${Math.round(s)}\u00a0s`;
}

/** Download size: "12.6 MB", "0.7 MB" (one decimal under 100 MB), "120 MB". */
/** Preprocess's values name at least one HVG method. */
export function hasHvgMethod(vals: Record<string, unknown> | undefined): boolean {
  return Array.isArray(vals?.hvg_methods) && vals.hvg_methods.length > 0;
}

export function mb(bytes: number): string {
  const m = bytes / MB;
  return `${m < 100 ? m.toFixed(1) : Math.round(m)}\u00a0MB`;
}

export const steps = new Steps();
// no move between browser storage and the folder starts while a step runs
storagePlace.moveBlock = () => (steps.busy ? PLACE_TEXT.waitStep : '');

// R methods turned on or off (sclab dev76): the steps' lists and panels change (Doublet detection's Backend)
rMethods.onChange(() => (dataset.summary ? steps.load() : undefined));
