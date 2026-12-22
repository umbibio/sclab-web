// Node Pyodide check of the dataset merge through the rpc (as the worker calls it, replies through MEMFS files):
// dataset.bytes, merge.add_input / merge.release, merge.preview (inner, outer, equalize depth, the label column
// replaced, errors) and merge.create (inner with equalize depth, outer), the "merge" history entry, the label column
// as the batch key, a step on the merged dataset, a browser-copy round trip and the generated code.
// The second input is synthetic too: made here from the first (a cell subset with renamed cells, some genes dropped,
// counts tripled, a "sample" column of its own).
//   node scripts/check-merge.mjs <sclab-web root> <synthetic.h5ad>
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const [root, data] = process.argv.slice(2);
if (!root || !data) {
  console.error('usage: node scripts/check-merge.mjs <sclab-web root> <synthetic.h5ad>');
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
const pyJson = async (code) => JSON.parse(await py.runPythonAsync(code));

py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
const A = basename(data).replace(/\.h5ad$/, '');

/** Open the synthetic dataset and run QC (the open dataset of a merge has a history and a counts layer). */
async function openA() {
  const s = await call('dataset.open', { path, name: basename(data) });
  const qc = await call('step.run', { step: 'qc', params: {} });
  assert(qc.entry.status === 'success', `${A}: QC`);
  return s;
}

// the second input: a subset of the first file with renamed cells, 40 genes fewer, 3x the counts, its own "sample"
const B = await pyJson(`
import json, numpy as np, scipy.sparse as sp, anndata as ad
a = ad.read_h5ad(${JSON.stringify(path)})
counts = a.layers["counts"] if "counts" in a.layers else a.X
b = ad.AnnData(X=sp.csr_matrix(counts[:900, 40:]) * 3, obs=a.obs.iloc[:900].copy(), var=a.var.iloc[40:].copy())
b.obs_names = ["B_" + str(n) for n in b.obs_names]
b.obs["sample"] = "old"
# columns only B has (the merge keeps them: NA for the other cells)
b.obs["b_int"] = np.arange(b.n_obs); b.obs["b_bool"] = np.arange(b.n_obs) % 2 == 0; b.obs["b_text"] = ["n%d" % i for i in range(b.n_obs)]
b.X = b.X.astype(np.float32)
import os; os.makedirs("/merge", exist_ok=True)
b.write_h5ad("/merge/b.h5ad")
json.dumps({"n_obs": int(b.n_obs), "n_vars": int(b.n_vars)})`);
lap(`second input: ${B.n_obs} x ${B.n_vars}`);

// ---------------------------------------------------------------- inputs, sizes
const sumA = await openA();
const nA = await pyJson('import json, sclab_web.rpc as r; json.dumps([int(r.S.adata.n_obs), int(r.S.adata.n_vars)])');
lap(`${A} after QC: ${nA[0]} x ${nA[1]} (opened ${sumA.n_obs} x ${sumA.n_vars})`);
const bytes = (await call('dataset.bytes')).bytes;
assert(bytes > 1e6, `dataset.bytes: ${(bytes / 2 ** 20).toFixed(1)} MB`);
const add = await call('merge.add_input', { key: 'b', path: '/merge/b.h5ad' });
assert(add.n_obs === B.n_obs && add.n_vars === B.n_vars && add.bytes > 0, `merge.add_input: ${add.n_obs} x ${add.n_vars}, ${(add.bytes / 2 ** 20).toFixed(1)} MB`);
const expect = await pyJson(`
import json, sclab_web.rpc as r, pandas as pd
ga = pd.Index(r.S.adata.var_names); gb = pd.Index(r._MERGE["b"].var_names)
json.dumps({"shared": int(len(ga.intersection(gb))), "union": int(len(ga.union(gb)))})`);
lap(`genes: ${expect.shared} shared, ${expect.union} in all`);

const inputs = [
  { key: 'current', value: A, name: A },
  { key: 'b', value: 'B', name: 'B set' },
];

// ---------------------------------------------------------------- preview
let pv = await call('merge.preview', { inputs, join: 'inner', label: 'sample', equalize_depth: false });
lap(`inner preview: ${pv.n_obs} x ${pv.n_vars} · warnings ${JSON.stringify(pv.warnings)} · errors ${JSON.stringify(pv.errors)}`);
assert(pv.n_obs === nA[0] + B.n_obs, 'inner: cells add up');
assert(pv.n_vars === expect.shared && pv.shared_genes === expect.shared && pv.union_genes === expect.union, 'inner: shared genes only');
assert(pv.errors.length === 0, 'inner: no errors');
const [ra, rb] = pv.datasets;
assert(ra.key === 'current' && rb.key === 'b' && rb.name === 'B set', 'rows in input order');
assert(ra.genes_dropped === nA[1] - expect.shared && rb.genes_dropped === B.n_vars - expect.shared, `genes dropped ${ra.genes_dropped}, ${rb.genes_dropped}`);
assert(ra.genes_filled === 0 && rb.genes_filled === 0, 'inner: nothing filled');
assert(ra.counts === 'Integer' && rb.counts === 'Integer', 'counts check: integer');
assert(ra.id_kind === 'Symbols' || ra.id_kind === 'Ensembl IDs', `ID kind: ${ra.id_kind}`);
assert(rb.median_counts > 2 * ra.median_counts * 0.9, `B is deeper: median ${rb.median_counts} vs ${ra.median_counts}`);
assert(Math.abs(ra.depth_ratio - 1) < 1e-9 && rb.depth_ratio >= 2, `depth ratio ${ra.depth_ratio.toFixed(2)}, ${rb.depth_ratio.toFixed(2)}`);
assert(pv.min_median_counts === ra.median_counts, 'lowest median counts');
assert(pv.warnings.some((w) => /^Depth differs \d+\.\d× · Equalize depth thins to [\d,]+ median counts$/.test(w)), 'depth warning');
assert(pv.warnings.includes("B set already has 'sample' · values replaced") && rb.label_replaced && !ra.label_replaced, 'label column replaced warning');
assert(pv.warnings.every((w) => !w.endsWith('.')), 'warnings have no trailing period');
const onlyB = ['b_int', 'b_bool', 'b_text'];
assert(onlyB.every((c) => JSON.stringify(pv.columns_partial[c]) === '["B"]'), `columns only B has: ${JSON.stringify(pv.columns_partial)}`);
// A's QC columns too, if B's file lacks them
assert(Object.entries(pv.columns_partial).every(([c, v]) => onlyB.includes(c) || JSON.stringify(v) === JSON.stringify([A])), 'the others: only A has them');
assert(!('sample' in pv.columns_partial) && !('original_barcode' in pv.columns_partial), 'label and original_barcode never listed');

pv = await call('merge.preview', { inputs, join: 'outer', label: 'sample', equalize_depth: false });
assert(pv.n_vars === expect.union, `outer: all genes (${pv.n_vars})`);
assert(pv.datasets[0].genes_filled === expect.union - nA[1] && pv.datasets[1].genes_filled === expect.union - B.n_vars, `outer: genes filled ${pv.datasets[0].genes_filled}, ${pv.datasets[1].genes_filled}`);
assert(pv.datasets.every((r) => r.genes_dropped === 0), 'outer: nothing dropped');

pv = await call('merge.preview', { inputs, join: 'inner', label: 'sample', equalize_depth: true });
assert(pv.errors.length === 0 && !pv.warnings.some((w) => w.startsWith('Depth differs')), 'equalize: no depth warning');
assert(pv.datasets.every((r) => r.depth_ratio === 1 && r.median_counts === pv.min_median_counts), 'equalize: every median at the lowest');
assert(pv.datasets[1].median_genes <= pv.datasets[0].median_genes * 1.5, `equalize: expected median genes ${pv.datasets.map((r) => r.median_genes.toFixed(0)).join(', ')}`);

let err = await fails('merge.preview', { inputs: [inputs[0], { ...inputs[1], value: A }], join: 'inner', label: 'sample' });
assert(err?.message === 'Values must differ', `duplicate values: ${err?.message}`);
err = await fails('merge.preview', { inputs, join: 'inner', label: ' ' });
assert(err?.message === 'Label column required', `empty label: ${err?.message}`);
err = await fails('merge.preview', { inputs: [inputs[0], { key: 'nope', value: 'x', name: 'Kidney' }], join: 'inner', label: 'sample' });
assert(err?.type === 'LookupError' && err.message === 'Kidney not read', `input not read: ${err?.message}`);

// ---------------------------------------------------------------- release
await call('merge.add_input', { key: 'tmp', path: '/merge/b.h5ad' });
let rel = await call('merge.release', { keep: ['b'] });
assert(rel.released === 1 && JSON.stringify(rel.kept) === '["b"]', 'merge.release keeps the inputs asked for');

// ---------------------------------------------------------------- create: inner, equalize depth
let t = performance.now();
let m = await call('merge.create', { inputs, name: 'merged', join: 'inner', label: 'sample', equalize_depth: true, workflow: 'standard' });
lap(`merge.create inner + equalize: ${m.n_obs} x ${m.n_vars} in ${((performance.now() - t) / 1000).toFixed(1)} s`);
assert(m.name === 'merged' && m.n_obs === nA[0] + B.n_obs && m.n_vars === expect.shared, 'merged shape');
assert(m.history.length === 1 && m.history[0].step === 'merge' && m.history[0].status === 'success', 'one History entry: merge');
const hp = m.history[0].params;
assert(hp.join === 'inner' && hp.label === 'sample' && hp.equalize_depth === true, `merge params: join=${hp.join}, label=${hp.label}, equalize_depth=${hp.equalize_depth}`);
assert(JSON.stringify(hp.parents.map((p) => p.name)) === JSON.stringify([A, 'B']), `parents: ${JSON.stringify(hp.parents.map((p) => p.name))}`);
assert(hp.parents[0].history_hash && hp.parents[0].history_hash !== hp.parents[1].history_hash, "parents' history hashes recorded");
const obsSample = m.obs.find((o) => o.name === 'sample');
assert(obsSample?.kind === 'categorical' && obsSample.n_categories === 2, 'label column: categorical, 2 values');
const col = (n) => m.obs.find((o) => o.name === n);
assert(col('b_int')?.dtype === 'Int64' && col('b_bool')?.dtype === 'boolean' && col('b_text')?.kind !== 'numeric', `columns only B has kept: ${JSON.stringify(onlyB.map((n) => col(n)?.dtype))}`);
const page = await call('obs.table', { offset: 0, limit: 1, columns: onlyB });
assert(JSON.stringify(page.rows[0].slice(1)) === '[null,null,null]', "A's cells: NA");
const chk = await pyJson(`
import json, numpy as np, sclab_web.rpc as r
a = r.S.adata
tot = np.asarray(a.X.sum(axis=1)).ravel()
med = {str(k): float(np.median(tot[(a.obs["sample"] == k).to_numpy()])) for k in a.obs["sample"].cat.categories}
x = a.X.data if hasattr(a.X, "data") else np.asarray(a.X)
json.dumps({"med": med, "int": bool(np.all(np.mod(x, 1) == 0)), "counts": "counts" in a.layers,
            "batch": getattr(r.S.session.processor, "batch_key", None), "cats": [str(c) for c in a.obs["sample"].cat.categories],
            "left": len(r._MERGE), "settings": a.uns["sclab"].get("settings")})`);
lap(`after thinning: median counts ${JSON.stringify(chk.med)}`);
assert(chk.int && chk.counts, 'merged X: integer counts, counts layer');
const meds = Object.values(chk.med);
assert(Math.max(...meds) / Math.min(...meds) < 1.15, 'equalized depth: medians within 15%');
assert(JSON.stringify(chk.cats.sort()) === JSON.stringify([A, 'B'].sort()), `sample values: ${chk.cats}`);
assert(chk.batch === 'sample', `batch key: ${chk.batch}`);
assert(chk.left === 0, 'inputs freed');
const qc = await call('step.run', { step: 'qc', params: {} });
assert(qc.entry.status === 'success' && qc.summary.history.length === 2, 'QC runs on the merged dataset');
const code = (await call('session.code')).code;
assert(code.includes('merge_datasets'), 'generated code merges the parents');

// a browser copy round trip (snapshot.write / snapshot.read): the merge entry and the batch key stay
py.FS.mkdirTree('/snap');
await call('snapshot.write', { path: '/snap/merged.h5ad' });
const back = await call('snapshot.read', { path: '/snap/merged.h5ad', workflow: 'standard' });
const batch2 = py.runPython('import sclab_web.rpc as r; str(getattr(r.S.session.processor, "batch_key", None))');
assert(back.history[0].step === 'merge' && back.history.length === 2 && batch2 === 'sample', 'browser copy keeps the merge entry and the batch key');
// the switcher reads a dataset's copy with its own name and source, and renames the open dataset
await call('snapshot.read', { path: '/snap/merged.h5ad', workflow: 'standard', name: 'merged copy', source: null, max_barcodes: null });
const own = py.runPython('import sclab_web.rpc as r; f"{r.S.name}|{r.S.source}"');
assert(own === 'merged copy|None', `browser copy takes its own name and source: ${own}`);
const ren = await call('dataset.rename', { name: 'merged renamed' });
assert(ren.name === 'merged renamed' && ren.history.length === 2, 'dataset.rename keeps the history');
// Export… of a dataset in browser storage: its copy gzip-compressed by snapshot.compress (streamed with h5py), read
// back equal to the copy, every chunkable array gzip-compressed
await call('snapshot.compress', { src: '/snap/merged.h5ad', dst: '/snap/merged.gz.h5ad' });
const cmp = await pyJson(`
import json, os, h5py, numpy as np, anndata as ad, scipy.sparse as sp
a = ad.read_h5ad('/snap/merged.h5ad'); b = ad.read_h5ad('/snap/merged.gz.h5ad')
dense = lambda m: m.toarray() if sp.issparse(m) else np.asarray(m)
plain = []
def visit(name, node):
    if isinstance(node, h5py.Dataset) and node.shape != () and node.size and node.compression != 'gzip':
        plain.append(name)
with h5py.File('/snap/merged.gz.h5ad') as f:
    f.visititems(visit)
json.dumps({
  "x": bool(np.array_equal(dense(a.X), dense(b.X))),
  "counts": bool(np.array_equal(dense(a.layers['counts']), dense(b.layers['counts']))),
  "obs": bool(a.obs.equals(b.obs)), "var": bool(a.var.equals(b.var)),
  "obsm": sorted(a.obsm) == sorted(b.obsm), "uns": sorted(a.uns) == sorted(b.uns),
  "hist": a.uns['sclab']['history'] == b.uns['sclab']['history'] if 'history' in a.uns.get('sclab', {}) else None,
  "plain": plain, "sizes": [os.path.getsize('/snap/merged.h5ad'), os.path.getsize('/snap/merged.gz.h5ad')],
})`);
lap(`snapshot.compress: ${cmp.sizes[0]} -> ${cmp.sizes[1]} bytes`);
assert(cmp.x && cmp.counts && cmp.obs && cmp.var && cmp.obsm && cmp.uns && cmp.hist !== false, `compressed copy reads back equal: ${JSON.stringify(cmp)}`);
assert(cmp.plain.length === 0 && cmp.sizes[1] < cmp.sizes[0], `compressed copy: every array gzip, smaller: ${JSON.stringify(cmp)}`);
const back2 = await call('snapshot.read', { path: '/snap/merged.gz.h5ad', workflow: 'standard', name: 'merged gz' });
assert(back2.history[0].step === 'merge' && back2.history.length === 2, 'compressed copy opens with its History');

// ---------------------------------------------------------------- create: outer
await openA();
await call('merge.add_input', { key: 'b', path: '/merge/b.h5ad' });
t = performance.now();
m = await call('merge.create', { inputs, name: 'merged outer', join: 'outer', label: 'batch_of', equalize_depth: false });
lap(`merge.create outer: ${m.n_obs} x ${m.n_vars} in ${((performance.now() - t) / 1000).toFixed(1)} s`);
assert(m.n_vars === expect.union && m.history[0].params.join === 'outer' && m.history[0].params.equalize_depth === false, 'outer: all genes');
// the 40 genes B never had: zero for B's cells
const filled = await pyJson(`
import json, numpy as np, anndata as ad, sclab_web.rpc as r
src = ad.read_h5ad(${JSON.stringify(path)}, backed="r")
gone = [g for g in list(src.var_names[:40]) if g in r.S.adata.var_names]
a = r.S.adata
cells = (a.obs["batch_of"] == "B").to_numpy()
idx = [a.var_names.get_loc(g) for g in gone]
json.dumps({"n": len(gone), "sum": float(a.X[cells][:, idx].sum()), "a_sum": float(a.X[~cells][:, idx].sum())})`);
assert(filled.n > 0 && filled.sum === 0 && filled.a_sum > 0, `outer: ${filled.n} genes missing from B are 0 in its cells`);
rel = await call('merge.release');
assert(rel.released === 0, 'nothing left to release');
lap('all merge checks passed');
