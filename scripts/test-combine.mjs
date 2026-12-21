// Doublet Detection's "Combine calls" area in node: the pure view (state/combine: enabled or disabled, methods run or not,
// reasons, tooltips, the success line) and the state against the mock backend (state/doublets): the hidden step's schema
// rides with Doublet Detection's and is no step of the row, the area follows a detection run and a Combine, Combine is a
// job and colors the plot by doublet_label, Drop doublets goes through Drop selected's dialog, job, toast and marks, and
// "Combine Doublet Calls" renders in History. Vite bundles the state with the Svelte plugin (runes compile); no DOM.
//
//   node scripts/test-combine.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'combine-state-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/combine-state.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { combineView, okLineOf, dropLine, NO_DETECTION, NO_DOUBLETS, NOT_RUN, RULE_HINTS, doublets, selectRun, dataset, runtime, steps, plots, toasts, ui, openPending, keptToast, ranMarks, historyRows } = S;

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

// ---------- the view, pure ----------
const ALL = ['doubletdetection', 'scDblFinder', 'scrublet'];
const panel = (o = {}) => ({
  params: {
    rule: { value: 'any', visible: true, enabled: true, options: [['any', 'any'], ['majority', 'majority'], ['all', 'all']] },
    methods: { value: o.sel ?? ['scrublet'], visible: true, enabled: true, options: (o.ran ?? ['scrublet']).map((m) => [m, m]) },
  },
  unavailable: null,
  reason: o.reason ?? null,
  n_doublets: o.n ?? 0,
  combined: 'combined' in o ? o.combined : { rule: 'any', methods: ['scrublet'] },
  actions: {},
});
const base = { locked: false, stepOk: true, panel: panel(), values: {}, all: ALL, dropShown: true };
const chips = (v) => v.methods.map((m) => [m.name, m.on, m.off, m.tip]);

let v = combineView({ ...base, panel: null, stepOk: false });
eq([v.off, v.reason, v.okLine, v.canCombine, v.canDrop], [true, NO_DETECTION, '', false, false], 'nothing run: disabled, "Run a detection method first"');
eq(chips(v), ALL.map((m) => [m, false, true, NOT_RUN]), 'nothing run: every method listed, disabled, "Not run yet"');
eq([v.dropTip, v.combineTip], [NO_DETECTION, NO_DETECTION], 'nothing run: the buttons say why');
v = combineView({ ...base, panel: panel({ ran: [], sel: [], combined: null }), stepOk: false });
eq([v.off, v.reason], [true, NO_DETECTION], 'a panel without calls: the same');

v = combineView({ ...base, panel: panel({ n: 312, combined: { rule: 'any', methods: ['scrublet'] } }) });
eq([v.off, v.reason, v.canCombine, v.canDrop], [false, '', true, true], 'scrublet run: enabled');
eq(chips(v), [['doubletdetection', false, true, NOT_RUN], ['scDblFinder', false, true, NOT_RUN], ['scrublet', true, false, '']], 'methods: the one run enabled and checked, the others disabled "Not run yet"');
eq(v.okLine, 'Combined: 312\u00a0doublets (any of 1\u00a0method)', 'success line, one method');
eq(v.dropTip, 'Removes 312\u00a0cells called doublet', 'Drop doublets tooltip with the count');
eq([v.rule, v.ruleOptions.map((o) => o.label), v.ruleHint], ['any', ['any', 'majority', 'all'], 'called by at least one method'], 'rule: any, hint');
eq([RULE_HINTS.all, RULE_HINTS.majority], ['called by every selected method', 'called by more than half of the selected methods'], 'rule hints');
eq(combineView({ ...base, values: { rule: 'all' } }).ruleHint, 'called by every selected method', 'the form value picks the hint');
eq(okLineOf(1, { rule: 'all', methods: ['a', 'b'] }), 'Combined: 1\u00a0doublet (all of 2\u00a0methods)', 'singular doublet, plural methods');
eq(dropLine({ rule: 'any', methods: ['scDblFinder', 'scrublet'] }), 'Called doublet by any of scDblFinder, scrublet · recorded in History', 'confirm line');
eq(dropLine(null), 'Called doublet · recorded in History', 'confirm line before a combine');

v = combineView({ ...base, panel: panel({ n: 0 }) });
eq([v.canDrop, v.dropTip, v.canCombine], [false, NO_DOUBLETS, true], 'no cell called doublet: Drop doublets disabled, its tooltip');
v = combineView({ ...base, panel: panel({ ran: ['scrublet', 'scDblFinder'], sel: ['scrublet'], n: 5 }), values: { methods: ['scDblFinder'] } });
eq(chips(v), [['doubletdetection', false, true, NOT_RUN], ['scDblFinder', true, false, ''], ['scrublet', false, false, '']], 'the form value decides which chips are checked');

v = combineView({ ...base, locked: true, panel: panel({ n: 312 }) });
eq([v.off, v.canCombine, v.canDrop, v.reason, v.okLine], [true, false, false, '', 'Combined: 312\u00a0doublets (any of 1\u00a0method)'], 'busy / view only: all disabled, the success line stays');
eq(v.methods.every((m) => m.off), true, 'busy: chips disabled');
v = combineView({ ...base, stepOk: false, panel: panel({ n: 312 }) });
eq([v.off, v.reason, v.okLine, v.canCombine, v.canDrop], [true, NO_DETECTION, '', false, false], 'the step not ok: disabled, reason');
v = combineView({ ...base, panel: panel({ reason: 'Choose at least one method', sel: [], n: 3 }) });
eq([v.off, v.canCombine, v.reason, v.okLine, v.canDrop], [false, false, 'Choose at least one method', '', true], 'no method chosen: sclab reason, Combine disabled, Drop still works on the last combine');
v = combineView({ ...base, panel: panel({ combined: null }) });
eq([v.okLine, v.reason], ['', ''], 'before a combine: no success line');
v = combineView({ ...base, dropShown: false, panel: panel({ n: 4 }) });
eq([v.dropShown, v.canDrop], [false, false], 'a Zarr in view only: Drop doublets not offered');
eq(combineView({ ...base, panel: { ...panel(), params: { rule: panel().params.rule, methods: { ...panel().params.methods, options: ['x'].map((m) => [m, m]), value: ['x'] } } } }).methods.map((m) => m.name), [...ALL, 'x'], 'a method run that the list lacks follows it');

// History marks: the hidden combine step is no step to mark
const hist = [
  { step: 'QC', status: 'success', shape_after: [100, 10] },
  { step: 'Doublet Detection', status: 'success', shape_after: [100, 10] },
  { step: 'Combine Doublet Calls', status: 'success', shape_after: [100, 10] },
  { step: 'filter_rows', status: 'success', shape_after: [90, 10] },
];
eq([...ranMarks(hist, 90).keys()], ['QC', 'Doublet Detection'], 'Combine Doublet Calls is not marked, Doublet Detection is');
eq(keptToast(true, 10, ranMarks(hist, 90).size, 100), 'Dropped 10\u00a0cells · 2\u00a0earlier steps ran on 100\u00a0cells', 'the toast counts the steps of the row only');

// ---------- the state, against the mock ----------
const calls = [];
const realCall = runtime.backend.call.bind(runtime.backend);
const seen = [];
runtime.backend.call = (method, params, opts) => {
  calls.push([method, params]);
  if (steps.busy) seen.push([method, steps.job.step, doublets.view?.off]);
  return realCall(method, params, opts);
};

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');

eq(steps.list.some((s) => s.name === 'combine_doublets'), false, 'the hidden step is not in the step list');
eq(steps.items.some((i) => i.step.name === 'combine_doublets'), false, 'nor a step of the row');
eq(doublets.schema?.name, 'combine_doublets', 'its schema comes with Doublet Detection');
eq(doublets.schema.params.map((p) => p.name), ['rule', 'methods'], 'rule and methods');
eq(doublets.schema.actions.map((a) => [a.name, a.style]), [['drop_doublets', 'danger']], 'Drop doublets, danger');
const ddKey = steps.items.find((i) => i.step.name === 'doublet_detection').key;
eq(steps.schema(ddKey).params.map((p) => p.name), ['flavor', 'backend', 'n_iters', 'override_layer', 'layer'], 'the mock names Doublet Detection\'s parameter flavor, as sclab');
await until(() => doublets.panel !== null, 'panel');
eq([doublets.view.off, doublets.view.reason], [true, NO_DETECTION], 'before any detection: disabled');
eq(doublets.panel.n_doublets, 0, 'no doublets');

// a detection run: sclab combines after it, the area follows, the plot is colored by doublet_label
await runtime.backend.call('packages.install', { feature: 'scrublet' });
await steps.load();
await steps.loadMethods(ddKey);
steps.setDetChecked(ddKey, ['scrublet']); // Doublet detection's Methods (the mock records the params it is sent, as sclab records the resolved ones)
await steps.run(ddKey);
await until(() => doublets.view?.methods.some((m) => m.on) && !steps.busy, 'area after the detection run');
v = doublets.view;
eq(chips(v), [['scrublet', true, false, ''], ['scDblFinder', false, true, NOT_RUN], ['doubletdetection', false, true, NOT_RUN]], 'after scrublet: it is checked, the others "Not run yet" (the Flavor order, scrublet first)');
eq([v.off, v.canCombine, v.rule], [false, true, 'any'], 'enabled after a run');
const n1 = doublets.panel.n_doublets;
eq(n1 > 0, true, `${n1}\u00a0cells called doublet`);
eq(v.okLine, `Combined: ${n1.toLocaleString('en-US')}\u00a0doublets (any of 1\u00a0method)`, 'success line after the auto-combine');
eq(dataset.summary.history.map((h) => h.step).slice(-2), ['Doublet Detection', 'Combine Doublet Calls'], 'History: the detection, then the auto-combine');
eq(plots.colorBy?.column, 'scrublet_label', 'after the detection the plot shows the flavor\'s call (stepPlot; the area leaves that rule alone)');
eq(v.dropTip, `Removes ${n1.toLocaleString('en-US')}\u00a0cells called doublet`, 'tooltip with the count');

// a second method: its chip enables and is selected, "any of 2"
steps.setDetChecked(ddKey, ['scDblFinder']);
await steps.run(ddKey);
await until(() => doublets.view?.methods.filter((m) => m.on).length === 2 && !steps.busy, 'two methods');
v = doublets.view;
eq(chips(v).filter((c) => c[1]).map((c) => c[0]), ['scrublet', 'scDblFinder'], 'both run: both checked');
eq(v.okLine.endsWith('(any of 2\u00a0methods)'), true, 'any of 2\u00a0methods');
const nAny = doublets.panel.n_doublets;

// Rule all, then Combine: a job, a new History row, the plot colored by doublet_label
plots.pickColumn('leiden');
eq(plots.colorBy?.column, 'leiden', 'the plot is colored by leiden again');
doublets.setRule('all');
await until(() => doublets.values.rule === 'all' && doublets.panel?.params.rule.value === 'all', 'rule all');
eq(doublets.view.ruleHint, 'called by every selected method', 'the hint follows the rule');
const hLen = dataset.summary.history.length;
seen.length = 0;
const run = doublets.combine();
await until(() => steps.busy, 'Combine is a job');
eq([steps.job.step, doublets.view.off, doublets.view.canCombine, doublets.view.canDrop], ['Combine calls', true, false, false], 'during the job: the area is disabled, the job card says Combine calls');
eq(await run, true, 'Combine ran');
await until(() => doublets.panel?.combined?.rule === 'all' && !steps.busy, 'combined with all');
const last = dataset.summary.history[dataset.summary.history.length - 1];
eq([dataset.summary.history.length, last.step, last.params], [hLen + 1, 'Combine Doublet Calls', { rule: 'all', methods: ['scrublet', 'scDblFinder'] }], 'History: one Combine Doublet Calls row with the rule and methods');
const nAll = doublets.panel.n_doublets;
eq(nAll <= nAny, true, `all (${nAll}) ≤ any (${nAny})`);
eq(doublets.view.okLine, `Combined: ${nAll.toLocaleString('en-US')}\u00a0${nAll === 1 ? 'doublet' : 'doublets'} (all of 2\u00a0methods)`, 'success line with the rule');
eq(plots.colorBy?.column, 'doublet_label', 'Combine colors the plot by doublet_label');
const rows = historyRows({ entries: dataset.summary.history, attempts: [], load: null, label: (s) => steps.historyLabel(s), duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null });
eq([rows[rows.length - 1].step, rows[rows.length - 1].params, rows[rows.length - 1].status], ['Combine Doublet Calls', 'rule=all, methods=[scrublet, scDblFinder]', 'success'], 'the History row renders');

// a method unchecked: Combine with the other one only; none: sclab's reason
doublets.toggleMethod('scDblFinder', false);
await until(() => doublets.view.methods.filter((m) => m.on).length === 1, 'one method checked');
doublets.toggleMethod('scrublet', false);
await until(() => doublets.view.reason === 'Choose at least one method', 'no method');
eq([doublets.view.canCombine, doublets.view.okLine], [false, ''], 'none checked: sclab\'s reason, Combine disabled');
doublets.toggleMethod('scrublet', true);
await until(() => doublets.view.canCombine, 'scrublet checked again');
doublets.setRule('any');
await until(() => doublets.panel?.params.rule.value === 'any' && doublets.view.canCombine, 'rule any');
eq(await doublets.combine(), true, 'Combine (any of scrublet)');
await until(() => !steps.busy && doublets.panel?.combined?.methods.join() === 'scrublet', 'combined scrublet');
const nScr = doublets.panel.n_doublets;
eq(nScr > 0, true, `${nScr}\u00a0doublets of scrublet alone`);

// Drop doublets: Drop selected's dialog, job, toast, marks
const total = dataset.summary.n_obs;
eq(doublets.view.dropTip, `Removes ${nScr.toLocaleString('en-US')}\u00a0cells called doublet`, 'Drop doublets tooltip');
await doublets.drop();
eq(selectRun.ask?.kind, 'drop', 'the Drop dialog opens');
eq(selectRun.askText(selectRun.ask), { title: `Drop ${nScr.toLocaleString('en-US')}\u00a0cells?`, line: 'Called doublet by any of scrublet · recorded in History' }, 'dialog title and line');
eq(selectRun.ask.params, { filters: { doublet_label: { isin: ['doublet'] } } }, 'filter_rows on doublet_label');
eq(calls.some(([m, p]) => m === 'selection.count' && p.drop === true && p.filters?.doublet_label), true, 'sclab\'s dry run first');
seen.length = 0;
const drop = selectRun.confirm();
await until(() => steps.busy, 'Drop is a job');
eq([steps.job.step, doublets.view.off], ['Drop doublets', true], 'job card from the moment of the confirm; the area is disabled');
eq(await drop, true, 'Drop ran');
eq(dataset.summary.n_obs, total - nScr, 'the new cell count');
eq(toasts.msgs[toasts.msgs.length - 1].text.startsWith(`Dropped ${nScr.toLocaleString('en-US')}\u00a0cells`), true, `toast: ${toasts.msgs[toasts.msgs.length - 1].text}`);
eq(steps.ranOn(ddKey) > 0 && steps.ranOn(ddKey) !== dataset.summary.n_obs, true, 'Doublet Detection is marked "Ran on N cells"');
const fr = dataset.summary.history[dataset.summary.history.length - 1];
eq([fr.step, fr.params.drop, fr.params.n], ['filter_rows', true, nScr], 'History: filter_rows, drop');
await until(() => doublets.panel?.n_doublets === 0 && !steps.busy, 'panel after the drop');
eq([doublets.view.canDrop, doublets.view.dropTip], [false, NO_DOUBLETS], 'no doublets left: disabled, "No cells called doublet"');

// view only: everything disabled
ui.viewOnly = true;
eq([doublets.view.off, doublets.view.canCombine, doublets.view.canDrop], [true, false, false], 'view only: disabled');
ui.viewOnly = false;

console.log(`ok · ${n} checks on the Combine calls area (mock backend)`);
process.exit(0);
