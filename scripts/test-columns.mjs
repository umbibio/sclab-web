// The Column editor (state/columns, state/columns.svelte, backend/mockColumns) in node against the mock backend: Vite
// bundles the state with the Svelte plugin (runes compile), a dataset opens and the flows run through the objects the
// panel uses. No DOM, no Python. Checks: the list (dtypes, the step that wrote each column), Drop (uses, confirm,
// job, toast, the plot's color moves, History row), Add (categorical with categories and order as ONE entry, boolean,
// numeric errors, Genes), Edit categories (rename, reorder, remove, Ordered, one entry, the cells that became empty),
// the blocked batch key (UI, and sclab's refusal: a ValueError, nothing recorded), sclab's exact error texts, renames all at once, warnings for columns steps wrote, a sclab
// without the steps (unavailable, not a failure), the lock while a job runs and in view only, ran-marks and History rows.
//
//   node scripts/test-columns.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'columns-state-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/columns-state.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { columns, dataset, plots, runtime, steps, tables, toasts, ui, openPending, ranMarks, historyRows } = S;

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
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const call = (m, p = {}) => runtime.backend.call(m, p);
const hist = () => dataset.summary.history;
const last = () => hist()[hist().length - 1];
const rowsText = () => historyRows({ entries: hist(), attempts: steps.attempts, load: null, label: (s) => s, duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null });
const lastRow = () => rowsText().at(-1);
const names = (axis) => columns.rows(axis).map((r) => r.name);
const refresh = async (axis) => {
  await columns.ensure(axis);
  await until(() => columns.list(axis)?.id === tables.dataId(), `${axis} list`);
};
const backend = runtime.backend;

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const N = dataset.summary.n_obs;

// ---------- the list ----------
columns.toggle('obs');
await refresh('obs');
eq(columns.panel('obs').open, true, 'Columns opens the panel');
eq(columns.rows('obs').map((r) => [r.name, r.dtype]), [
  ['total_counts', 'float'], ['n_genes', 'int'], ['barcode_rank', 'int'], ['qc_score', 'float'], ['leiden', 'category'], ['stage', 'category'], ['is_doublet', 'bool'],
], 'obs columns with add_column dtype names');
eq(columns.list('obs').support, { drop_columns: true, add_column: true, set_categories: true, to_categorical: true, drop_embeddings: true }, 'sclab has the steps');
eq(columns.list('obs').total, N, 'row count');
eq(columns.rows('obs').filter((r) => r.by).map((r) => [r.name, r.by]), [['total_counts', 'QC'], ['n_genes', 'QC'], ['barcode_rank', 'QC']], 'written by: from what the steps write');
columns.toggle('var');
await refresh('var');
eq(columns.rows('var').map((r) => [r.name, r.dtype, r.by]), [['gene_ids', 'string', null], ['highly_variable', 'bool', 'Preprocess'], ['means', 'float', 'Preprocess']], 'var columns');
eq(columns.lock, '', 'no lock');

// ---------- Drop: the confirm, the uses, the job ----------
columns.select('obs', 'qc_score', true);
columns.select('obs', 'is_doublet', true);
eq(columns.panel('obs').sel, ['qc_score', 'is_doublet'], 'two selected');
plots.pickColumn('stage');
columns.select('obs', 'stage', true);
eq(columns.usesOf('obs', 'stage'), ['colors the plot'], 'a plot color is a use');
columns.select('obs', 'stage', false);
columns.askDrop('obs');
eq([columns.ask.axis, columns.ask.names, columns.askTitle(columns.ask)], ['obs', ['qc_score', 'is_doublet'], 'Drop 2 columns?'], 'confirm title');
eq(columns.ask.uses, [[], []], 'no uses: no lines');
const nHist = hist().length;
await columns.confirmDrop();
eq(columns.ask, null, 'confirm closed');
eq(dataset.summary.obs.some((c) => c.name === 'qc_score' || c.name === 'is_doublet'), false, 'columns dropped');
eq([hist().length, last().step, last().params, last().status], [nHist + 1, 'drop_columns', { axis: 'obs', columns: ['qc_score', 'is_doublet'] }, 'success'], 'ONE History entry');
eq(lastRow().params, 'obs · qc_score, is_doublet', 'History row text');
eq(lastToast(), 'Dropped 2 columns', 'toast');
eq(columns.panel('obs').sel, [], 'selection cleared');
eq(steps.busy, false, 'job ended');
// the plot colored by a dropped column moves to total_counts
plots.pickColumn('stage');
eq(plots.mainControls.color, 'stage', 'plot colored by stage');
columns.select('obs', 'stage', true);
columns.askDrop('obs');
await columns.confirmDrop();
eq(plots.mainControls.color, 'total_counts', 'the color moves to total_counts');
eq(lastToast(), 'Dropped stage', 'one column: its name');
await refresh('obs');
eq(names('obs'), ['total_counts', 'n_genes', 'barcode_rank', 'leiden'], 'the list follows');
const tbl = await call('obs.table', { offset: 0, limit: 3 });
eq(tbl.columns.map((c) => c.name), ['cell', 'total_counts', 'n_genes', 'barcode_rank', 'leiden'], 'the table follows');
// hidden and sorted columns that went are forgotten
tables.setHidden('obs', 'n_genes', true);
tables.sortBy('obs', 'barcode_rank', true);
columns.select('obs', 'n_genes', true);
columns.select('obs', 'barcode_rank', true);
columns.askDrop('obs');
await columns.confirmDrop();
eq([tables.hidden.obs, tables.views.obs.sort], [[], null], 'the hidden choice and the sort of dropped columns go');

// ---------- Add: a categorical with its categories and order is one History entry ----------
columns.startAdd('obs');
eq(columns.panel('obs').add.dt, 'category', 'Categorical first');
columns.patchAdd('obs', { name: 'celltype' });
for (const c of ['T cells', 'B cells', 'NK', 'Monocytes']) columns.addRow('obs'), columns.renameRow('obs', columns.catRows('obs').length - 1, c);
eq(columns.catRows('obs').map((r) => r.name), ['T cells', 'B cells', 'NK', 'Monocytes'], 'category rows');
columns.moveCat('obs', 3, 0);
columns.setOrdered('obs', true);
columns.patchAdd('obs', { init: 'NK' });
eq(columns.addCounts('obs'), [0, 0, 0, N], 'the initial value holds every cell');
eq(columns.checkAdd('obs').ok, true, 'form ok');
const nAdd = hist().length;
await columns.applyAdd('obs');
const ea = last();
eq([hist().length, ea.step, ea.params], [nAdd + 1, 'add_column', { axis: 'obs', column: 'celltype', dtype: 'category', value: 'NK', categories: ['Monocytes', 'T cells', 'B cells', 'NK'], ordered: true }], 'add_column: one entry with categories and ordered');
eq(lastRow().params, 'obs · celltype · categorical · Monocytes, T cells, B cells, NK · ordered · value=NK', 'History row text');
eq(lastToast(), 'Added celltype', 'toast');
eq(columns.panel('obs').mode, 'list', 'back to the list');
await refresh('obs');
const cc = await call('columns.categories', { axis: 'obs', column: 'celltype' });
eq([cc.categories.map((c) => [c.name, c.n]), cc.ordered, cc.n_missing], [[['Monocytes', 0], ['T cells', 0], ['B cells', 0], ['NK', N]], true, 0], 'sclab holds the categories in order');
eq(columns.rows('obs').find((r) => r.name === 'celltype').ordered, true, 'ordered categorical');
eq(S.dtTag('category', true), 'ordered', 'tag');

// boolean and numeric
columns.startAdd('obs');
columns.setType('obs', 'bool');
columns.patchAdd('obs', { name: 'flag', init: 'True' });
await columns.applyAdd('obs');
eq(last().params, { axis: 'obs', column: 'flag', dtype: 'bool', value: true }, 'bool value is JSON true, no categories');
eq(lastRow().params, 'obs · flag · boolean · value=True', 'row text with a value');
columns.startAdd('obs');
columns.setType('obs', 'float');
columns.patchAdd('obs', { name: 'score' });
await columns.applyAdd('obs');
eq(last().params, { axis: 'obs', column: 'score', dtype: 'float', value: null }, 'empty value is null');
eq(lastRow().params, 'obs · score · float · empty', 'row text: empty');
columns.startAdd('obs');
columns.setType('obs', 'int');
columns.patchAdd('obs', { name: 'total_counts', init: '0.5' });
eq([columns.checkAdd('obs').nameErr, columns.checkAdd('obs').initErr, columns.checkAdd('obs').ok], ['Name already exists', 'Not an integer', false], 'name and value errors');
columns.setType('obs', 'float');
columns.patchAdd('obs', { init: 'abc' });
eq(columns.checkAdd('obs').initErr, 'Not a number', 'float error');
const nBefore = hist().length;
await columns.applyAdd('obs');
eq([hist().length, columns.panel('obs').add.tried], [nBefore, true], 'an invalid form sends nothing');
columns.patchAdd('obs', { name: '', init: '' });
eq(columns.checkAdd('obs').nameErr, 'Name required', 'name required once tried');
columns.startAdd('obs');
columns.patchAdd('obs', { name: 'dup', cats: [{ id: 1, name: 'a', from: null }, { id: 2, name: 'a', from: null }] });
eq(columns.checkAdd('obs').catErrs, ['', 'Category exists'], 'duplicate category');
columns.back('obs');
// Genes
columns.startAdd('var');
columns.setType('var', 'int');
columns.patchAdd('var', { name: 'n_hits', init: '3' });
await columns.applyAdd('var');
eq(last().params, { axis: 'var', column: 'n_hits', dtype: 'int', value: 3 }, 'var axis, int value');
await refresh('var');
eq(columns.rows('var').find((r) => r.name === 'n_hits').dtype, 'int', 'Genes columns follow');
eq(lastRow().params, 'var · n_hits · integer · value=3', 'var row text');

// ---------- warnings for columns steps wrote ----------
dataset.summary = { ...dataset.summary, history: [...hist(), { step: 'Cluster', params: { resolution: 1 }, status: 'success' }] };
await refresh('obs');
eq(columns.rows('obs').find((r) => r.name === 'leiden').by, 'Cluster', 'leiden is written by Cluster');
await columns.startEdit('obs', 'leiden');
eq(columns.editWarning('obs'), 'Cluster output · rerunning Cluster replaces it', 'warning names the step');
eq(columns.usesOf('obs', 'leiden'), ['Differential expression input', 'Cluster output'], 'drop uses: a step input, then the step that wrote it');
eq(columns.usesOf('var', 'highly_variable'), ['Preprocess output', 'PCA on HVGs fails until Preprocess runs again'], 'highly_variable adds the PCA warning');
plots.pickColumn('leiden');
eq(columns.editColorsPlot('obs'), 'Colors the plot · legend follows this order', 'a plot color note');
// a column the user made (add_column) is their own: no "Written by", no step-output warning, no "<step> output" use
eq(names('obs').includes('celltype'), true, 'celltype (add_column) is in the list');
eq(columns.rows('obs').find((r) => r.name === 'celltype').by, null, 'an added column is not "written by" a step');
await columns.startEdit('obs', 'celltype');
eq([columns.panel('obs').mode, columns.editWarning('obs')], ['edit', ''], 'editing an added column: no step-output warning');
columns.back('obs');
eq(columns.usesOf('obs', 'celltype').some((u) => /output/.test(u)), false, 'drop uses: no "<step> output" for an added column');
eq(columns.rows('obs').filter((r) => r.by).map((r) => r.by).some((b) => /add_column|set_categories|drop_columns/.test(b)), false, 'no raw column step name is ever shown');
await columns.startEdit('obs', 'leiden');

// ---------- Edit categories ----------
const ed = columns.checkEdit('obs');
eq([ed.rows.length, ed.changed, ed.gone], [28, false, ''], 'leiden loaded, unchanged');
const c0 = ed.counts.slice();
eq(c0.reduce((a, b) => a + b, 0), N, 'counts add up to the cells');
columns.moveCat('obs', 4, 0); // 4 to the front
columns.renameRow('obs', 1, 'zero'); // '0' → 'zero'
columns.renameRow('obs', 3, 'two'); // '2' → 'two'
columns.removeRow('obs', columns.catRows('obs').length - 1); // '27' goes
columns.addRow('obs');
columns.renameRow('obs', columns.catRows('obs').length - 1, 'new');
columns.setOrdered('obs', true);
const e2 = columns.checkEdit('obs');
eq([e2.changed, e2.errs.some(Boolean)], [true, false], 'changed, no errors');
const lost = c0[27];
eq(e2.gone, `Removed 27 · ${lost.toLocaleString('en-US')} ${lost === 1 ? 'cell' : 'cells'} become empty`, 'removed text with the cells');
eq(e2.counts[e2.rows.length - 1], 0, 'a new category has no cells');
// renaming onto an existing name
columns.renameRow('obs', 2, '3'); // '1' onto the existing '3'
eq(columns.checkEdit('obs').errs.filter(Boolean).length > 0 && columns.checkEdit('obs').errs.find(Boolean), 'Category exists', 'rename onto an existing name: error, no merge');
columns.renameRow('obs', 2, '1');
eq(columns.checkEdit('obs').errs.some(Boolean), false, 'fixed');
const names0 = columns.catRows('obs').map((r) => r.name);
const nSet = hist().length;
await columns.applyEdit('obs');
const es = last();
eq([hist().length, es.step, es.params.axis, es.params.column, es.params.ordered], [nSet, // the summary now is sclab's: the Cluster entry added above for the warnings was only local, the new one replaces it
   'set_categories', 'obs', 'leiden', true], 'ONE set_categories entry');
eq(es.params.categories, names0, 'categories are the final order');
eq(es.params.rename, { 0: 'zero', 2: 'two' }, 'rename: old to new');
eq(lastRow().params, 'obs · leiden · 28 categories · 2 renamed · ordered'.replace('2 renamed', '2 renamed'), 'History row text');
eq(lastToast(), 'Updated leiden categories', 'toast');
const after = await call('columns.categories', { axis: 'obs', column: 'leiden' });
eq([after.categories.map((c) => c.name), after.ordered, after.n_missing], [names0, true, lost], 'the removed category made its cells empty');
await refresh('obs');
eq(columns.rows('obs').find((r) => r.name === 'leiden').ordered, true, 'tag follows');
const pc = await call('plot.color', { column: 'leiden' });
eq(pc.categories, names0, 'the plot legend follows the order');

// ---------- the batch key is blocked ----------
backend.batchKeyMock = 'leiden';
columns.reset();
columns.toggle('obs');
await refresh('obs');
const br = columns.rows('obs').find((r) => r.name === 'leiden');
eq(br.batch, true, 'leiden is the batch key');
columns.select('obs', 'leiden', true);
eq(columns.panel('obs').sel, [], 'the batch key cannot be selected');
await columns.startEdit('obs', 'leiden');
eq(columns.panel('obs').mode, 'list', 'nor edited');
eq(S.BATCH_TIP, 'Batch key · clear it first', 'tooltip');
// sclab refuses too (the UI never sends it): Session.run raises a ValueError before anything changes and records NOTHING
// (as filter_rows): the step-error toast, no failed entry in sclab's History, the column kept
const nF = (await call('dataset.summary')).history.length;
columns.panel('obs').sel.push('leiden'); // bypass the UI
columns.askDrop('obs');
await columns.confirmDrop();
eq(lastToast(), "Drop columns failed · data unchanged · ValueError: 'leiden' is the batch key: clear the batch key first", "the existing step-error toast with sclab's message");
eq([steps.attempts.at(-1).status, steps.attempts.at(-1).step], ['failed', 'drop_columns'], 'a failed attempt of this session (as filter_rows)');
const sum = await call('dataset.summary');
eq([sum.history.length, sum.history.some((h) => h.status === 'failed'), sum.obs.some((c) => c.name === 'leiden')], [nF, false, true], 'sclab recorded nothing and kept the column');
eq(steps.busy, false, 'job ended');
// set_categories on the batch key is refused the same way
await call('step.run', { step: 'set_categories', params: { axis: 'obs', column: 'leiden', categories: ['0'], ordered: false } }).then(
  () => { throw new Error('should refuse'); },
  (e) => eq([e.type, e.message], ['ValueError', "'leiden' is the batch key: clear the batch key first"], 'set_categories on the batch key'),
);
backend.batchKeyMock = undefined;
columns.reset();

// ---------- sclab's refusals: exact texts, ValueError, nothing recorded ----------
const refuse = async (step, params, text, what) => {
  const before = JSON.stringify(await call('dataset.summary'));
  await call('step.run', { step, params }).then(
    () => { throw new Error(`should refuse: ${what}`); },
    (e) => eq([e.type, e.message], ['ValueError', text], what),
  );
  eq(JSON.stringify(await call('dataset.summary')) === before, true, `${what}: nothing changed, nothing recorded`);
};
await refuse('drop_columns', { axis: 'obs', columns: ['total_counts', 'nope', 'zip'] }, "unknown columns: ['nope', 'zip']", 'drop: unknown columns');
await refuse('drop_columns', { axis: 'rows', columns: ['a'] }, "axis must be 'obs' or 'var', not 'rows'", 'drop: axis');
await refuse('set_categories', { axis: 'obs', column: 'nope', categories: [], ordered: false }, "unknown column 'nope'", 'set: unknown column');
await refuse('set_categories', { axis: 'obs', column: 'flag', categories: [], ordered: false }, "column 'flag' is boolean, not categorical", 'set: not categorical');
await refuse('set_categories', { axis: 'obs', column: 'leiden', categories: ['a', 'b', 'a'], ordered: false }, "duplicate categories in ['a', 'b', 'a']", 'set: duplicate categories');
await refuse('set_categories', { axis: 'obs', column: 'leiden', categories: ['a'], ordered: false, rename: { x: 'y' } }, "cannot rename ['x']: not categories of 'leiden'", 'set: rename of an unknown category');
await refuse('add_column', { axis: 'obs', column: 'total_counts', dtype: 'int', value: null }, "column 'total_counts' already exists", 'add: exists');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'date', value: null }, "dtype must be one of ['category', 'bool', 'int', 'float', 'string'], not 'date'", 'add: dtype');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'string', value: ['a'] }, "value must be a single value, not ['a']", 'add: value');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'int', value: 1, categories: ['1'] }, "categories and ordered are for dtype 'category' only", 'add: categories off category');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'float', value: 1, ordered: true }, "categories and ordered are for dtype 'category' only", 'add: ordered off category');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'category', value: 'c', categories: ['a', 'b'] }, "value 'c' is not one of the categories ['a', 'b']", 'add: value not a category');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'category', value: null, categories: ['a', 'a'] }, "duplicate categories in ['a', 'a']", 'add: duplicate categories');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'int', value: 'x' }, "cannot make 'x' a int: invalid literal for int() with base 10: np.str_('x')", 'add: cannot make');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'int', value: 1.5 }, 'cannot make 1.5 a int: cannot safely cast non-equivalent object to int64', 'add: cannot make an int of 1.5');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'float', value: 'abc' }, "cannot make 'abc' a float: could not convert string to float: 'abc'", 'add: cannot make a float');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'bool', value: 'True' }, "cannot make 'True' a bool: Need to pass bool-like values", 'add: the text True is no bool, JSON true is');
await refuse('add_column', { axis: 'obs', column: 'z', dtype: 'category', value: 3, categories: ['3'] }, "value 3 is not one of the categories ['3']", 'add: a number is not its text');

await call('columns.categories', { axis: 'obs', column: 'nope' }).then(
  () => { throw new Error('should refuse'); },
  (e) => eq([e.type, e.message], ['KeyError', `"column 'nope' not in adata.obs"`], 'columns.categories of an unknown column: a KeyError, its message the repr of the text'),
);
await call('columns.categories', { axis: 'obs', column: 'total_counts' }).then(
  () => { throw new Error('should refuse'); },
  (e) => eq([e.type, e.message], ['ValueError', "column 'total_counts' is not categorical"], 'columns.categories of a number: a ValueError'),
);

// ---------- renames apply all at once: a swap is allowed, a merge is not ----------
const cur = await call('columns.categories', { axis: 'obs', column: 'leiden' });
const [c1, c2] = cur.categories.slice(0, 2).map((c) => c.name);
const [n1, n2] = cur.categories.slice(0, 2).map((c) => c.n);
await refuse('set_categories', { axis: 'obs', column: 'leiden', categories: cur.categories.map((c) => c.name), ordered: false, rename: { [c2]: c1 } }, `renaming ${JSON.stringify({ [c2]: c1 }).replace(/"/g, "'").replace(/:/, ': ')} would make duplicate categories`, 'a merge');
const swapped = cur.categories.map((c) => (c.name === c1 ? c2 : c.name === c2 ? c1 : c.name));
await call('step.run', { step: 'set_categories', params: { axis: 'obs', column: 'leiden', categories: swapped, ordered: false, rename: { [c1]: c2, [c2]: c1 } } });
const swp = await call('columns.categories', { axis: 'obs', column: 'leiden' });
eq([swp.categories.map((c) => c.name), swp.categories.slice(0, 2).map((c) => c.n)], [swapped, [n1, n2]], 'a swap {a: b, b: a} renames both; each cell follows its category');
columns.reset();

// ---------- a sclab without the steps: unavailable, not a failure ----------
backend.columns.supported = { drop_columns: false, add_column: false, set_categories: false, to_categorical: false, drop_embeddings: false };
columns.toggle('obs');
dataset.summary = { ...dataset.summary };
await refresh('obs');
eq(columns.list('obs').support.add_column, false, 'support is read');
eq([columns.off('obs', 'add_column'), columns.off('obs', 'drop_columns'), columns.off('obs', 'set_categories')], ['Not in this sclab version', 'Not in this sclab version', 'Not in this sclab version'], 'all three disabled with a reason');
columns.startAdd('obs');
eq(columns.panel('obs').mode, 'list', 'Add column does nothing');
columns.select('obs', 'total_counts', true);
columns.askDrop('obs');
eq([columns.ask, columns.panel('obs').sel], [null, []], 'Drop does nothing');
eq(columns.rows('obs').length > 0, true, 'the list and Show or hide still work');
await call('step.run', { step: 'drop_columns', params: { axis: 'obs', columns: ['total_counts'] } }).then(
  () => { throw new Error('should refuse'); },
  (e) => eq([e.type, /No step 'drop_columns'/.test(e.message)], ['KeyError', true], 'a direct run: KeyError as Session.run'),
);
backend.columns.supported = { drop_columns: true, add_column: true, set_categories: true, to_categorical: true, drop_embeddings: true };
columns.reset();

// ---------- the lock ----------
columns.toggle('obs');
dataset.summary = { ...dataset.summary };
await refresh('obs');
ui.viewOnly = true;
eq(columns.lock, 'Load into memory first', 'view only');
eq(columns.off('obs', 'add_column'), 'Load into memory first', 'actions disabled in view only');
ui.viewOnly = false;
columns.patchAdd('obs', {});
columns.startAdd('obs');
columns.patchAdd('obs', { name: 'locked_demo', dt: 'string' });
columns.patchAdd('obs', { dt: 'string' });
const run = columns.applyAdd('obs');
await until(() => steps.busy, 'job starts');
eq(columns.lock, 'Locked while Add column runs', 'locked while a job runs');
eq(columns.off('obs', 'set_categories'), 'Locked while Add column runs', 'edits off while it runs');
await run;
eq(columns.lock, '', 'unlocked after');
eq(last().params.column, 'locked_demo', 'the job ran');

// ---------- ran-marks and History rows ----------
const run1 = (step, extra = {}) => ({ step, params: {}, status: 'success', shape_before: [100, 10], shape_after: [100, 10], ...extra });
const h = [run1('QC'), run1('PCA'), { ...run1('add_column'), params: { axis: 'obs', column: 'x', dtype: 'int', value: null } }, run1('filter_rows', { shape_after: [40, 10] }), run1('drop_columns', { shape_before: [40, 10], shape_after: [40, 10] })];
eq([...ranMarks(h, 40)], [['QC', 100], ['PCA', 100]], 'column steps are never marked, the earlier steps still are');
// the last run: a column step is no run (the marker stays on the step before it), failed or not in History
const keyOfName = (e) => (['QC', 'PCA'].includes(e.step) ? e.step : undefined);
eq(S.lastRun(h, keyOfName)?.key, 'PCA', 'the last-run marker skips column steps and Keep / Drop');
eq(S.lastRun([run1('add_column'), run1('drop_columns'), run1('set_categories')], () => 'any'), null, 'column steps alone are no run');
// a saved h5ad's History copy summarizes lists over 50 items: shown by their length, never replayed
const big = { __summary__: 'list', len: 60, sha256: '0123456789abcdef' };
eq(S.columnEntryText('drop_columns', { axis: 'obs', columns: big }), 'obs · 60\u00a0columns', 'a summarized drop shows its length');
eq(S.columnEntryText('set_categories', { axis: 'obs', column: 'c', categories: big, ordered: false }), 'obs · c · 60\u00a0categories', 'a summarized set_categories shows its length');
eq(S.columnWrites('drop_columns', { axis: 'obs', columns: big }), [], 'a summarized drop names no column');
await call('session.replay', { entries: [{ step: 'drop_columns', params: { axis: 'obs', columns: big }, status: 'success' }] }).then(
  () => { throw new Error('should refuse'); },
  (e) => eq([e.type, e.message], ['ValueError', 'Cannot replay the loaded history here, nothing was applied:\nstep 1 (drop_columns): summarized params (from adata.uns) cannot be replayed'], 'replay of a summarized entry: sclab refuses'),
);
eq(S.columnEntryText('drop_columns', { axis: 'var', columns: ['a'] }), 'var · a', 'drop text');
eq(S.columnEntryText('add_column', { axis: 'obs', column: 'c', dtype: 'category', value: null }), 'obs · c · categorical · 0 categories', 'add text: no categories');
eq(S.columnEntryText('add_column', { axis: 'obs', column: 'c', dtype: 'category', value: 'T' }), 'obs · c · categorical · 1 category · value=T', 'add text: [value] by default');
eq(S.columnEntryText('PCA', {}), null, 'other steps: null');
eq(S.columnWrites('drop_columns', { axis: 'obs', columns: ['a', 'b'] }), ['obs:a', 'obs:b'], 'views: what a drop writes');
eq(S.columnWrites('set_categories', { axis: 'var', column: 'g' }), ['var:g'], 'views: what set_categories writes');
eq(S.writtenBy([run1('QC')], 'obs', 'x', () => ['*'], () => 'QC'), null, 'a step that writes everything is not named');
{
  const w = (h) => S.columnWrites(h.step, h.params);
  const own = { step: 'set_categories', params: { axis: 'obs', column: 'leiden' }, status: 'success' };
  const cl = { step: 'Cluster', params: {}, status: 'success' };
  const both = (h) => (h.step === 'Cluster' ? ['obs:leiden'] : w(h));
  eq(S.writtenBy([cl, own], 'obs', 'leiden', both, (h) => h.step), null, 'a step output edited by set_categories is the user\'s own now');
  eq(S.writtenBy([own, cl], 'obs', 'leiden', both, (h) => h.step), 'Cluster', 'rerunning the step writes it again');
  eq(S.writtenBy([{ step: 'add_column', params: { axis: 'obs', column: 'x' }, status: 'success' }], 'obs', 'x', w, (h) => h.step), null, 'add_column: nobody to name');
}

// ---------- reopen: the file's columns are back ----------
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'reopen');
eq(dataset.summary.obs.map((c) => c.name), ['total_counts', 'n_genes', 'barcode_rank', 'qc_score', 'leiden', 'stage', 'is_doublet'], 'the next open has the file\'s columns');

console.log(`ok · ${n} checks on the column editor (mock backend)`);
process.exit(0);
