// Node smoke test of the Python RPC layer on the self-hosted bundle (public/pyodide/):
// boots like the worker does, then calls the RPC methods. Optional: a dataset to open.
//
//   node scripts/smoke-node.mjs [path/to/data.h5ad]
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
lap('packages loaded');
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('import sclab');

const call = async (method, params = {}) => {
  const res = JSON.parse(await py.pyimport('sclab_web').dispatch(method, JSON.stringify(params)));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}\n${res.error.traceback ?? ''}`);
  return res.result;
};
const mb = () => `${(py._module.HEAPU8.buffer.byteLength / 2 ** 20).toFixed(0)} MB wasm`;

console.log('env.info', await call('env.info'));
const steps = await call('steps.list');
console.log('steps.list', steps.map((s) => `${s.order}:${s.short_label}${s.pipeline ? '*' : ''}`).join(' '));
const ps = await call('step.panel_state', { step: steps[0].name });
console.log('panel_state', steps[0].name, Object.keys(ps.params).join(','), '| reason:', ps.reason);
console.log('debug.sleep', await call('debug.sleep', { seconds: 0.2 }));

const data = process.argv[2];
if (data) {
  py.FS.mkdirTree('/data');
  py.FS.writeFile(`/data/${basename(data)}`, readFileSync(data));
  lap(`wrote ${basename(data)} to MEMFS (${mb()})`);
  const s = await call('dataset.open', { path: `/data/${basename(data)}`, name: basename(data) });
  lap(`dataset.open (${mb()})`);
  console.log(`${s.name}: ${s.n_obs} x ${s.n_vars}, X ${s.x_dtype}${s.x_sparse ? ' sparse' : ''}`);
  console.log(`layers: ${s.layers.join(', ')} | obsm: ${s.obsm.map((o) => `${o.key}(${o.width})`).join(', ')} | obsp: ${s.obsp.join(', ')}`);
  console.log(`obs (${s.obs.length}): ${s.obs.map((o) => `${o.name}:${o.kind}${o.n_categories ? `[${o.n_categories}]` : ''}`).join(', ')}`);
  console.log(`history (${s.history.length}): ${s.history.map((h) => h.step).join(' → ')}`);
}
console.log("SMOKE OK");
