// Layer roles (designer's spec 2026-12-15) in node against the mock backend: the size check's Layer roles section
// (suggested roles, one Raw counts, Not whole numbers, Analyze with and its options and defaults, Decide later and
// "Open view-only", what Open sends; nothing for a file with X and counts), view only with no choice (the toast,
// "Set layer roles first" on every step but Layer roles), the step Layer roles (Apply, History text, the earlier-step
// mark), Transform layer (Rebuild counts held off, its notes, the new layer, History text), "Needs raw counts · see Layer
// roles", the choice recorded on the dataset (History load row, what a reopen sends). Vite bundles the stores (runes);
// no DOM, no Python (tests/py and scripts/check-expression.mjs cover the backend).
//
//   node scripts/test-expression.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'expression-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/expression.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {}, set download(v) {} }), body: { appendChild() {} } };
const { E, exprMarks, rowParams, datasets, dataset, runtime, steps, toasts, openPending } = await import(pathToFileURL(join(out, 'state.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};
const until = async (cond, what, ms = 60000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};

// ---------- pure: words, options, defaults, text, marks ----------
const R = { counts: 'Raw counts', lognorm: 'Log-normalized', scaled: 'Scaled', ignore: 'Ignore' };
eq(E.roleOptions({ raw: 'counts', logcounts: 'lognorm' }, 'logcounts'), [{ value: 'counts', label: 'Raw counts · raw has it', disabled: true }, { value: 'lognorm', label: R.lognorm }, { value: 'scaled', label: R.scaled }, { value: 'ignore', label: R.ignore }], 'one Raw counts: disabled in the other rows, with who has it');
eq(E.roleOptions({ raw: 'counts', logcounts: 'lognorm' }, 'raw').map((o) => o.label), Object.values(R), 'the row that has it: all four');
eq([E.notWhole('lognorm_reversible', 'counts'), E.notWhole('counts', 'counts'), E.notWhole('other', 'ignore')], [true, false, false], 'Not whole numbers: Raw counts on a non-integer matrix');
const names = ['X', 'logcounts', 'raw', 'scaled'];
const roles = { X: 'scaled', logcounts: 'lognorm', raw: 'counts', scaled: 'ignore' };
eq(E.analyzeOptions(names, roles, true).map((o) => o.label), ['X', 'logcounts', 'raw', 'Decide later'], 'Analyze with: X, the Raw counts and Log-normalized layers, Decide later');
eq(E.analyzeOptions(names, roles, true, false).map((o) => o.label), ['X', 'logcounts', 'raw'], 'the step: no Decide later once something qualifies');
eq(E.analyzeOptions(['scaled'], { scaled: 'ignore' }, false, false).map((o) => o.label), ['Decide later'], 'the step: Decide later while nothing qualifies');
eq([E.defaultAnalyze(names, { ...roles, X: 'lognorm' }, true), E.defaultAnalyze(names, roles, true), E.defaultAnalyze(['raw'], { raw: 'counts' }, false), E.defaultAnalyze(['s'], { s: 'scaled' }, false)], ['X', 'logcounts', 'raw', null], 'default: X if it qualifies, a Log-normalized layer, the Raw counts one, Decide later');
eq(E.defaultAnalyze(['X', 'lc'], { X: 'counts', lc: 'lognorm' }, true), 'lc', 'default: the Log-normalized matrix before a Raw counts X');
eq([E.SUGGESTED, E.suggestedTip('name', 'lognorm'), E.suggestedTip('content', 'counts'), E.suggestedTip('content', 'lognorm')], ['Suggested', 'Name and content agree', 'Content looks like raw counts', 'Content looks log-normalized'], 'the Suggested tag and its tooltips');
eq([E.CHOOSE_ROLE, E.UNSET_NOTE, E.anyUnset(['X', 'lc'], { lc: 'lognorm' }), E.anyUnset(['lc'], { lc: 'lognorm' })], ['Choose a role', 'Matrices without a role are ignored', true, false], 'unset rows: Choose a role, the note while any is unset');
eq([E.rawOtherLabel(18000), E.RAW_NOT_USABLE, E.RAW_OTHER_TIP], ['18,000 genes · differs from X', 'Not usable', 'adata.raw has a different gene set'], 'adata.raw with other genes: the muted row');
eq(E.analyzeNote('logcounts'), 'Steps read logcounts · nothing is copied', 'the note for a layer');
eq([E.openLabel({ roles: {}, analyze: null }, 'Open'), E.openLabel({ roles: {}, analyze: 'X' }, 'Open'), E.openLabel(null, 'Open')], ['Open view-only', 'Open', 'Open'], 'Decide later: Open view-only');
eq(E.setRole({ layers: [{ name: 'logcounts' }, { name: 'raw' }], has_x: false }, { roles: { logcounts: 'lognorm', raw: 'counts' }, analyze: 'logcounts' }, 'logcounts', 'ignore'), { roles: { logcounts: 'ignore', raw: 'counts' }, analyze: 'raw' }, 'a role change: Analyze with back to its default when no longer offered');
eq(rowParams('set_layer_roles', { roles: {}, analyze: 'logcounts', raw_counts: 'counts' }), 'analyze with logcounts · raw counts: counts', 'History: set_layer_roles');
eq(rowParams('transform_layer', { source: 'logcounts', operation: 'rebuild', new_name: 'counts', n_exact: 6558 }), 'counts ← rebuild(logcounts) · 6,558 exact', 'History: transform_layer');
eq(rowParams('QC', { min_counts: 50 }), 'min_counts=50', 'other steps unchanged');
const ok = (step, extra = {}) => ({ step, params: {}, status: 'success', ...extra });
eq([...exprMarks([ok('QC'), ok('PCA'), ok('set_layer_roles'), ok('UMAP')])], ['QC', 'PCA'], 'marks: the steps that ran before Layer roles');
eq([...exprMarks([ok('QC'), ok('set_layer_roles'), ok('QC')])], [], 'marks: a rerun clears');
eq([...exprMarks([ok('QC'), ok('transform_layer', { params: { role: 'scaled', analyze: false } })])], [], 'marks: a Transform layer that changed no role');
eq([...exprMarks([ok('QC'), ok('transform_layer', { params: { role: 'counts', analyze: false } })])], ['QC'], 'marks: a new Raw counts layer');
eq(E.ROLES_TIP, 'Ran before layer roles changed · rerun to update', 'the mark tooltip');

// ---------- the size check: a file with X and counts shows nothing new ----------
await runtime.boot();
const sent = [];
const ran = [];
const realCall = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = (method, params, opts) => {
  if (method === 'dataset.open') sent.push(params);
  if (method === 'step.run') ran.push(params);
  return realCall(method, params, opts);
};
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
eq([dataset.pending.info.expression ?? null, dataset.pending.expression], [null, null], 'a file with X and counts: no section');
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open pbmc');
eq(['roles' in sent[0], 'analyze' in sent[0], dataset.summary.expression ?? null, dataset.reopenChoice(), dataset.rolesPending], [false, false, null, {}, false], 'nothing new sent, nothing recorded');

// ---------- no X: the section, its suggestions, Open sends them ----------
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/noxraw.h5ad' });
const info = dataset.pending.info.expression;
eq([info.show, info.layers.map((l) => [l.name, l.label, l.hint])], [true, [['logcounts', 'Log-normalized · reversible', 'name'], ['raw', 'Integer counts', 'name']]], 'noxraw: the section with each matrix, what was detected, Suggested (name and content agree)');
eq({ ...dataset.pending.expression }, { roles: { logcounts: 'lognorm', raw: 'counts' }, analyze: 'logcounts' }, 'prefilled: the inferred roles, Analyze with logcounts');
eq([E.INTRO, E.SECTION_TITLE], ['Not saved by sclab · check what each matrix holds', 'Layer roles'], 'the section title and intro');
sent.length = 0;
await openPending(null);
await until(() => !dataset.pending && !steps.busy, 'open noxraw');
eq([sent[0].roles, sent[0].analyze], [{ logcounts: 'lognorm', raw: 'counts' }, 'logcounts'], 'Open sends the roles and Analyze with');
eq([dataset.summary.expression.open.text, dataset.rolesPending, dataset.summary.open_warnings ?? null], ['analyze with logcounts · raw counts: raw', false, null], 'recorded, not view only, no toast');
eq([dataset.reopenChoice(), datasets.current.expression], [{ roles: { logcounts: 'lognorm', raw: 'counts' }, analyze: 'logcounts' }, { roles: { logcounts: 'lognorm', raw: 'counts' }, analyze: 'logcounts' }], 'a reopen of the source sends the same roles');

// ---------- nothing inferred, conflicts, adata.raw with other genes ----------
for (const [file, roles, analyze, label] of [
  ['unnamed.h5ad', {}, null, 'Open view-only'],
  ['nocounts.h5ad', { scaled: 'scaled' }, null, 'Open view-only'],
  ['rawother.h5ad', {}, null, 'Open view-only'],
]) {
  datasets.add();
  await dataset.prepare({ kind: 'url', url: `http://example.test/${file}` });
  const ex = dataset.pending.info.expression;
  eq([ex.show, { ...dataset.pending.expression.roles }, dataset.pending.expression.analyze, E.openLabel(dataset.pending.expression, 'Open'), E.anyUnset(ex.layers.map((l) => l.name), dataset.pending.expression.roles)], [true, roles, analyze, label, true], `${file}: unset rows (Choose a role), Decide later, Open view-only`);
  if (file === 'rawother.h5ad') eq([ex.layers.map((l) => l.conflict ?? null), ex.raw_other], [[null, 'Named counts · not whole numbers'], { name: 'raw', n_vars: 18000 }], 'rawother: the amber conflict, adata.raw not usable');
}

// ---------- Decide later: view only, the step Layer roles makes it analyzable ----------
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/nox.h5ad' });
dataset.pending.expression = { ...dataset.pending.expression, analyze: null };
sent.length = 0;
await openPending(null);
await until(() => !dataset.pending && !steps.busy, 'open nox, Decide later');
eq([sent[0].analyze, dataset.rolesPending, dataset.summary.open_warnings ?? null], [null, true, null], 'Decide later: view only, no toast (it was chosen)');
const rolesItem = steps.items.find((i) => i.step.name === 'set_layer_roles');
const tfItem = steps.items.find((i) => i.step.name === 'transform_layer');
eq([rolesItem.label, rolesItem.step.run_label, tfItem.label, tfItem.step.run_label], ['Layer roles', 'Apply', 'Transform layer', 'Create layer'], 'the steps: Layer roles · Apply, Transform layer · Create layer');
const qc = steps.items.find((i) => i.step.name === 'qc').key;
steps.pick(qc);
await until(() => !!steps.panels[qc], 'QC panel');
eq([steps.reasons(qc).blocked, steps.canRun(qc)], ['Set layer roles first', false], 'view only: QC says Set layer roles first');
steps.pick(rolesItem.key);
await until(() => !!steps.panels[rolesItem.key], 'Layer roles panel');
let panel = steps.panels[rolesItem.key];
eq([panel.layer_roles.pending, panel.layer_roles.matrices.map((m) => m.name), panel.params.roles.value, panel.params.analyze.value], [true, ['logcounts', 'scaled'], { logcounts: 'lognorm', scaled: 'scaled' }, 'logcounts'], 'the panel: the matrices, the roles, Analyze with');
eq(steps.canRun(rolesItem.key), true, 'Layer roles runs in view only');
eq(await steps.run(rolesItem.key), true, 'Apply');
await until(() => !steps.busy, 'Apply done');
let entry = dataset.summary.history[dataset.summary.history.length - 1];
eq([entry.step, rowParams(entry.step, entry.params), dataset.rolesPending], ['set_layer_roles', 'analyze with logcounts · no raw counts', false], 'History, no longer view only');
steps.pick(qc);
steps.setValue(qc, 'min_counts', 400);
await until(() => steps.panels[qc]?.reason === E.NEEDS_COUNTS, 'QC reason');
eq(steps.reasons(qc).blocked, 'Needs raw counts · see Layer roles', 'no Raw counts: QC says so, linked');

// ---------- Transform layer: rebuild counts from logcounts ----------
steps.pick(tfItem.key);
await until(() => !!steps.panels[tfItem.key], 'Transform layer panel');
panel = steps.panels[tfItem.key];
eq([panel.params.source.value, panel.params.operation.value, panel.params.new_name.value, panel.params.role.value], ['logcounts', 'rebuild', 'counts', 'counts'], 'prefilled: logcounts, Rebuild counts, counts, Raw counts');
eq([panel.transform.exact_note, panel.params.keep_exact.label, panel.params.keep_exact.visible, panel.transform.rebuild_reason], ['6,505 of 8,057 cells exact · the rest rounded', 'Keep only the 6,505 exact cells', true, null], 'the note and the checkbox');
eq(panel.params.source.options.map((o) => o[0]), ['logcounts · Log-normalized', 'scaled · Scaled'], 'Source: each matrix with its role');
steps.setValue(tfItem.key, 'source', 'scaled');
await until(() => steps.panels[tfItem.key]?.params.source.value === 'scaled', 'source scaled');
eq([steps.panels[tfItem.key].transform.rebuild_reason, steps.panels[tfItem.key].params.operation.value], ['Needs a reversible log-normalized layer', 'copy'], 'not reversible: Rebuild counts held off');
steps.setValue(tfItem.key, 'source', 'logcounts');
steps.setValue(tfItem.key, 'operation', 'rebuild');
steps.setValue(tfItem.key, 'new_name', 'logcounts');
await until(() => steps.panels[tfItem.key]?.reason === 'Name already used', 'name used');
steps.setValue(tfItem.key, 'new_name', 'counts');
await until(() => steps.panels[tfItem.key]?.reason == null && steps.panels[tfItem.key]?.params.source.value === 'logcounts', 'name ok');
// a value of false (scType's Weight column "None") is a value: kept in the form, sent as false, not null or ''
steps.setValue(tfItem.key, 'keep_exact', false);
await until(() => steps.panels[tfItem.key]?.params.keep_exact.value === false, 'keep_exact false');
eq(steps.values[tfItem.key].keep_exact, false, 'false stays false in the form');
eq(await steps.run(tfItem.key), true, 'Create layer');
eq(ran.at(-1).params.keep_exact, false, 'false is sent as false');
await until(() => !steps.busy, 'Create layer done');
entry = dataset.summary.history[dataset.summary.history.length - 1];
eq([rowParams(entry.step, entry.params), dataset.summary.expression.counts_layer], ['counts ← rebuild(logcounts) · 6,505 exact', 'counts'], 'History; counts is Raw counts');
steps.pick(qc);
steps.setValue(qc, 'min_counts', 300);
await until(() => steps.panels[qc]?.reason !== E.NEEDS_COUNTS, 'QC unblocked');
eq(await steps.run(qc), true, 'QC runs with the rebuilt counts');
await until(() => !steps.busy, 'QC done');
eq(steps.exprMarked(qc), false, 'no mark before the roles change');
steps.pick(rolesItem.key);
await until(() => !!steps.panels[rolesItem.key], 'Layer roles panel again');
steps.setValue(rolesItem.key, 'roles', { logcounts: 'lognorm', scaled: 'ignore', counts: 'ignore' });
await until(() => steps.panels[rolesItem.key]?.params.roles.value?.counts === 'ignore', 'roles changed');
eq(await steps.run(rolesItem.key), true, 'Apply again');
await until(() => !steps.busy, 'Apply done');
eq([steps.exprMarked(qc), steps.exprMarked(rolesItem.key)], [true, false], 'QC ran before the roles changed: marked; the step itself never');

// ---------- no dialog (nothing sent): the confident roles applied, no toast ----------
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/nox2.h5ad' });
dataset.pending.expression = null;
sent.length = 0;
await openPending(null);
await until(() => !dataset.pending && !steps.busy, 'open nox2, nothing sent');
eq(['roles' in sent[0], dataset.rolesPending, dataset.summary.open_warnings ?? null, dataset.summary.expression.open.text], [false, false, null, 'analyze with logcounts · no raw counts'], 'no dialog: the confident roles, not view only');

// ---------- no X, nothing inferred, nothing chosen (no dialog): view only, the toast ----------
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/unnamed2.h5ad' });
dataset.pending.expression = null;
sent.length = 0;
await openPending(null);
await until(() => !dataset.pending && !steps.busy, 'open unnamed2, nothing chosen');
eq(['roles' in sent[0], dataset.rolesPending, dataset.summary.open_warnings], [false, true, ['Set layer roles first']], 'nothing chosen: view only, the toast');
eq(toasts.msgs.filter((m) => m.kind === 'warning').map((m) => m.text), ['Set layer roles first'], 'one warning toast, only here');

console.log(`ok · ${n} checks on Layer roles (mock backend)`);
process.exit(0);
