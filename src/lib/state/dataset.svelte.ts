// The open dataset and the way there: stage (copy into Python's FS) -> inspect (headers only) ->
// size check (SizeCheck.dc.html) -> open. Keeps the source and barcode cap so Stop can reopen it.
import type { DatasetInfo, DatasetOrigin, DatasetSource, DatasetSummary, StagedFile } from '../backend';
import { choiceOf, choiceParams, defaultForm, reopenChoice, type RolesForm } from './expression';
import { estimate } from '../sizing';
import { mtxInfoFromHeader, readMtxHeader, remoteMtxMatrix } from '../storage/mtxheader';
import type { S3Location } from '../storage/s3';
import { LOAD_LOCAL_BYTES_PER_SECOND, LOAD_URL_BYTES_PER_SECOND } from '../timings';
import { runtime, toErrorInfo, type ErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

/** Progress shown in the picker's Selected data while staging and inspecting. */
export interface Opening {
  name: string;
  /** waiting for Python */
  waiting: boolean;
  startedAt: number;
  label: string;
  done?: number;
  total?: number;
  lastLine: string;
  /** reading a remote matrix's header (nothing downloaded yet) */
  header?: boolean;
}

/** The size check dialog: verdict, then reading, then preparing the workspace; or an error. */
export interface Pending {
  source: DatasetSource;
  staged: StagedFile;
  info: DatasetInfo;
  stageSecs: number;
  phase: 'check' | 'reading' | 'preparing' | 'error';
  startedAt: number;
  readSecs: number;
  lastLine: string;
  /** reading phases as the backend reports them (progress labels), oldest first; `secs` once done */
  stages: { label: string; at: number; secs: number | null }[];
  error: ErrorInfo | null;
  /** a remote 10x mtx folder checked from its matrix header: `staged` has no `path` until Open downloads it, `info`
   *  is the header's (replaced by the staged folder's own when it is read) */
  deferred: boolean;
  /** the download Open runs, while it runs (`total` unknown: no Content-Length for some file) */
  dl: { done: number; total?: number } | null;
  /** the size check's Layer roles section (`info.expression.show`): each matrix's role and Analyze with; Open sends it
   *  (expression.choiceOf). Absent: the section doesn't show, Open sends nothing new. */
  expression?: RolesForm | null;
  /** a link's roles the data contradicts (`?open=…&roles=`, state/urlArgs): each refused row's note in the section */
  refused?: Record<string, string>;
}

export function sourceName(src: DatasetSource): string {
  if (src.kind === 'file') return src.file.name;
  if (src.kind === 'dir' || src.kind === 'mtx' || src.kind === 'server') return src.name;
  if (src.name) return src.name;
  const path = src.url.split(/[?#]/)[0];
  return path.split('/').filter(Boolean).pop() ?? src.url;
}

/** What a source is when its name may not say (sclab's `source_format`, for the generated code's load line): 'zarr' for
 *  a Zarr store (a local folder, a URL found to hold one or ending in .zarr); null for the rest (by the suffix). */
export function sourceFormat(src: DatasetSource): 'zarr' | null {
  if (src.kind === 'dir') return 'zarr';
  if (src.kind === 'url') return src.format === 'zarr' || /\.zarr\/?$/i.test(src.url.split(/[?#]/)[0]) ? 'zarr' : null;
  return null;
}

const sameFile = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/** The same file, folder or URL: a URL by address, a local file by name, size and date, a folder by name and the
 *  files (path, size, date). A Not loaded dataset reopened from it takes its entry back. */
export function sameSource(a: DatasetSource, b: DatasetSource): boolean {
  if (a.kind === 'url') return b.kind === 'url' && a.url === b.url;
  if (a.kind === 'server') return b.kind === 'server' && a.path === b.path;
  if (a.kind === 'file') return b.kind === 'file' && sameFile(a.file, b.file);
  if (a.kind === 'dir') return b.kind === 'dir' && a.name === b.name && a.files.length === b.files.length && a.files.every((f, i) => f.path === b.files[i].path && sameFile(f.file, b.files[i].file));
  if (a.kind !== 'mtx' || b.kind !== 'mtx' || a.name !== b.name || a.files.length !== b.files.length) return false;
  return a.files.every((f, i) => {
    const g = b.files[i];
    return f.name === g.name && f.url === g.url && (f.file && g.file ? sameFile(f.file, g.file) : f.file === g.file);
  });
}

/** A Jupyter kernel's download that failed in a way the user acts on (what happened · what to do; Retry, and Cancel
 *  where there is something to give up): the kernel can't reach the host ("The kernel can't reach s3.example.org"), or
 *  the signed link expired again after the silent re-sign. null: any other error, shown as "Could not open · …". */
export function kernelOpenError(e: Pick<ErrorInfo, 'type' | 'message'> | null): { what: string; todo: string; cancel: boolean } | null {
  if (e?.type === 'Unreachable') return { what: e.message.split('\n')[0], todo: "Check the server's network or proxy", cancel: true };
  if (e?.type === 'LinkExpired') return { what: 'Download link expired', todo: 'Retry to continue', cancel: false };
  return null;
}

/** "s3.example.org/bucket/dir/" for a URL, "lab-data/runs/" for a source in a folder added on This computer (spec
 *  open-folders.md §4), "This computer" for another local file. */
export function sourceWhere(src: DatasetSource): string {
  if ((src.kind === 'file' || src.kind === 'dir' || src.kind === 'mtx') && src.local?.where) return src.local.where;
  if (src.kind === 'mtx') return src.where ?? 'This computer';
  if (src.kind === 'server') return src.where;
  if (src.kind !== 'url') return 'This computer';
  const path = src.url.replace(/^[a-z]+:\/\//i, '').split(/[?#]/)[0];
  return path.slice(0, path.lastIndexOf('/') + 1) || path;
}

const lastLine = (text: string) => text.trim().split('\n').pop() ?? '';

// Plain copies for backend.call params: UI state may be a Svelte proxy, which postMessage cannot clone.
export const plainSource = (s: DatasetSource): DatasetSource =>
  s.kind === 'file'
    ? { kind: 'file', file: s.file }
    : s.kind === 'dir'
      ? { kind: 'dir', name: s.name, files: s.files.map((f) => ({ path: f.path, file: f.file })) }
      : s.kind === 'mtx'
        ? { kind: 'mtx', name: s.name, ...(s.where ? { where: s.where } : {}), files: s.files.map((f) => ({ name: f.name, file: f.file, url: f.url, bytes: f.bytes })) }
        : s.kind === 'server'
          ? { kind: 'server', path: s.path, name: s.name, where: s.where, bytes: s.bytes }
          : { kind: 'url', url: s.url, ...(s.name ? { name: s.name } : {}), ...(s.linked ? { linked: true } : {}), ...(s.format ? { format: s.format } : {}), ...(s.viewer ? { viewer: { ...s.viewer, ...(s.viewer.meta ? { meta: { ...s.viewer.meta } } : {}) } } : {}) };

/** A Zarr opened in view only (dataset.view): what Load reads, and whether it can (data size decides, not format). */
export interface Lazy {
  /** bytes dataset.load reads (its progress total, the size the Load dialog names) */
  bytes: number;
  /** above the compute threshold (the size check's "over": can't load into the 4 GB): the switch stays locked */
  tooLarge: boolean;
  /** "about 15 s" in the Load dialog */
  seconds: number;
}

function lazyOf(info: DatasetInfo, source: DatasetSource, summary: DatasetSummary): Lazy {
  const bytes = info.load_bytes ?? summary.load_bytes ?? 0;
  const rate = source.kind === 'url' ? LOAD_URL_BYTES_PER_SECOND : LOAD_LOCAL_BYTES_PER_SECOND;
  return { bytes, tooLarge: estimate(info).over_load, seconds: bytes / rate };
}
const plainStaged = (f: StagedFile): StagedFile => ({ path: f.path, name: f.name, bytes: f.bytes, ...(f.format ? { format: f.format } : {}) });
/** dataset.inspect's params for a staged file: its path, and a Zarr store's format (whatever its name). */
export const inspectParams = (f: StagedFile) => ({ path: f.path, ...(f.format ? { format: f.format } : {}) });

class Dataset {
  /** Source of the open dataset. Stop reopens it. */
  source = $state.raw<DatasetSource | null>(null);
  /** Barcode cap the open dataset was read with. */
  maxBarcodes = $state<number | null>(null);
  summary = $state.raw<DatasetSummary | null>(null);
  /** History entries the file itself carried when opened: a reopen has them already, replay starts after. */
  openHistLen = 0;
  /** The obs columns when first opened (Start over lists those added since); null: not known (a merge, an older record). */
  openObs: string[] | null = null;
  /** Seconds the first read took and the shape it gave (the "load" row of History & tables). */
  openSecs = $state<number | null>(null);
  openShape = $state<[number, number] | null>(null);
  opening = $state<Opening | null>(null);
  pending = $state<Pending | null>(null);
  error = $state<ErrorInfo | null>(null);
  /** Opened lazily and not loaded (a Zarr): view only until Load. null: a compute dataset. */
  lazy = $state<Lazy | null>(null);
  /** What dataset.inspect said about the open dataset's source (a Zarr's size, for a reopen after Stop). */
  private info: DatasetInfo | null = null;

  /** The S3 folder the open dataset was picked in (the Attach Metadata table browser starts there); null for any other source. */
  get s3Dir(): S3Location | null {
    const src = this.source;
    return src && (src.kind === 'url' || src.kind === 'mtx') ? (src.s3 ?? null) : null;
  }

  /** The folder of the Jupyter server the open dataset was picked in (a contents path, '' the root; the Attach Metadata
   *  table browser starts there); null for any other source. */
  get serverDir(): string | null {
    const src = this.source;
    return src?.kind === 'server' ? src.path.split('/').slice(0, -1).join('/') : null;
  }

  /** Picker Continue: wait for Python, stage the file, read its headers. Then the size check shows. */
  async prepare(source: DatasetSource): Promise<void> {
    this.error = null;
    this.pending = null;
    this.opening = { name: sourceName(source), waiting: runtime.status !== 'ready', startedAt: Date.now(), label: '', lastLine: '' };
    try {
      // a remote 10x mtx folder: the size check from the matrix's header, nothing downloaded until Open
      const remote = remoteMtxMatrix(source);
      if (remote) {
        Object.assign(this.opening, { waiting: false, header: true, startedAt: Date.now() });
        const header = await readMtxHeader(remote.url).catch(() => null);
        if (header) {
          this.pending = {
            source,
            staged: { path: '', name: sourceName(source), bytes: remote.bytes },
            info: mtxInfoFromHeader(header, remote.bytes),
            stageSecs: 0,
            phase: 'check',
            startedAt: 0,
            readSecs: 0,
            lastLine: '',
            stages: [],
            error: null,
            deferred: true,
            dl: null,
          };
          return;
        }
        // header unreadable (CORS on Range, not a matrix, ...): the old way, download first, then check
        Object.assign(this.opening, { waiting: runtime.status !== 'ready', header: false });
      }
      await runtime.whenReady();
      const t0 = Date.now();
      if (this.opening) Object.assign(this.opening, { waiting: false, startedAt: t0 });
      const staged = await runtime.backend.call(
        'dataset.stage',
        { source: plainSource(source) },
        {
          onEvent: (e) => {
            if (!this.opening) return;
            if (e.type === 'progress') Object.assign(this.opening, { label: e.label, done: e.done, total: e.total });
            else if (e.type === 'log' && e.text.trim()) this.opening.lastLine = lastLine(e.text);
          },
        },
      );
      const stageSecs = (Date.now() - t0) / 1000;
      if (this.opening) Object.assign(this.opening, { label: 'Checking size', done: undefined, total: undefined, lastLine: '' });
      const info = await runtime.backend.call('dataset.inspect', inspectParams(staged));
      // an mtx folder sclab can't read as one dataset (the picker names the files, so this is a bad header or a clash)
      if (info.format === 'mtx' && (info.problem || info.missing?.length)) {
        throw new Error(info.problem ?? `Missing ${info.missing!.join(', ')}`);
      }
      // a Zarr skips the size check: it opens in view only, Load checks the size (session.openView)
      const zarr = info.format === 'zarr';
      const expression = info.expression?.show ? defaultForm(info.expression) : null;
      this.pending = { source, staged, info, stageSecs, phase: zarr ? 'reading' : 'check', startedAt: zarr ? Date.now() : 0, readSecs: 0, lastLine: '', stages: [], error: null, deferred: false, dl: null, expression };
    } catch (e) {
      this.error = toErrorInfo(e);
      throw e;
    } finally {
      this.opening = null;
    }
  }

  /** Size check Open: read the staged file. The caller prepares the workspace after. `onPhase` (a caller without the
   *  size check on screen, the job card): called when a remote folder's download makes progress (`dl`), and when the
   *  backend starts reading (`dl` null). `origin`: what the generated code reads instead of the file's name (the viewer:
   *  the data's download address). */
  async openPending(maxBarcodes: number | null, workflow: string, onPhase?: (dl: { done: number; total?: number } | null) => void, origin?: DatasetOrigin): Promise<DatasetSummary> {
    const p = this.pending;
    if (!p) throw new Error('Nothing to open');
    Object.assign(p, { phase: 'reading', startedAt: Date.now(), lastLine: '', stages: [], error: null });
    try {
      if (p.deferred) await this.stageDeferred(p, onPhase);
      onPhase?.(null);
      const summary = await runtime.backend.call(
        'dataset.open',
        // the Layer roles section's choice, when it showed (a staged mtx folder never has one)
        { staged: plainStaged(p.staged), max_barcodes: maxBarcodes, workflow, ...choiceParams(choiceOf(p.info.expression, p.expression ?? null)), ...(origin ? { origin: { ...origin } } : {}) },
        {
          onEvent: (e) => {
            if (e.type === 'log' && e.text.trim()) p.lastLine = lastLine(e.text);
            else if (e.type === 'progress') {
              const cur = p.stages[p.stages.length - 1];
              if (cur?.label !== e.label) {
                const now = Date.now();
                if (cur) cur.secs = (now - cur.at) / 1000;
                p.stages.push({ label: e.label, at: now, secs: null });
              }
            }
          },
        },
      );
      p.readSecs = (Date.now() - p.startedAt) / 1000;
      const cur = p.stages[p.stages.length - 1];
      if (cur && cur.secs == null) cur.secs = (Date.now() - cur.at) / 1000;
      this.source = p.source;
      this.maxBarcodes = maxBarcodes;
      this.info = p.info;
      this.lazy = null;
      this.summary = summary;
      this.openHistLen = summary.history.length;
      this.openSecs = p.readSecs;
      this.openShape = [summary.n_obs, summary.n_vars];
      this.openObs = summary.obs.map((o) => o.name);
      this.noteOpened(summary);
      return summary;
    } catch (e) {
      this.failPending(e);
      throw e;
    }
  }

  /** What the backend noticed about the file while opening it (`open_warnings`: a file with no X, a layer stands in): a
   *  warning toast each, which stays until closed. */
  private noteOpened(summary: DatasetSummary) {
    for (const w of summary.open_warnings ?? []) toasts.push('warning', w, null, `open:${summary.name}:${w}`);
  }

  /** Open of a header-checked remote mtx folder: download it (progress `p.dl`), then read the staged folder's headers
   *  again (its own shape wins over the header's). Stages: Downloading, Reading 10x mtx; dataset.open's follow. */
  private async stageDeferred(p: Pending, onPhase?: (dl: { done: number; total?: number } | null) => void): Promise<void> {
    if (p.staged.path) {
      // staged by an earlier try (out of memory, Try again): no second download
      p.stages = [{ label: 'Downloading', at: p.startedAt, secs: p.stageSecs }];
      return;
    }
    await runtime.whenReady();
    const t0 = Date.now();
    const files = p.source.kind === 'mtx' ? p.source.files : [];
    p.dl = { done: 0, total: files.length && files.every((f) => f.bytes) ? files.reduce((n, f) => n + f.bytes!, 0) : undefined };
    p.stages = [{ label: 'Downloading', at: t0, secs: null }];
    const staged = await runtime.backend.call(
      'dataset.stage',
      { source: plainSource(p.source) },
      {
        onEvent: (e) => {
          if (e.type === 'progress') {
            p.dl = { done: e.done ?? 0, total: e.total };
            onPhase?.(p.dl);
          }
        },
      },
    );
    const t1 = Date.now();
    p.stageSecs = (t1 - t0) / 1000;
    p.stages[0].secs = p.stageSecs;
    p.dl = null;
    p.stages.push({ label: 'Reading 10x mtx', at: t1, secs: null });
    const info = await runtime.backend.call('dataset.inspect', inspectParams(staged));
    if (info.format === 'mtx' && (info.problem || info.missing?.length)) throw new Error(info.problem ?? `Missing ${info.missing!.join(', ')}`);
    p.staged = staged;
    p.info = info;
  }

  /** A Zarr after prepare(): open it lazily (dataset.view), view only. The caller prepares the workspace after. */
  async openView(workflow: string): Promise<DatasetSummary> {
    const p = this.pending;
    if (!p) throw new Error('Nothing to open');
    Object.assign(p, { phase: 'reading', startedAt: Date.now(), lastLine: '', stages: [], error: null });
    try {
      const summary = await runtime.backend.call(
        'dataset.view',
        { staged: plainStaged(p.staged), workflow },
        {
          onEvent: (e) => {
            if (e.type === 'log' && e.text.trim()) p.lastLine = lastLine(e.text);
            else if (e.type === 'progress' && p.stages[p.stages.length - 1]?.label !== e.label) {
              const now = Date.now();
              const cur = p.stages[p.stages.length - 1];
              if (cur) cur.secs = (now - cur.at) / 1000;
              p.stages.push({ label: e.label, at: now, secs: null });
            }
          },
        },
      );
      p.readSecs = (Date.now() - p.startedAt) / 1000;
      const cur = p.stages[p.stages.length - 1];
      if (cur && cur.secs == null) cur.secs = (Date.now() - cur.at) / 1000;
      this.source = p.source;
      this.maxBarcodes = null;
      this.info = p.info;
      this.summary = summary;
      this.lazy = summary.lazy ? lazyOf(p.info, p.source, summary) : null;
      this.openHistLen = summary.history.length;
      this.openSecs = p.readSecs;
      this.openShape = [summary.n_obs, summary.n_vars];
      this.openObs = summary.obs.map((o) => o.name);
      return summary;
    } catch (e) {
      this.failPending(e);
      throw e;
    }
  }

  /** After Stop of a load: open the restaged Zarr lazily again (view only, as before the load). */
  async reopenView(staged: StagedFile, workflow: string): Promise<DatasetSummary> {
    const summary = await runtime.backend.call('dataset.view', { staged: plainStaged(staged), workflow, replace: true, ...this.reopenChoice() });
    this.summary = summary;
    if (this.info && this.source) this.lazy = lazyOf(this.info, this.source, summary);
    return summary;
  }

  /** dataset.load finished: a compute session from now on (a later reopen reads it whole). */
  loaded(summary: DatasetSummary) {
    this.summary = summary;
    this.lazy = null;
    this.noteOpened(summary);
    for (const fn of this.loadedHooks) fn();
  }

  private loadedHooks: (() => void)[] = [];
  /** Called after each load of a dataset opened in view only (the records: a large file is signed now). */
  onLoaded(fn: () => void) {
    this.loadedHooks.push(fn);
  }

  failPending(e: unknown) {
    const info = toErrorInfo(e);
    if (this.pending && info.type !== 'Stopped') Object.assign(this.pending, { phase: 'error', error: info });
  }

  /** Copy the last source into Python again (restore without a restore point). Fails when the source is
   *  gone (URL offline, a File the browser no longer reads). */
  async restage(): Promise<StagedFile> {
    if (!this.source) throw new Error('No dataset to reopen');
    return runtime.backend.call('dataset.stage', { source: plainSource(this.source) });
  }

  /** Open a restaged file with the same barcode cap, and the workflow chosen in the app (a built-in's key or TOML). */
  async reopen(staged: StagedFile, workflow: string): Promise<DatasetSummary> {
    // a kernel: in place of the open dataset (not added beside it)
    const summary = await runtime.backend.call('dataset.open', { staged: plainStaged(staged), max_barcodes: this.maxBarcodes, workflow, replace: true, ...this.reopenChoice() });
    this.summary = summary;
    return summary;
  }

  /** The layer roles the open dataset was opened with (`summary.expression.open`), for a reopen of its source (Stop,
   *  Restore without a restore point): the same roles and Analyze with. */
  reopenChoice() {
    return choiceParams(reopenChoice(this.summary?.expression));
  }

  /** View only until the layer roles name a matrix to analyze (no X, or Decide later): steps but Layer roles say "Set
   *  layer roles first", the Steps panel shows the banner. */
  get rolesPending(): boolean {
    return !!this.summary?.roles_pending;
  }

  /** What dataset.inspect said about the open dataset's source (kept by the switcher with the dataset). */
  get sourceInfo(): DatasetInfo | null {
    return this.info;
  }

  /** The switcher made another dataset the open one (from its browser copy, its source, or a merge with no source):
   *  its source, barcode cap and summary, and what a reopen after Stop needs (the history its source already had). A
   *  lazy summary (a Zarr reopened from its source) is view only again. */
  adopt(o: {
    source: DatasetSource | null;
    info: DatasetInfo | null;
    maxBarcodes: number | null;
    summary: DatasetSummary;
    openHistLen: number;
    openSecs: number | null;
    openShape: [number, number] | null;
    openObs?: string[] | null;
  }) {
    this.source = o.source;
    this.info = o.info;
    this.maxBarcodes = o.maxBarcodes;
    this.summary = o.summary;
    this.openHistLen = o.openHistLen;
    this.openSecs = o.openSecs;
    this.openShape = o.openShape;
    this.openObs = o.openObs ?? null;
    this.lazy = o.summary.lazy && o.info && o.source ? lazyOf(o.info, o.source, o.summary) : null;
    this.pending = null;
    this.error = null;
  }

  /** Back to the picker: forget the open dataset (Python keeps it until the next open). */
  close() {
    this.summary = null;
    this.source = null;
    this.lazy = null;
    this.info = null;
    this.maxBarcodes = null;
    this.openSecs = null;
    this.openShape = null;
    this.openObs = null;
    this.pending = null;
  }
}

export const dataset = new Dataset();
