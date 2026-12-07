// Datasets of the session: the switcher and the merge (requirements §4.13, HANDOFF "Dataset switcher and merge",
// LayoutB.dc.html dataset module). Several datasets, ONE in memory: the current one. Leaving a dataset that changed
// writes it to browser storage first (a copy in OPFS, worker snapshot dir "datasets"); a dataset left without a copy
// is "Not loaded" and loads from its source again. Each keeps its own History (in its data), step statuses (from that
// History) and plot color. A merge reads its inputs into memory together, temporarily (rpc merge.*), and the merged
// dataset becomes the current one with one "merge" History entry and the label column as its batch key.
import type { DatasetInfo, DatasetSource, DatasetSummary, HistoryEntry, MergeInput, MergePreview } from '../backend';
import { baseName } from '../download';
import { BASELINE, gb, WASM_LIMIT } from '../sizing';
import { LOAD_LOCAL_BYTES_PER_SECOND, LOAD_URL_BYTES_PER_SECOND } from '../timings';
import { code } from './code.svelte';
import { fmtInt } from './clock.svelte';
import { dataset, plainSource, sourceName } from './dataset.svelte';
import { log } from './log.svelte';
import { plotData } from './plotData.svelte';
import { plots, type PlotControls } from './plots.svelte';
import { results } from './results.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { bytesPair, LOAD_TITLE, steps, type H5adCopy } from './steps.svelte';
import { tables } from './tables.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { views } from './views.svelte';
import { workflows } from './workflows.svelte';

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
  /** its browser copy: bytes (null: none) and the history length it holds */
  copy: number | null;
  copyHist: number;
  /** history length when clean (-1: never, a merge until exported) and at the last export */
  baseHist: number;
  savedHist: number | null;
  /** edit state while not current (the current one's follows its history) */
  edit: EditState;
  /** the datasets a merge came from: the app's own record (ids, and names when merged), not sclab's History entry,
   *  whose parent names are the label column's values (editable in the merge dialog) */
  parents: { id: string; name: string }[] | null;
  plot: PlotState | null;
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
}

export type DsDialog = { kind: 'load' | 'unload' | 'remove'; id: string } | null;

/** Peak memory of a merge against its inputs' size: the inputs, the result and the join (mock values, accepted). */
const MERGE_FACTOR = { inner: 1.8, outer: 2.4 };
/** amber from this share of the free memory */
const MERGE_WARN = 0.75;
const COPY_DIR = 'datasets' as const;

const copyId = (r: DsRecord) => `ds-${r.id}`;
/** History entries that changed the data (cancelled and failed runs changed nothing). */
const doneLen = (h: HistoryEntry[] | undefined) => (h ?? []).filter((e) => !e.status || e.status === 'success').length;
const firstLine = (s: string) => s.split('\n')[0];
const isInterrupt = (t: string) => t === 'Cancelled' || t === 'KeyboardInterrupt';

/** Rename and merge names (LayoutB dsNameErr): not empty, no "/", not used (case-insensitive). */
export function nameError(name: string, list: DsRecord[], exceptId = ''): string {
  const t = name.trim();
  if (!t) return 'Name required';
  if (t.includes('/')) return "Name can't contain /";
  if (list.some((d) => d.id !== exceptId && d.name.toLowerCase() === t.toLowerCase())) return 'Name already used';
  return '';
}

/** The memory check of a merge: peak about need, free = the WebAssembly limit minus the app's baseline. */
export function mergeMemory(bytes: number, join: 'inner' | 'outer') {
  const need = bytes * MERGE_FACTOR[join];
  const free = WASM_LIMIT - BASELINE;
  return { need, free, tooBig: need > free, warn: need <= free && need / free >= MERGE_WARN };
}

/** Where a dataset came from (the row's tooltip). */
export function sourceTip(src: DatasetSource | null): string {
  if (!src) return '';
  if (src.kind === 'url') return src.url;
  if (src.kind === 'dir') return `Local folder: ${src.name}`;
  if (src.kind === 'mtx') return src.where ? `10x mtx folder: ${src.where}` : `Local folder: ${src.name}`;
  return `Local file: ${src.file.name}`;
}

class Datasets {
  list = $state<DsRecord[]>([]);
  /** the dataset in memory; null before the first open, or after leaving one for an open that failed */
  currentId = $state<string | null>(null);
  /** the switcher menu, its row menu (a dataset id) and the row being renamed */
  menu = $state(false);
  rowMenu = $state('');
  rename = $state<{ id: string; text: string } | null>(null);
  dialog = $state<DsDialog>(null);
  merge = $state<MergeForm | null>(null);
  /** the last dataset left (Back from the picker when an open failed after leaving it) */
  lastId = $state<string | null>(null);
  private seq = 0;
  /** merge inputs Python holds (merge.stage), by dataset id */
  private read = new Set<string>();

  constructor() {
    steps.exportedHooks.push(() => this.markSaved());
  }

  rec(id: string | null): DsRecord | undefined {
    return id ? this.list.find((d) => d.id === id) : undefined;
  }

  get current(): DsRecord | undefined {
    return this.rec(this.currentId);
  }

  /** The current dataset's edit state follows its history; the others keep theirs. */
  editOf(r: DsRecord): EditState {
    if (r.id !== this.currentId) return r.edit;
    const n = doneLen(dataset.summary?.history);
    if (r.savedHist === n) return 'Saved';
    return n !== r.baseHist ? 'Modified' : '';
  }

  /** Shape: live for the current dataset. */
  shapeOf(r: DsRecord): [number, number] {
    const s = dataset.summary;
    return r.id === this.currentId && s ? [s.n_obs, s.n_vars] : r.shape;
  }

  /** The switcher can't change datasets now: why ('' = it can). */
  get block(): string {
    if (steps.busy) return 'Unavailable while a step runs';
    if (runtime.status !== 'ready') return 'Python not ready';
    return '';
  }

  /** Seconds a not-loaded dataset takes to load from its source (its first read, else the size at the usual rate). */
  loadSeconds(r: DsRecord): number {
    if (r.openSecs) return r.openSecs;
    return r.bytes / (r.source?.kind === 'url' ? LOAD_URL_BYTES_PER_SECOND : LOAD_LOCAL_BYTES_PER_SECOND);
  }

  // ---------------------------------------------------------------- menu

  toggleMenu() {
    if (this.menu) this.closeMenu();
    else {
      ui.closeCatalog();
      this.menu = true;
    }
  }

  closeMenu() {
    this.menu = false;
    this.rowMenu = '';
    this.rename = null;
  }

  toggleRowMenu(id: string) {
    this.rowMenu = this.rowMenu === id ? '' : id;
    this.rename = null;
  }

  /** A row: the current one closes the menu, a not-loaded one asks to load first, else the switch runs. */
  pick(id: string) {
    const r = this.rec(id);
    if (!r || this.block) return;
    if (id === this.currentId) {
      this.closeMenu();
      return;
    }
    if (r.copy == null) {
      if (!r.source) {
        toasts.push('error', `Can't load ${r.name} · not in browser storage`);
        return;
      }
      this.closeMenu();
      this.dialog = { kind: 'load', id };
      return;
    }
    void this.switchTo(id, false);
  }

  closeDialog() {
    this.dialog = null;
  }

  /** The load ask's Load. */
  confirmLoad() {
    const d = this.dialog;
    this.dialog = null;
    if (d?.kind === 'load') void this.switchTo(d.id, true);
  }

  // ---------------------------------------------------------------- open, leave, enter

  /** A dataset opened from the picker is about to replace the current one: leave it first (written to browser storage
   *  if it changed). Throws when it can't be saved (nothing changes then). `line`: what is happening, for the dialog. */
  async beforeOpen(line?: (s: string) => void): Promise<void> {
    if (!this.current) return;
    views.autosave();
    await this.leave(line);
  }

  /** The picker opened a new dataset (dataset.summary is it): a record, now the current one. */
  async opened(): Promise<void> {
    const s = dataset.summary;
    if (!s) return;
    if (!this.list.length) {
      // the first dataset of this page: copies left by an earlier page are orphans
      void runtime.backend.call('snapshot.delete', { dir: COPY_DIR }).catch(() => {});
    }
    const name = this.uniqueName(baseName(s.name));
    const n = doneLen(s.history);
    const r: DsRecord = {
      id: `d${++this.seq}`,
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
      copy: null,
      copyHist: 0,
      baseHist: n,
      savedHist: null,
      edit: '',
      parents: null,
      plot: null,
    };
    this.list = [...this.list, r];
    this.currentId = r.id;
    this.lastId = null;
    await this.measure(this.current!); // the list's own (reactive) record, not the plain object
  }

  private uniqueName(base: string): string {
    const used = (n: string) => this.list.some((d) => d.name.toLowerCase() === n.toLowerCase());
    if (!used(base)) return base;
    for (let i = 2; ; i++) if (!used(`${base} ${i}`)) return `${base} ${i}`;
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
   *  exported, it has no source (a merge), or its copy is older than it. A Zarr in view only never changed. */
  private mustWrite(r: DsRecord): boolean {
    if (dataset.lazy) return false;
    const n = doneLen(dataset.summary?.history);
    return this.editOf(r) === 'Modified' || !r.source || (r.copy != null && r.copyHist !== n);
  }

  /** Write the current dataset to browser storage (replacing its copy). */
  private async writeCopy(r: DsRecord) {
    const st = await runtime.backend.call('snapshot.status', {});
    if (!st.available) throw new Error(`Can't save ${r.name} · no browser storage · export it first`);
    const info = await runtime.backend.call('snapshot.save', { id: copyId(r), dir: COPY_DIR });
    r.copy = info.bytes;
    r.copyHist = doneLen(dataset.summary?.history);
    this.seed(r);
    log.event(`${r.name} · saved to browser storage · ${gb(info.bytes)}`);
  }

  /** The current dataset's browser copy (just read or written: it is the data as it is) is Stop's restore point. */
  private seed(r: DsRecord) {
    if (r.copy == null || r.id !== this.currentId) return;
    const own = { dir: COPY_DIR, name: r.name, source: r.source ? sourceName(r.source) : null, max_barcodes: r.maxBarcodes };
    steps.seedRestorePoint(copyId(r), dataset.summary?.history.length ?? 0, r.copy, own);
  }

  /** What the record keeps of the current session: shape, size, edit state, plot. */
  private async capture(r: DsRecord) {
    const s = dataset.summary;
    if (s) r.shape = [s.n_obs, s.n_vars];
    r.edit = this.editOf(r);
    r.plot = { main: $state.snapshot(plots.main) as PlotControls, followData: plots.followData, followColor: plots.followColor, handEdited: plots.handEdited };
    await this.measure(r);
  }

  /** Leave the current dataset: written to browser storage first when it must be; then nothing is current. */
  private async leave(line?: (s: string) => void) {
    const r = this.current;
    if (!r) return;
    const write = this.mustWrite(r);
    await this.capture(r);
    if (write) {
      line?.(`Saving ${r.name} to browser storage`);
      await this.writeCopy(r);
    }
    this.currentId = null;
    this.lastId = r.id;
  }

  /** Make `r` the current dataset: from its browser copy or its source. Python's open dataset is replaced. */
  private async enter(r: DsRecord, from: 'copy' | 'source', onLoad?: (done: number, total: number) => void): Promise<void> {
    let summary: DatasetSummary;
    if (from === 'copy') {
      summary = await runtime.backend.call('snapshot.restore', {
        id: copyId(r),
        dir: COPY_DIR,
        workflow: workflows.ref,
        name: r.name,
        source: r.source ? sourceName(r.source) : null,
        max_barcodes: r.maxBarcodes,
      });
    } else {
      if (!r.source) throw new Error(`${r.name} has no source`);
      const staged = await runtime.backend.call(
        'dataset.stage',
        { source: plainSource(r.source) },
        { onEvent: (e) => e.type === 'progress' && e.total && onLoad?.(e.done ?? 0, e.total) },
      );
      summary = r.lazy
        ? await runtime.backend.call('dataset.view', { staged, workflow: workflows.ref })
        : await runtime.backend.call('dataset.open', { staged, max_barcodes: r.maxBarcodes, workflow: workflows.ref });
    }
    if (summary.name !== r.name) summary = await runtime.backend.call('dataset.rename', { name: r.name });
    dataset.adopt({ source: r.source, info: r.info, maxBarcodes: r.maxBarcodes, summary, openHistLen: r.openHistLen, openSecs: r.openSecs, openShape: r.openShape });
    this.currentId = r.id;
    this.lastId = null;
    await this.prepare(r);
    if (from === 'copy') this.seed(r);
  }

  /** The workspace on the current dataset: steps, results, tables, views; its plot as it was left. */
  private async prepare(r: DsRecord) {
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
      plots.main = r.plot.main;
      plots.followData = r.plot.followData;
      plots.followColor = r.plot.followColor;
      plots.handEdited = r.plot.handEdited ?? false;
    } else plots.applyWorkflowPlot(workflows.active?.plot);
    ui.setViewOnly(!!dataset.lazy);
  }

  /**
   * Switch to dataset `id`. From its browser copy: the job "Switching dataset" (no Cancel: the data changes hands), the
   * current one written to browser storage first when it changed ("Saving <name> to browser storage"). From its source
   * (`fromSource`, after the load ask; or no copy): that save, if any, as the switch job, then the job "Loading dataset"
   * with Cancel and Stop, both back to the dataset left ("Loading cancelled · back to X", "Loading stopped · back to
   * X"). Toast "Switched to <name>".
   */
  async switchTo(id: string, fromSource: boolean) {
    const r = this.rec(id);
    if (!r || this.block || id === this.currentId) return;
    const from = fromSource || r.copy == null ? 'source' : 'copy';
    if (from === 'source' && !r.source) return;
    this.closeMenu();
    const prev = this.current;
    const loading = () => `Loading ${r.name} · ${gb(r.copy ?? r.bytes)}`;
    views.autosave();
    const save = !!prev && this.mustWrite(prev);
    const load = from === 'source';
    const beginLoad = () => steps.beginDatasetJob({ kind: 'load', title: LOAD_TITLE, cancel: true, back: prev?.name ?? '' }, loading(), () => this.stopLoad(prev));
    let t =
      load && !save
        ? beginLoad()
        : steps.beginDatasetJob({ kind: 'switch', title: 'Switching dataset', cancel: false }, save ? `Saving ${prev!.name} to browser storage` : loading());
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
      await this.enter(r, from, (done, total) => {
        line(`Loading ${r.name} · ${bytesPair(done, total)}`);
        if (steps.datasetJobIs(t)) steps.job.progress = done / total;
      });
      if (!steps.datasetJobIs(t)) return;
      steps.endDatasetJob();
      log.event(`Switched to ${r.name}`);
      toasts.push('success', `Switched to ${r.name}`);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped' || !steps.datasetJobIs(t)) return; // Stop brings back the dataset left (stopLoad)
      const cancelled = isInterrupt(err.type);
      log.event(cancelled ? `${LOAD_TITLE} · ${r.name} · cancelled` : `Switch to ${r.name} · failed · ${err.type}: ${firstLine(err.message)}`);
      steps.resumeDatasetJob();
      // the dataset left is no longer in Python: bring it back
      const back = this.backTo(prev, r);
      if (back) {
        try {
          line(`Loading ${back.name} · ${gb(back.copy ?? back.bytes)}`);
          await this.enter(back, back.copy != null ? 'copy' : 'source');
        } catch (e2) {
          if (toErrorInfo(e2).type === 'Stopped' || !steps.datasetJobIs(t)) return;
          steps.stale = true;
        }
      } else steps.stale = true;
      if (!steps.datasetJobIs(t)) return;
      steps.endDatasetJob();
      if (cancelled) toasts.push('info', `Loading cancelled · ${back ? `back to ${back.name}` : 'nothing loaded'}`);
      else toasts.push('error', `Can't load ${r.name} · ${firstLine(err.message) || err.type}`, { label: 'Open log', run: () => ui.openLog('errors') });
    }
  }

  /** The dataset to return to after a load from source stopped, was cancelled or failed: the one left, if it can load. */
  private backTo(prev: DsRecord | undefined, r?: DsRecord): DsRecord | undefined {
    return prev && prev.id !== r?.id && this.list.includes(prev) && (prev.copy != null || prev.source) ? prev : undefined;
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
      toasts.push('error', `Can't load ${back?.name ?? 'dataset'} · ${firstLine(err.message) || err.type}`, { label: 'Open log', run: () => ui.openLog('errors') });
    }
  }

  /** Picker's Back: to the workspace; after an open that failed once the current dataset was left, load that one again. */
  back() {
    if (this.current) {
      ui.screen = 'workspace';
      return;
    }
    const r = this.rec(this.lastId) ?? this.list[this.list.length - 1];
    if (!r) return;
    ui.screen = 'workspace';
    void this.switchTo(r.id, r.copy == null);
  }

  /** "Add dataset…": the picker; the current dataset stays until another one opens. */
  add() {
    if (this.block) return;
    this.closeMenu();
    ui.closeCatalog();
    ui.closePeek();
    ui.screen = 'picker';
  }

  // ---------------------------------------------------------------- rename, export, unload, remove

  startRename(id: string) {
    const r = this.rec(id);
    if (!r) return;
    this.rowMenu = '';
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
    this.rowMenu = '';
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
    if (!r || id === this.currentId || r.copy == null) return null;
    const hist = r.copyHist;
    return {
      id: copyId(r),
      dir: COPY_DIR,
      name: r.name,
      done: () => {
        r.savedHist = hist;
        if (r.edit === 'Modified') r.edit = 'Saved';
      },
    };
  }

  /** The current dataset was exported: Saved. */
  private markSaved() {
    const r = this.current;
    if (r) r.savedHist = doneLen(dataset.summary?.history);
  }

  /** Why Unload is disabled for `r` ('' = enabled). */
  unloadBlock(r: DsRecord): string {
    if (r.id === this.currentId) return 'Current dataset';
    if (r.copy == null) return 'Not in browser storage';
    if (!r.source) return 'No source · export to keep it';
    return '';
  }

  /** Unload drops the browser copy (the row turns Not loaded); a Modified copy asks first. */
  unload(id: string) {
    const r = this.rec(id);
    if (!r || this.unloadBlock(r)) return;
    this.rowMenu = '';
    if (r.edit === 'Modified') {
      this.closeMenu();
      this.dialog = { kind: 'unload', id };
      return;
    }
    void this.doUnload(id);
  }

  async doUnload(id: string) {
    const r = this.rec(id);
    this.dialog = null;
    if (!r || this.unloadBlock(r)) return;
    const freed = r.copy ?? 0;
    r.copy = null;
    r.copyHist = 0;
    r.savedHist = null;
    r.edit = '';
    try {
      await runtime.backend.call('snapshot.delete', { id: copyId(r), dir: COPY_DIR });
    } catch {
      /* gone already */
    }
    toasts.push('info', `Cleared ${r.name} from browser storage · ${gb(freed)} freed`);
  }

  /** The unload ask's Export…: export the copy (the row turns Saved), close the dialog. */
  async exportThenClose(id: string) {
    this.dialog = null;
    await this.exportRow(id);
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

  removeBlock(): string {
    return this.list.length < 2 ? 'Only dataset' : '';
  }

  /** Remove: asks only when a merge came from it; otherwise at once, with Undo. */
  remove(id: string) {
    if (!this.rec(id) || this.removeBlock()) return;
    this.rowMenu = '';
    if (this.kids(id).length) {
      this.closeMenu();
      this.dialog = { kind: 'remove', id };
      return;
    }
    void this.doRemove(id);
  }

  async doRemove(id: string) {
    this.dialog = null;
    const r = this.rec(id);
    if (!r || this.removeBlock() || (id === this.currentId && this.block)) return;
    const at = this.list.indexOf(r);
    const wasCurrent = id === this.currentId;
    if (wasCurrent) await this.capture(r);
    this.list = this.list.filter((d) => d.id !== id);
    // its browser copy stays until this page closes (Undo brings it back); the next page clears it
    const undo = {
      label: 'Undo',
      run: () => {
        if (this.list.some((d) => d.id === r.id)) return;
        const l = [...this.list];
        l.splice(Math.min(at, l.length), 0, r);
        this.list = l;
      },
    };
    toasts.push('info', `Removed ${r.name}`, undo);
    if (wasCurrent) {
      // the current one goes: the next dataset becomes current (one in browser storage first), without saving this one;
      // Undo brings back what it has: its copy, else its source
      if (r.copy == null) r.edit = '';
      this.currentId = null;
      const next = this.list.find((d) => d.copy != null) ?? this.list.find((d) => d.source);
      if (next) void this.switchTo(next.id, next.copy == null);
    }
  }

  // ---------------------------------------------------------------- merge

  get mergeBlock(): string {
    return this.list.length < 2 ? 'Needs 2 datasets' : this.block;
  }

  /** Merge datasets…: the current dataset and those in browser storage are checked (else the first two). */
  openMerge() {
    if (this.mergeBlock) return;
    this.closeMenu();
    const ready = this.list.filter((d) => d.id === this.currentId || d.copy != null);
    const sel: Record<string, boolean> = {};
    for (const d of ready.length >= 2 ? ready : this.list.slice(0, 2)) sel[d.id] = true;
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
    if (this.merge) Object.assign(this.merge, patch, { error: '' });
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
    return this.mergeRecs(m).map((d) => ({ key: d.id === this.currentId ? 'current' : d.id, value: (m.vals[d.id] ?? d.name).trim(), name: d.name }));
  }

  /** Preview: the memory check first (all inputs in memory together); then the inputs not in memory are read (their
   *  browser copy, else their source) and sclab's merge preview runs. */
  async previewMerge() {
    const m = this.merge;
    const c = this.mergeCheck();
    if (!m || !c.canPreview || m.busy || this.block) return;
    const key = this.formKey(m);
    const recs = c.recs;
    const cur = this.current;
    if (cur && recs.includes(cur)) await this.measure(cur);
    const bytes = recs.reduce((a, d) => a + d.bytes, 0);
    const mem = mergeMemory(bytes, m.join);
    m.error = '';
    if (mem.tooBig) {
      Object.assign(m, { preview: null, mem: { need: mem.need, free: mem.free, warn: mem.warn }, previewKey: key });
      return;
    }
    try {
      const keep = recs.filter((d) => d.id !== this.currentId).map((d) => d.id);
      await this.release(keep);
      for (const d of recs) {
        if (d.id === this.currentId || this.read.has(d.id)) continue;
        if (d.copy == null && !d.source) throw new Error(`Can't load ${d.name} · not in browser storage`);
        m.busy = `Reading ${d.name}`;
        await runtime.backend.call('merge.stage', {
          key: d.id,
          name: d.name,
          ...(d.copy != null ? { snapshot: copyId(d) } : { source: plainSource(d.source!), max_barcodes: d.maxBarcodes }),
        });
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
      const summary = await runtime.backend.call('merge.create', { inputs, name, ...opts, workflow: workflows.ref });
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
      };
      this.list = [...this.list, r];
      r = this.list[this.list.length - 1]; // the list's own (reactive) record
      dataset.adopt({ source: null, info: null, maxBarcodes: null, summary, openHistLen: r.openHistLen, openSecs: null, openShape: r.openShape });
      this.currentId = r.id;
      this.lastId = null;
      await this.prepare(r);
      plots.pickColumn(label);
      await this.measure(r);
      // no source to reopen: its browser copy now is Stop's restore point (without browser storage Stop stays off,
      // "No source · export to keep it")
      if (mine()) {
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
        log.event('Merge · cancelled');
        toasts.push('info', 'Merge cancelled · nothing written');
      } else {
        const why = firstLine(err.message) || err.type;
        log.event(`Merge · failed · ${err.type}: ${why}`);
        toasts.push('error', `Can't merge datasets · ${why}`, { label: 'Open log', run: () => ui.openLog('errors') });
      }
    }
  }
}

export const datasets = new Datasets();
