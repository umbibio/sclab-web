// Node Pyodide check of the Genes plot tab's data (genes.by_group, genes.trend) on the real sclab (0.5.0.dev61 and later:
// sclab.tools.expression_by_group / expression_trend, which had never run in Pyodide): the rpc as the worker calls it
// (replies and buffers through MEMFS files), on the synthetic file after QC -> ... -> Leiden and a Guided Pseudotime on a
// selection (NaN for the cells outside it). Checks: the shapes the protocol promises; every number against numpy on the
// same cells (n, pct_expressing 0-100, zero_fraction, quartiles, Tukey and 5-95% whiskers, the violin integral = the
// expressing fraction); group order and palette keys as plot.color; the buffers (dtypes, lengths); a selection as filters,
// as a stored id and as the recorded embedded mask; n_dropped counting NaN and inf; the miss states; LOESS off under 50
// cells; the spline (roughness, a period) and sclab's refusals of a fit as a miss; the 2D histogram and the sample; no
// change to the dataset (uns, obs, History); the Code text run as Python; and the mock backend (src/lib/backend/mockGenes.ts)
// against the real answers, number for number (the spline's curve and band: close). Prints each call's time.
//   node scripts/check-genes.mjs <sclab-web root> <synthetic.h5ad>
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply, takeBuffers } from './pyfiles.mjs';

const [root, data] = process.argv.slice(2);
if (!root || !data) {
  console.error('usage: node scripts/check-genes.mjs <sclab-web root> <synthetic.h5ad>');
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
const near = (a, b, tol = 1e-9) => (a === b || (a == null && b == null) || (a != null && b != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b))));
const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
for (const f of readdirSync(join(root, 'src/py/sclab_web')).filter((f) => f.endsWith('.py')))
  py.FS.writeFile(`${dir}/${f}`, readFileSync(join(root, 'src/py/sclab_web', f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('sclab ' + py.runPython('sclab.__version__'));

const timings = [];
/** one rpc as the worker answers it: the reply's result with the arrays the call left merged in (as withBuffers) */
const call = async (method, params = {}, label = method) => {
  const t = performance.now();
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw Object.assign(new Error(`${method}: ${res.error.type}: ${res.error.message}`), { type: res.error.type });
  const out = { ...res.result, ...takeBuffers(py) };
  if (/^genes\./.test(method)) timings.push([label, (performance.now() - t) / 1000, res.result.seconds]);
  return out;
};
const fails = (method, params) => call(method, params).then(() => null, (e) => e);
const peek = (expr) => JSON.parse(py.runPython(`import json, numpy as np, pandas as pd, sclab_web.rpc as r\na = r.S.adata\njson.dumps(${expr}, default=str)`));

await call('packages.offer', { optional: manifest.optional });
await call('env.info');
py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
await call('dataset.open', { path, name: basename(data) });
for (const step of ['qc', 'preprocess', 'pca', 'neighbors', 'umap', 'cluster']) {
  const t = performance.now();
  assert((await call('step.run', { step, params: {} })).entry.status === 'success', `${step} (${((performance.now() - t) / 1000).toFixed(1)} s)`);
}
const N = (await call('dataset.summary')).n_obs;
// a pseudotime on a selection: NaN outside it (the cells without X of the along-a-number plot)
await py.runPythonAsync(`
import numpy as np, sclab_web.rpc as r
a = r.S.adata
P = a.obsm["X_pca"][:, :2]
c = np.median(P, axis=0)
ang = np.arctan2(P[:, 1] - c[1], P[:, 0] - c[0])
a.obsm["X_ring"] = np.column_stack([np.cos(ang), np.sin(ang)]) * (1 + 0.05 * np.random.default_rng(0).standard_normal((a.n_obs, 1)))`);
const med = peek('float(np.median(a.obs["total_counts"]))');
const polar = { use_rep: 'X_pca', guide: null, order_method: 'Auto', order_auto: 'Polar', order_rep: 'X_ring', order_dims: [0, 1], cells_key: null, start: 'As drawn' };
const tGp = performance.now();
const gp = await call('step.run', { step: 'guided_pseudotime', params: { ...polar, cells_selection: { filters: { total_counts: { ge: med } }, n: 0 }, key_added: 'pt' } });
assert(gp.entry.status === 'success', `Guided Pseudotime on total_counts >= median (${((performance.now() - tGp) / 1000).toFixed(1)} s)`);
const nPt = peek('int(np.isfinite(a.obs["pt"].to_numpy(dtype=float)).sum())');
lap(`${N} cells · ${nPt} with a pseudotime`);

// ---------------------------------------------------------------- what must not change
const snapshot = () =>
  peek(`{"uns": sorted(a.uns["sclab"].keys()), "sel": sorted((a.uns["sclab"].get("selections") or {}).keys()), "history": len(a.uns["sclab"]["history"]) if "history" in a.uns["sclab"] else 0,
         "obs": list(a.obs.columns), "layers": list(a.layers), "n": [a.n_obs, a.n_vars], "obs_hash": int(pd.util.hash_pandas_object(a.obs, index=True).sum() % 2**31)}`);
const before = await snapshot();
const hist0 = (await call('dataset.summary')).history.length;

// ---------------------------------------------------------------- the gene: spread across the clusters
// the gene whose mean differs most between the clusters (so the violins and the trend have something to show)
const gene = await py.runPythonAsync(`
import numpy as np, sclab_web.rpc as r
a = r.S.adata
L = a.layers["counts_normt_log1p"][:, :200].toarray()
codes = a.obs["leiden"].cat.codes.to_numpy()
cm = np.array([L[codes == k].mean(axis=0) for k in range(codes.max() + 1)])
str(a.var_names[int(np.argmax(cm.max(axis=0) - cm.min(axis=0)))])`);
const LAYER = 'counts_normt_log1p';
lap(`gene ${gene}, layer ${LAYER}`);
/** the gene's values in `layer` as the plot colors them (float32) */
const values = async (g, layer = null) => (await call('plot.color', { gene: g, layer })).values;
const leiden = await call('plot.color', { column: 'leiden' });
const batch = await call('plot.color', { column: 'batch' });

// ---------------------------------------------------------------- by a category
const bg = await call('genes.by_group', { gene, groupby: 'leiden', n_points: 2000 }, 'by_group leiden (2,000 points)');
assert(bg.state === 'ok' && bg.gene === gene && bg.groupby === 'leiden' && bg.layer === LAYER && bg.layer_label === LAYER && bg.cells === 'all', `by_group: state ok, default layer ${bg.layer}`);
assert(JSON.stringify(bg.categories) === JSON.stringify(leiden.categories), `categories as plot.color: ${bg.categories.join(' ')}`);
assert(bg.groups.every((g, i) => g.cat === bg.categories.indexOf(g.group) && (i === 0 || g.cat > bg.groups[i - 1].cat)), 'groups in category order, `cat` the palette index');
assert(bg.n === N && bg.n_cells === N && bg.n_dropped === 0, `n ${bg.n} of ${bg.n_cells}, n_dropped ${bg.n_dropped}`);
assert(bg.grid instanceof Float32Array && bg.grid.length === bg.n_grid && bg.density instanceof Float32Array && bg.density.length === bg.groups.length * bg.n_grid, `buffers grid ${bg.grid.length}, density ${bg.density.length} (float32)`);
assert(near(bg.grid[0], bg.value_range[0], 1e-6) && near(bg.grid[bg.n_grid - 1], bg.value_range[1], 1e-6), 'grid spans value_range');
assert(bg.points_group instanceof Uint16Array && bg.points_cell instanceof Uint32Array && bg.points_value instanceof Float32Array && bg.points_group.length === bg.points.n && bg.points.n <= 2000, `points ${bg.points.n} (<= 2,000, ${bg.points.per_group} per group): uint16 / uint32 / float32`);
{
  const x = Array.from(await values(gene));
  const codes = leiden.codes;
  let worst = 0;
  const per = new Map();
  for (const g of bg.groups) {
    const v = x.filter((_, i) => codes[i] === g.cat).sort((a, b) => a - b);
    const q = (p) => {
      const pos = p * (v.length - 1);
      const lo = Math.floor(pos);
      return v[lo] + ((v[Math.min(lo + 1, v.length - 1)] - v[lo]) * (pos - lo));
    };
    const expr = v.filter((a) => a > 0).length;
    const iqr = q(0.75) - q(0.25);
    const want = { n: v.length, n_expressing: expr, pct_expressing: (100 * expr) / v.length, zero_fraction: 1 - expr / v.length, median: q(0.5), q1: q(0.25), q3: q(0.75), p5: q(0.05), p95: q(0.95), mean: v.reduce((a, b) => a + b, 0) / v.length, whisker_low: v.find((a) => a >= q(0.25) - 1.5 * iqr), whisker_high: [...v].reverse().find((a) => a <= q(0.75) + 1.5 * iqr) };
    for (const k of Object.keys(want)) if (!near(g[k], want[k], 1e-9)) throw new Error(`FAILED: group ${g.group} ${k}: ${g[k]} vs numpy ${want[k]}`);
    worst = Math.max(worst, g.pct_expressing);
    // the violin integrates to the expressing fraction (trapezoid on the grid)
    const gi = bg.groups.indexOf(g);
    let area = 0;
    for (let j = 1; j < bg.n_grid; j++) area += ((bg.density[gi * bg.n_grid + j] + bg.density[gi * bg.n_grid + j - 1]) / 2) * (bg.grid[j] - bg.grid[j - 1]);
    if (!near(area, expr / v.length, 2e-4)) throw new Error(`FAILED: group ${g.group} violin area ${area} vs fraction expressing ${expr / v.length}`);
    per.set(g.group, g);
  }
  assert(true, `every group's n, pct_expressing (0-100), zero_fraction, quartiles, mean, Tukey and 5-95% whiskers equal numpy; every violin integrates to its expressing fraction (max ${worst.toFixed(1)}%)`);
  // sampled cells: valid positions, in their group, values as the cell's
  let okPts = true;
  for (let i = 0; i < bg.points.n; i++) {
    const c = bg.points_cell[i];
    if (codes[c] !== bg.groups[bg.points_group[i]].cat || Math.abs(bg.points_value[i] - x[c]) > 1e-6) okPts = false;
  }
  assert(okPts, 'every sampled point: its cell is in its group, its value is the cell\'s');
}
assert(bg.groups.every((g) => g.p5 <= g.median && g.median <= g.p95 && g.whisker_low <= g.q1 && g.q3 <= g.whisker_high), 'whiskers ordered: p5 <= median <= p95, Tukey low <= q1, q3 <= high');
const bgNo = await call('genes.by_group', { gene, groupby: 'leiden' }, 'by_group leiden');
assert(bgNo.points === null && !('points_group' in bgNo) && bgNo.density.length === bg.density.length, 'without n_points: no points, no points buffers');
assert(typeof bg.code === 'string' && bg.code.includes('expression_by_group') && typeof bg.seconds === 'number', 'code and seconds');

// the other layers and options
const bgX = await call('genes.by_group', { gene, groupby: 'leiden', layer: 'X' }, 'by_group leiden, layer X');
assert(bgX.layer === 'X' && bgX.layer_label !== 'X' && bgX.value_range[1] !== bg.value_range[1], `layer X: label '${bgX.layer_label}', range ${bgX.value_range.map((v) => v.toFixed(2))} (not the log1p range)`);
const bgC = await call('genes.by_group', { gene, groupby: 'batch', layer: 'counts', expr_threshold: 1 }, 'by_group batch, counts, threshold 1');
assert(bgC.layer === 'counts' && bgC.groups.length === 2 && bgC.expr_threshold === 1 && bgC.groups.every((g) => g.n_expressing <= g.n), `counts, threshold 1, groups ${bgC.groups.map((g) => g.group)}`);
assert(JSON.stringify(bgC.categories) === JSON.stringify(batch.categories), 'batch categories as plot.color');

// ---------------------------------------------------------------- selection: filters, a stored id, the embedded mask
const filt = { filters: { leiden: { isin: ['0', '1'] }, total_counts: { ge: med } } };
const nSel = peek(`int(((a.obs["leiden"].isin(["0","1"])) & (a.obs["total_counts"] >= ${med})).sum())`);
const bgS = await call('genes.by_group', { gene, groupby: 'batch', cells: 'selection', selection: filt }, 'by_group, filters selection');
assert(bgS.cells === 'selection' && bgS.n === nSel && bgS.n_cells === nSel && bgS.n_dropped === 0, `Cells = Selection (filters): ${bgS.n} = ${nSel} cells`);
assert(bgS.code.includes('mask = adata.obs["leiden"].isin(["0", "1"])') && bgS.code.includes('mask &= adata.obs["total_counts"] >='), 'its code holds the mask lines');
const bad = await fails('genes.by_group', { gene, groupby: 'batch', cells: 'selection', selection: { mask: 'sel999' } });
assert(bad && bad.type === 'KeyError' && /sel999/.test(bad.message), `a stale mask id raises: ${bad?.type}`);
const afterBad = await snapshot();
assert(JSON.stringify(afterBad.uns) === JSON.stringify(before.uns) && afterBad.sel.length === 0, `a stale mask id with no selection stored creates no uns["sclab"]["selections"] (${afterBad.uns.join(', ')})`);
const idx = peek(`np.flatnonzero((a.obs["leiden"].isin(["2","3"])).to_numpy()).tolist()`);
const stored = (await call('selection.store', { indices: idx })).id;
const bgM = await call('genes.by_group', { gene, groupby: 'batch', cells: 'selection', selection: { mask: stored } }, 'by_group, stored mask id');
assert(bgM.n === idx.length, `stored mask id ${stored}: ${bgM.n} = ${idx.length} cells`);
const embedded = peek(`__import__("sclab.dataset.processor._selection_code", fromlist=["x"]).embed_mask(a, "${stored}")`);
const bgE = await call('genes.by_group', { gene, groupby: 'batch', cells: 'selection', selection: { mask: embedded } }, 'by_group, embedded mask');
assert(bgE.n === idx.length && JSON.stringify(bgE.groups.map((g) => g.median)) === JSON.stringify(bgM.groups.map((g) => g.median)), 'the recorded embedded mask picks the same cells');
const badCol = await fails('genes.by_group', { gene, groupby: 'batch', cells: 'selection', selection: { filters: { nope: { ge: 1 } } } });
assert(badCol && badCol.type === 'KeyError', `a filter on a removed column raises: ${badCol?.message}`);
const noSel = await fails('genes.by_group', { gene, groupby: 'batch', cells: 'selection' });
assert(noSel && noSel.type === 'ValueError', `Cells = Selection without a selection: ${noSel?.message}`);
const none = await call('genes.by_group', { gene, groupby: 'batch', cells: 'selection', selection: { filters: { total_counts: { ge: 1e12 } } } });
assert(none.state === 'miss' && none.reason === 'no_cells' && none.n_cells === 0, 'a selection of 0 cells: miss no_cells');

// ---------------------------------------------------------------- miss states
const m1 = await call('genes.by_group', { gene: 'NOT_A_GENE', groupby: 'leiden' });
assert(m1.state === 'miss' && m1.reason === 'gene' && m1.message === 'NOT_A_GENE not in the data' && m1.hvg_only === false && m1.groupby === 'leiden', `gene missing: "${m1.message}"`);
const m2 = await call('genes.by_group', { gene, groupby: 'leiden', layer: 'nope' });
assert(m2.state === 'miss' && m2.reason === 'layer' && m2.message === "layer 'nope' missing", `layer missing: "${m2.message}"`);
const m3 = await call('genes.by_group', { gene, groupby: 'nope' });
assert(m3.state === 'miss' && m3.reason === 'column' && m3.message === "column 'nope' missing", `column missing: "${m3.message}"`);
const m4 = await call('genes.by_group', { gene, groupby: 'total_counts' });
assert(m4.state === 'miss' && m4.reason === 'not_categorical', `numeric groupby: "${m4.message}" · ${m4.why}`);
const m5 = await call('genes.trend', { gene, x_key: 'leiden' });
assert(m5.state === 'miss' && m5.reason === 'not_numeric' && m5.message === "'leiden' is not a number", `categorical X: "${m5.message}"`);
const m6 = await call('genes.trend', { gene, x_key: 'nope' });
assert(m6.state === 'miss' && m6.reason === 'column' && m6.x_key === 'nope', `X column missing: "${m6.message}"`);
const m7 = await call('genes.trend', { gene: 'NOT_A_GENE', x_key: 'total_counts' });
assert(m7.state === 'miss' && m7.reason === 'gene' && m7.x_key === 'total_counts', 'trend: gene missing');
// the data reduced to its HVGs: the hint
{
  await py.runPythonAsync(`
import sclab_web.rpc as r
a = r.S.adata
r._hv_backup = a.var["highly_variable"].copy()
a.var["highly_variable"] = True`);
  const mh = await call('genes.by_group', { gene: 'NOT_A_GENE', groupby: 'leiden' });
  await py.runPythonAsync('import sclab_web.rpc as r\nr.S.adata.var["highly_variable"] = r._hv_backup');
  assert(mh.hvg_only === true && /HVGs only/.test(mh.why), `all genes highly variable: hvg_only, "${mh.why}"`);
}

// ---------------------------------------------------------------- along a number
const tr = await call('genes.trend', { gene, x_key: 'total_counts', fit: 'loess', hist: [64, 40], n_points: 2000 }, 'trend total_counts (loess, hist, points)');
assert(tr.state === 'ok' && tr.n === N && tr.n_dropped === 0 && tr.n_cells === N && tr.binning === 'quantile', `trend: ${tr.n} cells, ${tr.bins.n.length} bins`);
assert(tr.bins.n.reduce((a, b) => a + b, 0) === tr.n && tr.bins.n.length === Object.values(tr.bins)[0].length, 'bins: counts sum to n; the columns line up');
assert(['left', 'right', 'center', 'n', 'mean', 'sd', 'sem', 'q1', 'median', 'q3', 'pct_expressing'].every((k) => Array.isArray(tr.bins[k])), 'bins: left right center n mean sd sem q1 median q3 pct_expressing');
assert(tr.bins.pct_expressing.every((p) => p >= 0 && p <= 100), 'pct_expressing is 0-100');
assert(tr.fit && ['x', 'y', 'lo', 'hi'].every((k) => tr.fit[k].length === 100) && tr.fit.lo.every((l, i) => l <= tr.fit.y[i] && tr.fit.y[i] <= tr.fit.hi[i]), 'fit: x y lo hi on 100 points, lo <= y <= hi');
assert(tr.fit_note === null && tr.points.n === 2000 && tr.points_x instanceof Float32Array && tr.points_x.length === 2000 && tr.points_y.length === 2000, 'points: 2,000, float32');
assert(tr.hist.nx === 64 && tr.hist.ny === 40 && tr.hist_counts instanceof Uint32Array && tr.hist_counts.length === 64 * 40 && tr.hist_counts.reduce((a, b) => a + b, 0) === tr.n && tr.hist_counts.reduce((a, b) => Math.max(a, b), 0) === tr.hist.max, `hist_counts 64 x 40 (uint32) sums to n, max ${tr.hist.max}`);
assert(tr.hist.x_edges.length === 65 && tr.hist.y_edges.length === 41 && tr.hist.x_log === false, 'hist edges');
{
  const x = peek('a.obs["total_counts"].astype(float).tolist()');
  const xs = Array.from(await values(gene));
  const sumXY = tr.hist_counts; // totals by x column
  let ok = true;
  for (let i = 0; i < 64; i++) {
    let want = 0;
    for (let c = 0; c < N; c++) if (x[c] >= tr.hist.x_edges[i] && (x[c] < tr.hist.x_edges[i + 1] || (i === 63 && x[c] <= tr.hist.x_edges[64]))) want++;
    let got = 0;
    for (let j = 0; j < 40; j++) got += sumXY[i * 40 + j];
    if (got !== want) ok = false;
  }
  assert(ok, 'hist_counts[i * ny + j]: the x bin sums equal the cells per x bin');
  const pts = new Set();
  let okPts = true;
  const byX = new Map();
  for (let c = 0; c < N; c++) byX.set(x[c] + ':' + xs[c], true);
  for (let i = 0; i < tr.points.n; i++) if (!byX.has(tr.points_x[i] + ':' + tr.points_y[i])) okPts = false;
  assert(okPts && pts.size === 0, 'every sampled point is a cell (x, y)');
}
const trLog = await call('genes.trend', { gene, x_key: 'total_counts', binning: 'width', bins: 10, hist: [32, 16], x_log: true, n_points: 0 }, 'trend width bins, log x');
assert(trLog.binning === 'width' && trLog.bins.n.length <= 10 && trLog.hist.x_log === true && Math.abs(trLog.hist.x_edges[2] / trLog.hist.x_edges[1] - trLog.hist.x_edges[1] / trLog.hist.x_edges[0]) < 1e-9 && trLog.points === null && !('points_x' in trLog), 'x_log: geometric edges; n_points 0: no points; width binning');
const trNo = await call('genes.trend', { gene, x_key: 'total_counts', hist: null, n_points: 0 }, 'trend bins only');
assert(trNo.fit === null && trNo.fit_note === null && trNo.hist === null && !('hist_counts' in trNo), 'no fit asked: fit null, no note, no histogram');
// X with NaN and inf: n_dropped counts both
await py.runPythonAsync(`
import numpy as np, sclab_web.rpc as r
a = r.S.adata
x = a.obs["total_counts"].to_numpy(dtype=float).copy()
x[::7] = np.nan
x[1] = np.inf
a.obs["x_nan"] = x
a.obs["x_nan"] = a.obs["x_nan"].astype(float)`);
const nBad = peek('int((~np.isfinite(a.obs["x_nan"].to_numpy(dtype=float))).sum())');
const trN = await call('genes.trend', { gene, x_key: 'x_nan', fit: 'loess' }, 'trend, X with NaN and inf');
assert(trN.n_dropped === nBad && trN.n === N - nBad && trN.n_cells === N, `n_dropped ${trN.n_dropped} = NaN + inf cells (${nBad}); n ${trN.n}`);
const trPt = await call('genes.trend', { gene, x_key: 'pt', fit: 'loess', hist: [48, 32] }, 'trend along pseudotime');
assert(trPt.n === nPt && trPt.n_dropped === N - nPt && trPt.fit && !trPt.fit.y.some((v) => v == null), `pseudotime: ${trPt.n} cells, ${trPt.n_dropped} without it, fit`);
const trAll = await fails('genes.trend', { gene, x_key: 'x_nan', cells: 'selection', selection: { filters: { x_nan: { ge: 1e12 } } } });
const trNone = await call('genes.trend', { gene, x_key: 'x_nan', cells: 'selection', selection: { filters: { total_counts: { ge: 1e12 } } } });
assert(!trAll && trNone.state === 'miss' && trNone.reason === 'no_cells', 'a selection of 0 cells: miss no_cells');
await py.runPythonAsync('import numpy as np, sclab_web.rpc as r\nr.S.adata.obs["all_nan"] = np.full(r.S.adata.n_obs, np.nan)');
const trAllNan = await call('genes.trend', { gene, x_key: 'all_nan' });
assert(trAllNan.state === 'miss' && trAllNan.reason === 'no_cells' && trAllNan.n_dropped === N && /without all_nan/.test(trAllNan.why), `every X NaN: "${trAllNan.why}"`);
// under 50 cells: the fit is off
let few;
{
  // 30 cells (the lowest total_counts) as a stored mask
  const idx30 = peek('np.argsort(a.obs["total_counts"].to_numpy())[:30].tolist()');
  const id30 = (await call('selection.store', { indices: idx30 })).id;
  few = { mask: id30 };
}
const trFew = await call('genes.trend', { gene, x_key: 'total_counts', cells: 'selection', selection: few, fit: 'loess', hist: [8, 8] }, 'trend, 30 cells (no fit)');
assert(trFew.n === 30 && trFew.fit === null && trFew.fit_note === 'Fit needs 50+ cells' && trFew.bins.n.reduce((a, b) => a + b, 0) === 30, 'under 50 cells: fit null, fit_note "Fit needs 50+ cells", bins still given');
const trFew2 = await call('genes.trend', { gene, x_key: 'total_counts', cells: 'selection', selection: few, fit: null });
assert(trFew2.fit_note === null, 'no fit asked: no note');
const trSel = await call('genes.trend', { gene, x_key: 'total_counts', cells: 'selection', selection: filt, fit: 'loess' }, 'trend, filters selection');
assert(trSel.n === nSel && trSel.cells === 'selection' && trSel.fit, `trend on the selection: ${trSel.n} cells`);
// the spline (sclab 0.5.0.dev61): open and periodic along the pseudotime; sclab's refusals as a miss
const trSp = await call('genes.trend', { gene, x_key: 'pt', fit: 'spline', hist: [48, 32] }, 'trend along pseudotime (spline)');
{
  const f = trSp.fit;
  assert(trSp.state === 'ok' && trSp.period === null && ['x', 'y', 'lo', 'hi'].every((k) => f[k].length === 100 && f[k].every(Number.isFinite)) && f.lo.every((l, i) => l <= f.y[i] && f.y[i] <= f.hi[i]), 'spline: x y lo hi on 100 points, finite, lo <= y <= hi');
  assert(f.roughness === 1 && f.grid_size >= 4 && near(f.lam, 1 / f.grid_size / 10, 1e-12), `spline: roughness 1, grid_size ${f.grid_size}, lam = 1 / grid_size / 10`);
  assert(trSp.code.includes('fit="spline", roughness=1.0, seed=0'), 'spline: the code names it');
}
const trSp3 = await call('genes.trend', { gene, x_key: 'pt', fit: 'spline', roughness: 3, hist: null, n_points: 0 }, 'trend along pseudotime (spline, roughness 3)');
assert(trSp3.fit.roughness === 3 && near(trSp3.fit.lam, trSp.fit.lam / 100, 1e-12), 'roughness 3: lam 100 times smaller');
const ptMax = peek('float(np.nanmax(a.obs["pt"].to_numpy(dtype=float)))');
const trSpP = await call('genes.trend', { gene, x_key: 'pt', fit: 'spline', period: 1, hist: [48, 32] }, 'trend along pseudotime (spline, period 1)');
assert(trSpP.state === 'ok' && trSpP.period === 1 && trSpP.x_range.join() === '0,1' && trSpP.fit.x[0] === 0 && trSpP.fit.x[99] === 1 && trSpP.hist.x_edges[0] === 0 && trSpP.hist.x_edges[48] === 1, `period 1 (pt max ${ptMax.toFixed(3)}): fit, histogram and x_range over [0, 1]`);
assert(near(trSpP.fit.y[0], trSpP.fit.y[99], 1e-6) && trSpP.bins.left[0] === 0 && trSpP.bins.right.at(-1) === 1 && trSpP.code.includes('period=1.0'), 'period: the curve closes (y(0) = y(1)); the bins reach 0 and 1; the code');
const trLoP = await call('genes.trend', { gene, x_key: 'pt', fit: 'loess', period: 1 });
assert(trLoP.state === 'miss' && trLoP.reason === 'fit' && trLoP.message === 'LOESS is not periodic' && trLoP.x_key === 'pt', `LOESS with a period: miss fit, "${trLoP.message}" · ${trLoP.why}`);

// ---------------------------------------------------------------- the dataset is as it was
const after = await snapshot();
assert(JSON.stringify(after.uns.filter((k) => k !== 'selections')) === JSON.stringify(before.uns), `uns["sclab"] as before, plus the selections this check stored (${after.uns.join(', ')})`);
assert((await call('dataset.summary')).history.length === hist0 && JSON.stringify(after.layers) === JSON.stringify(before.layers) && after.n.join() === before.n.join(), 'no History entry; layers and shape unchanged');
await py.runPythonAsync('import sclab_web.rpc as r\nr.S.adata.obs.drop(columns=["x_nan", "all_nan"], inplace=True)');
const afterObs = await snapshot();
assert(JSON.stringify(afterObs.obs) === JSON.stringify(before.obs) && afterObs.obs_hash === before.obs_hash, 'obs: the columns and every value as before (the check\'s own are dropped)');

// ---------------------------------------------------------------- the Code text is Python that gives the same numbers
{
  const run = (code, answer) =>
    peek(`(lambda ns: (exec(${JSON.stringify(code)}.replace("import plotly.graph_objects as go\\n", "").split("fig = go.Figure()")[0], {"adata": a, "np": np, "__builtins__": __builtins__}, ns), ${answer})[1])({})`);
  const viaCode = run(bg.code, 'ns["s"]["groups"][0]["median"]');
  assert(near(viaCode, bg.groups[0].median, 1e-9), `the by_group Code view runs: first group's median ${viaCode}`);
  const viaSel = run(bgS.code, '[g["n"] for g in ns["s"]["groups"]]');
  assert(JSON.stringify(viaSel) === JSON.stringify(bgS.groups.map((g) => g.n)), 'the by_group Code view with a selection runs: group sizes match');
  const viaTrend = run(trSel.code, '[ns["s"]["n"], len(ns["s"]["fit"]["x"]), float(ns["s"]["bins"]["mean"].iloc[0])]');
  assert(viaTrend[0] === trSel.n && viaTrend[1] === 100 && near(viaTrend[2], trSel.bins.mean[0], 1e-9), 'the trend Code view with a selection and a fit runs: n, fit, first bin mean');
  const viaSpline = run(trSpP.code, '[ns["s"]["fit"]["y"][0], ns["s"]["fit"]["grid_size"]]');
  assert(near(viaSpline[0], trSpP.fit.y[0], 1e-9) && viaSpline[1] === trSpP.fit.grid_size, 'the periodic spline\'s Code view runs: the same curve');
  const syntax = peek(`[bool(__import__("ast").parse(c)) for c in ${JSON.stringify([bg.code, tr.code, trNo.code, bgS.code, trSel.code, trSp.code, trSpP.code])}]`);
  assert(syntax.every(Boolean), 'every Code view parses as Python');
}

// ---------------------------------------------------------------- the mock backend, number for number
const { genesByGroup, genesTrend } = await import(pathToFileURL(join(root, 'src/lib/backend/mockGenes.ts')).href);
const flat = (o, path = '', out = {}) => {
  if (o && typeof o === 'object' && !ArrayBuffer.isView(o)) for (const [k, v] of Object.entries(o)) flat(v, `${path}.${k}`, out);
  else out[path] = o;
  return out;
};
const mismatch = (got, want, what, tol = 1e-6) => {
  const g = flat(got);
  const w = flat(want);
  const bad = [];
  for (const k of new Set([...Object.keys(g), ...Object.keys(w)])) {
    if (/\.(seconds)$/.test(k)) continue;
    if (/\.points_(group|cell|value|x|y)$/.test(k)) continue; // samples: another generator; sizes below
    const a = g[k];
    const b = w[k];
    if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
      if (!a || !b || a.length !== b.length || a.constructor !== b.constructor || Array.prototype.some.call(a, (v, i) => !near(v, b[i], tol))) bad.push(`${k} (buffer)`);
    } else if (typeof a === 'number' && typeof b === 'number') {
      if (!near(a, b, tol)) bad.push(`${k}: mock ${a} real ${b}`);
    } else if (a !== b) bad.push(`${k}: mock ${JSON.stringify(a)?.slice(0, 80)} real ${JSON.stringify(b)?.slice(0, 80)}`);
  }
  const sizes = ['points_group', 'points_cell', 'points_value', 'points_x', 'points_y'].filter((k) => (got[k]?.length ?? -1) !== (want[k]?.length ?? -1));
  if (sizes.length) bad.push(`sample sizes: ${sizes}`);
  assert(bad.length === 0, `mock = real: ${what}${bad.length ? `: ${bad.length} differ\n  ${bad.slice(0, 8).join('\n  ')}` : ''}`);
};
const geneX = Float64Array.from(await values(gene));
const xTotal = Float64Array.from(peek('a.obs["total_counts"].astype(float).tolist()'));
const xPt = Float64Array.from(peek('[None if np.isnan(v) else v for v in a.obs["pt"].to_numpy(dtype=float).tolist()]'), (v) => v ?? NaN);
const maskOf = (sel) => Uint8Array.from(peek(`r.__dict__["_genes_cells"](a, "selection", ${JSON.stringify(sel)}).astype(int).tolist()`));
const gx = { gene, layer: LAYER, layerLabel: LAYER, values: geneX };
const mockGroup = (extra) => genesByGroup({ ...gx, groupby: 'leiden', codes: Int32Array.from(leiden.codes, (c) => (c === leiden.na_code ? -1 : c)), categories: leiden.categories, keep: null, ...extra });
const withoutCode = (o) => ({ ...o, code: undefined });
mismatch(withoutCode(mockGroup({ nPoints: 2000 })), withoutCode(bg), 'by_group leiden with points', 1e-5);
{
  const m = mockGroup({ nPoints: 2000 });
  assert(m.code === bg.code, 'by_group: the Code view text is identical');
}
mismatch(withoutCode(mockGroup({})), withoutCode(bgNo), 'by_group leiden without points', 1e-5);
mismatch(
  withoutCode(genesByGroup({ ...gx, groupby: 'batch', codes: Int32Array.from(batch.codes, (c) => (c === batch.na_code ? -1 : c)), categories: batch.categories, keep: maskOf(filt), selection: filt })),
  withoutCode(bgS),
  'by_group batch on a filters selection',
  1e-5,
);
{
  const m = genesByGroup({ ...gx, groupby: 'batch', codes: Int32Array.from(batch.codes, (c) => (c === batch.na_code ? -1 : c)), categories: batch.categories, keep: maskOf(filt), selection: filt });
  assert(m.code === bgS.code, 'by_group with a selection: the Code view text is identical');
}
const trBase = { ...gx, xKey: 'total_counts', x: xTotal, keep: null };
mismatch(withoutCode(genesTrend({ ...trBase, fit: 'loess', hist: [64, 40], nPoints: 2000 })), withoutCode(tr), 'trend total_counts, loess, hist, points', 1e-6);
assert(genesTrend({ ...trBase, fit: 'loess', hist: [64, 40], nPoints: 2000 }).code === tr.code, 'trend: the Code view text is identical');
mismatch(withoutCode(genesTrend({ ...trBase, binning: 'width', bins: 10, hist: [32, 16], xLog: true, nPoints: 0 })), withoutCode(trLog), 'trend width bins, log x', 1e-6);
mismatch(withoutCode(genesTrend({ ...trBase, x: xPt, xKey: 'pt', fit: 'loess', hist: [48, 32], nPoints: 2000 })), withoutCode(trPt), 'trend along pseudotime (NaN x)', 1e-6);
{
  // 30 cells: a stored mask the mock reads as an array
  const keep30 = maskOf(few);
  const m = genesTrend({ ...trBase, keep: keep30, selection: few, fit: 'loess', hist: [8, 8], nPoints: 2000 });
  mismatch(withoutCode(m), withoutCode(trFew), 'trend on 30 cells (fit off, note)', 1e-6);
  mismatch(withoutCode(genesTrend({ ...trBase, keep: maskOf(filt), selection: filt, fit: 'loess', nPoints: 2000, hist: null })), withoutCode(trSel), 'trend on a filters selection', 1e-6);
}
// the spline: a stand-in in the mock (a discrete smoothing of the same window means, the band through it): everything
// but the fit's curve and band number for number; those close (curve within 1% of the y range, band width within 15%)
for (const [opts, real, what] of [
  [{ fit: 'spline', hist: [48, 32] }, trSp, 'spline'],
  [{ fit: 'spline', roughness: 3, hist: null, nPoints: 0 }, trSp3, 'spline, roughness 3'],
  [{ fit: 'spline', period: 1, hist: [48, 32] }, trSpP, 'spline, period 1'],
]) {
  const m = genesTrend({ ...trBase, x: xPt, xKey: 'pt', nPoints: 2000, ...opts });
  const curve = (o) => ({ ...o, code: undefined, fit: { ...o.fit, y: undefined, lo: undefined, hi: undefined } });
  mismatch(curve(m), curve(real), `trend along pseudotime, ${what} (all but the curve and band)`, 1e-6);
  assert(m.code === real.code, `${what}: the Code view text is identical`);
  const span = real.y_range[1] - real.y_range[0];
  let dy = 0;
  let wm = 0;
  let wr = 0;
  for (let i = 0; i < 100; i++) {
    dy = Math.max(dy, Math.abs(m.fit.y[i] - real.fit.y[i]));
    wm += m.fit.hi[i] - m.fit.lo[i];
    wr += real.fit.hi[i] - real.fit.lo[i];
  }
  assert(dy <= 0.01 * span && Math.abs(wm / wr - 1) <= 0.15, `mock ~ real: ${what}: curve within ${(dy / span * 100).toFixed(3)}% of the y range, band width ${(wm / wr).toFixed(3)} of the real one`);
}
mismatch(genesTrend({ ...trBase, x: xPt, xKey: 'pt', fit: 'loess', period: 1 }), trLoP, 'LOESS with a period (miss)');

// a numeric column with two distinct values, and one with a single value (sclab 0.5.0.dev60: the LOESS widens its window to
// two distinct x, linear between the two level means, the mean with a z * sd / sqrt(n) band for one x): a fully finite fit,
// no RuntimeWarning (an "error" filter turns one into a failed call)
await py.runPythonAsync('import numpy as np, warnings, sclab_web.rpc as r\nr.S.adata.obs["x_tied"] = np.repeat([1.0, 2.0], r.S.adata.n_obs // 2)\nr.S.adata.obs["x_one"] = 3.0\nwarnings.filterwarnings("error", category=RuntimeWarning)');
const finiteFit = (t) => t.fit && ['x', 'y', 'lo', 'hi'].every((k) => t.fit[k].length === 100 && t.fit[k].every((v) => typeof v === 'number' && Number.isFinite(v)));
const trTie = await call('genes.trend', { gene, x_key: 'x_tied', fit: 'loess', bins: 2, hist: null, n_points: 0 }, 'trend, X with 2 distinct values');
assert(trTie.state === 'ok' && finiteFit(trTie) && trTie.bins.n.length === 2, 'two-level X: a fully finite fit (x, y, lo, hi: 100 numbers each, no null), 2 bins, no RuntimeWarning');
const trOne = await call('genes.trend', { gene, x_key: 'x_one', fit: 'loess', bins: 2, hist: null, n_points: 0 }, 'trend, X with a single value');
assert(trOne.state === 'ok' && finiteFit(trOne) && trOne.fit.y.every((v) => v === trOne.fit.y[0]) && trOne.fit.lo[0] < trOne.fit.y[0] && trOne.fit.y[0] < trOne.fit.hi[0], 'single-value X: a finite fit, constant (the mean), with a band around it, no RuntimeWarning');
const trCont = await call('genes.trend', { gene, x_key: 'total_counts', fit: 'loess', hist: null, n_points: 0 }, 'trend, continuous X (no warning)');
assert(finiteFit(trCont), 'continuous X: finite fit, no RuntimeWarning');
const trTieSp = await call('genes.trend', { gene, x_key: 'x_tied', fit: 'spline', bins: 2, hist: null, n_points: 0 });
assert(trTieSp.state === 'ok' && trTieSp.fit === null && /^No spline fit/.test(trTieSp.fit_note) && /LOESS/.test(trTieSp.fit_note) && trTieSp.bins.n.length === 2, `two-level X with the spline: bins stay, fit null, note "${trTieSp.fit_note}"`);
await py.runPythonAsync('import warnings\nwarnings.filters.pop(0)');
mismatch(withoutCode(genesTrend({ ...gx, xKey: 'x_tied', x: Float64Array.from(peek('a.obs["x_tied"].tolist()')), keep: null, bins: 2, fit: 'loess', hist: null, nPoints: 0 })), withoutCode(trTie), 'trend with tied X', 1e-6);
mismatch(genesTrend({ ...gx, xKey: 'x_tied', x: Float64Array.from(peek('a.obs["x_tied"].tolist()')), keep: null, bins: 2, fit: 'spline', hist: null, nPoints: 0 }), trTieSp, 'spline on tied X (bins, no fit, note)');
mismatch(withoutCode(genesTrend({ ...gx, xKey: 'x_one', x: Float64Array.from(peek('a.obs["x_one"].tolist()')), keep: null, bins: 2, fit: 'loess', hist: null, nPoints: 0 })), withoutCode(trOne), 'trend with a single-value X', 1e-6);
await py.runPythonAsync('import sclab_web.rpc as r\nr.S.adata.obs.drop(columns=["x_tied", "x_one"], inplace=True)');

console.log('\ncalls on', N, 'cells (wall s, rpc s)');
for (const [label, wall, rpc] of timings) if (rpc != null) console.log(`  ${wall.toFixed(3).padStart(7)}  ${String(rpc).padStart(6)}  ${label}`);
lap('done');
