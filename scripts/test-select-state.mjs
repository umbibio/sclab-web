// The selection and the Select tab's actions (state/selection, state/selectRun) in node against the mock backend:
// Vite bundles them with the Svelte plugin (runes compile), then a dataset opens and the flows run through the objects
// the components use. No DOM, no Python. Checks: filters ∩ shape counts against an independent count; the mode and
// its reason with filters; the modifiers across 1D and 2D (union, subtract, intersect of ranges, categories and shapes:
// counts, as code or as mask with the reason, the backend's dry run of the code form, Alt/Ctrl with nothing selected); Keep through the dry run, the dialog text, the job, the toast (keptToast), History and the
// cleared selection; Drop of a mask selection (selection.store first); Label: the form's checks (new key exists,
// boolean labels), a new key with one category (test-invert-labels has the rest), a boolean key, the toast, selection and count unchanged.
//
//   node scripts/test-select-state.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'select-state-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/select-state.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { pseudotime, selection, selectRun, checkLabel, labelValue, NEW_KEY, dataset, runtime, steps, toasts, openPending, keptToast, ranMarks, historyRows } = S;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  console.log('DEBUG', JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text)));
  throw new Error(`timed out: ${what}`);
};
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const calls = [];
const realCall = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = (method, params, opts) => (calls.push([method, params]), realCall(method, params, opts));
const call = (m, p = {}) => realCall(m, p);
// job state seen by each Python call while a Keep / Drop runs, and a one-shot failure for step.run
const seen = [];
let failRun = '';
const wrapped = runtime.backend.call;
runtime.backend.call = (method, params, opts) => {
  if (steps.busy) seen.push([method, steps.busy, steps.job.step, steps.job.phase]);
  if (method === 'step.run' && failRun) {
    const msg = failRun;
    failRun = '';
    return Promise.reject(new Error(msg));
  }
  return wrapped(method, params, opts);
};

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const N = dataset.summary.n_obs;

// ---------- filters ∩ shape ----------
const umap = await call('plot.coords', { data_key: 'X_umap', x: 0, y: 1 });
const [x0, x1] = umap.x_range;
const [y0, y1] = umap.y_range;
const box = { type: 'box', basis: 'X_umap', dims: [0, 1], x: [x0, (x0 + x1) / 2], y: [y0, y1] };
const boxCells = S.inBox(umap.x, umap.y, box.x[0], box.x[1], box.y[0], box.y[1]);
selection.apply({ op: 'set', shape: box, on: 'UMAP', exact: true }, boxCells);
eq([selection.current.count, S.modeOf(selection.current), S.summaryOf(selection.current)], [S.countMask(boxCells), 'code', 'box on UMAP'], 'a box alone');

selection.addFilter('leiden');
eq(selection.live.cards.map((c) => [c.column, c.t, c.values]), [['leiden', 'cat', []]], 'leiden card: nothing ticked');
eq(selection.current.count, S.countMask(boxCells), 'an inactive card changes nothing');
await until(() => !!selection.dataOf('leiden'), 'leiden values');
for (const v of ['0', '1', '2', '3']) selection.toggleValue('leiden', v);
selection.addFilter('total_counts');
await until(() => !!selection.dataOf('total_counts'), 'total_counts values');
const tc = selection.dataOf('total_counts');
selection.setBound('total_counts', 'hi', 8000);
const leiden = await call('plot.color', { column: 'leiden' });
let want = 0;
for (let i = 0; i < N; i++) if (boxCells[i] && leiden.codes[i] <= 3 && tc.values[i] <= 8000) want++;
eq(selection.current.count, want, `box ∩ leiden 0–3 ∩ total_counts ≤ 8,000 = ${want}`);
eq(S.summaryOf(selection.current), 'leiden 0–3 + 1 filter · box on UMAP', 'chip summary');
const fp = S.toFilterParams(selection.current);
eq([Object.keys(fp.filters), fp.filters.leiden, fp.filters.total_counts, fp.shape], [['leiden', 'total_counts'], { isin: ['0', '1', '2', '3'] }, { le: 8000 }, box], 'as code: filters and the box');
const dry = await call('selection.count', { filters: fp.filters, shape: fp.shape });
eq(dry.selected, want, 'the backend counts the same cells');
eq(selection.recent, ['total_counts', 'leiden'], 'recent columns, newest first');

// a second shape: as mask, "several shapes"
const box2 = { ...box, x: [(x0 + x1) / 2, x1] };
const cells2 = S.inBox(umap.x, umap.y, box2.x[0], box2.x[1], box2.y[0], box2.y[1]);
selection.apply({ op: 'add', shape: box2, on: 'UMAP', exact: true }, cells2);
eq([S.modeOf(selection.current), S.maskReason(selection.current), selection.live.cards.length], ['mask', 'union of selections', 2], 'two shapes: as mask, filters kept');
selection.removeShapes();
eq([S.modeOf(selection.current), selection.live.shapes.length], ['code', 0], 'shapes removed: filters only, as code');
selection.removeFilter('total_counts');
selection.setAll('leiden', false);
eq([selection.current, !!selection.live], [null, true], 'no active card: nothing selected, the card stays');
selection.clear();
eq(selection.live, null, 'cleared');

// ---------- modifiers across views: union, subtract, intersect; filter or mask ----------
{
  const tcv = (await call('plot.color', { column: 'total_counts' })).values;
  const lei = await call('plot.color', { column: 'leiden' });
  const ext = [Math.min(...tcv.filter(Number.isFinite)), Math.max(...tcv.filter(Number.isFinite))];
  const nan = tcv.some((v) => !Number.isFinite(v));
  const span = ext[1] - ext[0];
  const at = (f) => ext[0] + f * span;
  const tcRange = (op, a, b) => ({
    part: { op, shape: { type: 'range', column: 'total_counts', lo: a, hi: b, text: `total_counts ${a}–${b}`, ext, nan }, on: 'total_counts', exact: true },
    cells: S.inRange(tcv, a, b),
  });
  const catPart = (op, v) => ({
    part: { op, shape: { type: 'cats', column: 'leiden', values: [v], text: `leiden = ${v}` }, on: 'leiden', exact: true },
    cells: Uint8Array.from(lei.codes, (c) => (lei.categories[c] === v ? 1 : 0)),
  });
  const ap = ({ part, cells }) => selection.apply(part, cells);
  const or = (a, b) => a.map((v, i) => v | b[i]);
  const and = (a, b) => a.map((v, i) => v & b[i]);
  const not = (a) => a.map((v) => v ^ 1);
  /** the backend's dry run of the record as code (sclab's filters and shape) */
  const backendCount = async () => {
    const fp = S.toFilterParams(selection.current);
    eq('mask' in fp, false, 'as code');
    return (await call('selection.count', { filters: fp.filters, ...(fp.shape ? { shape: fp.shape } : {}) })).selected;
  };
  selection.clear();

  // subtract or intersect with nothing selected: nothing happens
  eq(ap({ ...tcRange('sub', at(0.1), at(0.2)) }), null, 'Alt with no selection: nothing');
  eq(ap({ ...tcRange('and', at(0.1), at(0.2)) }), null, 'Ctrl with no selection: nothing');
  eq(selection.current, null, 'still no selection');

  // 1D range, then Ctrl-box on the UMAP: intersect stays code (filter + shape)
  const r1 = tcRange('set', at(0.05), at(0.5));
  eq(ap(r1).op, 'set', '1D range replaces');
  const and1 = and(r1.cells, boxCells);
  const res = selection.apply({ op: 'and', shape: box, on: 'UMAP', exact: true }, boxCells);
  eq([res.op, res.before, res.after], ['and', S.countMask(r1.cells), S.countMask(and1)], 'intersect: before and after');
  eq([S.modeOf(selection.current), S.summaryOf(selection.current)], ['code', 'range on total_counts ∩ box on UMAP'], '1D ∩ 2D: as code');
  eq(await backendCount(), S.countMask(and1), 'backend counts the same cells (range ∩ box)');

  // the 1D band shows only while the remembered range is the whole selection: after the range is replaced by
  // "lasso − box" (set, then Alt) it does not come back, nor does it show once Ctrl-intersected into a composite
  {
    const rr = tcRange('set', at(0.2), at(0.3));
    ap(rr);
    eq(S.isWholeRange(selection.current, rr.part.shape), true, 'band: a range alone shows');
    selection.apply({ op: 'set', shape: box, on: 'UMAP', exact: true }, boxCells);
    selection.apply({ op: 'sub', shape: box2, on: 'UMAP', exact: true }, cells2);
    eq([selection.current?.shapes.length, S.isWholeRange(selection.current, rr.part.shape)], [2, false], 'band: replaced by a shape minus a shape, no band');
    ap(tcRange('and', at(0.1), at(0.9)));
    eq(S.isWholeRange(selection.current, rr.part.shape), false, 'band: still none after a Ctrl range joins the composite');
    selection.clear();
    ap(r1);
    eq(S.isWholeRange(selection.current, r1.part.shape), true, 'band: the range alone again');
    selection.clear();
    eq(S.isWholeRange(selection.current, r1.part.shape), false, 'band: cleared');
  }

  // the same in the other order: box, then Shift-range: a shape ∪ a filter is a mask ("added shape")
  selection.apply({ op: 'set', shape: box, on: 'UMAP', exact: true }, boxCells);
  const r2 = tcRange('add', at(0.6), at(0.9));
  const res2 = ap(r2);
  const or2 = or(boxCells, r2.cells);
  eq([res2.op, selection.current.count, S.maskReason(selection.current)], ['add', S.countMask(or2), 'shape combined with a filter'], '2D ∪ 1D: a mask, its reason');
  eq(S.summaryOf(selection.current), 'box on UMAP + range on total_counts', 'summary in drawing order');

  // Alt-range on top of it: subtract from the mask selection
  const r3 = tcRange('sub', at(0.7), at(0.8));
  const res3 = ap(r3);
  const want3 = and(or2, not(r3.cells));
  eq([res3.op, res3.after, selection.current.count], ['sub', S.countMask(want3), S.countMask(want3)], 'subtract a range from a mixed selection');

  // ranges on one column stay filters: union of overlapping ones, then trim the top with Alt
  ap(tcRange('set', at(0.1), at(0.4)));
  const u = tcRange('add', at(0.3), at(0.6));
  ap(u);
  eq([S.modeOf(selection.current), S.toFilterParams(selection.current).filters.total_counts], ['code', { between: [at(0.1), at(0.6)] }], 'overlapping ranges: one between');
  const trim = tcRange('sub', at(0.5), ext[1] + 1);
  ap(trim);
  const wantT = and(S.inRange(tcv, at(0.1), at(0.6)), not(trim.cells));
  eq([S.modeOf(selection.current), selection.current.count], ['code', S.countMask(wantT)], 'trimmed: still code');
  eq(await backendCount(), S.countMask(wantT), 'backend counts the trimmed range the same');
  ap(tcRange('sub', at(0.2), at(0.3)));
  eq(S.maskReason(selection.current), 'range with a gap', 'a hole in the range: a mask');

  // categories picked on a grouped 1D plot: Shift adds a category, Ctrl-box keeps code
  const c3 = catPart('set', '3');
  const c5 = catPart('add', '5');
  ap(c3);
  ap(c5);
  eq([S.modeOf(selection.current), S.toFilterParams(selection.current).filters.leiden], ['code', { isin: ['3', '5'] }], 'two categories: isin');
  selection.apply({ op: 'and', shape: box, on: 'UMAP', exact: true }, boxCells);
  const wantC = and(or(c3.cells, c5.cells), boxCells);
  eq([S.modeOf(selection.current), selection.current.count, await backendCount()], ['code', S.countMask(wantC), S.countMask(wantC)], 'categories ∩ box: code, same count');
  const r4 = selection.apply({ op: 'sub', shape: box, on: 'UMAP', exact: true }, boxCells);
  eq([r4.after, selection.current], [0, null], 'nothing left: the selection clears');

  // a plain drag replaces the drawn parts; the filter cards stay
  selection.addFilter('leiden');
  await until(() => !!selection.dataOf('leiden'), 'leiden values (modifiers)');
  selection.toggleValue('leiden', '0');
  selection.toggleValue('leiden', '1');
  const r5 = tcRange('set', at(0.0), at(0.5));
  ap(r5);
  const card = Uint8Array.from(lei.codes, (c) => (['0', '1'].includes(lei.categories[c]) ? 1 : 0));
  eq([selection.live.cards.length, selection.current.count], [1, S.countMask(and(r5.cells, card))], 'plain 1D range: the card stays (range ∩ card)');
  // filters only: Alt-range subtracts from all cells (∩ the card); reaching the top end stays code (one bound)
  selection.removeShapes();
  const r6 = tcRange('sub', at(0.5), ext[1] + 1);
  ap(r6);
  const want6 = and(not(r6.cells), card);
  eq([selection.current.count, S.modeOf(selection.current)], [S.countMask(want6), nan ? 'mask' : 'code'], 'filters only, then Alt: all minus the range, ∩ the card');
  if (!nan) eq(await backendCount(), S.countMask(want6), 'backend agrees (filters only − range)');
  selection.clear();
}

// ---------- disabled reasons ----------
eq(selectRun.reason('keep'), 'Select cells first', 'nothing selected');
selection.addFilter('leiden');
await until(() => !!selection.dataOf('leiden'), 'leiden values again');
selection.setAll('leiden', true);
eq(selectRun.reason('keep'), 'All cells selected', 'every category ticked: all cells (no missing leiden in the mock)');
eq(selectRun.reason('label'), '', 'Label works on all cells');
ui_viewOnly(true);
eq(selectRun.reason('drop'), 'Load into memory first', 'view only');
ui_viewOnly(false);
function ui_viewOnly(on) {
  S.ui.viewOnly = on;
}

// ---------- Keep: dry run, dialog, job, toast, History ----------
selection.setAll('leiden', false);
selection.toggleValue('leiden', '0');
selection.toggleValue('leiden', '1');
selection.apply({ op: 'set', shape: box, on: 'UMAP', exact: true }, boxCells);
const keepN = selection.current.count;
const before = dataset.summary.n_obs;
await selectRun.openAsk('keep');
eq(selectRun.askText(selectRun.ask), { title: `Keep ${keepN.toLocaleString('en-US')}\u00a0cells?`, line: `Removes ${(before - keepN).toLocaleString('en-US')}\u00a0cells · recorded in History` }, 'Keep dialog text');
const job = selectRun.confirm();
await until(() => steps.busy, 'job starts');
eq([steps.job.step, steps.label(steps.job.step), steps.job.phase], ['Keep selected', 'Keep selected', 'running'], 'job "Keep selected"');
eq(selectRun.ask, null, 'the dialog closed with the job');
seen.length = 0;
eq(await job, true, 'Keep ran');
// the job covers step.run and the refresh after it (panels, results), so the card and the Select lock stay until the data is current
eq(seen.length > 1 && seen.every((c) => c[1] && c[2] === 'Keep selected' && c[3] === 'running'), true, 'job state held during step.run and the refresh calls');
eq(seen.map((c) => c[0]).filter((m) => m === 'step.panel_state').length > 0, true, 'the refresh ran inside the job');
eq([steps.busy, steps.job.phase, steps.job.step], [false, 'idle', ''], 'job cleared after Keep');
const s1 = dataset.summary;
const e1 = s1.history[s1.history.length - 1];
eq([s1.n_obs, e1.step, e1.params.n, e1.params.drop, e1.params.filters, !!e1.params.shape], [keepN, 'filter_rows', keepN, undefined, { leiden: { isin: ['0', '1'] } }, true], 'filter_rows recorded as code');
eq(lastToast(), keptToast(false, keepN, ranMarks(s1.history, s1.n_obs).size, before), 'toast: keptToast');
eq(selection.live, null, 'selection cleared');
const rows = historyRows({ entries: s1.history, attempts: steps.attempts, load: null, label: (st) => st, duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null });
eq(rows[rows.length - 1].params, `keep · ${keepN.toLocaleString('en-US')}\u00a0cells · leiden in 0, 1 + box on UMAP`, 'History row text');

// ---------- Drop of a mask selection ----------
const umap2 = await call('plot.coords', { data_key: 'X_umap', x: 0, y: 1 });
eq(umap2.n, keepN, 'the plot has the kept cells');
const mid = (umap2.x_range[0] + umap2.x_range[1]) / 2;
const a = S.inBox(umap2.x, umap2.y, umap2.x_range[0], mid, umap2.y_range[0], umap2.y_range[1]);
const b = S.inBox(umap2.x, umap2.y, mid, umap2.x_range[1], umap2.y_range[0], (umap2.y_range[0] + umap2.y_range[1]) / 2);
selection.apply({ op: 'set', shape: { ...box, x: [umap2.x_range[0], mid] }, on: 'UMAP', exact: true }, a);
selection.apply({ op: 'add', shape: { ...box, x: [mid, umap2.x_range[1]] }, on: 'UMAP', exact: true }, b);
const dropN = selection.current.count;
calls.length = 0;
await selectRun.openAsk('drop');
eq(calls.map((c) => c[0]), ['selection.store', 'selection.count'], 'as mask: stored, then the dry run');
eq(selectRun.askText(selectRun.ask), { title: `Drop ${dropN.toLocaleString('en-US')}\u00a0cells?`, line: 'Removes them · recorded in History' }, 'Drop dialog text');
await selectRun.confirm();
const s2 = dataset.summary;
const e2 = s2.history[s2.history.length - 1];
eq([s2.n_obs, e2.params.drop, typeof e2.params.mask, e2.params.n], [keepN - dropN, true, 'string', dropN], 'filter_rows drop with the mask id');
eq(lastToast().startsWith(`Dropped ${dropN.toLocaleString('en-US')}\u00a0cells`), true, 'Drop toast');

// ---------- refusal: nothing left ----------
selection.addFilter('total_counts');
await until(() => !!selection.dataOf('total_counts'), 'values after Drop');
const tr = selection.dataOf('total_counts').range;
selection.setBound('total_counts', 'lo', tr[0]);
selection.setBound('total_counts', 'hi', tr[1] - 1);
const keep2 = selection.current.count;
eq(keep2 > 0 && keep2 < s2.n_obs, true, 'a range of total_counts selects some cells');

// ---------- a failing Keep: the job runs, then clears; data unchanged ----------
{
  const keep2Sel = selection.current;
  const nObs = dataset.summary.n_obs;
  const hist = dataset.summary.history.length;
  const bar = steps.attempts.length;
  await selectRun.openAsk('keep');
  failRun = 'boom';
  seen.length = 0;
  const failing = selectRun.confirm();
  eq([steps.busy, steps.job.step, steps.job.phase], [true, 'Keep selected', 'running'], 'job set while a failing Keep runs');
  eq(await failing, false, 'failing Keep resolves false');
  eq([steps.busy, steps.job.phase, steps.job.step], [false, 'idle', ''], 'job cleared after a failure');
  eq(lastToast().startsWith('Keep selected failed · data unchanged'), true, 'failure toast');
  eq([dataset.summary.n_obs, dataset.summary.history.length, steps.attempts.length - bar], [nObs, hist, 1], 'a failure leaves the data, records the attempt');
  eq(selection.current === keep2Sel || selection.current?.count === keep2, true, 'selection kept after a failure');
}

// ---------- Label ----------
const kinds = new Map(dataset.summary.obs.map((o) => [o.name, o.kind]));
const f = (o) => ({ key: '', newKey: '', label: '', menu: false, ...o });
eq(checkLabel(f({ key: NEW_KEY, newKey: 'leiden', label: 'x' }), kinds, true).err, 'Key already exists · choose it from the list', 'new key that exists');
eq(checkLabel(f({ key: 'is_doublet', label: 'doublet' }), kinds, true).err, "'is_doublet' is boolean · label must be True, False or empty", 'boolean label error');
const chk = checkLabel(f({ key: 'is_doublet', label: '' }), kinds, true);
eq([chk.err, chk.hint, chk.canApply], ['', 'Empty label clears to missing', true], 'empty label: clears to missing');
eq([labelValue('bool', 'true'), labelValue('bool', ''), labelValue('categorical', 'True')], [true, '', 'True'], 'label values');

selectRun.toggleLabel();
selectRun.setLabel({ key: NEW_KEY, newKey: 'cell_group' });
selectRun.editCategory(1, { name: 'T cells' });
eq(selectRun.check.canApply, true, 'new key can apply');
const nBefore = dataset.summary.n_obs;
eq(await selectRun.applyLabel(), true, 'Label ran');
eq(lastToast(), `Labeled ${keep2.toLocaleString('en-US')}\u00a0cells · cell_group = T cells`, 'Label toast');
const e3 = dataset.summary.history[dataset.summary.history.length - 1];
eq([e3.step, e3.params.column, e3.params.label, e3.params.n, dataset.summary.n_obs], ['apply_label', 'cell_group', 'T cells', keep2, nBefore], 'apply_label recorded, cell count unchanged');
eq(dataset.summary.obs.some((o) => o.name === 'cell_group' && o.kind === 'categorical'), true, 'new key is a categorical column');
eq(selectRun.label, null, 'Label panel closed');
await until(() => selection.current?.count === keep2, 'selection and count unchanged after Label');
const g = await call('plot.color', { column: 'cell_group' });
eq(g.counts, [keep2], 'the labeled cells');

selectRun.toggleLabel();
selectRun.setLabel({ key: 'is_doublet', label: 'True' });
await selectRun.applyLabel();
const e4 = dataset.summary.history[dataset.summary.history.length - 1];
eq([e4.params.column, e4.params.label], ['is_doublet', true], 'boolean key gets JSON true');

// ---------- toasts: a dedupe key replaces the earlier toast ----------
toasts.clearShown();
const shownTexts = () => toasts.items.map((m) => m.text);
const k = 'step:guided_pseudotime:error';
toasts.push('error', 'Preview order failed · data unchanged · ValueError: no path', null, k);
toasts.push('info', 'Other');
const idB = toasts.push('error', 'Preview order failed · data unchanged · ValueError: no path', null, k);
eq(shownTexts(), ['Other', 'Preview order failed · data unchanged · ValueError: no path'], 'same key: one toast, the new one at the bottom');
eq(toasts.msgs.filter((m) => m.key === k).map((m) => m.id), [idB], 'same key: one message');
toasts.push('error', 'Preview order failed · data unchanged · ValueError: no path', null, 'step:pca:error');
eq(toasts.items.length, 3, 'another key stacks');
toasts.push('error', 'Same text, no key');
toasts.push('error', 'Same text, no key');
eq(toasts.items.filter((m) => m.text === 'Same text, no key').length, 2, 'no key: stacks as before');
toasts.clearShown();

// ---------- GP Order preview line ----------
const pv = (o) => ({ kind: 'principal', ordered: 1000, tooFar: 727, fit: 632, ...o });
eq(pseudotime.curveLine(pv({})), 'Curve fit on 632 of 1,727\u00a0cells', 'fit subset smaller than Cells');
eq(pseudotime.curveLine(pv({ fit: 1727 })), 'Curve through 1,000\u00a0cells', 'fit as large as Cells');
eq(pseudotime.curveLine(pv({ fit: null })), 'Curve through 1,000\u00a0cells', 'no fit subset');
eq(pseudotime.curveLine(pv({ kind: 'polar', fit: null })), 'Curve through 1,000\u00a0cells', 'Polar');

// ---------- scType's Results: a click on a cell type selects its cells (as a violin's label) ----------
selection.clear();
const M = dataset.summary.n_obs; // after the Keep above
// a categorical column with two clusters of cells left
let col = '';
let lc = null;
for (const o of dataset.summary.obs.filter((x) => x.kind === 'categorical')) {
  const c = await call('plot.color', { column: o.name });
  if (c.kind === 'categorical' && c.counts.filter((x) => x > 0).length >= 2) {
    [col, lc] = [o.name, c];
    break;
  }
}
const nOf = (...ks) => lc.codes.reduce((a, c) => a + (ks.includes(c) ? 1 : 0), 0);
const [ka, kb] = lc.categories.map((_, k) => k).sort((a, b) => nOf(b) - nOf(a));
const [ca, cb] = [lc.categories[ka], lc.categories[kb]];
eq(await S.selectCategory(col, ca, 'set', 'inspector'), true, 'cell type: applied');
eq([selection.current.count, S.modeOf(selection.current), S.toFilterParams(selection.current).filters], [nOf(ka), 'code', { [col]: { isin: [ca] } }], 'cell type: its cells, as code (isin)');
await S.selectCategory(col, cb, 'add', 'inspector');
eq(selection.current.count, nOf(ka, kb), 'Shift: added');
await S.selectCategory(col, ca, 'sub', 'inspector');
eq(selection.current.count, nOf(kb), 'Alt: subtracted');
eq(await S.selectCategory(col, 'Unknown', 'set', 'inspector'), false, 'Unknown without missing labels and no such category: nothing');
// Unknown: the cells without a label (below the threshold), as isna (or isin with na); from History & tables, to Analyze
const syn = { kind: 'categorical', codes: Uint8Array.from({ length: M }, (_, i) => (i % 3 === 0 ? 255 : i % 2)), categories: ['T0', 'T1'], counts: [], na_code: 255, n_na: Math.ceil(M / 3), column: 'sctype_syn' };
const inner = runtime.backend.call;
runtime.backend.call = (method, params, opts) => (method === 'plot.color' && params?.column === 'sctype_syn' ? Promise.resolve(syn) : inner(method, params, opts));
S.ui.section = 'data';
eq(await S.selectCategory('sctype_syn', 'Unknown', 'set', 'data'), true, 'Unknown: applied');
eq([selection.current.count, S.modeOf(selection.current), S.ui.section], [Math.ceil(M / 3), 'code', 'analyze'], 'Unknown: the unlabeled cells, as code; to Analyze');
eq([S.toFilterParams(selection.current).filters, selection.current.shapes[0].shape.text], [{ sctype_syn: { isna: true } }, 'sctype_syn is NA'], 'Unknown with no such category: isna');
syn.categories = ['T0', 'Unknown'];
selection.clear();
await S.selectCategory('sctype_syn', 'Unknown', 'set', 'data');
eq([S.toFilterParams(selection.current).filters, selection.current.shapes[0].shape.text], [{ sctype_syn: { isin: ['Unknown'], na: true } }, 'sctype_syn in Unknown or NA'], 'Unknown the category too: isin with na');
runtime.backend.call = inner;
selection.clear();

console.log(`ok · ${n} checks on the selection state (mock backend)`);
process.exit(0);
