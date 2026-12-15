// Running kernels (Settings → Backend): the server's kernels (GET api/kernels) and, for each idle one, what it holds,
// asked without disturbing the tab that uses it: a silent execute_request on a socket of its own (a new session id),
// with one user expression that reads sclab_web.kernel's status (status_json: owner, datasets, memory, culling) and no
// code, no History, no output. Its parent header's username is PROBE_USER, so the app in the owning tab doesn't take
// it for a notebook's code (client.ts trackForeign). A busy kernel isn't asked (the request would wait behind its
// code). A kernel whose Python has no registered sclab_web answers None: not an sclab kernel (counted, not listed).
//
// Any message on a kernel moves Jupyter's last_activity (the idle clock its culler reads), so a kernel is asked once and
// its answer reused while its last_activity stays where the probe left it; the idle time shown is the one from before
// the first probe. The token goes only where profile.ts puts it (the REST header; the socket URL).
import { BackendError } from '../protocol';
import { wsUrl, type KernelProfile } from './profile';
import type { KernelDeps } from './jupyter';
import { decodeMessage, encodeMessage, makeMessage, uuid } from './wire';

export const PROBE_USER = 'sclab-web-probe';

/** "2 h", "30 min" (no-break space): a culling timeout */
export function cullText(seconds: number): string {
  if (seconds >= 3600) return `${+(seconds / 3600).toFixed(1)}\u00a0h`;
  return `${Math.max(1, Math.round(seconds / 60))}\u00a0min`;
}
export const PROBE_TIMEOUT_MS = 6000;

/** The registered sclab_web.kernel (installed, or a private copy the app pushed), newest registration first. */
const FIND =
  "[m for n, m in list(__import__('sys').modules.items()) if m is not None and n.endswith('.kernel') and (n == 'sclab_web.kernel' or n.startswith('_sclab_web_app_')) and getattr(m, '_REGISTERED', [0])[0] > 0 and hasattr(m, 'status_json')]";
/** status_json() of that module, or None (no sclab_web registered: not an sclab kernel) */
export const STATUS_EXPR = `(lambda ms: max(ms, key=lambda m: m._REGISTERED[0]).status_json() if ms else None)(${FIND})`;
/** release_json('shutdown'): the app's comm closes with "Kernel shut down from another tab" (before a DELETE) */
export const RELEASE_EXPR = `(lambda ms: max(ms, key=lambda m: m._REGISTERED[0]).release_json('shutdown') if ms else None)(${FIND})`;

/** A kernel as GET api/kernels lists it. */
export interface KernelModel {
  id: string;
  name: string;
  last_activity?: string;
  execution_state?: string;
  connections?: number;
}

export interface StatusDataset {
  id: string;
  name: string;
  n_obs: number;
  n_vars: number;
  bytes: number;
  done: number;
  base_hist: number;
  saved_hist: number | null;
  /** History steps since the last save (or since it came into memory) */
  unsaved: boolean;
}

export interface Cull {
  /** seconds idle before the server shuts a kernel down */
  idle: number;
  interval: number;
}

/** sclab_web.kernel.status() */
export interface KernelStatus {
  protocol: number;
  sclab_web: string;
  /** a tab's comm is open on it */
  owner: boolean;
  /** the live dataset used last */
  active: string | null;
  datasets: StatusDataset[];
  memory: number | null;
  cull: Cull | null;
}

export type KernelTag = 'this' | 'other' | 'free';

export interface RunningKernel {
  id: string;
  tag: KernelTag;
  /** busy: not asked (its datasets are the last known, or none) */
  busy: boolean;
  datasets: StatusDataset[];
  active: string | null;
  memory: number | null;
  /** ms since the epoch of its last activity (Jupyter's last_activity), null: unknown */
  lastActivity: number | null;
  connections: number;
}

export interface RunningList {
  rows: RunningKernel[];
  /** kernels on this server without sclab (or that didn't answer): counted, not listed */
  others: number;
  /** the server culls idle kernels (from any sclab kernel's status) */
  cull: Cull | null;
}

/** What a list needs of the connection. */
export interface RunningDeps {
  profile: KernelProfile;
  deps: Pick<KernelDeps, 'WebSocket'>;
  rest: <T>(method: string, path: string, body?: unknown, missingOk?: boolean) => Promise<T | null>;
}

/**
 * One silent execute_request with user expression `expr` on kernel `id`, on a socket and session of its own. The
 * expression's value: parsed JSON, null for None or an error, undefined when no answer came in `timeoutMs`.
 */
export function sideExpr(d: Pick<RunningDeps, 'profile' | 'deps'>, id: string, expr: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<unknown> {
  return new Promise((resolve) => {
    let ws: WebSocket;
    const session = uuid();
    try {
      ws = new d.deps.WebSocket(wsUrl(d.profile, id, session));
    } catch {
      resolve(undefined);
      return;
    }
    let done = false;
    const finish = (v: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ws.onmessage = ws.onclose = ws.onerror = null;
      try {
        ws.close();
      } catch {
        /* closed */
      }
      resolve(v);
    };
    const timer = setTimeout(() => finish(undefined), timeoutMs);
    const m = makeMessage('shell', 'execute_request', { code: '', silent: true, store_history: false, user_expressions: { s: expr }, allow_stdin: false, stop_on_error: false }, session);
    m.header.username = PROBE_USER;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(encodeMessage(m));
    ws.onerror = () => {};
    ws.onclose = () => finish(undefined);
    ws.onmessage = (ev: MessageEvent) => {
      let r;
      try {
        r = decodeMessage(ev.data as string | ArrayBuffer);
      } catch {
        return;
      }
      if (r.channel !== 'shell' || r.header?.msg_type !== 'execute_reply' || r.parent_header?.msg_id !== m.header.msg_id) return;
      const c = r.content as { status?: string; user_expressions?: Record<string, { status?: string; data?: Record<string, string> }> };
      const s = c.user_expressions?.s;
      const text = s?.status === 'ok' ? s.data?.['text/plain'] : undefined;
      if (!text || text === 'None') return finish(null);
      try {
        finish(JSON.parse(text));
      } catch {
        finish(null);
      }
    };
  });
}

/** A status as the kernel sent it, checked; null: not one. */
export function asStatus(v: unknown): KernelStatus | null {
  if (!v || typeof v !== 'object') return null;
  const s = v as Partial<KernelStatus>;
  if (typeof s.owner !== 'boolean' || !Array.isArray(s.datasets)) return null;
  return {
    protocol: Number(s.protocol ?? 1),
    sclab_web: String(s.sclab_web ?? ''),
    owner: s.owner,
    active: typeof s.active === 'string' ? s.active : null,
    datasets: s.datasets.filter((d) => d && typeof d === 'object' && typeof d.id === 'string'),
    memory: typeof s.memory === 'number' ? s.memory : null,
    cull: s.cull && typeof s.cull.idle === 'number' && s.cull.idle > 0 ? { idle: s.cull.idle, interval: Number(s.cull.interval) || 0 } : null,
  };
}

const parseTime = (t: string | undefined): number | null => {
  if (!t) return null;
  const n = Date.parse(t);
  return Number.isFinite(n) ? n : null;
};

/** Each kernel's last probe: its answer, its last_activity before the probe (shown) and after it (unchanged: reuse). */
interface Cached {
  status: KernelStatus | null;
  before: string | undefined;
  after: string | undefined;
}

export class RunningKernels {
  private cache = new Map<string, Cached>();

  constructor(private readonly d: RunningDeps) {}

  /** The server's kernels (GET api/kernels). */
  async models(): Promise<KernelModel[]> {
    return (await this.d.rest<KernelModel[]>('GET', 'api/kernels')) ?? [];
  }

  /** What kernel `id` holds (a fresh probe): null when it isn't an sclab kernel or didn't answer. */
  async status(id: string): Promise<KernelStatus | null> {
    return asStatus(await sideExpr(this.d, id, STATUS_EXPR));
  }

  /**
   * The list. `own`: this tab's kernel id and whether this tab holds its comm (then it reads "This tab"). Idle kernels
   * are asked (in parallel), busy ones not (their last known answer, if any). Kernels without sclab are counted.
   */
  async list(own: { id: string | null; owns: boolean } = { id: null, owns: false }): Promise<RunningList> {
    const models = await this.models();
    const ids = new Set(models.map((m) => m.id));
    for (const k of [...this.cache.keys()]) if (!ids.has(k)) this.cache.delete(k);
    const probed: string[] = [];
    await Promise.all(
      models.map(async (m) => {
        const c = this.cache.get(m.id);
        const busy = m.execution_state === 'busy' || m.execution_state === 'starting';
        if (busy) return;
        if (c && c.after !== undefined && c.after === m.last_activity) return;
        const status = await this.status(m.id);
        this.cache.set(m.id, { status, before: c && c.after === undefined ? c.before : m.last_activity, after: undefined });
        probed.push(m.id);
      }),
    );
    // where each probe left the idle clock: an unchanged one next time reuses the answer
    let after = models;
    if (probed.length) {
      try {
        after = await this.models();
      } catch {
        after = [];
      }
      for (const m of after) {
        const c = this.cache.get(m.id);
        if (c && probed.includes(m.id)) c.after = m.last_activity;
      }
    }
    const rows: RunningKernel[] = [];
    let others = 0;
    let cull: Cull | null = null;
    for (const m of models) {
      const busy = m.execution_state === 'busy' || m.execution_state === 'starting';
      const c = this.cache.get(m.id);
      const s = c?.status ?? null;
      const mine = own.id === m.id && own.owns;
      // not sclab or no answer: counted. Busy and never asked: listed as Busy (it can't be told apart)
      if (!s && !mine && !(busy && !c)) {
        others++;
        continue;
      }
      if (s?.cull) cull = s.cull;
      const fresh = after.find((x) => x.id === m.id);
      const shown = c?.before ?? m.last_activity;
      const owned = s ? s.owner : (m.connections ?? 0) > 0;
      rows.push({
        id: m.id,
        tag: mine ? 'this' : owned ? 'other' : 'free',
        busy,
        datasets: s?.datasets ?? [],
        active: s?.active ?? null,
        memory: s?.memory ?? null,
        lastActivity: busy ? parseTime(fresh?.last_activity ?? m.last_activity) : parseTime(shown),
        connections: m.connections ?? 0,
      });
    }
    return { rows, others, cull };
  }

  /** Forget a kernel's answer (it changed hands, it was shut down). */
  forget(id: string) {
    this.cache.delete(id);
  }

  /** Shut kernel `id` down (not this tab's): its tab's comm is closed first with "Kernel shut down from another tab",
   *  then DELETE api/kernels/<id>. */
  async shutdown(id: string): Promise<void> {
    await sideExpr(this.d, id, RELEASE_EXPR, 3000).catch(() => undefined);
    this.cache.delete(id);
    await this.d.rest('DELETE', `api/kernels/${encodeURIComponent(id)}`, undefined, true);
  }
}

/** The app's answer to "Attach to a running kernel?" when a tab without a kernel starts one: the free sclab kernels
 *  (compact rows); resolves the kernel id to attach, or null for a new kernel. Set by the app (state/kernels.svelte.ts);
 *  null: never asked. */
export const kernelOffer: { choose: ((rows: RunningKernel[]) => Promise<string | null>) | null } = { choose: null };

export function refusedError(message = 'Another tab is using this kernel'): BackendError {
  return new BackendError({ type: 'KernelRefused', message });
}
