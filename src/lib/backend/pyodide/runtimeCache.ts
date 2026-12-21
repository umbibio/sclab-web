// Cache Storage for the Python runtime (public/pyodide/): a reload, or a new release on another URL, reads the runtime
// and the wheels from this device instead of downloading them again. Sits under the worker's fetch; no service worker.
//
// Keys are content identities, not URLs, so every release URL (…/tag/pages-v<ver>/pyodide/) shares them:
//   a file in the lock (wheels)          <file_name>@sha256-<hex>   (the lock's sha256; Pyodide fetches with integrity)
//   a file in manifest.files             <name>@sha256-<hex>        (runtime files and the lock, when the build lists them)
//   pyodide.asm.wasm, python_stdlib.zip  <name>@pyodide-<version>   (older bundles without manifest.files)
//   sclab-lock.json                      <name>@<pyodide>+<sclab>+<built>
// Anything else (manifest.json, unknown files) goes to the network. A stored file was checked against its sha256 (by
// fetch's integrity, or hashed here), so a changed file gets a new key and is never served stale. After a boot, evict()
// drops the entries the current manifest and lock don't reference. No Cache Storage (private windows), or a failed
// write (quota): the network, silently. Plain TS without DOM types beyond fetch/Cache, so it runs in node tests.

/** Bump when the key scheme or the stored format changes: other caches with the prefix are deleted. */
export const CACHE_PREFIX = 'sclab-runtime-';
export const CACHE_NAME = `${CACHE_PREFIX}v1`;
/** Path the keys live under (same origin; never requested from the network). */
const KEY_PATH = '/__sclab-runtime-cache__/';
/** Header of a stored response: its byte count (the boot plan sums them without reading bodies). */
const BYTES = 'x-sclab-bytes';
/** Runtime files whose content is fixed by the Pyodide version (keyed by it when the manifest has no hashes). */
const PYODIDE_FILES = new Set(['pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide.asm.mjs', 'pyodide.mjs']);
export const LOCK_FILE = 'sclab-lock.json';

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface BundleManifest {
  pyodide: string;
  sclab: string;
  built?: string;
  total_bytes: number;
  packages: string[];
  /** Runtime files and the lock: size and sha256 (builds since 0.1.0-dev.19). */
  files?: Record<string, { bytes: number; sha256: string }>;
}

export interface BundleLock {
  packages: Record<string, { name: string; file_name: string; sha256?: string; depends?: string[] }>;
}

export interface CacheDeps {
  /** globalThis.caches, or null/undefined when the browser has none */
  caches?: CacheStorage | null;
  /** the fetch underneath (the network) */
  fetch: FetchFn;
  /** crypto.subtle, to check a file that came without fetch integrity */
  subtle?: SubtleCrypto | null;
  /** the origin the keys are made under */
  origin: string;
}

const canon = (s: string) => s.toLowerCase().replace(/[-_.]+/g, '-');

const hexToB64 = (hex: string) => btoa(String.fromCharCode(...(hex.match(/../g) ?? []).map((h) => parseInt(h, 16))));
const b64ToHex = (b64: string) =>
  Array.from(atob(b64), (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');

/** The sha256 (hex) an `integrity` option asks for, if any. */
function integrityHex(integrity: string | undefined): string | null {
  const m = integrity?.match(/sha256-([A-Za-z0-9+/=]+)/);
  try {
    return m ? b64ToHex(m[1]) : null;
  } catch {
    return null;
  }
}

/** The wheels loadPackage(names) fetches: the names and their dependencies, through the lock. */
export function bootWheels(lock: BundleLock, names: string[]): string[] {
  const byName = new Map<string, string>();
  for (const [k, p] of Object.entries(lock.packages)) {
    byName.set(canon(k), k);
    byName.set(canon(p.name), k);
  }
  const seen = new Set<string>();
  const visit = (n: string) => {
    const key = byName.get(canon(n));
    if (!key || seen.has(key)) return;
    seen.add(key);
    for (const d of lock.packages[key].depends ?? []) visit(d);
  };
  names.forEach(visit);
  return [...seen].map((k) => lock.packages[k].file_name);
}

export class RuntimeCache {
  /** Responses served from the cache (the boot screen counts their bytes apart from downloads). */
  readonly fromCache = new WeakSet<Response>();
  private manifest: BundleManifest | null = null;
  /** file name -> sha256 (hex), from the lock */
  private hashes = new Map<string, string>();
  private cache: Promise<Cache | null> | null = null;
  /** no more writes after one failed (quota) */
  private writable = true;
  private stores = new Set<Promise<void>>();
  /** absolute URLs of the folders bundle files come from (bases.ts), each ending in '/' */
  readonly bases: readonly string[];
  private readonly deps: CacheDeps;

  constructor(bases: string | readonly string[], deps: CacheDeps) {
    this.bases = typeof bases === 'string' ? [bases] : [...new Set(bases)];
    this.deps = deps;
  }

  setManifest(m: BundleManifest) {
    this.manifest = m;
  }

  setLock(lock: BundleLock) {
    this.hashes.clear();
    for (const p of Object.values(lock.packages)) if (p.sha256) this.hashes.set(p.file_name, p.sha256.toLowerCase());
  }

  /** The bundle file a URL names ('' when it is not directly under a bundle folder). The keys name the content, not
   *  the folder: the same file from another address is the same entry. */
  fileOf(url: string): string {
    for (const base of this.bases) {
      if (!url.startsWith(base)) continue;
      const rest = url.slice(base.length).split(/[?#]/)[0];
      if (rest && !rest.includes('/')) return decodeURIComponent(rest);
    }
    return '';
  }

  /** The expected sha256 (hex) of a bundle file, if known. */
  private sha(name: string): string | null {
    return this.hashes.get(name) ?? this.manifest?.files?.[name]?.sha256?.toLowerCase() ?? null;
  }

  /** The content identity of a bundle file, or null when it is not cached. */
  identity(name: string): string | null {
    if (!name || name === 'manifest.json') return null;
    const sha = this.sha(name);
    if (sha) return `${name}@sha256-${sha}`;
    const m = this.manifest;
    if (!m) return null;
    if (PYODIDE_FILES.has(name)) return `${name}@pyodide-${m.pyodide}`;
    if (name === LOCK_FILE) return `${name}@${m.pyodide}+${m.sclab}+${m.built ?? ''}`;
    return null;
  }

  private keyOf(identity: string): string {
    return `${this.deps.origin}${KEY_PATH}${encodeURIComponent(identity)}`;
  }

  private open(): Promise<Cache | null> {
    if (!this.cache) {
      const cs = this.deps.caches;
      this.cache = cs ? cs.open(CACHE_NAME).catch(() => null) : Promise.resolve(null);
    }
    return this.cache;
  }

  /** The cached response for a bundle file, or null. */
  private async match(identity: string): Promise<Response | null> {
    const cache = await this.open();
    if (!cache) return null;
    try {
      return (await cache.match(this.keyOf(identity))) ?? null;
    } catch {
      return null;
    }
  }

  /** fetch for the bundle: a cached file from the cache, a cacheable one from the network and stored. */
  fetch: FetchFn = async (input, init) => {
    const net = this.deps.fetch;
    const req = typeof input === 'object' && !(input instanceof URL) ? input : null;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? req?.method ?? 'GET').toUpperCase();
    const mode = init?.cache ?? req?.cache;
    const name = method === 'GET' && mode !== 'no-store' && mode !== 'reload' && mode !== 'no-cache' ? this.fileOf(url) : '';
    const id = name ? this.identity(name) : null;
    if (!id) return net(input, init);
    const hit = await this.match(id);
    if (hit) {
      this.fromCache.add(hit);
      return hit;
    }
    const res = await net(input, init);
    if (res.status !== 200 || !res.body || !this.writable || !(await this.open())) return res;
    // fetch checked the bytes when it was given the sha256 this key names; otherwise they are hashed here
    const sha = this.sha(name);
    const checked = !sha || integrityHex(init?.integrity ?? req?.integrity) === sha;
    const [mine, theirs] = res.body.tee();
    this.track(this.store(id, mine, res.headers.get('content-type'), checked ? null : sha));
    return new Response(theirs, { status: res.status, statusText: res.statusText, headers: res.headers });
  };

  private track(p: Promise<void>) {
    this.stores.add(p);
    void p.finally(() => this.stores.delete(p));
  }

  private async store(id: string, body: ReadableStream<Uint8Array>, type: string | null, sha: string | null) {
    let bytes: Uint8Array<ArrayBuffer>;
    try {
      bytes = new Uint8Array(await new Response(body).arrayBuffer());
      if (sha) {
        const subtle = this.deps.subtle;
        if (!subtle) return;
        const got = Array.from(new Uint8Array(await subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
        if (got !== sha) return; // not the file the lock names: used once, never stored
      }
    } catch {
      return; // the download was cancelled or failed
    }
    const cache = await this.open();
    if (!cache || !this.writable) return;
    const headers: Record<string, string> = { [BYTES]: String(bytes.byteLength) };
    if (type) headers['content-type'] = type;
    try {
      await cache.put(this.keyOf(id), new Response(bytes, { status: 200, headers }));
    } catch {
      // quota, or storage gone: no more writes this session; the next boot downloads what is missing
      this.writable = false;
    }
  }

  /** Writes still running (tests; evict waits for them). */
  async settled(): Promise<void> {
    while (this.stores.size) await Promise.all([...this.stores]);
  }

  /** Bytes of `names` already stored, and how many of them are not. */
  async plan(names: string[]): Promise<{ cached: number; missing: number }> {
    let cached = 0;
    let missing = 0;
    for (const name of names) {
      const id = this.identity(name);
      const hit = id ? await this.match(id) : null;
      if (!hit) {
        missing++;
        continue;
      }
      cached += Number(hit.headers.get(BYTES)) || 0;
      await hit.body?.cancel().catch(() => {});
    }
    return { cached, missing };
  }

  /** After a successful boot: delete what the current manifest and lock no longer reference (every lock file stays,
   *  the optional features install from it later), and caches of older key schemes. Returns the entries deleted. */
  async evict(): Promise<number> {
    await this.settled();
    const cs = this.deps.caches;
    const cache = await this.open();
    if (!cs || !cache) return 0;
    let n = 0;
    try {
      for (const name of await cs.keys()) if (name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME && (await cs.delete(name))) n++;
      const keep = new Set<string>();
      const names = [...this.hashes.keys(), ...PYODIDE_FILES, LOCK_FILE, ...Object.keys(this.manifest?.files ?? {})];
      for (const f of names) {
        const id = this.identity(f);
        if (id) keep.add(this.keyOf(id));
      }
      for (const req of await cache.keys()) if (!keep.has(req.url) && (await cache.delete(req))) n++;
    } catch {
      /* the next boot tries again */
    }
    return n;
  }
}

/** Bytes the runtime cache holds on this device (Settings → Storage): every entry of every cache with the prefix, its
 *  stored byte count (else its body's size). 0 without Cache Storage or when it can't be read. */
export async function storedBytes(cs: CacheStorage | null | undefined): Promise<number> {
  if (!cs) return 0;
  let total = 0;
  try {
    for (const name of await cs.keys()) {
      if (!name.startsWith(CACHE_PREFIX)) continue;
      const cache = await cs.open(name);
      for (const req of await cache.keys()) {
        const res = await cache.match(req);
        if (!res) continue;
        const n = Number(res.headers.get(BYTES));
        if (n > 0) {
          total += n;
          await res.body?.cancel().catch(() => {});
        } else total += (await res.arrayBuffer()).byteLength;
      }
    }
  } catch {
    /* storage gone or not allowed: what was counted */
  }
  return total;
}

/** Deletes the runtime cache (every cache with the prefix): the next start downloads the runtime again. The runtime
 *  already running is in memory and keeps working. */
export async function clearStored(cs: CacheStorage | null | undefined): Promise<void> {
  if (!cs) return;
  for (const name of await cs.keys()) if (name.startsWith(CACHE_PREFIX)) await cs.delete(name);
}

/** The integrity option for a sha256 in hex (tests). */
export const integrityOf = (hex: string) => `sha256-${hexToB64(hex)}`;
