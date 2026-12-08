// Guided Pseudotime · Cells from selection (src/lib/state/gpSelection.ts, pseudotime's Source and snapshots) in node:
// Vite bundles them with the Svelte plugin (runes compile). First the pure helpers: a snapshot from a selection and
// from a recorded param, "Selection changed", the reasons (0 cells, a removed column, none taken), the params sent,
// which subset sclab's reason is about, the History text. Then the flows against the mock backend: Source
// Selection without a snapshot, Use current selection (as code, as mask: stored first), the header count, the previews'
// signature, Selection changed and Update, the plot's greying, a run and its History row, back to Category (None sent,
// the category back), Principal curve's fit subset (its reason, sent only for Principal curve).
//
//   node scripts/test-gp-selection.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gp-selection-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/gp-selection.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { G, pseudotime, selection, dataset, runtime, steps, toasts, ui, plots, openPending, historyRows, rowParams } = S;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};
const basisName = (b) => ({ X_umap: 'UMAP', X_pca: 'PCA' })[b] ?? b.replace(/^X_/, '');

// ================================================================ pure helpers
const lasso = { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: [[0, 0], [1, 0], [1, 1]] };
const mk = (filters, shapes, bits) => {
  const mask = Uint8Array.from(bits);
  return { key: 'd|6', total: mask.length, mask, count: mask.reduce((a, b) => a + b, 0), shapes, range: null, filters };
};
const tc = (ge) => ({ column: 'total_counts', filter: { ge }, text: `total_counts ≥ ${ge}` });
const shapeOf = (shape, op = 'set') => ({ op, shape, on: 'UMAP', exact: true });
const sel1 = mk([tc(500)], [shapeOf(lasso)], [1, 1, 0, 1, 0, 0]);
const fp1 = S.toFilterParams(sel1);
const p1 = G.paramOf({ filters: fp1.filters, shape: fp1.shape }, sel1.count);
eq(p1, { filters: { total_counts: { ge: 500 } }, shape: lasso, n: 3 }, 'param: filters, shape and n, as filter_rows takes them');
const s1 = G.snapOf(sel1, p1, S.summaryOf(sel1));
eq([s1.n, s1.mode, s1.cols, G.snapText(s1)], [3, 'code', ['total_counts'], '3\u00a0cells · total_counts ≥ 500 · lasso on UMAP'], 'snapshot as code: count, mode, columns, card text');
eq([G.snapChanged(s1, sel1), G.snapChanged(s1, mk([tc(500)], [shapeOf(lasso)], [1, 1, 0, 1, 0, 0])), G.snapChanged(s1, null)], [false, false, false], 'not changed: the same selection, or none');
eq(G.snapChanged(s1, mk([tc(600)], [shapeOf(lasso)], [1, 0, 0, 1, 0, 0])), true, 'changed: another bound');
eq(G.snapChanged(s1, mk([tc(500)], [], [1, 1, 1, 1, 0, 0])), true, 'changed: the shape removed');
// as mask: two shapes
const box = { type: 'box', basis: 'X_umap', dims: [0, 1], x: [0, 1], y: [0, 1] };
const sel2 = mk([], [shapeOf(lasso), shapeOf(box, 'add')], [1, 0, 1, 0, 1, 0]);
eq('mask' in S.toFilterParams(sel2), true, 'two shapes: as mask');
const s2 = G.snapOf(sel2, G.paramOf({ mask: 'sel3' }, sel2.count), S.summaryOf(sel2));
eq([s2.mode, s2.param, G.snapText(s2), s2.cols], ['mask', { mask: 'sel3', n: 3 }, '3\u00a0cells · 2 shapes on UMAP', []], 'snapshot as mask: the stored id');
eq(G.snapChanged(s2, mk([], [shapeOf(lasso), shapeOf(box, 'add')], [1, 0, 1, 0, 1, 0])), false, 'mask: the same cells, not changed');
eq(G.snapChanged(s2, mk([], [shapeOf(lasso), shapeOf(box, 'add')], [1, 0, 1, 0, 1, 1])), true, 'mask: other cells, changed');
// columns: a shape on obs axes reads its columns
eq(G.colsOf({ filters: { leiden: { isin: ['1'] } }, shape: { type: 'box', dims: ['total_counts', 'n_genes'], x: [0, 1], y: [0, 1] } }), ['leiden', 'total_counts', 'n_genes'], 'columns: filters and an obs-axes shape');
// reasons
eq(G.snapReason({ ...s1, n: 0 }, ['total_counts']), 'Snapshot has 0\u00a0cells', 'reason: 0\u00a0cells');
eq(G.snapReason(s1, ['n_genes']), 'Selection uses a removed column', 'reason: a removed column');
eq(G.snapReason(s1, ['total_counts', 'n_genes']), '', 'no reason');
eq([G.subsetReason('cells', null, []), G.subsetReason('order_fit', null, [])], ['No cells selected', 'Fit subset needs a selection snapshot'], 'Selection without a snapshot');
// params sent
const cat = { src: 'category', snap: s1 };
const sel = { src: 'selection', snap: s1 };
eq(G.selValues({ cells: cat, fit: cat, principal: true }), { cells_selection: null, order_fit_selection: null }, 'Category: None for both');
eq(G.selValues({ cells: sel, fit: sel, principal: true }), { cells_selection: p1, order_fit_selection: p1 }, 'Selection: the snapshots');
eq(G.selValues({ cells: sel, fit: sel, principal: false }).order_fit_selection, null, 'fit subset: Principal curve only');
eq(G.selValues({ cells: { src: 'selection', snap: null }, fit: cat, principal: true }).cells_selection, null, 'Selection without a snapshot: None');
// whose reason
const pm = { mask: 'sel3', n: 3 };
eq(G.selReasonOwner("column 'total_counts' not in adata.obs", p1, null), 'cells', 'missing column of Cells');
eq(G.selReasonOwner("column 'total_counts' not in adata.obs", null, p1), 'order_fit', 'missing column of the fit subset');
eq(G.selReasonOwner("selection 'sel3' not in adata.uns['sclab']['selections']", p1, pm), 'order_fit', 'stored selection gone: the fit subset');
eq(G.selReasonOwner('mask was made on 3000 cells, data has 2500', pm, pm), 'cells', 'stale mask: Cells first');
eq(G.selReasonOwner('Polar uses 2 components', p1, p1), '', 'other reasons: neither');
// a recorded param (sclab's value): count, words, columns; as code it compares to the selection
const r1 = G.snapFromParam(p1, basisName);
eq([r1.n, r1.mode, r1.summary, r1.cols, r1.cells, G.snapChanged(r1, sel1)], [3, 'code', 'total_counts ≥ 500 + lasso on UMAP', ['total_counts'], null, false], 'snapshot from a recorded param (as code)');
const emb = { mask: { id: 'sel3', n_obs: 3000, bits: 'AA==' }, n: 4305 };
const r2 = G.snapFromParam(emb, basisName);
eq([r2.mode, G.snapText(r2), G.snapChanged(r2, sel2)], ['mask', '4,305\u00a0cells · cell mask', false], 'snapshot from an embedded mask: no identity');
eq([G.snapFromParam(null, basisName), G.snapFromParam({ filters: {} }, basisName), G.isActive({ mask: 'x' }), G.isActive({})], [null, null, true, false], 'inactive params');
// History text
const rec = { cells_key: null, cells_values: [], cells_selection: p1, order_method: 'Auto', order_fit_key: null, order_fit_values: [], order_fit_selection: emb, key_added: 'pt' };
eq(G.gpHistoryParams(rec, basisName), { cells_selection: 'total_counts ≥ 500 + lasso on UMAP', order_method: 'Auto', order_fit_selection: 'cell mask · 4,305\u00a0cells', key_added: 'pt' }, 'History params: words, category keys left out');
eq(rowParams('Guided Pseudotime', rec), 'cells_selection=total_counts ≥ 500 + lasso on UMAP, order_method=Auto, order_fit_selection=cell mask · 4,305\u00a0cells, key_added=pt', 'History row text');
eq(G.gpHistoryParams({ cells_key: 'leiden', cells_values: ['1'], cells_selection: p1 }, basisName), { cells_key: 'leiden', cells_values: ['1'], cells_selection: 'total_counts ≥ 500 + lasso on UMAP' }, 'with a category too (intersection): the category stays');
eq([G.gpHistoryParams({ cells_key: null }, basisName), rowParams('Guided Pseudotime', { cells_key: null })], [null, 'cells_key=None'], 'no selection: as before');

// ================================================================ flows (mock backend)
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  console.log('DEBUG', JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text)));
  throw new Error(`timed out: ${what}`);
};
const calls = [];
const realCall = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = (method, params, opts) => (calls.push([method, params]), realCall(method, params, opts));
const call = (m, p = {}) => realCall(m, p);
/** the panel answered for the values set (the debounced refresh) */
const settle = async () => {
  await new Promise((r) => setTimeout(r, 400));
  await until(() => !steps.busy, 'idle');
};

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const N = dataset.summary.n_obs;
const key = steps.items.find((i) => i.step.name === S.GP).key;
steps.pick(key);
await until(() => !!steps.panels[key], 'GP panel');
const V = () => steps.values[key];
// Order: Auto (Polar; no path to draw)
pseudotime.setMode(key, 'auto');
pseudotime.setOrderRep(key, 'X_umap');
await settle();

// Source: Selection, nothing taken
eq([pseudotime.srcOf(key, 'cells'), pseudotime.snapOf(key, 'cells')], ['category', null], 'Category by default');
pseudotime.setSrc(key, 'cells', 'selection');
await settle();
eq([pseudotime.srcOf(key, 'cells'), pseudotime.sections(key).cells, pseudotime.runBlock(key) !== ''], ['selection', 'No cells selected', true], 'Selection, no snapshot: "No cells selected", Run blocked');
eq(pseudotime.status(key, 'cells'), `0 of ${N.toLocaleString('en-US')}\u00a0cells`, 'header: 0\u00a0cells');
eq([pseudotime.previewOrderBlock(key), pseudotime.previewFitsBlock(key)], ['No cells selected', 'No cells selected'], 'previews blocked with the Cells reason');

// a selection: total_counts filter + a box on UMAP
const umap = await call('plot.coords', { data_key: 'X_umap', x: 0, y: 1 });
const [x0, x1] = umap.x_range;
const [y0, y1] = umap.y_range;
const ubox = { type: 'box', basis: 'X_umap', dims: [0, 1], x: [x0, (x0 + x1) / 2], y: [y0, y1] };
const boxCells = S.inBox(umap.x, umap.y, ubox.x[0], ubox.x[1], ubox.y[0], ubox.y[1]);
selection.apply({ op: 'set', shape: ubox, on: 'UMAP', exact: true }, boxCells);
selection.addFilter('total_counts');
await until(() => !!selection.dataOf('total_counts'), 'total_counts values');
const tr = selection.dataOf('total_counts').range;
selection.setBound('total_counts', 'lo', Math.round((tr[0] + tr[1]) / 3));
const cur = selection.current;
const nSel = cur.count;
eq(nSel > 0 && nSel < N, true, `a selection of ${nSel}\u00a0cells`);
const sigBefore = pseudotime.orderSig(key);
calls.length = 0;
await pseudotime.useSelection(key, 'cells');
eq(calls.some((c) => c[0] === 'selection.store'), false, 'as code: nothing stored');
const snap = pseudotime.snapOf(key, 'cells');
const fp = S.toFilterParams(cur);
eq([snap.n, snap.mode, G.snapText(snap)], [nSel, 'code', `${nSel.toLocaleString('en-US')}\u00a0cells · ${S.summaryOf(cur)}`], 'Use current selection: the snapshot card');
eq(V().cells_selection, { filters: fp.filters, shape: fp.shape, n: nSel }, 'cells_selection sent: filters, shape, n');
eq(pseudotime.status(key, 'cells'), `${nSel.toLocaleString('en-US')} of ${N.toLocaleString('en-US')}\u00a0cells`, 'header: the snapshot count');
eq(pseudotime.orderSig(key) !== sigBefore, true, 'the snapshot is in the previews signature (Out of date)');
await settle();
eq([pseudotime.sections(key).cells, steps.panels[key].reason], ['', null], 'no reason with the snapshot (mock sclab agrees)');
const dry = await call('selection.count', { filters: fp.filters, shape: fp.shape });
eq(dry.selected, nSel, 'the backend counts the snapshot cells alike');

// the plot greys by the snapshot while the panel is in view on Order's embedding
ui.section = 'analyze';
ui.openTab('step');
ui.inspCollapsed = false;
plots.update({ data_key: pseudotime.orderRep(key) });
const use = pseudotime.cellUse(plots.mainControls);
eq([!!use?.cells && 'mask' in use.cells, use?.cells?.mask?.length, use?.cells ? S.countMask(use.cells.mask) : -1, use?.legend], [true, N, nSel, ['ordered', 'unused']], 'live greying: the snapshot cells, legend Ordered · Not used');

// the step never follows the selection: changed, then Update
selection.setBound('total_counts', 'lo', Math.round((tr[0] + tr[1]) / 2));
eq([pseudotime.snapChanged(key, 'cells'), pseudotime.snapOf(key, 'cells').n, V().cells_selection.n], [true, nSel, nSel], 'Selection changed: the snapshot stays');
await pseudotime.useSelection(key, 'cells');
const nSel2 = selection.current.count;
eq([pseudotime.snapChanged(key, 'cells'), V().cells_selection.n], [false, nSel2], 'Update from selection');

// as mask: a second box
const ubox2 = { ...ubox, x: [(x0 + x1) / 2, x1], y: [y0, (y0 + y1) / 2] };
selection.apply({ op: 'add', shape: ubox2, on: 'UMAP', exact: true }, S.inBox(umap.x, umap.y, ubox2.x[0], ubox2.x[1], ubox2.y[0], ubox2.y[1]));
eq(pseudotime.snapChanged(key, 'cells'), true, 'a second shape: changed');
calls.length = 0;
await pseudotime.useSelection(key, 'cells');
const nMask = selection.current.count;
const pm2 = V().cells_selection;
eq([calls.map((c) => c[0]).includes('selection.store'), typeof pm2.mask, pm2.n, pseudotime.snapOf(key, 'cells').mode], [true, 'string', nMask, 'mask'], 'as mask: stored first, its id sent');
await settle();
eq(steps.panels[key].reason, null, 'mask snapshot: no reason');

// run: the History row shows the provenance
eq(steps.canRun(key) && !pseudotime.runBlock(key), true, `Run enabled (${pseudotime.runLine(key)})`);
eq(await steps.run(key), true, 'run with the mask snapshot');
const hist = dataset.summary.history;
const entry = hist[hist.length - 1];
eq([typeof entry.params.cells_selection?.mask, entry.params.cells_key], ['string', null], 'recorded: the selection, cells_key None');
const rows = historyRows({ entries: hist, attempts: steps.attempts, load: null, label: (st) => st, duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null });
const rp = rows[rows.length - 1].params;
eq([rp.includes(`cells_selection=cell mask · ${nMask.toLocaleString('en-US')}\u00a0cells`), rp.includes('cells_key=')], [true, false], `History row: ${rp.slice(0, 80)}…`);

// back to Category: None sent, the column it had comes back
pseudotime.setSrc(key, 'cells', 'category');
eq(V().cells_selection, null, 'Category: cells_selection None (explicit)');
await settle();
pseudotime.setCellsKey(key, 'leiden');
await settle();
pseudotime.setSrc(key, 'cells', 'selection');
eq([V().cells_key, pseudotime.snapOf(key, 'cells')?.mode], [null, 'mask'], 'Selection again: cells_key None, the snapshot kept');
pseudotime.setSrc(key, 'cells', 'category');
eq([V().cells_key, V().cells_selection], ['leiden', null], 'Category again: leiden back');
pseudotime.clearSnap(key, 'cells');
pseudotime.setSrc(key, 'cells', 'selection');
eq([pseudotime.snapOf(key, 'cells'), V().cells_selection, pseudotime.sections(key).cells], [null, null, 'No cells selected'], '× clears the snapshot');
pseudotime.setSrc(key, 'cells', 'category');
pseudotime.setCellsKey(key, null);
await settle();

// Principal curve's fit subset
pseudotime.setAutoMethod(key, 'principal');
await settle();
pseudotime.setSrc(key, 'order_fit', 'selection');
await settle();
eq(pseudotime.sections(key).order, 'Fit subset needs a selection snapshot', 'Fit subset Selection, no snapshot: its reason');
await pseudotime.useSelection(key, 'order_fit');
eq(V().order_fit_selection?.n, nMask, 'order_fit_selection sent');
await settle();
eq(pseudotime.sections(key).order, '', 'fit snapshot: no reason');
pseudotime.setAutoMethod(key, 'polar');
eq(V().order_fit_selection, null, 'Polar: no fit selection sent');
pseudotime.setAutoMethod(key, 'principal');
eq(V().order_fit_selection?.n, nMask, 'Principal curve again: the fit snapshot sent again');
plots.update({ data_key: pseudotime.orderRep(key) }); // a run showed the fit on PCA
const fitUse = pseudotime.cellUse(plots.mainControls);
eq([!!fitUse?.fit && 'mask' in fitUse.fit, fitUse?.legend], [true, ['fit', 'ordered', 'unused']], 'the fit snapshot greys as the second level');
// a tiny fit subset: sclab's reason (the mock's) in Order
selection.clear();
const one = new Uint8Array(N);
one.fill(1, 0, 5);
selection.apply({ op: 'set', shape: { type: 'box', basis: 'X_umap', dims: [0, 1], x: [x0 - 1, x0 - 0.5], y: [y0, y1] }, on: 'UMAP', exact: false, why: 'log axes' }, one);
await pseudotime.useSelection(key, 'order_fit');
await settle();
eq([V().order_fit_selection?.n, pseudotime.sections(key).order], [5, 'Principal curve needs 10+ cells in the fit subset (got 5)'], 'a fit snapshot under 10 cells: sclab\'s reason');

console.log(`ok · ${n} checks on Guided Pseudotime's Cells from selection`);
process.exit(0);
