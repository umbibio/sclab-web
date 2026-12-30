// KernelBackend: sclab-web's RPC in a Jupyter kernel (docs/contracts/kernel-backends.md). One kernel per tab, over
// Jupyter Server's REST API and kernel WebSocket (jupyter.ts). Boot: kernel_info, then the bootstrap (bootstrap.ts:
// the installed sclab_web.kernel when it is the app's version, else the app's own sources pushed into a private
// package), then comm "sclab_web" and env.info over it.
//
// Comm messages (comm_msg `data`):
//   app -> kernel   {id, method, params}
//   kernel -> app   {id, ok: true, result, buffers?: [{name, dtype, n}]} | {id, ok: false, error: {type, message, traceback?}}
//                   {id | null, event: BackendEvent}
// `buffers` names the message's binary buffers in order: each becomes a typed array (numpy dtype str) in `result`
// under its name, as the Pyodide worker's take_buffers does (plot.coords, plot.color, result.dotplot,
// pseudotime.fit_dots). Python's stdout/stderr while a call runs (iopub stream, its parent the call's comm_msg) become
// that call's `log` events.
//
// Cancel = POST interrupt (KeyboardInterrupt: the reply is type 'Cancelled'). Stop = POST restart: pending calls reject
// with 'Stopped', then the bootstrap runs again. Methods whose work the Pyodide worker does in the browser (files read
// into MEMFS, OPFS browser storage) reject with 'Unsupported'; a file from this browser (a picked file, a dataset's
// browser copy read by the page) goes up into the kernel's temp folder (contents API, as the backend switch's move) and is
// opened there, its temp file deleted once open. Package installs run the environment's own manager in
// the kernel (packages.plan, packages.install; cancelInstall interrupts). S3 works through URLs this browser signs
// (kernel/s3.ts): the kernel downloads and uploads, the credentials stay here. Download (.h5ad) and Excel: the kernel
// writes a temp file that this browser downloads over the comm (dataset.read_file); Export · Server files is the
// kernel's own dataset.save_server.
//
// Other clients of the kernel (a notebook opened on it in JupyterLab, kernel/lab.ts): their code's iopub status (busy,
// then idle, the parent an execute_request of another session) makes `activity` events. While their code runs, app
// calls are held here (not sent: they would queue behind it) and go once the kernel is free (GET api/kernels/<id> every
// 2 s while any is held, in case the idle message was missed); Cancel then rejects them and interrupts the notebook's
// cell. A restart asked by another client (its shutdown_reply with restart, or the new kernel's first status
// "starting") loses the data as a restart on its own does, the event saying `elsewhere`. The kernel's `outside` events
// (sclab_web.live: a notebook changed a dataset) go to the subscribers.
import type { Backend, CallOptions } from '../backend';
import { objectUrl } from '../../storage/s3';
import { authFor, redact, signingFetch, type S3Auth } from '../../storage/s3auth';
import { discard, UploadError, type MultipartState } from '../../storage/s3upload';
import {
  BackendError,
  type BackendErrorInfo,
  type BackendEvent,
  type DatasetSource,
  type EnvInfo,
  type Method,
  type ParamsOf,
  type ResultOf,
  type SnapshotStatus,
  type StagedFile,
  type StagedTable,
  type S3Target,
} from '../protocol';
import { MARK, privateName, probeCode, pushCode, readMarked, registerCode, stripAnsi } from './bootstrap';
import { CHUNK_BYTES, JupyterFiles, TEMP_DIR, type TransferOptions } from './contents';
import { browserReach, REACH_WORKER } from './diagnose';
import { JupyterConnection, type ConnectionState, type KernelDeps, type StateInfo } from './jupyter';
import { kernelLabel, profileSecrets, scrub, type KernelProfile } from './profile';
import type { Rest } from './lab';
import { compatible, MIN_SCLAB, sclabOk, type Hello, type PackageManager } from './version';
import { makeMessage, uuid, type JupyterMessage } from './wire';
import { fetchSigned, signFor, uploadFromKernel, type KernelRpc } from './s3';
import { cullText, kernelOffer, PROBE_USER, RunningKernels, type Cull, type RunningList } from './running';

export const COMM_TARGET = 'sclab_web';

/** The kernel's reasons for closing the app's comm (sclab_web.kernel MOVED, SHUTDOWN). */
const MOVED_TEXT = 'This kernel moved to another tab';
const SHUTDOWN_TEXT = 'Kernel shut down from another tab';


export interface KernelBackendOptions {
  /** the app's version (npm semver, __APP_VERSION__): the installed sclab_web must match it */
  appVersion: string;
  /** the app's Python sources, file name -> text (sources.ts) */
  sources: () => Promise<Record<string, string>>;
  /** false on a page served by the Jupyter server (no Pyodide in it): the kernel's refusals don't offer the browser */
  browserPython?: boolean;
  /** browser APIs; defaults to the page's */
  deps?: Partial<KernelDeps>;
  /** ms for the kernel's first answers (kernel_info, the bootstrap, env.info) */
  timeout?: number;
}

/** What each host-side method is, for its Unsupported message. */
const UNSUPPORTED: Partial<Record<Method, string>> = {
  'snapshot.save': 'browser storage',
  'snapshot.restore': 'browser storage',
  'snapshot.export': 'browser storage',
  'snapshot.copy': 'browser storage',
};

/** A Save to S3 from the kernel: its temp .h5ad on the kernel, and a failed upload's state for s3.resume. */
interface KernelSave {
  job: string;
  target: S3Target;
  /** contents path of the kernel's temp file */
  path: string;
  total: number;
  partSize?: number;
  resume: MultipartState | null;
}

const isZarrUrl = (url: string) => /\.zarr\/?$/i.test(url.split(/[?#]/)[0]);

/** The file name of a URL (its last path segment, decoded). */
const urlName = (url: string) => {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/\/+$/, '').split('/').pop() || 'dataset');
  } catch {
    return 'dataset';
  }
};

/** plugins.reload is refused while one of these calls is pending (the kernel would only run it after them). */
const HOLDS_RELOAD: Record<string, string> = {
  'step.run': 'Unavailable while a step runs',
  'step.action': 'Unavailable while a step runs',
  'session.replay': 'Unavailable while a step runs',
  'packages.install': 'Waiting for the install',
};

const unsupported = (what: string) => new BackendError({ type: 'Unsupported', message: `Not available with a kernel yet: ${what}` });

const NO_STORAGE: SnapshotStatus = { available: false, quota_bytes: null, usage_bytes: null, reason: 'No browser storage with a kernel' };

/** numpy dtype str -> typed array */
const TYPED: Record<string, new (b: ArrayBuffer, o: number, n: number) => ArrayBufferView> = {
  '<f4': Float32Array, '<f8': Float64Array, '|u1': Uint8Array, '|b1': Uint8Array, '|i1': Int8Array,
  '<u2': Uint16Array, '<i2': Int16Array, '<u4': Uint32Array, '<i4': Int32Array,
};

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  opts?: CallOptions;
  msgId: string;
  method?: Method;
}

/** while app calls wait for another client's code: how often the kernel's execution state is asked (a missed idle) */
const HELD_POLL_MS = 2000;
/** our call queued behind another client's code when Cancel interrupted that: interrupt again this long after ours
 *  starts (inside the comm handler, which answers Cancelled) */
const REINTERRUPT_MS = 100;

/** ms to wait for an execute's iopub output (stdout, idle) once its shell reply is in */
const IOPUB_GRACE_MS = 1500;
/** a bootstrap request whose output is missing is sent again this many times */
const BOOTSTRAP_TRIES = 3;

interface Exec {
  stdout: string;
  reply: Record<string, unknown> | null;
  idle: boolean;
  timer?: ReturnType<typeof setTimeout>;
  resolve: (stdout: string) => void;
  reject: (e: unknown) => void;
}

interface Probe {
  python: string;
  sclab: string | null;
  sclab_error?: string;
  hello: Hello | null;
  module: string | null;
  error?: string;
}

/** The reach probe worker's URL (absolute against the page: the pages build has a relative base); null without a page. */
function reachWorkerUrl(doc: Document | undefined): string | null {
  try {
    return doc ? new URL(`${import.meta.env.BASE_URL}${REACH_WORKER}`, doc.baseURI).href : null;
  } catch {
    return null;
  }
}

function defaultDeps(): KernelDeps {
  const g = globalThis as typeof globalThis & { sessionStorage?: Storage; document?: Document; location?: Location };
  let storage: Storage | null = null;
  try {
    storage = g.sessionStorage ?? null;
  } catch {
    /* blocked */
  }
  return {
    fetch: globalThis.fetch.bind(globalThis),
    WebSocket: globalThis.WebSocket,
    storage,
    cookie: () => g.document?.cookie ?? '',
    pageOrigin: g.location?.origin ?? '',
    reach: browserReach(reachWorkerUrl(g.document)),
    navigationType: () => {
      try {
        return (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type ?? 'navigate';
      } catch {
        return 'navigate';
      }
    },
  };
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const t = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BackendError({ type: 'KernelTimeout', message: `${what} · no answer from the kernel in ${Math.round(ms / 1000)} s` })), ms);
  });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
}

export class KernelBackend implements Backend {
  readonly kind = 'kernel' as const;
  readonly label: string;
  readonly canInterrupt = true;

  private readonly conn: JupyterConnection;
  private readonly deps: KernelDeps;
  private readonly timeout: number;
  private pending = new Map<number, Pending>();
  /** comm_msg msg_id -> call id (its stdout/stderr) */
  private byMsg = new Map<string, number>();
  private execs = new Map<string, Exec>();
  private infoWaits = new Map<string, () => void>();
  private listeners = new Set<(e: BackendEvent) => void>();
  private nextId = 1;
  private commId: string | null = null;
  /** the package registered: 'sclab_web' or the private one */
  module: string | null = null;
  /** the registered package's hello(): versions and the environment's package manager */
  hello: Hello | null = null;
  /** the comm of a connection that was lost: a Retry that reaches the same kernel uses it again */
  private lostComm: string | null = null;
  private ready = false;
  /** our own restart (Stop) or boot is under way: the kernel's restart status is expected */
  private booting = false;
  /** the handshake again after the kernel restarted on its own: calls made meanwhile wait for it (Reopen right away) */
  private rehandshake: Promise<void> | null = null;
  private lastMemory: { used: number; limit: number; live?: number; source?: 'cgroup' | 'host' } | null = null;
  /** the credentialed buckets: URLs handed to the kernel are presigned with them here (never sent to the kernel) */
  private s3Auth: S3Auth[] = [];
  /** this browser's requests to S3 (a multipart upload's create, complete, abort): signed for credentialed buckets */
  private s3fetch: ReturnType<typeof signingFetch>;
  /** Save to S3: failed uploads kept for s3.resume, by job */
  private saves = new Map<string, KernelSave>();
  /** the running upload's abort (cancelUpload) */
  private uploadAbort: AbortController | null = null;
  /** a kernel PUT call is in flight (cancelUpload interrupts it) */
  private putting = false;
  /** Cancel arrived while the kernel still wrote the file: the upload doesn't start */
  private cancelBeforeUpload = false;
  /** the running download of an export (.h5ad, Excel) from the kernel: cancel() aborts it */
  private exportAbort: AbortController | null = null;
  private sourcesCache: Promise<Record<string, string>> | null = null;
  private filesCache: JupyterFiles | null = null;
  /** other clients' execute_requests running now (their msg ids) */
  private foreign = new Set<string>();
  /** app calls held while another client's code runs: their frames, sent in order once the kernel is free */
  private held: { id: number; send: () => void }[] = [];
  private heldPoll: ReturnType<typeof setInterval> | null = null;
  /** the last activity told (busy, waiting) */
  private lastActivity = { busy: false, waiting: false };
  /** Cancel interrupted another client's code while our call was queued behind it: interrupt ours when it starts */
  private interruptOnStart = false;
  /** this tab lost the kernel to another tab ('moved') or the kernel is gone ('gone'): nothing reconnects */
  ended: 'moved' | 'gone' | null = null;
  /** the server's kernels (Settings → Backend → Running kernels) */
  readonly kernels: RunningKernels;

  constructor(
    private readonly profile: KernelProfile,
    private readonly opts: KernelBackendOptions,
  ) {
    this.label = kernelLabel(profile);
    this.timeout = opts.timeout ?? 120_000;
    this.deps = { ...defaultDeps(), ...opts.deps };
    this.conn = new JupyterConnection(profile, this.deps);
    this.s3fetch = signingFetch(this.deps.fetch, () => this.s3Auth);
    this.conn.onMessage = (m) => this.onMessage(m);
    this.conn.onState = (s, info) => this.onConnState(s, info);
    this.kernels = new RunningKernels({ profile, deps: this.deps, rest: (m, p, b, ok) => this.conn.rest(m, p, b, ok) });
    const w = globalThis as typeof globalThis & { addEventListener?: (t: string, f: (e: Event) => void) => void; location?: Location };
    // leaving the page: close the comm (the kernel frees it for a reload of this tab) and the socket; the kernel stays.
    // Back to it from the back/forward cache: the page is as it was but its connection closed, so it loads again (a
    // reload: it reattaches)
    if (typeof w.addEventListener === 'function' && typeof (globalThis as { document?: unknown }).document !== 'undefined') {
      w.addEventListener('pagehide', () => this.detach());
      w.addEventListener('pageshow', (e) => {
        if ((e as PageTransitionEvent).persisted && this.detached && !this.ended) w.location?.reload();
      });
    }
  }

  /** detach() ran (the page was hidden): the comm and socket are closed */
  private detached = false;

  /** The server culls idle kernels (the kernel's hello), null: off or unknown. */
  get cull(): Cull | null {
    return this.hello?.cull ?? null;
  }

  /** This tab holds the kernel's comm. */
  get owns(): boolean {
    return !!this.commId && !this.ended;
  }

  /** The server's kernels: this tab's, other tabs', free ones; sclab kernels listed, others counted. */
  runningKernels(): Promise<RunningList> {
    return this.kernels.list({ id: this.ended === 'gone' ? null : this.conn.kernelId, owns: this.owns });
  }

  /** The base URL of the Jupyter server (never the token). */
  get baseUrl(): string {
    return this.profile.baseUrl;
  }

  /** The same origin as the page (the local app: its cookie login). */
  get sameOrigin(): boolean {
    return this.profile.sameOrigin;
  }

  /** Where the same server serves JupyterLab ('/lab'): same origin only (cross-origin, its pages would need the token);
   *  null when it doesn't serve it. */
  get labPath(): string | null {
    return this.profile.sameOrigin ? (this.profile.lab ?? null) : null;
  }

  /** The app's kernel (null before boot). */
  get kernelId(): string | null {
    return this.conn.kernelId;
  }

  get kernelName(): string {
    return this.profile.kernelName ?? 'python3';
  }

  /** REST calls of this connection (the contents and sessions APIs for kernel/lab.ts): its auth, its errors. */
  readonly rest: Rest = (method, path, body, missingOk) => this.conn.rest(method, path, body, missingOk);

  /** Another client's code runs in the kernel now (a notebook's cell). */
  get notebookBusy(): boolean {
    return this.foreign.size > 0;
  }

  /** An app call waits for another client's code. */
  get waiting(): boolean {
    return this.held.length > 0 || (this.foreign.size > 0 && this.pending.size > 0);
  }

  /** The kernel environment's package manager (hello), null before boot or from an older kernel package. */
  get packageManager(): PackageManager | null {
    return this.hello?.package_manager ?? null;
  }

  /** The Jupyter root the kernel runs in (absolute; hello), null before boot: contents paths are relative to it. */
  get root(): string | null {
    return this.hello?.root ?? null;
  }

  /** Retry after the connection was lost: reconnect to the same kernel (its data kept); the app's comm comes back. */
  async reconnect(): Promise<void> {
    try {
      await this.conn.retry();
    } catch (e) {
      throw this.toError(e);
    }
  }

  /** Values to redact from logs and reports: the token. */
  secrets(): string[] {
    return profileSecrets(this.profile);
  }

  subscribe(fn: (e: BackendEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ------------------------------------------------------------------ boot, stop

  async boot(onEvent: (e: BackendEvent) => void): Promise<EnvInfo> {
    // a tab without a kernel offers the free sclab kernels first (never in Test: no storage, its own kernel)
    const pick = this.deps.storage && kernelOffer.choose ? () => this.offer() : undefined;
    for (let tries = 0; ; tries++) {
      try {
        return await this.start(onEvent, () => this.conn.start(pick));
      } catch (e) {
        // the stored kernel (a duplicated tab) or the one picked is another tab's: forgotten (refused), so start again
        // with no kernel: the offer, or a new one. Never taken silently.
        if (!(e instanceof BackendError && e.type === 'KernelRefused') || tries >= 2) throw e;
      }
    }
  }

  /** "Attach to a running kernel?": the free sclab kernels, if any; the app's answer (an id, or null: a new one). */
  private async offer(): Promise<string | null> {
    let list: RunningList;
    try {
      list = await this.kernels.list();
    } catch {
      return null;
    }
    const free = list.rows.filter((r) => r.tag === 'free' && !r.busy);
    if (!free.length || !kernelOffer.choose) return null;
    return kernelOffer.choose(free);
  }

  /**
   * Make running kernel `id` this tab's (Running kernels: Attach a free one, Take over another tab's, Take it back). The
   * comm on the kernel in use closes (it keeps running); `takeover`: the other tab's comm is closed with "moved". A
   * refusal (another tab attached first) or a failure: back to the kernel this tab had, then the error.
   */
  async attach(id: string, takeover: boolean, onEvent: (e: BackendEvent) => void = () => {}): Promise<EnvInfo> {
    const prev = this.ended ? null : this.conn.kernelId;
    this.failAll({ type: 'Stopped', message: 'Stopped' });
    if (this.commId) this.conn.send(makeMessage('shell', 'comm_close', { comm_id: this.commId, data: {} }, this.conn.session));
    this.commId = null;
    this.lostComm = null;
    this.ready = false;
    this.ended = null;
    this.kernels.forget(id);
    try {
      return await this.start(onEvent, () => this.conn.attach(id), takeover);
    } catch (e) {
      const err = this.toError(e);
      if (prev && prev !== id) {
        try {
          await this.start(() => {}, () => this.conn.attach(prev));
        } catch {
          /* the kernel this tab had is gone too: no kernel */
        }
      }
      throw err;
    }
  }

  /** "Start new kernel" (the kernel moved to another tab, or is gone): this tab forgets it (it keeps running if it
   *  still does) and starts a new one. */
  async newKernel(onEvent: (e: BackendEvent) => void): Promise<EnvInfo> {
    this.failAll({ type: 'Stopped', message: 'Stopped' });
    this.commId = null;
    this.lostComm = null;
    this.ready = false;
    this.ended = null;
    this.conn.forget();
    return this.start(onEvent, () => this.conn.start());
  }

  /** Shut down kernel `id` from Running kernels: this tab's own (its data gone: the connection reads gone, `self`), or
   *  another one (its tab reads "Kernel shut down from another tab"). */
  async shutdownKernel(id: string): Promise<void> {
    if (id === this.conn.kernelId && !this.ended) {
      await this.shutdown();
      this.kernels.forget(id);
      this.ended = 'gone';
      this.emit({ type: 'connection', state: 'gone', message: 'Kernel shut down', reason: 'self' });
      return;
    }
    await this.kernels.shutdown(id);
  }

  async stop(onEvent: (e: BackendEvent) => void): Promise<EnvInfo> {
    this.failAll({ type: 'Stopped', message: 'Stopped' });
    this.conn.clearOutbox();
    return this.start(onEvent, () => (this.conn.kernelId ? this.conn.restart() : this.conn.start()));
  }

  private async start(onEvent: (e: BackendEvent) => void, connect: () => Promise<void>, takeover = false): Promise<EnvInfo> {
    this.booting = true;
    this.ready = false;
    this.commId = null;
    onEvent({ type: 'boot', phase: 'isolation', status: 'skipped' });
    onEvent({ type: 'boot', phase: 'download', status: 'skipped' });
    onEvent({ type: 'boot', phase: 'start', status: 'running' });
    try {
      await connect();
      this.detached = false;
      const env = await this.handshake(takeover);
      onEvent({ type: 'boot', phase: 'start', status: 'ok' });
      onEvent({ type: 'boot', phase: 'ready', status: 'ok' });
      return env;
    } catch (e) {
      const err = this.toError(e);
      onEvent({ type: 'boot', phase: 'start', status: 'failed', message: err.message });
      throw err;
    } finally {
      this.booting = false;
    }
  }

  private sources() {
    return (this.sourcesCache ??= this.opts.sources());
  }

  /** kernel_info, bootstrap, comm, env.info. `takeover`: the comm takes the kernel from the tab that has it. */
  private async handshake(takeover = false): Promise<EnvInfo> {
    await this.kernelInfo();
    const files = await this.sources();
    const priv = privateName(files);
    const probe = await this.runMarked<Probe>(probeCode(priv), 'Checking the kernel');
    if (!probe.sclab)
      throw new BackendError({ type: 'SclabMissing', message: `sclab is not installed in the kernel's Python · pip install "sclab>=${MIN_SCLAB}"`, traceback: probe.sclab_error });
    if (!sclabOk(probe.sclab))
      throw new BackendError({ type: 'SclabTooOld', message: `sclab ${probe.sclab} in the kernel · needs ${MIN_SCLAB} or later` });
    let module: string;
    let hello = probe.hello;
    if (probe.module === priv) module = priv;
    else if (probe.module === 'sclab_web' && compatible(probe.hello, this.opts.appVersion)) module = 'sclab_web';
    else {
      if (!('kernel.py' in files)) throw new BackendError({ type: 'BootstrapFailed', message: "This app build can't use a kernel · use the full build" });
      const pushed = await this.runMarked<{ hello: Hello | null; error?: string; traceback?: string }>(pushCode(priv, files), 'Sending the app\'s Python');
      if (!pushed.hello) throw new BackendError({ type: 'BootstrapFailed', message: `The app's Python failed in the kernel · ${pushed.error ?? 'no answer'}`, traceback: pushed.traceback });
      module = priv;
      hello = pushed.hello;
    }
    await this.runMarked(registerCode(module), 'Registering');
    this.module = module;
    this.hello = hello;
    this.lostComm = null;
    this.commId = uuid();
    // a reload of this tab: its old comm (left open if the page died before pagehide) is taken over. So is a restored
    // tab's (reopen closed tab, back/forward: the same kernel id) when no socket is open on the kernel: nobody has it.
    // A duplicated tab has the same kernel id (sessionStorage is copied) while the first tab is still connected: the
    // kernel refuses it (KernelRefused) and it forgets the kernel, so it starts its own (or attaches a free one)
    const stale = this.conn.reattached && (this.deps.navigationType() === 'reload' || this.conn.unattended);
    const data = takeover || stale ? { takeover: true } : {};
    this.conn.send(makeMessage('shell', 'comm_open', { comm_id: this.commId, target_name: COMM_TARGET, data }, this.conn.session));
    this.ready = true;
    const env = await withTimeout(this.request('env.info', {}), this.timeout, 'env.info');
    if (env.memory_limit == null && this.lastMemory) return { ...env, memory_limit: this.lastMemory.limit, memory_source: this.lastMemory.source ?? null };
    return env;
  }

  /** Wait until the kernel answers kernel_info (asked again every 2 s: a kernel still starting drops it). */
  private kernelInfo(): Promise<void> {
    return withTimeout(
      new Promise<void>((resolve) => {
        const ids: string[] = [];
        let timer: ReturnType<typeof setInterval> | null = null;
        const done = () => {
          if (timer) clearInterval(timer);
          for (const id of ids) this.infoWaits.delete(id);
          resolve();
        };
        const ask = () => {
          const m = makeMessage('shell', 'kernel_info_request', {}, this.conn.session);
          ids.push(m.header.msg_id);
          this.infoWaits.set(m.header.msg_id, done);
          this.conn.send(m);
        };
        ask();
        timer = setInterval(ask, 2000);
      }),
      this.timeout,
      'Starting the kernel',
    ).catch((e) => {
      this.infoWaits.clear();
      throw e;
    });
  }

  /** Run bootstrap code (silent: no history, no execution count) and read its MARK line. A freshly (re)started kernel
   *  can answer on the shell channel before the socket's iopub subscription is live (a PUB/SUB socket drops what it
   *  missed: the stdout and idle messages of the first requests after a restart): the code is idempotent, so a request
   *  whose output never arrived is sent again. */
  private async runMarked<T>(code: string, what: string): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const m = makeMessage('shell', 'execute_request', { code, silent: true, store_history: false, user_expressions: {}, allow_stdin: false, stop_on_error: false }, this.conn.session);
      const done = new Promise<string>((resolve, reject) => this.execs.set(m.header.msg_id, { stdout: '', reply: null, idle: false, resolve, reject }));
      this.conn.send(m);
      let stdout: string;
      try {
        stdout = await withTimeout(done, this.timeout, what);
      } finally {
        const x = this.execs.get(m.header.msg_id);
        if (x?.timer) clearTimeout(x.timer);
        this.execs.delete(m.header.msg_id);
      }
      const out = readMarked<T>(stdout);
      if (out != null) return out;
      if (attempt >= BOOTSTRAP_TRIES) throw new BackendError({ type: 'BootstrapFailed', message: `${what} · no answer from the kernel` });
    }
  }

  // ------------------------------------------------------------------ calls

  /** The Jupyter server's files (contents API): the Server files listing and the backend switch's transfers. */
  files(): JupyterFiles {
    return (this.filesCache ??= new JupyterFiles(this.profile, { fetch: this.deps.fetch, cookie: this.deps.cookie, reach: this.deps.reach, onLapse: (c, m) => this.conn.lapsed(c, m) }));
  }

  /**
   * A file on the server (a contents path) into this browser: the kernel reads it in pieces of `chunkBytes` that come
   * as binary buffers over the comm (`dataset.read_file`), never through Jupyter's files/ (which a cross-origin page
   * could only reach with the token in its URL). The kernel holds one piece at a time; progress after each; an abort
   * stops before the next piece (type 'Cancelled').
   */
  async download(path: string, o: TransferOptions & { chunkBytes?: number } = {}): Promise<Blob> {
    const step = o.chunkBytes ?? CHUNK_BYTES;
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let done = 0;
    for (;;) {
      if (o.signal?.aborted) throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
      const r = await this.request('dataset.read_file', { path, offset: done, length: step });
      if (o.signal?.aborted) throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
      if (r.n && r.data) {
        parts.push(r.data as Uint8Array<ArrayBuffer>);
        done += r.data.length;
      }
      o.onProgress?.(done, r.size);
      if (done >= r.size) break;
      if (!r.n) throw new BackendError({ type: 'KernelHTTPError', message: `Download from ${this.host} incomplete · ${done} of ${r.size} bytes` });
    }
    return new Blob(parts, { type: 'application/x-hdf5' });
  }

  /** "localhost:8888" */
  get host(): string {
    return new URL(this.profile.baseUrl).host;
  }

  call<M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions): Promise<ResultOf<M>> {
    const what = UNSUPPORTED[method];
    const p = params as Record<string, unknown>;
    if (what) return Promise.reject(unsupported(what));
    if (method === 'plugins.reload') {
      const held = [...this.pending.values()].map((c) => HOLDS_RELOAD[c.method ?? '']).find(Boolean);
      if (held) return Promise.reject(new BackendError({ type: 'Busy', message: held }));
    }
    // Save to S3: the kernel writes and uploads, this browser signs
    if (method === 's3.save') return this.s3Save(params as ParamsOf<'s3.save'>, opts) as Promise<ResultOf<M>>;
    if (method === 's3.resume') return this.s3Resume((params as ParamsOf<'s3.resume'>).job, opts) as Promise<ResultOf<M>>;
    if (method === 's3.discard') return this.s3Discard((params as ParamsOf<'s3.discard'>).job) as Promise<ResultOf<M>>;
    // a URL in a credentialed bucket: probed through a presigned GET (the kernel tries HEAD, then a 1-byte GET)
    if (method === 'source.probe') {
      const pp = params as ParamsOf<'source.probe'>;
      return signFor(this.s3Auth, pp.url)
        .then((url) => this.request('source.probe', { ...pp, url }, opts))
        .catch((e) => {
          throw this.clean(e);
        }) as Promise<ResultOf<M>>;
    }
    // Attach Metadata's table: from this browser (uploaded) or a URL (downloaded by the kernel), kept under the root
    if (method === 'table.upload') return this.uploadTable(p as ParamsOf<'table.upload'>, opts) as Promise<ResultOf<M>>;
    // the Files library (sclab_web/files.py, under <root>/.sclab/files): a file from this browser or a URL arrives as a
    // temp file the kernel moves in; a server file is copied in by the kernel; bytes come back through dataset.read_file
    if (method === 'files.add') return this.addFile(p as ParamsOf<'files.add'>, opts) as Promise<ResultOf<M>>;
    if (method === 'files.read') return this.readFile((p as ParamsOf<'files.read'>).sha256, opts) as Promise<ResultOf<M>>;
    // a source: a server file (nothing copied), a URL the kernel downloads, a file from this browser uploaded
    if (method === 'dataset.stage') return this.stage(p.source as DatasetSource, opts) as Promise<ResultOf<M>>;
    // a merge input from its source, staged on the kernel side (a dataset live in the kernel needs none: it is read in
    // place); a browser copy: there is none here
    if (method === 'merge.stage') return this.mergeStage(params as ParamsOf<'merge.stage'>, opts) as Promise<ResultOf<M>>;
    if ((method === 'dataset.open' || method === 'dataset.view') && p && 'source' in p && p.source) {
      const { source, ...rest } = p;
      return this.stage(source as DatasetSource, opts).then((staged) => this.call(method, { ...rest, staged } as ParamsOf<M>, opts));
    }
    // an uploaded file, once read into memory (opened, read again by a start over): its temp file goes
    if (method === 'dataset.open' || method === 'dataset.start_over') {
      const path = method === 'dataset.open' ? (p.staged as StagedFile | undefined)?.path : (p.path as string | undefined);
      if (path && this.uploads.has(path)) return this.request(method, this.wireParams(method, p), opts).finally(() => this.dropUpload(path)) as Promise<ResultOf<M>>;
    }
    // Download (Export) and Excel: the kernel writes a temp file, this browser downloads it through the comm
    if (method === 'dataset.export_h5ad') return this.exportH5ad(opts) as Promise<ResultOf<M>>;
    if (method === 'result.xlsx') return this.exportXlsx((params as ParamsOf<'result.xlsx'>).key, opts) as Promise<ResultOf<M>>;
    // browser storage: none in kernel mode (the app then skips restore points and browser copies)
    if (method === 'snapshot.status') return Promise.resolve(NO_STORAGE as ResultOf<M>);
    if (method === 'snapshot.list') return Promise.resolve([] as ResultOf<M>);
    if (method === 'snapshot.delete') return Promise.resolve({ deleted: 0 } as ResultOf<M>);
    if (method === 'snapshot.annotate') return Promise.resolve({} as ResultOf<M>);
    return this.request(method, this.wireParams(method, p), opts);
  }

  /** merge.stage here: the source staged as dataset.stage does (a server file in place, a URL downloaded by the kernel),
   *  then read by merge.add_input. Progress "Reading <name>". */
  private async mergeStage(p: ParamsOf<'merge.stage'>, opts?: CallOptions) {
    if (p.snapshot || !p.source) throw unsupported('browser storage');
    opts?.onEvent?.({ type: 'progress', label: `Reading ${p.name}` });
    const staged = await this.stage(p.source, opts);
    return this.request('merge.add_input', { key: p.key, path: staged.path, max_barcodes: p.max_barcodes ?? null, ...(staged.format === 'zarr' ? { format: 'zarr' } : {}) }, opts);
  }

  /** The running table upload's abort (cancel) */
  private tableAbort: AbortController | null = null;
  /** The running upload of a dataset file from this browser (cancel) */
  private stageAbort: AbortController | null = null;
  /** Dataset files uploaded into the temp folder and not read yet (contents paths): deleted once opened, or when the next
   *  one is staged (a size check closed without opening) */
  private uploads = new Set<string>();

  /** A dataset file from this browser (a picked file, a browser copy) up into the temp folder in 8 MB chunks (progress
   *  "Uploading", bytes), as the backend switch moves a dataset. Cancel aborts it (the partial file is deleted). */
  private async uploadDataset(file: File, opts?: CallOptions): Promise<StagedFile> {
    for (const old of [...this.uploads]) void this.dropUpload(old);
    const ac = (this.stageAbort = new AbortController());
    const path = `${TEMP_DIR}/${uuid()}${/\.[A-Za-z0-9]{1,8}$/.exec(file.name)?.[0] ?? ''}`;
    try {
      await this.files().upload(path, file, {
        signal: ac.signal,
        onProgress: (done, total) => opts?.onEvent?.({ type: 'progress', label: 'Uploading', done, total }),
      });
    } finally {
      if (this.stageAbort === ac) this.stageAbort = null;
    }
    this.uploads.add(path);
    return { path, name: file.name, bytes: file.size };
  }

  /** An uploaded dataset file goes (the kernel deletes it; failing that, the contents API). */
  private async dropUpload(path: string): Promise<void> {
    this.uploads.delete(path);
    await this.request('dataset.drop_temp', { path }).catch(() => this.files().remove(path).catch(() => {}));
  }

  /** table.upload here: a file from this browser goes to the server in 8 MB chunks (the contents API, into the temp
   *  folder; progress "Uploading"), a URL is downloaded by the kernel (as a dataset's; progress "Downloading"); then
   *  table.adopt keeps it as `.sclab/uploads/<name>` under the root (the contents API refuses a hidden folder). */
  private async uploadTable(p: ParamsOf<'table.upload'>, opts?: CallOptions): Promise<StagedTable> {
    let staged: StagedFile;
    if ('url' in p) {
      staged = await this.stage({ kind: 'url', url: p.url, ...(p.name ? { name: p.name } : {}) } as DatasetSource, opts);
    } else {
      const ac = (this.tableAbort = new AbortController());
      const path = `${TEMP_DIR}/${uuid()}${/\.[A-Za-z0-9]{1,8}$/.exec(p.name)?.[0] ?? ''}`;
      try {
        await this.files().upload(path, p.file, {
          signal: ac.signal,
          onProgress: (done, total) => opts?.onEvent?.({ type: 'progress', label: 'Uploading', done, total }),
        });
      } finally {
        this.tableAbort = null;
      }
      staged = { path, name: p.name, bytes: p.file.size };
    }
    try {
      return await this.request('table.adopt', { path: staged.path, name: staged.name }, opts);
    } catch (e) {
      await this.files().remove(staged.path).catch(() => {});
      throw e;
    }
  }

  /** files.add here: a server file is copied in by the kernel; a file from this browser goes up into the temp folder
   *  (progress "Uploading"), a URL is downloaded by the kernel (progress "Downloading"), then moved in. */
  private async addFile(p: ParamsOf<'files.add'>, opts?: CallOptions): Promise<ResultOf<'files.add'>> {
    const replace = !!p.replace;
    if ('server' in p) return this.request('files.add', { server: p.server, kind: p.kind, replace, ...(p.name ? { name: p.name } : {}) }, opts) as Promise<ResultOf<'files.add'>>;
    let staged: StagedFile;
    if ('url' in p) staged = await this.stage({ kind: 'url', url: p.url, ...(p.name ? { name: p.name } : {}) } as DatasetSource, opts);
    else {
      const ac = (this.tableAbort = new AbortController());
      const path = `${TEMP_DIR}/${uuid()}${/\.[A-Za-z0-9]{1,8}$/.exec(p.name)?.[0] ?? ''}`;
      try {
        await this.files().upload(path, p.file, {
          signal: ac.signal,
          onProgress: (done, total) => opts?.onEvent?.({ type: 'progress', label: 'Uploading', done, total }),
        });
      } finally {
        this.tableAbort = null;
      }
      staged = { path, name: p.name, bytes: p.file.size };
    }
    try {
      return (await this.request('files.add', { temp: staged.path, name: staged.name, kind: p.kind, replace }, opts)) as ResultOf<'files.add'>;
    } catch (e) {
      await this.files().remove(staged.path).catch(() => {});
      throw e;
    }
  }

  /** files.read here: the file's contents path (files.locate), downloaded through the comm. */
  private async readFile(sha256: string, opts?: CallOptions): Promise<ResultOf<'files.read'>> {
    const { file, rel } = await this.request('files.locate', { sha256 }, opts);
    const blob = await this.download(rel, { onProgress: (done, total) => opts?.onEvent?.({ type: 'progress', label: 'Downloading', done, total }) });
    return { file, bytes: new Uint8Array(await blob.arrayBuffer()) };
  }

  /** dataset.stage here: a server file as it is (dataset.server_file checks it's there), a URL downloaded by the kernel
   *  (dataset.fetch_url, progress "Downloading"; a .zarr URL is read in place), a 10x mtx folder of URLs downloaded into
   *  one folder (dataset.fetch_files). A URL in a credentialed bucket goes presigned (kernel/s3.ts fetchSigned: an
   *  expired link is signed again once). A file from this browser is uploaded (uploadDataset). A folder from this
   *  browser (a .zarr, a 10x mtx folder), a .zarr in a credentialed bucket (read in place, a request per chunk):
   *  Unsupported. A URL the user typed or picked goes `trusted` (a local-network source
   *  is allowed); one that came in a link (`linked`) does not. */
  private stage(source: DatasetSource | undefined, opts?: CallOptions): Promise<StagedFile> {
    if (source?.kind === 'server') return this.request('dataset.server_file', { path: source.path }, opts) as Promise<StagedFile>;
    const rpc = this.request.bind(this) as KernelRpc;
    const sign = (url: string) => signFor(this.s3Auth, url);
    if (source?.kind === 'url') {
      const zarr = source.format === 'zarr' ? { format: 'zarr' as const } : {};
      if (!authFor(this.s3Auth, source.url)) return this.request('dataset.fetch_url', { url: source.url, name: source.name ?? null, trusted: !source.linked, ...zarr, ...(this.opts.browserPython === false ? { browser: false } : {}) }, opts) as Promise<StagedFile>;
      if (zarr.format || isZarrUrl(source.url)) return Promise.reject(unsupported('.zarr in a bucket with credentials'));
      const name = source.name ?? urlName(source.url);
      return fetchSigned(rpc, sign, { url: source.url, name, trusted: !source.linked }, opts).catch((e) => {
        throw this.clean(e);
      });
    }
    if (source?.kind === 'mtx' && source.files.length && source.files.every((f) => f.url && !f.file)) {
      const files = source.files.map((f) => ({ name: f.name, url: f.url!, ...(f.bytes ? { bytes: f.bytes } : {}) }));
      return fetchSigned(rpc, sign, { files, name: source.name.replace(/\/+$/, ''), trusted: true }, opts).catch((e) => {
        throw this.clean(e);
      });
    }
    if (source?.kind === 'file') return this.uploadDataset(source.file, opts);
    return Promise.reject(unsupported('folders from this browser'));
  }

  // ------------------------------------------------------------------ Download (the kernel writes, this browser downloads)

  /** dataset.export_h5ad: the kernel writes the open dataset to a temp .h5ad (dataset.save_temp; progress 'Writing'),
   *  then this browser downloads it in 8 MB pieces (progress 'Downloading', bytes); the temp file is deleted after,
   *  whatever happened. Cancel interrupts the write, or stops the download before its next piece. */
  private async exportH5ad(opts?: CallOptions): Promise<{ blob: Blob }> {
    opts?.onEvent?.({ type: 'progress', label: 'Writing' });
    return this.fetchTemp(() => this.request('dataset.save_temp', {}, opts), opts, (blob) => ({ blob }));
  }

  /** result.xlsx: the kernel writes the workbook to a temp file (result.xlsx_temp), this browser downloads it. */
  private async exportXlsx(key: string, opts?: CallOptions): Promise<{ filename: string; bytes: Uint8Array }> {
    let filename = `${key}.xlsx`;
    return this.fetchTemp(
      async () => {
        const t = await this.request('result.xlsx_temp', { key }, opts);
        filename = t.filename || filename;
        return t;
      },
      opts,
      async (blob) => ({ filename, bytes: new Uint8Array(await blob.arrayBuffer()) }),
    );
  }

  /** Write a temp file on the kernel (`write`), download it, delete it. A Cancel before the download starts counts. */
  private async fetchTemp<T>(write: () => Promise<{ path: string; bytes: number }>, opts: CallOptions | undefined, done: (blob: Blob) => T | Promise<T>): Promise<T> {
    const ac = (this.exportAbort = new AbortController());
    try {
      const t = await write();
      try {
        if (ac.signal.aborted) throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
        opts?.onEvent?.({ type: 'progress', label: 'Downloading', done: 0, total: t.bytes });
        const blob = await this.download(t.path, {
          signal: ac.signal,
          onProgress: (d, total) => opts?.onEvent?.({ type: 'progress', label: 'Downloading', done: d, total }),
        });
        return await done(blob);
      } finally {
        await this.request('dataset.drop_temp', { path: t.path }).catch(() => {});
      }
    } finally {
      if (this.exportAbort === ac) this.exportAbort = null;
    }
  }

  // ------------------------------------------------------------------ Save to S3 (the kernel writes and uploads)

  /** s3.save: the kernel writes the open dataset to a temp .h5ad (dataset.save_temp; progress 'Writing'), then uploads
   *  it through URLs signed here (s3Upload). A browser copy or a .zarr: Unsupported with a kernel. */
  private async s3Save(p: ParamsOf<'s3.save'>, opts?: CallOptions): Promise<{ bytes: number; files: number }> {
    this.cancelBeforeUpload = false; // here, not when the write starts: a Cancel while it waits counts
    if (p.copy) throw unsupported('saving a browser copy');
    if (p.fmt === 'zarr') throw unsupported('saving as .zarr');
    const old = this.saves.get(p.job);
    if (old) await this.freeSave(old);
    opts?.onEvent?.({ type: 'progress', label: 'Writing' });
    const t = await this.request('dataset.save_temp', {}, opts);
    return this.s3Upload({ job: p.job, target: p.target, path: t.path, total: t.bytes, partSize: p.partSize, resume: null }, opts);
  }

  private async s3Resume(job: string, opts?: CallOptions): Promise<{ bytes: number; files: number }> {
    this.cancelBeforeUpload = false;
    const j = this.saves.get(job);
    if (!j) throw new BackendError({ type: 'S3Upload', message: 'Nothing to resume', upload: { kind: 'other', done: 0, total: 0, resumable: false } });
    return this.s3Upload(j, opts);
  }

  /** Dismiss a failed save: its multipart upload aborted (this browser's request), the kernel's temp file deleted. */
  private async s3Discard(job: string): Promise<Record<string, never>> {
    const j = this.saves.get(job);
    if (!j) return {};
    if (j.resume) await discard(objectUrl({ ...j.target, prefix: '' }, j.target.key), j.resume, this.s3fetch);
    await this.freeSave(j);
    return {};
  }

  private async freeSave(j: KernelSave) {
    this.saves.delete(j.job);
    await this.request('dataset.drop_temp', { path: j.path }).catch(() => {});
  }

  /** The upload of a written save (kernel/s3.ts uploadFromKernel), as the worker's: progress 'Uploading', a failure as
   *  an 'S3Upload' error, a resumable one (network lost, expired credentials or link) kept for s3.resume. */
  private async s3Upload(j: KernelSave, opts?: CallOptions): Promise<{ bytes: number; files: number }> {
    if (this.cancelBeforeUpload) {
      this.cancelBeforeUpload = false;
      await this.freeSave(j);
      throw new BackendError({ type: 'Cancelled', message: 'Upload canceled' });
    }
    const url = objectUrl({ ...j.target, prefix: '' }, j.target.key);
    const auth = authFor(this.s3Auth, url);
    if (!auth) {
      // the credentials are gone (not kept after a reload): Reconnect, then resume
      this.saves.set(j.job, j);
      throw new BackendError({ type: 'S3Upload', message: 'Credentials expired', upload: { kind: 'expired', done: 0, total: j.total, resumable: true } });
    }
    const ac = (this.uploadAbort = new AbortController());
    const rpc = (async (method: Method, params: unknown, o?: CallOptions) => {
      this.putting = true;
      try {
        return await this.request(method, params, o);
      } finally {
        this.putting = false;
      }
    }) as KernelRpc;
    try {
      await uploadFromKernel(
        {
          rpc,
          auth,
          fetch: this.s3fetch,
          path: j.path,
          size: j.total,
          url,
          partSize: j.partSize,
          contentType: 'application/x-hdf5',
          signal: ac.signal,
          onProgress: (done) => opts?.onEvent?.({ type: 'progress', label: 'Uploading', done, total: j.total }),
          onEvent: opts?.onEvent,
        },
        j.resume,
      );
      await this.freeSave(j);
      return { bytes: j.total, files: 1 };
    } catch (e) {
      if (!(e instanceof UploadError)) {
        await this.freeSave(j);
        throw this.clean(e);
      }
      if (e.kind === 'cancelled') {
        await this.freeSave(j);
        throw new BackendError({ type: 'Cancelled', message: 'Upload canceled' });
      }
      const resumable = ((e.kind === 'network' || e.kind === 'expired') && !!e.resume) || e.kind === 'link';
      if (resumable) {
        j.resume = (e.resume as MultipartState | undefined) ?? null;
        this.saves.set(j.job, j);
      } else await this.freeSave(j);
      throw new BackendError({
        type: 'S3Upload',
        message: this.redactText(e.message),
        upload: { kind: e.kind, done: e.done, total: j.total, resumable, ...(e.code ? { code: e.code } : {}) },
      });
    } finally {
      if (this.uploadAbort === ac) this.uploadAbort = null;
    }
  }

  /** Text without a presigned URL's query or an S3 secret (on top of the kernel's own scrubbing). */
  private redactText(t: string): string {
    return redact(t, this.s3Auth.flatMap((a) => [a.credentials.secretAccessKey, a.credentials.sessionToken ?? '']));
  }

  /** An error of an S3 transfer with its texts redacted. */
  private clean(e: unknown): unknown {
    if (!(e instanceof BackendError)) return e;
    return new BackendError({
      type: e.type,
      message: this.redactText(e.message),
      ...(e.traceback ? { traceback: this.redactText(e.traceback) } : {}),
      ...(e.upload ? { upload: e.upload } : {}),
    });
  }

  /** The params Python's handler takes, as the Pyodide worker passes them. */
  private wireParams(method: Method, p: Record<string, unknown>): Record<string, unknown> {
    if (method === 'dataset.open' || method === 'dataset.view') {
      const staged = p.staged as StagedFile;
      const replace = {
        ...(p.replace ? { replace: true } : {}),
        ...(p.activate === false ? { activate: false } : {}),
        // the layer roles (size check, reopen): only the keys sent; a null analyze (Decide later) passes
        ...(p.roles !== undefined ? { roles: p.roles } : {}),
        // a Zarr store whatever its name: read with sclab's format="zarr"
        ...(staged.format === 'zarr' ? { format: 'zarr' } : {}),
        ...(p.analyze !== undefined ? { analyze: p.analyze } : {}),
      };
      return method === 'dataset.open'
        ? { path: staged.path, name: staged.name, max_barcodes: p.max_barcodes ?? null, workflow: p.workflow ?? null, ...(p.origin ? { origin: p.origin } : {}), ...replace }
        : { path: staged.path, name: staged.name, workflow: p.workflow ?? null, ...replace };
    }
    // the size check's base: the kernel's memory in use now
    if (method === 'estimate.pipeline') return { ...p, heap_bytes: p.heap_bytes ?? this.lastMemory?.live ?? this.lastMemory?.used ?? null };
    return p ?? {};
  }

  private request<M extends Method>(method: M, params: unknown, opts?: CallOptions): Promise<ResultOf<M>> {
    if ((!this.ready || !this.commId) && this.rehandshake) return this.rehandshake.then(() => this.request(method, params, opts));
    if (!this.ready || !this.commId) return Promise.reject(new BackendError({ type: 'BackendError', message: 'Python is not running' }));
    const id = this.nextId++;
    const m = makeMessage('shell', 'comm_msg', { comm_id: this.commId, data: { id, method, params: params ?? {} } }, this.conn.session);
    return new Promise<ResultOf<M>>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, opts, msgId: m.header.msg_id, method });
      this.byMsg.set(m.header.msg_id, id);
      // another client's code runs: held until the kernel is free (in order)
      if (this.foreign.size || this.held.length) {
        this.held.push({ id, send: () => this.conn.send(m) });
        this.holdPoll();
        this.activityChanged();
      } else this.conn.send(m);
    });
  }

  // ------------------------------------------------------------------ other clients (a notebook on this kernel)

  /** iopub status of a request: another session's execute_request busy or idle. */
  private trackForeign(m: JupyterMessage, state: unknown) {
    const ph = m.parent_header as { msg_id?: string; session?: string; msg_type?: string } | undefined;
    if (!ph?.msg_id) return;
    // our own call starts after Cancel interrupted the code it waited for: interrupt it too
    if (state === 'busy' && this.interruptOnStart && this.byMsg.has(ph.msg_id)) {
      this.interruptOnStart = false;
      setTimeout(() => void this.conn.interrupt().catch(() => {}), REINTERRUPT_MS);
      return;
    }
    if (!ph.session || ph.session === this.conn.session || ph.msg_type !== 'execute_request') return;
    // another tab's Running kernels asking what this kernel holds (running.ts): not a notebook's code
    if ((ph as { username?: string }).username === PROBE_USER) return;
    if (state === 'busy') this.foreign.add(ph.msg_id);
    else if (state === 'idle') this.foreign.delete(ph.msg_id);
    else return;
    if (!this.foreign.size) this.release();
    this.activityChanged();
  }

  /** The kernel is free: the held calls go, in order. */
  private release() {
    this.foreign.clear();
    const out = this.held;
    this.held = [];
    this.holdPoll();
    for (const h of out) if (this.pending.has(h.id)) h.send();
    this.activityChanged();
  }

  /** While calls are held: ask the server for the kernel's state now and then (an idle message missed). */
  private holdPoll() {
    if (!this.held.length) {
      if (this.heldPoll) clearInterval(this.heldPoll);
      this.heldPoll = null;
      return;
    }
    if (this.heldPoll) return;
    this.heldPoll = setInterval(() => {
      const id = this.conn.kernelId;
      if (!id || !this.held.length) return this.holdPoll();
      void this.conn
        .rest<{ execution_state?: string }>('GET', `api/kernels/${encodeURIComponent(id)}`, undefined, true)
        .then((k) => {
          if (k?.execution_state === 'idle' && this.held.length) this.release();
        })
        .catch(() => {});
    }, HELD_POLL_MS);
  }

  private activityChanged() {
    const now = { busy: this.foreign.size > 0, waiting: this.waiting };
    if (now.busy === this.lastActivity.busy && now.waiting === this.lastActivity.waiting) return;
    this.lastActivity = now;
    this.emit({ type: 'activity', ...now });
  }

  /** Calls held for another client's code: rejected as canceled (never sent). */
  private dropHeld(): number {
    const n = this.held.length;
    for (const h of this.held) {
      const p = this.pending.get(h.id);
      if (!p) continue;
      this.pending.delete(h.id);
      this.byMsg.delete(p.msgId);
      p.reject(new BackendError({ type: 'Cancelled', message: 'Canceled' }));
    }
    this.held = [];
    this.holdPoll();
    return n;
  }

  cancel() {
    this.tableAbort?.abort();
    this.stageAbort?.abort();
    this.exportAbort?.abort();
    // calls waiting for a notebook's cell: never sent, rejected; the cell is interrupted (the user said Cancel both)
    if (this.dropHeld()) {
      this.activityChanged();
      void this.conn.interrupt().catch(() => {});
      if (!this.pending.size) return;
    }
    if (!this.pending.size) return;
    // our call queued in the kernel behind another client's code: the interrupt stops that code, ours is interrupted
    // once it starts
    if (this.foreign.size) this.interruptOnStart = true;
    void this.conn.interrupt().catch(() => {
      /* the reply still comes, or the connection's state says why not */
    });
  }

  /** Cancel of a package install: the kernel's interrupt, when the install is the call it runs (the first pending: calls
   *  run in order); its handler ends the manager's process tree and the call rejects with 'Cancelled'. */
  cancelInstall() {
    const first = Math.min(...this.pending.keys());
    if (this.pending.get(first)?.method !== 'packages.install') return;
    void this.conn.interrupt().catch(() => {
      /* the reply still comes, or the connection's state says why not */
    });
  }

  setS3Auth(list: S3Auth[]) {
    this.s3Auth = list.map((a) => ({ ...a, credentials: { ...a.credentials } }));
  }

  /** Cancel of a Save to S3: the upload's requests stop (the kernel's running PUT is interrupted) and its multipart
   *  upload is aborted; while the kernel still writes the file, the upload won't start (the caller interrupts the write). */
  cancelUpload() {
    if (!this.uploadAbort) {
      this.cancelBeforeUpload = true;
      return;
    }
    this.uploadAbort.abort();
    if (this.putting) void this.conn.interrupt().catch(() => {});
  }

  /** Close the comm and the socket; the kernel stays (this tab's reload reattaches to it). */
  detach() {
    this.detached = true;
    if (this.commId) this.conn.send(makeMessage('shell', 'comm_close', { comm_id: this.commId, data: {} }, this.conn.session));
    this.commId = null;
    this.ready = false;
    this.conn.dispose();
  }

  /** Another backend took over (Disconnect, a switch to the browser): the kernel the app started is shut down. */
  async dispose(): Promise<void> {
    if (this.commId) this.conn.send(makeMessage('shell', 'comm_close', { comm_id: this.commId, data: {} }, this.conn.session));
    try {
      await this.shutdown();
    } catch {
      /* unreachable now: the server culls it */
    }
  }

  /** Shut the kernel down (tests; a later "Shut down kernel" action). */
  async shutdown(): Promise<void> {
    this.failAll({ type: 'Stopped', message: 'Stopped' });
    this.ready = false;
    this.commId = null;
    await this.conn.shutdown();
  }

  // ------------------------------------------------------------------ messages

  private onMessage(m: JupyterMessage) {
    const parent = m.parent_header?.msg_id;
    const type = m.header?.msg_type;
    const c = m.content as Record<string, unknown>;
    if (m.channel === 'shell') {
      if (type === 'kernel_info_reply' && parent) this.infoWaits.get(parent)?.();
      else if (type === 'execute_reply' && parent) {
        const x = this.execs.get(parent);
        if (x) {
          x.reply = c;
          this.settleExec(x);
          // the iopub output may have been missed (see runMarked): settle on the reply alone after a grace
          if (!x.idle) x.timer = setTimeout(() => ((x.idle = true), this.settleExec(x)), IOPUB_GRACE_MS);
        }
      }
      return;
    }
    if (m.channel !== 'iopub') return;
    switch (type) {
      case 'comm_msg':
        if (c.comm_id === this.commId) this.onComm(c.data as Record<string, unknown>, m.buffers ?? []);
        return;
      case 'comm_close':
        if (c.comm_id === this.commId) {
          const data = (c.data ?? {}) as { message?: unknown; reason?: unknown };
          this.commId = null;
          this.ready = false;
          if (data.reason === 'moved' || data.reason === 'shutdown') return this.ending(data.reason === 'moved' ? 'moved' : 'gone');
          this.failAll({ type: 'CommClosed', message: String(data.message || 'The kernel closed the app\'s connection') });
        }
        return;
      case 'stream': {
        const text = String(c.text ?? '');
        const x = parent ? this.execs.get(parent) : undefined;
        if (x) {
          if (c.name === 'stdout') x.stdout += text;
          return;
        }
        const id = parent ? this.byMsg.get(parent) : undefined;
        this.route(id ?? null, { type: 'log', stream: c.name === 'stderr' ? 'stderr' : 'stdout', text: text.split('\n').filter((l) => !l.includes(MARK)).join('\n') });
        return;
      }
      case 'status': {
        const state = c.execution_state;
        if (parent) {
          const x = this.execs.get(parent);
          if (x && state === 'idle') {
            x.idle = true;
            this.settleExec(x);
          }
          if (!x) this.trackForeign(m, state);
          return;
        }
        // the server's own status (no parent): the kernel died and was restarted, or could not be
        if ((state === 'restarting' || state === 'dead') && !this.booting) this.onKernelRestarted(state);
        // a new kernel's first status, not our boot: another client restarted it (the server says nothing then)
        else if (state === 'starting' && !this.booting && this.commId) this.onKernelRestarted('restarting', true);
        return;
      }
      case 'shutdown_reply': {
        // another client's restart (a notebook, JupyterLab): the kernel is replaced, its data gone
        const ps = (m.parent_header as { session?: string } | undefined)?.session;
        if (c.restart === true && !this.booting && ps !== this.conn.session && this.commId) this.onKernelRestarted('restarting', true);
        return;
      }
    }
  }

  private settleExec(x: Exec) {
    if (!x.reply || !x.idle) return;
    const r = x.reply;
    if (r.status === 'error') {
      const tb = Array.isArray(r.traceback) ? stripAnsi((r.traceback as string[]).join('\n')) : undefined;
      x.reject(new BackendError({ type: String(r.ename || 'PythonError'), message: `${r.ename}: ${r.evalue}`, traceback: tb }));
    } else x.resolve(x.stdout);
  }

  private onComm(data: Record<string, unknown>, buffers: DataView[]) {
    if (!data || typeof data !== 'object') return;
    if ('event' in data) {
      const e = data.event as BackendEvent | { type: 'refused'; message?: string };
      if (e?.type === 'refused') {
        // another tab has this kernel; the kernel closes this comm. Forgotten here: Retry (stop) starts a new kernel
        // rather than restarting the other tab's
        this.commId = null;
        this.ready = false;
        this.conn.forget();
        this.failAll({ type: 'KernelRefused', message: String(e.message || 'Another tab is using this kernel') });
        return;
      }
      if (e?.type === 'memory') this.lastMemory = { used: e.used, limit: e.limit, ...(e.live != null ? { live: e.live } : {}), ...(e.source ? { source: e.source } : {}) };
      this.route(typeof data.id === 'number' ? data.id : null, e);
      return;
    }
    if (typeof data.id !== 'number' || !('ok' in data)) return;
    const p = this.pending.get(data.id);
    if (!p) return;
    this.pending.delete(data.id);
    this.byMsg.delete(p.msgId);
    if (!data.ok) {
      p.reject(new BackendError(data.error as BackendErrorInfo));
      return;
    }
    let result = data.result;
    const meta = data.buffers as { name: string; dtype: string; n: number }[] | undefined;
    if (meta?.length) {
      try {
        const arrays: Record<string, ArrayBufferView> = {};
        meta.forEach(({ name, dtype, n }, i) => {
          const T = TYPED[dtype];
          const b = buffers[i];
          if (!T || !b) throw new Error(`Unexpected buffer ${name} (${dtype})`);
          arrays[name] = new T(b.buffer as ArrayBuffer, b.byteOffset, n);
        });
        result = { ...(result as object), ...arrays };
      } catch (e) {
        p.reject(new BackendError({ type: 'BackendError', message: String((e as Error).message ?? e) }));
        return;
      }
    }
    p.resolve(result);
  }

  /** An event of call `id` (its onEvent), else for the subscribers. */
  private route(id: number | null, e: BackendEvent) {
    const p = id == null ? undefined : this.pending.get(id);
    if (p?.opts?.onEvent) p.opts.onEvent(e);
    else for (const fn of this.listeners) fn(e);
  }

  private emit(e: BackendEvent) {
    for (const fn of this.listeners) fn(e);
  }

  private onConnState(s: ConnectionState, info: StateInfo) {
    if (s === 'connecting') return;
    if (s === 'connected' && !this.ready && this.lostComm && !this.booting) {
      // Retry reached the same kernel: its comm (and the app's data) is still there
      this.commId = this.lostComm;
      this.lostComm = null;
      this.ready = true;
    }
    if (this.ended) return;
    if (s === 'lost' && info.gone) {
      // the kernel no longer exists: shut down elsewhere, or culled (the server's timeout, and this tab heard nothing
      // from it that long)
      const c = this.cull;
      const culled = !!c && Date.now() - this.conn.lastSeen >= c.idle * 1000 * 0.9;
      this.ended = 'gone';
      this.ready = false;
      this.commId = null;
      this.lostComm = null;
      this.failAll({ type: 'KernelLost', message: info.message ?? 'The kernel no longer exists' });
      this.emit({ type: 'connection', state: 'gone', message: culled ? `Kernel shut down after ${cullText(c!.idle)} idle` : 'Kernel shut down', reason: culled ? 'culled' : 'unknown' });
      return;
    }
    if (s === 'lost') {
      if (this.commId) this.lostComm = this.commId;
      this.ready = false;
      this.commId = null;
      this.failAll({ type: 'KernelLost', message: info.message ?? 'Lost the connection to the kernel' });
    }
    this.emit({ type: 'connection', state: s, ...info });
  }

  /** The kernel closed this tab's comm: another tab took it over ('moved': the kernel and its data stay there; a reload
   *  of this tab must not take it back, so the stored id goes; "Take it back" uses the id kept here), or another tab is
   *  shutting it down ('gone'). The socket closes: nothing reconnects. */
  private ending(how: 'moved' | 'gone') {
    this.ended = how;
    this.lostComm = null;
    this.failAll(how === 'moved' ? { type: 'KernelMoved', message: MOVED_TEXT } : { type: 'KernelLost', message: SHUTDOWN_TEXT });
    if (how === 'moved') this.conn.unstore();
    else this.conn.forget();
    this.conn.closeSocket();
    this.emit({ type: 'connection', state: how, message: how === 'moved' ? MOVED_TEXT : SHUTDOWN_TEXT, ...(how === 'gone' ? { reason: 'elsewhere' as const } : {}) });
  }

  /** The kernel restarted on its own (it died: out of memory, a crash): its data is gone. The calls waiting fail; the
   *  app's package is registered again, so later calls work (on an empty kernel). */
  private onKernelRestarted(state: 'restarting' | 'dead', elsewhere = false) {
    const message =
      state === 'dead' ? 'The kernel died and could not be restarted' : elsewhere ? 'The kernel was restarted outside the app and has no data' : 'The kernel was restarted and has no data';
    this.ready = false;
    this.commId = null;
    this.failAll({ type: 'KernelRestarted', message });
    this.emit({ type: 'connection', state: state === 'dead' ? 'lost' : 'restarted', message, ...(elsewhere ? { elsewhere } : {}) });
    if (state === 'restarting') {
      this.booting = true;
      const h = (this.rehandshake = this.handshake().then(() => {})
        .catch((e) => this.emit({ type: 'connection', state: 'lost', message: this.toError(e).message }))
        .finally(() => {
          this.booting = false;
          if (this.rehandshake === h) this.rehandshake = null;
        }));
    }
  }

  private failAll(info: BackendErrorInfo) {
    const err = () => new BackendError(info);
    for (const p of this.pending.values()) p.reject(err());
    this.pending.clear();
    this.byMsg.clear();
    for (const x of this.execs.values()) x.reject(err());
    this.execs.clear();
    this.held = [];
    this.holdPoll();
    this.foreign.clear();
    this.interruptOnStart = false;
    this.activityChanged();
  }

  /** Any failure as a BackendError whose texts can't hold the token. */
  private toError(e: unknown): BackendError {
    const info: BackendErrorInfo =
      e instanceof BackendError
        ? { type: e.type, message: e.message, traceback: e.traceback }
        : { type: 'BackendError', message: String((e as Error)?.message ?? e) };
    return new BackendError({ ...info, message: scrub(info.message, this.profile), ...(info.traceback ? { traceback: scrub(info.traceback, this.profile) } : {}) });
  }
}
