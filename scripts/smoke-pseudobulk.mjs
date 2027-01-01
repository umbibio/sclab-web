// Node check of the viewer's pseudobulk DE (limma, edgeR, DESeq2: sclab's Python ports) under Pyodide, on the
// self-hosted bundle (public/pyodide/), as the worker runs it: each method's optional package loaded on first use
// (viewer.load_method: py.loadPackage + packages.installed, worker.ts installFeature), then viewer.temp_de on the
// Raw counts layer with a Samples column. A small synthetic AnnData written inside Pyodide.
//
//   node scripts/smoke-pseudobulk.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const lock = JSON.parse(readFileSync(base + 'sclab-lock.json', 'utf8'));
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);
const check = (ok, what) => {
  if (!ok) throw new Error(`FAILED: ${what}`);
  console.log(`  ok: ${what}`);
};

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('sclab imported');

const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}\n${res.error.traceback ?? ''}`);
  return res.result;
};
const versions = Object.fromEntries(Object.entries(lock.packages).map(([k, p]) => [k, { version: p.version, depends: p.depends ?? [] }]));
await call('packages.offer', { optional: manifest.optional, core: manifest.packages, lock: versions });

// 2 conditions x 4 donors, 60 cells each; the first 10 genes are 4 times higher in B
await py.runPythonAsync(`
import numpy as np, scipy.sparse as sp, anndata as ad, pandas as pd, os
rng = np.random.default_rng(0)
cond = np.repeat(["A", "B"], 240)
donor = np.tile(np.repeat([f"d{i}" for i in range(4)], 60), 2)
mu = np.full((480, 400), 1.5)
mu *= rng.gamma(20, 1 / 20, size=(1, 400))
mu[cond == "B", :10] *= 4
for i in range(4):
    mu[donor == f"d{i}"] *= rng.gamma(30, 1 / 30, size=(1, 400))
counts = sp.csr_matrix(rng.poisson(mu).astype(np.float32))
a = ad.AnnData(counts.copy(), obs=pd.DataFrame({"condition": pd.Categorical(cond), "donor": pd.Categorical(donor)}, index=[f"c{i}" for i in range(480)]),
               var=pd.DataFrame(index=[f"g{i}" for i in range(400)]))
a.layers["counts"] = counts
a.X = sp.csr_matrix(np.log1p(counts.toarray() / counts.toarray().sum(1, keepdims=True) * 1e4).astype(np.float32))
os.makedirs("/data", exist_ok=True)
a.write_h5ad("/data/pseudobulk.h5ad")
`);
await call('dataset.open', { path: '/data/pseudobulk.h5ad', name: 'pseudobulk.h5ad' });
const layers = await call('viewer.layers');
check(layers.layers.find((l) => l.name === 'counts')?.kind === 'counts', 'viewer.layers: counts holds raw counts');
lap('dataset open');

for (const [method, feature, sclabName] of [
  ['limma', 'pylimma', 'pseudobulk_limma'],
  ['edger', 'edgepython', 'pseudobulk_edger'],
  ['deseq2', 'pydeseq2', 'pseudobulk_deseq2'],
]) {
  const errors = [];
  await py.loadPackage(manifest.optional[feature].packages, { messageCallback: () => {}, errorCallback: (m) => errors.push(m) });
  await call('packages.installed', { feature, errors });
  lap(`${feature} loaded (${(manifest.optional[feature].bytes / 1e6).toFixed(1)} MB)`);
  const r = await call('viewer.temp_de', {
    name: `DE · ${method}`,
    method,
    layer: 'counts',
    group_key: 'condition',
    condition_group: 'B',
    reference_group: 'A',
    sample_key: 'donor',
  });
  check(r.samples.B_vs_A?.[0] === 4 && r.samples.B_vs_A?.[1] === 4, `${method}: 4 vs 4 samples`);
  const list = await call('results.list');
  const info = list.find((x) => x.key === r.key);
  check(info?.temporary && info.params.method === sclabName && info.params.sample_key === 'donor' && info.params.layer === 'counts', `${method}: listed as temporary, ${sclabName} on counts by donor`);
  const t = await call('result.table', { key: r.key, group: 'B_vs_A', offset: 0, limit: 10, sort: 'pval', desc: false });
  const top = t.rows.map((row) => row[t.columns.indexOf('gene')]);
  const hits = top.filter((g) => /^g\d$/.test(g)).length;
  check(t.total > 300 && hits >= 8, `${method}: ${hits} of the 10 raised genes in the top 10 of ${t.total}`);
  lap(`${method} done`);
}
console.log('\npseudobulk smoke: ok');
