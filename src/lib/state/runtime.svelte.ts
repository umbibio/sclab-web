// The Python runtime: the Backend instance, its boot phases, environment and memory.
// Boot runs as soon as the app loads (beside the picker); Retry and Stop both restart it via backend.stop().
// switchBackend replaces the backend at run time (the browser's Pyodide <-> a Jupyter kernel): the new one boots on its
// own first (the connection form shows its errors), a dataset open is handed to backendSwitch (move it, or cancel),
// then the new backend takes over: events, the call log, S3 credentials, env, memory and the connection state follow
// it, and the old one is disposed. `gen` counts the backends this page had (stores that read the old backend's state
// reset on it).
import { log } from './log.svelte';
import { resetMemoryLimit, setMemoryLimit } from '../sizing';
import {
  BackendError,
  createBackend,
  createFor,
  type Backend,
  type BackendEvent,
  type BackendTarget,
  type BootPhase,
  type EnvInfo,
  type KernelOptions,
  type LostCause,
} from '../backend';
import type { S3Auth } from '../storage/s3auth';
import { toasts } from './toasts.svelte';
import { viewerMode } from '../viewer/mode';

export type PhaseStatus = 'todo' | 'running' | 'ok' | 'skipped' | 'failed';

export interface PhaseState {
  status: PhaseStatus;
  done?: number;
  total?: number;
  /** download: bytes from this device's runtime cache (expected while running, read when done) */
  cached?: number;
  startedAt?: number;
  endedAt?: number;
  message?: string;
}

export const PHASES: BootPhase[] = ['isolation', 'download', 'start', 'ready'];

export const PHASE_TITLE: Record<BootPhase, string> = {
  isolation: 'Installing the service worker',
  download: 'Downloading the Python runtime',
  start: 'Starting Python and loading sclab',
  ready: 'Ready',
};

export interface ErrorInfo {
  type: string;
  message: string;
  traceback?: string;
}

export function toErrorInfo(e: unknown): ErrorInfo {
  if (e instanceof BackendError) return { type: e.type, message: e.message, traceback: e.traceback };
  if (e instanceof Error) return { type: e.name, message: e.message, traceback: e.stack };
  return { type: 'Error', message: String(e) };
}

/** The kernel connection as the app shows it (top bar, Settings → Backend, the locks). `lost` from the backend reads
 *  `disconnected`; `restarted`: the kernel restarted on its own and holds no data. Always `connected` in Pyodide. */
export type ConnState = 'connected' | 'reconnecting' | 'disconnected' | 'restarted' | 'moved' | 'gone';

export interface Connection {
  state: ConnState;
  /** reconnecting: attempt `attempt` of `of` */
  attempt?: number;
  of?: number;
  message?: string;
  /** disconnected from a JupyterHub server: signed out of the Hub, or the Hub stopped the server */
  cause?: LostCause;
  /** restarted: another client restarted the kernel (a notebook on it) */
  elsewhere?: boolean;
  /** gone: shut down from another tab ('elsewhere'), culled, from this tab's Running kernels ('self'), or unknown */
  reason?: 'elsewhere' | 'culled' | 'self' | 'unknown';
}

/** What the runtime needs of a kernel backend beyond Backend (client.ts KernelBackend). */
export interface KernelControl {
  kernelId: string | null;
  attach(id: string, takeover: boolean, onEvent: (e: BackendEvent) => void): Promise<EnvInfo>;
  newKernel(onEvent: (e: BackendEvent) => void): Promise<EnvInfo>;
}

/** Another client's code in the kernel (a notebook on it): it runs now (`busy`), an app call waits for it (`waiting`). */
export interface Activity {
  busy: boolean;
  waiting: boolean;
}

/** The session log's line for a kernel connection change: "Kernel · reconnecting · 2 of 5" */
function connectionText(e: Extract<BackendEvent, { type: 'connection' }>): string {
  if (e.state === 'reconnecting') return `Kernel · reconnecting${e.attempt ? ` · ${e.attempt} of ${e.of}` : ''}`;
  return `Kernel · ${e.state}${e.message ? ` · ${e.message}` : ''}`;
}

const freshPhases = (): Record<BootPhase, PhaseState> => ({
  isolation: { status: 'todo' },
  download: { status: 'todo' },
  start: { status: 'todo' },
  ready: { status: 'todo' },
});

/** "Jupyter kernel" / "the browser", for the switch's toasts */
export const backendName = (kind: Backend['kind']) => (kind === 'kernel' ? 'Jupyter kernel' : 'the browser');

class Runtime {
  /** The backend in use; replaced by switchBackend. Read it at the time of use (never keep it). */
  backend = $state.raw<Backend>(createBackend());
  /** The backends this page had: 0 for the first, +1 per switch. */
  gen = $state(0);
  status = $state<'booting' | 'ready' | 'failed'>('booting');
  phases = $state(freshPhases());
  env = $state<EnvInfo | null>(null);
  error = $state<ErrorInfo | null>(null);
  startedAt = $state(0);
  endedAt = $state(0);
  /** used: the wasm memory size (the top bar's meter; never shrinks) · live: bytes allocated now, when the backend
   *  reports it (the base of the size estimates: sclab's are extra memory above what is in use) · source (kernel): the
   *  limit is the cgroup's or the host's memory */
  memory = $state<{ used: number; limit: number; live?: number; source?: 'cgroup' | 'host' } | null>(null);
  /** The kernel connection (always connected for Pyodide). */
  conn = $state<Connection>({ state: 'connected' });
  /** A switch under way: the backend being started ('kernel' while Connect runs, 'pyodide' for the browser). */
  switching = $state<BackendTarget['kind'] | null>(null);
  /** A notebook's code in the kernel (state/lab.svelte.ts); always idle in Pyodide. */
  activity = $state<Activity>({ busy: false, waiting: false });
  /** A notebook changed a live dataset (the kernel's `outside` event; state/lab.svelte.ts). */
  onOutside: ((e: Extract<BackendEvent, { type: 'outside' }>) => void) | null = null;
  /** The notebook's code started (`onNotebookBusy`) or is done (`onNotebookIdle`): state/lab.svelte.ts. */
  onNotebookBusy: (() => void) | null = null;
  onNotebookIdle: (() => void) | null = null;
  /** Connection changes, for the app's toasts and locks (state/kernel.svelte.ts). */
  onConnection: ((c: Connection, prev: Connection) => void) | null = null;
  /** Is a dataset open (a switch hands it to backendSwitch first)? Set by state/kernel.svelte.ts. */
  datasetOpen: () => boolean = () => false;
  /** A Jupyter kernel being left holds datasets the app keeps (state/datasets.svelte.ts): it is detached, not shut down,
   *  after the dataset that moved is closed there. */
  keepKernel: () => boolean = () => false;
  /** A kernel's data is gone (it restarted on its own, or Stop restarted it): the datasets it held are lost. */
  onDataLost: (() => void) | null = null;
  /** A backend is ready to use (first boot, a switch, a reattach): the app checks which datasets it holds. */
  onBackend: (() => void) | null = null;
  /** This tab changed kernels within the server (Attach, Take over, Start new kernel): the datasets of the kernel left
   *  stay there (dropped from this tab's list), then those of the new one are adopted (state/datasets.svelte.ts). */
  onKernelChanged: ((how: 'attach' | 'new') => Promise<void>) | null = null;
  private waiters: (() => void)[] = [];
  private unsubscribe: () => void = () => {};
  /** the credentialed S3 buckets last given to a backend: the next one gets them too */
  private s3Auth: S3Auth[] | null = null;
  /** the kernel restarted on its own since the data was last there: a reconnect doesn't bring it back (dataBack does) */
  private noData = false;
  /** secrets of backends this page had (a kernel token), still redacted from bug reports after a switch */
  private pastSecrets = new Set<string>();

  constructor() {
    this.adopt(this.backend);
  }

  /** Listen to `b`'s global events and log its calls. */
  private adopt(b: Backend) {
    this.unsubscribe();
    const mine = b;
    this.unsubscribe = b.subscribe((e) => {
      if (this.backend !== mine) return;
      if (e.type === 'memory') this.setMemory(e);
      else if (e.type === 'log') log.backendEvent(e);
      else if (e.type === 'activity') {
        const was = this.activity.busy;
        this.activity = { busy: e.busy, waiting: e.waiting };
        if (was && !e.busy) this.onNotebookIdle?.();
        else if (!was && e.busy) this.onNotebookBusy?.();
      }
      else if (e.type === 'outside') this.onOutside?.(e);
      else if (e.type === 'connection') {
        log.event(connectionText(e));
        this.setConn(e);
      }
    });
    this.instrument(b);
  }

  private setConn(e: Extract<BackendEvent, { type: 'connection' }>) {
    const prev = this.conn;
    if (e.state === 'restarted' || e.state === 'gone') {
      this.noData = e.state === 'restarted';
      this.onDataLost?.();
    }
    let next: Connection =
      e.state === 'reconnecting'
        ? { state: 'reconnecting', attempt: e.attempt, of: e.of }
        : e.state === 'lost'
          ? { state: 'disconnected', message: e.message, ...(e.cause ? { cause: e.cause } : {}) }
          : e.state === 'restarted'
            ? { state: 'restarted', message: e.message, ...(e.elsewhere ? { elsewhere: true } : {}) }
            : e.state === 'moved' || e.state === 'gone'
              ? { state: e.state, message: e.message, ...(e.reason ? { reason: e.reason } : {}) }
              : { state: 'connected' };
    // connected again after a restart: still no data in the kernel
    if (next.state === 'connected' && this.noData) next = { state: 'restarted', message: 'The kernel was restarted and has no data' };
    this.conn = next;
    this.onConnection?.(next, prev);
  }

  /** Feed the session log from every call: its `log` events (the caller's onEvent still runs) and its errors with
   *  tracebacks. A call without onEvent is left alone, so its events reach the global subscriber as before. The S3
   *  credentials given to it are kept for a later backend. */
  private instrument(b: Backend) {
    const call = b.call.bind(b) as Backend['call'];
    b.call = ((method, params, opts) => {
      // the published viewer: only its read-only calls reach Python (viewer/mode.ts)
      if (viewerMode.on && !viewerMode.allows(method, params)) return Promise.reject(new BackendError({ type: 'NotInViewer', message: `${method} · not in the viewer` }));
      const step = (params as { step?: unknown } | undefined)?.step;
      const where = typeof step === 'string' ? `${method} · ${step}` : method;
      const wrapped = opts?.onEvent
        ? { ...opts, onEvent: (e: BackendEvent) => (log.backendEvent(e, where), opts.onEvent!(e)) }
        : opts;
      return call(method, params, wrapped).catch((e: unknown) => {
        const info = toErrorInfo(e);
        if (!['Cancelled', 'KeyboardInterrupt', 'Stopped'].includes(info.type)) log.error(where, info);
        throw e;
      });
    }) as Backend['call'];
    const setS3 = b.setS3Auth.bind(b);
    b.setS3Auth = (list) => {
      this.s3Auth = list;
      setS3(list);
    };
  }

  /** Index (0-based) of the phase that failed, or -1. */
  get failedIndex(): number {
    return PHASES.findIndex((p) => this.phases[p].status === 'failed');
  }

  /** First phase that is running (or the first not done), for the headline "Phase n of 4". */
  get currentIndex(): number {
    const i = PHASES.findIndex((p) => this.phases[p].status === 'running');
    if (i >= 0) return i;
    const j = PHASES.findIndex((p) => this.phases[p].status === 'todo');
    return j >= 0 ? j : PHASES.length - 1;
  }

  /** A Jupyter kernel is the backend. */
  get isKernel(): boolean {
    return this.backend.kind === 'kernel';
  }

  /** "localhost:8888" of the kernel in use ('' in Pyodide). */
  get kernelHost(): string {
    const b = this.backend as Backend & { baseUrl?: string };
    if (b.kind !== 'kernel' || !b.baseUrl) return '';
    return new URL(b.baseUrl).host;
  }

  /** The secrets to redact from a bug report: the backend's and those of backends this page had. */
  secrets(): string[] {
    return [...new Set([...this.pastSecrets, ...(this.backend.secrets?.() ?? [])])];
  }

  /** The meter, and the size checks' limit (the kernel's limit in kernel mode; 4 GB in Pyodide). */
  private setMemory(e: Extract<BackendEvent, { type: 'memory' }>) {
    this.memory = { used: e.used, limit: e.limit, live: e.live, ...(e.source ? { source: e.source } : {}) };
    setMemoryLimit(e.limit);
  }

  private onEvent = (e: BackendEvent) => {
    if (e.type === 'memory') {
      this.setMemory(e);
      return;
    }
    if (e.type !== 'boot') return;
    const ph = this.phases[e.phase];
    const now = Date.now();
    if (e.status === 'running') {
      ph.startedAt ??= now;
    } else {
      ph.startedAt ??= now;
      ph.endedAt = now;
    }
    ph.status = e.status;
    if (e.done !== undefined) ph.done = e.done;
    if (e.total !== undefined) ph.total = e.total;
    if (e.cached !== undefined) ph.cached = e.cached;
    if (e.message) ph.message = e.message;
  };

  private reset() {
    this.phases = freshPhases();
    this.status = 'booting';
    this.error = null;
    this.env = null;
    this.startedAt = Date.now();
    this.endedAt = 0;
  }

  /** Called with the env each time a backend is ready (a boot, a restart, a switch): stores that set the new Python up
   *  from the app's choices (R methods: rMethods) or read its env (the readers: files.setTableSuffixes). */
  private readyHooks: ((env: EnvInfo) => void)[] = [];
  onReady(fn: (env: EnvInfo) => void) {
    this.readyHooks.push(fn);
  }

  /** The env of a backend that is ready: status, limit, waiters. */
  private ready(env: EnvInfo) {
    this.env = env;
    setMemoryLimit(env.memory_limit);
    this.status = 'ready';
    this.endedAt = Date.now();
    for (const ph of PHASES) if (this.phases[ph].status === 'todo' || this.phases[ph].status === 'running') this.phases[ph].status = 'ok';
    const w = this.waiters;
    this.waiters = [];
    w.forEach((fn) => fn());
    for (const fn of this.readyHooks) {
      try {
        fn(env);
      } catch {
        // a hook's failure is its own; the backend is ready
      }
    }
  }

  /** Boot or restart of the backend in use; a backend replaced meanwhile settles nothing. */
  private settle(p: Promise<EnvInfo>): Promise<EnvInfo> {
    const b = this.backend;
    return p.then(
      (env) => {
        if (this.backend === b) this.ready(env);
        return env;
      },
      (e) => {
        if (this.backend !== b) throw e;
        const info = toErrorInfo(e);
        // the phase in progress (or the next one) failed
        const ph = PHASES[this.currentIndex];
        this.phases[ph].status = 'failed';
        this.phases[ph].endedAt = Date.now();
        this.error = info;
        this.status = 'failed';
        throw e;
      },
    );
  }

  /** First boot, on app load. */
  boot(): Promise<EnvInfo> {
    this.reset();
    return this.settle(this.backend.boot(this.onEvent)).then((env) => {
      this.onBackend?.();
      return env;
    });
  }

  /** The kernel holds the app's data again (reopened after a restart), or nothing needs it (no dataset, another one):
   *  the connection reads connected. */
  dataBack() {
    this.noData = false;
    if (this.conn.state === 'restarted') this.conn = { state: 'connected' };
  }

  /** The kernel was restarted at the user's request (Restart kernel · Restart only) with a dataset open: its data is gone,
   *  as after a restart on its own (locked "Reopen the dataset first" until dataBack), without that restart's toast. */
  lostData() {
    this.noData = true;
    this.conn = { state: 'restarted', message: 'The kernel was restarted and has no data' };
  }

  /** Discard the runtime and start a fresh one (Retry after a failed boot, and Stop). */
  restart(): Promise<EnvInfo> {
    this.reset();
    this.noData = false;
    if (this.backend.kind === 'kernel') this.onDataLost?.();
    if (this.conn.state !== 'connected') this.conn = { state: 'connected' };
    return this.settle(this.backend.stop(this.onEvent));
  }

  retry() {
    this.restart().catch(() => {
      /* shown in the boot strip */
    });
  }

  /** Resolves when Python is ready (immediately if it already is). */
  whenReady(): Promise<void> {
    if (this.status === 'ready') return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  /** Retry of a lost kernel connection: the same attempts again; the kernel's data is kept. Resolves true when it is
   *  back (the connection event says so too). */
  async reconnect(): Promise<boolean> {
    const b = this.backend as Backend & { reconnect?: () => Promise<void> };
    if (!b.reconnect || this.conn.state !== 'disconnected') return false;
    try {
      await b.reconnect();
      return true;
    } catch (e) {
      const info = toErrorInfo(e);
      if (this.backend === b && this.conn.state !== 'disconnected') this.conn = { state: 'disconnected', message: info.message };
      return false;
    }
  }

  /**
   * Make `target` the backend: the browser's Pyodide or a Jupyter kernel. The new backend boots first, on its own (the
   * one in use goes on meanwhile); a boot that fails rejects with its error (the connection form shows it) and nothing
   * changes. With a dataset open, `backendSwitch.request(from, to)` decides next: 'cancel' keeps the backend in use
   * (the new one is disposed), 'switch' goes on (the dataset moved, or was left). Then the new backend takes over and
   * the old one is disposed. Without a dataset the switch is immediate (toast "Switched to Jupyter kernel" / "Switched
   * to the browser"). Resolves 'switch' or 'cancel'.
   */
  async switchBackend(target: BackendTarget, o: KernelOptions = {}): Promise<'switch' | 'cancel'> {
    if (this.switching) throw new BackendError({ type: 'Busy', message: 'A backend switch is under way' });
    const from = this.backend;
    this.switching = target.kind;
    let next: Backend | null = null;
    try {
      next = createFor(target, o);
      if (this.s3Auth) next.setS3Auth(this.s3Auth);
      const phases: BackendEvent[] = [];
      // its global events while it boots (the kernel's first memory report): replayed once it takes over
      const early: BackendEvent[] = [];
      const unsub = next.subscribe((e) => early.push(e));
      let env: EnvInfo;
      try {
        env = await next.boot((e) => phases.push(e));
      } finally {
        unsub();
      }
      const withData = this.datasetOpen();
      // loaded when needed: backendSwitch imports the app's state, which imports this module
      const sw = withData ? (await import('./backendSwitch.svelte')).backendSwitch : null;
      if (sw && (await sw.request(from, next)) === 'cancel') {
        void next.dispose?.().catch(() => {});
        return 'cancel';
      }
      // a kernel left with datasets the app keeps there: the dataset that moved is closed in it, the rest stay
      const keep = from.kind === 'kernel' && this.keepKernel();
      if (keep) await from.call('dataset.close', {}).catch(() => {});
      this.take(next, env, [...phases, ...early.filter((e) => e.type === 'memory')]);
      for (const s of from.secrets?.() ?? []) this.pastSecrets.add(s);
      const detach = (from as Backend & { detach?: () => void }).detach;
      if (keep && detach) {
        detach.call(from);
        log.event('Backend · kernel kept with its datasets');
      } else void from.dispose?.().catch(() => {});
      log.event(`Backend · ${next.label}`);
      // the dataset the switch brought (summary, steps, results), or none (Switch without it)
      if (sw) await sw.afterSwitch(next);
      this.onBackend?.();
      if (!withData) toasts.push('success', `Switched to ${backendName(next.kind)}`);
      return 'switch';
    } catch (e) {
      if (next && this.backend !== next) void next.dispose?.().catch(() => {});
      throw e;
    } finally {
      this.switching = null;
    }
  }

  /** The kernel backend's own controls (null in Pyodide or the mock). */
  get kernelControl(): KernelControl | null {
    const b = this.backend as Backend & Partial<KernelControl>;
    return b.kind === 'kernel' && typeof b.attach === 'function' ? (b as unknown as KernelControl) : null;
  }

  /**
   * Make running kernel `id` this tab's (Running kernels: Attach, Take over, Take it back). The kernel in use keeps
   * running. Rejects with the kernel's refusal (another tab attached first) or a failure: the tab keeps the kernel it
   * had, if it can.
   */
  async attachKernel(id: string, takeover: boolean): Promise<EnvInfo> {
    const k = this.kernelControl;
    if (!k) throw new BackendError({ type: 'Unsupported', message: 'Not a kernel' });
    if (this.switching) throw new BackendError({ type: 'Busy', message: 'A backend switch is under way' });
    this.switching = 'kernel';
    try {
      const env = await k.attach(id, takeover, this.onEvent);
      this.gen++;
      this.conn = { state: 'connected' };
      this.activity = { busy: false, waiting: false };
      this.noData = false;
      this.ready(env);
      log.event(`Kernel · attached · ${id.slice(0, 8)}`);
      await this.onKernelChanged?.('attach');
      return env;
    } finally {
      this.switching = null;
    }
  }

  /** "Start new kernel" (the kernel moved to another tab, or is gone): a new kernel for this tab. */
  async newKernel(): Promise<EnvInfo> {
    const k = this.kernelControl;
    if (!k) throw new BackendError({ type: 'Unsupported', message: 'Not a kernel' });
    const was = this.conn.state;
    this.reset();
    this.noData = false;
    this.conn = { state: 'connected' };
    this.activity = { busy: false, waiting: false };
    const env = await this.settle(k.newKernel(this.onEvent));
    this.gen++;
    log.event('Kernel · new kernel');
    // moved: the datasets stay in the other tab's kernel; gone: they were lost with it (Not loaded)
    if (was === 'moved') await this.onKernelChanged?.('new');
    else {
      // the kernel was shut down with a dataset open: its data is gone ("Kernel data lost · Reopen the dataset")
      if (was === 'gone' && this.datasetOpen()) this.lostData();
      this.onBackend?.();
    }
    return env;
  }

  /** `next` (booted: `env`, its boot events `phases`) is the backend now. */
  private take(next: Backend, env: EnvInfo, phases: BackendEvent[]) {
    this.backend = next;
    this.adopt(next);
    this.gen++;
    this.reset();
    this.conn = { state: 'connected' };
    this.activity = { busy: false, waiting: false };
    this.noData = false;
    this.memory = null;
    resetMemoryLimit();
    for (const e of phases) this.onEvent(e);
    this.ready(env);
  }
}

export const runtime = new Runtime();
