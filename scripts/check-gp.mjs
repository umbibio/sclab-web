// Node Pyodide check of Guided Pseudotime (sclab dev42's stages) through the rpc (as the worker calls it): a dense drawn
// path (150 vertices, closed, wiggly), panel reason, run, Signal, Start plot, path_closed, a cell subset; then the
// stages panel: Cells (obs.value_counts, the category filter, "No cells selected", All by unset), Order (Auto, the
// components reasons, a stale path) and runs with a subset, Draw and Auto, as the app sends them (only the values
// the user set, so each panel_state passes explicit values: a headless Session keeps every value passed).
//   node scripts/check-gp.mjs <sclab-web root> <synthetic.h5ad>
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply, takeBuffers } from './pyfiles.mjs';
const [root, data] = process.argv.slice(2);
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const t0 = performance.now();
const lap = (w) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${w}`);
const assert = (ok, w) => { if (!ok) throw new Error(`FAILED: ${w}`); console.log(`ok · ${w}`); };
const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
for (const f of readdirSync(join(root, 'src/py/sclab_web')).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(root, 'src/py/sclab_web', f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('sclab ' + py.runPython('sclab.__version__'));
const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}`);
  return res.result;
};
py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
await call('dataset.open', { path, name: basename(data) });
for (const step of ['qc', 'preprocess', 'pca', 'neighbors', 'umap']) lap(`${step}: ${(await call('step.run', { step, params: {} })).entry.status}`);
const pca = JSON.parse(await py.runPythonAsync(`
import json, numpy as np, sclab_web.rpc as r
P = r.S.adata.obsm["X_pca"][:, :2]
c = np.median(P, axis=0); rad = float(np.median(np.linalg.norm(P - c, axis=1)))
json.dumps({"c": c.tolist(), "r": rad})`));
const N = 150;
const pts = Array.from({ length: N }, (_, i) => {
  const a = ((i % (N - 1)) / (N - 1)) * 2 * Math.PI;
  const r = pca.r * (1 + 0.08 * Math.sin(12 * a));
  return `${(pca.c[0] + r * Math.cos(a)).toFixed(4)},${(pca.c[1] + r * Math.sin(a)).toFixed(4)}`;
});
const guide = { path: 'M ' + pts.join(' L '), basis: 'X_pca', dims: [0, 1] };
const GP = 'guided_pseudotime';
assert((await call('pseudotime.path_closed', { path: guide.path })) === true, '150-vertex closed path is closed');
const ps = await call('step.panel_state', { step: GP, params: { use_rep: 'X_pca', guide, order_rep: null } });
assert(!ps.reason, `panel: no reason (${ps.reason})`);
let t = performance.now();
const run = await call('step.run', { step: GP, params: { use_rep: 'X_pca', guide, order_rep: null, start: 'Total counts drop' } });
lap(`run (150 vertices, Total counts drop): ${run.entry.status} in ${((performance.now() - t) / 1000).toFixed(1)} s`);
assert(run.entry.status === 'success', 'run succeeds');
t = performance.now();
const sig = await call('pseudotime.signal', { use_rep: 'X_pca', guide });
lap(`signal: ${sig.n_cells} cells, periodic ${sig.periodic}, ${((performance.now() - t) / 1000).toFixed(1)} s`);
assert(sig.periodic && sig.n_cells > 100, 'signal on the dense path');
const est = await call('pseudotime.estimate_start', { key: 'pseudotime' });
lap(`start: drop at ${est.position.toFixed(3)}, confidence ${est.confidence.toFixed(2)}`);
const curve = await call('pseudotime.curve', { key: 'pseudotime' });
assert(curve.points.length > 10, 'fitted curve');
await py.runPythonAsync(`
import pandas as pd, numpy as np, sclab_web.rpc as r
a = r.S.adata
a.obs["half"] = pd.Categorical(np.where(np.arange(a.n_obs) % 2 == 0, "even", "odd"))`);
const sub = await call('pseudotime.signal', { use_rep: 'X_pca', guide, cells_key: 'half', cells_values: ['even'] });
assert(sub.n_cells < sig.n_cells, `signal on a subset: ${sub.n_cells} of ${sig.n_cells}`);

// ---------------------------------------------------------------- stages (sclab dev42)
const nObs = Number(await py.runPythonAsync('import sclab_web.rpc as r; r.S.adata.n_obs'));
// Cells: the category counts the panel shows, and its options
const vc = await call('obs.value_counts', { column: 'batch' });
lap(`batch: ${vc.values.map((v, i) => `${v} ${vc.counts[i]}`).join(', ')}`);
assert(vc.counts.reduce((a, b) => a + b, 0) === nObs && vc.values.length >= 2, 'value counts cover every cell');
const one = vc.values[0];
const nOne = vc.counts[0];
// the app's base values: everything the panel may have set, explicit (cells_values left to unset: explicit null is none)
const vals0 = { use_rep: 'X_pca', guide, start: 'As drawn', cells_key: null, order_method: 'Draw', order_rep: 'X_pca', order_dims: [0, 1], key_added: 'pseudotime' };
const panel = (params, unset) => call('step.panel_state', { step: GP, params: { ...vals0, ...params }, ...(unset ? { unset } : {}) });
let st = await panel({}, ['cells_values']);
assert(!st.reason, `stages panel: no reason (${st.reason})`);
const colOpts = st.params.cells_key.options;
assert(colOpts[0][1] === null && colOpts.some(([, v]) => v === 'batch'), `Cells from: none first, then batch (${JSON.stringify(colOpts.slice(0, 4))})`);
assert(st.params.cells_values.visible === false, 'Categories hidden without a column');
st = await panel({ cells_key: 'batch' }, ['cells_values']);
assert(!st.reason && st.params.cells_values.visible, 'a column: no reason, Categories shown');
assert(JSON.stringify(st.params.cells_values.value) === JSON.stringify(vc.values.slice().sort()), `Categories follow the default: all (${JSON.stringify(st.params.cells_values.value)})`);
assert(st.params.cells_values.options.every(([l]) => vc.values.includes(l)), 'category labels match the counts keys');
st = await panel({ cells_key: 'batch', cells_values: [] });
assert(st.reason === 'No cells selected', `None: "${st.reason}"`);
st = await panel({ cells_key: 'batch', cells_values: [one] });
assert(!st.reason, `one category: no reason (${st.reason})`);
st = await panel({ cells_key: 'batch' }, ['cells_values']);
assert(st.params.cells_values.value.length === vc.values.length, 'All (unset) again: every category');
// Order: reasons
st = await panel({ order_method: 'Auto', order_dims: [0, 1, 2] }, ['cells_values']);
assert(st.reason === 'Polar uses 2 components for now', `Auto (Polar) with 3 components: "${st.reason}"`);
st = await panel({ order_method: 'Draw', order_dims: [0] });
assert(st.reason === 'Draw uses 2 components', `Draw with 1 component: "${st.reason}"`);
st = await panel({ order_method: 'Draw', order_dims: [1, 0] });
assert(st.reason === 'Draw the path again: the embedding changed', `stale path (components swapped): "${st.reason}"`);
st = await panel({ order_method: 'Auto', order_dims: [0, 1], guide: null });
assert(!st.reason, `Auto without a path: no reason (${st.reason})`);
st = await panel({ order_method: 'Auto', order_dims: [0, 1], guide: null, start: 'Total counts drop' });
assert(!st.reason, `Auto is closed: Start other than As drawn has no reason (${st.reason})`);
const umapKey = py.runPython('import sclab_web.rpc as r; next(k for k in r.S.adata.obsm if "umap" in k.lower())');
st = await panel({ use_rep: umapKey, order_dims: [0, 1] });
assert(!st.reason, `Fit on ${umapKey}: no reason (${st.reason})`);
assert(st.params.use_rep.options.some(([, v]) => v === umapKey) && st.params.order_rep.options.some(([, v]) => v === umapKey), 'Fit on and Embedding offer UMAP');
st = await panel({ order_rep: umapKey, order_dims: [0, 1] });
assert(st.reason === 'Draw the path again: the embedding changed', `path drawn on PCA, Order on UMAP: "${st.reason}"`);

// runs as the app sends them: only the values the user set
const nan = async (key) =>
  JSON.parse(await py.runPythonAsync(`
import json, numpy as np, sclab_web.rpc as r
a = r.S.adata
t = a.obs["${key}"].to_numpy(dtype=float)
inside = (a.obs["batch"].astype(str) == ${JSON.stringify(String(one))}).to_numpy()
json.dumps({"finite": int(np.isfinite(t).sum()), "outside": int(np.isfinite(t[~inside]).sum()), "inside": int(np.isfinite(t[inside]).sum())})`));
let res = await call('step.run', { step: GP, params: { ...vals0, cells_key: 'batch', cells_values: [one], key_added: 'pt_sub' } });
assert(res.entry.status === 'success', 'run: Draw on one batch');
let n = await nan('pt_sub');
lap(`Draw on ${one}: ${n.inside} of ${nOne} cells with a pseudotime, ${n.outside} outside`);
assert(n.outside === 0 && n.inside > 0 && n.inside <= nOne, 'cells outside the subset get NaN');
const rec = res.entry.params;
assert(rec.order_method === 'Draw' && rec.order_rep === 'X_pca' && JSON.stringify(rec.order_dims) === '[0,1]', `history records Order (${rec.order_method}, ${rec.order_rep}, ${JSON.stringify(rec.order_dims)})`);
// Auto on PCA: sclab dev43 takes the angles around the cells' mean (dev42 used the origin and failed on this ring)
res = await call('step.run', { step: GP, params: { ...vals0, guide: null, order_method: 'Auto', order_rep: 'X_pca', order_dims: [0, 1], key_added: 'pt_auto_pca' } });
n = await nan('pt_auto_pca');
lap(`Auto on PCA: ${res.entry.status}, ${n.finite} cells`);
assert(res.entry.status === 'success' && n.finite > nOne, 'Auto on PCA (an off-centre ring) runs');
res = await call('step.run', { step: GP, params: { ...vals0, guide: null, order_method: 'Auto', order_rep: umapKey, order_dims: [0, 1], cells_key: 'batch', cells_values: [one], key_added: 'pt_auto_umap' } });
n = await nan('pt_auto_umap');
assert(res.entry.status === 'success' && n.outside === 0 && n.inside > nOne / 2, `Auto on UMAP, one batch: ${n.inside} cells`);
// a centred ring too (X_ring: each cell's angle around the PCA ring's middle, as cos and sin)
await py.runPythonAsync(`
import numpy as np, sclab_web.rpc as r
a = r.S.adata
P = a.obsm["X_pca"][:, :2]
c = np.median(P, axis=0)
ang = np.arctan2(P[:, 1] - c[1], P[:, 0] - c[0])
rng = np.random.default_rng(0)
a.obsm["X_ring"] = np.column_stack([np.cos(ang), np.sin(ang)]) * (1 + 0.05 * rng.standard_normal((a.n_obs, 1)))`);
res = await call('step.run', { step: GP, params: { ...vals0, guide: null, order_method: 'Auto', order_rep: 'X_ring', order_dims: [0, 1], cells_key: 'batch', cells_values: [one], key_added: 'pt_auto', start: 'Total counts drop' } });
assert(res.entry.status === 'success', 'run: Auto on one batch (X_ring), Fit on PCA, Total counts drop');
n = await nan('pt_auto');
lap(`Auto on ${one}: ${n.inside} of ${nOne} cells, ${n.outside} outside`);
assert(n.outside === 0 && n.inside > nOne / 2, 'Auto orders the subset only');
const est2 = await call('pseudotime.estimate_start', { key: 'pt_auto' });
assert(est2 && est2.n_cells === n.inside, `Start plot of the subset (${est2?.n_cells} cells)`);
res = await call('step.run', { step: GP, params: { ...vals0, guide: null, order_method: 'Auto', order_rep: 'X_ring', order_dims: [0, 1], cells_key: null, key_added: 'pt_auto_all' } });
n = await nan('pt_auto_all');
assert(res.entry.status === 'success' && n.finite > nOne, `Auto on all cells: ${n.finite} cells`);
// sclab dev44: Auto method (order_auto) Polar | Principal curve; Polar is the old Auto, and a record without it replays as Polar
st = await panel({ order_method: 'Auto', order_auto: 'Polar', order_dims: [0, 1, 2] });
lap(`Polar on 3 components: ${st.reason}`);
assert(String(st.reason).includes('Polar uses 2 components'), 'Polar asks for 2 components');
st = await panel({ order_method: 'Auto', order_auto: 'Principal curve', order_dims: [0] });
assert(String(st.reason).includes('Principal curve needs 2 or more'), `Principal curve on 1 component: ${st.reason}`);
st = await panel({ order_method: 'Auto', order_auto: 'Principal curve', order_dims: [0, 1, 2], order_fit_key: 'nope' });
assert(String(st.reason).includes("not found"), `Fit subset by a missing column: ${st.reason}`);
const tPc = Date.now();
res = await call('step.run', { step: GP, params: { ...vals0, guide: null, order_method: 'Auto', order_auto: 'Principal curve', order_rep: 'X_pca', order_dims: [0, 1, 2], order_fit_key: null, key_added: 'pt_pc' } });
n = await nan('pt_pc');
lap(`Principal curve on PCA 1-3: ${res.entry.status} in ${((Date.now() - tPc) / 1000).toFixed(1)} s, ${n.finite} cells`);
assert(res.entry.status === 'success' && n.finite > nOne, 'Principal curve on PCA (3 components) runs');
assert(res.entry.params.order_auto === 'Principal curve', 'history records the Auto method');
res = await call('step.run', { step: GP, params: { ...vals0, guide: null, order_method: 'Auto', order_auto: 'Principal curve', order_rep: 'X_pca', order_dims: [0, 1, 2], order_fit_key: 'batch', order_fit_values: [one], key_added: 'pt_pc_fit' } });
n = await nan('pt_pc_fit');
lap(`Principal curve fit on ${one}: ${res.entry.status}, ${n.finite} cells ordered`);
assert(res.entry.status === 'success' && n.finite > nOne, 'fit subset: every selected cell still gets an order');
// sclab dev45: order_dims = the columns to search; unset = the first min(10, n), recorded explicitly; panel_state loop_fit
const tLf = Date.now();
res = await call('step.run', { step: GP, params: { ...vals0, guide: null, order_method: 'Auto', order_auto: 'Principal curve', order_rep: 'X_pca', order_dims: null, order_fit_key: null, key_added: 'pt_pc_k' } });
n = await nan('pt_pc_k');
const kRec = res.entry.params.order_dims;
lap(`Principal curve, dims unset: ${res.entry.status} in ${((Date.now() - tLf) / 1000).toFixed(1)} s, ${n.finite} cells, recorded ${JSON.stringify(kRec)}`);
assert(res.entry.status === 'success' && Array.isArray(kRec) && kRec.length >= 2 && kRec.length <= 10, 'history records the searched components');
st = await panel({ order_method: 'Auto', order_auto: 'Principal curve', order_rep: 'X_pca', order_dims: null, order_fit_key: null, key_added: 'pt_pc_k' });
const lf = st.loop_fit;
assert(lf && lf.rep === 'X_pca' && JSON.stringify(lf.columns) === JSON.stringify(kRec), `loop_fit on ${lf?.rep}, columns ${JSON.stringify(lf?.columns)}`);
assert(Array.isArray(lf.curve) && lf.curve.length === 256 && lf.curve[0].length === kRec.length, `loop_fit curve ${lf.curve?.length} × ${lf.curve?.[0]?.length}`);
assert(Array.isArray(lf.plane) && lf.plane.length === 2 && lf.centre.length === kRec.length && lf.axes.length === 2, `loop_fit plane ${JSON.stringify(lf.plane)}, hole ${lf.hole?.toFixed?.(3)}, n_holes ${lf.n_holes}`);
lap(`loop_fit JSON ${JSON.stringify(lf).length} chars`);
// rpc: too far = selected cells without an order in obs["drawn_path"] (one number); Principal curve orders them all
assert(lf.too_far === 0, `loop_fit too_far ${lf.too_far}`);
res = await call('step.run', { step: GP, params: { ...vals0, guide: null, order_method: 'Auto', order_auto: 'Polar', order_rep: 'X_ring', order_dims: [0, 1], cells_key: null, key_added: 'pt_polar' } });
st = await panel({ order_method: 'Auto', order_auto: 'Polar', order_rep: 'X_ring', order_dims: [0, 1], key_added: 'pt_polar' });
assert(res.entry.status === 'success' && st.loop_fit == null, 'loop_fit back to none after Polar');
// sclab dev47: Principal curve Open (order_shape), Start at (root_key/root_values: direction only), panel_state path_fit
const pcOpen = { ...vals0, guide: null, order_method: 'Auto', order_auto: 'Principal curve', order_shape: 'Open', order_rep: 'X_pca', order_dims: null, order_fit_key: null, cells_key: null, start: 'As drawn' };
st = await panel({ ...pcOpen, root_key: 'nope' });
assert(String(st.reason).includes("Start at 'nope' not found"), `Start at a missing column: ${st.reason}`);
st = await panel({ ...pcOpen, root_key: 'batch', root_values: ['zz'] });
assert(String(st.reason).includes("Start categories"), `Start categories missing: ${st.reason}`);
st = await panel({ ...pcOpen, root_key: null, start: 'Total counts drop' });
lap(`Open with Total counts drop: ${st.reason}`);
assert(String(st.reason).includes('open'), 'Open needs Start As drawn');
// sclab dev48: the Open fit reports progress per initialisation through the host hook (worker.ts: a progress event)
const prog = [];
const rpcMod = py.pyimport('sclab_web.rpc');
rpcMod.set_progress((label, done, total) => prog.push(`${label} ${Number(done)}/${Number(total)}`));
rpcMod.destroy();
const tOp = Date.now();
res = await call('step.run', { step: GP, params: { ...pcOpen, root_key: null, key_added: 'pt_open' } });
assert(prog.join(', ') === 'Fitting path 1/3, Fitting path 2/3, Fitting path 3/3', `Open progress: ${prog.join(', ')}`);
prog.length = 0;
n = await nan('pt_open');
const opRec = res.entry.params;
lap(`Open, no root: ${res.entry.status} in ${((Date.now() - tOp) / 1000).toFixed(1)} s, ${n.finite} cells, dims ${JSON.stringify(opRec.order_dims)}, shape ${opRec.order_shape}`);
assert(res.entry.status === 'success' && n.finite > nOne && opRec.order_shape === 'Open', 'Open runs and records its shape');
st = await panel({ ...pcOpen, root_key: null, key_added: 'pt_open' });
const pf = st.path_fit;
assert(pf && pf.rep === 'X_pca' && pf.curve.length === 256 && pf.curve[0].length === pf.columns.length && st.loop_fit == null, `path_fit ${pf?.curve?.length} × ${pf?.columns?.length}, init ${pf?.init}, loop_fit none`);
lap(`path_fit JSON ${JSON.stringify(pf).length} chars`);
// the root flips the direction only: b1 cells first, then b2 cells first (one is the other reversed)
const meanOf = (key, cat) => py.runPython(`import numpy as np, sclab_web.rpc as r; a = r.S.adata; float(np.nanmean(a.obs["${key}"].to_numpy()[(a.obs["batch"] == "${cat}").to_numpy()]))`);
const tRoot = Date.now();
res = await call('step.run', { step: GP, params: { ...pcOpen, root_key: 'batch', root_values: [one], key_added: 'pt_open_r' } });
assert(prog.length === 0, `a root change refits nothing: ${prog.length} progress calls`);
assert(res.entry.status === 'success' && JSON.stringify(res.entry.params.root_values) === JSON.stringify([one]), `Open, Start at ${one}: ${res.entry.status} in ${((Date.now() - tRoot) / 1000).toFixed(1)} s`);
const other = ['b1', 'b2'].find((b) => b !== one);
res = await call('step.run', { step: GP, params: { ...pcOpen, root_key: 'batch', root_values: [other], key_added: 'pt_open_r2' } });
const [m1, m2] = [meanOf('pt_open_r', one), meanOf('pt_open_r2', one)];
lap(`mean pseudotime of ${one}: ${m1.toFixed(3)} starting at ${one}, ${m2.toFixed(3)} starting at ${other}`);
assert(res.entry.status === 'success' && Math.abs(m1 + m2 - 1) < 0.02, 'Start at flips the direction (t -> 1 - t)');
// rpc: a Start at changed after the run flips the curve the panel shows (path_fit.flipped), no run needed
const pfOther = (await panel({ ...pcOpen, root_key: 'batch', root_values: [other], key_added: 'pt_open_r2' })).path_fit;
const pfOne = (await panel({ ...pcOpen, root_key: 'batch', root_values: [one], key_added: 'pt_open_r2' })).path_fit;
assert(pfOther.flipped === false && pfOne.flipped === true, `path_fit flipped: Start at ${other} (as run) ${pfOther.flipped}, ${one} ${pfOne.flipped}`);
assert(JSON.stringify(pfOne.curve[0]) === JSON.stringify(pfOther.curve[pfOther.curve.length - 1]) && pfOne.too_far === 0, 'flipped curve starts at the other end; too_far 0');
// Polar afterwards: path_fit gone, defaults recorded
res = await call('step.run', { step: GP, params: { ...vals0, guide: null, order_method: 'Auto', order_auto: 'Polar', order_shape: 'Closed', root_key: null, order_rep: 'X_ring', order_dims: [0, 1], cells_key: null, key_added: 'pt_polar2' } });
st = await panel({ order_method: 'Auto', order_auto: 'Polar', order_shape: 'Closed', root_key: null, order_rep: 'X_ring', order_dims: [0, 1], key_added: 'pt_polar2' });
assert(st.path_fit == null && res.entry.params.order_shape === 'Closed', 'path_fit none after Polar, Closed recorded');
// Plot signal: Auto's path, and the subset
const sigAuto = await call('pseudotime.signal', { use_rep: 'X_pca', guide: { path: 'auto', basis: 'X_ring', dims: [0, 1] }, cells_key: 'batch', cells_values: [one] });
assert(sigAuto.periodic && sigAuto.n_cells <= nOne && sigAuto.n_cells > nOne / 2, `signal on Auto's path, one batch: ${sigAuto.n_cells} cells`);
let threw = '';
try {
  await call('pseudotime.signal', { use_rep: 'X_pca', guide, cells_key: 'batch', cells_values: [] });
} catch (e) {
  threw = e.message;
}
assert(threw.includes('No cells selected'), `signal with no category: ${threw}`);
const sigAll = await call('pseudotime.signal', { use_rep: 'X_pca', guide, cells_key: 'batch', cells_values: null });
assert(sigAll.n_cells === sig.n_cells, 'signal with cells_values null: all categories');

// ---------------------------------------------------------------- previews (sclab dev49): preview_order / preview_fits
// step.action, no history entry; panel_state polar_fit / loop_fit / path_fit / fit_preview; rpc's order_counts and
// pseudotime.fit_dots (buffers, as the worker's withBuffers)
await py.runPythonAsync(`
import sclab_web.rpc as r
a = r.S.adata
a.obs.drop(columns=["drawn_path"], inplace=True, errors="ignore")
a.uns.pop("drawn_path", None)`);
const hist = async () => (await call('dataset.summary')).history.length;
const act = (action, params) => call('step.action', { step: GP, action, params });
const polarV = { ...vals0, guide: null, order_method: 'Auto', order_auto: 'Polar', order_shape: 'Closed', root_key: null, order_fit_key: null, order_rep: 'X_ring', order_dims: [0, 1], cells_key: 'batch', cells_values: [one], key_added: 'pt_prev' };
st = await panel(polarV);
assert(st.actions.preview_order?.enabled === true, `preview_order enabled (${JSON.stringify(st.actions.preview_order)})`);
assert(st.actions.preview_fits?.enabled === false && st.actions.preview_fits.tooltip === 'Preview the order first', `preview_fits before an order: "${st.actions.preview_fits?.tooltip}"`);
assert(st.order_counts === undefined, 'no order_counts without drawn_path');
let h0 = await hist();
t = performance.now();
res = await act('preview_order', polarV);
lap(`preview_order Polar: ${((performance.now() - t) / 1000).toFixed(1)} s`);
assert(res.entry === null && res.summary.history.length === h0 && (await hist()) === h0, 'preview_order adds no history entry');
assert(res.summary.obs.some((o) => o.name === 'drawn_path'), 'preview_order writes obs["drawn_path"] (in the summary)');
n = await nan('drawn_path');
assert(n.outside === 0 && n.inside > nOne / 2, `drawn_path for the Cells selection only: ${n.inside} of ${nOne}`);
st = await panel(polarV);
const pol = st.polar_fit;
assert(pol && pol.rep === 'X_ring' && JSON.stringify(pol.columns) === '[0,1]' && pol.centre.length === 2, `polar_fit on ${pol?.rep} ${JSON.stringify(pol?.columns)}`);
assert(pol.curve.length === 256 && pol.curve[0].length === 2 && JSON.stringify(pol.zero_angle) === '[1,0]' && pol.direction === 'counterclockwise', `polar_fit curve ${pol.curve.length} × ${pol.curve[0].length}, zero ${JSON.stringify(pol.zero_angle)}, ${pol.direction}`);
assert(st.loop_fit == null && st.path_fit == null && st.fit_preview == null, 'Polar preview: no loop_fit, path_fit or fit_preview');
const oc = st.order_counts;
assert(oc && oc.ordered === n.inside && oc.ordered + oc.too_far === nOne && pol.too_far === oc.too_far, `order_counts ${JSON.stringify(oc)}, polar_fit.too_far ${pol.too_far}`);
assert(st.actions.preview_fits.enabled === true, `preview_fits enabled after the order (${st.actions.preview_fits.tooltip})`);
// Preview fits
h0 = await hist();
t = performance.now();
res = await act('preview_fits', polarV);
lap(`preview_fits: ${((performance.now() - t) / 1000).toFixed(1)} s`);
assert(res.entry === null && (await hist()) === h0, 'preview_fits adds no history entry');
st = await panel(polarV);
const fp = st.fit_preview;
const pcaW = Number(py.runPython('import sclab_web.rpc as r; r.S.adata.obsm["X_pca"].shape[1]'));
assert(fp && fp.rep === 'X_pca' && fp.columns.length === pcaW && fp.t.length === 101 && fp.curves.length === 101 && fp.curves[0].length === pcaW, `fit_preview ${fp?.rep}: ${fp?.columns?.length} columns, t ${fp?.t?.length}, curves ${fp?.curves?.length} × ${fp?.curves?.[0]?.length}`);
assert(fp.snr.length === pcaW && Math.abs(Math.max(...fp.snr) - 1) < 1e-3 && fp.kept.length === pcaW && fp.kept.every((k, i) => k === fp.snr[i] >= fp.min_snr), `fit_preview snr best ${Math.max(...fp.snr)}, min_snr ${fp.min_snr}, kept ${fp.kept.filter(Boolean).length}`);
lap(`fit_preview JSON ${JSON.stringify(fp).length} chars; columns ${JSON.stringify(fp.columns.slice(0, 3))}`);
const dots = await call('pseudotime.fit_dots', { use_rep: 'X_pca', cells_key: 'batch', cells_values: [one] });
const buf = takeBuffers(py);
assert(dots.m === Math.min(16, pcaW) && dots.shown === Math.min(1500, oc.ordered) && dots.n_cells === oc.ordered && dots.periodic === true, `fit_dots ${JSON.stringify(dots)}`);
assert(buf.t instanceof Float32Array && buf.t.length === dots.shown && buf.values.length === dots.shown * dots.m && buf.t.every((v) => v >= 0 && v <= 1) && buf.values.every(Number.isFinite), `fit_dots buffers t ${buf.t?.length}, values ${buf.values?.length}`);
// a run resets fit_preview (and turns the order into the run's)
res = await call('step.run', { step: GP, params: polarV });
st = await panel(polarV);
assert(res.entry.status === 'success' && st.fit_preview == null && st.polar_fit, 'a run resets fit_preview, keeps polar_fit');
await act('preview_fits', polarV);
assert((await panel(polarV)).fit_preview, 'preview_fits after the run');
// Principal curve Closed: loop_fit; preview_order resets fit_preview
const pcV = { ...polarV, order_auto: 'Principal curve', order_rep: 'X_pca', order_dims: [0, 1, 2], cells_key: null };
h0 = await hist();
res = await act('preview_order', pcV);
st = await panel(pcV);
assert(res.entry === null && (await hist()) === h0 && st.loop_fit && st.polar_fit == null && st.path_fit == null && st.fit_preview == null, `Principal preview: loop_fit ${JSON.stringify(st.loop_fit?.plane)}, polar_fit none, fit_preview reset`);
assert(st.order_counts.ordered + st.order_counts.too_far === nObs && st.loop_fit.too_far === st.order_counts.too_far, `Principal order_counts ${JSON.stringify(st.order_counts)}`);
// Principal curve Open: progress 1..3 of 3 through the action, path_fit
const openV = { ...pcV, order_shape: 'Open', order_dims: null, start: 'As drawn' };
prog.length = 0;
res = await act('preview_order', openV);
assert(prog.join(', ') === 'Fitting path 1/3, Fitting path 2/3, Fitting path 3/3', `Open preview progress: ${prog.join(', ')}`);
st = await panel(openV);
assert(res.entry === null && st.path_fit && st.loop_fit == null && st.polar_fit == null, `Open preview: path_fit ${st.path_fit?.curve?.length} × ${st.path_fit?.columns?.length}`);
// Draw: obs["drawn_path"] only
const drawV = { ...vals0, order_method: 'Draw', cells_key: null };
res = await act('preview_order', drawV);
st = await panel(drawV);
assert(res.entry === null && st.loop_fit == null && st.path_fit == null && st.polar_fit == null && st.order_counts.ordered > 0, `Draw preview: order_counts ${JSON.stringify(st.order_counts)}`);
// disabled with the order's reason
st = await panel({ ...polarV, order_dims: [0, 1, 2] });
assert(st.actions.preview_order.enabled === false && st.actions.preview_order.tooltip === 'Polar uses 2 components for now', `preview_order disabled: "${st.actions.preview_order.tooltip}"`);
console.log('CHECK GP OK');
