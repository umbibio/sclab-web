/// <reference lib="webworker" />
// Pyodide Web Worker. Boots the self-hosted runtime (public/pyodide/, built by
// scripts/build-pyodide.mjs), installs the locked package set, imports sclab and serves
// requests by calling sclab_web.rpc.dispatch. Messages: see WireToWorker / WireFromWorker.
import type { BackendErrorInfo, BackendEvent, EnvInfo, WireFromWorker, WireToWorker } from '../protocol';

declare const self: DedicatedWorkerGlobalScope;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Pyodide = any;

const PY_FILES = import.meta.glob('../../../py/sclab_web/*.py', { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

let py: Pyodide = null;
let interrupt: Uint8Array | null = null;
let current: number | null = null; // request id whose logs we're collecting
let queue: Promise<unknown> = Promise.resolve();
let bootPhase: 'download' | 'start' = 'download';

const post = (m: WireFromWorker, transfer: Transferable[] = []) => self.postMessage(m, transfer);
const emit = (event: BackendEvent, id: number | null = current) => post({ kind: 'event', id, event });
const WASM_LIMIT = 4 * 2 ** 30;
const memory = () => py && emit({ type: 'memory', used: py._module.HEAPU8.buffer.byteLength, limit: WASM_LIMIT }, null);

// ---------------------------------------------------------------- download progress

/** Count bytes of every fetch under `base` so the boot screen can show "38 of 71 MB". */
function trackFetch(base: string, total: number) {
  const orig = self.fetch.bind(self);
  let done = 0;
  let last = 0;
  const tick = (force = false) => {
    const now = performance.now();
    if (force || now - last > 100) {
      last = now;
      emit({ type: 'boot', phase: 'download', status: 'running', done, total }, null);
    }
  };
  self.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await orig(input, init);
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(base) || !res.body) return res;
    const reader = res.body.getReader();
    const stream = new ReadableStream({
      async pull(ctrl) {
        const { done: end, value } = await reader.read();
        if (end) {
          tick(true);
          ctrl.close();
          return;
        }
        done += value.byteLength;
        tick();
        ctrl.enqueue(value);
      },
      cancel: (r) => reader.cancel(r),
    });
    return new Response(stream, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
  return () => {
    self.fetch = orig;
    return done;
  };
}

// ---------------------------------------------------------------- boot

interface Manifest {
  pyodide: string;
  sclab: string;
  total_bytes: number;
  packages: string[];
}

async function boot(base: string, buffer?: SharedArrayBuffer): Promise<EnvInfo> {
  const abs = new URL(base, self.location.href).href;
  const manifest: Manifest = await (await fetch(abs + 'manifest.json', { cache: 'no-cache' })).json();

  emit({ type: 'boot', phase: 'download', status: 'running', done: 0, total: manifest.total_bytes }, null);
  const untrack = trackFetch(abs, manifest.total_bytes);
  const { loadPyodide } = await import(/* @vite-ignore */ abs + 'pyodide.mjs');
  py = await loadPyodide({ indexURL: abs, lockFileURL: abs + 'sclab-lock.json', packageBaseUrl: abs });
  py.setStdout({ batched: (text: string) => emit({ type: 'log', stream: 'stdout', text }) });
  py.setStderr({ batched: (text: string) => emit({ type: 'log', stream: 'stderr', text }) });
  await py.loadPackage(manifest.packages, { messageCallback: () => {}, errorCallback: (m: string) => emit({ type: 'log', stream: 'stderr', text: m }, null) });
  const done = untrack();
  emit({ type: 'boot', phase: 'download', status: 'ok', done, total: done }, null);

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
  const res = JSON.parse(await call('env.info', {}));
  if (!res.ok) throw res.error;
  emit({ type: 'boot', phase: 'start', status: 'ok' }, null);
  memory();
  return res.result as EnvInfo;
}

// ---------------------------------------------------------------- requests

async function call(method: string, params: unknown): Promise<string> {
  if (interrupt) interrupt[0] = 0;
  const dispatch = py.pyimport('sclab_web').dispatch;
  try {
    return await dispatch(method, JSON.stringify(params ?? {}));
  } finally {
    dispatch.destroy?.();
  }
}

/** JS-side part of dataset.open: put the bytes in the Pyodide FS, then let Python read them. */
async function openDataset(id: number, params: { source: { kind: 'url'; url: string; name?: string } | { kind: 'file'; file: File } }) {
  const src = params.source;
  let name: string;
  let bytes: Uint8Array;
  if (src.kind === 'file') {
    name = src.file.name;
    emit({ type: 'progress', label: 'Reading file', done: 0, total: src.file.size }, id);
    bytes = new Uint8Array(await src.file.arrayBuffer());
  } else {
    name = src.name ?? decodeURIComponent(new URL(src.url, self.location.href).pathname.split('/').pop() || 'dataset');
    const res = await fetch(src.url);
    if (!res.ok) throw { type: 'HTTPError', message: `Could not download ${src.url}: HTTP ${res.status}` } satisfies BackendErrorInfo;
    const total = Number(res.headers.get('Content-Length')) || undefined;
    const chunks: Uint8Array[] = [];
    let done = 0;
    const reader = res.body!.getReader();
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      chunks.push(value);
      done += value.byteLength;
      emit({ type: 'progress', label: 'Downloading', done, total }, id);
    }
    bytes = new Uint8Array(done);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.byteLength;
    }
  }
  py.FS.mkdirTree('/data');
  // one dataset at a time: drop earlier files so MEMFS doesn't keep them in the JS heap
  for (const f of py.FS.readdir('/data')) if (f !== '.' && f !== '..') py.FS.unlink(`/data/${f}`);
  const path = `/data/${name.replace(/[/\\]/g, '_')}`;
  py.FS.writeFile(path, bytes);
  emit({ type: 'progress', label: 'Reading dataset' }, id);
  return call('dataset.open', { path, name });
}

async function handle(id: number, method: string, params: unknown) {
  current = id;
  try {
    const out = method === 'dataset.open' ? await openDataset(id, params as never) : await call(method, params);
    const res = JSON.parse(out);
    post(res.ok ? { kind: 'response', id, ok: true, result: res.result } : { kind: 'response', id, ok: false, error: res.error });
  } catch (e) {
    post({ kind: 'response', id, ok: false, error: toError(e) });
  } finally {
    current = null;
    memory();
  }
}

function toError(e: unknown): BackendErrorInfo {
  if (e && typeof e === 'object' && 'type' in e && 'message' in e) return e as BackendErrorInfo;
  const err = e as Error;
  return { type: err?.name === 'PythonError' ? 'PythonError' : 'BackendError', message: String(err?.message ?? e), traceback: err?.stack };
}

self.onmessage = (ev: MessageEvent<WireToWorker>) => {
  const m = ev.data;
  if (m.kind === 'boot') {
    boot(m.base, m.interruptBuffer).then(
      (env) => post({ kind: 'booted', env }),
      (e) => {
        const error = toError(e);
        emit({ type: 'boot', phase: bootPhase, status: 'failed', message: error.message }, null);
        post({ kind: 'boot-failed', error });
      },
    );
  } else if (m.kind === 'request') {
    // one request at a time: Python is single-threaded
    queue = queue.then(() => handle(m.id, m.method, m.params));
  }
};
