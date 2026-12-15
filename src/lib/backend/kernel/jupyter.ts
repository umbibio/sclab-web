// One Jupyter kernel over Jupyter Server's REST API and its kernel WebSocket. Start or reattach (the kernel id is kept
// in sessionStorage: a reload reattaches if the kernel still exists), send and receive messages, interrupt, restart.
// A dropped socket is reopened with the same session id (the server replays what it buffered meanwhile): 5 attempts
// with backoff, then the connection is lost. Errors never carry the token (`scrub`). A JupyterHub server (setup 4)
// can lapse under the app: the Hub no longer accepts this browser's login (signed out) or it stopped the server
// (culled, stopped from the control panel). Any REST answer that says so (profile.ts hubLapse) ends the connection
// at once, with that cause: the reconnect attempts can't help.
import { BackendError, type LostCause } from '../protocol';
import { diagnose, type FailureCause, type ReachProbe } from './diagnose';
import { HUB_SIGNED_OUT, HUB_STOPPED, hubLapse, kernelLabel, restCredentials, restHeaders, restUrl, scrub, wsUrl, type KernelProfile } from './profile';
import { decodeMessage, encodeMessage, uuid, type JupyterMessage } from './wire';

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'lost';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** What the browser provides; tests pass their own. */
export interface KernelDeps {
  fetch: typeof fetch;
  WebSocket: typeof WebSocket;
  /** where the kernel id is kept for a reload (sessionStorage: one kernel per tab); null: nowhere */
  storage: StorageLike | null;
  /** document.cookie (cookie mode's _xsrf) */
  cookie: () => string;
  /** the page's origin, for the "allow_origin" hint */
  pageOrigin: string;
  /** delays before reconnect attempts 1..n (ms); its length is the number of attempts */
  backoff?: number[];
  /** how the page was reached ('reload', 'navigate', ...: PerformanceNavigationTiming.type) */
  navigationType: () => string;
  /** does anything answer at a URL (diagnose.ts: tells "Origin not allowed" from "Can't reach"); null: can't tell */
  reach?: ReachProbe;
}

export const BACKOFF_MS = [500, 1000, 2000, 4000, 8000];

/** The error of a call that saw a JupyterHub lapse: signed out (KernelAuth), the server stopped (KernelServerStopped). */
export function lapseError(cause: LostCause): BackendError {
  return cause === 'signedOut'
    ? new BackendError({ type: 'KernelAuth', message: HUB_SIGNED_OUT })
    : new BackendError({ type: 'KernelServerStopped', message: HUB_STOPPED });
}

/** A JupyterHub lapse in `res` (profile.ts hubLapse); null: none. A 401/403 is confirmed by GET api/status (it needs
 *  the login and nothing else): a call can also be refused for its own reasons (a folder's permissions) while the login
 *  is fine. */
export async function lapseOf(p: KernelProfile, res: Response, fetchFn: typeof fetch, cookie: () => string): Promise<LostCause | null> {
  const lapse = hubLapse(p, res);
  if (lapse !== 'signedOut' || res.redirected) return lapse;
  try {
    const st = await fetchFn(restUrl(p, 'api/status'), { method: 'GET', headers: restHeaders(p, cookie()), credentials: restCredentials(p), cache: 'no-store' });
    return hubLapse(p, st);
  } catch {
    return null;
  }
}

export interface StateInfo {
  attempt?: number;
  of?: number;
  message?: string;
  cause?: LostCause;
  /** lost because the kernel no longer exists (shut down, culled), not the connection */
  gone?: boolean;
}
const STORE_KEY = 'sclab-web:kernel:';

interface KernelModel {
  id: string;
  name: string;
  execution_state?: string;
  /** sockets open on it now (Jupyter Server's count) */
  connections?: number;
}

export class JupyterConnection {
  kernelId: string | null = null;
  /** start() found this tab's kernel from before (a reload, a restored tab): the app takes its comm over */
  reattached = false;
  /** the kernel start() reattached had no socket open (no tab on it): a comm left open there is stale (a tab closed
   *  before it could close it) and is taken over, as on a reload */
  unattended = false;
  /** ms since the epoch of the last message from the kernel */
  lastSeen = 0;
  /** the session id of every message and of the socket: reconnecting with it gets the server's buffered messages */
  readonly session = uuid();
  state: ConnectionState = 'connecting';
  onMessage: (m: JupyterMessage) => void = () => {};
  /** state changes: reconnect attempts (`attempt` of `of`), lost (`message`) */
  onState: (s: ConnectionState, info: StateInfo) => void = () => {};

  private ws: WebSocket | null = null;
  /** frames sent while the socket is down: sent once it is back */
  private outbox: (string | ArrayBuffer)[] = [];
  private disposed = false;
  private reconnecting: Promise<void> | null = null;
  private readonly host: string;

  constructor(
    readonly profile: KernelProfile,
    private readonly deps: KernelDeps,
  ) {
    this.host = new URL(profile.baseUrl).host;
  }

  get label(): string {
    return kernelLabel(this.profile);
  }

  private get storeKey() {
    return STORE_KEY + this.profile.baseUrl;
  }

  // ------------------------------------------------------------------ REST

  /** A REST call; null for 204 (or 404 with `missingOk`). Errors: KernelUnreachable, KernelOrigin, KernelAuth,
   *  KernelHTTPError. */
  async rest<T>(method: string, path: string, body?: unknown, missingOk = false): Promise<T | null> {
    let res: Response;
    try {
      res = await this.deps.fetch(restUrl(this.profile, path), {
        method,
        headers: restHeaders(this.profile, this.deps.cookie()),
        credentials: restCredentials(this.profile),
        cache: 'no-store',
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      // nothing readable: a refused connection, an origin the server doesn't allow and (cross-origin) any error answer,
      // a wrong token's 403 too, look the same to a page. diagnose.ts tells them apart.
      if (this.profile.sameOrigin) throw new BackendError({ type: 'KernelUnreachable', message: this.unreachable('unreachable') });
      const cause = await diagnose(this.profile, this.deps.fetch, this.deps.reach);
      // an error answer the page can't read while the server, origin and token are fine: for a lookup that may miss
      // (this tab's kernel, a shutdown) that is its 404
      if (cause === 'unreadable' && missingOk) return null;
      throw this.failure(cause);
    }
    const lapse = await lapseOf(this.profile, res, this.deps.fetch, this.deps.cookie);
    if (lapse) {
      const err = lapseError(lapse);
      this.lapsed(lapse, err.message);
      throw err;
    }
    if (res.status === 401 || res.status === 403) throw new BackendError({ type: 'KernelAuth', message: this.authMessage() });
    if (res.status === 404 && missingOk) return null;
    if (!res.ok) {
      let detail = '';
      try {
        const j = (await res.json()) as { message?: unknown; reason?: unknown };
        detail = String(j.message || j.reason || '');
      } catch {
        /* not JSON */
      }
      const what = res.status === 404 ? 'not a Jupyter Server API here' : `HTTP ${res.status}`;
      throw new BackendError({ type: 'KernelHTTPError', message: scrub(`Jupyter server at ${this.host} · ${what}${detail ? ` · ${detail.split('\n')[0]}` : ''}`, this.profile) });
    }
    if (res.status === 204) return null;
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T | null;
  }

  /** The error of a request that got nothing readable, by its cause (diagnose.ts). */
  private failure(cause: FailureCause): BackendError {
    switch (cause) {
      case 'token':
        return new BackendError({ type: 'KernelAuth', message: this.authMessage() });
      case 'origin':
        return new BackendError({ type: 'KernelOrigin', message: `The Jupyter server at ${this.host} doesn't allow this page · --ServerApp.allow_origin=${this.deps.pageOrigin}` });
      case 'unreadable':
        return new BackendError({ type: 'KernelHTTPError', message: `Jupyter server at ${this.host} · the request failed · no readable answer` });
      default:
        return new BackendError({ type: 'KernelUnreachable', message: this.unreachable(cause) });
    }
  }

  /** 'unknown': the page can't tell a server that isn't there from one that doesn't allow this origin */
  private unreachable(cause: 'unreachable' | 'unknown'): string {
    return cause === 'unreachable'
      ? `Can't reach the Jupyter server at ${this.host}`
      : `Can't reach the Jupyter server at ${this.host} · not running, or it doesn't allow this page · --ServerApp.allow_origin=${this.deps.pageOrigin}`;
  }

  private authMessage(): string {
    if (this.profile.auth.kind === 'cookie') return `Not logged in to the Jupyter server at ${this.host}`;
    return this.profile.auth.token ? `The Jupyter server at ${this.host} refused the token` : `The Jupyter server at ${this.host} needs a token`;
  }

  /** A JupyterHub lapse seen by a call (this connection's or the contents API's) after the connection was up: the
   *  connection is lost with its cause. Signed out keeps this tab's kernel id (signing in reloads the page, which
   *  reattaches); the server stopped took the kernel with it. Nothing while connecting (that call fails on its own). */
  lapsed(cause: LostCause, message: string) {
    if (this.disposed || (this.state !== 'connected' && this.state !== 'reconnecting')) return;
    this.closeSocket();
    if (cause === 'stopped') this.clearStored();
    this.setState('lost', { message, cause });
  }

  // ------------------------------------------------------------------ kernel

  /** Reattach to this tab's kernel if it still exists, else one `pick` chooses (a running kernel: "Attach to a running
   *  kernel?"), else start one; then open the socket. */
  async start(pick?: () => Promise<string | null>): Promise<void> {
    this.state = 'connecting';
    this.disposed = false;
    // cross-origin: GET api first (no login, no token). A server that doesn't allow this page then fails here, before
    // a POST that would start a kernel the page can't learn about (with another origin allowed, the preflight passes)
    if (!this.profile.sameOrigin) await this.rest('GET', 'api');
    const stored = this.readStored();
    let model: KernelModel | null = null;
    if (stored) model = await this.rest<KernelModel>('GET', `api/kernels/${encodeURIComponent(stored)}`, undefined, true);
    this.reattached = !!model;
    this.unattended = !!model && model.connections === 0;
    if (!model && pick) {
      const id = await pick();
      if (id) model = await this.rest<KernelModel>('GET', `api/kernels/${encodeURIComponent(id)}`, undefined, true);
    }
    // path '': the kernel runs in the server's root_dir, so contents paths (Server files, the switch's temp files) are
    // the kernel's relative paths too (without a path it would inherit the server process's working directory)
    if (!model) model = await this.rest<KernelModel>('POST', 'api/kernels', { name: this.profile.kernelName ?? 'python3', path: '' });
    if (!model?.id) throw new BackendError({ type: 'KernelHTTPError', message: `Jupyter server at ${this.host} · no kernel started` });
    this.kernelId = model.id;
    this.writeStored(model.id);
    await this.openSocket();
    this.setState('connected');
  }

  /** Interrupt (SIGINT): the running call gets KeyboardInterrupt. */
  async interrupt(): Promise<void> {
    if (this.kernelId) await this.rest('POST', `api/kernels/${encodeURIComponent(this.kernelId)}/interrupt`);
  }

  /** Restart the kernel (its data is gone). A kernel that no longer exists is replaced by a new one. Resolves when the
   *  server has the restarted kernel's kernel_info; the socket is reopened if it dropped. */
  async restart(): Promise<void> {
    if (!this.kernelId) return this.start();
    const model = await this.rest<KernelModel>('POST', `api/kernels/${encodeURIComponent(this.kernelId)}/restart`, undefined, true);
    if (!model) {
      this.closeSocket();
      this.clearStored();
      this.kernelId = null;
      return this.start();
    }
    this.reattached = false;
    if (!this.ws) await this.reconnectNow();
  }

  /** Reopen a lost connection (Retry after the attempts gave up): the same attempts again. The kernel gone: KernelLost. */
  retry(): Promise<void> {
    if (this.disposed || !this.kernelId) return Promise.reject(new BackendError({ type: 'KernelLost', message: 'The kernel no longer exists' }));
    if (this.ws) return Promise.resolve();
    return this.reconnectNow();
  }

  /** Forget this tab's kernel without shutting it down (another tab has it): the next start() makes a new one. */
  forget() {
    this.closeSocket();
    this.clearStored();
    this.kernelId = null;
    this.reattached = false;
    this.unattended = false;
  }

  /** Another tab took the kernel: a reload of this tab must not take it back (the id stays in memory for "Take it
   *  back"). */
  unstore() {
    this.clearStored();
  }

  /** Make kernel `id` (running, chosen in Running kernels) this tab's: the socket to the kernel in use closes (that
   *  kernel keeps running), one to `id` opens. KernelLost when it no longer exists. */
  async attach(id: string): Promise<void> {
    this.closeSocket();
    this.outbox = [];
    this.disposed = false;
    this.state = 'connecting';
    const model = await this.rest<KernelModel>('GET', `api/kernels/${encodeURIComponent(id)}`, undefined, true);
    if (!model) throw new BackendError({ type: 'KernelLost', message: 'The kernel no longer exists' });
    this.kernelId = id;
    this.reattached = false;
    this.unattended = false;
    this.writeStored(id);
    await this.openSocket();
    this.setState('connected');
  }

  /** Close the socket for good; the kernel stays (a reload reattaches). */
  dispose() {
    this.disposed = true;
    this.closeSocket();
  }

  /** Shut the kernel down and forget it. */
  async shutdown(): Promise<void> {
    const id = this.kernelId;
    this.dispose();
    this.clearStored();
    if (id) await this.rest('DELETE', `api/kernels/${encodeURIComponent(id)}`, undefined, true);
  }

  // ------------------------------------------------------------------ socket

  send(msg: Parameters<typeof encodeMessage>[0]) {
    const frame = encodeMessage(msg);
    if (this.ws && this.ws.readyState === 1) this.ws.send(frame);
    else this.outbox.push(frame);
  }

  /** Drop the frames not sent yet (a restart: they were for the old kernel). */
  clearOutbox() {
    this.outbox = [];
  }

  /** Close the socket (tests: a dropped connection is `ws.close()` on the server side instead). */
  closeSocket() {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.onmessage = null;
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    }
  }

  private openSocket(): Promise<void> {
    const id = this.kernelId!;
    return new Promise((resolve, reject) => {
      let opened = false;
      let ws: WebSocket;
      try {
        ws = new this.deps.WebSocket(wsUrl(this.profile, id, this.session));
      } catch {
        reject(new BackendError({ type: 'KernelUnreachable', message: `Can't open the kernel connection at ${this.host}` }));
        return;
      }
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        opened = true;
        this.ws = ws;
        const out = this.outbox;
        this.outbox = [];
        for (const f of out) ws.send(f);
        resolve();
      };
      ws.onmessage = (ev: MessageEvent) => {
        let msg: JupyterMessage;
        try {
          msg = decodeMessage(ev.data as string | ArrayBuffer);
        } catch {
          return; // not a kernel message: ignored
        }
        this.lastSeen = Date.now();
        this.onMessage(msg);
      };
      ws.onerror = () => {
        /* the close event follows */
      };
      ws.onclose = () => {
        if (!opened) {
          reject(new BackendError({ type: 'KernelUnreachable', message: `Can't open the kernel connection at ${this.host}` }));
          return;
        }
        if (this.ws !== ws) return;
        this.ws = null;
        if (!this.disposed) void this.reconnectNow().catch(() => {});
      };
    });
  }

  /** Reopen the socket: up to `backoff.length` attempts. The kernel gone (404) or every attempt failed: lost. */
  private reconnectNow(): Promise<void> {
    if (this.reconnecting) return this.reconnecting;
    const delays = this.deps.backoff ?? BACKOFF_MS;
    const run = async () => {
      let last = '';
      for (let i = 0; i < delays.length; i++) {
        if (this.disposed) return;
        this.setState('reconnecting', { attempt: i + 1, of: delays.length });
        await new Promise((r) => setTimeout(r, delays[i]));
        if (this.disposed) return;
        try {
          const model = await this.rest<KernelModel>('GET', `api/kernels/${encodeURIComponent(this.kernelId!)}`, undefined, true);
          if (!model) {
            this.clearStored();
            const message = 'The kernel no longer exists';
            this.setState('lost', { message, gone: true });
            throw new BackendError({ type: 'KernelLost', message });
          }
          await this.openSocket();
          this.setState('connected');
          return;
        } catch (e) {
          if (e instanceof BackendError && e.type === 'KernelLost') throw e;
          // a JupyterHub lapse: the connection is lost already (lapsed), with its cause
          if (this.state === 'lost') throw e;
          last = e instanceof Error ? e.message : String(e);
        }
      }
      const message = `Lost the connection to the kernel at ${this.host}${last ? ` · ${last}` : ''}`;
      this.setState('lost', { message });
      throw new BackendError({ type: 'KernelLost', message });
    };
    this.reconnecting = run().finally(() => (this.reconnecting = null));
    return this.reconnecting;
  }

  private setState(s: ConnectionState, info: StateInfo = {}) {
    this.state = s;
    this.onState(s, info);
  }

  // ------------------------------------------------------------------ the tab's kernel id

  private readStored(): string | null {
    try {
      return this.deps.storage?.getItem(this.storeKey) ?? null;
    } catch {
      return null;
    }
  }

  private writeStored(id: string) {
    try {
      this.deps.storage?.setItem(this.storeKey, id);
    } catch {
      /* storage unavailable: no reattach after a reload */
    }
  }

  private clearStored() {
    try {
      this.deps.storage?.removeItem(this.storeKey);
    } catch {
      /* unavailable */
    }
  }
}
