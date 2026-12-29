// Where session records are kept (docs/contracts/sessions.md "Store"). Every read and write of a session goes through
// SessionStore, so a remote store (sync) can stand beside or in front of the local one later. Phase 1: OPFS
// (`sclab-sessions/<id>.json`, one small JSON file per session, in this browser only, also while datasets live in a
// folder); where the page can't write OPFS files (no createWritable), localStorage (`sclab.session.<id>`); in tests,
// memory. Records are read with readSession (a newer or unreadable one is listed as such, never dropped) and written
// with writeSession (secrets scrubbed).
import { isSessionId, readSession, writeSession, type ReadResult, type SessionRecord } from '../sessions';

export const SESSIONS_DIR = 'sclab-sessions';
export const SESSION_KEY_PREFIX = 'sclab.session.';

/** A record that can't be used: made by a newer app, or unreadable (Resume says so; Delete… removes it). */
export interface BadSession {
  id: string;
  why: 'newer' | 'unreadable';
  /** its name and last use, when they can still be read ('' / null otherwise) */
  name: string;
  updated: string | null;
}

export interface SessionList {
  records: SessionRecord[];
  bad: BadSession[];
}

export interface SessionStore {
  readonly kind: 'opfs' | 'local' | 'memory';
  /** every session in the store */
  list(): Promise<SessionList>;
  /** one session; null: not in the store */
  get(id: string): Promise<ReadResult | null>;
  /** write (create or replace) a record */
  put(r: SessionRecord): Promise<void>;
  /** delete a record (none: nothing happens) */
  remove(id: string): Promise<void>;
}

/** The name and last use of a record that can't be read as a whole (a newer app's): shown on its row. */
function loose(text: string): { name: string; updated: string | null } {
  try {
    const x = JSON.parse(text) as { name?: unknown; updated?: unknown };
    return { name: typeof x?.name === 'string' ? x.name.slice(0, 80) : '', updated: typeof x?.updated === 'string' && !Number.isNaN(Date.parse(x.updated)) ? x.updated : null };
  } catch {
    return { name: '', updated: null };
  }
}

function collect(items: [string, string][]): SessionList {
  const out: SessionList = { records: [], bad: [] };
  for (const [id, text] of items) {
    const r = readSession(text);
    if (r.ok && r.record.id === id) out.records.push(r.record);
    else out.bad.push({ id, why: r.ok ? 'unreadable' : r.why, ...loose(text) });
  }
  return out;
}

/** OPFS: `sclab-sessions/<id>.json`. No folder yet: no sessions (none is created by a read). */
export class OpfsSessionStore implements SessionStore {
  readonly kind = 'opfs' as const;
  constructor(private root: () => Promise<FileSystemDirectoryHandle>) {}

  private async dir(create: boolean): Promise<FileSystemDirectoryHandle | null> {
    try {
      return await (await this.root()).getDirectoryHandle(SESSIONS_DIR, { create });
    } catch (e) {
      if (!create && (e as Error)?.name === 'NotFoundError') return null;
      throw e;
    }
  }

  async list(): Promise<SessionList> {
    const dir = await this.dir(false);
    if (!dir) return { records: [], bad: [] };
    const items: [string, string][] = [];
    for await (const [name, h] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
      if (h.kind !== 'file' || !name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (!isSessionId(id)) continue;
      try {
        items.push([id, await (await (h as FileSystemFileHandle).getFile()).text()]);
      } catch {
        /* gone meanwhile */
      }
    }
    return collect(items);
  }

  async get(id: string): Promise<ReadResult | null> {
    if (!isSessionId(id)) return null;
    const dir = await this.dir(false);
    if (!dir) return null;
    let text: string;
    try {
      text = await (await (await dir.getFileHandle(`${id}.json`)).getFile()).text();
    } catch (e) {
      if ((e as Error)?.name === 'NotFoundError' || (e as Error)?.name === 'TypeError') return null;
      throw e;
    }
    const r = readSession(text);
    return r.ok && r.record.id !== id ? { ok: false, why: 'unreadable' } : r;
  }

  /** writes one at a time (a page-hide save may meet the debounced one; one writable per file at a time) */
  private chain: Promise<void> = Promise.resolve();

  put(r: SessionRecord): Promise<void> {
    const next = this.chain.then(() => this.write(r));
    this.chain = next.catch(() => {});
    return next;
  }

  private async write(r: SessionRecord): Promise<void> {
    const dir = await this.dir(true);
    const h = await dir!.getFileHandle(`${r.id}.json`, { create: true });
    const w = await (h as FileSystemFileHandle & { createWritable(): Promise<FileSystemWritableFileStream> }).createWritable();
    try {
      await w.write(writeSession(r));
      await w.close();
    } catch (e) {
      await w.abort().catch(() => {});
      throw e;
    }
  }

  async remove(id: string): Promise<void> {
    const dir = await this.dir(false);
    if (!dir || !isSessionId(id)) return;
    try {
      await dir.removeEntry(`${id}.json`);
    } catch (e) {
      if ((e as Error)?.name !== 'NotFoundError') throw e;
    }
  }
}

/** A Storage (localStorage): `sclab.session.<id>`. */
export class LocalSessionStore implements SessionStore {
  readonly kind: 'local' | 'memory';
  constructor(
    private s: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>,
    kind: 'local' | 'memory' = 'local',
  ) {
    this.kind = kind;
  }

  private ids(): string[] {
    const out: string[] = [];
    for (let i = 0; i < this.s.length; i++) {
      const k = this.s.key(i);
      if (k?.startsWith(SESSION_KEY_PREFIX) && isSessionId(k.slice(SESSION_KEY_PREFIX.length))) out.push(k.slice(SESSION_KEY_PREFIX.length));
    }
    return out;
  }

  async list(): Promise<SessionList> {
    return collect(this.ids().map((id) => [id, this.s.getItem(SESSION_KEY_PREFIX + id) ?? '']));
  }

  async get(id: string): Promise<ReadResult | null> {
    const t = isSessionId(id) ? this.s.getItem(SESSION_KEY_PREFIX + id) : null;
    if (t == null) return null;
    const r = readSession(t);
    return r.ok && r.record.id !== id ? { ok: false, why: 'unreadable' } : r;
  }

  async put(r: SessionRecord): Promise<void> {
    this.s.setItem(SESSION_KEY_PREFIX + r.id, writeSession(r));
  }

  async remove(id: string): Promise<void> {
    this.s.removeItem(SESSION_KEY_PREFIX + id);
  }
}

/** A Storage held in memory (tests; a page with neither OPFS nor localStorage keeps nothing past it). */
export function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'> & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

/** The store this page uses: OPFS where files can be written from the page, else localStorage; null: no browser
 *  storage here (no sessions). */
export function defaultSessionStore(nav: Navigator | undefined = globalThis.navigator): SessionStore | null {
  const storage = nav?.storage;
  const writable = typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype;
  if (storage?.getDirectory && writable) return new OpfsSessionStore(() => storage.getDirectory());
  try {
    if (typeof localStorage !== 'undefined' && localStorage) return new LocalSessionStore(localStorage);
  } catch {
    /* no storage */
  }
  return null;
}
