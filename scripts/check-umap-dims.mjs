// Node Pyodide check of UMAP Dimensions (src/lib/state/steps.svelte.ts run, umapDims.ts): QC, Preprocess, PCA, Neighbors, then
// UMAP twice as the app's job does it (step.run with n_components 2, then 3, through the rpc as the worker calls it).
// Checks obsm X_2Dumap and X_3Dumap (width 2 and 3, never X_umap), the two History entries (n_components an int each, a pair
// for the History rows), and the plot rule on the real keys: 2D after both, 3D after 3D alone.
//   node scripts/check-umap-dims.mjs <sclab-web root> <synthetic.h5ad>
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const [root, data] = process.argv.slice(2);
if (!root || !data) {
  console.error('usage: node scripts/check-umap-dims.mjs <sclab-web root> <synthetic.h5ad>');
  process.exit(2);
}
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
console.log('sclab ' + py.runPython('sclab.__version__'));
const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}`);
  return res.result;
};
py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
await call('dataset.open', { path, name: basename(data) });

const { stepEmbedding } = await import(pathToFileURL(join(root, 'src/lib/state/stepPlot.ts')).href);
const { isUmapPair, dimN } = await import(pathToFileURL(join(root, 'src/lib/state/umapDims.ts')).href);
let bad = 0;
const expect = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok' : 'FAILED'} · ${what}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};
const plottable = (s) => s.obsm.filter((o) => o.width >= 2).map((o) => o.key);
const widths = (s) => Object.fromEntries(s.obsm.map((o) => [o.key, o.width]));

for (const step of ['qc', 'preprocess', 'pca', 'neighbors']) await call('step.run', { step, params: {} });
const before = await call('dataset.summary');
const h0 = before.history.length;
console.log('before UMAP', JSON.stringify(widths(before)));

// the job the app runs for 2D + 3D: two runs, 2D first
const dims = ['2D', '3D'];
const runs = [];
for (const d of dims) runs.push(await call('step.run', { step: 'umap', params: { n_components: dimN(d) } }));
const after = runs[runs.length - 1].summary;
const w = widths(after);
expect('X_2Dumap is 2 wide', w.X_2Dumap, 2);
expect('X_3Dumap is 3 wide', w.X_3Dumap, 3);
expect('no X_umap left over', 'X_umap' in w, false);
expect('two History entries', after.history.slice(h0).map((e) => [e.step, e.params.n_components, e.status ?? 'success']), [['UMAP', 2, 'success'], ['UMAP', 3, 'success']]);
expect('each n_components an int', after.history.slice(h0).every((e) => Number.isInteger(e.params.n_components)), true);
expect('the entries answer each run (step.run entry)', runs.map((r) => r.entry.params.n_components), [2, 3]);
expect('the pair rule on the real entries', isUmapPair(after.history[h0], after.history[h0 + 1]), true);
// the plot after the job: the first run's params, 2D (the 3D one is the only new key when 2D existed before)
expect('plot after 2D + 3D', stepEmbedding('umap', { ...runs[0].entry.params, n_components: 2 }, plottable(before), plottable(after)), 'X_2Dumap');
expect('plot after 2D + 3D, 2D already there', stepEmbedding('umap', { n_components: 2 }, [...plottable(before), 'X_2Dumap'], plottable(after)), 'X_2Dumap');

// 3D alone on the same graph: re-written in place, the plot goes to 3D
const again = await call('step.run', { step: 'umap', params: { n_components: 3 } });
expect('3D alone: entry n_components', again.entry.params.n_components, 3);
expect('3D alone: plot', stepEmbedding('umap', again.entry.params, plottable(after), plottable(again.summary)), 'X_3Dumap');
expect('3D alone: History grows by one', again.summary.history.length, after.history.length + 1);
expect('3D alone: not a pair with the entry before (3D after 3D)', isUmapPair(again.summary.history.at(-2), again.summary.history.at(-1)), false);

if (bad) {
  console.error(`${bad} checks failed`);
  process.exit(1);
}
console.log('ok');
