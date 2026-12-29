// Settings › Troubleshoot (docs/contracts/troubleshoot.md): its words, what each reset deletes and keeps, and what is
// stored (the sizes Reset app data lists). Plain browser APIs, handed in: nothing here waits on Python, and node tests
// run it over fakes. Everything the app stores is named "sclab…", and only that is deleted: the origin can be shared
// (a Jupyter server's page, a host with other apps).
import { storedBytes } from './backend/pyodide/runtimeCache.ts';
import { fmtCount, fmtSize } from './nb.ts';

export const TROUBLE_TEXT = {
  title: 'Troubleshoot',
  clearEngine: 'Clear engine cache',
  clearEngineLine: 'Engine files download again on next start',
  resetState: 'Reset app state',
  resetStateLine: 'Fixes a stuck app · keeps your data',
  resetStateTitle: 'Reset app state?',
  resetStateConfirm: 'Resets preferences and view choices · keeps datasets, files, restore points, workflows, genomes, server tokens and engine cache',
  stepStops: 'The running step stops',
  datasetsClose: 'Open datasets close',
  resetData: 'Reset app data',
  resetDataLine: 'Deletes everything this site stores in this browser',
  resetDataTitle: 'Reset app data?',
  resetDataConfirm: "Deletes everything this site stores in this browser · can't be undone",
  alsoLost: 'Preferences · workflows · genomes · S3 connections · server tokens',
  serverKept: "Jupyter server files aren't touched · the kernel keeps running",
  reading: 'Reading sizes…',
  busy: 'Unavailable while a step runs · stop it or wait',
  failed: "Couldn't delete all browser data · close other tabs of the app, then Retry",
  nothing: 'Nothing stored',
  cancel: 'Cancel',
  retry: 'Retry',
  reload: 'Reload',
  datasets: 'Datasets',
  files: 'Files',
  restorePoints: 'Restore points',
  engineCache: 'Engine cache',
} as const;

/** The start of every name the app stores under (localStorage and sessionStorage keys). */
export const KEY_PREFIXES = ['sclab.', 'sclab-web.', 'sclab-web:'];
/** The start of every Cache Storage cache, OPFS entry and IndexedDB database the app makes. */
export const STORE_PREFIX = 'sclab';

/** Keys Reset app state keeps: what the user made or chose to have remembered, and this tab's tie to its kernel. */
export const KEPT_KEYS = [
  'sclab-web:kernel-connection', // "Remember on this device": server address and token
  'sclab.s3.buckets', // S3 connections
  'sclab.s3.recent',
  'sclab.s3.secrets', // remembered S3 keys
  'sclab-web.workflows', // saved workflows (the blob of earlier builds)
  'sclab-web.workflows.order',
  'sclab.genomes.v2', // the user's genomes
  'sclab.genomes.v1', // the same of earlier versions (registry format v1)
  'sclab.genomes.organisms',
  'sclab.geneShortcuts',
  'sclab.persistAsked', // not asked again (Firefox prompts)
  'sclab.device', // this browser's id in the sessions it saves (docs/contracts/sessions.md)
];
export const KEPT_PREFIXES = [
  'sclab-web.workflow:', // one key per saved workflow
  'sclab.viewer.views.', // pinned views
  'sclab-web:kernel:', // this tab's kernel id: a reload reattaches, its datasets stay
  'sclab.session.', // sessions where OPFS can't write (storage/sessionStore.ts); in OPFS Reset app state keeps them too
];

export const isAppKey = (k: string) => KEY_PREFIXES.some((p) => k.startsWith(p));
export const isKeptKey = (k: string) => KEPT_KEYS.includes(k) || KEPT_PREFIXES.some((p) => k.startsWith(p));

/** The folders of the app's OPFS storage whose sizes are listed (the worker's, storage/library.ts). */
export const OPFS_DIRS = { files: 'sclab-files', datasets: 'sclab-datasets', restore: 'sclab-restore-points', sessions: 'sclab-sessions' } as const;

/** The browser APIs used; null: this browser (or this page) has none. */
export interface TroubleEnv {
  caches: CacheStorage | null;
  /** navigator.storage.getDirectory */
  opfs: (() => Promise<FileSystemDirectoryHandle>) | null;
  idb: Pick<IDBFactory, 'deleteDatabase'> & Partial<Pick<IDBFactory, 'databases'>> | null;
  sw: Pick<ServiceWorkerContainer, 'getRegistrations'> | null;
  local: Storage | null;
  session: Storage | null;
  reload: () => void;
  /** between tries at a file still held by the stopped worker */
  wait: (ms: number) => Promise<void>;
}

function read<T>(get: () => T): T | null {
  try {
    return get() ?? null;
  } catch {
    return null; // blocked (private mode, opaque origin)
  }
}

export function browserEnv(): TroubleEnv {
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return {
    caches: read(() => (typeof caches === 'undefined' ? null : caches)),
    opfs: nav?.storage?.getDirectory ? () => nav.storage.getDirectory() : null,
    idb: read(() => (typeof indexedDB === 'undefined' ? null : indexedDB)),
    sw: read(() => nav?.serviceWorker ?? null),
    local: read(() => (typeof localStorage === 'undefined' ? null : localStorage)),
    session: read(() => (typeof sessionStorage === 'undefined' ? null : sessionStorage)),
    reload: () => location.reload(),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}

// ---------------------------------------------------------------- what is stored

/** Count and bytes of one kind of stored data. */
export interface Part {
  n: number;
  bytes: number;
}

export interface Stored {
  datasets: Part;
  files: Part;
  restore: Part;
  /** the sessions (sclab-sessions/<id>.json; docs/contracts/sessions.md) */
  sessions?: Part;
  /** the rest of the app's OPFS (kept columns of a start over) */
  other: number;
  /** the engine cache */
  cache: number;
}

type Entries = AsyncIterable<[string, FileSystemHandle]>;
const entries = (d: FileSystemDirectoryHandle) => (d as unknown as { entries(): Entries }).entries();

/** Every file under `dir` with its size (one that can't be read counts 0). */
async function walk(dir: FileSystemDirectoryHandle, out: { name: string; bytes: number }[] = []) {
  for await (const [name, h] of entries(dir)) {
    if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, out);
    else if (name !== '.probe') {
      const bytes = await (h as FileSystemFileHandle).getFile().then((f) => f.size, () => 0);
      out.push({ name, bytes });
    }
  }
  return out;
}

const total = (list: { bytes: number }[]) => list.reduce((a, f) => a + f.bytes, 0);

/** Files in the library's index (sclab-files/index.json); null when it can't be read. */
async function indexed(dir: FileSystemDirectoryHandle): Promise<number | null> {
  try {
    const ix = JSON.parse(await (await (await dir.getFileHandle('index.json')).getFile()).text()) as { files?: unknown[] };
    return Array.isArray(ix.files) ? ix.files.length : null;
  } catch {
    return null;
  }
}

export async function measureStored(env: Pick<TroubleEnv, 'opfs' | 'caches'>): Promise<Stored> {
  const out: Stored = { datasets: { n: 0, bytes: 0 }, files: { n: 0, bytes: 0 }, restore: { n: 0, bytes: 0 }, other: 0, cache: await storedBytes(env.caches) };
  try {
    const root = await env.opfs?.();
    if (!root) return out;
    for await (const [name, h] of entries(root)) {
      if (h.kind !== 'directory' || !name.startsWith(STORE_PREFIX)) continue;
      const dir = h as FileSystemDirectoryHandle;
      const files = await walk(dir);
      if (name === OPFS_DIRS.files) {
        const data = files.filter((f) => f.name !== 'index.json');
        out.files = { n: (await indexed(dir)) ?? data.length, bytes: total(data) };
      } else if (name === OPFS_DIRS.datasets || name === OPFS_DIRS.restore) {
        const data = files.filter((f) => f.name.endsWith('.h5ad'));
        out[name === OPFS_DIRS.datasets ? 'datasets' : 'restore'] = { n: data.length, bytes: total(data) };
      } else if (name === OPFS_DIRS.sessions) {
        const data = files.filter((f) => f.name.endsWith('.json'));
        out.sessions = { n: data.length, bytes: total(data) };
      } else out.other += total(files);
    }
  } catch {
    /* storage gone or not allowed: what was counted */
  }
  return out;
}

/** "3 datasets · 12 files · 1.2 GB": what Reset app data deletes. `open`: datasets this page holds in the browser
 *  (some have no stored copy). */
export function lostLine(s: Stored, open = 0): string {
  const datasets = Math.max(s.datasets.n, open);
  const bytes = s.datasets.bytes + s.files.bytes + s.restore.bytes + (s.sessions?.bytes ?? 0) + s.other + s.cache;
  const parts = [
    s.sessions?.n ? fmtCount(s.sessions.n, 'session') : '',
    datasets ? fmtCount(datasets, 'dataset') : '',
    s.files.n ? fmtCount(s.files.n, 'file') : '',
    s.restore.n ? fmtCount(s.restore.n, 'restore point') : '',
    bytes ? fmtSize(bytes) : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : TROUBLE_TEXT.nothing;
}

/** The confirm's rows under that line: name and size, those that hold something. */
export function lostRows(s: Stored): [string, string][] {
  const rows: [string, number][] = [
    [TROUBLE_TEXT.datasets, s.datasets.bytes],
    [TROUBLE_TEXT.files, s.files.bytes],
    [TROUBLE_TEXT.restorePoints, s.restore.bytes],
    [TROUBLE_TEXT.engineCache, s.cache],
  ];
  return rows.filter(([, b]) => b > 0).map(([name, b]) => [name, fmtSize(b)]);
}

// ---------------------------------------------------------------- the resets

/** The app's service worker (public/coi-serviceworker.min.js, the isolation headers): every registration of it. */
export async function unregisterWorkers(sw: TroubleEnv['sw']): Promise<void> {
  if (!sw) return;
  for (const r of await sw.getRegistrations()) {
    const url = (r.active ?? r.waiting ?? r.installing)?.scriptURL ?? '';
    if (url.split(/[?#]/)[0].endsWith('/coi-serviceworker.min.js')) await r.unregister();
  }
}

/** Remove the app's keys from a Storage; `keep`: but those Reset app state keeps. */
export function clearKeys(s: Storage | null, keep: boolean): void {
  if (!s) return;
  const keys: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k !== null && isAppKey(k) && !(keep && isKeptKey(k))) keys.push(k);
  }
  for (const k of keys) s.removeItem(k);
}

/** Run every step even when one fails; the names of those that failed. */
async function attempt(steps: [string, () => unknown][]): Promise<string[]> {
  const failed: string[] = [];
  for (const [name, run] of steps) {
    try {
      await run();
    } catch {
      failed.push(name);
    }
  }
  return failed;
}

/** Reset app state: the service worker and the preference keys go; data, engine cache and remembered tokens stay.
 *  Then a reload, whatever failed. */
export async function resetState(env: TroubleEnv): Promise<void> {
  await attempt([
    ['serviceWorker', () => unregisterWorkers(env.sw)],
    ['localStorage', () => clearKeys(env.local, true)],
    ['sessionStorage', () => clearKeys(env.session, true)],
  ]);
  env.reload();
}

const RETRIES = 5;

async function clearOpfs(env: TroubleEnv) {
  if (!env.opfs) return;
  const root = await env.opfs();
  const names: string[] = [];
  for await (const [name] of entries(root)) if (name.startsWith(STORE_PREFIX)) names.push(name);
  let failed: unknown = null;
  for (const name of names) {
    // a file the stopped worker held is released a moment after it stops
    for (let i = 1; ; i++) {
      try {
        await root.removeEntry(name, { recursive: true });
        break;
      } catch (e) {
        if ((e as Error)?.name === 'NotFoundError') break;
        if (i >= RETRIES) {
          failed = e;
          break;
        }
        await env.wait(200);
      }
    }
  }
  if (failed) throw failed;
}

async function clearCaches(cs: CacheStorage | null) {
  if (!cs) return;
  for (const name of await cs.keys()) if (name.startsWith(STORE_PREFIX)) await cs.delete(name);
}

async function clearDatabases(idb: TroubleEnv['idb']) {
  if (!idb?.databases) return;
  for (const { name } of await idb.databases()) {
    if (!name?.startsWith(STORE_PREFIX)) continue;
    await new Promise<void>((resolve, reject) => {
      const req = idb.deleteDatabase(name);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('blocked'));
    });
  }
}

/** Reset app data: everything the app stored in this browser. The caller stops Python first (it holds OPFS files).
 *  Resolves what could not be deleted; the page reloads only when nothing is left. */
export async function wipeData(env: TroubleEnv): Promise<string[]> {
  const failed = await attempt([
    ['OPFS', () => clearOpfs(env)],
    ['caches', () => clearCaches(env.caches)],
    ['indexedDB', () => clearDatabases(env.idb)],
    ['serviceWorker', () => unregisterWorkers(env.sw)],
    ['localStorage', () => clearKeys(env.local, false)],
    ['sessionStorage', () => clearKeys(env.session, false)],
  ]);
  if (!failed.length) env.reload();
  return failed;
}
