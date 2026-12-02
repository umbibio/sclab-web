// The open dataset and the way there: stage (copy into Python's FS) -> inspect (headers only) ->
// size check (SizeCheck.dc.html) -> open. Keeps the source and barcode cap so Stop can reopen it.
import type { DatasetInfo, DatasetSource, DatasetSummary, StagedFile } from '../backend';
import { runtime, toErrorInfo, type ErrorInfo } from './runtime.svelte';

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
}

export function sourceName(src: DatasetSource): string {
  if (src.kind === 'file') return src.file.name;
  if (src.name) return src.name;
  const path = src.url.split(/[?#]/)[0];
  return path.split('/').filter(Boolean).pop() ?? src.url;
}

/** "s3.example.org/bucket/dir/" for a URL, "This computer" for a local file. */
export function sourceWhere(src: DatasetSource): string {
  if (src.kind === 'file') return 'This computer';
  const path = src.url.replace(/^[a-z]+:\/\//i, '').split(/[?#]/)[0];
  return path.slice(0, path.lastIndexOf('/') + 1) || path;
}

const lastLine = (text: string) => text.trim().split('\n').pop() ?? '';

// Plain copies for backend.call params: UI state may be a Svelte proxy, which postMessage cannot clone.
const plainSource = (s: DatasetSource): DatasetSource =>
  s.kind === 'file' ? { kind: 'file', file: s.file } : { kind: 'url', url: s.url, ...(s.name ? { name: s.name } : {}) };
const plainStaged = (f: StagedFile): StagedFile => ({ path: f.path, name: f.name, bytes: f.bytes });

class Dataset {
  /** Source of the open dataset. Stop reopens it. */
  source = $state.raw<DatasetSource | null>(null);
  /** Barcode cap the open dataset was read with. */
  maxBarcodes = $state<number | null>(null);
  summary = $state.raw<DatasetSummary | null>(null);
  /** History entries the file itself carried when opened: a reopen has them already, replay starts after. */
  openHistLen = 0;
  /** Seconds the first read took and the shape it gave (the "load" row of History & tables). */
  openSecs = $state<number | null>(null);
  openShape = $state<[number, number] | null>(null);
  opening = $state<Opening | null>(null);
  pending = $state<Pending | null>(null);
  error = $state<ErrorInfo | null>(null);

  /** Picker Continue: wait for Python, stage the file, read its headers. Then the size check shows. */
  async prepare(source: DatasetSource): Promise<void> {
    this.error = null;
    this.pending = null;
    this.opening = { name: sourceName(source), waiting: runtime.status !== 'ready', startedAt: Date.now(), label: '', lastLine: '' };
    try {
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
      const info = await runtime.backend.call('dataset.inspect', { path: staged.path });
      this.pending = { source, staged, info, stageSecs, phase: 'check', startedAt: 0, readSecs: 0, lastLine: '', stages: [], error: null };
    } catch (e) {
      this.error = toErrorInfo(e);
      throw e;
    } finally {
      this.opening = null;
    }
  }

  /** Size check Open: read the staged file. The caller prepares the workspace after. */
  async openPending(maxBarcodes: number | null, workflow: string): Promise<DatasetSummary> {
    const p = this.pending;
    if (!p) throw new Error('Nothing to open');
    Object.assign(p, { phase: 'reading', startedAt: Date.now(), lastLine: '', stages: [], error: null });
    try {
      const summary = await runtime.backend.call(
        'dataset.open',
        { staged: plainStaged(p.staged), max_barcodes: maxBarcodes, workflow },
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
      this.summary = summary;
      this.openHistLen = summary.history.length;
      this.openSecs = p.readSecs;
      this.openShape = [summary.n_obs, summary.n_vars];
      return summary;
    } catch (e) {
      this.failPending(e);
      throw e;
    }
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
    const summary = await runtime.backend.call('dataset.open', { staged: plainStaged(staged), max_barcodes: this.maxBarcodes, workflow });
    this.summary = summary;
    return summary;
  }

  /** Back to the picker: forget the open dataset (Python keeps it until the next open). */
  close() {
    this.summary = null;
    this.source = null;
    this.maxBarcodes = null;
    this.openSecs = null;
    this.openShape = null;
    this.pending = null;
  }
}

export const dataset = new Dataset();
