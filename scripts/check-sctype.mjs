// Node Pyodide check of scType (sclab's step "sctype") through the rpc, as the worker calls it (replies through MEMFS
// files): synthetic marker files made here (a long CSV, a sheet-style .xlsx, a GMT) on a synthetic dataset; an .xlsx
// before openpyxl is loaded offers its install (the needs path: rpc's `install`), then, loaded, reads as
// Positive/negative; the panel's summary and gene match lines; a run's toast, History's fingerprint and the outputs;
// the Results entry and its table.
//   node scripts/check-sctype.mjs <sclab-web root>
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const [root] = process.argv.slice(2);
if (!root) {
  console.error('usage: node scripts/check-sctype.mjs <sclab-web root>');
  process.exit(2);
}
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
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
console.log('sclab ' + py.runPython('sclab.__version__'));

const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}`);
  return res.result;
};

// log-normalized X, raw counts, three groups each expressing its 6 markers, leiden
await py.runPythonAsync(`
import numpy as np, scipy.sparse as sp, anndata as ad, pandas as pd, os
rng = np.random.default_rng(0)
n, g = 300, 60
group = np.repeat(np.arange(3), n // 3)
TYPES = {f"T{t}": [f"Gene{t * 10 + i:03d}" for i in range(6)] for t in range(3)}
c = rng.poisson(0.5, (n, g)).astype(np.float32)
for t, genes in enumerate(TYPES.values()):
    c[np.ix_(group == t, [int(x[4:]) for x in genes])] += rng.poisson(6, ((group == t).sum(), len(genes)))
a = ad.AnnData(sp.csr_matrix(np.log1p(c / c.sum(1, keepdims=True) * 1e4).astype(np.float32)),
               obs=pd.DataFrame(index=[f"c{i}" for i in range(n)]), var=pd.DataFrame(index=[f"Gene{i:03d}" for i in range(g)]))
a.layers["counts"] = sp.csr_matrix(c)
a.obs["leiden"] = pd.Categorical([str(x) for x in group])
os.makedirs("/data", exist_ok=True)
a.write_h5ad("/data/syn.h5ad")
rows = [f"{x},{t},1.0" for t, gs in TYPES.items() for x in gs]
open("/data/long.csv", "w").write("gene,cell_type,weight\\n" + "\\n".join(rows) + "\\nNotAGene,T0,0.5\\n")
open("/data/sets.gmt", "w").write("".join(f"{t}\\tsynthetic\\t" + "\\t".join(gs) + "\\n" for t, gs in TYPES.items()))
open("/data/sheet.xlsx", "wb").write(b"PK")  # not read before openpyxl: only its name counts
`);
await call('packages.offer', { optional: manifest.optional, core: manifest.packages }); // as the worker, at boot
await call('dataset.open', { path: '/data/syn.h5ad', name: 'syn.h5ad', roles: { X: 'lognorm', counts: 'counts' }, analyze: 'X' });
const base_ = { markers_format: 'auto', cluster_key: 'leiden', key_added: 'sctype', match_case: false, tissue: null, gene_col: null, celltype_col: null, weight_col: null };
const panel = (file, more = {}) => call('step.panel_state', { step: 'sctype', params: { ...base_, markers_path: `/data/${file}`, ...more } });

let st = await panel('long.csv');
assert(st.reason === null && st.sctype.summary === 'Long table · 19 markers · 3 cell types', `long CSV: ${st.sctype.summary}`);
assert(st.sctype.match === '18 of 19 marker genes found', `long CSV: ${st.sctype.match}`);
st = await panel('sets.gmt');
assert(st.reason === null && st.sctype.summary === 'Gene sets · 3 sets', `GMT: ${st.sctype.summary}`);

// .xlsx without openpyxl: sclab's needs, the bundle's install offer
st = await panel('sheet.xlsx');
assert(st.install?.feature === 'openpyxl', `xlsx: openpyxl offered (${JSON.stringify(st.install)} · ${st.unavailable})`);
await py.loadPackage(manifest.optional.openpyxl.packages, { messageCallback: () => {} });
await py.runPythonAsync(`
sheet = pd.DataFrame({"cell type": list(TYPES), "positive genes": [",".join(gs) for gs in TYPES.values()],
                      "negative genes": [",".join(TYPES[f"T{(t + 1) % 3}"][:2]) for t in range(3)]})
sheet.to_excel("/data/sheet.xlsx", index=False)
`);
st = await panel('sheet.xlsx');
assert(!st.install && st.sctype.summary === 'Positive/negative · 3 cell types', `sheet xlsx: ${st.sctype.summary} · ${st.reason}`);
assert(st.params.markers_format.options[0][0] === 'Detected · Positive/negative', 'sheet xlsx: Detected · Positive/negative');

const run = await call('step.run', { step: 'sctype', params: { ...base_, markers_path: '/data/sheet.xlsx' } });
assert(/^Labeled [\d,]+ cells · 3 cell types · [\d,]+ Unknown$/.test(run.done), `run: ${run.done}`);
assert(run.entry.params.markers_sha256?.length === 64 && run.entry.params.markers_format === 'sheet', 'History: the fingerprint, the format used');
const cols = (await call('columns.list', { axis: 'obs' })).columns.map((c) => c.name);
assert(cols.includes('sctype') && cols.includes('sctype_noNA'), 'outputs: sctype, sctype_noNA');

// Results: "scType · sctype", its cell types by Cells (Unknown last), Median score with saved scores
await call('step.run', { step: 'sctype', params: { ...base_, markers_path: '/data/long.csv', save_scores: true } });
const res = (await call('results.list')).filter((r) => r.kind === 'sctype');
assert(res.length === 1 && res[0].name === 'scType · sctype' && res[0].columns.map((c) => c.name).join() === 'cell_type,cells,median_score', `Results: ${JSON.stringify(res.map((r) => [r.name, r.columns]))}`);
const tab = await call('result.table', { key: 'sctype', group: '' });
const cells = tab.rows.map((r) => r[1]);
assert(tab.total === res[0].n_rows && cells.reduce((a, b) => a + b, 0) === 300 && cells.every((c, i) => !i || c <= cells[i - 1] || tab.rows[i][0] === 'Unknown'), `Results table: ${JSON.stringify(tab.rows)}`);
assert(tab.rows.every((r) => typeof r[2] === 'number'), 'Results table: median scores');

// Weight column "None" (sclab dev69, weight_col false): offered, kept as false through the panel, the run, History and the code
st = await panel('long.csv');
assert(st.params.weight_col.visible && JSON.stringify(st.params.weight_col.options.slice(0, 2)) === '[["Detected",null],["None",false]]', `Weight column: ${JSON.stringify(st.params.weight_col)}`);
st = await panel('long.csv', { weight_col: false });
assert(st.reason === null && st.params.weight_col.value === false && st.params.weight_col.visible, `weight off: ${st.reason} ${JSON.stringify(st.params.weight_col)}`);
const off = await call('step.run', { step: 'sctype', params: { ...base_, markers_path: '/data/long.csv', key_added: 'noweight', weight_col: false } });
assert(off.entry.params.weight_col === false, `History records weight_col false (${JSON.stringify(off.entry.params.weight_col)})`);
assert((await call('session.code')).code.includes('weight_col=False'), 'the code passes weight_col=False');
// sclab dev74: Markers is a File param (the app's Files picker, from its kind and suffixes: no .gmt.gz), empty null
const fileParam = (await call('steps.list')).find((s) => s.name === 'sctype').params.find((p) => p.name === 'markers_path');
assert(fileParam.type === 'File' && fileParam.kind === 'markers' && fileParam.what === 'Markers file' && fileParam.default === null, `Markers: a File param (${JSON.stringify(fileParam)})`);
assert(fileParam.accept.includes('.gmt') && fileParam.accept.includes('.csv.gz') && !fileParam.accept.includes('.gmt.gz'), `Markers: its suffixes ${fileParam.accept}`);
assert((await call('step.panel_state', { step: 'sctype', unset: ['markers_path'] })).params.markers_path.value === null, 'Markers: empty (unset) is null');

// a library file (the worker's /files/<sha256>/<name>, mounted for the call): recorded, renamed in Files, replayed under
// its new name (rpc's _file_renamed: the record follows); changed under the same path: refused up front, nothing applied
const sha = py.runPython(`
import hashlib, shutil
sha = hashlib.sha256(open("/data/long.csv", "rb").read()).hexdigest()
os.makedirs(f"/files/{sha}", exist_ok=True)
shutil.copy("/data/long.csv", f"/files/{sha}/markers.csv")
sha`);
const libRun = await call('step.run', { step: 'sctype', params: { ...base_, markers_path: `/files/${sha}/markers.csv`, key_added: 'libtype' } });
const rec = libRun.entry.params;
assert(rec.markers_file === 'markers.csv' && rec.markers_sha256 === sha && rec.markers_size > 0, `History: the record (${rec.markers_file}, ${rec.markers_sha256?.slice(0, 8)}, ${rec.markers_size})`);
const libEntry = libRun.entry;
py.runPython(`os.rename(f"/files/${sha}/markers.csv", f"/files/${sha}/renamed.csv")`);
await call('dataset.open', { path: '/data/syn.h5ad', name: 'syn.h5ad', roles: { X: 'lognorm', counts: 'counts' }, analyze: 'X' });
const renamed = { ...libEntry, params: { ...libEntry.params, markers_path: `/files/${sha}/renamed.csv` } };
const rep = await call('session.replay', { entries: [renamed] });
assert(rep.history.at(-1).params.markers_file === 'renamed.csv', `replay after a rename in Files: the record follows (${rep.history.at(-1).params.markers_file})`);
py.runPython(`open(f"/files/${sha}/renamed.csv", "a").write("Gene000,T9,1.0\\n")`);
await call('dataset.open', { path: '/data/syn.h5ad', name: 'syn.h5ad', roles: { X: 'lognorm', counts: 'counts' }, analyze: 'X' });
const refused = JSON.parse(await rpcReply(py, 'session.replay', { entries: [renamed] }));
assert(!refused.ok && refused.error.message.includes("Markers file 'renamed.csv' is missing or changed (sha256 differs)"), `replay of a changed markers file: refused (${refused.error?.message.split('\n').at(-1)})`);
const left = (await call('dataset.summary')).history.filter((h) => h.status === 'success' && h.step === 'Cell type (scType)').length;
assert(left === 0, 'replay refused: nothing applied');
console.log('check-sctype: all passed');
