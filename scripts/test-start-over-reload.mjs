// Start over after a page reload (docs/contracts/start-over.md "Decisions"): a dataset loaded from its stored copy, or
// adopted from a Jupyter kernel, takes its entry's source back (with the History length, barcode cap and shape a read of
// it gives), when this backend can read it again; else Start over stays off with "The original file isn't available".
// The app's state in node, no DOM, no Python: each page load is a fresh import of the bundle (the same localStorage);
// the browser's Python is MockBackend (its browser storage carried over the reload), the kernel is
// scripts/fake-jupyter.mjs with MockBackend in live mode as its Python.
// Checks:
//   - the browser: reload -> load a stored copy (the Datasets page's Load, "In this browser"'s Open) -> Start over on for
//     a URL and an S3 object in a connected bucket (the source, the History length at open, dataset.stage and
//     dataset.start_over run); off with its reason for a file from this computer, a server file (the kernel's), an S3
//     bucket whose session-only key is gone;
//   - a kernel: reattach (the kernel's datasets adopted) -> Start over on for a server file and a URL (re-read from there),
//     off for a file uploaded from this computer;
//   - restageSource (storage/records.ts): which entry sources each backend reads again.
//
//   node scripts/test-start-over-reload.mjs
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { browserFetch, reachFrom } from './browser-fetch.mjs';
import { startFakeJupyter } from './fake-jupyter.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'start-over-reload-'));
const APP = '0.1.0-dev.17';
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify(APP) },
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/start-over-reload.entry.ts'), formats: ['es'], fileName: 'state' }, rollupOptions: { output: { codeSplitting: false } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: ORIGIN, href: `${ORIGIN}/?backend=mock` };
let store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };

/** A page load: the app's modules evaluated afresh (what a reload does), the same localStorage. */
let loads = 0;
const page = () => import(`${pathToFileURL(join(out, 'state.js')).href}?load=${++loads}`);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (P, cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await sleep(20);
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(P.toasts.msgs.slice(-3).map((m) => m.text))} · cur ${P.datasets.current?.name} · busy ${P.steps.busy}`);
};
const section = (s) => console.log(`ok ${s}`);
const lastToast = (P) => P.toasts.msgs[P.toasts.msgs.length - 1]?.text;
/** every backend call of a page: [method, params] */
function record(P) {
  const calls = [];
  const b = P.runtime.backend;
  const real = b.call.bind(b);
  b.call = (method, params, opts) => (calls.push([method, params]), real(method, params, opts));
  return calls;
}
const paramsOf = (calls, m) => calls.filter(([x]) => x === m).map(([, p]) => p);

async function open(P, src) {
  await P.dataset.prepare(src);
  await until(P, () => P.dataset.pending?.phase === 'check' || !!P.dataset.error, `size check of ${src.name ?? src.url ?? src.file?.name}`);
  await P.openPending(null);
  await until(P, () => !P.dataset.pending && !P.steps.busy && !!P.datasets.current, `open ${src.name ?? src.url ?? src.file?.name}`);
  await P.records.idle();
}

/** A step that changes the data (QC), then the dataset's stored copy (as a session's idle copy writes it). */
async function stepAndCopy(P) {
  const run = await P.runtime.backend.call('step.run', { step: 'qc', params: {} });
  P.dataset.summary = run.summary;
  if (!P.datasets.noStore) await P.datasets.saveCopy(P.datasets.current, true);
  await P.records.idle();
}

/** The Datasets page's Load of entry `name` after a reload: listed from its stored copy, then loaded. */
async function loadStored(P, name) {
  const e = P.records.list.find((x) => x.name === name);
  ok(e?.copy, `${name}: an entry with a stored copy`);
  const c = { id: e.copy.id, name: e.name, n_obs: e.shape?.[0] ?? null, n_vars: e.shape?.[1] ?? null, bytes: e.copy.bytes, saved_at: e.copy.saved_at, ...(e.source ? { source: { kind: e.source.kind, label: e.source.label } } : {}) };
  const r = P.datasets.listStored(c, e.id);
  await P.datasets.pick(r.id, 'datasets', P.datasets.none);
  await until(P, () => P.datasets.currentId === r.id && !P.steps.busy && !!P.dataset.summary, `${name} loaded from its stored copy`);
  await P.records.idle();
  return r;
}

/** Start over (Clear all), then the calls it made. */
async function runStartOver(P, calls) {
  calls.length = 0;
  await P.startOver.open();
  ok(P.startOver.form, 'the dialog opens');
  P.startOver.form.mode = 'clear';
  await P.startOver.run();
  await until(P, () => !P.steps.busy, 'start over done');
  eq(lastToast(P), P.SO_TEXT.done(0), 'toast: Started over');
  eq(P.dataset.summary.history.at(-1).step, 'Started over', 'History ends with Started over');
  return calls;
}

// ================================================================ the browser: stored copies

const S3PUB = { endpoint: 'https://s3.example.test', bucket: 'lab', style: 'path' };
const S3PRIV = { endpoint: 'https://s3.example.test', bucket: 'locked', style: 'path' };
const opened = {};
{
  const A = await page();
  await A.runtime.boot();
  A.s3conn.touch(S3PUB);
  const srcs = {
    pbmc: { kind: 'url', url: 'http://example.test/pbmc.h5ad' },
    lung: { kind: 'url', url: A.objectUrl({ ...S3PUB, prefix: 'lung/' }, 'lung/lung.h5ad'), name: 'lung.h5ad', s3: { ...S3PUB, prefix: 'lung/' } },
    vault: { kind: 'url', url: A.objectUrl({ ...S3PRIV, prefix: 'a/' }, 'a/vault.h5ad'), name: 'vault.h5ad', s3: { ...S3PRIV, prefix: 'a/' } },
    local: { kind: 'file', file: new File([new Uint8Array(64)], 'local.h5ad') },
    srv: { kind: 'server', path: 'data/srv.h5ad', name: 'srv.h5ad', where: 'localhost:8888/data/', bytes: 64 },
  };
  for (const [name, src] of Object.entries(srcs)) {
    await open(A, src);
    eq(A.datasets.current.name, name, `${name} open`);
    opened[name] = { hist: A.dataset.openHistLen, shape: A.dataset.openShape, cap: A.dataset.maxBarcodes };
    ok(A.dataset.openHistLen > 0, `${name}: the file's own History (${A.dataset.openHistLen} rows)`);
    await stepAndCopy(A);
    ok(A.dataset.summary.history.length > opened[name].hist, `${name}: a step since open`);
  }
  // the reload: browser storage stays; a bucket whose key was kept for the session only has lost it
  const kept = A.runtime.backend;
  store.set('sclab.s3.buckets', JSON.stringify([...JSON.parse(store.get('sclab.s3.buckets')), { ...S3PRIV, at: Date.now(), auth: { keyId: 'AKIDEXAMPLE', region: 'us-east-1', access: 'ro', remember: false, token: false } }]));

  const B = await page();
  for (const k of ['dsSnaps', 'dsLin', 'dsRecords']) B.runtime.backend[k] = kept[k];
  await B.runtime.boot();
  const calls = record(B);
  const T = B.SO_TEXT;
  eq(B.records.list.map((e) => [e.name, e.source?.kind]), [['pbmc', 'url'], ['lung', 's3'], ['vault', 's3'], ['local', 'file'], ['srv', 'server']], 'the records after the reload');

  // ---- a URL: its source back, Start over on and reading it again
  await loadStored(B, 'pbmc');
  eq(B.dataset.source, { kind: 'url', url: 'http://example.test/pbmc.h5ad', name: 'pbmc.h5ad' }, 'pbmc: its URL is the source again');
  eq([B.dataset.openHistLen, B.dataset.openShape, B.dataset.maxBarcodes], [opened.pbmc.hist, opened.pbmc.shape, opened.pbmc.cap], 'pbmc: the History length, shape and cap a read of the file gives');
  eq(B.startOver.block, '', 'pbmc: Start over on');
  const restore = paramsOf(calls, 'snapshot.restore').at(-1);
  eq([restore.source, restore.max_barcodes], ['pbmc.h5ad', opened.pbmc.cap], 'the backend reads the copy with the source the generated code reads');
  await runStartOver(B, calls);
  eq(paramsOf(calls, 'start_over.columns')[0].since, opened.pbmc.hist, 'Cell columns: those since the file was opened');
  eq(paramsOf(calls, 'dataset.stage').map((p) => p.source), [{ kind: 'url', url: 'http://example.test/pbmc.h5ad', name: 'pbmc.h5ad' }], 'the URL staged again');
  eq(paramsOf(calls, 'dataset.start_over').length, 1, 'dataset.start_over ran');
  section('browser · reload · stored copy of a URL · Start over on');

  // ---- an S3 object in a bucket connected here ("In this browser"'s Open)
  const lung = B.records.list.find((e) => e.name === 'lung');
  await B.datasets.openStored({ id: lung.copy.id, name: 'lung', n_obs: lung.shape[0], n_vars: lung.shape[1], bytes: lung.copy.bytes, saved_at: lung.copy.saved_at, source: { kind: 's3', label: lung.source.label } });
  await until(B, () => B.datasets.current?.name === 'lung' && !B.steps.busy, 'lung open from this browser');
  await B.records.idle();
  eq(B.dataset.source, { kind: 'url', url: 'https://s3.example.test/lab/lung/lung.h5ad', name: 'lung.h5ad', s3: { ...S3PUB, prefix: 'lung/' } }, 'lung: its S3 object is the source again (an unsigned URL)');
  eq([B.dataset.openHistLen, B.startOver.block], [opened.lung.hist, ''], 'lung: History length at open; Start over on');
  await runStartOver(B, calls);
  const staged = paramsOf(calls, 'dataset.stage').map((p) => p.source.url);
  eq(staged, ['https://s3.example.test/lab/lung/lung.h5ad'], 'the S3 object staged again (signed where it is fetched)');
  ok(!JSON.stringify(calls).includes('X-Amz') && !JSON.stringify(B.dataset.summary.history).includes('s3.example.test'), 'no signature in any call, no address in History');
  section('browser · reload · stored copy of an S3 object · Start over on');

  // ---- sources this page can't read again: off, with the reason
  for (const [name, why] of [
    ['local', 'a file from this computer'],
    ['srv', "a server file (the kernel's)"],
    ['vault', "an S3 bucket whose session-only key is gone"],
  ]) {
    await loadStored(B, name);
    eq([B.dataset.source, B.startOver.block], [null, T.noSource], `${name}: ${why}: no source, Start over off ("${T.noSource}")`);
    eq(B.dataset.openHistLen, B.dataset.summary.history.length, `${name}: as before, the copy's History is where it starts`);
  }
  section('browser · reload · unreachable sources stay off');
}

// ================================================================ a Jupyter kernel: reattach adopts its datasets

{
  store = new Map(); // another browser profile: records of its own
  const K = await page();
  const pyDir = join(root, 'src/py/sclab_web');
  const appFiles = Object.fromEntries(readdirSync(pyDir).filter((f) => K.KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
  const fetchPage = browserFetch({ origin: ORIGIN });
  const tabStorage = new Map();
  K.backendFactories.kernel = (profile) =>
    new K.KernelBackend(profile, {
      appVersion: APP,
      sources: async () => appFiles,
      timeout: 5000,
      deps: {
        fetch: fetchPage,
        reach: reachFrom(),
        WebSocket: globalThis.WebSocket,
        storage: { getItem: (k) => tabStorage.get(k) ?? null, setItem: (k, v) => tabStorage.set(k, String(v)), removeItem: (k) => tabStorage.delete(k) },
        cookie: () => '',
        pageOrigin: ORIGIN,
        backoff: [10, 10, 10, 10, 10],
        navigationType: () => 'navigate',
      },
    });
  const TOKEN = 'tok-reload-1234';
  const fake = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP, allowOrigin: ORIGIN });
  const py = new K.MockBackend();
  py.liveMode = true;
  fake.fallback = (method, p) => py.call(method, p);
  for (const m of ['dataset.open', 'dataset.view'])
    fake.handlers[m] = (p) => py.call(m, { staged: { path: p.path, name: p.name, bytes: 1 }, max_barcodes: p.max_barcodes ?? null, workflow: p.workflow ?? null, replace: !!p.replace, ...(p.activate === false ? { activate: false } : {}) });
  try {
    await K.runtime.boot();
    const c = await K.kernelUi.connect(fake.baseUrl, TOKEN, false);
    eq([c.ok, K.runtime.backend.kind], [true, 'kernel'], 'connected to the kernel');
    const host = new URL(fake.baseUrl).host;
    const calls = record(K);
    const T = K.SO_TEXT;
    const srcs = {
      pbmc: { kind: 'server', path: 'data/pbmc.h5ad', name: 'pbmc.h5ad', where: `${host}/data/`, bytes: 64 },
      bladder: { kind: 'url', url: 'http://example.test/bladder.h5ad', name: 'bladder.h5ad' },
      local: { kind: 'file', file: new File([new Uint8Array(64)], 'local.h5ad') },
    };
    const kopened = {};
    for (const [name, src] of Object.entries(srcs)) {
      await open(K, src);
      eq(K.datasets.current.name, name, `kernel: ${name} open`);
      kopened[name] = { hist: K.dataset.openHistLen, shape: K.dataset.openShape };
      await stepAndCopy(K);
    }
    // a reload or a reattach: the tab's list is empty, the kernel's datasets are adopted (the one used last is current)
    await K.datasets.kernelChanged('attach');
    await until(K, () => K.datasets.current?.name === 'local' && !K.steps.busy, 'the kernel datasets adopted');
    await K.records.idle();
    eq(K.datasets.list.map((r) => r.name), ['pbmc', 'bladder', 'local'], 'all three adopted from the kernel');
    eq([K.dataset.source, K.startOver.block], [null, T.noSource], 'local (uploaded from this computer): no source, Start over off');

    const row = (name) => K.datasets.list.find((r) => r.name === name);
    await K.datasets.activate(row('pbmc').id);
    await until(K, () => K.datasets.current?.name === 'pbmc' && !K.steps.busy, 'pbmc current');
    await K.records.idle();
    eq(K.dataset.source, srcs.pbmc, 'pbmc: its server file is the source again');
    eq([K.dataset.openHistLen, K.dataset.openShape, K.startOver.block], [kopened.pbmc.hist, kopened.pbmc.shape, ''], 'pbmc: History length and shape at open; Start over on');
    eq(K.records.of(row('pbmc'))?.source?.path, 'data/pbmc.h5ad', 'pbmc: linked to its entry again (no second entry)');
    await runStartOver(K, calls);
    eq(paramsOf(calls, 'dataset.stage').map((p) => p.source), [srcs.pbmc], 'the server file read again in place');
    eq(paramsOf(calls, 'dataset.start_over').length, 1, 'dataset.start_over ran in the kernel');
    section('kernel · reattach · adopted server file · Start over on');

    await K.datasets.activate(row('bladder').id);
    await until(K, () => K.datasets.current?.name === 'bladder' && !K.steps.busy, 'bladder current');
    await K.records.idle();
    eq([K.dataset.source, K.dataset.openHistLen, K.startOver.block], [{ kind: 'url', url: 'http://example.test/bladder.h5ad', name: 'bladder.h5ad' }, kopened.bladder.hist, ''], 'bladder: its URL is the source again; Start over on');
    const before = fake.fetches.length;
    await runStartOver(K, calls);
    eq(fake.fetches.slice(before).map((p) => [p.url, p.trusted]), [['http://example.test/bladder.h5ad', true]], 'the kernel downloads the URL again');
    section('kernel · reattach · adopted URL · Start over on');
    eq(K.records.list.length, 3, 'no new entries for the adopted datasets');
  } finally {
    await fake.close?.();
  }
}

// ================================================================ restageSource: what each backend reads again

{
  const { recordsLib } = await page();
  const { restageSource } = recordsLib;
  ok(typeof restageSource === 'function', 'storage/records.ts exports restageSource');
  const browser = { kernelHost: null, s3: () => null };
  const kernel = { kernelHost: 'jhub.example.org', s3: () => null };
  const conn = (b) => (b === 'lab' ? { ...S3PUB } : null);
  const SRV = { kind: 'server', label: 'x.h5ad', path: 'data/x.h5ad', where: 'jhub.example.org/data/', bytes: 9 };
  eq(restageSource(SRV, kernel), { kind: 'server', path: 'data/x.h5ad', name: 'x.h5ad', where: 'jhub.example.org/data/', bytes: 9 }, 'a server file on its own server');
  eq(restageSource(SRV, browser), null, 'a server file in the browser: no');
  eq(restageSource(SRV, { ...kernel, kernelHost: 'other.example.org' }), null, 'a server file on another server: no');
  eq(restageSource({ ...SRV, where: undefined }, kernel), null, 'a server file of unknown server: no');
  const URLS = { kind: 'url', label: 'a.h5ad', url: 'https://data.example.org/a.h5ad' };
  for (const [here, w] of [[browser, 'browser'], [kernel, 'kernel']]) {
    eq(restageSource(URLS, here), { kind: 'url', url: 'https://data.example.org/a.h5ad', name: 'a.h5ad' }, `a plain URL: ${w}`);
    eq(restageSource({ kind: 'url', label: 'z', url: 'https://data.example.org/z', format: 'zarr' }, here), { kind: 'url', url: 'https://data.example.org/z', name: 'z', format: 'zarr' }, `a Zarr URL: ${w}`);
    eq(restageSource({ kind: 'url', label: 'q.h5ad' }, here), null, `a URL kept without its address (it had a query): ${w}`);
    eq(restageSource({ kind: 's3', label: 's3://lab/lung/x.h5ad' }, { ...here, s3: conn }), { kind: 'url', url: 'https://s3.example.test/lab/lung/x.h5ad', name: 'x.h5ad', s3: { ...S3PUB, prefix: 'lung/' } }, `an S3 object, bucket connected: ${w}`);
    eq(restageSource({ kind: 's3', label: 's3://lab/x.h5' }, { ...here, s3: conn }), { kind: 'url', url: 'https://s3.example.test/lab/x.h5', name: 'x.h5', s3: { ...S3PUB, prefix: '' } }, `an S3 object at the bucket's root: ${w}`);
    eq(restageSource({ kind: 's3', label: 's3://gone/x.h5ad' }, { ...here, s3: conn }), null, `an S3 object, bucket not connected here: ${w}`);
    eq(restageSource({ kind: 's3', label: 's3://lab/run1/filtered' }, { ...here, s3: conn }), null, `an S3 10x folder: ${w}`);
    eq(restageSource({ kind: 's3', label: 's3://lab/x.zarr' }, { ...here, s3: conn }), null, `an S3 Zarr: ${w}`);
    for (const k of ['file', 'dir', 'mtx']) eq(restageSource({ kind: k, label: 'x.h5ad' }, here), null, `${k} from this computer: ${w}`);
  }
  eq(restageSource(null, kernel), null, 'no source');
  section('restageSource');
}

console.log(`ok · ${n} checks on Start over after a reload`);
process.exit(0);
