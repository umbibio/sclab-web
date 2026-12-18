// Node Pyodide check of cell selection → sclab's filter_rows / apply_label through the rpc (as the worker calls it,
// replies through MEMFS files): the app's own box / lasso geometry (src/lib/plot/select.ts) gives the same cells as
// sclab's shape_mask on the same embedding; selection.count (dry run, reasons); selection.store (a mask);
// filter_rows Keep and Drop with filters, a shape and a mask (n_obs, history entry, "No cells left" changes nothing);
// the mask embedded in its entry (dev51); a stale mask's reason;
// apply_label into a new column and a boolean column (reason text); replay of the history on the reopened file;
// the generated code. A workflow's Keep / Drop slots (sclab dev70 filter_rows slots): steps.list, their panels (a
// column QC adds is a reason until QC ran), Show on plot's mask (plot.keep_mask, buffers), the runs (History's slot and
// slot_label, refused up front) and the replay of that history on the reopened file. The first open lands while the
// worker's warm-up after boot (warmup.ts + sclab_web.warm, on the worker's queue) is importing: it runs after the step
// in progress, imports the rest itself, and the later steps are no-ops.
// Range filters on embedding coordinates (docs/contracts/range-filters.md, sclab dev78 "obsm:<key>:<dim>"): PCA →
// Neighbors → UMAP, selection.count / Keep with UMAP 1 (and 2) in a range against numpy, the reasons (a missing or
// too-narrow embedding), the History entry, the generated code and the replay of that history on the reopened file; a
// Keep / Drop slot on the embedding (panel_state columns with min and max, "not found" before the embedding exists).
//   node scripts/check-select.mjs <sclab-web root> <synthetic.h5ad>
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply, takeBuffers } from './pyfiles.mjs';

const [root, data] = process.argv.slice(2);
if (!root || !data) {
  console.error('usage: node scripts/check-select.mjs <sclab-web root> <synthetic.h5ad>');
  process.exit(2);
}
const { inBox, inPolygon, countMask } = await import(pathToFileURL(join(root, 'src/lib/plot/select.ts')).href);
const { roundedRange, embedColumn, columnLabel } = await import(pathToFileURL(join(root, 'src/lib/plot/embedRange.ts')).href);
const { PyQueue, warmUp } = await import(pathToFileURL(join(root, 'src/lib/backend/pyodide/warmup.ts')).href);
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

py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));

// the worker after boot: env.info, then the warm-up; dataset.open arrives while 'anndata' imports
await call('env.info');
const queue = new PyQueue();
const warmMod = py.pyimport('sclab_web.warm');
const warmNames = warmMod.MODULES.toJs();
warmMod.destroy();
const warmSteps = [];
let openAt = null;
let opening = null;
const warming = warmUp(warmNames, (name) => {
  const m = py.pyimport('sclab_web.warm');
  try {
    const t = performance.now();
    m.step(name);
    warmSteps.push([name, performance.now() - t, performance.now()]);
  } finally {
    m.destroy();
  }
}, queue, {
  onStep: (name) => {
    if (name !== 'anndata') return;
    setTimeout(() => {
      openAt = performance.now();
      opening = queue.user(async () => [performance.now(), await call('dataset.open', { path, name: basename(data) })]);
    }, 0);
  },
});
const warmed = await warming;
const [openStart, opened] = await opening;
let s = opened;
const ai = warmSteps.findIndex(([name]) => name === 'anndata');
assert(ai >= 0 && ai < warmSteps.length - 1, `the open arrived mid-warm-up (during anndata, step ${ai + 1} of ${warmSteps.length})`);
assert(openStart - warmSteps[ai][2] < 50 && openStart >= warmSteps[ai][2], `the open ran right after that step (${(openStart - openAt).toFixed(0)} ms after its message)`);
assert(warmSteps.slice(ai + 1).every(([, ms, end]) => end > openStart && ms < 50), `the steps after the open are no-ops (${warmSteps.slice(ai + 1).map(([n, ms]) => `${n} ${ms.toFixed(0)} ms`).join(', ')})`);
assert(s.n_obs > 0 && warmed.steps === warmNames.length, `dataset.open during the warm-up: ${s.n_obs} x ${s.n_vars}; the warm-up ended (${warmed.steps} steps)`);
for (const step of ['qc', 'preprocess', 'pca']) {
  const r = await call('step.run', { step, params: {} });
  assert(r.entry.status === 'success', step);
}
const N = (await call('dataset.summary')).n_obs;
lap(`${N} cells after QC → Preprocess → PCA`);

// positions as the plot gets them
await call('plot.coords', { data_key: 'X_pca', x: 0, y: 1 });
const { x, y } = takeBuffers(py);
assert(x.length === N, 'plot.coords x has n_obs values');
let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
for (let i = 0; i < N; i++) {
  lo = [Math.min(lo[0], x[i]), Math.min(lo[1], y[i])];
  hi = [Math.max(hi[0], x[i]), Math.max(hi[1], y[i])];
}
const at = (fx, fy) => [lo[0] + fx * (hi[0] - lo[0]), lo[1] + fy * (hi[1] - lo[1])];

// box: app geometry vs sclab
const [bx0, by0] = at(0.1, 0.1), [bx1, by1] = at(0.45, 0.6);
const box = { type: 'box', basis: 'X_pca', dims: [0, 1], x: [bx0, bx1], y: [by0, by1] };
const appBox = countMask(inBox(x, y, bx0, bx1, by0, by1));
let c = await call('selection.count', { shape: box });
assert(c.reason === null && c.selected === appBox, `box: sclab ${c.selected} = app ${appBox}`);
// lasso
const poly = [at(0.2, 0.2), at(0.8, 0.25), at(0.6, 0.5), at(0.85, 0.85), at(0.15, 0.7)];
const lasso = { type: 'lasso', basis: 'X_pca', dims: [0, 1], polygon: poly };
const appLasso = countMask(inPolygon(x, y, poly));
c = await call('selection.count', { shape: lasso });
assert(c.reason === null && c.selected === appLasso, `lasso: sclab ${c.selected} = app ${appLasso}`);
// filters ∩ shape, drop
c = await call('selection.count', { shape: lasso, drop: true });
assert(c.kept === N - appLasso, `drop dry run keeps ${c.kept}`);
c = await call('selection.count', { filters: { total_counts: { ge: 0 } } });
assert(c.selected === N, 'ge filter (all cells)');
c = await call('selection.count', { filters: { nope: { isin: ['a'] } } });
assert(c.reason && c.selected === 0, `missing column reason: ${c.reason}`);
c = await call('selection.count', { filters: { total_counts: { ge: 1e12 } } });
assert(c.reason === 'No cells left', 'nothing selected → No cells left');

// obs.describe (the Select tab's Add filter list): kinds, ranges and value counts as the filters see them
const desc = (await call('obs.describe')).columns;
assert(desc.length === (await call('dataset.summary')).obs.length, `obs.describe lists ${desc.length} columns`);
const numCol = desc.find((d) => d.kind === 'numeric' && d.range);
c = await call('selection.count', { filters: { [numCol.name]: { between: numCol.range } } });
assert(c.reason === null && c.selected <= N && c.selected > 0, `${numCol.name} between its range ${numCol.range.map((v) => v.toFixed(2)).join('–')}: ${c.selected}`);
const catCol = desc.find((d) => d.kind === 'categorical' || d.kind === 'bool');
if (catCol) {
  const col = await call('plot.color', { column: catCol.name });
  takeBuffers(py);
  assert(col.categories.length === catCol.n_values, `${catCol.name}: ${catCol.n_values} values as plot.color`);
  const vals = catCol.kind === 'bool' ? [true] : [col.categories[0]];
  const want = col.counts[catCol.kind === 'bool' ? 1 : 0];
  c = await call('selection.count', { filters: { [catCol.name]: { isin: vals } } });
  assert(c.selected === want, `${catCol.name} isin ${JSON.stringify(vals)}: ${c.selected} = plot.color count ${want}`);
}

// "No cells left" on run changes nothing
const err = await fails('step.run', { step: 'filter_rows', params: { filters: { total_counts: { ge: 1e12 } } } });
assert(err && /No cells left/.test(err.message), `filter_rows refuses: ${err?.message}`);
assert((await call('dataset.summary')).n_obs === N, 'n_obs unchanged after the refusal');

// Keep the lasso
let r = await call('step.run', { step: 'filter_rows', params: { shape: lasso, n: appLasso } });
assert(r.entry.status === 'success' && r.summary.n_obs === appLasso, `Keep lasso → ${r.summary.n_obs} cells`);
// a mask on the kept cells: drop the first 10
const sid = (await call('selection.store', { indices: [...Array(10).keys()] })).id;
c = await call('selection.count', { mask: sid, drop: true });
assert(c.selected === 10 && c.kept === appLasso - 10, `mask ${sid}: drop 10`);
r = await call('step.run', { step: 'filter_rows', params: { mask: sid, n: 10, drop: true } });
assert(r.summary.n_obs === appLasso - 10, `Drop mask → ${r.summary.n_obs} cells`);
assert(await fails('selection.store', { indices: [1e9] }), 'selection.store rejects an out-of-range index');

// apply_label: new column, then a boolean column
const sid2 = (await call('selection.store', { indices: [0, 1, 2, 3, 4] })).id;
r = await call('step.run', { step: 'apply_label', params: { column: 'picked', label: 'yes', mask: sid2, n: 5 } });
assert(r.entry.status === 'success', 'apply_label into a new column');
const e2 = await fails('step.run', { step: 'apply_label', params: { column: 'total_counts', label: 'x', mask: sid2, n: 5 } });
assert(e2 && /labels go into categorical or boolean columns/.test(e2.message), `numeric column refused: ${e2?.message}`);

const hist = (await call('dataset.summary')).history ?? [];
const steps = (Array.isArray(hist) ? hist : []).map((h) => h.step ?? h).join(' → ');
console.log('history', steps);

// replay on the reopened file, the whole history: the lasso Keep (a shape replays from the data) and the mask entries
// (sclab dev51 embeds the mask bits in the entry: {id, n_obs, bits}; the source file has no uns selections)
const all = JSON.parse(await py.runPythonAsync('import json, sclab; json.dumps(sclab.read_step_history(sclab_web.rpc._session().adata), default=str)'));
const mEntry = all.find((e) => e.params?.mask);
assert(mEntry && typeof mEntry.params.mask === 'object' && mEntry.params.mask.bits && mEntry.params.mask.n_obs === appLasso, 'the mask entry embeds its bits and n_obs');
const nNow = (await call('dataset.summary')).n_obs;
await call('dataset.open', { path, name: basename(data) });
const rs = await call('session.replay', { entries: all });
assert(rs.n_obs === nNow, `replay of the whole history on the reopened file → ${rs.n_obs} cells (expected ${nNow})`);
// a mask made before a Drop is stale: a reason, not an error
c = await call('selection.count', { mask: sid });
assert(c.reason && /mask was made on/.test(c.reason), `stale mask reason: ${c.reason}`);
const code = await call('session.code');
const text = typeof code === 'string' ? code : JSON.stringify(code);
assert(/filter_rows|select|apply_label|picked/.test(text), 'generated code mentions the selection steps');

// ---------- range filters on embedding coordinates ----------
await call('dataset.open', { path, name: basename(data) });
for (const step of ['qc', 'preprocess', 'pca', 'neighbors']) await call('step.run', { step, params: {} });
{
  c = await call('selection.count', { filters: { 'obsm:X_2Dumap:0': { ge: 0 } } });
  assert(c.selected === 0 && /Embedding 'X_2Dumap' not found/.test(c.reason ?? ''), `before UMAP: ${c.reason}`);
}
const ru = await call('step.run', { step: 'umap', params: { n_components: 2 } });
assert(ru.entry.status === 'success' && ru.summary.obsm.some((o) => o.key === 'X_2Dumap' && o.width === 2), 'UMAP ran: obsm X_2Dumap, 2 wide');
const KEY = 'X_2Dumap';
const E0 = embedColumn(KEY, 0), E1 = embedColumn(KEY, 1);
assert(columnLabel(E0) === 'UMAP 1' && columnLabel(E1) === 'UMAP 2', 'the labels: UMAP 1, UMAP 2');
await call('plot.coords', { data_key: KEY, x: 0, y: 1 });
const { x: ux, y: uy } = takeBuffers(py);
const Nu = ux.length;
const ext = (a) => { let lo = Infinity, hi = -Infinity; for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; } return [lo, hi]; };
const q = (a, f) => Float32Array.from(a).sort()[Math.floor(f * (a.length - 1))];
const r0 = roundedRange(q(ux, 0.25), q(ux, 0.75), ext(ux));
const r1 = roundedRange(q(uy, 0.1), q(uy, 0.6), ext(uy));
const npCount = async (lo0, hi0, lo1, hi1) => Number(await py.runPythonAsync(`
import numpy as np
u = np.asarray(sclab_web.rpc._session().adata.obsm["X_2Dumap"])
m = np.ones(len(u), bool)
if ${lo0 === null ? 'False' : 'True'}: m &= (u[:, 0] >= ${lo0 ?? 0}) & (u[:, 0] <= ${hi0 ?? 1e30})
if ${lo1 === null ? 'False' : 'True'}: m &= (u[:, 1] >= ${lo1 ?? 0}) & (u[:, 1] <= ${hi1 ?? 1e30})
int(m.sum())
`));
const jsCount = (lo0, hi0, lo1, hi1) => { let k = 0; for (let i = 0; i < Nu; i++) if ((lo0 === null || (ux[i] >= lo0 && ux[i] <= hi0)) && (lo1 === null || (uy[i] >= lo1 && uy[i] <= hi1))) k++; return k; };
// one axis (an axis-margin drag): between on UMAP 1
const f1 = { [E0]: { between: r0 } };
const want1 = await npCount(r0[0], r0[1], null, null);
c = await call('selection.count', { filters: f1 });
assert(c.reason === null && c.selected === want1 && want1 > 0 && want1 < Nu, `UMAP 1 ${r0.join('–')}: sclab ${c.selected} = numpy ${want1} = app ${jsCount(r0[0], r0[1], null, null)}`);
assert(want1 === jsCount(r0[0], r0[1], null, null), 'the app\'s own count on plot.coords equals numpy');
// a 2D box: two ranges, with an obs filter ANDed
const f2 = { [E0]: { between: r0 }, [E1]: { between: r1 } };
const want2 = await npCount(r0[0], r0[1], r1[0], r1[1]);
c = await call('selection.count', { filters: f2 });
assert(c.selected === want2 && want2 === jsCount(r0[0], r0[1], r1[0], r1[1]), `box (two ranges): sclab ${c.selected} = numpy ${want2}`);
c = await call('selection.count', { filters: { [E0]: { ge: r0[0] }, [E1]: { le: r1[1] } } });
assert(c.reason === null && c.selected > 0, `ge and le: ${c.selected}`);
// the reasons
c = await call('selection.count', { filters: { 'obsm:X_umap:0': { ge: 0 } } });
assert(c.selected === 0 && /^Embedding 'X_umap' not found/.test(c.reason), `a missing embedding: ${c.reason}`);
c = await call('selection.count', { filters: { [embedColumn(KEY, 2)]: { ge: 0 } } });
assert(/dim 2 out of range/.test(c.reason ?? ''), `a missing dimension: ${c.reason}`);
c = await call('selection.count', { filters: { [E0]: { isin: [0] } } });
assert(/between, ge or le/.test(c.reason ?? ''), `an embedding takes no "is one of": ${c.reason}`);
// the slot's panel: columns with min and max
const SLOT = `sclab_workflow = 1
name = "Embedding box"

[[steps]]
step = "filter_rows"
id = "box"
label = "Keep a box"
defaults = { filters = { "${E0}" = { between = [${r0[0]}, ${r0[1]}] }, "${E1}" = { ge = ${r1[0]} } } }
`;
await call('workflow.set', { toml: SLOT });
const sp = await call('step.panel_state', { step: 'filter_rows', slot: 'box' });
const [s0, s1] = sp.columns;
const ux0 = ext(ux), uy0 = ext(uy);
assert(sp.reason === null && s0.column === E0 && s0.op === 'between' && JSON.stringify(s0.value) === JSON.stringify(r0) && Math.abs(s0.min - ux0[0]) < 1e-5 && Math.abs(s0.max - ux0[1]) < 1e-5, `slot panel: ${s0.column} ${s0.op} ${s0.value}, min ${s0.min} max ${s0.max}`);
assert(s1.op === 'ge' && s1.default === r1[0] && Math.abs(s1.min - uy0[0]) < 1e-5, `slot panel: ${s1.column} ${s1.op} ${s1.value}`);
assert(sp.selected === await npCount(r0[0], r0[1], r1[0], null), `slot count ${sp.count}: numpy ${sp.selected}`);
// Keep (the Select tab's Keep): through filter_rows with the filters
r = await call('step.run', { step: 'filter_rows', params: { filters: f2, n: want2 } });
assert(r.entry.status === 'success' && r.summary.n_obs === want2 && JSON.stringify(r.entry.params.filters) === JSON.stringify(f2), `Keep UMAP 1 and 2 ranges → ${r.summary.n_obs} cells = numpy ${want2}; the entry carries the filters`);
const kept = JSON.parse(await py.runPythonAsync('import json; json.dumps(list(map(str, sclab_web.rpc.S.adata.obs_names)))'));
const cd = await call('session.code');
const ctext = typeof cd === 'string' ? cd : (cd.code ?? JSON.stringify(cd));
assert(ctext.includes('obsm["X_2Dumap"]') && /between\(/.test(ctext), 'the generated code reads obsm["X_2Dumap"][:, 0] with between');
// replay on the reopened file: the whole history (…UMAP, Keep) gives the same cells
const hist2 = JSON.parse(await py.runPythonAsync('import json, sclab; json.dumps(sclab.read_step_history(sclab_web.rpc._session().adata), default=str)'));
await call('dataset.open', { path, name: basename(data) });
const rr = await call('session.replay', { entries: hist2 });
const kept2 = JSON.parse(await py.runPythonAsync('import json; json.dumps(list(map(str, sclab_web.rpc.S.adata.obs_names)))'));
assert(rr.n_obs === want2 && kept2.join() === kept.join(), `History replay on the reopened file → the same ${rr.n_obs} cells`);
// the slot before the embedding exists: sclab's reason (the app shows "Needs UMAP · run it first"), min / max null
await call('dataset.open', { path, name: basename(data), workflow: SLOT });
const sb = await call('step.panel_state', { step: 'filter_rows', slot: 'box' });
assert(/Embedding 'X_2Dumap' not found/.test(sb.reason ?? '') && sb.columns[0].min === null && sb.columns[0].max === null, `slot without the embedding: ${sb.reason}; min / max null`);
lap('RANGE FILTERS OK');

// ---------- a workflow's Keep / Drop slots ----------
const TOML = `sclab_workflow = 1
name = "Keep / Drop check"

[[steps]]
step = "filter_rows"
label = "Keep sample S1"
defaults = { filters = { sample = { not_in = ["S2"] } } }

[[steps]]
step = "qc"

[[steps]]
step = "filter_rows"
id = "drop_low"
label = "Drop low counts"
defaults = { filters = { total_counts = { le = 3000 } }, drop = true }
`;
await call('dataset.open', { path, name: basename(data) });
const sample = { ...(await call('plot.color', { column: 'sample' })), ...takeBuffers(py) };
const wf = await call('workflow.set', { toml: TOML });
const fr = wf.steps.find((st) => st.name === 'filter_rows');
assert(fr && fr.run_label === 'Keep' && fr.slots.map((sl) => sl.id).join() === 'filter_rows,drop_low', `steps.list: filter_rows with its slots (${fr?.slots.map((sl) => sl.label)})`);
const N0 = (await call('dataset.summary')).n_obs;
let kp = await call('step.panel_state', { step: 'filter_rows', slot: 'filter_rows' });
const notC = Array.from(sample.codes).filter((k) => sample.categories[k] !== 'S2').length;
assert(kp.reason === null && kp.selected === notC && kp.n_obs === N0 && kp.run_label === 'Keep', `Keep slot panel: ${kp.count}`);
const dp = await call('step.panel_state', { step: 'filter_rows', slot: 'drop_low' });
assert(dp.reason === "Column 'total_counts' not found: run the earlier steps first" && dp.run_label === 'Drop', `Drop slot before QC: ${dp.reason}`);
const refused = await fails('step.run', { step: 'filter_rows', params: {}, slot: 'drop_low' });
assert(refused?.type === 'ValueError' && (await call('dataset.summary')).history.length === 0, 'refused up front, nothing recorded');
const km = await call('plot.keep_mask', { slot: 'filter_rows' });
const { mask } = takeBuffers(py);
assert(mask instanceof Uint8Array && mask.length === N0 && countMask(mask) === notC && km.kept === notC, `Show on plot mask: ${km.kept} of ${mask.length} stay`);
r = await call('step.run', { step: 'filter_rows', params: {}, slot: 'filter_rows' });
assert(r.entry.slot === 'filter_rows' && r.entry.slot_label === 'Keep sample S1' && r.summary.n_obs === notC && r.entry.params.n === notC, `Keep slot ran → ${r.summary.n_obs} cells`);
await call('step.run', { step: 'qc', params: {} });
const n1 = (await call('dataset.summary')).n_obs;
const dp2 = await call('step.panel_state', { step: 'filter_rows', slot: 'drop_low' });
assert(dp2.reason === null && dp2.n_obs === n1 && dp2.kept === n1 - dp2.selected, `Drop slot after QC: ${dp2.count}`);
r = await call('step.run', { step: 'filter_rows', params: {}, slot: 'drop_low' });
assert(r.entry.slot === 'drop_low' && r.entry.params.drop === true && r.summary.n_obs === dp2.kept, `Drop slot ran → ${r.summary.n_obs} cells`);
const kdHist = r.summary.history;
assert(kdHist.map((h) => h.slot ?? '-').join() === 'filter_rows,-,drop_low' && kdHist[2].slot_label === 'Drop low counts', 'History: the slots and their labels');
const names = JSON.parse(await py.runPythonAsync('import json; json.dumps(list(map(str, sclab_web.rpc.S.adata.obs_names)))'));
await call('dataset.open', { path, name: basename(data), workflow: TOML });
const rk = await call('session.replay', { entries: kdHist });
const names2 = JSON.parse(await py.runPythonAsync('import json; json.dumps(list(map(str, sclab_web.rpc.S.adata.obs_names)))'));
assert(rk.n_obs === dp2.kept && names2.join() === names.join(), `replay on the reopened file → the same ${rk.n_obs} cells`);
lap('SELECT OK');
