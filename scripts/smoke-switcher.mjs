// Pyodide smoke of Unload, a Not loaded click and Remove (docs/contracts/dataset-switcher.md) on the self-hosted bundle
// (public/pyodide/), the way the worker runs it: replies through MEMFS files (scripts/pyfiles.mjs), the browser copies
// as bytes the worker keeps in browser storage (a Map standing in for OPFS), the app's calls in its order
// (state/datasets.svelte.ts). On a synthetic .h5ad opened as two datasets:
//   - "pbmc" opened (stage + inspect + open), a step (QC): unsaved changes; "bladder" opened: pbmc written to browser
//     storage first (snapshot.save), bladder current; two datasets;
//   - Unload of pbmc (not current): its browser copy deleted (snapshot.delete), nothing in Python changes (bladder still
//     open, its History as it was);
//   - a click on pbmc, Not loaded: the size check reads its first inspect (matrices with their non-zeros, the estimate's
//     input); it loads from its source (bladder clean: not written; dataset.stage + dataset.open replace it): a fresh
//     History from the file (QC gone), its own name;
//   - a step on bladder, so it is stored when left (back to pbmc from its source); then Remove of pbmc (current) with
//     the confirm: Python's dataset freed (dataset.close: no dataset open), then the next loaded one (bladder) read back
//     from its browser copy (snapshot.read) with its own name and History.
//
//   node scripts/smoke-switcher.mjs [synthetic.h5ad]   (default /tmp/claude-1001/synthetic_3k.h5ad)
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
async function snapshotSave(id) {
  const tmp = `/snap/${id}.h5ad`;
  await call('snapshot.write', { path: tmp });
  opfs.set(id, new Uint8Array(py.FS.readFile(tmp)));
  py.FS.unlink(tmp);
}
async function snapshotRestore(id, own) {
  const tmp = `/snap/${id}.h5ad`;
  py.FS.writeFile(tmp, opfs.get(id));
  try {
    return await call('snapshot.read', { path: tmp, workflow: null, ...own });
  } finally {
    py.FS.unlink(tmp);
  }
}
const snapshotDelete = (id) => opfs.delete(id);
const bytes = readFileSync(data);
/** the source read (dataset.stage copies the file into MEMFS; inspect on a first open; dataset.open; the app's name) */
async function readSource(name, inspect) {
  const path = `/data/${name}-${basename(data)}`;
  py.FS.writeFile(path, bytes);
  const info = inspect ? await call('dataset.inspect', { path }) : null;
  let s = await call('dataset.open', { path, name: basename(data), max_barcodes: null, workflow: null });
  if (s.name !== name) s = await call('dataset.rename', { name });
  return { s, info };
}
const steps = (s) => s.history.map((e) => e.step);
const done = (s) => s.history.filter((e) => !e.status || e.status === 'success').length;

// ---- two datasets: pbmc with a step (unsaved), then bladder (pbmc written to browser storage first)
const { s: p0, info } = await readSource('pbmc', true);
lap(`open pbmc ${p0.n_obs} x ${p0.n_vars}`);
const pBase = done(p0);
await call('step.run', { step: 'qc', params: {} });
const p1 = await call('dataset.summary');
assert(done(p1) === pBase + 1, 'pbmc: a step, unsaved changes');
await snapshotSave('ds-d1'); // leaving it: the switch rule writes it
const { s: b0 } = await readSource('bladder', false);
assert(b0.name === 'bladder' && done(b0) === pBase && opfs.has('ds-d1'), 'bladder current; pbmc in browser storage');

// ---- Unload of pbmc (not current): its copy deleted, Python untouched
snapshotDelete('ds-d1');
const b1 = await call('dataset.summary');
assert(!opfs.has('ds-d1') && same(b1.history, b0.history) && b1.name === 'bladder', 'Unload of pbmc: copy deleted, bladder still open as it was');

// ---- the click on Not loaded pbmc: the size check from its first inspect, then it loads from its source
const x = info.matrices.find((m) => m.name === 'X') ?? info.matrices[0];
assert(x && x.nnz > 0 && info.n_obs === p0.n_obs, `the size check's input: X with ${x?.nnz} non-zeros`);
const { s: p2 } = await readSource('pbmc', false); // bladder clean: not written, replaced
assert(p2.name === 'pbmc' && done(p2) === pBase && !steps(p2).includes('QC'), 'pbmc loaded from its source: its own name, a fresh History (unsaved changes lost)');

// ---- bladder stored with a step (the app's switches: pbmc clean, not written; bladder from its source, a step;
// back to pbmc: bladder written first, pbmc from its source); then Remove of pbmc (current) with the confirm
const { s: b3 } = await readSource('bladder', false);
await call('step.run', { step: 'qc', params: {} });
const bHist = steps(await call('dataset.summary'));
await snapshotSave('ds-d2');
const { s: p3 } = await readSource('pbmc', false);
assert(b3.name === 'bladder' && bHist.includes('QC') && opfs.has('ds-d2') && p3.name === 'pbmc', 'bladder stored with its step; pbmc current');
// Remove (confirmed): Python's dataset freed (toNone), then the next loaded one from its browser copy
await call('dataset.close');
let none = false;
try {
  await call('dataset.summary');
} catch {
  none = true;
}
assert(none, 'Remove of the current one: Python holds no dataset');
const b4 = await snapshotRestore('ds-d2', { name: 'bladder', source: basename(data), max_barcodes: null });
assert(b4.name === 'bladder' && same(steps(b4), bHist), `switched to bladder: its own History (${steps(b4).join(', ')})`);

lap(`${checks} checks passed`);
process.exit(0);
