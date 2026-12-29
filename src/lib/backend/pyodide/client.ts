// PyodideBackend: runs sclab in a Web Worker (worker.ts).
// Cancel: SharedArrayBuffer interrupt buffer -> KeyboardInterrupt in Python (needs
// crossOriginIsolated, provided by coi-serviceworker). Stop: terminate the worker and boot a
// fresh one; the caller restores the dataset.
import { storageLock, usesStorage } from '../../storage/lock';
import type { Backend, CallOptions } from '../backend';
import type { S3Auth } from '../../storage/s3auth';
import {
  BackendError,
  type BackendEvent,
  type EnvInfo,
  type Method,
  type ParamsOf,
  type ResultOf,
  type WireFromWorker,
  type WireToWorker,
} from '../protocol';

/** Plain copy of request params: UI state may hold Svelte proxies, which postMessage can't
 *  clone. Files and Blobs pass through (they're cloneable and must not be copied). */
function plain(v: unknown): unknown {
  if (v === null || typeof v !== 'object' || v instanceof Blob || ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return v;
  if (Array.isArray(v)) return v.map(plain);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
  opts?: CallOptions;
}

/** a log line without URLs (a presigned URL's signature, a server's token) */
const redactUrls = (s: string) => s.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>');

export class PyodideBackend implements Backend {
  readonly kind = 'pyodide' as const;
  readonly label = 'Pyodide';
  readonly canInterrupt = typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated === true;

  private worker: Worker | null = null;
  private interrupt: Uint8Array | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private listeners = new Set<(e: BackendEvent) => void>();
  private bootEvents: ((e: BackendEvent) => void) | null = null;
  private bootWait: { resolve: (env: EnvInfo) => void; reject: (e: unknown) => void } | null = null;
  /** Attach Metadata's tables (table.upload), by name: written again after Stop restarts Python, so a replayed
   *  history can read them. */
  private tables = new Map<string, ParamsOf<'table.upload'>>();
  /** credentialed S3 buckets, sent again to a restarted worker */
  private s3Auth: S3Auth[] = [];
  /** where stored data goes (storage/place.ts), sent again to a restarted worker */
  private root: Extract<WireToWorker, { kind: 'storage-root' }> | null = null;

  constructor(private readonly base: string) {}

  subscribe(fn: (e: BackendEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  boot(onEvent: (e: BackendEvent) => void): Promise<EnvInfo> {
    onEvent({ type: 'boot', phase: 'isolation', status: this.canInterrupt ? 'ok' : 'skipped' });
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WireFromWorker>) => this.onMessage(ev.data);
    // An uncaught error in the worker doesn't end it (Python keeps running and answering): only one before boot
    // completes fails the calls waiting; later ones are logged. A dead worker: Pyodide's fatal error ('fatal' below),
    // stop(), dispose().
    this.worker.onerror = (ev) => {
      if (this.bootWait) this.failAll(new BackendError({ type: 'WorkerError', message: ev.message || 'Python failed to start · reload the page' }));
      else console.warn('sclab: an uncaught error in the Python worker (ignored):', redactUrls(ev.message || ''));
    };
    let buffer: SharedArrayBuffer | undefined;
    if (this.canInterrupt) {
      buffer = new SharedArrayBuffer(1);
      this.interrupt = new Uint8Array(buffer);
    }
    this.bootEvents = onEvent;
    if (this.s3Auth.length) this.worker.postMessage({ kind: 's3-auth', list: this.s3Auth } satisfies WireToWorker);
    if (this.root) this.worker.postMessage(this.root);
    return new Promise<EnvInfo>((resolve, reject) => {
      this.bootWait = { resolve, reject };
      this.worker!.postMessage({ kind: 'boot', base: this.base, interruptBuffer: buffer });
    });
  }

  call<M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions): Promise<ResultOf<M>> {
    // stored data: one writer at a time (a move between browser storage and the folder holds the lock)
    if (usesStorage(method)) return storageLock.call(() => this.send(method, params, opts));
    return this.send(method, params, opts);
  }

  private send<M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions): Promise<ResultOf<M>> {
    if (!this.worker) return Promise.reject(new BackendError({ type: 'BackendError', message: 'Python is not running' }));
    const id = this.nextId++;
    const res = new Promise<ResultOf<M>>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, opts });
      this.worker!.postMessage({ kind: 'request', id, method, params: plain(params) });
    });
    if (method !== 'table.upload') return res;
    return res.then((r) => {
      this.tables.set((r as ResultOf<'table.upload'>).name, params as ParamsOf<'table.upload'>);
      return r;
    });
  }

  cancel() {
    // SIGINT (2): Pyodide raises KeyboardInterrupt at the next bytecode check
    if (this.interrupt) this.interrupt[0] = 2;
    // and a table download (Attach Metadata's table.upload, JS only), if one runs
    this.worker?.postMessage({ kind: 'cancel-table' } satisfies WireToWorker);
  }

  cancelInstall() {
    this.worker?.postMessage({ kind: 'cancel-install' } satisfies WireToWorker);
  }

  setS3Auth(list: S3Auth[]) {
    this.s3Auth = list.map((a) => ({ ...a, credentials: { ...a.credentials } }));
    this.worker?.postMessage({ kind: 's3-auth', list: this.s3Auth } satisfies WireToWorker);
  }

  /** The folder (its sclab folder's handle, access granted; structured-cloned) and the active place. */
  setStorageRoot(folder: FileSystemDirectoryHandle | null, active: 'browser' | 'folder', name: string) {
    this.root = { kind: 'storage-root', folder, active, name };
    this.worker?.postMessage(this.root);
  }

  cancelUpload() {
    this.worker?.postMessage({ kind: 'cancel-upload' } satisfies WireToWorker);
  }

  stop(onEvent: (e: BackendEvent) => void): Promise<EnvInfo> {
    this.worker?.terminate();
    this.worker = null;
    this.bootWait?.reject(new BackendError({ type: 'Stopped', message: 'Stopped' }));
    this.bootWait = null;
    for (const p of this.pending.values()) p.reject(new BackendError({ type: 'Stopped', message: 'Stopped' }));
    this.pending.clear();
    return this.boot(onEvent).then(async (env) => {
      for (const p of this.tables.values()) await this.call('table.upload', p).catch(() => {});
      return env;
    });
  }

  /** Another backend took over: the worker (and its memory) goes. */
  async dispose(): Promise<void> {
    this.worker?.terminate();
    this.worker = null;
    this.bootWait?.reject(new BackendError({ type: 'Stopped', message: 'Stopped' }));
    this.bootWait = null;
    for (const p of this.pending.values()) p.reject(new BackendError({ type: 'Stopped', message: 'Stopped' }));
    this.pending.clear();
  }

  /** Boot and every pending call fail with `err` (their answers can't come any more). */
  failAll(err: BackendError) {
    this.bootWait?.reject(err);
    this.bootWait = null;
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  private onMessage(m: WireFromWorker) {
    switch (m.kind) {
      case 'event': {
        if (m.event.type === 'boot') this.bootEvents?.(m.event);
        const p = m.id === null ? undefined : this.pending.get(m.id);
        if (p?.opts?.onEvent) p.opts.onEvent(m.event);
        else if (m.event.type !== 'boot') for (const fn of this.listeners) fn(m.event);
        break;
      }
      case 'booted':
        this.bootEvents?.({ type: 'boot', phase: 'ready', status: 'ok' });
        this.bootWait?.resolve(m.env);
        this.bootWait = null;
        break;
      case 'boot-failed':
        this.bootWait?.reject(new BackendError(m.error));
        this.bootWait = null;
        break;
      case 'fatal':
        // Pyodide can't run anything any more: no answer comes for the calls waiting (Stop starts a new one)
        this.failAll(new BackendError({ type: 'WorkerError', message: 'Python stopped · reload the page' }));
        break;
      case 'response': {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (m.ok) p.resolve(m.result);
        else p.reject(new BackendError(m.error));
        break;
      }
    }
  }
}
