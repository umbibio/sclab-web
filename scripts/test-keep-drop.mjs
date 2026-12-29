// A workflow's Keep / Drop slots (sclab dev70's filter_rows slots) in node against the mock backend: the pure texts of
// state/keepDrop (the filter lines, the count, the reasons, the done line and toast, History's params, the preview's
// hint), then a workflow with three slots imported and run through the objects the components use: the items and
// panels, the reasons (a column not there yet, "Nothing to keep"), Show on plot's mask (keepDropPreview), the run (job
// label, toast, status, the slot in History, the earlier steps' marks), a failed attempt, a Drop slot, and the
// selection controls' Keep / Drop left as it was (no slot: not the slot's run, History unchanged).
//
//   node scripts/test-keep-drop.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'keep-drop-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/keep-drop.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { KD, filterLine, filterLines, keepDropView, keepDropBlock, keepDropDone, keepDropEntryText, previewHint, keepDropPreview, dataset, runtime, steps, toasts, ui, openPending, historyRows } = S;
const { columnValue, editedFilters, columnEdited, kdEdited, readOnlyValue, controlOf } = S;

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
  throw new Error(`timed out: ${what}`);
};
const NB = ' ';
const basisName = (b) => (b === 'X_umap' ? 'UMAP' : b);

// ---------- the texts (designer's spec) ----------
eq(
  [
    filterLine('leiden', { isin: ['0', '3'] }),
    filterLine('in_bam_qc', { isin: [true] }),
    filterLine('in_bam_qc', { isin: [false] }),
    filterLine('sample', { not_in: ['s1', 's2'] }),
    filterLine('total_counts', { between: [500, 900] }),
    filterLine('total_counts', { ge: 500 }),
    filterLine('pct_counts_mt', { le: 20 }),
    filterLine('score', { between: [-0.5, 1.25] }),
    filterLine('n_genes', { between: [200, 5000] }),
  ],
  ['leiden is one of 0, 3', 'in_bam_qc is true', 'in_bam_qc is false', 'sample is not s1, s2', 'total_counts 500–900', 'total_counts ≥ 500', 'pct_counts_mt ≤ 20', 'score −0.5 to 1.25', 'n_genes 200–5,000'],
  'filter lines: full column names',
);
eq(filterLines({ sample: { isin: ['A'] } }, { type: 'lasso', basis: 'X_umap', dims: [0, 1] }, basisName), ['sample is one of A', 'lasso on UMAP'], 'a shape as its own line');
const panel = (o) => ({ params: { filters: { value: o.filters ?? null }, shape: { value: null }, drop: { value: !!o.drop } }, reason: o.reason ?? null, run_label: o.drop ? 'Drop' : 'Keep', selected: o.selected, kept: o.drop ? o.n - o.selected : o.selected, n_obs: o.n });
const one = panel({ filters: { in_bam_qc: { isin: [true] } }, selected: 71, n: 300 });
eq(keepDropView(one, basisName), { drop: false, head: '', lines: ['in_bam_qc is true'], count: `Keeps 71 of 300${NB}cells`, run: 'Keep' }, 'a Keep slot: one filter, no head');
const two = panel({ filters: { sample: { isin: ['A', 'B'] }, pct_counts_mt: { le: 20 } }, selected: 229, n: 300, drop: true });
eq(keepDropView(two, basisName), { drop: true, head: 'All filters must match', lines: ['sample is one of A, B', 'pct_counts_mt ≤ 20'], count: `Drops 229 of 300${NB}cells`, run: 'Drop' }, 'a Drop slot: two filters, the head');
eq(
  [
    keepDropBlock(panel({ selected: 71, n: 71 })),
    keepDropBlock(panel({ selected: 0, n: 300, drop: true })),
    keepDropBlock(panel({ selected: 71, n: 300 })),
    keepDropBlock(panel({ selected: 300, n: 300, drop: true, reason: 'No cells left' })),
  ],
  [`Nothing to keep · all 71${NB}cells match`, 'Nothing to drop · no cells match', null, null],
  'the app\'s reasons; sclab\'s come first',
);
const kept = { step: 'filter_rows', params: { filters: { in_bam_qc: { isin: [true] } }, n: 71 }, shape_before: [300, 50], shape_after: [71, 50], slot: 'filter_rows', slot_label: 'Keep barcodes in the BAM QC table' };
const dropped = { step: 'filter_rows', params: { filters: { sample: { isin: ['C'] } }, n: 229, drop: true }, shape_before: [300, 50], shape_after: [71, 50], slot: 'drop_c' };
eq([keepDropDone(kept), keepDropDone(dropped)], [`Kept 71 of 300${NB}cells`, `Dropped 229 of 300${NB}cells`], 'done line and toast');
eq([previewHint(71), previewHint(1)], [`Preview · 71${NB}cells stay`, `Preview · 1${NB}cell stays`], 'the plot hint');
eq(keepDropEntryText(kept.params, 300, basisName), `in_bam_qc is true · 71 of 300${NB}cells`, 'History params');
eq(KD.showOnPlot, 'Show on plot', 'the toggle');

// ---------- a workflow with Keep / Drop slots, on the mock ----------
const realCall = runtime.backend.call.bind(runtime.backend);
let failRun = '';
runtime.backend.call = (method, params, opts) => {
  if (method === 'step.run' && failRun) {
    const msg = failRun;
    failRun = '';
    return Promise.reject(new Error(msg));
  }
  return realCall(method, params, opts);
};
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
eq(steps.items.some((i) => i.step.name === 'filter_rows'), false, 'no slot: Keep / Drop is not a step');

const TOML = `sclab_workflow = 1
name = "Keep / Drop test"

[[steps]]
step = "filter_rows"
label = "Keep singlets"
defaults = { filters = { is_doublet = { isin = [false] } } }

[[steps]]
step = "qc"

[[steps]]
step = "filter_rows"
id = "drop_s"
label = "Drop clusters 0 and 1"
defaults = { filters = { leiden = { isin = ["0", "1"] }, total_counts = { ge = 1000 } }, drop = true }

[[steps]]
step = "filter_rows"
id = "scored"
label = "Keep scored cells"
defaults = { filters = { score_x = { ge = 1 } } }
`;
const res = await steps.setWorkflow({ toml: TOML });
eq(res.warnings, [], 'imported without warnings');
const kd = steps.slotted.filter((i) => i.step.name === 'filter_rows');
eq(kd.map((i) => [i.key, i.slot, i.label, i.index]), [['filter_rows', 'filter_rows', 'Keep singlets', 0], ['drop_s', 'drop_s', 'Drop clusters 0 and 1', 2], ['scored', 'scored', 'Keep scored cells', 3]], 'each slot its own item');
eq(steps.row.map((i) => i.key).slice(0, 4), ['filter_rows', 'qc', 'drop_s', 'scored'], 'in the row, in the workflow\'s order');
const N0 = dataset.summary.n_obs;
const p0 = steps.panels.filter_rows;
eq([p0.n_obs, p0.run_label, p0.reason, p0.selected === p0.kept, p0.selected > 0 && p0.selected < N0], [N0, 'Keep', null, true, true], 'the Keep slot\'s panel');
eq(keepDropView(p0, basisName).count, `Keeps ${p0.selected.toLocaleString('en-US')} of ${N0.toLocaleString('en-US')}${NB}cells`, 'its count line');
eq([steps.jobLabel('filter_rows'), steps.jobLabel('drop_s'), steps.jobLabel('qc')], ['Keep', 'Drop', 'QC'], 'the job\'s title: run_label');
eq(steps.reasons('scored').blocked, "Column 'score_x' not found: run the earlier steps first", 'a column not there yet: sclab\'s reason');
eq([steps.canRun('scored'), await steps.run('scored')], [false, false], 'it can\'t run');
eq(steps.status('filter_rows'), 'ready', 'ready');

// QC, then the selection controls' Keep (no slot): not the slot's run
eq(await steps.run('qc'), true, 'QC ran');
const before = dataset.summary.n_obs;
const c = await realCall('selection.count', { filters: { qc_score: { le: 9 } } });
eq(await steps.runBasic('filter_rows', { filters: { qc_score: { le: 9 } }, n: c.selected }, 'Keep selected'), true, 'Keep selected ran');
eq([steps.status('filter_rows'), steps.lastEntry('filter_rows')], ['ready', null], 'the selection controls\' Keep is not the slot\'s run');
const rows = () => historyRows({ entries: dataset.summary.history, attempts: steps.attempts, load: null, label: (s, slot, sl) => steps.historyLabel(s, slot, sl), duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null });
const selRow = rows().at(-1);
eq([selRow.step, selRow.params.startsWith('keep · ')], ['filter_rows', true], 'its History row as before');
eq(steps.ranOn('qc'), before, 'QC marked: ran on the cells before the Keep');

// Show on plot
ui.section = 'analyze';
ui.openTab('step');
steps.sel = 'filter_rows';
const N1 = dataset.summary.n_obs;
const p1 = steps.panels.filter_rows;
await keepDropPreview.toggle('filter_rows');
const pv = keepDropPreview.active;
eq([keepDropPreview.isOn('filter_rows'), pv.mask.length, pv.kept, pv.mask.reduce((a, b) => a + b, 0)], [true, N1, p1.kept, p1.kept], 'Show on plot: the mask of the cells that stay');
steps.sel = 'qc';
eq(keepDropPreview.active, null, 'another panel: the plot is as before');
steps.sel = 'filter_rows';

// run the Keep slot
const toastsBefore = toasts.msgs.length;
eq(await steps.run('filter_rows'), true, 'the Keep slot ran');
const e = dataset.summary.history.at(-1);
eq([e.step, e.slot, e.slot_label, e.params.n, e.shape_before[0], e.shape_after[0]], ['filter_rows', 'filter_rows', 'Keep singlets', p1.selected, N1, p1.selected], 'its History entry');
eq(toasts.msgs.slice(toastsBefore).map((m) => m.text), [`Kept ${p1.selected.toLocaleString('en-US')} of ${N1.toLocaleString('en-US')}${NB}cells`], 'the toast');
eq([steps.status('filter_rows'), keepDropDone(steps.lastEntry('filter_rows'))], ['ok', `Kept ${p1.selected.toLocaleString('en-US')} of ${N1.toLocaleString('en-US')}${NB}cells`], 'done: the panel\'s line');
eq(keepDropPreview.isOn('filter_rows'), false, 'the run ends the preview');
eq(steps.reasons('filter_rows').blocked, `Nothing to keep · all ${p1.selected.toLocaleString('en-US')}${NB}cells match`, 'refreshed: nothing left to keep');
const slotRow = rows().at(-1);
eq([slotRow.step, slotRow.params], ['Keep singlets', `is_doublet is false · ${p1.selected.toLocaleString('en-US')} of ${N1.toLocaleString('en-US')}${NB}cells`], 'its History row: the slot\'s label, the filter and the count');
eq(steps.ranOn('qc'), before, 'QC keeps its mark');

// the Drop slot: a failed attempt first, then the run
const N2 = dataset.summary.n_obs;
const p2 = steps.panels.drop_s;
eq([p2.run_label, keepDropView(p2, basisName).drop, keepDropView(p2, basisName).head], ['Drop', true, 'All filters must match'], 'the Drop slot');
failRun = 'RuntimeError: boom';
eq(await steps.run('drop_s'), false, 'a failed run');
const att = rows().at(-1);
eq([att.step, att.status, att.params], ['Drop clusters 0 and 1', 'failed', 'leiden is one of 0, 1 · total_counts ≥ 1,000'], 'the attempt in History: the slot\'s label, its filters');
eq(await steps.run('drop_s'), true, 'the Drop slot ran');
const d = dataset.summary.history.at(-1);
eq([d.slot, d.params.drop, d.params.n, d.shape_after[0]], ['drop_s', true, p2.selected, N2 - p2.selected], 'its entry');
eq(toasts.msgs.at(-1).text, `Dropped ${p2.selected.toLocaleString('en-US')} of ${N2.toLocaleString('en-US')}${NB}cells`, 'Dropped toast');
eq(steps.reasons('drop_s').blocked, 'Nothing to drop · no cells match', 'refreshed: nothing left to drop');
eq(steps.status('drop_s'), 'ok', 'done');

// ---------- editing a slot's values (sclab dev75: panel_state `columns`; designer's spec 2026-12-16) ----------
eq(KD.ops, { isin: 'is one of', not_in: 'is not', between: 'between', ge: 'at least', le: 'at most', isna: 'is NA', notna: 'is not NA' }, 'the tests\' words');
eq([KD.reset, KD.resetTip, KD.tooMany], ['Reset', "Back to the workflow's values", 'Too many values to edit here'], 'Reset and the read-only note');
const C = (o) => ({ column: 'x', op: 'isin', value: null, default: null, ...o });
eq(
  [
    controlOf(C({ options: ['a', 'b'] })),
    controlOf(C({ options: [true, false] })),
    controlOf(C({ op: 'not_in', options: [true, false] })),
    controlOf(C({ options: null })),
    controlOf(C({ op: 'between', min: 0, max: 1 })),
    controlOf(C({ op: 'ge', min: 0, max: 1 })),
    controlOf(C({ op: 'le', min: null, max: null })),
  ],
  ['chips', 'bool', 'chips', 'readonly', 'range', 'bound', 'readonly'],
  'the control per test: chips, True | False, a range, one handle, read-only',
);
const cols = [C({ column: 'rank_bin', value: ['low'], default: ['low'], options: ['low', 'mid', 'high'] }), C({ column: 'frac', op: 'between', value: [0.2, 0.6], default: [0.2, 0.6], min: 0, max: 1 })];
eq(columnValue(cols[0], { rank_bin: { isin: ['mid'] } }), ['mid'], 'the local edit over the panel\'s value');
eq(editedFilters(cols, null, 'frac', [0.1, 0.6]), { rank_bin: { isin: ['low'] }, frac: { between: [0.1, 0.6] } }, 'an edit sends every column');
eq([columnEdited(cols[0], ['low']), columnEdited(cols[0], ['mid', 'low']), columnEdited(C({ value: ['a', 'b'], default: ['b', 'a'] }), ['a', 'b'])], [false, true, false], 'edited: lists in any order');
eq([columnEdited(cols[1], [0.2, 0.6]), columnEdited(cols[1], [0.2, 0.7])], [false, true], 'edited: a range');
eq([columnEdited(C({ default: null }), ['x'], ['x']), columnEdited(C({ default: null }), ['y'], ['x'])], [false, true], 'no workflow value: against the first loaded');
eq([kdEdited(cols, null), kdEdited(cols, { frac: { between: [0.3, 0.6] } })], [false, true], 'Reset shows when something differs');
eq(readOnlyValue(Array.from({ length: 15 }, (_, i) => `s${i + 1}`)), { text: 's1, s2, s3', more: '+12', full: Array.from({ length: 15 }, (_, i) => `s${i + 1}`).join(', ') }, 'read-only: three, "+12", the full list');
eq(readOnlyValue(['a']), { text: 'a', more: '', full: 'a' }, 'read-only: one value');
// missing values (sclab dev111): isna / notna have nothing to edit; an isin keeps its `na` through an edit
eq([controlOf(C({ op: 'isna', value: true })), controlOf(C({ op: 'notna', value: true }))], ['none', 'none'], 'isna, notna: no control');
eq(filterLines({ a: { isna: true }, b: { notna: true }, c: { isin: ['1', '3'], na: true }, d: { isin: [], na: true }, e: { isin: [true], na: true }, f: { isin: ['NA'] } }, null, basisName), ['a is NA', 'b is not NA', 'c is one of 1, 3 or NA', 'd is NA', 'e is true or NA', 'f is one of NA'], 'the lines: missing values, and a category named NA');
eq(filterLines({ c: { isin: ['NA'], na: true } }, null, basisName), ['c is one of "NA" or NA'], 'a category "NA" beside the missing values: quoted');
const naCols = [C({ column: 'stage', value: ['E6.5'], default: ['E6.5'], options: ['E6.5', 'E7.5'], na: true }), C({ column: 'phase', op: 'isna', value: true, default: true }), C({ column: 'batch', value: ['NA'], options: ['NA', 'b'] })];
const sent = editedFilters(naCols, null, 'stage', ['E7.5']);
eq(sent, { stage: { isin: ['E7.5'], na: true }, phase: { isna: true }, batch: { isin: ['NA'] } }, 'an edit sends na back with its column');
eq(editedFilters(naCols, sent, 'batch', ['b']), { stage: { isin: ['E7.5'], na: true }, phase: { isna: true }, batch: { isin: ['b'] } }, 'a second edit, of another column: kept');
eq(editedFilters(naCols, sent, 'stage', []).stage, { isin: [], na: true }, 'nothing ticked: the missing values alone');
eq([kdEdited(naCols, null), kdEdited(naCols, { phase: { isna: true } })], [false, false], 'nothing edited');

const EDIT_TOML = `sclab_workflow = 1
name = "Keep / Drop edits"

[[steps]]
step = "filter_rows"
id = "kd_stage"
label = "Keep early stages"
defaults = { filters = { stage = { isin = ["E6.5"] }, is_doublet = { isin = [false] } } }

[[steps]]
step = "filter_rows"
id = "kd_counts"
label = "Keep mid counts"
defaults = { filters = { total_counts = { between = [1000, 5000] } } }

[[steps]]
step = "filter_rows"
id = "kd_many"
label = "Keep some counts"
defaults = { filters = { total_counts = { isin = [1000, 2000] } } }
`;
await steps.setWorkflow({ toml: EDIT_TOML });
const kdKey = steps.slotted.find((i) => i.slot === 'kd_stage').key;
const cKey = steps.slotted.find((i) => i.slot === 'kd_counts').key;
const mKey = steps.slotted.find((i) => i.slot === 'kd_many').key;
const P0 = steps.panels[kdKey];
eq(P0.columns.map((c) => [c.column, c.op, c.value, c.default, controlOf(c)]), [['stage', 'isin', ['E6.5'], ['E6.5'], 'chips'], ['is_doublet', 'isin', [false], [false], 'bool']], 'the slot\'s columns: chips for stage, True | False for is_doublet');
eq(P0.columns[0].options.includes('E7.0'), true, 'stage\'s values to pick');
const cc = steps.panels[cKey].columns[0];
eq([cc.op, controlOf(cc), typeof cc.min, typeof cc.max, cc.min < cc.max], ['between', 'range', 'number', 'number', true], 'total_counts between: its range');
eq([steps.panels[mKey].columns[0].options, controlOf(steps.panels[mKey].columns[0])], [null, 'readonly'], 'more than 100 values: read-only');

// edits through the step's values (what the panel does): one panel_state after the last within 200 ms, the whole filters
const calls = [];
const realCall2 = runtime.backend.call;
runtime.backend.call = (method, params, opts) => {
  if (method === 'step.panel_state' && params.step === 'filter_rows') calls.push(JSON.parse(JSON.stringify(params)));
  return realCall2(method, params, opts);
};
const edit = (key, column, value) => steps.setValue(key, 'filters', editedFilters(steps.panels[key].columns, steps.values[key]?.filters, column, value));
calls.length = 0;
edit(kdKey, 'stage', ['E6.5', 'E7.0']);
await new Promise((r) => setTimeout(r, 50));
edit(kdKey, 'stage', ['E6.5', 'E7.0', 'E7.25']);
await new Promise((r) => setTimeout(r, 50));
edit(kdKey, 'is_doublet', [true]);
await new Promise((r) => setTimeout(r, 120));
eq(calls.length, 0, 'debounced: nothing sent while editing');
await until(() => calls.length > 0 && !steps.refreshing[kdKey], 'the edit sent');
const want = { stage: { isin: ['E6.5', 'E7.0', 'E7.25'] }, is_doublet: { isin: [true] } };
eq(calls.map((c) => [c.slot, c.params]), [['kd_stage', { filters: want }]], 'one panel_state, the whole filters, for the slot');
const P1 = steps.panels[kdKey];
const sc = await realCall2('selection.count', { filters: want });
eq([P1.selected, P1.columns[0].value, P1.columns[1].value, P1.columns[0].default], [sc.selected, want.stage.isin, [true], ['E6.5']], 'kept and counted again: the panel\'s count and values');
eq(keepDropView(P1, basisName).count, `Keeps ${sc.selected.toLocaleString('en-US')} of ${P1.n_obs.toLocaleString('en-US')}${NB}cells`, 'the count line');
eq(kdEdited(P1.columns, steps.values[kdKey].filters), true, 'Reset shows');

// Show on plot follows the edited values
ui.section = 'analyze';
ui.openTab('step');
steps.sel = kdKey;
await keepDropPreview.toggle(kdKey);
eq(keepDropPreview.active?.kept, P1.kept, 'the preview: the edited values\' cells');
edit(kdKey, 'stage', ['E6.5']);
await until(() => calls.length > 1 && !steps.refreshing[kdKey], 'second edit');
await until(() => keepDropPreview.active?.kept === steps.panels[kdKey].kept && !keepDropPreview.pending, 'the mask again');
eq(keepDropPreview.active.kept, steps.panels[kdKey].kept, 'the preview follows the edit');
keepDropPreview.off();

// Reset: unset filters, back to the workflow's values
calls.length = 0;
steps.unsetValue(kdKey, 'filters');
await until(() => calls.length > 0 && !steps.refreshing[kdKey], 'reset sent');
eq([calls[0].unset, calls[0].params], [['filters'], {}], 'Reset: unset ["filters"], nothing else sent');
const P2 = steps.panels[kdKey];
eq([P2.columns.map((c) => c.value), kdEdited(P2.columns, steps.values[kdKey].filters), P2.selected], [[['E6.5'], [false]], false, P0.selected], 'the workflow\'s values again; no Reset');

// the run takes the edited values; History writes them
edit(kdKey, 'stage', ['E6.5', 'E7.0']);
await until(() => !steps.refreshing[kdKey] && steps.panels[kdKey].columns[0].value.length === 2, 'edit before the run');
const nRun = steps.panels[kdKey].selected;
eq(await steps.run(kdKey), true, 'the slot ran');
const re = dataset.summary.history.at(-1);
eq([re.slot, re.params.filters, re.params.n], ['kd_stage', { stage: { isin: ['E6.5', 'E7.0'] }, is_doublet: { isin: [false] } }, nRun], 'its entry: the edited values');
const rrow = historyRows({ entries: dataset.summary.history, attempts: steps.attempts, load: null, label: (s, slot, sl) => steps.historyLabel(s, slot, sl), duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null }).at(-1);
eq([rrow.step, rrow.params.startsWith('stage is one of E6.5, E7.0 · is_doublet is false · ')], ['Keep early stages', true], 'History: the slot\'s label, the values used');

// a workflow switch forgets the edits (sclab's set_workflow; the app does not send them again)
edit(cKey, 'total_counts', [2000, 3000]);
await until(() => !steps.refreshing[cKey] && JSON.stringify(steps.panels[cKey].columns[0].value) === '[2000,3000]', 'range edit');
await steps.setWorkflow({ key: 'standard' });
await steps.setWorkflow({ toml: EDIT_TOML });
eq(steps.panels[cKey].columns[0].value, [1000, 5000], 'back to the workflow: its values');
runtime.backend.call = realCall2;

// ---------- a slot with missing values, edited and run (sclab dev111) ----------
const NA_TOML = `sclab_workflow = 1
name = "Keep / Drop NA"

[[steps]]
step = "filter_rows"
id = "kd_na"
label = "Keep early or unstaged"
defaults = { filters = { stage = { isin = ["E6.5"], na = true }, leiden = { notna = true } } }
`;
eq((await steps.setWorkflow({ toml: NA_TOML })).warnings, [], 'the NA slot imported without warnings');
const naKey = steps.slotted.find((i) => i.slot === 'kd_na').key;
const panelNow = () => steps.panels[naKey];
await until(() => panelNow()?.columns?.length === 2, 'the NA slot\'s panel');
eq(panelNow().columns.map((c) => [c.column, c.op, c.value, c.na]), [['stage', 'isin', ['E6.5'], true], ['leiden', 'notna', true, undefined]], 'its columns');
steps.setValue(naKey, 'filters', editedFilters(panelNow().columns, steps.values[naKey]?.filters, 'stage', ['E6.5', 'E7.5']));
await until(() => panelNow().columns[0].value.length === 2, 'the edit counted');
eq([panelNow().params.filters.value, panelNow().columns[0].na], [{ stage: { isin: ['E6.5', 'E7.5'], na: true }, leiden: { notna: true } }, true], 'the edit kept na');
eq(keepDropView(panelNow(), basisName).lines, ['stage is one of E6.5, E7.5 or NA', 'leiden is not NA'], 'the panel\'s lines');

console.log(`ok · ${n} checks`);
process.exit(0);
