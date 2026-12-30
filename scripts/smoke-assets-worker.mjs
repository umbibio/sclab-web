// The "Web Worker" of scripts/smoke-assets.mjs: a node thread made to look like a browser's module worker (no process,
// a location, fetch with the CORS check, an in-memory Cache Storage), in which the built app's worker chunk runs as is.
// Modules imported from http URLs are the ones the main thread fetched from the servers (workerData.modules).
import { registerHooks } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';

const { workerUrl, modules } = workerData;

registerHooks({
  resolve(specifier, context, next) {
    const url = /^https?:/.test(specifier) || /^https?:/.test(context.parentURL ?? '') ? new URL(specifier, context.parentURL).href : null;
    return url && /^https?:/.test(url) ? { url, format: 'module', shortCircuit: true } : next(specifier, context);
  },
  load(url, context, next) {
    if (!/^https?:/.test(url)) return next(url, context);
    if (!(url in modules)) throw new Error(`import of an unexpected URL: ${url}`);
    parentPort.postMessage({ shim: 'import', url });
    return { format: 'module', source: modules[url], shortCircuit: true };
  },
});

const location = new URL(workerUrl);
const network = globalThis.fetch;
/** fetch as a page's: another origin must allow this one, and is sent no credentials. */
async function fetchWithCors(input, init) {
  const req = input instanceof Request ? input : null;
  const url = new URL(req ? req.url : input, location);
  if (url.origin === location.origin) return network(input, init);
  const mode = init?.mode ?? req?.mode ?? 'cors';
  const credentials = init?.credentials ?? req?.credentials ?? 'same-origin';
  if (mode !== 'cors' || credentials === 'include') throw new TypeError(`cross-origin fetch with mode ${mode}, credentials ${credentials}: ${url}`);
  const res = await network(input, init);
  if (!['*', location.origin].includes(res.headers.get('access-control-allow-origin'))) throw new TypeError(`CORS refused: ${url}`);
  return res;
}

const stored = new Map();
const cache = {
  match: async (key) => {
    const e = stored.get(typeof key === 'string' ? key : key.url);
    return e && new Response(e.bytes.slice(), { status: 200, headers: e.headers });
  },
  put: async (key, res) => void stored.set(typeof key === 'string' ? key : key.url, { bytes: new Uint8Array(await res.arrayBuffer()), headers: [...res.headers] }),
  keys: async () => [...stored.keys()].map((url) => new Request(url)),
  delete: async (key) => stored.delete(typeof key === 'string' ? key : key.url),
};

globalThis.self = globalThis;
// the worker's 'error' / 'unhandledrejection' listeners (Pyodide's fatal check): nothing fires them here
globalThis.addEventListener ??= () => {};
globalThis.location = location;
globalThis.fetch = fetchWithCors;
globalThis.caches = { open: async () => cache, keys: async () => ['sclab-runtime-v1'], delete: async () => false };
globalThis.WorkerGlobalScope = class {
  static [Symbol.hasInstance](x) {
    return x === globalThis;
  }
};
globalThis.postMessage = (m, transfer) => parentPort.postMessage(m, transfer);
// Pyodide takes a `process` for node
delete globalThis.process;

await import(workerUrl);
parentPort.on('message', (data) => {
  if (data.shim === 'cache') parentPort.postMessage({ shim: 'cache', keys: [...stored.keys()].map((k) => decodeURIComponent(k.split('/').pop())) });
  else globalThis.onmessage({ data });
});
parentPort.postMessage({ shim: 'ready' });
