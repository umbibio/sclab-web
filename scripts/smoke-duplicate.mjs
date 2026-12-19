// Pyodide smoke of Duplicate (docs/contracts/datasets-files-pages.md §1) on the self-hosted bundle (public/pyodide/),
// the way the worker runs it: replies through MEMFS files (scripts/pyfiles.mjs), the browser copies as bytes the worker
// keeps in browser storage (here a Map standing in for OPFS). On a synthetic .h5ad:
//   - open, two steps (QC, a column): the History;
//   - Duplicate of the open dataset: snapshot.write to MEMFS, the bytes kept as the copy's browser copy (snapshot.save
//     with dir "datasets"); the open dataset unchanged and still open;
//   - Duplicate of a dataset not open: its browser copy's bytes copied (snapshot.copy, no Python);
//   - switching to the copy (the switcher: the open one written to its own browser copy first, then snapshot.read of
//     the copy with its own name): same cells, genes, columns and History; a step on the copy;
//   - switching back: the original has its own History (the copy's step not in it), and the copy of the copy has the
//     History the copy had when it was made.
//
//   node scripts/smoke-duplicate.mjs [synthetic.h5ad]   (default /tmp/claude-1001/synthetic_3k.h5ad)
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const lock = JSON.parse(readFileSync(base + 'sclab-lock.json', 'utf8'));
const py = await loadPyodide({ indexURL: base, lockFileContents: lock, packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw Object.assign(new Error(`${method}: ${res.error.type}: ${res.error.message}`), { type: res.error.type });
  return res.result;
};
{
  const dir = '/home/pyodide/sclab_web';
  py.FS.mkdirTree(dir);
  const pydir = join(root, 'src/py/sclab_web');
  for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
  await py.runPythonAsync('import sclab, sclab_web');
  await call('packages.offer', { optional: manifest.optional ?? {} });
  await call('env.info');
  py.FS.mkdirTree('/data');
  py.FS.mkdirTree('/snap');
}
lap('import sclab');

// browser storage's "datasets" folder: id -> bytes (the worker's OPFS files)
const opfs = new Map();
/** snapshot.save {id, dir: 'datasets'}: Python writes the open dataset to MEMFS, the worker keeps the bytes */
async function snapshotSave(id) {
  const tmp = `/snap/${id}.h5ad`;
  await call('snapshot.write', { path: tmp });
  opfs.set(id, new Uint8Array(py.FS.readFile(tmp)));
  py.FS.unlink(tmp);
  return { id, bytes: opfs.get(id).byteLength };
}
/** snapshot.copy {from, to, dir: 'datasets'}: bytes only */
function snapshotCopy(from, to) {
  opfs.set(to, new Uint8Array(opfs.get(from)));
  return { id: to, bytes: opfs.get(to).byteLength };
}
/** snapshot.restore {id, dir: 'datasets', name, source}: copied to MEMFS, read by Python, freed */
async function snapshotRestore(id, own) {
  const tmp = `/snap/${id}.h5ad`;
  py.FS.writeFile(tmp, opfs.get(id));
  try {
    return await call('snapshot.read', { path: tmp, workflow: null, ...own });
  } finally {
    py.FS.unlink(tmp);
  }
}
const steps = (s) => s.history.map((e) => e.step);
const cols = (s) => s.obs.map((o) => o.name).sort();

const name = basename(data);
const path = `/data/${name}`;
py.FS.writeFile(path, readFileSync(data));
const s0 = await call('dataset.open', { path, name });
lap(`open ${s0.n_obs} x ${s0.n_vars}`);
await call('step.run', { step: 'qc', params: {} });
await call('step.run', { step: 'add_column', params: { axis: 'obs', column: 'dup_mark', dtype: 'int', value: 7 } });
const A = await call('dataset.summary');
assert(steps(A).includes('QC') && steps(A).includes('add_column'), 'the original: QC and a column in its History');

// Duplicate the open dataset: its browser copy written, the open one unchanged
const info = await snapshotSave('ds-d2');
assert(info.bytes > 0, `the copy's browser copy written (${(info.bytes / 1e6).toFixed(1)} MB)`);
const still = await call('dataset.summary');
assert(same(steps(still), steps(A)) && still.n_obs === A.n_obs && still.name === A.name, 'the open dataset unchanged and still open');

// the switch: the open one to its own browser copy, then the copy read with its own name
await snapshotSave('ds-d1');
const C = await snapshotRestore('ds-d2', { name: `${A.name} copy`, source: A.source ?? null });
assert(C.name === `${A.name} copy`, 'switched: the copy open under its own name');
assert(C.n_obs === A.n_obs && C.n_vars === A.n_vars, 'same cells and genes');
assert(same(cols(C), cols(A)), 'same cell columns');
assert(same(steps(C), steps(A)), `same History (${steps(C).join(', ')})`);
assert(same(C.history.map((e) => e.params), A.history.map((e) => e.params)), 'same History params');

// a step on the copy; then Duplicate of a dataset not open (the copy, after it was written again by a switch)
await call('step.run', { step: 'add_column', params: { axis: 'obs', column: 'copy_only', dtype: 'int', value: 1 } });
const C2 = await call('dataset.summary');
assert(steps(C2).length === steps(A).length + 1, 'the copy: one step more');
await snapshotSave('ds-d2'); // the switch away writes it to its browser copy
const cc = snapshotCopy('ds-d2', 'ds-d3');
assert(cc.bytes === opfs.get('ds-d2').byteLength, "a non-open dataset's browser copy copied, byte for byte");

// back to the original: its own History
const A2 = await snapshotRestore('ds-d1', { name: A.name, source: A.source ?? null });
assert(A2.name === A.name && same(steps(A2), steps(A)), 'back to the original: its own History');
assert(!cols(A2).includes('copy_only'), "the copy's column not in the original");
// the copy of the copy: what the copy had
const CC = await snapshotRestore('ds-d3', { name: `${A.name} copy copy`, source: A.source ?? null });
assert(same(steps(CC), steps(C2)) && cols(CC).includes('copy_only'), 'the copy of the copy: the History and columns the copy had');

lap(`${checks} checks passed`);
process.exit(0);
