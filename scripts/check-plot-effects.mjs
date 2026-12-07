// Node Pyodide check of what each step writes that the main plot follows (src/lib/state/plots.svelte.ts
// showStepEmbedding / showStepColor): the embedding keys and obs columns the summary lists after PCA, Neighbors, UMAP,
// Cluster, Doublet Detection, through the rpc as the worker calls it. Prints a table of what each step added.
//   node scripts/check-plot-effects.mjs <sclab-web root> <synthetic.h5ad>
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const [root, data] = process.argv.slice(2);
if (!root || !data) {
  console.error('usage: node scripts/check-plot-effects.mjs <sclab-web root> <synthetic.h5ad>');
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
let prev = await call('dataset.summary');
const keys = (s) => ({ obsm: s.obsm.map((o) => `${o.key}[${o.width}]`), obs: s.obs.map((c) => c.name) });
console.log('open', JSON.stringify(keys(prev)));
// the app's rules (stepPlot.ts) on what the steps really wrote: the embedding PCA and UMAP leave the plot on, new or
// re-written in place, and the column Cluster colors by
const { stepEmbedding, stepColor } = await import(pathToFileURL(join(root, 'src/lib/state/stepPlot.ts')).href);
let bad = 0;
const expect = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok' : 'FAILED'} · ${what}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};
const plottable = (s) => s.obsm.filter((o) => o.width >= 2).map((o) => o.key);
const wants = { pca: ['X_pca', null], umap: ['X_2Dumap', null], cluster: [null, 'leiden'] };
// the second UMAP and PCA re-write their key in place: nothing added
for (const step of ['qc', 'preprocess', 'pca', 'neighbors', 'umap', 'cluster', 'umap', 'pca']) {
  const r = await call('step.run', { step, params: {} });
  const k = keys(r.summary);
  const p = keys(prev);
  console.log(`${step} · +obsm ${JSON.stringify(k.obsm.filter((x) => !p.obsm.includes(x)))} · +obs ${JSON.stringify(k.obs.filter((x) => !p.obs.includes(x)))} · entry params ${JSON.stringify(r.entry.params)}`);
  const want = wants[step] ?? [null, null];
  expect(`${step}: embedding the plot shows`, stepEmbedding(step, r.entry.params, plottable(prev), plottable(r.summary)), want[0]);
  expect(`${step}: color the plot takes`, stepColor(step, r.entry.params, r.summary.obs.map((c) => c.name)), want[1]);
  prev = r.summary;
}
console.log('final', JSON.stringify(keys(prev)));
// Doublet Detection writes {flavor}_label (sclab's outputs()); not run here (scrublet / pyscdblfinder need an install)
if (bad) {
  console.error(`${bad} checks failed`);
  process.exit(1);
}
