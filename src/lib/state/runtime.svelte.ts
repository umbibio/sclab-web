// The Python runtime: the Backend instance, its boot phases, environment and memory.
// Boot runs as soon as the app loads (beside the picker); Retry and Stop both restart it via backend.stop().
import { log } from './log.svelte';
import { setMemoryLimit } from '../sizing';
import {
  BackendError,
  createBackend,
  type Backend,
  type BackendEvent,
  type BootPhase,
  type EnvInfo,
} from '../backend';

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

class Runtime {
  readonly backend: Backend = createBackend();
  status = $state<'booting' | 'ready' | 'failed'>('booting');
  phases = $state(freshPhases());
  env = $state<EnvInfo | null>(null);
  error = $state<ErrorInfo | null>(null);
  startedAt = $state(0);
  endedAt = $state(0);
  /** used: the wasm memory size (the top bar's meter; never shrinks) · live: bytes allocated now, when the backend
   *  reports it (the base of the size estimates: sclab's are extra memory above what is in use) */
  memory = $state<{ used: number; limit: number; live?: number } | null>(null);
  private waiters: (() => void)[] = [];

  constructor() {
    this.backend.subscribe((e) => {
      if (e.type === 'memory') this.setMemory(e);
      else if (e.type === 'log') log.backendEvent(e);
      else if (e.type === 'connection') log.event(connectionText(e));
    });
    this.instrument(this.backend);
  }

  /** Feed the session log from every call: its `log` events (the caller's onEvent still runs) and its errors with
   *  tracebacks. A call without onEvent is left alone, so its events reach the global subscriber as before. */
  private instrument(b: Backend) {
    const call = b.call.bind(b) as Backend['call'];
    b.call = ((method, params, opts) => {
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

  /** The meter, and the size checks' limit (the kernel's limit in kernel mode; 4 GB in Pyodide). */
  private setMemory(e: Extract<BackendEvent, { type: 'memory' }>) {
    this.memory = { used: e.used, limit: e.limit, live: e.live };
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

  private settle(p: Promise<EnvInfo>): Promise<EnvInfo> {
    return p.then(
      (env) => {
        this.env = env;
        setMemoryLimit(env.memory_limit);
        this.status = 'ready';
        this.endedAt = Date.now();
        for (const ph of PHASES) if (this.phases[ph].status === 'todo' || this.phases[ph].status === 'running') this.phases[ph].status = 'ok';
        const w = this.waiters;
        this.waiters = [];
        w.forEach((fn) => fn());
        return env;
      },
      (e) => {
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
    return this.settle(this.backend.boot(this.onEvent));
  }

  /** Discard the runtime and start a fresh one (Retry after a failed boot, and Stop). */
  restart(): Promise<EnvInfo> {
    this.reset();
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
}

export const runtime = new Runtime();
