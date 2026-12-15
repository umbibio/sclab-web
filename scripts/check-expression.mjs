// Node Pyodide check of Layer roles (sclab_web.expression) through the rpc, as the worker calls it (replies through
// MEMFS files): dataset.inspect's kinds and suggested roles of a file with no X; dataset.open with nothing chosen (view
// only: the .h5ad read lazily through h5py, the toast, plots' data, "Set layer roles first"); the step Layer roles
// (loads, applies); Transform layer (a counts rebuild, int32, the exact cells); no Raw counts (the reason); an open
// with roles; the generated code. The data is synthetic, made here.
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
assert(info.expression.show && !info.expression.has_x && !info.expression.from_sclab, 'section shown: no X, not from sclab');
assert(k.raw.kind === 'counts' && k.scaled.kind === 'other', 'raw counts, scaled other');
assert(k.logcounts.kind === 'lognorm_reversible' && k.logcounts.reversible_fraction === 1 && k.logcounts.target_sum === 10000, 'logcounts reversible, 10,000');
assert(k.partial.kind === 'lognorm_reversible' && k.partial.reversible_fraction < 1, 'partial: reversible for some cells');
const sug = info.expression.roles;
assert(sug.raw === 'counts' && sug.logcounts === 'lognorm' && sug.scaled === 'ignore' && info.expression.analyze === 'logcounts', `suggested: ${JSON.stringify(sug)} · ${info.expression.analyze}`);

// nothing chosen: view only (lazy through h5py), the toast, plots' data; every step but Layer roles refused
let s = await call('dataset.open', { path: '/data/nox.h5ad', name: 'nox.h5ad' });
assert(s.roles_pending === true && !s.lazy && s.open_warnings?.[0] === 'Set layer roles first', 'view only, the toast');
assert(py.runPython('import sclab_web.rpc as r; r.S.adata.X is None and len(r.S.adata.layers) == 0'), 'nothing read but the metadata');
assert(!!(await call('obs.table', { offset: 0, limit: 10 })), 'obs reads');
assert((await call('step.panel_state', { step: 'qc' })).reason === 'Set layer roles first', 'QC: Set layer roles first');
assert((await fails('step.run', { step: 'qc' }))?.message === 'Set layer roles first', 'QC run refused');
const roles = { raw: 'counts', logcounts: 'lognorm', partial: 'lognorm', scaled: 'ignore' };
let run = await call('step.run', { step: 'set_layer_roles', params: { roles, analyze: 'logcounts' } });
assert(!run.summary.roles_pending && run.summary.expression.text === 'analyze with logcounts · raw counts: raw', run.summary.expression.text);
assert(py.runPython('import sclab_web.rpc as r; r.S.adata.X is r.S.adata.layers["logcounts"]'), 'X is logcounts, nothing copied');
await call('step.run', { step: 'qc' });
lap('QC ran');

// Transform layer: counts rebuilt from partial, int32, its exact cells
run = await call('step.run', { step: 'transform_layer', params: { source: 'partial', operation: 'rebuild', new_name: 'rebuilt', role: 'counts', analyze: false } });
assert(run.entry.params.n_exact === nExact, `rebuilt: ${run.entry.params.n_exact} exact`);
assert(py.runPython('import sclab_web.rpc as r; str(r.S.adata.layers["rebuilt"].dtype)') === 'int32', 'rebuilt counts int32');
assert(py.runPython('import sclab_web.rpc as r; int(r.S.adata.obs["rebuilt_exact"].sum())') === nExact, 'rebuilt_exact marks the exact cells');
assert(run.summary.expression.counts_layer === 'rebuilt', 'the new layer is Raw counts');

// no Raw counts: QC says so
run = await call('step.run', { step: 'set_layer_roles', params: { roles: { raw: 'ignore', logcounts: 'lognorm', partial: 'lognorm', scaled: 'ignore', rebuilt: 'ignore' }, analyze: 'logcounts' } });
assert((await call('step.panel_state', { step: 'qc' })).reason === 'Needs raw counts · see Layer roles', 'QC: Needs raw counts');
// sclab dev64 copies only raw counts into a missing counts layer: the workaround (expression.no_copy) is off for a log X
assert(py.runPython('from sclab_web import expression as e; e.sclab_copies_x()') === false, 'probe: sclab copies raw counts only');
assert(py.runPython('from sclab_web import expression as e, rpc as r; e.no_copy(r.S.adata, "counts").on') === false, 'no_copy off');
// sclab's "Needs a counts layer" with a tail (PCA's reference batch) maps to the same reason
const pcaReason = (await call('step.panel_state', { step: 'pca', params: { reference_batch: 'a', mask_var: 'highly_variable' } })).reason;
assert(pcaReason === 'Needs raw counts · see Layer roles', `PCA reference batch: Needs raw counts (${pcaReason})`);
assert((await call('step.panel_state', { step: 'pca', params: { reference_batch: null } })).reason === null, 'PCA without: runs');
const code = await call('session.code', {});
assert(code.code.includes('# set_layer_roles') && code.code.includes('def rebuild_counts('), 'code: Layer roles, Transform layer with its helper');

// roles chosen at open: read whole, no toast
s = await call('dataset.open', { path: '/data/nox.h5ad', name: 'nox.h5ad', roles, analyze: 'partial' });
assert(!s.roles_pending && !s.open_warnings && s.expression.open.text === 'analyze with partial · raw counts: raw', s.expression.open.text);
assert((await call('step.panel_state', { step: 'qc' })).reason == null, 'QC can run');
lap('done');
process.exit(0);
