// Node Pyodide check of Guided Pseudotime · Cells from selection (sclab dev53's cells_selection / order_fit_selection)
// through the rpc, as the worker calls it and with the params the app sends (src/lib/state/gpSelection.ts): a run on
// a filters selection (total_counts ≥ its median) and its subset count; a lasso drawn with the app's own geometry
// (src/lib/plot/select.ts) as sclab counts it; a stored mask (selection.store), recorded embedded, replayed on the
// reopened file; Principal curve fitted to a selection; back to Category with None (Session.run keeps values passed);
// the previews (preview_order's order_counts, fit_dots) on the snapshot; the reasons: an empty selection, a removed
// column, a stale mask, a fit subset under 10 cells; the History text and the generated code.
//   node scripts/check-gp-selection.mjs <sclab-web root> <synthetic.h5ad>
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { rpcReply, takeBuffers } from './pyfiles.mjs';

const [root, data] = process.argv.slice(2);
if (!root || !data) {
  console.error('usage: node scripts/check-gp-selection.mjs <sclab-web root> <synthetic.h5ad>');
  process.exit(2);
}
// the app's pure helpers (gpSelection.ts imports select.ts without an extension: bundled)
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'check-gp-sel-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/state/gpSelection.ts'), formats: ['es'], fileName: 'g' } },
});
const G = await import(pathToFileURL(join(out, 'g.js')).href);
const { inPolygon, countMask, maskIndices } = await import(pathToFileURL(join(root, 'src/lib/plot/select.ts')).href);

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

py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
await call('dataset.open', { path, name: basename(data) });
const prep = [];
for (const step of ['qc', 'preprocess', 'pca', 'neighbors', 'umap']) prep.push((await call('step.run', { step, params: {} })).entry);
const N = (await call('dataset.summary')).n_obs;
lap(`${N} cells after ${prep.map((e) => e.step).join(' → ')}`);
const GP = 'guided_pseudotime';
/** obs[key]: cells with a pseudotime, all and inside `mask` (a list of 0/1) */
const finite = async (key) => Number(await py.runPythonAsync(`import numpy as np, sclab_web.rpc as r; int(np.isfinite(r.S.adata.obs["${key}"].to_numpy(dtype=float)).sum())`));
const insideOnly = async (key, idx) =>
  JSON.parse(
    await py.runPythonAsync(`
import json, numpy as np, sclab_web.rpc as r
t = r.S.adata.obs["${key}"].to_numpy(dtype=float)
m = np.zeros(t.size, bool); m[${JSON.stringify(idx)}] = True
json.dumps({"in": int(np.isfinite(t[m]).sum()), "out": int(np.isfinite(t[~m]).sum())})`),
  );
const which = async (expr) => JSON.parse(await py.runPythonAsync(`import json, numpy as np, sclab_web.rpc as r; a = r.S.adata; json.dumps(np.flatnonzero(${expr}).tolist())`));
// a centred ring to order on (as check-gp.mjs: each cell's angle around the PCA ring's middle, as cos and sin), so
// Polar finds a path through any subset
const addRing = () =>
  py.runPythonAsync(`
import numpy as np, sclab_web.rpc as r
a = r.S.adata
P = a.obsm["X_pca"][:, :2]
c = np.median(P, axis=0)
ang = np.arctan2(P[:, 1] - c[1], P[:, 0] - c[0])
rng = np.random.default_rng(0)
a.obsm["X_ring"] = np.column_stack([np.cos(ang), np.sin(ang)]) * (1 + 0.05 * rng.standard_normal((a.n_obs, 1)))`);
await addRing();
// the app's base values (Polar on the ring; the category keys None, as Selection sends them)
const polar = { use_rep: 'X_pca', guide: null, order_method: 'Auto', order_auto: 'Polar', order_rep: 'X_ring', order_dims: [0, 1], cells_key: null, start: 'As drawn' };
const panel = (params) => call('step.panel_state', { step: GP, params });

// ---------------------------------------------------------------- filters (as code)
const med = Number(py.runPython('import numpy as np, sclab_web.rpc as r; float(np.median(r.S.adata.obs["total_counts"]))'));
const geIdx = await which(`(a.obs["total_counts"] >= ${med}).to_numpy()`);
const pF = G.paramOf({ filters: { total_counts: { ge: med } } }, geIdx.length);
let st = await panel({ ...polar, cells_selection: pF, key_added: 'pt_f' });
assert(!st.reason && JSON.stringify(st.params.cells_selection.value) === JSON.stringify(pF), `filters snapshot: no reason, value kept (${geIdx.length} cells ≥ ${med})`);
let r = await call('step.run', { step: GP, params: { ...polar, cells_selection: pF, key_added: 'pt_f' } });
let io = await insideOnly('pt_f', geIdx);
lap(`run on total_counts ≥ ${med}: ${io.in} of ${geIdx.length} cells with a pseudotime, ${io.out} outside`);
assert(r.entry.status === 'success' && io.out === 0 && io.in > geIdx.length / 2 && io.in <= geIdx.length, 'only the selected cells get a pseudotime');
assert(JSON.stringify(r.entry.params.cells_selection) === JSON.stringify(pF) && r.entry.params.cells_key === null, 'recorded: cells_selection as sent, cells_key None');
const text = G.gpHistoryParams(r.entry.params, (b) => b.replace(/^X_/, '').toUpperCase());
assert(text.cells_selection === `total_counts ≥ ${med.toLocaleString('en-US', { maximumFractionDigits: 3 })}` && !('cells_key' in text) && !('cells_values' in text), `History: cells_selection=${text.cells_selection}`);

// ---------------------------------------------------------------- a lasso on UMAP (the app's geometry)
const umapKey = py.runPython('import sclab_web.rpc as r; next(k for k in r.S.adata.obsm if "umap" in k.lower())');
await call('plot.coords', { data_key: umapKey, x: 0, y: 1 });
const { x, y } = takeBuffers(py);
let lo = [Infinity, Infinity];
let hi = [-Infinity, -Infinity];
for (let i = 0; i < N; i++) {
  lo = [Math.min(lo[0], x[i]), Math.min(lo[1], y[i])];
  hi = [Math.max(hi[0], x[i]), Math.max(hi[1], y[i])];
}
const at = (fx, fy) => [lo[0] + fx * (hi[0] - lo[0]), lo[1] + fy * (hi[1] - lo[1])];
// most of the plot, one corner cut off (Polar needs the ring around the cells)
const poly = [at(-0.01, -0.01), at(1.01, -0.01), at(1.01, 0.6), at(0.75, 0.75), at(0.6, 1.01), at(-0.01, 1.01)];
const lasso = { type: 'lasso', basis: umapKey, dims: [0, 1], polygon: poly };
const lassoMask = inPolygon(x, y, poly);
const nL = countMask(lassoMask);
const pL = G.paramOf({ shape: lasso }, nL);
const cL = await call('selection.count', { shape: lasso });
assert(cL.selected === nL, `lasso: sclab ${cL.selected} = app ${nL}`);
r = await call('step.run', { step: GP, params: { ...polar, cells_selection: pL, key_added: 'pt_l' } });
io = await insideOnly('pt_l', maskIndices(lassoMask));
assert(r.entry.status === 'success' && io.out === 0 && io.in > 0, `run on the lasso: ${io.in} of ${nL} cells, ${io.out} outside`);
// lasso ∩ category (intersection)
const nB1 = Number(py.runPython('import sclab_web.rpc as r; int(((r.S.adata.obs["batch"].astype(str) == "b1").to_numpy()).sum())'));
r = await call('step.run', { step: GP, params: { ...polar, cells_key: 'batch', cells_values: ['b1'], cells_selection: pL, key_added: 'pt_lb' } });
const both = await which(`(a.obs["batch"].astype(str) == "b1").to_numpy() & np.isin(np.arange(a.n_obs), ${JSON.stringify(maskIndices(lassoMask))})`);
io = await insideOnly('pt_lb', both);
assert(r.entry.status === 'success' && io.out === 0 && io.in > 0 && both.length < Math.min(nL, nB1), `lasso ∩ batch b1: ${io.in} of ${both.length} cells, ${io.out} outside`);

// ---------------------------------------------------------------- a stored mask (as mask), embedded, replayed
const maskIdx = maskIndices(lassoMask).filter((_, i) => i % 2 === 0);
const sid = (await call('selection.store', { indices: maskIdx })).id;
const pM = G.paramOf({ mask: sid }, maskIdx.length);
st = await panel({ ...polar, cells_selection: pM, key_added: 'pt_m' });
assert(!st.reason, `mask ${sid}: no reason`);
r = await call('step.run', { step: GP, params: { ...polar, cells_selection: pM, key_added: 'pt_m' } });
io = await insideOnly('pt_m', maskIdx);
const recM = r.entry.params.cells_selection;
assert(r.entry.status === 'success' && io.out === 0 && io.in > 0, `run on the mask: ${io.in} of ${maskIdx.length} cells`);
assert(recM.mask && typeof recM.mask === 'object' && recM.mask.id === sid && recM.mask.n_obs === N && recM.mask.bits && recM.n === maskIdx.length, 'recorded: the mask embedded {id, n_obs, bits}, n');
const mText = G.gpHistoryParams(r.entry.params, (b) => b).cells_selection;
assert(mText === `cell mask · ${maskIdx.length.toLocaleString('en-US')} cells`, `History: cells_selection=${mText}`);
const snapM = G.snapFromParam(recM, (b) => b);
assert(snapM.mode === 'mask' && snapM.n === maskIdx.length, 'a recorded mask reads back as a mask snapshot');

// ---------------------------------------------------------------- Principal curve fitted to a selection
const pc = { ...polar, order_auto: 'Principal curve', order_rep: 'X_pca', order_dims: [0, 1, 2], order_fit_key: null };
const fitIdx = geIdx; // fit to total_counts ≥ median, order all cells
st = await panel({ ...pc, cells_selection: null, order_fit_selection: pF, key_added: 'pt_pc' });
assert(!st.reason, `Principal curve, fit subset from a selection: no reason (${st.reason})`);
r = await call('step.run', { step: GP, params: { ...pc, cells_selection: null, order_fit_selection: pF, key_added: 'pt_pc' } });
const nPc = await finite('pt_pc');
lap(`Principal curve fit on ${fitIdx.length} cells: ${r.entry.status}, ${nPc} cells ordered`);
assert(r.entry.status === 'success' && nPc > fitIdx.length, 'every cell gets an order, the curve fitted to the subset');
assert(JSON.stringify(r.entry.params.order_fit_selection) === JSON.stringify(pF), 'recorded: order_fit_selection');
// Session.run keeps the values passed: without None the fit selection would still apply
st = await panel({ ...pc, order_fit_key: null, key_added: 'pt_pc' });
assert(JSON.stringify(st.params.order_fit_selection.value) === JSON.stringify(pF), 'not sent: sclab keeps the last fit selection (the app sends None)');
st = await panel({ ...pc, order_fit_selection: null, key_added: 'pt_pc' });
assert(st.params.order_fit_selection.value === null, 'None clears it');
// order_counts.fit under Principal curve: the fit snapshot's cells among the selected ones
const pcPrev = { ...pc, cells_selection: null, order_fit_selection: pF, key_added: 'pt_pcprev' };
await call('step.action', { step: GP, action: 'preview_order', params: pcPrev });
st = await panel(pcPrev);
assert(st.order_counts && st.order_counts.fit === fitIdx.length, `Principal curve preview: order_counts.fit ${st.order_counts && st.order_counts.fit} = fit snapshot's ${fitIdx.length} cells`);
// a fit snapshot under 10 cells
const tiny = G.paramOf({ mask: (await call('selection.store', { indices: [0, 1, 2, 3, 4] })).id }, 5);
st = await panel({ ...pc, order_fit_selection: tiny });
assert(st.reason === 'Principal curve needs at least 10 cells in the fit subset (got 5)', `fit snapshot of 5 cells: "${st.reason}"`);
assert(G.selReasonOwner(st.reason, null, tiny) === '' , 'fit size reason: an Order reason (not a selection error)');
st = await panel({ ...pc, order_fit_selection: null });

// ---------------------------------------------------------------- back to Category: None
r = await call('step.run', { step: GP, params: { ...polar, cells_selection: pF, key_added: 'pt_cat' } });
st = await panel({ ...polar, key_added: 'pt_cat' });
assert(JSON.stringify(st.params.cells_selection.value) === JSON.stringify(pF), 'Session.run kept cells_selection (not sent)');
r = await call('step.run', { step: GP, params: { ...polar, cells_selection: null, cells_key: 'batch', cells_values: ['b1'], key_added: 'pt_cat' } });
const b1Idx = await which('(a.obs["batch"].astype(str) == "b1").to_numpy()');
io = await insideOnly('pt_cat', b1Idx);
assert(r.entry.status === 'success' && !('cells_selection' in r.entry.params) && io.out === 0 && io.in > b1Idx.length / 2, `Category with None: batch b1 only (${io.in} of ${b1Idx.length}), no selection recorded`);

// ---------------------------------------------------------------- previews on the snapshot
const act = (action, params) => call('step.action', { step: GP, action, params });
const prevV = { ...polar, cells_selection: pF, key_added: 'pt_prev' };
const hBefore = (await call('dataset.summary')).history.length;
r = await act('preview_order', prevV);
st = await panel(prevV);
io = await insideOnly('drawn_path', geIdx);
const oc = st.order_counts;
assert(r.entry === null && (await call('dataset.summary')).history.length === hBefore, 'preview_order: no History entry');
assert(io.out === 0 && oc.ordered === io.in && oc.ordered + oc.too_far === geIdx.length, `preview_order on the snapshot: order_counts ${JSON.stringify(oc)} (${geIdx.length} selected)`);
await act('preview_fits', prevV);
st = await panel(prevV);
assert(st.fit_preview && st.fit_preview.rep === 'X_pca', 'preview_fits on the snapshot');
const dots = await call('pseudotime.fit_dots', { use_rep: 'X_pca', cells_key: null, cells_values: null, cells_selection: pF });
takeBuffers(py);
assert(dots.n_cells === oc.ordered, `fit_dots: the snapshot's ordered cells (${dots.n_cells})`);
// a narrower selection than the order's: its cells only (the snapshot ∩ the lasso)
const lassoSet = new Set(maskIndices(lassoMask));
const dotsL = await call('pseudotime.fit_dots', { use_rep: 'X_pca', cells_selection: pL });
takeBuffers(py);
const wantL = geIdx.filter((i) => lassoSet.has(i)).length;
assert(dotsL.n_cells === wantL && wantL < oc.ordered, `fit_dots on another selection: ${dotsL.n_cells} = ordered ∩ lasso ${wantL}`);
// signal honours the selection too
const sigSel = await call('pseudotime.signal', { use_rep: 'X_pca', guide: { path: 'auto', basis: 'X_pca', dims: [0, 1] }, cells_selection: pF });
assert(sigSel.n_cells <= geIdx.length && sigSel.n_cells > geIdx.length / 2, `signal on the snapshot: ${sigSel.n_cells} cells`);

// ---------------------------------------------------------------- reasons
st = await panel({ ...polar, cells_selection: G.paramOf({ filters: { total_counts: { ge: 1e12 } } }, 0) });
assert(st.reason === 'No cells selected', `empty selection: "${st.reason}"`);
st = await panel({ ...polar, cells_key: 'batch', cells_values: ['b1'], cells_selection: G.paramOf({ mask: sid }, maskIdx.length) });
const inter = maskIdx.filter((i) => b1Idx.includes(i)).length;
assert(inter > 0 ? !st.reason : st.reason === 'No cells selected', `mask ∩ batch b1 (${inter} cells): "${st.reason}"`);
// a removed column: the app's reason first, sclab's names the column
await py.runPythonAsync(`
import numpy as np, sclab_web.rpc as r
r.S.adata.obs["qc_tmp"] = np.arange(r.S.adata.n_obs, dtype=float)`);
const pTmp = G.paramOf({ filters: { qc_tmp: { ge: 100 } } }, N - 100);
st = await panel({ ...polar, cells_selection: pTmp });
assert(!st.reason, 'a selection on qc_tmp: fine');
await py.runPythonAsync('import sclab_web.rpc as r; r.S.adata.obs.drop(columns=["qc_tmp"], inplace=True)');
const obsNames = (await call('dataset.summary')).obs.map((o) => o.name);
st = await panel({ ...polar, cells_selection: pTmp });
const snapTmp = G.snapFromParam(pTmp, (b) => b);
assert(st.reason === "column 'qc_tmp' not in adata.obs" && G.selReasonOwner(st.reason, pTmp, null) === 'cells', `removed column, sclab: "${st.reason}" (Cells)`);
assert(G.snapReason(snapTmp, obsNames) === 'Selection uses a removed column · update from selection', 'removed column, the app: "Selection uses a removed column · update from selection"');
st = await panel({ ...polar, cells_selection: null, order_auto: 'Principal curve', order_rep: 'X_pca', order_dims: [0, 1, 2], order_fit_selection: pTmp });
assert(st.reason === "column 'qc_tmp' not in adata.obs" && G.selReasonOwner(st.reason, null, pTmp) === 'order_fit', `removed column in the fit subset: "${st.reason}" (Order)`);
st = await panel({ ...polar, order_fit_selection: null, cells_selection: G.paramOf({ mask: 'sel999' }, 3) });
assert(/^selection 'sel999' not in adata\.uns/.test(st.reason), `a stored selection gone: "${st.reason}"`);

// ---------------------------------------------------------------- generated code, then replay on the reopened file
const code = await call('session.code');
const codeText = typeof code === 'string' ? code : JSON.stringify(code);
assert(/total_counts/.test(codeText) && /fit_cells/.test(codeText), 'generated code: the selection filters and the fit cells');
const hist = JSON.parse(await py.runPythonAsync('import json, sclab, sclab_web; json.dumps(sclab.read_step_history(sclab_web.rpc._session().adata), default=str)'));
const pick = (key) => hist.filter((e) => e.params?.key_added === key);
const ptM = await insideOnly('pt_m', maskIdx);
await call('dataset.open', { path, name: basename(data) });
assert(py.runPython('import sclab_web.rpc as r; len(r.S.adata.uns.get("sclab", {}).get("selections", {}))') === 0, 'the reopened file has no stored selections');
// the preparation, then the ring (made outside the history), then the mask run and the Principal curve run
let rs = await call('session.replay', { entries: hist.slice(0, prep.length) });
await addRing();
rs = await call('session.replay', { entries: [...pick('pt_m'), ...pick('pt_pc')] });
const ioR = await insideOnly('pt_m', maskIdx);
const nPcR = await finite('pt_pc');
assert(rs.n_obs === N && pick('pt_m').length === 1 && pick('pt_pc').length === 1, `replay on the reopened file: ${rs.n_obs} cells`);
assert(ioR.in === ptM.in && ioR.out === 0, `the mask run replays from its embedded bits (no uns selections): ${ioR.in} cells`);
assert(nPcR === nPc, `Principal curve fitted to the selection replays: ${nPcR} cells`);
// a mask made before a Keep is stale: sclab's reason, Cells'
const sid2 = (await call('selection.store', { indices: maskIdx })).id;
await call('step.run', { step: 'filter_rows', params: { filters: { total_counts: { ge: med } }, n: geIdx.length } });
st = await panel({ ...polar, cells_selection: G.paramOf({ mask: sid2 }, maskIdx.length) });
assert(st.reason === `mask was made on ${N} cells, data has ${geIdx.length}` && G.selReasonOwner(st.reason, { mask: sid2 }, null) === 'cells', `stale mask: "${st.reason}" (Cells)`);
lap('GP SELECTION OK');
