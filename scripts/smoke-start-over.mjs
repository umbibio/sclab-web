// Pyodide smoke of Start over (docs/contracts/start-over.md) on the self-hosted bundle (public/pyodide/), the way the
// worker runs it: the file staged in MEMFS, replies through MEMFS files (scripts/pyfiles.mjs), the app's calls in its
// order (dataset.restage's copy, start_over.columns, dataset.start_over, a Restore's reopen + session.replay). On a
// synthetic .h5ad:
//   - QC, a column (add_column), a label (apply_label), a Keep / Drop dropping one batch: start_over.columns groups them
//     (the label and the column Yours, QC's columns From steps);
//   - dataset.start_over keeping the label and the int column: the cells back, the kept columns re-joined by barcode
//     (missing for the dropped cells, the categorical without an "NA" category, Int nullable), the file's History then
//     "Started over"; the same dataset slot;
//   - a failure (a path that isn't there): the dataset exactly as it was;
//   - a Restore after a step: reopen the source and replay "Started over" and the step: the kept columns again;
//   - the h5ad written after a start over carries only the new History.
//
//   node scripts/smoke-start-over.mjs [synthetic.h5ad]   (default /tmp/claude-1001/synthetic_3k.h5ad)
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
await call('packages.offer', { optional: manifest.optional ?? {} });
await call('env.info');

// the worker stages a file under /data; a restage copies the source again (same bytes, a fresh path)
py.FS.mkdirTree('/data');
const bytes = readFileSync(data);
let stagedN = 0;
const stage = () => {
  const p = `/data/${stagedN++ ? `${stagedN}-` : ''}${basename(data)}`;
  py.FS.writeFile(p, bytes);
  return p;
};
const name = basename(data);
const s0 = await call('dataset.open', { path: stage(), name });
const openHist = s0.history.length;
const openObs = s0.obs.map((o) => o.name);
const [N, G] = [s0.n_obs, s0.n_vars];
lap(`open ${N} x ${G}`);

const pyState = () =>
  JSON.parse(
    py.runPython(`
import json, sclab_web.rpc as r
a = r.S.adata
o = a.obs
def col(c):
    if c not in o: return None
    s = o[c]
    return {"dtype": str(s.dtype), "missing": int(s.isna().sum()), "cats": [str(x) for x in s.cat.categories] if str(s.dtype) == "category" else None}
json.dumps({"shape": list(a.shape), "active": r.S.active, "obs": list(map(str, o.columns)), "lab": col("lab"), "n": col("n"), "id": id(a)})`),
  );

await call('step.run', { step: 'qc', params: {} });
await call('step.run', { step: 'add_column', params: { axis: 'obs', column: 'n', dtype: 'int', value: 3 } });
await call('step.run', { step: 'apply_label', params: { column: 'lab', label: 'L1', filters: { batch: { isin: ['b1'] } }, n: null } });
const nb2 = Number(py.runPython(`import sclab_web.rpc as r; int((r.S.adata.obs["batch"] == "b2").sum())`));
await call('step.run', { step: 'filter_rows', params: { filters: { batch: { isin: ['b2'] } }, drop: true, n: nb2 } });
const sAfter = await call('dataset.summary');
assert(sAfter.n_obs === N - nb2, `Keep / Drop dropped ${nb2} cells`);
lap('qc, a column, a label, a Keep / Drop');

// ---- start_over.columns
const { columns } = await call('start_over.columns', { since: openHist, open_obs: openObs });
const g = Object.fromEntries(columns.map((c) => [c.name, c.group]));
assert(g.lab === 'yours' && g.n === 'yours', `the label and the column: Yours (${JSON.stringify(g)})`);
assert(Object.entries(g).some(([c, grp]) => grp === 'steps' && !['lab', 'n'].includes(c)), "QC's columns: From steps");
assert(!('batch' in g) && !('cell_type' in g), "the file's own columns are not listed");

// ---- a failure: nothing changes
const before = pyState();
const sBefore = await call('dataset.summary');
let failed = null;
try {
  await call('dataset.start_over', { path: '/data/gone.h5ad', keep: ['lab'] });
} catch (e) {
  failed = e;
}
assert(failed, `a missing file fails (${failed?.message.split('\n')[0]})`);
assert(same(pyState(), before), 'the dataset exactly as it was (same object, slot, columns)');
assert(same(await call('dataset.summary'), sBefore), 'its summary as it was');

// ---- start over, keeping the label and the int column
const s1 = await call('dataset.start_over', { path: stage(), keep: ['lab', 'n'], max_barcodes: null, workflow: null });
const a1 = pyState();
lap('start over');
assert(s1.n_obs === N && s1.n_vars === G, 'reopened as first opened: all cells, all genes');
assert(a1.active === before.active, 'the same dataset slot');
assert(same(s1.history.map((h) => h.step), [...s0.history.map((h) => h.step), 'Started over']), "History: the file's own, then Started over");
assert(same(s1.history.at(-1).params.kept, ['lab', 'n']), 'its params: the kept columns');
assert(same(a1.obs, [...openObs, 'lab', 'n']), "the file's columns and the kept ones, nothing else");
assert(a1.lab.dtype === 'category' && same(a1.lab.cats, ['L1']), 'the label: categorical, no "NA" category');
assert(a1.lab.missing === N - Number(py.runPython(`import sclab_web.rpc as r; int((r.S.adata.obs["batch"] == "b1").sum())`)), 'missing for the cells it never labeled and the dropped ones');
assert(a1.n.dtype === 'Int64' || a1.n.dtype === 'Int32', `the int column: nullable (${a1.n.dtype})`);
assert(a1.n.missing === nb2, 'missing for the dropped cells only');

// ---- the saved file: only the new History
const out = '/data/out.h5ad';
py.runPython(`import sclab_web.rpc as r; r.S.adata.write_h5ad(${JSON.stringify(out)})`);
const saved = JSON.parse(
  py.runPython(`
import json, anndata as ad
from sclab import read_step_history
a = ad.read_h5ad(${JSON.stringify(out)})
json.dumps([h["step"] for h in read_step_history(a)])`),
);
assert(same(saved, [...s0.history.map((h) => h.step), 'Started over']), 'the written h5ad: only the new History');

// ---- a step after it, then a Restore by reopening and replaying (the app's way without a restore point)
await call('step.run', { step: 'add_column', params: { axis: 'obs', column: 'm', dtype: 'float', value: 1.5 } });
const hist = (await call('dataset.summary')).history;
await call('dataset.open', { path: stage(), name, replace: true });
let sr;
for (const e of hist.slice(openHist)) sr = await call('session.replay', { entries: [e] });
const a2 = pyState();
lap('reopen and replay');
assert(same(sr.history.map((h) => h.step), hist.map((h) => h.step)), 'the replay: History as before');
assert(same(a2.obs, [...openObs, 'lab', 'n', 'm']), 'the kept columns joined again, then the later column');
assert(a2.lab.missing === a1.lab.missing && a2.n.missing === a1.n.missing, 'with the same missing cells');

console.log(`smoke-start-over: ${checks} checks passed`);
process.exit(0);
