// The viewer tier's backend (sclab-web-mockups/embed-viewer/SPEC.md §3.10): JavaScript first, Python later. A Zarr
// store opened by address is read by the embed's reader (jsReader.ts) from the first paint; the app's Python engine
// (a PyodideBackend from backendFactories, the same worker as the app's) is created only when started: on need, on a
// hint, or in the background after the first plot (python.svelte.ts decides when). Once booted, it opens the same
// store (dataset.stage of the address with format "zarr", dataset.inspect, dataset.view: the app's Zarr path, view
// only), and calls the reader can't answer go to it. Nothing the reader drew is asked of Python again: plots, colors
// and columns stay the reader's, so nothing redraws when Python arrives.
//
// Calls:
//   - the reader's (jsReader.ts JS_METHODS), unless it passes (then Python's, as below);
//   - gene labels (UNTIL_PYTHON): the reader's until Python is ready, Python's after;
//   - any other: waits until Python is ready, without starting it (a passive read: results, Code, citations, About's
//     dataset info), then Python's.
// Any other dataset (an .h5ad, a listed file): `python` mode, the app's usual flow (the Boot screen, then Python).
import type { Backend, CallOptions } from '../backend/backend';
import { BackendError, type BackendEvent, type DatasetSummary, type EnvInfo, type Method, type ParamsOf, type ResultOf } from '../backend/protocol';
import { SET_ROLES_FIRST } from '../state/expression';
import type { S3Auth } from '../storage/s3auth';
import { JS_ENV, JS_METHODS, PASS, UNTIL_PYTHON, type JsReader } from './jsReader';
import { devPy } from './python.svelte';
import type { ViewerStage } from './fetchGuard';
import { VIEWER_TEXT } from './text';

export type PyPhase = 'idle' | 'starting' | 'ready' | 'failed';

export interface PyState {
  phase: PyPhase;
  /** 0-100 while starting */
  pct: number;
  /** failed: the error's first line */
  error: string;
  /** Python's own summary of the store, once open there (its History, uns keys, labels, x_name) */
  summary: DatasetSummary | null;
  /** Python's environment, once booted */
  env: EnvInfo | null;
}

/** What Python reads the store from: the address, or (the dev server) the fixture it stands for. */
export type PyAddress = (url: string) => string;

/** Python's "Set layer roles first" (nothing chosen to analyze) is about a step the viewer doesn't have: an error says
 *  it in the viewer's words (Layers is where a layer is chosen), and the opening says nothing (Layers shows it). */
const viewerResult = <T>(r: T): T => {
  const s = r as { open_warnings?: unknown } | null;
  if (!s || typeof s !== 'object' || !Array.isArray(s.open_warnings)) return r;
  return { ...s, open_warnings: s.open_warnings.filter((w) => w !== SET_ROLES_FIRST) } as T;
};
const viewerError = (e: unknown): never => {
  if (!(e instanceof Error) || e.message !== SET_ROLES_FIRST) throw e;
  throw new BackendError({ type: (e as { type?: string }).type ?? 'LookupError', message: VIEWER_TEXT.setLayersFirst });
};

/** Boot phases as a share of "Starting Python · n%": the download most of it, then Python and sclab, then the store. */
function pctOf(e: Extract<BackendEvent, { type: 'boot' }>, prev: number): number {
  if (e.phase === 'download') {
    if (e.status === 'running' && e.total) return Math.max(prev, 5 + Math.round((65 * (e.done ?? 0)) / e.total));
    return Math.max(prev, e.status === 'running' ? 5 : 70);
  }
  if (e.phase === 'start') return Math.max(prev, e.status === 'running' ? 72 : 88);
  if (e.phase === 'ready') return Math.max(prev, 90);
  return prev;
}

const firstLine = (e: unknown) => {
  const m = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  return m.split('\n')[0] || 'Error';
};

export class LazyBackend implements Backend {
  readonly kind = 'pyodide' as const;
  readonly label = 'Pyodide';
  /** the viewer is not cross-origin isolated: a run can't be interrupted, only closed (SPEC §3.4) */
  readonly canInterrupt = false;

  /** zarr: the reader first, Python later · python: everything Python's (an .h5ad, a listed file) · null: undecided */
  mode: 'zarr' | 'python' | null = null;
  js: JsReader | null = null;
  private py: Backend | null = null;
  private pyStart: Promise<void> | null = null;
  private waiters: { resolve: () => void }[] = [];
  private listeners = new Set<(e: BackendEvent) => void>();
  private stateFns = new Set<(s: PyState) => void>();
  private s3: S3Auth[] = [];
  private address: PyAddress = (u) => u;
  /** the store's query (a signature; the worker adds it to each request, Python never holds it) and the root metadata
   *  the reader validated (Python is shown it): fetchGuard.ts */
  private viewer: ViewerStage = {};
  /** times Python was created (tests: none before a hint) */
  created = 0;
  state: PyState = { phase: 'idle', pct: 0, error: '', summary: null, env: null };

  constructor(private readonly factory: () => Backend) {}

  /** The reader holds the dataset; Python opens `js.url` when it starts. */
  useZarr(js: JsReader, address?: PyAddress, viewer: ViewerStage = {}) {
    this.mode = 'zarr';
    this.js = js;
    this.viewer = viewer;
    if (address) this.address = address;
  }

  /** Python reads everything (today's viewer flow). */
  usePython() {
    this.mode = 'python';
  }

  /** State changes (python.svelte.ts mirrors them). */
  onState(fn: (s: PyState) => void): () => void {
    this.stateFns.add(fn);
    return () => void this.stateFns.delete(fn);
  }

  private set(patch: Partial<PyState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.stateFns) fn(this.state);
  }

  subscribe(fn: (e: BackendEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The app's boot: at once in zarr mode (nothing to start); Python's own in python mode. */
  boot(onEvent: (e: BackendEvent) => void): Promise<EnvInfo> {
    if (this.mode === 'zarr') return Promise.resolve(JS_ENV);
    return this.startPython(onEvent).then(() => this.state.env!);
  }

  /** Start Python (once; again after a failure). Resolves when it is ready (and, in zarr mode, the store open). */
  start(): Promise<void> {
    if (this.state.phase === 'ready') return Promise.resolve();
    if (this.pyStart) return this.pyStart;
    return this.startPython(() => {});
  }

  private startPython(onEvent: (e: BackendEvent) => void): Promise<void> {
    if (this.pyStart) return this.pyStart;
    this.set({ phase: 'starting', pct: 0, error: '' });
    const run = async () => {
      if (import.meta.env.DEV && devPy() === 'fail') throw new Error('Simulated on the dev server (?py=fail) · engine host down');
      if (!this.py) {
        this.py = this.factory();
        this.created++;
        if (this.s3.length) this.py.setS3Auth(this.s3);
        this.py.subscribe((e) => this.listeners.forEach((fn) => fn(e)));
      }
      const env = await this.py.boot((e) => {
        onEvent(e);
        if (e.type === 'boot') this.set({ pct: pctOf(e, this.state.pct) });
      });
      this.set({ env });
      await this.openInPython();
    };
    const p = run().then(
      () => {
        this.set({ phase: 'ready', pct: 100 });
        const w = this.waiters;
        this.waiters = [];
        w.forEach((x) => x.resolve());
      },
      (e) => {
        this.set({ phase: 'failed', error: firstLine(e) });
        throw e;
      },
    );
    this.pyStart = p.finally(() => (this.pyStart = null));
    return this.pyStart;
  }

  /** zarr: the same store, opened in Python as the app opens one (view only). */
  private async openInPython(): Promise<void> {
    if (this.mode !== 'zarr' || !this.js || !this.py) return;
    const url = this.address(this.js.url);
    // guarded in the worker (viewer/fetchGuard.ts): a redirect only from a listed host, no cookies or referrer, capped
    const staged = await this.py.call('dataset.stage', { source: { kind: 'url', url, name: `${this.js.name}.zarr`, format: 'zarr', viewer: { ...this.viewer } } });
    await this.py.call('dataset.inspect', { path: staged.path, format: 'zarr' });
    const summary = await this.py.call('dataset.view', { staged: { path: staged.path, name: staged.name, bytes: staged.bytes, format: 'zarr' }, dense_genes: true });
    this.set({ summary, pct: 99 });
  }

  /** Resolves when Python is ready; never starts it. */
  whenReady(): Promise<void> {
    if (this.state.phase === 'ready') return Promise.resolve();
    return new Promise((resolve) => this.waiters.push({ resolve }));
  }

  get ready(): boolean {
    return this.state.phase === 'ready';
  }

  call<M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions): Promise<ResultOf<M>> {
    if (this.mode === 'zarr' && this.js && JS_METHODS.has(method) && !(UNTIL_PYTHON.has(method) && this.ready)) {
      const js = this.js;
      // the reader passed (a layer, a gene over the cap, a limit): Python is needed now, it starts if it hasn't
      return js.call(method, params).then((r) => (r === PASS ? this.viaPython(method, params, opts, true) : (r as ResultOf<M>)));
    }
    return this.viaPython(method, params, opts);
  }

  /** `need`: start Python if it hasn't (else a passive call waits for it without starting it). */
  private async viaPython<M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions, need = false): Promise<ResultOf<M>> {
    if ((this.mode === 'python' || need) && this.state.phase !== 'ready') await this.start();
    else await this.whenReady();
    return this.py!.call(method, params, opts).then(viewerResult, viewerError);
  }

  cancel() {
    this.py?.cancel();
  }

  cancelInstall() {
    this.py?.cancelInstall();
  }

  setS3Auth(list: S3Auth[]) {
    this.s3 = list;
    this.py?.setS3Auth(list);
  }

  cancelUpload() {
    this.py?.cancelUpload();
  }

  /** Discard Python and start a fresh one (`Close and restart`, SPEC §3.4): its pending calls reject (Stopped); in zarr
   *  mode it opens the store again in the background while the reader's views stay. */
  async stop(onEvent: (e: BackendEvent) => void): Promise<EnvInfo> {
    if (this.mode === 'zarr') {
      await this.restartPython();
      return JS_ENV;
    }
    await this.restartPython(onEvent);
    return this.state.env!;
  }

  /** Python discarded and started again (the store reopened in zarr mode). */
  restartPython(onEvent: (e: BackendEvent) => void = () => {}): Promise<void> {
    const old = this.py;
    this.py = null;
    this.pyStart = null;
    void old?.dispose?.().catch(() => {});
    this.set({ phase: 'idle', pct: 0, summary: null });
    return this.startPython(onEvent);
  }

  secrets(): string[] {
    return this.py?.secrets?.() ?? [];
  }

  async dispose(): Promise<void> {
    await this.py?.dispose?.();
    this.py = null;
    for (const w of this.waiters) void w;
    this.waiters = [];
  }
}

/** A refusal for a call while Python never started and the viewer can't wait (tests, the mock). */
export const notStarted = () => new BackendError({ type: 'NotReady', message: 'Python is not running' });
