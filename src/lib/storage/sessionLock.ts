// One tab per session (docs/contracts/sessions.md "Lock"; spec §7). The tab that has a session open holds a Web Lock
// named `sclab-session:<id>`; the browser frees it when the tab closes or crashes, so it never goes stale. Another tab
// asking for the same id finds it held (ifAvailable) and opens the session view only, then queues a request for the
// lock: granted, the first tab is gone ("The other tab closed", Resume here). A BroadcastChannel tells the other tabs
// when a session opens, closes, saves or is deleted, so their start page and Sessions table refresh their tags.
// Without Web Locks (an old browser, node tests without a fake) every tab holds its sessions: one tab assumed.

export const LOCK_PREFIX = 'sclab-session:';
export const CHANNEL_NAME = 'sclab-sessions';

export type ChannelMsg = { t: 'opened' | 'closed' | 'saved' | 'deleted'; id: string };

type Locks = Pick<LockManager, 'request' | 'query'>;
type Channel = Pick<BroadcastChannel, 'postMessage' | 'close'> & { onmessage: ((e: MessageEvent) => void) | null };

export interface LockEnv {
  locks: Locks | null;
  channel: Channel | null;
}

/** The page's Web Locks and channel (null where missing). */
export function browserLockEnv(): LockEnv {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: Locks }) : undefined;
  let channel: Channel | null = null;
  try {
    channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;
  } catch {
    channel = null;
  }
  return { locks: nav?.locks ?? null, channel };
}

export class SessionLock {
  /** sessions this tab holds: their release */
  private held = new Map<string, () => void>();
  /** sessions this tab waits for (another tab holds them) */
  private waits = new Map<string, AbortController>();
  private listeners: ((m: ChannelMsg) => void)[] = [];

  constructor(private env: LockEnv) {
    if (env.channel)
      env.channel.onmessage = (e: MessageEvent) => {
        const m = e.data as ChannelMsg;
        if (m && typeof m.id === 'string' && typeof m.t === 'string') for (const f of this.listeners) f(m);
      };
  }

  /** Web Locks are there: another tab can be told apart. */
  get real(): boolean {
    return !!this.env.locks;
  }

  /** Hold `id` when no other tab does. true: held by this tab. */
  hold(id: string): Promise<boolean> {
    if (this.held.has(id)) return Promise.resolve(true);
    const locks = this.env.locks;
    if (!locks) {
      this.held.set(id, () => {});
      this.post({ t: 'opened', id });
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      locks
        .request(LOCK_PREFIX + id, { ifAvailable: true }, (lock) => {
          if (!lock) {
            resolve(false);
            return undefined;
          }
          return new Promise<void>((release) => {
            this.held.set(id, release);
            this.post({ t: 'opened', id });
            resolve(true);
          });
        })
        .catch(() => resolve(false));
    });
  }

  /** This tab holds `id`. */
  holds(id: string): boolean {
    return this.held.has(id);
  }

  /** Let `id` go (the session closed, was deleted, or this tab opened a copy instead). */
  release(id: string) {
    this.stopWaiting(id);
    const r = this.held.get(id);
    if (!r) return;
    this.held.delete(id);
    r();
    this.post({ t: 'closed', id });
  }

  /** Every session this tab holds goes (the page hides for good). */
  releaseAll() {
    for (const id of [...this.held.keys()]) this.release(id);
  }

  /** Queue for `id`, held by another tab: `onFree` once this tab holds it (that tab closed). */
  wait(id: string, onFree: () => void) {
    const locks = this.env.locks;
    if (!locks || this.waits.has(id) || this.held.has(id)) return;
    const ac = new AbortController();
    this.waits.set(id, ac);
    locks
      .request(LOCK_PREFIX + id, { signal: ac.signal }, () => {
        this.waits.delete(id);
        return new Promise<void>((release) => {
          this.held.set(id, release);
          onFree();
        });
      })
      .catch(() => {
        /* aborted: no longer waiting */
      });
  }

  stopWaiting(id: string) {
    this.waits.get(id)?.abort();
    this.waits.delete(id);
  }

  /** The sessions other tabs hold now. */
  async others(): Promise<Set<string>> {
    const locks = this.env.locks;
    if (!locks) return new Set();
    try {
      const q = await locks.query();
      const ids = (q.held ?? []).map((l) => l.name ?? '').filter((n) => n.startsWith(LOCK_PREFIX)).map((n) => n.slice(LOCK_PREFIX.length));
      return new Set(ids.filter((id) => !this.held.has(id)));
    } catch {
      return new Set();
    }
  }

  /** Another tab opened, closed, saved or deleted a session. */
  listen(fn: (m: ChannelMsg) => void) {
    this.listeners.push(fn);
  }

  post(m: ChannelMsg) {
    try {
      this.env.channel?.postMessage(m);
    } catch {
      /* closed */
    }
  }
}
