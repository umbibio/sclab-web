// Pyodide smoke of the debug UMAP explorer's rpc (debug.umap_grid) on the self-hosted bundle (public/pyodide/), the way
// the worker runs it: replies and the coordinate buffers through MEMFS files (scripts/pyfiles.mjs), progress through the
// host hook, Cancel through the interrupt buffer. On a synthetic .h5ad after QC, Preprocess and PCA:
//   - a 2×2 grid (min_dist 0.1, 0.5 × n_neighbors 10, 20), one call per n_neighbors as the app makes them: float32
//     coordinates of every cell per panel, progress "UMAP grid" i of n, nothing written to the dataset;
//   - Cancel from the progress hook: Cancelled, no buffers left, the dataset as it was;
//   - the panel with the UMAP step's values (min_dist 0.5, spread 1, n_neighbors 20) equals the real Neighbors + UMAP
//     steps' X_2Dumap, bit for bit;
//   - UMAP_GRID_TIMING=1: also a 4×3×2 grid (min_dist 0.05, 0.1, 0.3, 0.5 × spread 0.5, 1, 2 × n_neighbors 15, 30),
//     timed.
//
//   node scripts/smoke-umap-grid.mjs [synthetic.h5ad]   (default /tmp/claude-1001/synthetic_3k.h5ad)
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply, takeBuffers } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = (process.env.SMOKE_BUNDLE ? resolve(process.env.SMOKE_BUNDLE) : join(root, 'public/pyodide')) + '/';
const data = process.argv[2] ?? '/tmp/claude-1001/synthetic_3k.h5ad';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);
let checks = 0;
const assert = (c, what) => {
  if (!c) throw new Error(`FAILED: ${what}`);
  checks++;
  console.log(`ok ${what}`);
};

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const lock = JSON.parse(readFileSync(base + 'sclab-lock.json', 'utf8'));
const py = await loadPyodide({ indexURL: base, lockFileContents: lock, packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('import sclab');

const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw Object.assign(new Error(`${method}: ${res.error.type}: ${res.error.message}`), { type: res.error.type });
  return res.result;
};
// the worker's hook: progress events of the running request
const rpc = py.pyimport('sclab_web.rpc');
let onProgress = () => {};
rpc.set_progress((label, done, total) => onProgress(String(label), Number(done), Number(total)));
const interrupt = new Uint8Array(new SharedArrayBuffer(1));
py.setInterruptBuffer(interrupt);

await call('packages.offer', { optional: manifest.optional ?? {} });
await call('env.info');
py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
const s = await call('dataset.open', { path, name: basename(data) });
lap(`open ${s.n_obs} x ${s.n_vars}`);
for (const step of ['qc', 'preprocess', 'pca']) {
  await call('step.run', { step, params: {} });
  lap(step);
}
const state = () =>
  py.runPython(`
import json, sclab_web.rpc as r
a = r.S.adata
json.dumps({"obsm": sorted(a.obsm), "uns": sorted(a.uns), "obsp": sorted(a.obsp), "obs": list(map(str, a.obs.columns)), "shape": list(a.shape), "history": len(r.S.session.processor.step_history)})`);
const s0 = state();

/** The grid as the app runs it: one debug.umap_grid per n_neighbors, the buffers taken from MEMFS after each. */
async function grid(params) {
  const total = params.n_neighbors.length * params.min_dist.length * params.spread.length;
  const panels = [];
  const coords = [];
  const seen = [];
  let meta = null;
  const t = performance.now();
  for (const k of params.n_neighbors) {
    const at = panels.length;
    onProgress = (label, done) => seen.push([label, at + done, total]);
    const r = await call('debug.umap_grid', { ...params, n_neighbors: [k] });
    const b = takeBuffers(py);
    meta ??= r;
    panels.push(...r.panels);
    coords.push(b.coords);
    assert(b.coords instanceof Float32Array && b.coords.length === r.panels.length * r.n * 2, `k ${k}: coords float32, ${r.panels.length} panels × ${r.n} cells × 2`);
  }
  onProgress = () => {};
  return { meta, panels, coords, seen, seconds: (performance.now() - t) / 1000 };
}

// ---------------------------------------------------------------- a 2×2 grid
const g = await grid({ use_rep: 'X_pca', n_neighbors: [10, 20], min_dist: [0.1, 0.5], spread: [1], init: 'spectral', n_epochs: null, seed: 0, max_cells: null });
lap(`2×2 grid: ${g.panels.map((p) => `k ${p.n_neighbors} md ${p.min_dist} ${p.seconds}s (graph ${p.graph_seconds}s)`).join(' · ')}`);
assert(g.meta.n === s.n_obs && g.meta.n_epochs === 500 && g.meta.n_epochs_auto, `all ${s.n_obs} cells, 500 epochs (auto)`);
assert(g.panels.map((p) => `${p.n_neighbors}/${p.min_dist}`).join(' ') === '10/0.1 10/0.5 20/0.1 20/0.5', 'the panels in order');
assert(g.coords.every((c) => c.every(Number.isFinite)), 'every coordinate finite');
assert(g.seen.length >= 4 && g.seen.every(([l]) => l === 'UMAP grid') && g.seen.at(-1)[1] === 4, `progress "UMAP grid" to 4 of 4 (${g.seen.map((x) => x[1]).join(',')})`);
assert(state() === s0, 'nothing written to the dataset (obsm, uns, obsp, obs, History)');
console.log('neighbors', JSON.stringify(g.meta.neighbors), '| use these', JSON.stringify(g.meta.neighbors_params));

// ---------------------------------------------------------------- Cancel
{
  let n = 0;
  onProgress = () => {
    if (++n === 2) interrupt[0] = 2; // SIGINT, as the client's cancel
  };
  const c0 = performance.now();
  const e = await call('debug.umap_grid', { use_rep: 'X_pca', n_neighbors: [15], min_dist: [0.1, 0.3, 0.5], spread: [1] }).then(
    () => null,
    (err) => err,
  );
  interrupt[0] = 0;
  onProgress = () => {};
  assert(e?.type === 'Cancelled', `Cancel: ${e?.type} after ${((performance.now() - c0) / 1000).toFixed(2)} s`);
  const left = py.runPython('import sclab_web.rpc as r\nlen(r._BUFFERS)');
  assert(left === 0, 'Cancel: no buffers left');
  assert(state() === s0, 'Cancel: the dataset as it was');
  const sp = py.runPython('from sclab.tools.embedding import _umap_port as p\np.spectral_layout.__name__');
  assert(sp === 'spectral_layout', "the port's spectral layout in place");
}

// ---------------------------------------------------------------- the same as the real steps
{
  const i = g.panels.findIndex((p) => p.n_neighbors === 20 && p.min_dist === 0.5);
  const panel = g.coords[1].subarray(g.meta.n * 2 * (i - 2), g.meta.n * 2 * (i - 1));
  const nb = await call('step.run', { step: 'neighbors', params: { ...g.meta.neighbors_params, n_neighbors: 20 } });
  const um = await call('step.run', { step: 'umap', params: {} });
  assert(nb.entry.status === 'success' && um.entry.status === 'success', 'the real Neighbors and UMAP ran');
  await call('plot.coords', { data_key: 'X_2Dumap', x: 0, y: 1 });
  const b = takeBuffers(py);
  let same = b.x.length === g.meta.n;
  for (let j = 0; same && j < g.meta.n; j++) same = b.x[j] === panel[2 * j] && b.y[j] === panel[2 * j + 1];
  assert(same, "the panel k 20 · min_dist 0.5 · spread 1 equals the steps' X_2Dumap, bit for bit");
}

// ---------------------------------------------------------------- timing: 4×3×2
if (process.env.UMAP_GRID_TIMING === '1') {
  const t = await grid({ use_rep: 'X_pca', n_neighbors: [15, 30], min_dist: [0.05, 0.1, 0.3, 0.5], spread: [0.5, 1, 2], init: 'spectral', n_epochs: null, seed: 0, max_cells: null });
  const layouts = t.panels.reduce((a, p) => a + p.seconds, 0);
  const graphs = [...new Set(t.panels.map((p) => p.graph_seconds))].reduce((a, x) => a + x, 0);
  lap(`4×3×2 grid on ${t.meta.n} cells: ${t.seconds.toFixed(1)} s wall · layouts ${layouts.toFixed(1)} s (${(layouts / t.panels.length).toFixed(2)} s each) · graphs ${graphs.toFixed(2)} s`);
}

rpc.destroy();
console.log(`\n${checks} checks passed`);
process.exit(0);
