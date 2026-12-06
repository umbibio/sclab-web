// Node check of `packages.list` on the self-hosted bundle (public/pyodide/), through the RPC layer as the worker calls it:
// packages.offer with the manifest's optional features, core packages and lock, then packages.list before and after
// installing features (py.loadPackage + packages.installed, as worker.ts installFeature), without and with an open dataset.
// The dataset is a small synthetic AnnData written inside Pyodide.
//
//   node scripts/smoke-packages.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply, takeBuffers } from './pyfiles.mjs';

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
// as worker.ts boot(): name -> {version, depends} of the lock
const versions = Object.fromEntries(Object.entries(lock.packages).map(([k, p]) => [k, { version: p.version, depends: p.depends ?? [] }]));
await call('packages.offer', { optional: manifest.optional, core: manifest.packages, lock: versions });

// as worker.ts installFeature
const install = async (feature) => {
  const errors = [];
  await py.loadPackage(manifest.optional[feature].packages, { messageCallback: () => {}, errorCallback: (m) => errors.push(m) });
  return call('packages.installed', { feature, errors });
};
const show = (list) =>
  list.features.map((f) => `${f.feature}${f.installed ? '*' : ''}[${f.packages.length} pkgs, ${(f.bytes / 2 ** 20).toFixed(1)} MB; ${f.used_by.map((u) => `${u.step}="${u.title}"`).join(', ') || 'no steps'}]`).join('\n    ');
const feat = (list, name) => list.features.find((f) => f.feature === name);

console.log('\n1. no dataset, nothing installed');
let l = await call('packages.list');
console.log(`  sclab ${l.sclab} · python ${l.python} · pyodide ${l.pyodide} · core ${l.core.length} packages`);
console.log('    ' + show(l));
check(l.sclab === manifest.sclab, `sclab version ${l.sclab} matches the manifest`);
check(l.pyodide === manifest.pyodide, `pyodide version ${l.pyodide} matches the manifest`);
check(l.core.some((p) => p.name === 'numpy' && p.version) && l.core.some((p) => p.name === 'sclab'), 'core has numpy and sclab with versions');
check(l.core.every((p) => p.version), `every core package has a version (${l.core.filter((p) => !p.version).map((p) => p.name).join(', ') || 'none missing'})`);
check(Object.keys(manifest.optional).every((k) => feat(l, k)), 'every manifest feature listed');
check(l.features.every((f) => f.packages.length && f.packages.every((p) => p.version)), 'every feature package has a version (from the lock)');
check(l.features.every((f) => !f.installed), 'nothing installed');
check(!feat(l, 'scrublet').packages.some((p) => l.core.some((c) => c.name === p.name)), 'feature packages exclude core ones');
check(feat(l, 'scrublet').used_by[0]?.title === 'Doublet detection', 'scrublet used_by from Feature.steps, titled by sclab');
check(feat(l, 'pydeseq2').used_by[0]?.step === 'differential_expression', 'pydeseq2 used_by from Feature.steps');

console.log('\n2. no dataset, openpyxl installed');
await install('openpyxl');
l = await call('packages.list');
console.log('    ' + show(l));
check(feat(l, 'openpyxl').installed && !feat(l, 'scrublet').installed, 'openpyxl installed, scrublet not');
check(feat(l, 'openpyxl').packages.find((p) => p.name === 'openpyxl').version === lock.packages.openpyxl.version, 'installed version equals the bundle');

console.log('\n3. a synthetic dataset is open');
await py.runPythonAsync(`
import numpy as np, scipy.sparse as sp, anndata as ad, pandas as pd, os
rng = np.random.default_rng(0)
X = sp.csr_matrix(rng.poisson(0.3, size=(300, 200)).astype(np.float32))
a = ad.AnnData(X, obs=pd.DataFrame({"group": rng.choice(["a", "b"], 300), "batch": rng.choice(["x", "y"], 300)}, index=[f"c{i}" for i in range(300)]),
               var=pd.DataFrame(index=[f"g{i}" for i in range(200)]))
a.layers["counts"] = a.X.copy()
os.makedirs("/data", exist_ok=True)
a.write_h5ad("/data/synthetic.h5ad")
`);
const s = await call('dataset.open', { path: '/data/synthetic.h5ad', name: 'synthetic.h5ad' });
console.log(`  opened ${s.n_obs} x ${s.n_vars}`);
l = await call('packages.list');
console.log('    ' + show(l));
const doublet = (await call('steps.list')).find((x) => x.name === 'doublet_detection');
check(doublet && doublet.available && !doublet.install, 'steps.list: doublet detection available with nothing installed (sclab dev40 lists every flavor)');
const ddScrublet = await call('step.panel_state', { step: 'doublet_detection', params: { flavor: 'scrublet' } });
check(ddScrublet.install?.feature === 'scrublet', 'panel: flavor scrublet offers scrublet');
check(ddScrublet.params.flavor.options.some((o) => o[0] === 'scrublet · not installed'), 'panel: "scrublet · not installed"');
const ddKernel = await call('step.panel_state', { step: 'doublet_detection', params: { flavor: 'doubletdetection' } });
check(!ddKernel.install && ddKernel.reason === 'doubletdetection · needs a Jupyter kernel', 'panel: a flavor the bundle lacks needs a kernel, no offer');
check(feat(l, 'scrublet').used_by.some((u) => u.step === 'doublet_detection' && u.title === 'Doublet detection'), 'scrublet used_by with a dataset open');
check(!feat(l, 'scrublet').installed, 'scrublet not installed');

console.log('\n4. DE method needing pydeseq2, then installed');
const de = await call('step.panel_state', { step: 'differential_expression', params: { method: 'pseudobulk_deseq2' } });
check(de.install?.feature === 'pydeseq2', 'panel_state offers pydeseq2 (unchanged)');
await install('pydeseq2');
l = await call('packages.list');
console.log('    ' + show(l));
check(feat(l, 'pydeseq2').installed, 'pydeseq2 installed');
check(feat(l, 'pydeseq2').used_by.some((u) => u.step === 'differential_expression' && u.title === 'Differential expression'), 'pydeseq2 used_by kept after the install');

console.log('\n5. scrublet installed with the dataset open');
await install('scrublet');
l = await call('packages.list');
console.log('    ' + show(l));
check(feat(l, 'scrublet').installed, 'scrublet installed');
check(feat(l, 'scrublet').used_by.some((u) => u.step === 'doublet_detection'), 'scrublet used_by kept after the install');
const after = await call('step.panel_state', { step: 'doublet_detection', params: { flavor: 'scrublet' } });
check(!after.install && !after.reason && after.params.flavor.options.some((o) => o[0] === 'scrublet'), 'panel: scrublet installed, plain label, no offer');
check(feat(l, 'scrublet').packages.find((p) => p.name === 'scrublet').version === lock.packages.scrublet.version, 'scrublet version equals the bundle');

console.log('\n6. an unknown feature fails cleanly');
try {
  await call('packages.installed', { feature: 'pylimma', errors: ['boom'] });
  check(false, 'packages.installed on a feature not loaded should raise');
} catch (e) {
  check(/InstallFailed: boom/.test(e.message), 'packages.installed raises InstallFailed with the errors');
}
console.log('\nSMOKE PACKAGES OK');
