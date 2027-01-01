/// <reference lib="webworker" />
// Pyodide Web Worker. Boots the self-hosted runtime (public/pyodide/, built by
// scripts/build-pyodide.mjs), installs the locked package set, imports sclab and serves
// requests by calling sclab_web.rpc.dispatch. Messages: see WireToWorker / WireFromWorker.
import type {
  BackendErrorInfo,
  BackendEvent,
  DatasetSource,
  EnvInfo,
  ParamsOf,
  S3Target,
  MemoryReport,
  SnapshotInfo,
  SnapshotStatus,
  StagedFile,
  WireFromWorker,
  WireToWorker,
} from '../protocol';
import { objectUrl } from '../../storage/s3';
import { receivedProblem } from '../../storage/hdf5Header';
import { installSigner, type S3Auth } from '../../storage/s3auth';
import { blobToMemfs as blobToMemfsOf, memfsSource as memfsSourceOf, walkFiles as walkFilesOf, type MemFS } from '../../storage/memfs';
import { discard, prune, uploadObject, uploadTree, UploadError, type ByteSource, type MultipartState, type TreeState } from '../../storage/s3upload';
import { ENGINE_FILES, runtimeBases } from './bases';
import { bootWheels, LOCK_FILE, RuntimeCache, type BundleLock, type BundleManifest } from './runtimeCache';
import { FileLibrary, LibraryError, opfsDir } from '../../storage/library';
import { annotateRecord, copyStem, makeRecord, removeRecord, writeRecord, type CopyMeta } from '../../storage/copies';
import { folderError, StorageRoot, type Place } from '../../storage/place';
import { annotateFolderCopy, blobSource, deleteFolderCopy, folderCopyFile, isRestoreName, isStartOverName, scanFolder, touchFolderRecord, writeFolderCopy, writeStream } from '../../storage/folderCopies';
import { PyQueue, warmUp } from './warmup';
import { mapRefs, pyodidePath, PYODIDE_FILES, refsIn, type FileKind } from '../../files';
import { LINK_GET, LINK_MAX_BYTES, LinkRedirectError, PUBLIC_GET, linkDownloadError } from '../../urlArgs';
import { installLinkFetch, linkBase } from './linkFetch';
import { capBody, installGuard, RefusedError, stageGuard, TooLargeError, type Guard, type ViewerStage } from '../../viewer/fetchGuard';
import { H5AD_MAX_BYTES } from '../../viewer/limits';
import { shownAddress } from '../../viewer/signed';

declare const self: DedicatedWorkerGlobalScope;

// Requests to credentialed S3 buckets are presigned here, under every fetch of the worker: the h5ad and mtx downloads,
// tables, uploads, and Python's own (sclab's FetchStore reads a Zarr through pyfetch, which calls this fetch). Installed
// before Pyodide loads, since pyodide.http keeps the fetch it finds when first imported. Python never sees a credential:
// it asks for plain object URLs.
let s3Auths: S3Auth[] = [];
installSigner(self, () => s3Auths);
// The viewer tier's datasets by address: a redirect only from a listed host, no cookies or referrer, a cap per response
// (viewer/fetchGuard.ts).
// Registered by dataset.stage (a source sent with `viewer`); empty in the app.
let guards: Guard[] = [];
installGuard(self, () => guards);
// A link's datasets (`?open`, a source sent `linked`): no cookies, referrer or redirect (but a listed host's,
// urlArgs REDIRECT_HOSTS) for anything sent to their addresses' origins (a bucket's listing at its root too), Python's Zarr reads included; this app's own origin exempt
// (linkFetch.ts). Kept for the page's life: a Zarr opened earlier reads on.
const linkBases: string[] = [];
installLinkFetch(self, () => linkBases);

/* eslint-disable @typescript-eslint/no-explicit-any */
type Pyodide = any;

const PY_FILES = import.meta.glob('../../../py/sclab_web/*.py', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

let py: Pyodide = null;
let interrupt: Uint8Array | null = null;
let current: number | null = null; // request id whose logs we're collecting
/** Python runs one task at a time: requests, and between them the warm-up after boot (warmup.ts). */
const queue = new PyQueue();
let bootPhase: 'download' | 'start' = 'download';

const post = (m: WireFromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer);
const emit = (event: BackendEvent, id: number | null = current) => post({ kind: 'event', id, event });
const WASM_LIMIT = 4 * 2 ** 30;
/** Bytes in use now: the program break minus the free bytes malloc holds (dlmalloc's mallinfo, returned through a
 *  pointer on wasm32). The wasm memory size (`used`) never shrinks, so after a step's peak it overstates what the
 *  data takes; sclab's estimates are extra memory above this. null if the build doesn't export mallinfo. */
function liveBytes(): number | null {
  const m = py?._module;
  if (!m?._mallinfo || !m._sbrk || !m._malloc) return null;
  const p = m._malloc(64);
  if (!p) return null;
  try {
    m._mallinfo(p);
    const fordblks = new Uint32Array(m.HEAPU8.buffer, p, 10)[8]; // struct mallinfo: arena, ordblks, ..., uordblks, fordblks, keepcost
    const brk = m._sbrk(0) >>> 0;
    const live = brk - fordblks;
    return live > 0 && live <= m.HEAPU8.buffer.byteLength ? live : null;
  } finally {
    m._free(p);
  }
}
/** Calls after which the allocated bytes are measured again: mallinfo walks the heap (about 20 ms with 0.5 GB in
 *  use), too slow for every call; the others keep the last measure. */
const MEASURE = new Set(['dataset.open', 'dataset.view', 'dataset.load', 'snapshot.restore', 'session.replay', 'step.run', 'step.action', 'packages.install', 'result.delete', 'merge.stage', 'merge.create', 'merge.release', 'memory.clear_caches', 'memory.drop_restore_points']);
let lastLive: number | null = null;
const memory = (measure = true) => {
  if (!py) return;
  if (measure) lastLive = liveBytes();
  emit({ type: 'memory', used: py._module.HEAPU8.buffer.byteLength, limit: WASM_LIMIT, ...(lastLive != null && { live: lastLive }) }, null);
};
/** After the last request, once things settle: measure again, so "in use" also follows calls that aren't measured
 *  (plots, panels, tables). Python only runs on requests, so once is enough. No gc.collect: measured on synthetic
 *  data through QC → UMAP, it freed under 0.2 MB and took 0.3-0.8 s (reference counting frees the data already). */
const SETTLE_MS = 10_000;
let pending = 0;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
function settleLater() {
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    if (pending === 0) void queue.add(() => pending === 0 && memory(true));
  }, SETTLE_MS);
}

// ---------------------------------------------------------------- download progress

/** The runtime cache under this worker's fetch (installed by the first boot; see runtimeCache.ts). */
let runtimeCache: RuntimeCache | null = null;

/** Count bytes of every fetch under one of `bases` (boot screen "38 of 54 MB", package installs): `net` from the
 *  network, `cached` read from the runtime cache. */
function trackFetch(bases: string[], report: (net: number, cached: number) => void, signal?: AbortSignal) {
  const orig = self.fetch.bind(self);
  let net = 0;
  let cached = 0;
  let last = 0;
  const tick = (force = false) => {
    const now = performance.now();
    if (force || now - last > 100) {
      last = now;
      report(net, cached);
    }
  };
  self.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const tracked = bases.some((b) => url.startsWith(b));
    const res = await orig(input, signal && tracked ? { ...init, signal } : init);
    if (!tracked || !res.body) return res;
    const local = !!runtimeCache?.fromCache.has(res);
    const reader = res.body.getReader();
    const stream = new ReadableStream({
      async pull(ctrl) {
        const { done: end, value } = await reader.read();
        if (end) {
          tick(true);
          ctrl.close();
          return;
        }
        if (local) cached += value.byteLength;
        else net += value.byteLength;
        tick();
        ctrl.enqueue(value);
      },
      cancel: (r) => reader.cancel(r),
    });
    return new Response(stream, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
  return () => {
    self.fetch = orig;
    return { net, cached };
  };
}

/** Put the runtime cache under fetch, once. Without Cache Storage it passes every request to the network. */
function useRuntimeCache(bases: string[]): RuntimeCache {
  if (runtimeCache) return runtimeCache;
  let caches: CacheStorage | null = null;
  try {
    caches = self.caches ?? null;
  } catch {
    /* storage blocked (private window) */
  }
  const rc = new RuntimeCache(bases, { caches, fetch: self.fetch.bind(self), subtle: self.crypto?.subtle ?? null, origin: self.location.origin });
  self.fetch = rc.fetch;
  return (runtimeCache = rc);
}

// ---------------------------------------------------------------- boot

interface Manifest extends BundleManifest {
  /** Features installed on demand: packages to load and extra download bytes. */
  optional?: Record<string, { packages: string[]; bytes: number }>;
}

type Lock = BundleLock & { packages: Record<string, { version: string; depends?: string[] }> };

let manifest: Manifest | null = null;
/** Where the package files come from (bases.ts). */
let packagesUrl = '';
/** Where Pyodide comes from (bases.ts). */
let engineUrl = '';

async function boot(base: string, buffer?: SharedArrayBuffer): Promise<EnvInfo> {
  // the engine and the package files may come from another address (bases.ts): default fetches and imports, so CORS
  // without credentials there
  const { local, engine, packages } = runtimeBases(base, self.location.href, {
    engine: import.meta.env.VITE_SCLAB_ENGINE_URL,
    packages: import.meta.env.VITE_SCLAB_PACKAGES_URL,
  });
  packagesUrl = packages;
  engineUrl = engine;
  const rc = useRuntimeCache([local, engine, packages]);
  manifest = (await (await fetch(local + 'manifest.json', { cache: 'no-cache' })).json()) as Manifest;
  rc.setManifest(manifest);
  // the lock first: its sha256s key the wheels in the runtime cache. Pyodide gets its contents (no second fetch)
  const lockRes = await fetch(local + LOCK_FILE);
  if (!lockRes.ok) throw new Error(`Could not load ${LOCK_FILE}: HTTP ${lockRes.status}`);
  const lock = (await lockRes.json()) as Lock;
  rc.setLock(lock);

  // what boot fetches and how much of it is on this device already: `total` is what the network still has to send
  // (0: all from cache). The two .mjs files are imported, not fetched: the HTTP cache keeps them (ETag, 304)
  const plan = await rc.plan(['pyodide.asm.wasm', 'python_stdlib.zip', ...bootWheels(lock, manifest.packages)]);
  const files = manifest.files ?? {};
  const unfetched = [...ENGINE_FILES.filter((f) => f.endsWith('.mjs')), LOCK_FILE].reduce((s, n) => s + (files[n]?.bytes ?? 0), 0);
  const total = plan.missing ? Math.max(0, manifest.total_bytes - unfetched - plan.cached) : 0;
  emit({ type: 'boot', phase: 'download', status: 'running', done: 0, total, cached: plan.cached }, null);
  const untrack = trackFetch([engine, packages], (net) => emit({ type: 'boot', phase: 'download', status: 'running', done: net, total, cached: plan.cached }, null));
  const { loadPyodide, version } = await import(/* @vite-ignore */ engine + 'pyodide.mjs');
  if (engine !== local && version !== manifest.pyodide) throw new Error(`Pyodide ${version} at the engine address · this build needs ${manifest.pyodide}`);
  py = await loadPyodide({ indexURL: engine, lockFileContents: lock, packageBaseUrl: packages });
  py.setStdout({ batched: (text: string) => emit({ type: 'log', stream: 'stdout', text }) });
  py.setStderr({ batched: (text: string) => emit({ type: 'log', stream: 'stderr', text }) });
  await py.loadPackage(manifest!.packages, { messageCallback: () => {}, errorCallback: (m: string) => emit({ type: 'log', stream: 'stderr', text: m }, null) });
  const got = untrack();
  emit({ type: 'boot', phase: 'download', status: 'ok', done: got.net, total: got.net, cached: got.cached }, null);

  bootPhase = 'start';
  emit({ type: 'boot', phase: 'start', status: 'running' }, null);
  const dir = '/home/pyodide/sclab_web';
  py.FS.mkdirTree(dir);
  for (const [path, text] of Object.entries(PY_FILES)) py.FS.writeFile(`${dir}/${path.split('/').pop()}`, text);
  if (buffer) {
    interrupt = new Uint8Array(buffer);
    py.setInterruptBuffer(interrupt);
  }
  await py.runPythonAsync('import sclab, sclab_web');
  // progress of long reads (dataset.load): an event of the running request. Called through the module: an attribute
  // proxy dies with it, so the module is destroyed only after the call
  const rpc = py.pyimport('sclab_web.rpc');
  try {
    rpc.set_progress((label: string, done: number, total: number) => emit({ type: 'progress', label, done: Number(done), total: Number(total) }));
  } finally {
    rpc.destroy();
  }
  // packages.list: the core packages and the bundle's versions (name -> version, depends), from the lock Pyodide loaded
  const versions = Object.fromEntries(Object.entries(lock.packages).map(([k, p]) => [k, { version: p.version, depends: p.depends ?? [] }]));
  await call('packages.offer', { optional: manifest!.optional ?? {}, core: manifest!.packages, lock: versions });
  const res = JSON.parse(await call('env.info', {}));
  if (!res.ok) throw res.error;
  emit({ type: 'boot', phase: 'start', status: 'ok' }, null);
  memory();
  // booted: drop the cached files this release no longer references (in the background)
  void rc.evict();
  return res.result as EnvInfo;
}

/** After boot: dataset.open's imports in the idle time (sclab_web.warm), behind any request. Silent: one debug line. */
async function warm() {
  try {
    const mod = py.pyimport('sclab_web.warm');
    const tuple = mod.MODULES;
    let names: string[];
    try {
      names = tuple.toJs();
    } finally {
      tuple.destroy();
      mod.destroy();
    }
    const step = (name: string) => {
      const m = py.pyimport('sclab_web.warm');
      try {
        if (interrupt) interrupt[0] = 0;
        m.step(name);
      } finally {
        m.destroy();
      }
    };
    const r = await warmUp(names, step, queue);
    console.debug(`warm-up: ${r.steps} modules · imports ${(r.importMs / 1000).toFixed(2)} s · ${(r.ms / 1000).toFixed(2)} s in all`);
  } catch {
    // only a head start: the open imports what is missing
  }
}

// ---------------------------------------------------------------- requests

// Replies and plot buffers come back through MEMFS files, never as Python str/bytes/buffers: Pyodide 314.0.7 copies
// those from the wrong place once they lie above 2 GB of the wasm heap (the address is taken as a signed int), so a
// reply turns to garbage after the heap passes 2 GB. Files are copied correctly. JS -> Python strings are fine.
const utf8 = new TextDecoder();
let replySeq = 0;

/** A MEMFS file's bytes, then the file is removed. */
function takeFile(path: string): Uint8Array {
  try {
    return py.FS.readFile(path) as Uint8Array;
  } finally {
    try {
      py.FS.unlink(path);
    } catch {
      /* not written */
    }
  }
}

async function call(method: string, params: unknown): Promise<string> {
  if (interrupt) interrupt[0] = 0;
  const path = `/tmp/rpc-reply-${++replySeq}.json`;
  const dispatchTo = py.pyimport('sclab_web').dispatch_to;
  try {
    await dispatchTo(method, JSON.stringify(params ?? {}), path);
    return utf8.decode(takeFile(path));
  } finally {
    dispatchTo.destroy?.();
  }
}

/** numpy dtype str -> typed array (the dtypes plot.* and result.dotplot leave: float32, uint8, uint16; the rest for safety). */
const TYPED: Record<string, new (b: ArrayBuffer, o: number, n: number) => ArrayBufferView> = {
  '<f4': Float32Array, '<f8': Float64Array, '|u1': Uint8Array, '|b1': Uint8Array, '|i1': Int8Array,
  '<u2': Uint16Array, '<i2': Int16Array, '<u4': Uint32Array, '<i4': Int32Array,
};

const isZarr = (path: string) => /\.zarr\/?$/i.test(path.split(/[?#]/)[0]);
/** A staged Zarr store's `format` for Python (read with sclab's `format="zarr"`, whatever its name); none for the rest. */
const fmtParam = (staged: StagedFile) => (staged.format === 'zarr' ? { format: 'zarr' as const } : {});
const urlName = (url: string) => decodeURIComponent(new URL(url, self.location.href).pathname.replace(/\/+$/, '').split('/').pop() || 'dataset');

/** Where a local .zarr folder is mounted (WORKERFS: files are read from the File objects on demand, nothing copied). */
const ZARR_ROOT = '/zarr';
let zarrMounted = false;

function mountDir(src: Extract<DatasetSource, { kind: 'dir' }>): StagedFile {
  if (zarrMounted) {
    py.FS.unmount(ZARR_ROOT);
    zarrMounted = false;
  }
  py.FS.mkdirTree(ZARR_ROOT);
  const name = src.name.replace(/[/\\]/g, '_');
  const blobs = src.files.map((f) => ({ name: `${name}/${f.path}`, data: f.file }));
  py.FS.mount(py.FS.filesystems.WORKERFS, { blobs }, ZARR_ROOT);
  zarrMounted = true;
  // a local folder is always a Zarr store (its name may lack .zarr): read with sclab's format="zarr"
  return { path: `${ZARR_ROOT}/${name}`, name: src.name, bytes: src.files.reduce((s, f) => s + f.file.size, 0), format: 'zarr' };
}

/** Refuse fewer bytes than an HDF5 file's header says it holds (`fileSize`: what the browser reported for a local
 *  file, none for a download). Anything else passes. */
function checkComplete(bytes: Uint8Array, fileSize?: number) {
  const message = receivedProblem(bytes, bytes.byteLength, fileSize);
  if (message) throw { type: 'FileIncomplete', message } satisfies BackendErrorInfo;
}

function concat(chunks: Uint8Array[], length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return bytes;
}

/** GET `url` into memory. `progress(done, total)` is called per chunk; `total` is the Content-Length when sent.
 *  No URL check here (kernel.py _open has one): the browser follows redirects under its own rules (mixed content, CORS,
 *  local network access) and what arrives stays in this tab. The viewer tier's address is guarded (fetchGuard.ts: a
 *  redirect only from a listed host, checked, its byte cap on what is received, whatever a HEAD said). Messages carry the address without a signature.
 *  `o.init`: a user's address (URL tab) goes without cookies or a referrer and past the cache (PUBLIC_GET), a link's
 *  without a redirect either (LINK_GET; a listed host's is followed and checked, linkFetch.ts); the deploy's own files and a bucket's object keep the defaults. `o.maxBytes`:
 *  a link's cap (TooLarge past it, whatever the server said). `o.link`: a link's address, its errors in the link check's
 *  words with its host only ("Can't reach <host> · Blocked or no answer · …", LinkUnreachable), never the address. */
async function download(url: string, progress: (done: number, total: number | undefined) => void, o: DownloadOpts = {}): Promise<Uint8Array> {
  const shown = shownAddress(url);
  const tooLarge = (e: TooLargeError) =>
    ({ type: 'TooLarge', message: `Too large${o.viewer === false ? '' : ' for the viewer'} · ${e.whole ? fmtBytes(e.bytes) : `over ${fmtBytes(e.max)}`} · limit ${fmtBytes(e.max)}` }) satisfies BackendErrorInfo;
  let res: Response;
  try {
    res = await fetch(url, o.init);
    if (o.maxBytes) res = capBody(res, o.maxBytes, url);
  } catch (e) {
    if (e instanceof TooLargeError) throw tooLarge(e);
    // a redirect refused, no CORS, no answer (the viewer tier's redirect in a link's words too)
    if (e instanceof LinkRedirectError && !o.link) throw linkDownloadError(url, undefined, e.message) satisfies BackendErrorInfo;
    if (o.link) throw linkDownloadError(url, undefined, e instanceof LinkRedirectError ? e.message : undefined) satisfies BackendErrorInfo;
    throw { type: 'HTTPError', message: `Could not download ${shown}: ${e instanceof Error ? e.message : String(e)}` } satisfies BackendErrorInfo;
  }
  if (!res.ok) throw o.link ? (linkDownloadError(url, res.status) satisfies BackendErrorInfo) : ({ type: 'HTTPError', message: `Could not download ${shown}: HTTP ${res.status}` } satisfies BackendErrorInfo);
  const total = Number(res.headers.get('Content-Length')) || undefined;
  const chunks: Uint8Array[] = [];
  let done = 0;
  const reader = res.body!.getReader();
  for (;;) {
    const { done: end, value } = await reader.read().catch((e) => {
      if (e instanceof TooLargeError) throw tooLarge(e);
      // a connection cut short: for an HDF5 file say how much arrived, else the browser's own error
      checkComplete(concat(chunks, done));
      throw e;
    });
    if (end) break;
    chunks.push(value);
    done += value.byteLength;
    progress(done, total);
  }
  return concat(chunks, done);
}

/** How a URL source is downloaded: a link's (`linked`) as LINK_GET, capped at LINK_MAX_BYTES; a user's address on
 *  another origin (the URL tab) as PUBLIC_GET; the deploy's own files (same origin: the examples), a signed bucket's
 *  object and the viewer tier's (guarded, fetchGuard.ts) with the defaults. */
type DownloadOpts = { init?: RequestInit; maxBytes?: number; viewer?: boolean; link?: boolean };

function downloadOpts(src: Extract<DatasetSource, { kind: 'url' }>): DownloadOpts {
  if (src.viewer) return {};
  if (src.s3) return { viewer: false };
  if (src.linked) return { init: LINK_GET, maxBytes: LINK_MAX_BYTES, viewer: false, link: true };
  const own = new URL(src.url, self.location.href).origin === self.location.origin;
  return own ? { viewer: false } : { init: PUBLIC_GET, viewer: false };
}

/** "1 GB" (decimal, as the viewer's cap is said). */
const fmtBytes = (n: number) => (n >= 1e9 ? `${+(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${+(n / 1e6).toFixed(1)} MB` : `${n} bytes`);

/** Empty `dir` (files and folders): one staged dataset at a time, so MEMFS doesn't keep old ones in the JS heap. */
function clearDir(dir: string) {
  py.FS.mkdirTree(dir);
  for (const f of py.FS.readdir(dir)) {
    if (f === '.' || f === '..') continue;
    const p = `${dir}/${f}`;
    if (py.FS.isDir(py.FS.stat(p).mode)) {
      clearDir(p);
      py.FS.rmdir(p);
    } else py.FS.unlink(p);
  }
}

/** A picked local file's bytes. One moved, deleted or rewritten since: a typed error, never the DOMException. */
async function readLocal(file: File): Promise<Uint8Array> {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch (e) {
    const name = (e as Error)?.name;
    if (name !== 'NotFoundError' && name !== 'NotReadableError') throw e;
    // the browser's own words: the log's details only
    throw { type: 'SourceMissing', message: 'source file not found', traceback: `${name}: ${(e as Error).message}` } satisfies BackendErrorInfo;
  }
}

/** A 10x mtx folder: its files (read from disk or downloaded) written into one MEMFS folder under the standard names
 *  the caller gave them. A file goes to MEMFS as soon as it is read, so the JS heap holds one at a time. */
async function stageMtx(id: number, src: Extract<DatasetSource, { kind: 'mtx' }>): Promise<StagedFile> {
  clearDir('/data');
  const name = src.name.replace(/\/+$/, '').replace(/[/\\]/g, '_') || 'mtx';
  const dir = `/data/${name}`;
  py.FS.mkdirTree(dir);
  const known = src.files.every((f) => f.bytes || f.file);
  const total = known ? src.files.reduce((s, f) => s + (f.file ? f.file.size : f.bytes!), 0) : undefined;
  let before = 0;
  let bytes = 0;
  for (const f of src.files) {
    let data: Uint8Array;
    if (f.file) {
      emit({ type: 'progress', label: 'Reading files', done: before, total }, id);
      data = await readLocal(f.file);
    } else if (f.url) {
      data = await download(f.url, (done) => emit({ type: 'progress', label: 'Downloading', done: before + done, total }, id), { viewer: false });
    } else throw { type: 'ValueError', message: `No source for ${f.name}` } satisfies BackendErrorInfo;
    py.FS.writeFile(`${dir}/${f.name}`, data);
    before += data.byteLength;
    bytes += data.byteLength;
  }
  return { path: dir, name: src.name.replace(/\/+$/, ''), bytes };
}

/** dataset.stage (JS only): put the bytes in the Pyodide FS (MEMFS lives in the JS heap, not wasm). A .zarr is not
 *  copied: a folder is mounted read-only, a URL is read in place by Python (sclab's FetchStore); a URL sent with
 *  `format: 'zarr'` too, whatever its name, staged with its format (sclab's `format="zarr"`). */
async function stageDataset(id: number, src: DatasetSource): Promise<StagedFile> {
  if (src.kind === 'dir') return mountDir(src);
  if (src.kind === 'mtx') return stageMtx(id, src);
  // the backend switch downloads it first and stages the download (a 'file')
  if (src.kind === 'server') throw new Error(`${src.name} is on the Jupyter server · the kernel reads it`);
  if (src.kind === 'url' && src.viewer) guardStaged(src.url, src.format === 'zarr' || isZarr(src.url), src.viewer);
  if (src.kind === 'url' && src.linked && !src.viewer) {
    const base = linkBase(src.url, src.format === 'zarr' || isZarr(src.url));
    if (!linkBases.includes(base)) linkBases.push(base);
  }
  if (src.kind === 'url' && (src.format === 'zarr' || isZarr(src.url))) return { path: src.url, name: src.name ?? urlName(src.url), bytes: 0, format: 'zarr' };
  let name: string;
  let bytes: Uint8Array;
  if (src.kind === 'file') {
    name = src.file.name;
    emit({ type: 'progress', label: 'Reading file', done: 0, total: src.file.size }, id);
    bytes = await readLocal(src.file);
  } else {
    name = src.name ?? decodeURIComponent(new URL(src.url, self.location.href).pathname.split('/').pop() || 'dataset');
    bytes = await download(src.url, (done, total) => emit({ type: 'progress', label: 'Downloading', done, total }, id), downloadOpts(src));
  }
  checkComplete(bytes, src.kind === 'file' ? src.file.size : undefined);
  clearDir('/data');
  const path = `/data/${name.replace(/[/\\]/g, '_')}`;
  py.FS.writeFile(path, bytes);
  return { path, name, bytes: bytes.byteLength };
}

/** The viewer tier's dataset (a source with `viewer`): its host guarded from now on (fetchGuard.ts stageGuard). A
 *  Zarr: Python is shown the metadata the reader validated (none: refused), every array's decoded chunk within the
 *  reader's cap, each response capped as the reader's are (×4 for whole chunks), its `query` added to each request,
 *  nothing else on its host read (a listing); an .h5ad: its one download capped at H5AD_MAX_BYTES (or less). The page's
 *  and Pyodide's own hosts are guarded on the address's path only. One dataset at a time: an earlier guard goes. */
function guardStaged(url: string, zarr: boolean, v: ViewerStage) {
  // fails closed: the earlier guard goes first, the new one is assigned only once built
  guards = [];
  const own = [self.location.origin, ...[engineUrl, packagesUrl].filter(Boolean).map((u) => new URL(u, self.location.href).origin)];
  const next = stageGuard(url, zarr, v, own);
  guards = [next];
}

/** The running table.upload download: Cancel (the client's cancel, message 'cancel-table') aborts it. */
let tableAbort: AbortController | null = null;

const urlFileName = (url: string, fallback: string) => decodeURIComponent(new URL(url, self.location.href).pathname.split('/').pop() || fallback);

/** A table (or library file) downloaded from `url`, with progress events "Downloading" (bytes; total from
 *  Content-Length) at most every 0.1 s; Cancel rejects with type 'Cancelled'. */
async function downloadTable(id: number, url: string, label = 'Downloading'): Promise<Uint8Array> {
  const ac = (tableAbort = new AbortController());
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok) throw { type: 'HTTPError', message: `HTTP ${res.status}` } satisfies BackendErrorInfo;
    const total = Number(res.headers.get('Content-Length')) || undefined;
    const chunks: Uint8Array[] = [];
    let done = 0;
    let last = 0;
    const reader = res.body!.getReader();
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      chunks.push(value);
      done += value.byteLength;
      const now = performance.now();
      if (now - last > 100) {
        last = now;
        emit({ type: 'progress', label, done, total }, id);
      }
    }
    const bytes = new Uint8Array(done);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.byteLength;
    }
    return bytes;
  } catch (e) {
    if (ac.signal.aborted) throw { type: 'Cancelled', message: 'Download canceled' } satisfies BackendErrorInfo;
    throw e;
  } finally {
    tableAbort = null;
  }
}

/** table.upload (JS only): Attach Metadata's table, written to uploads/ under Python's working directory. The step
 *  gets the relative path (what its generated code records). A file of the same name is replaced. A URL is downloaded
 *  with progress events "Downloading" (bytes; total from Content-Length) at most every 0.1 s; Cancel rejects with type
 *  'Cancelled'. */
async function uploadTable(id: number, p: { file: Blob; name: string } | { url: string; name?: string }): Promise<StagedFile> {
  let name: string;
  let bytes: Uint8Array;
  if ('file' in p) {
    name = p.name;
    bytes = new Uint8Array(await p.file.arrayBuffer());
  } else {
    name = p.name ?? urlFileName(p.url, 'table.csv');
    bytes = await downloadTable(id, p.url);
  }
  const safe = name.replace(/[/\\]/g, '_');
  // an Excel table needs openpyxl (about 0.3 MB, on demand: optional feature "openpyxl")
  const xl = manifest?.optional?.openpyxl;
  if (/\.xlsx$/i.test(safe) && xl) await py.loadPackage(xl.packages, { messageCallback: () => {} });
  py.FS.mkdirTree(`${py.FS.cwd()}/uploads`);
  py.FS.writeFile(`${py.FS.cwd()}/uploads/${safe}`, bytes);
  return { path: `uploads/${safe}`, name: safe, bytes: bytes.byteLength };
}

const ok =(result: unknown) => JSON.stringify({ ok: true, result });

/** resources.get (sclab dev76 resources): sclab's own download needs JSPI (run_sync), which not every browser has, so the
 *  worker fetches the file itself (progress "Downloading <name>", Cancel aborts as a table download) into MEMFS next to
 *  its place in sclab's cache, and Python checks its sha256 and moves it there (`staged`). A cached one: Python answers. */
async function resourceGet(id: number, name: string): Promise<string> {
  const info = JSON.parse(await call('resources.info', { name }));
  if (!info.ok) return JSON.stringify(info);
  const r = info.result as { url: string; path: string; cached: boolean };
  if (r.cached) return call('resources.get', { name });
  const bytes = await downloadTable(id, r.url, `Downloading ${name}`);
  const dir = r.path.slice(0, r.path.lastIndexOf('/'));
  py.FS.mkdirTree(dir);
  const staged = `${dir}/.download-${++replySeq}`;
  py.FS.writeFile(staged, bytes);
  try {
    return await call('resources.get', { name, staged });
  } finally {
    try {
      py.FS.unlink(staged); // moved into place, or removed on a sha256 mismatch
    } catch {
      /* gone */
    }
  }
}

// ---------------------------------------------------------------- the Files library (OPFS, src/lib/files.ts)
// Kept in OPFS sclab-files/ (storage/library.ts). Python reads a file at /files/<sha256>/<name>: mounted (WORKERFS: read
// from the OPFS file on demand, nothing copied) when a call names it, so after Stop the new worker mounts it again on
// its first use. A library path from elsewhere (a kernel's, an older name) is mapped to this library's copy of the same
// fingerprint first.

let library: FileLibrary | null = null;
/** sha256 -> the name mounted under /files/<sha256>/ */
const mounted = new Map<string, string>();
/** the calls whose params may name a library file */
const LOCALIZE = new Set(['step.panel_state', 'step.run', 'step.action', 'table.preview', 'session.replay', 'gene_table.scan', 'gene_table.preview', 'gene_table.make']);

async function lib(): Promise<FileLibrary> {
  if (library) return library;
  const folder = root.active === 'folder';
  if (!folder && !navigator.storage?.getDirectory) throw { type: 'Unsupported', message: 'No browser storage here · use another browser' } satisfies BackendErrorInfo;
  return (library = new FileLibrary(opfsDir(await placeCall(() => root.libRoot())), pyodidePath, undefined, folder ? 'flat' : 'sha'));
}

/** The browser's library (OPFS sclab-files/): the open one when browser storage is active, else one opened there. */
async function browserLib(open: FileLibrary): Promise<FileLibrary> {
  if (open.layout === 'sha') return open;
  if (!navigator.storage?.getDirectory) throw { type: 'Unsupported', message: 'No browser storage here · use another browser' } satisfies BackendErrorInfo;
  return new FileLibrary(opfsDir(await root.libRoot('browser')), pyodidePath, undefined, 'sha');
}

/** Mount library file `sha256` for Python; its path. */
async function mountFile(sha256: string): Promise<string> {
  const { file, blob } = await (await lib()).blob(sha256);
  const at = `${PYODIDE_FILES}/${sha256}`;
  if (mounted.get(sha256) !== file.name) {
    if (mounted.has(sha256)) {
      py.FS.unmount(at);
      mounted.delete(sha256);
    }
    py.FS.mkdirTree(at);
    py.FS.mount(py.FS.filesystems.WORKERFS, { blobs: [{ name: file.name, data: blob }] }, at);
    mounted.set(sha256, file.name);
  }
  // an Excel table needs openpyxl (on demand, as table.upload)
  const xl = manifest?.optional?.openpyxl;
  if (/\.xlsx$/i.test(file.name) && xl) await py.loadPackage(xl.packages, { messageCallback: () => {} });
  return pyodidePath(sha256, file.name);
}

/** `params` with every library path this library has (by fingerprint) mounted and named as mounted. */
async function localize(params: unknown): Promise<unknown> {
  const refs = refsIn(params);
  if (!refs.length) return params;
  const l = await lib();
  const paths = new Map<string, string>();
  for (const r of refs) if (await l.get(r.sha256)) paths.set(r.sha256, await mountFile(r.sha256));
  return mapRefs(params, (r) => paths.get(r.sha256));
}

async function filesCall(id: number, method: string, p: any): Promise<unknown> {
  const l = await lib();
  switch (method) {
    case 'files.list': {
      // Settings' "Browser files": browser storage's library (what Clear browser files clears), whichever is active
      const at = p?.place === 'browser' ? await browserLib(l) : l;
      return { files: await at.list(), dir: 'browser', bytes: await at.bytes() };
    }
    case 'files.add': {
      if ('server' in p) throw { type: 'Unsupported', message: 'Server files need a Jupyter kernel' } satisfies BackendErrorInfo;
      const data: Blob = 'file' in p ? p.file : new Blob([(await downloadTable(id, p.url)) as Uint8Array<ArrayBuffer>]);
      const name: string = 'file' in p ? p.name : (p.name ?? urlFileName(p.url, 'file'));
      return l.add({ data, name, kind: p.kind as FileKind, replace: !!p.replace });
    }
    case 'files.remove':
      return l.remove(p.sha256, !!p.force);
    case 'files.restore':
      return l.restore(p.sha256);
    case 'files.rename':
      return l.rename(p.sha256, p.name);
    case 'files.resolve':
      return l.resolve(p.name, p.sha256);
    case 'files.use':
      return l.use(p.sha256, p.use);
    case 'files.set_organisms':
      return l.setOrganisms(p.sha256, p.organisms ?? null);
    case 'files.set_meta':
      return l.setMeta(p.sha256, p.meta ?? null);
    case 'files.head':
      return l.head(p.sha256, p.bytes);
    case 'files.clear':
      // Settings' "Clear browser files": the browser's library only, whichever place is active
      return (await browserLib(l)).clear();
    case 'files.read': {
      const { file, blob } = await l.blob(p.sha256);
      return { file, bytes: new Uint8Array(await blob.arrayBuffer()) };
    }
  }
  throw new LibraryError('NotImplementedError', `Unknown method ${method}`);
}

// ---------------------------------------------------------------- restore points (OPFS)
// The h5ad goes Python -> MEMFS (JS heap) -> OPFS file, so it's in the JS heap once, briefly.
// Chrome: ~200-260 MB/s write, ~850 MB/s read (bench/opfs.html). WebKit: OPFS unusable here.

// Where (storage/place.ts): browser storage (OPFS, below) or the folder on this computer the page connected
// ('storage-root' message). Restore points and Start over's files go to the active place; a dataset copy (requirements
// 4.13: kept until unloaded or removed, never cleaned up by a restore point) is read, updated and deleted where it is,
// a new one goes to the active place. Folder files stream through createWritable a slice at a time
// (storage/folderCopies.ts): never one buffer of the whole copy from Python.

type SnapDir = 'restore' | 'datasets';
const root = new StorageRoot();

/** A folder call whose failure reads as the app says it ("access to <folder> was lost", "the disk is full"). */
async function placeCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw folderError(e, root.name) ?? e;
  }
}

async function snapDir(which: SnapDir = 'restore', place: Place = root.active): Promise<FileSystemDirectoryHandle> {
  return placeCall(() => root.dir(which === 'datasets' ? 'datasets' : 'restore', place));
}

/** Where dataset copy `id` is: the folder when it holds it, else browser storage when it does; null: neither (a folder
 *  that can't be read and isn't the answer: FolderLost). */
async function placeOf(id: string): Promise<Place | null> {
  // a folder connected but not readable now (not allowed yet, not found): what isn't in the browser may be there
  let lost: unknown = !root.folder && root.name ? { type: 'FolderLost', message: `access to ${root.name} was lost` } : null;
  if (root.folder) {
    try {
      if ((await scanFolder(await root.dir('datasets', 'folder'))).has(id)) return 'folder';
    } catch (e) {
      lost = folderError(e, root.name) ?? e;
    }
  }
  try {
    await (await root.dir('datasets', 'browser', false)).getFileHandle(snapName(id));
    return 'browser';
  } catch {
    if (lost) throw lost;
    return null;
  }
}

/** A snapshot's place: a restore point's is the active one; a dataset copy's the one the page names (its entry's: a
 *  folder copy never goes to browser storage), else where it is (none yet: the active one; a folder that can't be read
 *  may hold it: FolderLost, never browser storage instead). */
async function whereOf(id: string, which: SnapDir, place?: Place): Promise<Place> {
  if (which === 'restore') return root.active;
  if (place) return place;
  return (await placeOf(id)) ?? root.active;
}

/** A Blob streamed into a MEMFS file a slice at a time (storage/memfs.ts). */
const blobToMemfs = (blob: Blob, path: string) => blobToMemfsOf(py.FS as unknown as MemFS, blob, path);

/** A folder snapshot's file: a dataset copy by its record, a restore point by name. */
async function folderSnapFile(id: string, which: SnapDir): Promise<File> {
  const dir = await snapDir(which, 'folder');
  if (which === 'datasets') return placeCall(() => folderCopyFile(dir, id));
  try {
    return await (await dir.getFileHandle(snapName(id))).getFile();
  } catch (e) {
    if ((e as Error)?.name === 'NotFoundError') throw { type: 'NotFoundError', message: 'Restore point lost' } satisfies BackendErrorInfo;
    throw folderError(e, root.name) ?? e;
  }
}

async function snapshotStatus(): Promise<SnapshotStatus> {
  if (root.active === 'folder') {
    try {
      await placeCall(() => root.folderDir());
      return { available: true, quota_bytes: null, usage_bytes: null, reason: null };
    } catch (e) {
      return { available: false, quota_bytes: null, usage_bytes: null, reason: String((e as Error)?.message ?? e) };
    }
  }
  const sync = typeof (self as any).FileSystemSyncAccessHandle !== 'undefined';
  if (!navigator.storage?.getDirectory || !sync)
    return { available: false, quota_bytes: null, usage_bytes: null, reason: 'Not supported by this browser' };
  try {
    const dir = await snapDir();
    const fh = await dir.getFileHandle('.probe', { create: true });
    const h = await (fh as any).createSyncAccessHandle();
    h.close();
    await dir.removeEntry('.probe');
    const e = await navigator.storage.estimate();
    return { available: true, quota_bytes: e.quota ?? null, usage_bytes: e.usage ?? null, reason: null };
  } catch (e) {
    return { available: false, quota_bytes: null, usage_bytes: null, reason: String((e as Error)?.message ?? e) };
  }
}

const snapName = (id: string) => `${copyStem(id)}.h5ad`;

async function snapshotSave(id: string, which: SnapDir = 'restore', meta?: CopyMeta, at?: Place): Promise<SnapshotInfo> {
  const t0 = performance.now();
  const place = await whereOf(id, which, at);
  // the folder named: readable now (its marker checked), before Python writes anything
  if (place === 'folder') await snapDir(which, 'folder');
  const tmp = `/snap/${snapName(id)}`;
  py.FS.mkdirTree('/snap');
  const res = JSON.parse(await call('snapshot.write', { path: tmp }));
  if (!res.ok) throw res.error;
  if (place === 'folder') {
    try {
      const src = memfsSource(tmp);
      const dir = await snapDir(which, 'folder');
      if (which === 'datasets') await placeCall(() => writeFolderCopy(dir, id, src, meta));
      else {
        await placeCall(async () => writeStream(await dir.getFileHandle(snapName(id), { create: true }), src));
        // only the latest restore point is kept (only names of sclab's restore points go)
        for await (const name of (dir as any).keys()) if (name !== snapName(id) && isRestoreName(name)) await dir.removeEntry(name).catch(() => {});
      }
      return { id, bytes: src.size, seconds: +((performance.now() - t0) / 1000).toFixed(2) };
    } finally {
      py.FS.unlink(tmp);
    }
  }
  try {
    const data: Uint8Array = py.FS.readFile(tmp);
    const est = await navigator.storage.estimate();
    if (est.quota != null && est.usage != null && est.quota - est.usage < data.byteLength * 1.1)
      throw { type: 'QuotaExceeded', message: `${which === 'datasets' ? 'Stored copy' : 'Restore point'} needs ${data.byteLength} bytes; ${est.quota - est.usage} free` };
    await writeSnapshot(id, which, data, meta);
    // Stop only ever restores the latest restore point: drop the older ones once this one is safe (dataset copies stay)
    if (which === 'restore') {
      const dir = await snapDir('restore', 'browser');
      for (const s of await snapshotList()) if (s.id !== id) await dir.removeEntry(snapName(s.id)).catch(() => {});
    }
    return { id, bytes: data.byteLength, seconds: +((performance.now() - t0) / 1000).toFixed(2) };
  } finally {
    py.FS.unlink(tmp);
  }
}

/** A snapshot's file written (replaced) in browser storage, a slice at a time (`data`: bytes, or a source read a slice
 *  at a time: a folder's file). A dataset copy gets its record (storage/copies.ts): the old one goes first (a sync
 *  access handle writes in place: a record never describes other bytes); a failed write leaves no partial copy. */
async function writeSnapshot(id: string, which: SnapDir, data: Uint8Array | ByteSource, meta?: CopyMeta): Promise<void> {
  const src: ByteSource = data instanceof Uint8Array ? { size: data.byteLength, read: async (at, n) => data.subarray(at, at + n) } : data;
  const dir = await snapDir(which, 'browser');
  const fh = await dir.getFileHandle(snapName(id), { create: true });
  const h = await (fh as any).createSyncAccessHandle();
  let written = false;
  try {
    if (which === 'datasets') await removeRecord(dir, id);
    h.truncate(0);
    for (let at = 0; at < src.size; ) {
      const part = await src.read(at, Math.min(16 * 2 ** 20, src.size - at));
      const n = h.write(part, { at });
      if (n !== part.byteLength) throw { type: 'QuotaExceeded', message: `Short write: ${at + n} of ${src.size} bytes` };
      at += n;
    }
    h.flush();
    written = true;
  } finally {
    h.close();
    if (!written) await dir.removeEntry(snapName(id)).catch(() => {});
  }
  // best effort: without a record the copy is listed unnamed
  if (which === 'datasets' && meta) await writeRecord(dir, makeRecord(id, meta, src.size)).catch((e) => console.warn('stored copy: record not written', e));
}

/** Room in browser storage for `bytes` (QuotaExceeded when not). */
async function roomFor(bytes: number, what: string): Promise<void> {
  const est = await navigator.storage.estimate();
  if (est.quota != null && est.usage != null && est.quota - est.usage < bytes * 1.1) throw { type: 'QuotaExceeded', message: `${what} needs ${bytes} bytes; ${est.quota - est.usage} free` } satisfies BackendErrorInfo;
}

/** A snapshot's bytes, read from OPFS. One that is gone (site data cleared): a typed error, never the DOMException. */
async function snapshotBytes(id: string, which: SnapDir = 'restore'): Promise<Uint8Array> {
  let fh: FileSystemFileHandle;
  try {
    fh = await (await snapDir(which, 'browser')).getFileHandle(snapName(id));
  } catch (e) {
    if ((e as Error)?.name !== 'NotFoundError') throw e;
    throw (which === 'datasets' ? { type: 'CopyLost', message: 'its stored copy is gone' } : { type: 'NotFoundError', message: 'Restore point lost' }) satisfies BackendErrorInfo;
  }
  const h = await (fh as any).createSyncAccessHandle();
  try {
    const buf = new Uint8Array(h.getSize());
    h.read(buf, { at: 0 });
    return buf;
  } finally {
    h.close();
  }
}

/** A snapshot copied to MEMFS (`/snap/<id>.h5ad`) for `use`, then the file is freed. From the folder: streamed. */
async function withSnapshotFile<T>(id: string, which: SnapDir, use: (path: string) => Promise<T>, place?: Place): Promise<T> {
  const where = place ?? (which === 'restore' ? root.active : await placeOf(id));
  if (!where) throw (which === 'datasets' ? { type: 'CopyLost', message: 'its stored copy is gone' } : { type: 'NotFoundError', message: 'Restore point lost' }) satisfies BackendErrorInfo;
  py.FS.mkdirTree('/snap');
  const tmp = `/snap/${snapName(id)}`;
  if (where === 'folder') await blobToMemfs(await folderSnapFile(id, which), tmp);
  else py.FS.writeFile(tmp, await snapshotBytes(id, which));
  try {
    return await use(tmp);
  } finally {
    py.FS.unlink(tmp);
  }
}

/** snapshot.export: a snapshot (a dataset's browser copy) as a gzip-compressed .h5ad, like dataset.export_h5ad: copied
 *  to MEMFS, recompressed by Python into another MEMFS file (snapshot.compress), whose bytes go to the page. */
async function snapshotExport(id: string, which: SnapDir, place?: Place): Promise<{ result: { bytes: Uint8Array } } | string> {
  const dst = `/export/${snapName(id)}`;
  py.FS.mkdirTree('/export');
  try {
    const out = await withSnapshotFile(id, which, (src) => call('snapshot.compress', { src, dst }), which === 'datasets' ? place : undefined);
    if (!JSON.parse(out).ok) return out;
    return { result: { bytes: py.FS.readFile(dst) } };
  } finally {
    try {
      py.FS.unlink(dst);
    } catch {
      /* never written */
    }
  }
}

/** `own`: a dataset copy's name, source and barcode cap (a restore point keeps the open dataset's). */
async function snapshotRestore(id: string, workflow: string | null, which: SnapDir = 'restore', own: Record<string, unknown> = {}, at?: Place): Promise<string> {
  const place = which === 'restore' ? root.active : (at ?? (await placeOf(id)));
  const out = await withSnapshotFile(id, which, (path) => call('snapshot.read', { path, workflow, ...own }), place ?? undefined);
  // a folder copy changed outside sclab: read now, its record learns its size and time
  if (place === 'folder' && which === 'datasets' && JSON.parse(out).ok) await touchFolderRecord(await snapDir('datasets', 'folder'), id).catch(() => {});
  return out;
}

/** The snapshots stored: restore points in the active place; dataset copies in both places (a folder that can't be
 *  read lists none of its own). */
async function snapshotList(which: SnapDir = 'restore'): Promise<SnapshotInfo[]> {
  const out: SnapshotInfo[] = [];
  const places: Place[] = which === 'restore' ? [root.active] : root.folder ? ['browser', 'folder'] : ['browser'];
  for (const place of places) {
    if (place === 'folder' && which === 'datasets') {
      try {
        for (const it of (await scanFolder(await snapDir('datasets', 'folder'))).values()) out.push({ id: it.id, bytes: (await it.handle.getFile()).size, place: 'folder' });
      } catch {
        /* not readable: none listed (the page tells the folder's state) */
      }
      continue;
    }
    for await (const [name, handle] of (await snapDir(which, place) as any).entries()) {
      if (!name.endsWith('.h5ad') || handle.kind !== 'file') continue;
      out.push({ id: name.slice(0, -5), bytes: (await handle.getFile()).size });
    }
  }
  return out;
}

/** snapshot.copy: a snapshot (a dataset's browser copy) copied under another id in the same folder (Duplicate of a dataset
 *  that isn't the open one); JS only, Python's memory untouched. */
async function snapshotCopy(from: string, to: string, which: SnapDir = 'datasets', meta?: CopyMeta, fromPlace?: Place, toPlace?: Place): Promise<SnapshotInfo> {
  const t0 = performance.now();
  const src = which === 'datasets' ? (fromPlace ?? (await placeOf(from))) : root.active;
  if (!src) throw { type: 'CopyLost', message: 'its stored copy is gone' } satisfies BackendErrorInfo;
  const dst = which === 'datasets' ? (toPlace ?? root.active) : root.active;
  if (src === 'folder' || dst === 'folder') {
    // a folder on either side: streamed, never the whole copy in one buffer
    const blob = src === 'folder' ? await folderSnapFile(from, which) : await (await (await snapDir(which, 'browser')).getFileHandle(snapName(from))).getFile();
    if (dst === 'folder') {
      const dir = await snapDir(which, 'folder');
      const r = which === 'datasets' ? await placeCall(() => writeFolderCopy(dir, to, blobSource(blob), meta)) : await placeCall(async () => (await writeStream(await dir.getFileHandle(snapName(to), { create: true }), blobSource(blob)), { bytes: blob.size }));
      return { id: to, bytes: r.bytes, seconds: +((performance.now() - t0) / 1000).toFixed(2) };
    }
    await roomFor(blob.size, 'Stored copy');
    await writeSnapshot(to, which, blobSource(blob), meta);
    return { id: to, bytes: blob.size, seconds: +((performance.now() - t0) / 1000).toFixed(2) };
  }
  const data = await snapshotBytes(from, which);
  await roomFor(data.byteLength, 'Stored copy');
  await writeSnapshot(to, which, data, meta);
  return { id: to, bytes: data.byteLength, seconds: +((performance.now() - t0) / 1000).toFixed(2) };
}

async function snapshotDelete(id?: string, which: SnapDir = 'restore', at?: Place, recordOnly = false): Promise<{ deleted: number }> {
  // a dataset copy: in the place the page names (its row's) only
  const where = id && which === 'datasets' ? (at ?? (await placeOf(id))) : null;
  if (id && where === 'folder') return { deleted: (await placeCall(async () => deleteFolderCopy(await snapDir('datasets', 'folder'), id, recordOnly))) ? 1 : 0 };
  if (root.active === 'folder' && which === 'restore') {
    // restore points in the folder: only sclab's names go
    const dir = await snapDir('restore', 'folder');
    let n = 0;
    for await (const name of (dir as any).keys())
      if (isRestoreName(name) && (!id || name === snapName(id))) {
        await dir.removeEntry(name).catch(() => {});
        n++;
      }
    return { deleted: n };
  }
  const dir = await snapDir(which, 'browser');
  if (id) {
    await dir.removeEntry(snapName(id)).catch(() => {});
    if (which === 'datasets') await removeRecord(dir, id);
    return { deleted: 1 };
  }
  let n = 0;
  for (const s of await snapshotList(which)) {
    await dir.removeEntry(snapName(s.id));
    if (which === 'datasets') await removeRecord(dir, s.id);
    n++;
  }
  return { deleted: n };
}

// ---------------------------------------------------------------- Settings › Memory
// Python reports the datasets, its caches and the restore point files in MEMFS (rpc memory.report); the worker adds the
// total (allocated wasm bytes, else the wasm size: an estimate), WebAssembly's limit and the restore points in OPFS.

/** The restore points in OPFS with their time. */
async function restoreEntries(): Promise<{ id: string; bytes: number; mtime: number }[]> {
  if (root.active === 'browser' && !navigator.storage?.getDirectory) return [];
  const out: { id: string; bytes: number; mtime: number }[] = [];
  for await (const [name, handle] of (await snapDir('restore') as any).entries()) {
    if (!name.endsWith('.h5ad') || handle.kind !== 'file' || (root.active === 'folder' && !isRestoreName(name))) continue;
    const f = await handle.getFile();
    out.push({ id: name.slice(0, -5), bytes: f.size, mtime: f.lastModified / 1000 });
  }
  return out;
}

async function memoryReport(): Promise<string | { result: unknown }> {
  const out = await call('memory.report', {});
  const res = JSON.parse(out);
  if (!res.ok) return out;
  const r = res.result as MemoryReport;
  const live = liveBytes();
  if (live != null) lastLive = live;
  r.used = live ?? py._module.HEAPU8.buffer.byteLength;
  r.estimate = live == null;
  r.limit = WASM_LIMIT;
  const stored = (await restoreEntries().catch(() => [])).map((e) => ({ ...e, where: 'storage' as const }));
  const items = [...r.restore.items.map((e) => ({ ...e, where: 'memory' as const })), ...stored].sort((a, b) => a.mtime - b.mtime);
  r.restore = { count: items.length, bytes: items.reduce((n, e) => n + e.bytes, 0), storage: stored.reduce((n, e) => n + e.bytes, 0), items };
  return { result: r };
}

/** Keep the newest restore point (in OPFS or MEMFS), drop the others; `keepLatest` false: all. */
async function dropRestorePoints(keepLatest = true): Promise<{ dropped: number; freed: number }> {
  const rep = JSON.parse(await call('memory.report', {}));
  if (!rep.ok) throw rep.error;
  const inMem = (rep.result as MemoryReport).restore.items;
  const stored = await restoreEntries().catch(() => []);
  const newestMem = inMem.reduce((m, e) => Math.max(m, e.mtime), -Infinity);
  const newestStored = stored.reduce((m, e) => Math.max(m, e.mtime), -Infinity);
  const keepStored = keepLatest && stored.length > 0 && newestStored >= newestMem;
  const res = JSON.parse(await call('memory.drop_restore_points', { keep_latest: keepLatest && !keepStored }));
  if (!res.ok) throw res.error;
  let { dropped, freed } = res.result as { dropped: number; freed: number };
  const keep = keepStored ? stored.reduce((a, b) => (b.mtime > a.mtime ? b : a)) : null;
  const dir = stored.length ? await snapDir('restore') : null;
  for (const e of stored) {
    if (e === keep || !dir) continue;
    try {
      await dir.removeEntry(snapName(e.id));
      dropped++;
      freed += e.bytes;
    } catch {
      /* gone already */
    }
  }
  return { dropped, freed };
}

// ---------------------------------------------------------------- start over: the kept columns' files
// dataset.start_over writes the kept columns to MEMFS (sclab_web.start_over.sidecar_dir, <id>.h5) before it lands; this
// copy in browser storage outlives a restart of Python (Stop, a crash, a reload) and goes back to MEMFS before a replay
// of "Started over" needs it. Without it the replay stops there (start_over.GONE). Files older than 30 days go.

const SO_MEMFS = '/home/pyodide/.cache/sclab-web/start-over';
const SO_DAYS = 30;
const soName = (sid: unknown) => `${String(sid).replace(/[^A-Za-z0-9]/g, '_')}.h5`;
const soId = (e: any): string | null => (e?.step === 'Started over' && e.params?.kept?.length && e.params?.id != null ? String(e.params.id) : null);

async function soStore(): Promise<FileSystemDirectoryHandle> {
  return placeCall(() => root.dir('start-over'));
}

/** After dataset.start_over (its reply `out`): the new entry's file copied to browser storage. Best effort: a browser
 *  without storage keeps it in MEMFS only (gone with a restart). */
async function soKeep(out: string) {
  try {
    const res = JSON.parse(out);
    const sid = res.ok ? soId(res.result?.history?.at(-1)) : null;
    if (!sid) return;
    const dir = await soStore();
    const old = Date.now() - SO_DAYS * 864e5;
    for await (const [name, h] of (dir as any).entries())
      if (h.kind === 'file' && (root.active === 'browser' || isStartOverName(name)) && (await h.getFile()).lastModified < old) await dir.removeEntry(name).catch(() => {});
    if (root.active === 'folder') {
      await writeStream(await dir.getFileHandle(soName(sid), { create: true }), memfsSource(`${SO_MEMFS}/${soName(sid)}`));
      return;
    }
    const data: Uint8Array = py.FS.readFile(`${SO_MEMFS}/${soName(sid)}`);
    const h = await ((await dir.getFileHandle(soName(sid), { create: true })) as any).createSyncAccessHandle();
    try {
      h.truncate(0);
      h.write(data, { at: 0 });
      h.flush();
    } finally {
      h.close();
    }
  } catch (e) {
    console.warn('start over: kept columns not in browser storage', e);
  }
}

/** Before session.replay: the files of its "Started over" entries back in MEMFS, from browser storage, when Python
 *  doesn't have them (it restarted since). */
async function soRestore(entries: unknown) {
  for (const e of Array.isArray(entries) ? entries : []) {
    const sid = soId(e);
    if (!sid) continue;
    const path = `${SO_MEMFS}/${soName(sid)}`;
    if (py.FS.analyzePath(path).exists) continue;
    try {
      const fh = await (await soStore()).getFileHandle(soName(sid));
      if (root.active === 'folder') {
        py.FS.mkdirTree(SO_MEMFS);
        await blobToMemfs(await fh.getFile(), path);
        continue;
      }
      const h = await (fh as any).createSyncAccessHandle();
      try {
        const buf = new Uint8Array(h.getSize());
        h.read(buf, { at: 0 });
        py.FS.mkdirTree(SO_MEMFS);
        py.FS.writeFile(path, buf);
      } finally {
        h.close();
      }
    } catch {
      /* not stored: Python says so (start_over.GONE) */
    }
  }
}

/** merge.stage (JS + Python): a merge input that is not the open dataset, from its browser copy or its source, staged
 *  to MEMFS and read by Python (merge.add_input), then the staged file is freed (one at a time in the JS heap). */
async function mergeStage(id: number, p: { key: string; name: string; snapshot?: string; snapshot_place?: Place; source?: DatasetSource; max_barcodes?: number | null }): Promise<string> {
  emit({ type: 'progress', label: `Reading ${p.name}` }, id);
  if (p.snapshot) return withSnapshotFile(p.snapshot, 'datasets', (path) => call('merge.add_input', { key: p.key, path }), p.snapshot_place);
  if (!p.source) throw { type: 'ValueError', message: `No source for ${p.name}` } satisfies BackendErrorInfo;
  const staged = await stageDataset(id, p.source);
  try {
    return await call('merge.add_input', { key: p.key, path: staged.path, max_barcodes: p.max_barcodes ?? null, ...fmtParam(staged) });
  } finally {
    // a staged copy in /data (a folder mounted or a URL read in place is not a copy)
    if (staged.path.startsWith('/data/')) clearDir('/data');
  }
}

/** the running packages.install's downloads, aborted by Cancel */
let installAbort: AbortController | null = null;

/** packages.install (JS + Python): load a feature's packages from the bundle, then let Python
 *  check the imports and rebuild the session. Progress label "Installing <feature>". */
async function installFeature(id: number, feature: string): Promise<string> {
  const opt = manifest?.optional?.[feature];
  if (!opt) return JSON.stringify({ ok: false, error: { type: 'InstallFailed', message: `${feature} is not in this build` } });
  const label = `Installing ${feature}`;
  emit({ type: 'progress', label, done: 0, total: opt.bytes }, id);
  const errors: string[] = [];
  // Cancel (`cancel-install`) aborts the package downloads: loadPackage rejects, nothing more is loaded
  const abort = (installAbort = new AbortController());
  // a feature's wheels already on this device count as progress too (they load at once)
  const untrack = trackFetch([packagesUrl], (net, cached) => emit({ type: 'progress', label, done: net + cached, total: opt.bytes }, id), abort.signal);
  try {
    await py.loadPackage(opt.packages, { messageCallback: () => {}, errorCallback: (m: string) => errors.push(m) });
  } catch (e) {
    errors.push(String(e));
  } finally {
    untrack();
    installAbort = null;
  }
  const out = await call('packages.installed', { feature, errors });
  // cancelled too late to matter: the feature is installed after all
  if (abort.signal.aborted && !JSON.parse(out).ok) return JSON.stringify({ ok: false, error: { type: 'Cancelled', message: 'Install canceled' } });
  return out;
}

/** result.xlsx: sclab writes the workbook to MEMFS; the bytes go to the page as a transfer, not JSON. */
async function resultXlsx(key: string): Promise<{ result: { filename: string; bytes: Uint8Array } } | string> {
  const path = `/export/${key.replace(/[^\w.-]/g, '_')}.xlsx`;
  py.FS.mkdirTree('/export');
  const out = await call('result.xlsx_write', { key, path });
  const res = JSON.parse(out);
  if (!res.ok) return out;
  try {
    const bytes: Uint8Array = py.FS.readFile(path);
    return { result: { filename: res.result.filename, bytes } };
  } finally {
    py.FS.unlink(path);
  }
}

/** dataset.export_h5ad: anndata writes the file to MEMFS; the bytes go to the page as a transfer, then the file is freed. */
async function datasetExportH5ad(): Promise<{ result: { bytes: Uint8Array } } | string> {
  const path = '/export/dataset.h5ad';
  py.FS.mkdirTree('/export');
  try {
    const out = await call('dataset.export_h5ad', { path });
    if (!JSON.parse(out).ok) return out;
    return { result: { bytes: py.FS.readFile(path) } };
  } finally {
    try {
      py.FS.unlink(path);
    } catch {
      /* never written */
    }
  }
}

/** plot.* (coords, color, keep_mask), genes.*, result.dotplot, pseudotime.fit_dots, debug.umap_grid: the handler leaves numpy arrays in sclab_web.rpc's buffers and returns their metadata; the arrays go to the
 *  page as typed arrays (copied out of the wasm heap once, then transferred), not as JSON lists. */
async function withBuffers(method: string, params: unknown): Promise<{ result: unknown; transfer: Transferable[] } | string> {
  const out = await call(method, params);
  const res = JSON.parse(out);
  if (!res.ok) return out;
  // call through the module: an attribute proxy is borrowed from it and dies with it (Pyodide destroys borrowed
  // proxies with their parent), so the module is destroyed only after the call. The arrays come as files (see call).
  const prefix = `/tmp/rpc-buffers-${++replySeq}`;
  const mod = py.pyimport('sclab_web.rpc');
  let count: number;
  try {
    count = Number(mod.take_buffers_to(prefix));
  } finally {
    mod.destroy();
  }
  const meta = JSON.parse(utf8.decode(takeFile(`${prefix}.json`))) as { name: string; dtype: string; n: number }[];
  const arrays: Record<string, ArrayBufferView> = {};
  for (let i = 0; i < count; i++) {
    const bytes = takeFile(`${prefix}.${i}`);
    const { name, dtype, n } = meta[i];
    const T = TYPED[dtype];
    if (!T) throw new Error(`Unexpected buffer dtype ${dtype} (${name})`);
    // its own ArrayBuffer at offset 0 (aligned, transferable)
    const own = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
    arrays[name] = new T(own, 0, n);
  }
  return { result: { ...res.result, ...arrays }, transfer: Object.values(arrays).map((a) => a.buffer as ArrayBuffer) };
}

// ---------------------------------------------------------------- Save to S3
// Python writes the file into MEMFS (dataset.export_h5ad, gzip; or dataset.export_zarr, a folder), then the worker reads
// it back in parts straight from MEMFS and uploads them: the file never goes through Python -> JS as one buffer (Pyodide
// copies those wrongly above 2 GB of heap). The write holds the request queue (Python); the upload does not, so plots
// still answer while it runs. A failed upload that can resume (network lost, expired credentials) keeps its file and
// its upload state here under the job id until s3.resume or s3.discard.

interface SaveJob {
  job: string;
  target: S3Target;
  fmt: 'h5ad' | 'zarr';
  /** the MEMFS folder holding what is uploaded (freed after) */
  dir: string;
  /** the .h5ad file, or the .zarr folder */
  path: string;
  total: number;
  replace: boolean;
  partSize?: number;
  resume: MultipartState | TreeState | null;
}

const saves = new Map<string, SaveJob>();
let uploadAbort: AbortController | null = null;
/** Cancel arrived while Python was still writing: the upload doesn't start. */
let cancelBeforeUpload = false;

const memfsSource = (path: string) => memfsSourceOf(py.FS as unknown as MemFS, path);
const walkFiles = (root: string) => walkFilesOf(py.FS as unknown as MemFS, root);

function freeSave(j: SaveJob) {
  saves.delete(j.job);
  try {
    clearDir(j.dir);
    py.FS.rmdir(j.dir);
  } catch {
    /* gone */
  }
}

/** s3.save, the Python part (queued): write the dataset into MEMFS. */
async function s3Write(id: number, p: ParamsOf<'s3.save'>): Promise<SaveJob> {
  const old = saves.get(p.job);
  if (old) freeSave(old);
  const dir = `/export/s3-${p.job.replace(/[^\w.-]/g, '_')}`;
  clearDir(dir);
  const name = (p.target.key.split('/').pop() || 'dataset').replace(/[/\\]/g, '_');
  const path = `${dir}/${name}`;
  emit({ type: 'progress', label: 'Writing' }, id);
  const out =
    p.fmt === 'zarr'
      ? await call('dataset.export_zarr', { path })
      : p.copy
        ? await withSnapshotFile(p.copy.id, p.copy.dir ?? 'datasets', (src) => call('snapshot.compress', { src, dst: path }), (p.copy.dir ?? 'datasets') === 'datasets' ? p.copy.place : undefined)
        : await call('dataset.export_h5ad', { path });
  const res = JSON.parse(out);
  if (!res.ok) {
    clearDir(dir);
    throw res.error;
  }
  const total = p.fmt === 'zarr' ? walkFiles(path).reduce((s, f) => s + f.src.size, 0) : py.FS.stat(path).size;
  return { job: p.job, target: p.target, fmt: p.fmt, dir, path, total, replace: !!p.replace, partSize: p.partSize, resume: null };
}

/** s3.save / s3.resume, the upload (not queued): from MEMFS in parts; a resumable failure keeps the job. */
async function s3Upload(id: number, j: SaveJob): Promise<{ bytes: number; files: number }> {
  if (cancelBeforeUpload) {
    cancelBeforeUpload = false;
    freeSave(j);
    throw { type: 'Cancelled', message: 'Upload canceled' } satisfies BackendErrorInfo;
  }
  const ac = (uploadAbort = new AbortController());
  const url = objectUrl({ ...j.target, prefix: '' }, j.target.key);
  const opts = {
    signal: ac.signal,
    partSize: j.partSize,
    onProgress: (done: number) => emit({ type: 'progress', label: 'Uploading', done, total: j.total }, id),
  };
  let files = 1;
  try {
    if (j.fmt === 'h5ad') await uploadObject(url, memfsSource(j.path), { ...opts, contentType: 'application/x-hdf5' }, (j.resume as MultipartState | null) ?? null);
    else {
      const tree = walkFiles(j.path);
      files = tree.length;
      await uploadTree(url, tree, opts, (j.resume as TreeState | null) ?? null);
      if (j.replace) await prune(j.target, `${j.target.key}/`, new Set(tree.map((f) => `${j.target.key}/${f.rel}`)));
    }
    freeSave(j);
    return { bytes: j.total, files };
  } catch (e) {
    if (!(e instanceof UploadError)) {
      freeSave(j);
      throw e;
    }
    if (e.kind === 'cancelled') {
      freeSave(j);
      throw { type: 'Cancelled', message: 'Upload canceled' } satisfies BackendErrorInfo;
    }
    const resumable = (e.kind === 'network' || e.kind === 'expired') && !!e.resume;
    if (resumable) {
      j.resume = e.resume!;
      saves.set(j.job, j);
    } else freeSave(j);
    throw {
      type: 'S3Upload',
      message: e.message,
      upload: { kind: e.kind, done: e.done, total: j.total, resumable, ...(e.code ? { code: e.code } : {}) },
    } satisfies BackendErrorInfo;
  } finally {
    if (uploadAbort === ac) uploadAbort = null;
  }
}

async function s3Resume(id: number, job: string) {
  const j = saves.get(job);
  if (!j) throw { type: 'S3Upload', message: 'Nothing to resume', upload: { kind: 'other', done: 0, total: 0, resumable: false } } satisfies BackendErrorInfo;
  return s3Upload(id, j);
}

async function s3Discard(job: string) {
  const j = saves.get(job);
  if (!j) return {};
  if (j.resume) await discard(objectUrl({ ...j.target, prefix: '' }, j.target.key), j.resume);
  freeSave(j);
  return {};
}

/** A request that answers outside the queue (its Python part, if any, was queued by the caller). */
async function respond(id: number, method: string, work: Promise<unknown>) {
  try {
    post({ kind: 'response', id, ok: true, result: await work });
  } catch (e) {
    post({ kind: 'response', id, ok: false, error: toError(e) });
  } finally {
    memory(MEASURE.has(method));
    pending--;
    settleLater();
  }
}

/** The layer roles of an open (the size check's Layer roles, a reopen's): only the keys sent, so an absent one leaves the
 *  recorded roles and a null analyze (Decide later) still passes. */
function exprParams(params: { roles?: unknown; analyze?: string | null }): Record<string, unknown> {
  return { ...(params.roles !== undefined ? { roles: params.roles } : {}), ...(params.analyze !== undefined ? { analyze: params.analyze } : {}) };
}

async function route(id: number, method: string, params: any): Promise<string | { result: unknown; transfer?: Transferable[] }> {
  if (method === 'files.read_preview') return call('files.preview_path', { path: await mountFile(params.sha256) });
  // bytes posted as bytes (handle transfers them): through JSON a Uint8Array would arrive as a plain object
  if (method === 'files.read') return { result: await filesCall(id, method, params) };
  if (method.startsWith('files.')) return ok(await filesCall(id, method, params));
  // the generated code reads library files by their current names
  if (method === 'session.code') {
    const files = await lib().then((l) => l.list()).catch(() => []);
    return call(method, { names: Object.fromEntries(files.map((f) => [f.sha256, f.name])) });
  }
  if (method === 'session.replay') await soRestore(params.entries);
  if (LOCALIZE.has(method)) params = await localize(params);
  if (method === 'result.xlsx') return resultXlsx(params.key);
  if (method === 'dataset.export_h5ad') return datasetExportH5ad();
  if (method === 'plot.coords' || method === 'plot.color' || method === 'plot.keep_mask' || method === 'result.dotplot' || method === 'pseudotime.fit_dots' || method === 'genes.by_group' || method === 'genes.trend' || method === 'debug.umap_grid' || method === 'viewer.temp_score') return withBuffers(method, params);
  if (method === 'packages.install') {
    if (!params.feature) throw { type: 'Unsupported', message: 'Custom installs · kernel only' } satisfies BackendErrorInfo;
    return installFeature(id, params.feature);
  }
  // the viewer's pseudobulk methods: their package, from this build's own wheels, on first use
  if (method === 'viewer.load_method') {
    const feature = ({ limma: 'pylimma', edger: 'edgepython', deseq2: 'pydeseq2' } as Record<string, string>)[params.method];
    if (!feature) throw { type: 'ValueError', message: `Unknown method ${params.method}` } satisfies BackendErrorInfo;
    return installFeature(id, feature);
  }
  if (method === 'snapshot.status') return ok(await snapshotStatus());
  if (method === 'snapshot.save') return ok(await snapshotSave(params.id, params.dir, params.meta, params.place));
  if (method === 'snapshot.restore') {
    const { id: snap, workflow, dir, place, ...own } = params;
    return snapshotRestore(snap, workflow ?? null, dir, own, place);
  }
  if (method === 'snapshot.list') return ok(await snapshotList(params.dir));
  if (method === 'snapshot.delete') return ok(await snapshotDelete(params.id, params.dir, params.place, !!params.record_only));
  if (method === 'snapshot.copy') return ok(await snapshotCopy(params.from, params.to, params.dir, params.meta, params.from_place, params.place));
  if (method === 'snapshot.annotate') {
    const at = params.place ?? (await placeOf(params.id).catch(() => null));
    if (at === 'folder') await annotateFolderCopy(await snapDir('datasets', 'folder'), params.id, { name: params.name, source: params.source }, params.meta);
    else if (at === 'browser') await annotateRecord(await snapDir('datasets', 'browser'), params.id, { name: params.name, source: params.source }, params.meta);
    return ok({});
  }
  if (method === 'snapshot.export') return snapshotExport(params.id, params.dir, params.place);
  if (method === 'memory.report') return memoryReport();
  if (method === 'memory.drop_restore_points') return ok(await dropRestorePoints(params.keep_latest ?? true));
  if (method === 'merge.stage') return mergeStage(id, params);
  if (method === 'dataset.stage') return ok(await stageDataset(id, params.source));
  if (method === 'table.upload') return ok(await uploadTable(id, params));
  if (method === 'resources.get') return resourceGet(id, params.name);
  // the size check's heap: what is allocated now, not the wasm size (see liveBytes)
  if (method === 'estimate.pipeline') return call(method, { ...params, heap_bytes: params.heap_bytes ?? liveBytes() ?? py._module.HEAPU8.buffer.byteLength });
  if (method === 'dataset.open' && params.source) {
    // one-shot: stage, then open
    const staged = await stageDataset(id, params.source);
    emit({ type: 'progress', label: 'Reading dataset' }, id);
    return call('dataset.open', { path: staged.path, name: staged.name, max_barcodes: params.max_barcodes ?? null, workflow: params.workflow ?? null, ...fmtParam(staged), ...exprParams(params) });
  }
  if (method === 'dataset.open') {
    emit({ type: 'progress', label: 'Reading dataset' }, id);
    // origin: a dataset moved from the kernel (backend switch) keeps what the generated code reads
    return call('dataset.open', { path: params.staged.path, name: params.staged.name, max_barcodes: params.max_barcodes ?? null, workflow: params.workflow ?? null, ...(params.origin ? { origin: params.origin } : {}), ...fmtParam(params.staged), ...exprParams(params) });
  }
  if (method === 'dataset.start_over') {
    const out = await call(method, params);
    await soKeep(out);
    return out;
  }
  if (method === 'dataset.view') {
    const staged: StagedFile = params.staged ?? (await stageDataset(id, params.source));
    emit({ type: 'progress', label: 'Reading metadata' }, id);
    return call('dataset.view', { path: staged.path, name: staged.name, workflow: params.workflow ?? null, ...fmtParam(staged), ...exprParams(params), ...(params.dense_genes ? { dense_genes: true } : {}) });
  }
  return call(method, params);
}

async function handle(id: number, method: string, params: unknown) {
  current = id;
  try {
    const out = await route(id, method, params);
    if (typeof out !== 'string') {
      const bytes = (out.result as { bytes?: Uint8Array }).bytes;
      post({ kind: 'response', id, ok: true, result: out.result }, out.transfer ?? (bytes ? [bytes.buffer] : []));
      return;
    }
    const res = JSON.parse(out);
    post(res.ok ? { kind: 'response', id, ok: true, result: res.result } : { kind: 'response', id, ok: false, error: res.error });
  } catch (e) {
    post({ kind: 'response', id, ok: false, error: toError(e) });
  } finally {
    current = null;
    memory(MEASURE.has(method));
    pending--;
    settleLater();
  }
}

/** Pyodide's fatal error (it marks the error `pyodide_fatal_error`; nothing runs after it): the page is told once,
 *  after the answer under way, so the calls still waiting fail and the storage lock frees. */
let fatalSent = false;
function fatalCheck(e: unknown) {
  if (fatalSent || !(e && typeof e === 'object' && (e as { pyodide_fatal_error?: boolean }).pyodide_fatal_error)) return;
  fatalSent = true;
  queueMicrotask(() => post({ kind: 'fatal' }));
}
// a fatal error outside a request (a callback, the warm-up); any other uncaught error leaves the worker running
self.addEventListener('error', (ev) => fatalCheck((ev as ErrorEvent).error));
self.addEventListener('unhandledrejection', (ev) => fatalCheck((ev as PromiseRejectionEvent).reason));

function toError(e: unknown): BackendErrorInfo {
  fatalCheck(e);
  if (e && typeof e === 'object' && 'type' in e && 'message' in e) return e as BackendErrorInfo;
  const err = e as Error;
  return { type: err?.name === 'PythonError' ? 'PythonError' : 'BackendError', message: String(err?.message ?? e), traceback: err?.stack };
}

self.onmessage = (ev: MessageEvent<WireToWorker>) => {
  const m = ev.data;
  if (m.kind === 'boot') {
    boot(m.base, m.interruptBuffer).then(
      (env) => {
        post({ kind: 'booted', env });
        void warm();
      },
      (e) => {
        const error = toError(e);
        emit({ type: 'boot', phase: bootPhase, status: 'failed', message: error.message }, null);
        post({ kind: 'boot-failed', error });
      },
    );
  } else if (m.kind === 'cancel-install') {
    // not queued: the install holds the queue while it downloads
    installAbort?.abort();
  } else if (m.kind === 'cancel-table') {
    // not queued: the download holds the queue
    tableAbort?.abort();
  } else if (m.kind === 's3-auth') {
    s3Auths = m.list;
  } else if (m.kind === 'storage-root') {
    // the place new data goes and the connected folder (storage/place.ts); the Files library is opened again there
    root.set(m.folder, m.active, m.name);
    library = null;
  } else if (m.kind === 'cancel-upload') {
    if (uploadAbort) uploadAbort.abort();
    else cancelBeforeUpload = true;
  } else if (m.kind === 'request' && m.method === 's3.save') {
    // the write holds the queue (Python); the upload runs beside it
    pending++;
    cancelBeforeUpload = false; // here, not when the write starts: a Cancel while it waits in the queue counts
    const p = m.params as ParamsOf<'s3.save'>;
    const written = queue.user(async () => {
      current = m.id;
      try {
        return await s3Write(m.id, p);
      } finally {
        current = null;
      }
    });
    void respond(m.id, m.method, written.then((j) => s3Upload(m.id, j)));
  } else if (m.kind === 'request' && (m.method === 's3.resume' || m.method === 's3.discard')) {
    pending++;
    const job = (m.params as { job: string }).job;
    void respond(m.id, m.method, m.method === 's3.resume' ? s3Resume(m.id, job) : s3Discard(job));
  } else if (m.kind === 'request') {
    // one request at a time: Python is single-threaded
    pending++;
    void queue.user(() => handle(m.id, m.method, m.params));
  }
};
