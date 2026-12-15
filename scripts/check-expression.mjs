// Node Pyodide check of Expression data (sclab_web.expression) through the rpc, as the worker calls it (replies
// through MEMFS files): dataset.inspect's kinds of the layers of a file with no X, dataset.open with a counts rebuild,
// counts none (no copy of X into "counts", the reason of a step that needs counts), the set_expression step and the
// generated code. The data is synthetic, made here.
//   node scripts/check-expression.mjs <sclab-web root>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const [root] = process.argv.slice(2);
if (!root) {
  console.error('usage: node scripts/check-expression.mjs <sclab-web root>');
  process.exit(2);
}
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const t0 = performance.now();
const lap = (w) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${w}`);
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  console.log(`ok · ${w}`);
};
const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
for (const f of readdirSync(join(root, 'src/py/sclab_web')).filter((f) => f.endsWith('.py')))
  py.FS.writeFile(`${dir}/${f}`, readFileSync(join(root, 'src/py/sclab_web', f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('sclab ' + py.runPython('sclab.__version__'));

const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}`);
  return res.result;
};
const fails = async (method, params) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  return res.ok ? null : res.error;
};

// no X; integer counts, log1p(counts / total * 1e4), the same with 20% of the cells fractional, scaled
await py.runPythonAsync(`
import numpy as np, scipy.sparse as sp, anndata as ad, pandas as pd, os
rng = np.random.default_rng(0)
n, g = 600, 80
c = rng.poisson(2.0, (n, g)).astype(float); c[:, 0] = np.maximum(c[:, 0], 1)
f = c.copy(); rows = rng.random(n) < 0.2; f[rows] *= rng.uniform(0.31, 0.93, (rows.sum(), g))
ln = lambda m: np.log1p(m / m.sum(1, keepdims=True) * 1e4)
x = ln(c)
a = ad.AnnData(obs=pd.DataFrame(index=[f"c{i}" for i in range(n)]), var=pd.DataFrame(index=[f"g{i}" for i in range(g)]))
for k, m in {"raw": c, "logcounts": x, "partial": ln(f), "scaled": (x - x.mean(0)) / (x.std(0) + 1e-9)}.items():
    a.layers[k] = sp.csr_matrix(m.astype(np.float32))
a.obs["batch"] = pd.Categorical(["a", "b"] * (n // 2))  # for PCA's reference batch
a.var["highly_variable"] = np.arange(g) < g // 2
os.makedirs("/data", exist_ok=True)
a.write_h5ad("/data/nox.h5ad")
N_EXACT = int((~rows).sum())
`);
const nExact = py.globals.get('N_EXACT');

const info = await call('dataset.inspect', { path: '/data/nox.h5ad' });
const k = Object.fromEntries(info.expression.layers.map((e) => [e.name, e]));
assert(info.expression.show && info.expression.headline === 'No X in the file', 'section shown: No X in the file');
assert(k.raw.kind === 'counts' && k.scaled.kind === 'other', 'raw counts, scaled other');
assert(k.logcounts.kind === 'lognorm_reversible' && k.logcounts.reversible_fraction === 1 && k.logcounts.target_sum === 10000, 'logcounts reversible, 10,000');
assert(k.partial.kind === 'lognorm_reversible' && k.partial.n_exact === nExact && k.partial.n_cells === 600, `partial: ${nExact} of 600 exact`);
assert(info.expression.default_x === 'logcounts' && info.expression.default_counts.layer === 'raw', 'defaults: logcounts as X, raw as counts');

let s = await call('dataset.open', { path: '/data/nox.h5ad', name: 'nox.h5ad', x_layer: 'partial', counts: { rebuild: 'partial' } });
assert(!s.open_warnings && s.expression.text === `X ← partial · counts rebuilt (${nExact.toLocaleString('en-US')} exact)`, s.expression.text);
assert(py.runPython('import sclab_web.rpc as r; str(r.S.adata.layers["counts"].dtype)') === 'int32', 'rebuilt counts int32');

s = await call('dataset.open', { path: '/data/nox.h5ad', name: 'nox.h5ad', x_layer: 'scaled', counts: { none: true } });
assert(py.runPython('import sclab_web.rpc as r; "counts" in r.S.adata.layers') === false, 'none: no counts layer');
// sclab dev64 copies only raw counts into a missing counts layer: the workaround (expression.no_copy) is off for a log X
assert(py.runPython('from sclab_web import expression as e; e.sclab_copies_x()') === false, 'probe: sclab copies raw counts only');
assert(py.runPython('from sclab_web import expression as e, rpc as r; e.no_copy(r.S.adata, "counts").on') === false, 'no_copy off');
// sclab's "Needs a counts layer" with a tail (PCA's reference batch) maps to the same reason
const pcaReason = (await call('step.panel_state', { step: 'pca', params: { reference_batch: 'a', mask_var: 'highly_variable' } })).reason;
assert(pcaReason === 'Needs counts · set them in Expression data', `PCA reference batch: Needs counts (${pcaReason})`);
assert((await call('step.panel_state', { step: 'pca', params: { reference_batch: null } })).reason === null, 'PCA without: runs');
assert((await call('step.panel_state', { step: 'qc' })).reason === 'Needs counts · set them in Expression data', 'QC: Needs counts');
assert((await fails('step.run', { step: 'qc' }))?.message === 'Needs counts · set them in Expression data', 'QC run refused');

const run = await call('step.run', { step: 'set_expression', params: { x_layer: 'logcounts', counts: 'rebuild:logcounts' } });
assert(run.entry.step === 'set_expression' && run.summary.expression.text === 'X ← logcounts · counts rebuilt (600 exact)', run.summary.expression.text);
assert((await call('step.panel_state', { step: 'qc' })).reason !== 'Needs counts · set them in Expression data', 'QC runs again');
const code = (await call('session.code')).code;
assert(code.includes('# set_expression') && code.includes('def rebuild_counts('), 'code: set_expression with its helper');
py.runPython(`compile(${JSON.stringify(code)}, "code", "exec")`);
lap('done');
