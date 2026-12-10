// Tests of the runtime cache (src/lib/backend/pyodide/runtimeCache.ts) on a synthetic bundle, with a fake Cache
// Storage and a fake network: first load (network, stored), reload (no network for cached files), a new release on
// another URL reusing unchanged wheels and refetching changed ones (a new name, or the same name with a new sha256),
// a Pyodide upgrade (runtime files keyed by manifest sha256), eviction, hash checks, and no Cache Storage / a failed
// open / a full quota. Then the boot screen's download texts for the three cases (bundled with Vite: runes), and
// Settings → Storage's "Python runtime" block (its size, status, Clear) on a fake Cache Storage.
//
//   node scripts/test-runtime-cache.mjs
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { RuntimeCache, bootWheels, integrityOf, storedBytes, clearStored, CACHE_NAME, LOCK_FILE } = await import(pathToFileURL(join(root, 'src/lib/backend/pyodide/runtimeCache.ts')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);

// ---------------------------------------------------------------- fakes

class FakeCache {
  entries = new Map(); // url -> { bytes, headers }
  constructor(storage) {
    this.storage = storage;
  }
  async match(req) {
    const url = typeof req === 'string' ? req : req.url;
    const e = this.entries.get(url);
    return e ? new Response(e.bytes.slice(), { status: 200, headers: e.headers }) : undefined;
  }
  async put(req, res) {
    const url = typeof req === 'string' ? req : req.url;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (this.storage.quota != null && this.storage.used() + bytes.byteLength > this.storage.quota) {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    }
    this.entries.set(url, { bytes, headers: Object.fromEntries(res.headers) });
    this.storage.puts++;
  }
  async keys() {
    return [...this.entries.keys()].map((u) => new Request(u));
  }
  async delete(req) {
    return this.entries.delete(typeof req === 'string' ? req : req.url);
  }
}

class FakeCacheStorage {
  caches = new Map();
  puts = 0;
  quota = null;
  failOpen = false;
  used() {
    let s = 0;
    for (const c of this.caches.values()) for (const e of c.entries.values()) s += e.bytes.byteLength;
    return s;
  }
  async open(name) {
    if (this.failOpen) throw new DOMException('The operation is insecure.', 'SecurityError');
    if (!this.caches.has(name)) this.caches.set(name, new FakeCache(this));
    return this.caches.get(name);
  }
  async keys() {
    return [...this.caches.keys()];
  }
  async delete(name) {
    return this.caches.delete(name);
  }
}

const sha = (b) => createHash('sha256').update(b).digest('hex');
const bytesOf = (s, size = 3000) => new TextEncoder().encode(s.repeat(Math.ceil(size / s.length)).slice(0, size));

/** A server: path -> bytes; counts GETs per path; honours fetch's integrity like a browser. */
class FakeNet {
  files = new Map();
  hits = new Map();
  /** path -> bytes served instead (a server whose file doesn't match the lock) */
  wrong = new Map();
  put(url, bytes, type = 'application/octet-stream') {
    this.files.set(url, { bytes, type });
  }
  count(url) {
    return this.hits.get(url) ?? 0;
  }
  total() {
    return [...this.hits.values()].reduce((a, b) => a + b, 0);
  }
  reset() {
    this.hits.clear();
  }
  fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    this.hits.set(url, this.count(url) + 1);
    const f = this.files.get(url);
    if (!f) return new Response('not found', { status: 404 });
    const bytes = this.wrong.get(url) ?? f.bytes;
    const want = init?.integrity?.match(/sha256-(.+)/)?.[1];
    if (want && createHash('sha256').update(bytes).digest('base64') !== want) throw new TypeError('Failed to fetch (integrity)');
    return new Response(bytes.slice(), { status: 200, headers: { 'content-type': f.type, 'content-length': String(bytes.byteLength) } });
  };
}

// ---------------------------------------------------------------- a synthetic bundle per release

const ORIGIN = 'https://pages.test';
const wheel = (name, version, salt = '') => ({ name, version, file: `${name}-${version}-py3-none-any.whl`, bytes: bytesOf(`${name}${version}${salt}|`) });

/** Publish a release under `base`: runtime files, wheels, lock and manifest. */
function release(net, base, { pyodide, built, wheels, deps, files = false, wasmSalt = '' }) {
  const wasm = bytesOf(`wasm${pyodide}${wasmSalt}|`, 9000);
  const stdlib = bytesOf(`stdlib${pyodide}|`, 5000);
  const mjs = bytesOf(`mjs${pyodide}|`, 500);
  net.put(base + 'pyodide.asm.wasm', wasm, 'application/wasm');
  net.put(base + 'python_stdlib.zip', stdlib, 'application/zip');
  net.put(base + 'pyodide.mjs', mjs, 'text/javascript');
  const packages = {};
  for (const w of wheels) {
    net.put(base + w.file, w.bytes);
    packages[w.name] = { name: w.name, version: w.version, file_name: w.file, sha256: sha(w.bytes), depends: deps[w.name] ?? [] };
  }
  const lockBytes = new TextEncoder().encode(JSON.stringify({ info: {}, packages }));
  net.put(base + LOCK_FILE, lockBytes, 'application/json');
  const runtimeBytes = wasm.byteLength + stdlib.byteLength + mjs.byteLength + lockBytes.byteLength;
  const manifest = {
    pyodide,
    sclab: '0.5.0',
    built,
    packages: ['sclab'],
    total_bytes: runtimeBytes + wheels.filter((w) => w.name !== 'opt').reduce((s, w) => s + w.bytes.byteLength, 0),
    ...(files && {
      files: Object.fromEntries(
        [['pyodide.asm.wasm', wasm], ['python_stdlib.zip', stdlib], ['pyodide.mjs', mjs], [LOCK_FILE, lockBytes]].map(([f, b]) => [f, { bytes: b.byteLength, sha256: sha(b) }]),
      ),
    }),
  };
  net.put(base + 'manifest.json', new TextEncoder().encode(JSON.stringify(manifest)), 'application/json');
  return { wasm, stdlib, wheels };
}

const subtle = globalThis.crypto.subtle;
const newCache = (base, net, caches, opts = {}) => new RuntimeCache(base, { caches, fetch: net.fetch, subtle: 'subtle' in opts ? opts.subtle : subtle, origin: ORIGIN });

/** What the worker does at boot: manifest (no-cache), lock, plan, then Pyodide's fetches (URL objects; wheels with
 *  integrity). Returns the plan, bytes per file, and how many responses came from the cache. */
async function boot(rc, base, { integrity = true } = {}) {
  const manifest = await (await rc.fetch(base + 'manifest.json', { cache: 'no-cache' })).json();
  rc.setManifest(manifest);
  const lock = await (await rc.fetch(base + LOCK_FILE)).json();
  rc.setLock(lock);
  const wheels = bootWheels(lock, manifest.packages);
  const plan = await rc.plan(['pyodide.asm.wasm', 'python_stdlib.zip', ...wheels]);
  const got = {};
  let local = 0;
  const types = {};
  for (const f of ['pyodide.asm.wasm', 'python_stdlib.zip', ...wheels]) {
    const p = Object.values(lock.packages).find((x) => x.file_name === f);
    const res = await rc.fetch(new URL(base + f), p && integrity ? { integrity: integrityOf(p.sha256) } : {});
    if (rc.fromCache.has(res)) local++;
    types[f] = res.headers.get('content-type');
    got[f] = new Uint8Array(await res.arrayBuffer());
  }
  await rc.settled();
  return { plan, got, local, types, wheels, lock, manifest };
}

const same = (a, b) => a.byteLength === b.byteLength && a.every((x, i) => x === b[i]);

// ---------------------------------------------------------------- bootWheels

{
  const lock = {
    packages: {
      sclab: { name: 'sclab', file_name: 's.whl', depends: ['Typing_Extensions', 'numpy'] },
      'typing-extensions': { name: 'typing_extensions', file_name: 't.whl' },
      numpy: { name: 'numpy', file_name: 'n.whl', depends: ['sclab'] },
      opt: { name: 'opt', file_name: 'o.whl' },
    },
  };
  eq(bootWheels(lock, ['sclab']).sort(), ['n.whl', 's.whl', 't.whl'], 'bootWheels: closure through canonical names, cycles once, optional left out');
}

// ---------------------------------------------------------------- R1: first load, reload

const net = new FakeNet();
const caches = new FakeCacheStorage();
await caches.open('sclab-runtime-v0'); // an older key scheme
await caches.open('someone-else'); // not ours
const base1 = `${ORIGIN}/u/r/tag/pages-v1/pyodide/`;
const A = wheel('numpy', '2.0');
const B = wheel('pandas', '3.0');
const S = wheel('sclab', '0.5.0');
const O = wheel('opt', '1.0');
const deps = { sclab: ['numpy', 'pandas'], pandas: ['numpy'] };
const r1 = release(net, base1, { pyodide: '314.0.7', built: 't1', wheels: [A, B, S, O], deps });

{
  const rc = newCache(base1, net, caches);
  const b = await boot(rc, base1);
  eq(b.plan, { cached: 0, missing: 5 }, 'first load: nothing cached');
  eq(b.local, 0, 'first load: every file from the network');
  ok(same(b.got['pyodide.asm.wasm'], r1.wasm) && same(b.got[S.file], S.bytes), 'first load: bytes as served');
  eq(b.types['pyodide.asm.wasm'], 'application/wasm', 'first load: content-type kept (instantiateStreaming)');
  eq(net.count(base1 + 'manifest.json'), 1, 'manifest from the network');
  eq(caches.puts, 6, 'first load: lock, wasm, stdlib and 3 wheels stored');
  ok(!net.count(base1 + O.file), 'optional wheel not fetched at boot');
}

{
  net.reset();
  const rc = newCache(base1, net, caches);
  const b = await boot(rc, base1);
  eq(b.plan.missing, 0, 'reload: all boot files cached');
  eq(b.plan.cached, r1.wasm.byteLength + r1.stdlib.byteLength + A.bytes.byteLength + B.bytes.byteLength + S.bytes.byteLength, 'reload: plan sums cached bytes');
  eq(b.local, 5, 'reload: every runtime file from the cache');
  eq([...net.hits.keys()], [base1 + 'manifest.json'], 'reload: the network sees only manifest.json');
  eq(b.types['pyodide.asm.wasm'], 'application/wasm', 'reload: cached wasm keeps application/wasm');
  ok(same(b.got['pyodide.asm.wasm'], r1.wasm) && same(b.got[B.file], B.bytes), 'reload: cached bytes are the files');
  // an optional feature later: fetched once, then cached
  await rc.fetch(base1 + O.file, { integrity: integrityOf(sha(O.bytes)) }).then((r) => r.arrayBuffer());
  await rc.settled();
  eq(net.count(base1 + O.file), 1, 'optional install: from the network once');
  const again = await rc.fetch(base1 + O.file);
  ok(rc.fromCache.has(again), 'optional install: then from the cache');
  // not cacheable: other files, no-store, POST, outside the bundle
  net.reset();
  await rc.fetch(base1 + 'pyodide.asm.wasm', { cache: 'no-store' });
  await rc.fetch(base1 + 'pyodide.asm.wasm', { method: 'POST' });
  await rc.fetch(`${ORIGIN}/elsewhere/pyodide.asm.wasm`);
  await rc.fetch(base1 + 'unknown.bin');
  eq(net.total(), 4, 'no-store, POST, other folders and unknown files go to the network');
}

// ---------------------------------------------------------------- R2: a new release on another URL

const base2 = `${ORIGIN}/u/r/tag/pages-v2/pyodide/`;
const B2 = wheel('pandas', '3.1'); // a new version: a new file name
const S2 = wheel('sclab', '0.5.0', 'rebuilt'); // the same file name, new content (sha256)
release(net, base2, { pyodide: '314.0.7', built: 't2', wheels: [A, B2, S2, O], deps });
{
  net.reset();
  const rc = newCache(base2, net, caches);
  const b = await boot(rc, base2);
  eq(b.plan, { cached: r1.wasm.byteLength + r1.stdlib.byteLength + A.bytes.byteLength, missing: 2 }, 'new release: wasm, stdlib and the unchanged wheel are cached');
  eq(
    [...net.hits.keys()].map((u) => u.slice(base2.length)).sort(),
    ['manifest.json', LOCK_FILE, B2.file, S2.file].sort(),
    'new release: only the manifest, the new lock and the changed wheels are downloaded',
  );
  ok(same(b.got[S2.file], S2.bytes), 'same file name, new sha256: the new bytes, never the stale ones');
  eq(b.local, 3, 'new release: 3 files from the cache');

  // eviction after a successful boot
  const before = [...caches.caches.get(CACHE_NAME).entries.keys()].length;
  const gone = await rc.evict();
  const left = [...caches.caches.get(CACHE_NAME).entries.keys()].map((u) => decodeURIComponent(u.split('/').pop())).sort();
  eq(
    left,
    [`${A.file}@sha256-${sha(A.bytes)}`, `${B2.file}@sha256-${sha(B2.bytes)}`, `${O.file}@sha256-${sha(O.bytes)}`, `${S2.file}@sha256-${sha(S2.bytes)}`, `${LOCK_FILE}@314.0.7+0.5.0+t2`, 'pyodide.asm.wasm@pyodide-314.0.7', 'python_stdlib.zip@pyodide-314.0.7'].sort(),
    'evict: keeps what the current manifest and lock reference (the optional wheel too)',
  );
  eq(gone, before - left.length + 1, 'evict: the old lock, pandas 3.0, the old sclab, and the old cache scheme');
  eq([...caches.caches.keys()].sort(), [CACHE_NAME, 'someone-else'].sort(), 'evict: older sclab-runtime caches deleted, others left');

  // and a reload of the new release is network-free again
  net.reset();
  const b2 = await boot(newCache(base2, net, caches), base2);
  eq([b2.local, net.total()], [5, 1], 'new release reload: from the cache, only manifest.json on the network');
}

// ---------------------------------------------------------------- R3: a Pyodide upgrade, manifest with file hashes

const base3 = `${ORIGIN}/u/r/tag/pages-v3/pyodide/`;
const r3 = release(net, base3, { pyodide: '315.0.0', built: 't3', wheels: [A, B2, S2, O], deps, files: true });
{
  net.reset();
  const rc = newCache(base3, net, caches);
  const b = await boot(rc, base3);
  ok(same(b.got['pyodide.asm.wasm'], r3.wasm), 'pyodide upgrade: the new wasm');
  eq(net.count(base3 + 'pyodide.asm.wasm') + net.count(base3 + 'python_stdlib.zip'), 2, 'pyodide upgrade: runtime files downloaded');
  eq(b.local, 3, 'pyodide upgrade: unchanged wheels still from the cache');
  await rc.evict();
  const left = [...caches.caches.get(CACHE_NAME).entries.keys()].map((u) => decodeURIComponent(u.split('/').pop()));
  ok(left.includes(`pyodide.asm.wasm@sha256-${sha(r3.wasm)}`) && !left.some((k) => k.includes('pyodide-314')), 'pyodide upgrade: keyed by the manifest sha256; the old runtime evicted');
  net.reset();
  const b2 = await boot(newCache(base3, net, caches), base3);
  eq([b2.local, net.total()], [5, 1], 'pyodide upgrade reload: from the cache');
}

// ---------------------------------------------------------------- hash checks

{
  // a server whose file doesn't match the lock (no fetch integrity): served once, never stored
  const net4 = new FakeNet();
  const cs = new FakeCacheStorage();
  const base = `${ORIGIN}/v4/pyodide/`;
  release(net4, base, { pyodide: '314.0.7', built: 't4', wheels: [A, B, S], deps });
  net4.wrong.set(base + S.file, bytesOf('tampered|'));
  await boot(newCache(base, net4, cs), base, { integrity: false });
  net4.reset();
  net4.wrong.clear();
  const b = await boot(newCache(base, net4, cs), base, { integrity: false });
  eq(net4.count(base + S.file), 1, 'sha256 mismatch: not stored, fetched again next time');
  ok(same(b.got[S.file], S.bytes), 'sha256 mismatch: the right bytes once the server has them');
  eq(b.local, 4, 'hashed here when fetch had no integrity: the other wheels stored');

  // fetch integrity checked the bytes: stored without hashing here (no crypto.subtle)
  const net5 = new FakeNet();
  const cs5 = new FakeCacheStorage();
  release(net5, base, { pyodide: '314.0.7', built: 't5', wheels: [A, B, S], deps });
  await boot(newCache(base, net5, cs5, { subtle: null }), base);
  const keys = [...cs5.caches.get(CACHE_NAME).entries.keys()].map((u) => decodeURIComponent(u.split('/').pop()));
  ok(keys.includes(`${S.file}@sha256-${sha(S.bytes)}`), 'integrity-checked wheel stored without crypto.subtle');
  // without integrity and without subtle, a hashed key can't be checked: not stored
  const cs6 = new FakeCacheStorage();
  await boot(newCache(base, net5, cs6, { subtle: null }), base, { integrity: false });
  const keys6 = [...cs6.caches.get(CACHE_NAME).entries.keys()].map((u) => decodeURIComponent(u.split('/').pop()));
  ok(!keys6.some((k) => k.includes('.whl')) && keys6.includes('pyodide.asm.wasm@pyodide-314.0.7'), 'no integrity, no subtle: wheels not stored, version-keyed runtime is');
}

// ---------------------------------------------------------------- no Cache Storage, failed open, full quota

{
  const base = `${ORIGIN}/v6/pyodide/`;
  const netN = new FakeNet();
  const rel = release(netN, base, { pyodide: '314.0.7', built: 't6', wheels: [A, B, S], deps });

  const none = newCache(base, netN, null);
  const b = await boot(none, base);
  eq([b.local, b.plan], [0, { cached: 0, missing: 5 }], 'no Cache Storage: all from the network');
  ok(same(b.got['pyodide.asm.wasm'], rel.wasm), 'no Cache Storage: the bytes as served');
  eq(await none.evict(), 0, 'no Cache Storage: evict is a no-op');

  const blocked = new FakeCacheStorage();
  blocked.failOpen = true;
  netN.reset();
  const b2 = await boot(newCache(base, netN, blocked), base);
  eq([b2.local, netN.total()], [0, 7], 'caches.open fails (private window): the network, silently');

  const full = new FakeCacheStorage();
  full.quota = 12000; // the lock fits, then the wasm (9000) makes it overflow
  netN.reset();
  const b3 = await boot(newCache(base, netN, full), base);
  ok(same(b3.got[S.file], S.bytes) && same(b3.got['pyodide.asm.wasm'], rel.wasm), 'quota full: every file still served');
  const stored = full.caches.get(CACHE_NAME).entries.size;
  ok(stored >= 1 && stored < 6, `quota full: writes stop after the first failure (${stored} stored)`);
  netN.reset();
  const b4 = await boot(newCache(base, netN, full), base);
  eq(b4.local + (netN.total() - 1), 5, 'quota full: the next boot uses what was stored, downloads the rest');
}

// ---------------------------------------------------------------- boot screen texts

{
  const { build } = await import('vite');
  const { svelte } = await import('@sveltejs/vite-plugin-svelte');
  const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'runtime-cache-'));
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    plugins: [svelte()],
    resolve: { conditions: ['browser'] },
    build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/runtime-cache.entry.ts'), formats: ['es'], fileName: 'state' } },
  });
  globalThis.location = { protocol: 'http:', search: '?backend=mock' };
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const { runtime, stripModel, phaseRows, headline, phaseTitle, runtimeStore, storagePersist, packages, toasts } = await import(pathToFileURL(join(out, 'state.js')).href);
  const MB = 1e6; // decimal, as displayed
  const set = (download) => {
    runtime.status = 'booting';
    runtime.phases.isolation = { status: 'ok' };
    runtime.phases.download = { startedAt: Date.now(), ...download };
    runtime.phases.start = { status: 'todo' };
  };
  const row = () => phaseRows()[1];
  const titles = () => [stripModel().title, row().title, headline().subtitle];
  const fail = (download) => {
    set(download);
    runtime.status = 'failed';
    return [headline().subtitle, phaseTitle('download')];
  };
  const strip = () => {
    const s = stripModel();
    return { title: s.title, detail: s.detail, measure: s.measure ?? '', bar: s.bar };
  };

  set({ status: 'running', done: 0, total: 0, cached: 54 * MB });
  eq(strip(), { title: 'Reading the runtime', detail: 'From cache', measure: '', bar: 'ind' }, 'strip: all from cache');
  eq([row().detail, row().measure, row().bar], ['From cache · nothing to download', '', 'ind'], 'row: all from cache, running');
  eq(titles(), ['Reading the runtime', 'Loading the Python runtime', 'Loading the Python runtime'], 'titles: all from cache (strip, phase 2, headline)');
  set({ status: 'ok', done: 0, total: 0, cached: 54 * MB, endedAt: Date.now() });
  eq([row().detail, row().measure], ['From cache · nothing downloaded', 'from cache'], 'row: all from cache, done');

  set({ status: 'running', done: 0, total: 54 * MB });
  eq(row().detail, 'Later visits use the browser cache', 'row: first visit, running');
  eq(titles(), ['Downloading runtime', 'Downloading the Python runtime', 'Downloading the Python runtime'], 'titles: first visit, before any bytes');
  set({ status: 'running' });
  eq([row().title, headline().subtitle], ['Downloading the Python runtime', 'Downloading the Python runtime'], 'titles: before the worker reports the plan');
  set({ status: 'running', done: 38 * MB, total: 54 * MB, cached: 0 });
  eq(strip(), { title: 'Downloading runtime', detail: '38 of 54 MB · later visits use the browser cache', measure: '70%', bar: 'det' }, 'strip: first visit');
  set({ status: 'ok', done: 54 * MB, total: 54 * MB, cached: 0, endedAt: Date.now() });
  eq(row().detail, '54 MB downloaded', 'row: first visit, done');

  set({ status: 'running', done: 6 * MB, total: 12 * MB, cached: 42 * MB });
  eq(strip(), { title: 'Updating runtime', detail: '6 of 12 MB · 42 MB from cache', measure: '50%', bar: 'det' }, 'strip: new release, part from cache');
  eq(titles(), ['Updating runtime', 'Updating the Python runtime', 'Updating the Python runtime'], 'titles: new release (strip, phase 2, headline)');
  eq([row().detail, row().measure, row().bar], ['42 MB from cache', '6 of 12 MB', 'det'], 'row: new release, running');
  set({ status: 'ok', done: 12 * MB, total: 12 * MB, cached: 42 * MB, endedAt: Date.now() });
  eq(row().detail, '12 MB downloaded · 42 MB from cache', 'row: new release, done');
  set({ status: 'ok', done: 11173, total: 11173, cached: 53 * MB, endedAt: Date.now() });
  eq(row().detail, '11 KB downloaded · 53 MB from cache', 'row: new release with one small changed wheel, done');

  // a failure in phase 2 names the variant that was running
  eq(fail({ status: 'failed', done: 0, total: 0, cached: 54 * MB }), ['Phase 2 of 4 failed · Loading the Python runtime', 'Loading the Python runtime'], 'failure: all from cache');
  eq(fail({ status: 'failed', done: 6 * MB, total: 12 * MB, cached: 42 * MB }), ['Phase 2 of 4 failed · Updating the Python runtime', 'Updating the Python runtime'], 'failure: new release');
  eq(fail({ status: 'failed', done: 6 * MB, total: 54 * MB, cached: 0 }), ['Phase 2 of 4 failed · Downloading the Python runtime', 'Downloading the Python runtime'], 'failure: first visit');
  set({ status: 'ok', done: 6 * MB, total: 12 * MB, cached: 42 * MB, endedAt: Date.now() });
  runtime.phases.start = { status: 'failed' };
  runtime.status = 'failed';
  eq([headline().subtitle, phaseTitle('start')], ['Phase 3 of 4 failed · Starting Python and loading sclab', 'Starting Python and loading sclab'], 'failure: phase 3 title unchanged');

  // ---------------------------------------------------------------- Settings → Storage → Python runtime
  const cs = new FakeCacheStorage();
  runtimeStore.caches = () => cs;
  const put = async (cache, key, body, bytes) =>
    (await cs.open(cache)).put(`http://localhost/__sclab-runtime-cache__/${key}`, new Response(body, { headers: bytes == null ? {} : { 'x-sclab-bytes': String(bytes) } }));
  await put(CACHE_NAME, 'a.whl', 'x', 40 * MB); // the stored byte count, not the body, is read
  await put(CACHE_NAME, 'b.whl', 'y', 13 * MB);
  await put('sclab-runtime-v0', 'old.whl', new Uint8Array(MB), null); // an older scheme's cache, no count: its body's size
  await put('other-cache', 'x', new Uint8Array(5 * MB), 5 * MB); // not ours
  eq([await storedBytes(cs), await storedBytes(null)], [54 * MB, 0], 'storedBytes: every cache with the prefix (count header, else body size); 0 without Cache Storage');
  const view = () => ({ line: runtimeStore.line, status: runtimeStore.status, canClear: runtimeStore.canClear, title: runtimeStore.clearTitle });
  set({ status: 'ok', done: 0, total: 0, cached: 54 * MB, endedAt: Date.now() });
  runtime.status = 'ready';
  runtime.phases.start = { status: 'ok' };
  eq(view().line, '', 'not read yet: no line');
  await runtimeStore.refresh();
  storagePersist.persisted = true;
  eq(view(), { line: '54\u00a0MB on this device', status: { text: 'Kept on this device', kept: true }, canClear: true, title: '' }, 'kept: size, shield status, Clear');
  storagePersist.persisted = false;
  eq(view().status, { text: 'The browser can clear it when space runs low', kept: false }, 'persist() not granted: the browser may clear it');
  storagePersist.persisted = null;
  eq(view().status, { text: 'The browser can clear it when space runs low', kept: false }, 'persist() unknown (null): the same line');
  storagePersist.persisted = true;
  // a runtime download: the boot's, or a package install's
  set({ status: 'running', done: 6 * MB, total: 12 * MB, cached: 42 * MB });
  eq([view().canClear, view().title, view().status.text], [false, 'Wait for the download to finish', 'Kept on this device'], 'boot download running: Clear disabled, the reason; status shown');
  await runtimeStore.clear();
  eq([await storedBytes(cs), toasts.msgs.length], [54 * MB, 0], 'Clear during a download does nothing');
  set({ status: 'ok', done: 12 * MB, total: 12 * MB, cached: 42 * MB, endedAt: Date.now() });
  runtime.status = 'ready';
  runtime.phases.start = { status: 'ok' };
  runtime.phases.ready = { status: 'ok' };
  const inst = packages.install('pydeseq2').catch((e) => e);
  eq([packages.installing, view().canClear, view().title], [true, false, 'Wait for the download to finish'], 'a package install running: Clear disabled');
  await inst;
  eq([packages.installing, view().canClear], [false, true], 'install done: Clear enabled again');
  // Clear
  await runtimeStore.clear();
  eq(toasts.msgs.at(-1)?.text, 'Runtime cache cleared · next start downloads 54\u00a0MB', 'Clear: the toast with the size');
  eq(view(), { line: 'Nothing stored', status: null, canClear: false, title: '' }, 'after Clear: Nothing stored, no status, Clear disabled');
  eq([await cs.keys(), await storedBytes(cs)], [['other-cache'], 0], 'Clear deletes every runtime cache, nothing else');
  await clearStored(null);
  // a small cache shows its own unit
  await put(CACHE_NAME, 'lock.json', 'z', 11173);
  await runtimeStore.refresh();
  eq(view().line, '11\u00a0KB on this device', 'a small cache: KB');
}

console.log(`test-runtime-cache: ${n} checks passed`);
process.exit(0);
