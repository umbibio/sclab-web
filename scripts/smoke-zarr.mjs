// Node smoke test of the Zarr view-only path (sclab's lazy Session) on the self-hosted bundle (public/pyodide/), on
// synthetic data only: writes a small store with sclab.io.write_web_zarr, then calls the RPC methods the worker calls,
// the way it calls them (dataset.inspect, dataset.view, step panels, plot.* and result.dotplot through take_buffers,
// views.save, dataset.load with the progress hook, Cancel through the interrupt buffer), then sclab dev101's previews
// (write_web_zarr x="csc": X column-major, loaded as CSR since dev102; x="none": no X, refused with sclab dev102's
// reason). With URL=1 the stores are also served over HTTP from this process and opened by URL
// (sclab's FetchStore: needs JSPI in this node), with the addresses `?open=` passes on (url-args.md): a .zarr/ with its
// trailing slash, a Zarr v2 store with consolidated metadata (.zmetadata), and stores at addresses without .zarr
// (datasets/atlas-v2, datasets/old-v2: read with sclab dev103's format="zarr", as the worker passes it). With URL=1
// the viewer tier's fetch guard (src/lib/viewer/fetchGuard.ts) is under this process's fetch, as the worker installs
// it under its own before Pyodide loads: Python's reads of a guarded address follow no redirect (one to a private host
// is refused), have a byte cap per response, and get a signed store's query added (Python never holds it).
//
//   node scripts/smoke-zarr.mjs            # local store (MEMFS)
//   URL=1 node scripts/smoke-zarr.mjs      # plus the same over http://127.0.0.1
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply, takeBuffers } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);
const assert = (ok, what) => {
  if (!ok) throw new Error(`FAILED: ${what}`);
  console.log(`ok · ${what}`);
};

// the viewer tier's fetch guard, installed before Pyodide loads (pyodide.http keeps the fetch it finds), as worker.ts
let guards = [];
let G = null;
if (process.env.URL === '1') {
  const { build } = await import('vite');
  const gout = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'smoke-guard-'));
  await build({ configFile: false, root, logLevel: 'warn', publicDir: false, build: { outDir: gout, emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/viewer/fetchGuard.ts'), formats: ['es'], fileName: 'guard' } } });
  G = await import(pathToFileURL(join(gout, 'guard.js')).href);
  // as the network, a listed host that redirects (huggingface.co, played by this process): as a browser answers a followed
  // fetch, its url the signed CDN address
  const net = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : (input.url ?? String(input));
    if (!url.startsWith(HF)) return net(input, init);
    hfAsked.push([url, init?.redirect, init?.credentials, init?.referrerPolicy]);
    if (init?.redirect !== 'follow') throw new TypeError('Failed to fetch');
    const rest = url.slice(HF.length);
    const res = await net(`${hfHost}/${rest}`, { method: init?.method, headers: init?.headers, signal: init?.signal });
    // the bytes read here: node cancels a fetched answer's unread stream once that answer is collected, and the answer
    // below would read as used
    const bytes = init?.method === 'HEAD' ? null : await res.arrayBuffer();
    const out = new Response(bytes, { status: res.status, statusText: res.statusText, headers: res.headers });
    Object.defineProperties(out, { redirected: { value: true }, url: { value: `${hfTo}/${rest}?${SIG}` }, type: { value: 'cors' } });
    return out;
  };
  G.installGuard(globalThis, () => guards);
  // a link's addresses (?open): no cookies, referrer or redirect for Python's reads under them (worker.ts linkFetch)
  const lout = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'smoke-link-'));
  await build({ configFile: false, root, logLevel: 'warn', publicDir: false, build: { outDir: lout, emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/backend/pyodide/linkFetch.ts'), formats: ['es'], fileName: 'link' } } });
  const L = await import(pathToFileURL(join(lout, 'link.js')).href);
  L.installLinkFetch(globalThis, () => linkBases);
}
const linkBases = [];
const HF = 'https://huggingface.co/smoke/';
const SIG = 'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=0123secretsignature';
const hfAsked = [];
let hfHost = '';
let hfTo = 'https://cdn-lfs.example.com/blobs';

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
const interrupt = new Uint8Array(new SharedArrayBuffer(1));
py.setInterruptBuffer(interrupt);
await py.runPythonAsync('import sclab, sclab_web');
lap('import sclab');

// as worker.ts boot: the progress hook, set through the module (destroyed only after the call)
const events = [];
let onProgress = null;
{
  const mod = py.pyimport('sclab_web.rpc');
  try {
    mod.set_progress((label, done, total) => {
      events.push({ label, done: Number(done), total: Number(total) });
      onProgress?.(Number(done), Number(total));
    });
  } finally {
    mod.destroy();
  }
}

const call = async (method, params = {}) => {
  interrupt[0] = 0; // as worker.ts call()
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) {
    const e = new Error(`${method}: ${res.error.type}: ${res.error.message}`);
    e.type = res.error.type;
    e.tb = res.error.traceback;
    throw e;
  }
  return res.result;
};
// as worker.ts withBuffers: the arrays come as MEMFS files
const buffers = () => takeBuffers(py);
/** session.code's load line, its arguments on one line (sclab wraps long ones): `"name", format="zarr"` */
const loadArgs = async () => /sclab\.io\.read_adata\(([^)]*)\)/.exec((await call('session.code', {})).code)?.[1].replace(/\s+/g, ' ').replace(/,\s*$/, '').trim();

// ---- synthetic data: 4,000 cells x 600 genes, a counts layer, a lognorm layer with a gene-major copy, UMAP, leiden,
// grp; DE results in uns (made up: one per cluster, one per cell identity, one pseudobulk); written as a web Zarr
await py.runPythonAsync(`
import numpy as np, scipy.sparse as sp, pandas as pd, anndata as ad
from sclab.io import write_web_zarr
rng = np.random.default_rng(0)
n, g = 4000, 600
counts = sp.random(n, g, density=0.08, format="csr", dtype=np.float32, random_state=0)
counts.data = np.ceil(counts.data * 20)
lognorm = counts.copy()
lognorm.data = np.log1p(lognorm.data)
obs = pd.DataFrame({"leiden": pd.Categorical(rng.integers(0, 6, n).astype(str)), "grp": pd.Categorical(rng.choice(["A", "B"], n)),
                    "total_counts": np.asarray(counts.sum(1)).ravel()}, index=[f"cell{i}" for i in range(n)])
var = pd.DataFrame({"gene_ids": [f"ENSG{i:05d}" for i in range(g)]}, index=[f"G{i}" for i in range(g)])
src = ad.AnnData(X=counts.copy(), obs=obs, var=var, obsm={"X_umap": rng.random((n, 2)).astype(np.float32)},
                 layers={"counts": counts, "lognorm": lognorm})
ids = list(var["gene_ids"])
cols = ["contrast", "gene", "logFC", "score", "pval", "padj"]
def de(groups, layer, method, identity=None):
    rows = [(f"{c}_vs_rest", ids[7 * i + k], 2.0 - k / 10, 9.0 - k, 1e-6, 1e-5) for i, c in enumerate(groups) for k in range(4)]
    t = pd.DataFrame(rows, columns=cols)
    if identity is not None:
        t.insert(1, "cell_identity", ["0", "1"] * (len(t) // 2))
    return {"params": {"method": method, "layer": layer, "condition_group": list(groups), "reference_group": "rest",
                       **({"cell_identity_key": identity} if identity else {})}, "table": t}
src.uns["de_leiden"] = {**de("012345", "lognorm", "wilcoxon")}
src.uns["de_leiden"]["params"]["group_key"] = "leiden"
src.uns["de_grp"] = de("AB", "X", "wilcoxon", identity="leiden")
src.uns["de_grp"]["params"]["group_key"] = "grp"
src.uns["de_pb"] = de("AB", "counts", "pseudobulk_edger")
src.uns["de_pb"]["params"]["group_key"] = "grp"
write_web_zarr(src, "/data/synth.zarr", csc_layers=["lognorm"])
`);
lap('wrote /data/synth.zarr');

const path = '/data/synth.zarr';
const info = await call('dataset.inspect', { path });
console.log('inspect', JSON.stringify(info));
assert(info.format === 'zarr' && info.n_obs === 4000 && info.n_vars === 600, 'inspect: zarr, shape');
assert(info.load_bytes > 0 && info.gene_columns === true, 'inspect: load_bytes, X/csc');

// the roles chosen in the Layer roles dialog: Analyze with X, the file's X in both modes (with no roles sent, the
// confident ones apply: Analyze with lognorm, X in both modes, the file's X as "X_file": the inferred case below)
const roles = { roles: { counts: 'counts', lognorm: 'lognorm' }, analyze: 'X' };
const s = await call('dataset.view', { path, name: 'synth.zarr', workflow: 'standard', ...roles });
lap(`dataset.view: ${s.n_obs} x ${s.n_vars}, lazy ${s.lazy}, load ${s.load_bytes} B, layers ${s.layers}`);
assert(s.lazy === true && s.load_bytes === info.load_bytes, 'view: lazy summary');
assert(s.obsm.some((o) => o.key === 'X_umap') && s.obs.some((o) => o.name === 'leiden'), 'view: obs and obsm read');

const steps = await call('steps.list');
assert(steps.length > 0, `view: steps.list (${steps.length} steps)`);
// sclab says per step whether it needs X loaded
const LOAD_FIRST = /^Load the data into memory first/;
const qcPanel = await call('step.panel_state', { step: 'qc' });
assert(qcPanel.needs_load === true && LOAD_FIRST.test(qcPanel.reason ?? ''), `view: QC needs the data loaded (${qcPanel.reason})`);
const lazyOk = [];
for (const st of steps.filter((x) => x.available)) {
  const ps = await call('step.panel_state', { step: st.name });
  if (!ps.needs_load) lazyOk.push(`${st.name}${ps.reason ? ` (${ps.reason})` : ''}`);
}
console.log(`steps runnable in view only: ${lazyOk.join(', ')}`);
assert(lazyOk.some((x) => x.startsWith('neighbors')) && lazyOk.some((x) => x.startsWith('gene_expression')), 'view: Neighbors, Gene Expression lazy-ok');

await call('plot.coords', { data_key: 'X_umap', x: 0, y: 1 });
const xy = buffers();
assert(xy.x.length === 4000, 'view: plot.coords X_umap');

const gene = 'ENSG00007'; // gene_ids promoted to var_names, as read_adata
const col = await call('plot.color', { gene });
const v = buffers().values;
const want = JSON.parse(await py.runPythonAsync(`import json; json.dumps(src.X[:, 7].toarray().ravel().tolist())`));
assert(col.layer === 'X' && v.length === 4000 && want.every((w, i) => Math.abs(w - v[i]) < 1e-6), `view: plot.color gene ${gene} from X/csc`);
const lgene = await call('plot.color', { gene, layer: 'lognorm' });
const lv = buffers().values;
const lwant = JSON.parse(await py.runPythonAsync(`json.dumps(src.layers["lognorm"][:, 7].toarray().ravel().tolist())`));
assert(lgene.layer === 'lognorm' && lwant.every((w, i) => Math.abs(w - lv[i]) < 1e-6), 'view: plot.color gene from layers/lognorm/csc');
let noCopy = null;
await call('plot.color', { gene, layer: 'counts' }).catch((e) => (noCopy = e.message));
assert(/Load the data into memory first/.test(noCopy ?? ''), `view: a layer without a gene-major copy (${noCopy})`);
await call('plot.coords', { data_key: 'metadata', x: 'total_counts', y: gene, gene_y: true, layer: 'lognorm' });
assert(buffers().y.length === 4000, 'view: plot.coords gene_y from the store');
await call('plot.color', { column: 'leiden' });
assert(buffers().codes.length === 4000, 'view: plot.color leiden');

// dot plots in view only (group_summary on the lazy AnnData; per identity from gene_values), compared after load
const dots = {};
for (const [k, args] of Object.entries({ leiden: { key: 'de_leiden' }, ident: { key: 'de_grp', identity: '0' }, other: { key: 'de_leiden', groupby: 'grp', genes: [gene, 'ENSG00100', 'nope'] } })) {
  const r = await call('result.dotplot', args);
  dots[k] = { r, b: buffers() };
}
assert(dots.leiden.r.genes.length === 18 && dots.leiden.r.groups.length === 6 && dots.leiden.r.layer === 'lognorm', 'view: dot plot de_leiden (lognorm)');
assert(dots.ident.r.groups.join() === 'A,B' && dots.other.r.missing.join() === 'nope', 'view: dot plot per identity, other groupby');
let pb = null;
await call('result.dotplot', { key: 'de_pb' }).catch((e) => (pb = e.message));
assert(/Load the data into memory first/.test(pb ?? ''), `view: pseudobulk dot plot needs loading (${pb})`);

let refused = null;
await call('step.run', { step: 'qc', params: {} }).catch((e) => (refused = e.message));
assert(/Load the data into memory first/.test(refused ?? ''), `view: step.run refused by sclab (${refused})`);

await call('views.save', { views: [{ v: 3, id: 'v1', name: 'UMAP', source: 'controls', controls: { data_key: 'X_umap' } }] });

// ---- Cancel: the interrupt lands between pieces; the view-only session stays
onProgress = (done, total) => {
  if (done > 0) interrupt[0] = 2; // lands in the next piece, or in the reads after the last
};
let cancelled = null;
await call('dataset.load', { workflow: 'standard' }).catch((e) => {
  cancelled = e.type;
  if (e.type !== 'Cancelled') console.log(e.message, e.tb);
});
onProgress = null;
assert(cancelled === 'Cancelled', `load cancelled (${cancelled})`);
const after = await call('dataset.summary');
assert(after.lazy === true, 'after Cancel: still view only');

// ---- load
events.length = 0;
const tl = performance.now();
const loaded = await call('dataset.load', { workflow: 'standard' });
const secs = (performance.now() - tl) / 1000;
lap(`dataset.load: ${loaded.n_obs} x ${loaded.n_vars} in ${secs.toFixed(2)} s · ${(info.load_bytes / 2 ** 20 / secs).toFixed(0)} MB/s · ${events.length} progress events`);
const last = events[events.length - 1];
assert(loaded.lazy === false && last && last.done === last.total && last.total === info.load_bytes, 'load: progress to load_bytes');
assert(loaded.layers.includes('counts') && loaded.x_sparse, 'load: layers and sparse X');
const inMemory = await py.runPythonAsync(`
import sclab_web.rpc as r
a = r.S.adata
int(sum(m.data.nbytes + m.indices.nbytes + m.indptr.nbytes for m in (a.X, *(a.layers[k] for k in ("counts", "lognorm")))))
`);
assert(inMemory === info.load_bytes, `load: load_bytes is the in-memory size (int32 upcast: ${inMemory} B)`);
for (const [k, args] of Object.entries({ leiden: { key: 'de_leiden' }, ident: { key: 'de_grp', identity: '0' }, other: { key: 'de_leiden', groupby: 'grp', genes: [gene, 'ENSG00100', 'nope'] } })) {
  const r = await call('result.dotplot', args);
  const b = buffers();
  const same = (x, y) => x.length === y.length && x.every((v, i) => Math.abs(v - y[i]) < 1e-5);
  assert(JSON.stringify(r.genes) === JSON.stringify(dots[k].r.genes) && same(b.mean, dots[k].b.mean) && same(b.fraction, dots[k].b.fraction),
    `load: dot plot ${k} as in view only`);
}
const same = await py.runPythonAsync(`
a = r.S.adata
bool(abs(a.X - src.X).sum() == 0 and abs(a.layers["counts"] - src.layers["counts"]).sum() == 0
     and list(a.var_names[:3]) == ["ENSG00000", "ENSG00001", "ENSG00002"] and a.obs["leiden"].equals(src.obs["leiden"]))
`);
assert(same === true, 'load: X, counts, var_names, obs as written');
const kept = await call('views.load');
assert(kept.views.length === 1 && kept.views[0].id === 'v1', 'load: views pinned while view only kept');
const qc = await call('step.run', { step: 'qc', params: {} });
lap(`qc after load: ${qc.summary.n_obs} x ${qc.summary.n_vars}`);
await call('plot.color', { gene });
assert(buffers().values.length === qc.summary.n_obs, 'after load: plot.color gene from memory');

// ---- restore after Stop: a loaded Zarr reopens whole (dataset.open: sclab's read_adata), a stopped load lazily again
const reopened = await call('dataset.open', { path, name: 'synth.zarr', workflow: 'standard' });
assert(reopened.lazy === false && reopened.n_obs === 4000 && reopened.layers.includes('counts'), 'reopen whole: dataset.open on the store');
const again = await call('dataset.view', { path, name: 'synth.zarr', workflow: 'standard' });
assert(again.lazy === true, 'reopen in view only: dataset.view again');
assert((await loadArgs()) === '"synth.zarr"', 'session.code: a .zarr name is read without format= (sclab dev104)');

// ---- inferred roles (no dialog, nothing sent): Analyze with lognorm. View only reads by the names Load gives, so X is
// lognorm before Load too and the file's X is "X_file"; the same numbers before and after
{
  const iv = await call('dataset.view', { path, name: 'synth.zarr', workflow: 'standard', replace: true });
  assert(iv.lazy === true && iv.layers.includes('X_file'), `inferred: view only lists X_file (${iv.layers})`);
  const ic = await call('plot.color', { gene });
  const iv1 = buffers().values;
  assert(ic.layer === 'X' && lwant.every((w, i) => Math.abs(w - iv1[i]) < 1e-6), 'inferred, view only: gene on X is lognorm');
  await call('plot.color', { gene, layer: 'X_file' });
  const ixf = buffers().values;
  assert(want.every((w, i) => Math.abs(w - ixf[i]) < 1e-6), "inferred, view only: X_file is the file's X");
  const iargs = { ident: { key: 'de_grp', identity: '0' }, leiden: { key: 'de_leiden' } };
  const idots = {};
  for (const [k, args] of Object.entries(iargs)) idots[k] = { r: await call('result.dotplot', args), b: buffers() };
  const il = await call('dataset.load', { workflow: 'standard' });
  assert(il.lazy === false && il.layers.includes('X_file') && il.expression?.analyze === 'lognorm', 'inferred: load, X is lognorm');
  const same = (x, y) => x.length === y.length && x.every((v, i) => Math.abs(v - y[i]) < 1e-5);
  for (const [k, args] of Object.entries(iargs)) {
    const r = await call('result.dotplot', args);
    const b = buffers();
    assert(JSON.stringify(r.genes) === JSON.stringify(idots[k].r.genes) && r.layer === idots[k].r.layer && same(b.mean, idots[k].b.mean) && same(b.fraction, idots[k].b.fraction),
      `inferred, load: dot plot ${k} as in view only`);
  }
  await call('plot.color', { gene });
  assert(same(buffers().values, iv1), 'inferred, load: gene on X as in view only');
  await call('plot.color', { gene, layer: 'X_file' });
  assert(same(buffers().values, ixf), 'inferred, load: X_file as in view only');
}

// ---- Close: dataset.close frees the dataset; a call that needs one says so; the next open works
await call('dataset.close');
const none = await py.runPythonAsync('import sclab_web.rpc as r\nr.S.session is None and r.S.store is None');
assert(none === true, 'dataset.close: no session, no store');
const noSummary = await call('dataset.summary').then(() => null, (e) => e);
assert(noSummary && /No dataset is open/.test(noSummary.message ?? String(noSummary)), 'after dataset.close: summary says no dataset is open');
const back = await call('dataset.view', { path, name: 'synth.zarr', workflow: 'standard' });
assert(back.lazy === true, 'after dataset.close: dataset.view opens again');

// ---- sclab dev101 previews (write_web_zarr x="csc" | "none"): X itself column-major (no X/csc), or no X at all
await py.runPythonAsync(`
write_web_zarr(src, "/data/prev_csc.zarr", x="csc")
write_web_zarr(src, "/data/prev_none.zarr", x="none", obsm_keys=["X_umap"])
`);
// sclab dev102's reason (peek_sclab's x["reason"]), passed on unchanged
const NO_MATRIX = "No expression matrix · preview written without one (write_web_zarr x='none')";
// the loaded X: CSR with int32 indices (sclab dev102), and its bytes as the app counts them
const loadedX = async () => JSON.parse(await py.runPythonAsync(`
import json, sclab_web.rpc as r
X = r.S.adata.X
json.dumps({"format": X.format, "indices": str(X.indices.dtype), "indptr": str(X.indptr.dtype), "bytes": r._matrix_bytes(X)})
`));
{
  const p = '/data/prev_csc.zarr';
  const pi = await call('dataset.inspect', { path: p });
  assert(pi.n_obs === 4000 && pi.n_vars === 600 && pi.gene_columns === true && pi.matrices.map((m) => m.name).join() === 'X', 'csc preview: inspect, gene_columns');
  const pv = await call('dataset.view', { path: p, name: 'prev_csc.zarr', workflow: 'standard', replace: true });
  assert(pv.lazy === true && pv.layers.length === 0, 'csc preview: view only, no layers');
  const pc = await call('plot.color', { gene });
  const pvals = buffers().values;
  assert(pc.layer === 'X' && want.every((w, i) => Math.abs(w - pvals[i]) < 1e-6), 'csc preview: plot.color gene from the column-major X');
  await call('plot.coords', { data_key: 'metadata', x: 'total_counts', y: gene, gene_y: true });
  assert(buffers().y.length === 4000, 'csc preview: plot.coords gene_y');
  const pg = await call('genes.by_group', { gene, groupby: 'leiden' });
  assert(pg.layer === 'X' && pg.groups.length === 6, 'csc preview: genes.by_group');
  const pb = (await call('dataset.bytes')).bytes;
  assert(pb === pi.load_bytes, 'csc preview: dataset.bytes in view only is what Load reads');
  const pl = await call('dataset.load', { workflow: 'standard' });
  assert(pl.lazy === false && pl.n_obs === 4000 && pl.x_sparse, 'csc preview: load');
  const lx = await loadedX();
  assert(lx.format === 'csr' && lx.indices === 'int32' && lx.indptr === 'int32', `csc preview, loaded: X is CSR, int32 indices (${JSON.stringify(lx)})`);
  assert(lx.bytes === pb + 4 * (4000 - 600), 'csc preview, loaded: X takes what Load named (indptr per cell, not per gene)');
  await call('plot.color', { gene });
  const lvals = buffers().values;
  assert(want.every((w, i) => Math.abs(w - lvals[i]) < 1e-6), 'csc preview, loaded: plot.color gene as in view only');
}
{
  const p = '/data/prev_none.zarr';
  const pi = await call('dataset.inspect', { path: p });
  assert(pi.n_obs === 4000 && pi.n_vars === 600 && pi.matrices.length === 0 && pi.gene_columns === false, 'none preview: inspect, the shape from obs and var');
  const pv = await call('dataset.view', { path: p, name: 'prev_none.zarr', workflow: 'standard', replace: true });
  assert(pv.n_obs === 4000 && pv.lazy === false && pv.roles_pending === true, 'none preview: opens view only');
  await call('plot.coords', { data_key: 'X_umap', x: 0, y: 1 });
  assert(buffers().x.length === 4000, 'none preview: plot.coords X_umap');
  await call('plot.color', { column: 'leiden' });
  assert(buffers().codes.length === 4000, 'none preview: plot.color leiden');
  for (const [m, args] of [['plot.color', { gene }], ['genes.by_group', { gene, groupby: 'leiden' }], ['dataset.load', {}]]) {
    const e = await call(m, args).then(() => null, (x) => x);
    assert(e && e.message.endsWith(NO_MATRIX), `none preview: ${m} refused (${e?.message})`);
  }
  const ow = await call('dataset.open', { path: p, name: 'prev_none.zarr', replace: true }).then(() => null, (x) => x);
  assert(ow && ow.message.endsWith(NO_MATRIX), `none preview: a whole open refused (${ow?.message})`);
}

// ---- a local folder whose name lacks .zarr (a picked folder, mounted as /zarr/<name>): read with format="zarr"
py.FS.symlink('/data/synth.zarr', '/data/atlas-v2');
{
  const li = await call('dataset.inspect', { path: '/data/atlas-v2', format: 'zarr' });
  assert(li.format === 'zarr' && li.n_obs === 4000 && li.load_bytes === info.load_bytes, 'local folder without .zarr: inspect');
  const lv = await call('dataset.view', { path: '/data/atlas-v2', name: 'atlas-v2', workflow: 'standard', replace: true, format: 'zarr' });
  assert(lv.lazy === true && lv.n_obs === 4000 && lv.name === 'atlas-v2', 'local folder without .zarr: view');
  const ll = await call('dataset.load', {});
  assert(ll.lazy === false && ll.n_obs === 4000, 'local folder without .zarr: load');
  assert((await loadArgs()) === '"atlas-v2", format="zarr"', 'local folder without .zarr: the script reads it with format="zarr"');
  assert((await call('dataset.origin', {})).source_format === 'zarr', 'local folder without .zarr: dataset.origin carries the format');
  await call('dataset.open', { path: '/data/atlas-v2', name: 'atlas-v2', workflow: 'standard', replace: true, format: 'zarr' });
  assert((await loadArgs()) === '"atlas-v2", format="zarr"', 'local folder without .zarr: a whole open, the same load line');
}

// ---- over HTTP (sclab's FetchStore through JSPI)
if (process.env.URL === '1') {
  const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'smoke-zarr-'));
  const copy = (from, to) => {
    for (const name of py.FS.readdir(from)) {
      if (name === '.' || name === '..') continue;
      const f = `${from}/${name}`;
      if (py.FS.isDir(py.FS.stat(f).mode)) {
        mkdirSync(join(to, name), { recursive: true });
        copy(f, join(to, name));
      } else writeFileSync(join(to, name), py.FS.readFile(f));
    }
  };
  // a v2 store with consolidated metadata, as anndata writes it (?open takes .zmetadata as well as zarr.json)
  await py.runPythonAsync(`
import zarr
with zarr.config.set({"default_zarr_format": 2}):  # anndata 0.14 writes zarr's default format
    src.write_zarr("/data/v2.zarr")
assert zarr.open_group("/data/v2.zarr", mode="r").metadata.zarr_format == 2
zarr.consolidate_metadata("/data/v2.zarr", zarr_format=2)
`);
  for (const name of ['synth.zarr', 'prev_csc.zarr', 'prev_none.zarr', 'v2.zarr']) {
    mkdirSync(join(out, name));
    copy(`/data/${name}`, join(out, name));
  }
  // the same stores at addresses without .zarr
  for (const [from, to] of [['synth.zarr', 'datasets/atlas-v2'], ['v2.zarr', 'datasets/old-v2']]) {
    mkdirSync(join(out, to), { recursive: true });
    copy(`/data/${from}`, join(out, to));
  }
  // a store without consolidated metadata (FetchStore lists it): its zarr.json without consolidated_metadata
  mkdirSync(join(out, 'uncons'));
  copy('/data/synth.zarr', join(out, 'uncons'));
  const rootDoc = JSON.parse(readFileSync(join(out, 'uncons', 'zarr.json'), 'utf8'));
  delete rootDoc.consolidated_metadata;
  writeFileSync(join(out, 'uncons', 'zarr.json'), JSON.stringify(rootDoc));
  let listed = 0;
  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    // a bucket listing (S3 ListObjectsV2) that redirects to a private host
    if (u.searchParams.has('list-type')) {
      listed++;
      res.writeHead(302, { Location: `http://127.0.0.1:${server.address().port}/private` }).end();
      return;
    }
    // a host that redirects to a private one (this machine); a store that needs a signature on every request
    if (u.pathname.startsWith('/redir')) {
      res.writeHead(302, { Location: `http://127.0.0.1:${server.address().port}/synth.zarr${u.pathname.slice('/redir'.length)}` }).end();
      return;
    }
    if (u.pathname.startsWith('/signed')) {
      if (u.searchParams.get('sig') !== 'abcd1234') {
        res.writeHead(403).end('no signature');
        return;
      }
      u.pathname = `/synth.zarr${u.pathname.slice('/signed'.length)}`;
    }
    const file = join(out, decodeURIComponent(u.pathname));
    let st;
    try {
      st = statSync(file);
    } catch {
      res.writeHead(404).end();
      return;
    }
    const body = readFileSync(file);
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (range) {
      const a = range[1] === '' ? st.size - Number(range[2]) : Number(range[1]);
      const b = range[1] === '' || range[2] === '' ? st.size - 1 : Number(range[2]);
      res.writeHead(206, { 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Content-Length': b - a + 1 }).end(body.subarray(a, b + 1));
    } else res.writeHead(200, { 'Content-Length': st.size }).end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/synth.zarr`;
  try {
    const ui = await call('dataset.inspect', { path: url });
    assert(ui.n_obs === 4000 && ui.load_bytes === info.load_bytes && ui.bytes === 0, 'URL: inspect');
    const us = await call('dataset.view', { path: url, name: 'synth.zarr', workflow: 'standard' });
    assert(us.lazy === true, 'URL: view');
    // a link's roles are checked against the step Layer roles' matrices once open (inspect reads none at an address)
    const lr = (await call('step.panel_state', { step: 'set_layer_roles' })).layer_roles;
    assert(!ui.expression && lr && lr.matrices.length > 0 && lr.matrices.every((m) => m.kind) && lr.has_x === true && lr.recorded === false, `URL: the step Layer roles reads the store's matrices (${lr?.matrices.map((m) => `${m.name}:${m.kind}${m.negative ? '-' : ''}`).join(' ')})`);
    await call('plot.color', { gene });
    assert(buffers().values.length === 4000, 'URL: plot.color gene over HTTP');
    const ul = await call('dataset.load', {});
    assert(ul.lazy === false && ul.n_obs === 4000, 'URL: load');
    const host = `http://127.0.0.1:${server.address().port}`;
    const ci = await call('dataset.inspect', { path: `${host}/prev_csc.zarr` });
    assert(ci.gene_columns === true && ci.n_obs === 4000, 'URL: csc preview inspect');
    await call('dataset.view', { path: `${host}/prev_csc.zarr`, name: 'prev_csc.zarr', workflow: 'standard', replace: true });
    await call('plot.color', { gene });
    const uv = buffers().values;
    assert(want.every((w, i) => Math.abs(w - uv[i]) < 1e-6), 'URL: csc preview plot.color gene over HTTP');
    const ni = await call('dataset.inspect', { path: `${host}/prev_none.zarr` });
    assert(ni.n_obs === 4000 && ni.n_vars === 600 && ni.matrices.length === 0, 'URL: none preview inspect');
    const nv = await call('dataset.view', { path: `${host}/prev_none.zarr`, name: 'prev_none.zarr', workflow: 'standard', replace: true });
    assert(nv.n_obs === 4000, 'URL: none preview view');
    for (const [m, args] of [['plot.color', { gene }], ['dataset.load', {}]]) {
      const e = await call(m, args).then(() => null, (x) => x);
      assert(e && e.message.endsWith(NO_MATRIX), `URL: none preview: ${m} refused (${e?.message})`);
    }
    await call('dataset.view', { path: `${host}/prev_csc.zarr`, name: 'prev_csc.zarr', workflow: 'standard', replace: true });
    const ucl = await call('dataset.load', {});
    const ulx = await loadedX();
    assert(ucl.lazy === false && ulx.format === 'csr' && ulx.indices === 'int32', 'URL: csc preview load, X is CSR');
    await call('plot.color', { gene });
    const ulv = buffers().values;
    assert(want.every((w, i) => Math.abs(w - ulv[i]) < 1e-6), 'URL: csc preview, loaded: plot.color gene');
    // ?open's addresses (url-args.md), staged as the worker stages a Zarr URL: the address itself
    const sl = await call('dataset.inspect', { path: `${url}/` });
    assert(sl.format === 'zarr' && sl.n_obs === 4000, 'URL: a .zarr/ address (trailing slash): inspect');
    const sv = await call('dataset.view', { path: `${url}/`, name: 'synth.zarr', workflow: 'standard', replace: true });
    assert(sv.lazy === true && sv.n_obs === 4000 && sv.name === 'synth.zarr', 'URL: a .zarr/ address: view');
    const v2i = await call('dataset.inspect', { path: `${host}/v2.zarr` });
    assert(v2i.format === 'zarr' && v2i.format_label === 'Zarr store (v2)' && v2i.n_obs === 4000 && v2i.n_vars === 600, 'URL: a v2 store (.zmetadata): inspect');
    const v2v = await call('dataset.view', { path: `${host}/v2.zarr`, name: 'v2.zarr', workflow: 'standard', replace: true });
    assert(v2v.lazy === true && v2v.n_obs === 4000, 'URL: a v2 store: view');
    const v2l = await call('dataset.load', {});
    assert(v2l.lazy === false && v2l.n_obs === 4000 && v2l.n_vars === 600, 'URL: a v2 store: load');
    // stores at addresses without .zarr (sclab dev103's format="zarr"), with and without a trailing slash
    for (const addr of [`${host}/datasets/atlas-v2`, `${host}/datasets/atlas-v2/`]) {
      const ai = await call('dataset.inspect', { path: addr, format: 'zarr' });
      assert(ai.format === 'zarr' && ai.n_obs === 4000 && ai.load_bytes === info.load_bytes && ai.bytes === 0, `URL: ${addr.slice(host.length)} (no .zarr): inspect`);
      const av = await call('dataset.view', { path: addr, name: 'atlas-v2', workflow: 'standard', replace: true, format: 'zarr' });
      assert(av.lazy === true && av.n_obs === 4000 && av.name === 'atlas-v2', `URL: ${addr.slice(host.length)} (no .zarr): view`);
      assert((await loadArgs()) === '"atlas-v2", format="zarr"', `URL: ${addr.slice(host.length)} (no .zarr): the script reads it with format="zarr"`);
      await call('plot.color', { gene });
      const av2 = buffers().values;
      assert(want.every((w, i) => Math.abs(w - av2[i]) < 1e-6), `URL: ${addr.slice(host.length)} (no .zarr): plot.color gene over HTTP`);
    }
    const al = await call('dataset.load', {});
    assert(al.lazy === false && al.n_obs === 4000 && al.n_vars === 600, 'URL: no .zarr: load');
    const ao = await call('dataset.open', { path: `${host}/datasets/old-v2`, name: 'old-v2', workflow: 'standard', replace: true, format: 'zarr' });
    assert(ao.lazy === false && ao.n_obs === 4000 && ao.n_vars === 600, 'URL: a v2 store without .zarr: a whole open (a reopen once loaded)');
    assert((await loadArgs()) === '"old-v2", format="zarr"', 'URL: a v2 store without .zarr: the script reads it with format="zarr"');
    const am = await call('merge.add_input', { key: 'm1', path: `${host}/datasets/atlas-v2`, format: 'zarr' });
    assert(am.n_obs === 4000 && am.n_vars === 600, 'URL: no .zarr: a merge input from its source');
    await call('merge.release', {});
    // the viewer tier (viewer_temp.py): a store by address, opened view only as the tier's Python opens it (stage with
    // format "zarr", inspect, view), then a temporary DE (loads it first) and a gene list score (values as buffers)
    const ts = await call('dataset.view', { path: `${host}/datasets/atlas-v2`, name: 'atlas-v2', workflow: 'standard', replace: true, format: 'zarr' });
    assert(ts.lazy === true, 'tier: view only');
    // opened without layer roles, X is the raw counts here: the default layer is X and wilcoxon refuses it
    const raw = await call('viewer.temp_de', { name: 'x', indices: [0, 1, 2] }).catch((e) => e.message);
    assert(/looks like raw counts/.test(raw), 'tier: raw counts refused by sclab, the reason passed on');
    const td = await call('viewer.temp_de', { name: 'DE · selection vs rest', layer: 'lognorm', indices: Array.from({ length: 400 }, (_, i) => i) });
    assert(td.key.startsWith('temporary:') && td.n_cells === 400, 'tier: temp DE on a lazily opened store');
    assert((await call('dataset.summary')).lazy === false, 'tier: the store loaded first');
    const tl = await call('results.list');
    assert(tl[0].key === td.key && tl[0].temporary === true && tl[0].groups[0] === 'Selection_vs_rest', 'tier: listed first, temporary');
    const tt = await call('result.table', { key: td.key, group: 'Selection_vs_rest', limit: 5 });
    assert(tt.rows.length === 5, 'tier: its table');
    await call('result.dotplot', { key: td.key, groupby: 'leiden' }).then(() => buffers()).catch(() => buffers());
    const sc = await call('viewer.temp_score', { genes: [gene, 'ENSG00008', 'NOPE1'], name: 'Score 1', layer: 'lognorm' });
    const sb = buffers();
    assert(sb.values instanceof Float32Array && sb.values.length === 4000 && sc.n === 4000 && sc.missing[0] === 'NOPE1', 'tier: score values as a float32 buffer');
    await call('viewer.temp_discard', { key: td.key });
    assert(!(await call('results.list')).some((r) => r.key === td.key), 'tier: discarded');
    lap('viewer tier: temp DE and score');
    // the fetch guard on Python's reads (security review 2026-12-28)
    const redirAddr = `${host}/redir`;
    const followed = await call('dataset.inspect', { path: redirAddr, format: 'zarr' });
    assert(followed.n_obs === 4000, 'guard: unguarded, Python follows a redirect to a private host (the premise)');
    // a link's address (?open, worker linkFetch): Python's reads under it follow no redirect
    linkBases.push(redirAddr);
    const linkRedir = await call('dataset.inspect', { path: redirAddr, format: 'zarr' }).then(() => null, (e) => e.message);
    linkBases.length = 0;
    assert(linkRedir !== null, `link: a redirect under a link's address refused (${String(linkRedir).slice(0, 80)})`);
    // the root metadata as the reader validated it (the worker is given it with the stage; fetchGuard.ts)
    const META = { format: 3, root: readFileSync(join(out, 'synth.zarr', 'zarr.json'), 'utf8') };
    // what Python reads of a store beyond its metadata (the metadata comes from the reader's copy)
    const readAll = (path) =>
      call('dataset.inspect', { path, format: 'zarr' })
        .then(() => call('dataset.view', { path, name: 'g.zarr', workflow: 'standard', replace: true, format: 'zarr' }))
        .then(() => call('plot.color', { gene, layer: 'lognorm' }))
        .then(() => null, (e) => e.message);
    guards = [G.guardOf(redirAddr, { meta: META })];
    const refused = await readAll(redirAddr);
    assert(refused !== null, `guard: guarded, the redirect is refused on the Python path (${refused?.split('\n')[0]})`);
    guards = [G.guardOf(`${host}/synth.zarr`, { maxBytes: 100, meta: META })];
    const capped = await readAll(`${host}/synth.zarr`);
    assert(capped !== null, `guard: a response over the cap is refused (${capped?.split('\n')[0]})`);
    // M1: a store without consolidated metadata, whose listing redirects to a private host
    guards = [];
    listed = 0;
    await call('dataset.inspect', { path: `${host}/uncons`, format: 'zarr' }).catch(() => null);
    assert(listed > 0, `guard: unguarded, Python lists a store without consolidated metadata (the premise: ${listed} listings)`);
    listed = 0;
    let unconsStage = '';
    try {
      G.stageGuard(`${host}/uncons`, true, { query: '', meta: { format: 3, root: JSON.stringify(rootDoc) } });
    } catch (e) {
      unconsStage = e.message;
    }
    assert(/No consolidated metadata/.test(unconsStage), `guard: the worker refuses to stage it (${unconsStage})`);
    guards = [G.guardOf(`${host}/uncons`)];
    const unconsPy = await call('dataset.inspect', { path: `${host}/uncons`, format: 'zarr' }).then(() => null, (e) => e.message);
    assert(unconsPy !== null && listed === 0, `guard: guarded, its listing is refused before it is asked (${unconsPy?.split('\n')[0]})`);
    guards = [];
    const unsigned = await call('dataset.inspect', { path: `${host}/signed`, format: 'zarr' }).then(() => null, (e) => e.message);
    assert(unsigned !== null, 'guard: the signed store refuses a request without its signature (the premise)');
    guards = [G.stageGuard(`${host}/signed`, true, { query: 'sig=abcd1234', meta: META })];
    const si = await call('dataset.inspect', { path: `${host}/signed`, format: 'zarr' });
    assert(si.n_obs === 4000, 'guard: a signed store read by Python from the reader’s metadata, the signature added by the guard');
    const sgv = await call('dataset.view', { path: `${host}/signed`, name: 'signed.zarr', workflow: 'standard', replace: true, format: 'zarr' });
    assert(sgv.lazy === true && !JSON.stringify(sgv).includes('abcd1234'), 'guard: opened view only, no signature in the summary');
    const sgc = await call('plot.color', { gene, layer: 'lognorm' }).then(() => true, (e) => e.message);
    assert(sgc === true, `guard: its data read through the guard (${sgc})`);
    assert(!(await call('session.code', {})).code.includes('abcd1234'), 'guard: the script (History’s load line) has no signature');
    guards = [];
    lap('viewer tier: the fetch guard on Python’s reads');
    // a Zarr link on a listed host that redirects every read (urlArgs REDIRECT_HOSTS), through linkFetch and pyfetch:
    // followed, and the final address (its signature) in nothing Python returns or records
    hfHost = host;
    const hfStore = `${HF}synth.zarr`;
    linkBases.push(hfStore);
    const secret = /0123secretsignature|X-Amz|cdn-lfs/;
    const seen = [await call('dataset.inspect', { path: hfStore, format: 'zarr' })];
    assert(seen[0].n_obs === 4000, 'link redirect: a listed host’s store read through redirects');
    seen.push(await call('dataset.view', { path: hfStore, name: 'synth.zarr', workflow: 'standard', replace: true, format: 'zarr' }));
    await call('plot.color', { gene, layer: 'lognorm' });
    assert(buffers().values.length === 4000, 'link redirect: its chunks read');
    seen.push(await call('dataset.load', {}), await call('dataset.summary'), await call('session.code', {}), events);
    assert(hfAsked.length > 3 && hfAsked.every(([, rd, c, r]) => rd === 'follow' && c === 'omit' && r === 'no-referrer'), `link redirect: ${hfAsked.length} requests, followed, no cookies or referrer`);
    const said = JSON.stringify(seen);
    assert(!secret.test(said), `link redirect: nothing in the script, History, results or progress has the final address (${said.match(secret)?.[0]})`);
    console.log('  code:', (await call('session.code', {})).code.split('\n').filter((l) => /read_adata|open_zarr|huggingface|synth/.test(l)).join(' | '));
    // redirected to a private host, or to http: refused, nothing of the address in the error or its traceback
    for (const bad of ['https://169.254.169.254', 'http://cdn-lfs.example.com']) {
      hfTo = bad;
      const err = await call('dataset.inspect', { path: hfStore, format: 'zarr' }).then(() => null, (e) => `${e.message}\n${e.tb ?? ''}`);
      assert(err !== null && err.includes('Link redirects') === false && !secret.test(err) && !err.includes('169.254'), `link redirect: to ${bad} refused, the address not shown (${String(err).split('\n')[0].slice(0, 120)})`);
    }
    linkBases.length = 0;
    lap('a link on a listed host: redirects followed');
    // the viewer tier's #src on a listed host: the guard follows the same redirects for pyfetch
    hfTo = 'https://cdn-lfs.example.com/blobs';
    hfAsked.length = 0;
    guards = [G.stageGuard(hfStore, true, { meta: META })];
    const gi = await call('dataset.inspect', { path: hfStore, format: 'zarr' });
    const gv = await call('dataset.view', { path: hfStore, name: 'synth.zarr', workflow: 'standard', replace: true, format: 'zarr' });
    await call('plot.color', { gene, layer: 'lognorm' });
    assert(gi.n_obs === 4000 && buffers().values.length === 4000 && hfAsked.length > 0 && hfAsked.every(([, rd]) => rd === 'follow'), `guard redirect: a listed host’s store read through redirects (${hfAsked.length} requests)`);
    assert(!secret.test(JSON.stringify([gi, gv, await call('session.code', {}), events])), 'guard redirect: nothing has the final address');
    for (const bad of ['https://169.254.169.254', 'http://cdn-lfs.example.com']) {
      hfTo = bad;
      const err = await readAll(hfStore);
      assert(err !== null && !secret.test(err) && !err.includes('169.254'), `guard redirect: to ${bad} refused, the address not shown (${String(err).split('\n')[0].slice(0, 120)})`);
    }
    guards = [];
    lap('viewer tier: redirects followed for a listed host');
  } catch (e) {
    console.log(e.message, e.tb ?? '');
    throw e;
  } finally {
    server.close();
    rmSync(out, { recursive: true, force: true });
  }
}
console.log('SMOKE ZARR OK');
