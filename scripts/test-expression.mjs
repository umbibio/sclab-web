// Expression data (designer's spec 2026-12-15) in node against the mock backend: the size check's section for files with
// no X or no counts layer (options with their kinds, defaults, the note under Counts, Keep only the exact cells, the
// choice Open sends; nothing new for a file with X and counts), the choice recorded on the dataset (History load row,
// what a reopen sends), the Expression data step (its panel, Apply, the History text), the earlier-step mark after it,
// and "Needs counts · set them in Expression data" while Counts is None. Vite bundles the stores (runes); no DOM, no
// Python (tests/py covers the backend).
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

// ---------- pure: text, keys, marks ----------
eq(E.expressionText('logcounts', { rebuild: 'logcounts' }, 6505, 8057), 'X ← logcounts · counts rebuilt (6,505 exact)', 'text: rebuild');
eq(E.expressionText('logcounts', { rebuild: 'logcounts', keep_exact: true }, 6505, 8057), 'X ← logcounts · counts rebuilt (6,505 exact, rest dropped)', 'text: rebuild, the rest dropped');
eq(E.expressionText(null, { layer: 'raw' }), 'X kept · counts ← raw', 'text: X kept, a layer');
eq(E.expressionText('X', { none: true }), 'X kept · no counts', 'text: "X" is X kept; no counts');
eq([E.countsKey({ layer: 'raw' }), E.countsKey({ rebuild: 'lc', keep_exact: true }), E.countsKey({ none: true })], ['layer:raw', 'rebuild:lc', 'none'], 'counts keys');
eq([E.countsFromKey('layer:raw'), E.countsFromKey('rebuild:lc', true), E.countsFromKey('rebuild:lc'), E.countsFromKey('none', true)], [{ layer: 'raw' }, { rebuild: 'lc', keep_exact: true }, { rebuild: 'lc' }, { none: true }], 'keys back to choices');
eq(rowParams('set_expression', { x_layer: 'logcounts', counts: 'rebuild:logcounts', keep_exact: false, n_exact: 6505, n_cells: 8057 }), 'X ← logcounts · counts rebuilt (6,505 exact)', 'History row of the step');
eq(rowParams('QC', { min_counts: 50 }), 'min_counts=50', 'other steps unchanged');
const ok = (step, extra = {}) => ({ step, params: {}, status: 'success', ...extra });
eq([...exprMarks([ok('QC'), ok('PCA'), ok('set_expression'), ok('UMAP')])], ['QC', 'PCA'], 'marks: the steps that ran before set_expression');
eq([...exprMarks([ok('QC'), ok('set_expression'), ok('QC')])], [], 'marks: a rerun clears');
eq([...exprMarks([ok('QC'), ok('filter_rows'), ok('set_expression', { status: 'failed' })])], [], 'marks: a failed set_expression, selection steps: none');
eq([...exprMarks([ok('PCA'), ok('PCA', { slot: 'pca_2' }), ok('set_expression')])], ['PCA', 'PCA|pca_2'], 'marks: slots have their own key');
eq([E.isNeedsCounts('Needs counts · set them in Expression data'), E.isNeedsCounts('Needs PCA'), E.NEEDS_COUNTS_HEAD + E.NEEDS_COUNTS_LINK], [true, false, E.NEEDS_COUNTS], 'the reason that links to the step');

// ---------- the size check: a file with X and counts shows nothing new ----------
await runtime.boot();
const sent = [];
const realCall = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = (method, params, opts) => {
  if (method === 'dataset.open') sent.push(params);
  return realCall(method, params, opts);
};
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
eq([dataset.pending.info.expression ?? null, dataset.pending.expression], [null, null], 'a file with X and counts: no section');
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open pbmc');
eq(['x_layer' in sent[0], 'counts' in sent[0], dataset.summary.expression ?? null, dataset.reopenChoice()], [false, false, null, {}], 'nothing new sent, nothing recorded');

// ---------- no X, logcounts reversible for 6,505 of 8,057 cells ----------
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/nox.h5ad' });
const info = dataset.pending.info.expression;
eq([info.show, info.headline], [true, 'No X and no counts layer in the file'], 'nox: the section shows with its headline');
eq(E.xOptions(info), [{ value: 'logcounts', label: 'logcounts · Log-normalized · reversible' }, { value: 'scaled', label: 'scaled · Scaled or other' }], 'Use as X: every layer with its kind (no X)');
eq(E.countsOptions(info).map((o) => o.label), ['Rebuild from logcounts', 'None'], 'Counts: Rebuild from the reversible layer, None');
eq({ ...dataset.pending.expression }, { x: 'logcounts', counts: 'rebuild:logcounts', keepExact: false }, 'defaults: logcounts as X, rebuild');
eq([E.countsNote(info, 'rebuild:logcounts'), E.keepExactLabel(info, 'rebuild:logcounts')], ['6,505 of 8,057 cells exact · the rest rounded', 'Keep only the 6,505 exact cells'], 'partial rebuild: the note and the checkbox');
eq([E.countsNote(info, 'none'), E.keepExactLabel(info, 'none')], ['Steps that need counts are off', null], 'None: its note, no checkbox');
eq(E.choiceOf(info, { x: 'logcounts', counts: 'none', keepExact: true }), { x_layer: 'logcounts', counts: { none: true } }, 'keep exact only goes with a rebuild');
dataset.pending.expression.keepExact = true;
sent.length = 0;
await openPending(null);
await until(() => !dataset.pending && !steps.busy, 'open nox');
eq([sent[0].x_layer, sent[0].counts], ['logcounts', { rebuild: 'logcounts', keep_exact: true }], 'Open sends the choice');
const note = dataset.summary.expression;
eq([note.auto, note.open.text, dataset.summary.open_warnings ?? null], [false, 'X ← logcounts · counts rebuilt (6,505 exact, rest dropped)', null], 'recorded, no toast: the choice replaces it');
eq([dataset.reopenChoice(), datasets.current.expression], [{ x_layer: 'logcounts', counts: { rebuild: 'logcounts', keep_exact: true } }, { x_layer: 'logcounts', counts: { rebuild: 'logcounts', keep_exact: true } }], 'a reopen of the source sends the same choice');

// ---------- the Expression data step ----------
const ex = steps.items.find((i) => i.step.name === 'set_expression');
eq([ex.label, ex.step.run_label, ex.step.category, steps.catalog.some((g) => g.rows.some((r) => r.key === ex.key))], ['Expression data', 'Apply', 'processing', true], 'the step: Expression data, Apply, in the catalog');
steps.pick(ex.key);
await until(() => !!steps.panels[ex.key], 'Expression data panel');
let panel = steps.panels[ex.key];
eq([panel.params.x_layer.value, panel.params.counts.value, panel.expression.counts_note], ['logcounts', 'rebuild:logcounts', '6,505 of 8,057 cells exact · the rest rounded'], 'the panel shows the current choice and its note');
eq([panel.params.keep_exact.visible, panel.params.keep_exact.label], [true, 'Keep only the 6,505 exact cells'], 'partial rebuild: the checkbox');

// QC runs while there are counts, then Counts None: QC needs counts, its reason links to the step
const qc = steps.items.find((i) => i.step.name === 'qc').key;
steps.pick(qc);
await until(() => !!steps.panels[qc], 'QC panel');
eq(await steps.run(qc), true, 'QC runs with counts rebuilt');
await until(() => !steps.busy, 'QC done');
eq(steps.exprMarked(qc), false, 'no mark before Expression data changed');
steps.pick(ex.key);
steps.setValue(ex.key, 'counts', 'none');
await until(() => steps.panels[ex.key]?.params.counts.value === 'none', 'Counts None in the panel');
eq(steps.panels[ex.key].expression.counts_note, 'Steps that need counts are off', 'None: its note');
eq(await steps.run(ex.key), true, 'Apply');
await until(() => !steps.busy, 'Apply done');
const entry = dataset.summary.history[dataset.summary.history.length - 1];
eq([entry.step, entry.params.counts, rowParams(entry.step, entry.params)], ['set_expression', 'none', 'X ← logcounts · no counts'], 'History: set_expression with its text');
eq([dataset.summary.expression.counts.none, dataset.summary.expression.open.text], [true, 'X ← logcounts · counts rebuilt (6,505 exact, rest dropped)'], 'the load row keeps the open choice');
eq(steps.exprMarked(qc), true, 'QC ran before Expression data changed: marked');
eq(E.EXPR_TIP, 'Ran before Expression data changed · rerun to update', 'the mark tooltip');
eq(steps.exprMarked(ex.key), false, 'the step itself is never marked');
steps.pick(qc);
steps.setValue(qc, 'min_counts', 400);
await until(() => steps.panels[qc]?.reason === E.NEEDS_COUNTS, 'QC reason');
eq([steps.reasons(qc).blocked, steps.canRun(qc)], [E.NEEDS_COUNTS, false], 'Counts None: QC is blocked with the linked reason');

// ---------- X log-normalized, no counts layer: X kept, None ----------
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/nocounts.h5ad' });
const i2 = dataset.pending.info.expression;
eq([i2.headline, E.xOptions(i2)[0], { ...dataset.pending.expression }], ['No counts layer found', { value: '', label: 'X · Log-normalized' }, { x: '', counts: 'none', keepExact: false }], 'nocounts: X first, defaults X kept and None');
eq(E.countsNote(i2, 'none'), 'Steps that need counts are off', 'the None note');
sent.length = 0;
await openPending(null);
await until(() => !dataset.pending && !steps.busy, 'open nocounts');
eq([sent[0].x_layer, sent[0].counts, dataset.summary.expression.text], [null, { none: true }, 'X kept · no counts'], 'X kept sends null');

// ---------- no X, all cells exact, an integer layer ----------
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/noxraw.h5ad' });
const i3 = dataset.pending.info.expression;
eq([i3.headline, E.countsOptions(i3).map((o) => o.label), { ...dataset.pending.expression }], ['No X in the file', ['raw · Integer counts', 'Rebuild from logcounts', 'None'], { x: 'logcounts', counts: 'layer:raw', keepExact: false }], 'noxraw: integer layer first and default');
eq([E.countsNote(i3, 'rebuild:logcounts'), E.keepExactLabel(i3, 'rebuild:logcounts'), E.countsNote(i3, 'layer:raw')], ['All 8,057 cells exact', null, null], 'all exact: no checkbox; a layer: no note');

eq(toasts.msgs.filter((m) => m.kind === 'warning').length, 0, 'no open warning toast after any of these opens');
console.log(`ok · ${n} checks on Expression data (mock backend)`);
process.exit(0);
