// Real-backend smoke of the step queue: the app's stores (steps.svelte.ts, queue.svelte.ts) over Pyodide in node, through
// the rpc as the worker calls it (one call at a time, like the worker's queue; a step's run starts after a pause so that
// the app can queue meanwhile, as it does while the worker runs Python off the page's thread).
//   1. QC and Preprocess; then PCA running, Neighbors queued on the promised X_pca (offered before PCA wrote it), UMAP,
//      Cluster: all run in order, History linear.
//   2. PCA forced to fail: Neighbors, UMAP and Cluster not run ("PCA failed"), the independent QC queued between them
//      still runs; History holds the failed PCA (sclab records it) and QC, no not-run step.
//
//   node scripts/smoke-queue.mjs [data.h5ad]   (default $TMPDIR/synthetic_3k.h5ad)
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { rpcReply } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = process.argv[2] ?? join(process.env.TMPDIR ?? tmpdir(), 'synthetic_3k.h5ad');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'smoke-queue-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/smoke-queue.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'q.js' } } },
});
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/' };
const mem = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true }, configurable: true });
const M = await import(pathToFileURL(join(out, 'q.js')).href);
const { runtime, dataset, steps, queue, workflows, ui, BackendError } = M;

// ---------------------------------------------------------------- Python
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
for (const f of readdirSync(join(root, 'src/py/sclab_web')).filter((f) => f.endsWith('.py')))
  py.FS.writeFile(`${dir}/${f}`, readFileSync(join(root, 'src/py/sclab_web', f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap(`sclab ${py.runPython('sclab.__version__')}`);

// the worker's part: one call at a time; a step's run after a pause (Python off the page's thread in the app)
const RUN_PAUSE = 1500;
let chain = Promise.resolve();
const calls = [];
const rpc = (method, params) => {
  const p = chain.then(async () => {
    if (method === 'step.run') await new Promise((r) => setTimeout(r, RUN_PAUSE));
    calls.push(method === 'step.run' ? `run:${params.step}` : method);
    const res = JSON.parse(await rpcReply(py, method, params));
    if (!res.ok) throw new BackendError(res.error);
    return res.result;
  });
  chain = p.catch(() => {});
  return p;
};
const backend = {
  kind: 'pyodide',
  label: 'Python in node',
  canInterrupt: false,
  async boot() {
    return rpc('env.info', {});
  },
  call(method, params = {}) {
    if (method === 'snapshot.status') return Promise.resolve({ available: false });
    if (method === 'dataset.open') {
      const s = params.staged;
      return rpc('dataset.open', { path: s.path, name: s.name, max_barcodes: params.max_barcodes ?? null, workflow: params.workflow ?? null });
    }
    return rpc(method, params);
  },
  cancel() {},
  cancelInstall() {},
  setS3Auth() {},
  cancelUpload() {},
  stop() {
    return Promise.reject(new Error('no Stop in this smoke'));
  },
  subscribe() {
    return () => {};
  },
};
runtime.backend = backend;
await runtime.boot();

let bad = 0;
const expect = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok' : 'FAILED'} · ${what}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};
const until = async (cond, what, ms = 600_000) => {
  for (let t = 0; t < ms; t += 25) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out: ${what}`);
};

// ---------------------------------------------------------------- open (as session.openPending does, without the picker)
py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
const summary = await backend.call('dataset.open', { staged: { path, name: basename(data), bytes: statSync(data).size }, workflow: workflows.ref });
steps.reset();
dataset.summary = summary;
await steps.load();
ui.screen = 'workspace';
lap(`opened ${summary.n_obs} x ${summary.n_vars}`);
const key = (name) => steps.items.find((i) => i.step.name === name && i.active)?.key;
const [QC, PRE, PCA, NB, UMAP, CL] = ['qc', 'preprocess', 'pca', 'neighbors', 'umap', 'cluster'].map(key);
const hist = () => (dataset.summary?.history ?? []).map((h) => h.step);
const idle = () => until(() => !steps.busy && !queue.keys.length && !queue.starting, 'queue done');

expect('QC ran', await steps.run(QC), true);
expect('Preprocess ran', await steps.run(PRE), true);
await steps.refreshPanel(NB);
expect('before PCA: Neighbors has no X_pca to offer', (steps.panels[NB].params.use_rep?.options ?? []).map((o) => o[1] ?? o).includes('X_pca'), false);
expect('PCA panel promises X_pca', (steps.panels[PCA].outputs ?? []).map((o) => o.location.obsm), ['X_pca']);
const readsOf = (k) => (steps.panels[k].inputs ?? []).flatMap((o) => Object.entries(o.location).map(([slot, v]) => `${slot}:${[v].flat().join(',')}`));
expect('UMAP and Cluster read the graph (sclab Step.inputs)', [readsOf(UMAP).includes('obsp:connectivities'), readsOf(CL).includes('obsp:connectivities')], [true, true]);
expect('PCA reads X, Preprocess replaces it', [readsOf(PCA), (steps.panels[PRE].outputs ?? []).some((o) => o.location.X === 'X' && !o.kind)], [['X:X'], true]);
lap('QC, Preprocess');

// ---------------------------------------------------------------- 1. PCA → Neighbors (promised X_pca) → UMAP → Cluster
const h0 = hist().length;
const pcaRun = steps.run(PCA);
await until(() => steps.busy && steps.job.step === PCA, 'PCA started');
const promised = queue.promisedFor(NB, 'use_rep');
expect('while PCA runs: X_pca promised to Use representation, after PCA', promised ? [...promised.entries()] : null, [['X_pca', 'PCA']]);
steps.setValue(NB, 'use_rep', 'X_pca');
for (const k of [NB, UMAP, CL]) {
  expect(`${steps.label(k)} can be queued`, queue.canQueue(k), true);
  queue.add(k);
}
expect('queue', queue.keys.map((k) => steps.label(k)), ['Neighbors', 'UMAP', 'Cluster']);
expect('Neighbors waits after PCA', queue.after(NB), 'PCA');
await pcaRun;
await idle();
lap('queue 1 done');
expect('History: in run order, linear', hist().slice(h0), ['PCA', 'Neighbors', 'UMAP', 'Cluster']);
expect('Neighbors ran on X_pca', dataset.summary.history.at(-3).params.use_rep, 'X_pca');
expect('none not run', queue.notRun, []);
expect('python ran them one after another', calls.filter((c) => c.startsWith('run:')).slice(-4), ['run:pca', 'run:neighbors', 'run:umap', 'run:cluster']);
expect('X_pca, a UMAP and leiden in the data', [dataset.summary.obsm.some((o) => o.key === 'X_pca'), dataset.summary.obsm.some((o) => /umap/.test(o.key)), dataset.summary.obs.some((o) => o.name === 'leiden')], [true, true, true]);

// ---------------------------------------------------------------- 2. PCA fails: dependents not run, independent QC runs
py.runPython(`
from sclab.examples.processor_steps._pca import PCA as _P
def _fail(self, *a, **k):
    raise RuntimeError("forced failure (smoke)")
_P.function = _fail
`);
steps.setValue(PCA, 'n_comps', 20); // changed settings: a real rerun
await until(() => !steps.refreshing[PCA], 'PCA panel');
const h1 = hist().length;
const failRun = steps.run(PCA);
await until(() => steps.busy && steps.job.step === PCA, 'PCA (to fail) started');
for (const k of [NB, UMAP, QC, CL]) queue.add(k);
expect('queue', queue.keys.map((k) => steps.label(k)), ['Neighbors', 'UMAP', 'QC', 'Cluster']);
expect('PCA failed', await failRun, false);
await idle();
lap('queue 2 done');
expect('dependents not run', queue.notRun.map((x) => [x.label, x.why]), [['Neighbors', 'PCA failed'], ['UMAP', 'PCA failed'], ['Cluster', 'PCA failed']]);
// sclab records the failed run itself (status failed); the not-run steps are not in History
expect('History: the failed PCA, then the independent QC; no not-run step', dataset.summary.history.slice(h1).map((h) => [h.step, h.status ?? 'success']), [['PCA', 'failed'], ['QC', 'success']]);
expect('python ran only QC after the failure', calls.filter((c) => c.startsWith('run:')).slice(-2), ['run:pca', 'run:qc']);
expect('Neighbors keeps its settings', steps.values[NB].use_rep, 'X_pca');

console.log(bad ? `${bad} FAILED` : 'smoke-queue: all ok');
process.exit(bad ? 1 : 0);
