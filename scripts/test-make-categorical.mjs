// Make categorical (docs/contracts/make-categorical.md) on the mock backend, in node (Vite SSR build of the state and the
// components, no DOM, no Python): the column list's flags (distinct values, "looks like categories"), the action and its
// tooltips (both disabled reasons; hidden for a sclab without the step), the confirm above 200 distinct values, the run
// (the job, one History entry "Make categorical · g1 · 4 categories", the toast, the category editor opening on the column),
// sclab's refusals, and the hint under Attach Metadata's strip (up to 3 lines, "+2 more", the × dismissal per column,
// cleared when the step runs again, gone for a column made categorical).
//
//   node scripts/test-make-categorical.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'make-categorical-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/make-categorical-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const sess = new Map();
globalThis.sessionStorage = { getItem: (k) => sess.get(k) ?? null, setItem: (k, v) => sess.set(k, String(v)), removeItem: (k) => sess.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, columns, dataset, runtime, steps, tables, toasts, ui, openPending, historyRows, ColumnsPanel, MakeCategoricalDialog, MakeCategoricalHint, StepPanel } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/<!--[^>]*-->/g, '');
const NB = '\u00a0';

await runtime.boot();
const mock = runtime.backend;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');

const hist = () => dataset.summary.history;
const last = () => hist()[hist().length - 1];
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const rowsText = () => historyRows({ entries: hist(), attempts: steps.attempts, load: null, label: (s) => steps.historyLabel(s), duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null });
const refresh = async () => {
  await columns.ensure('obs');
  await until(() => columns.list('obs')?.id === tables.dataId(), 'obs list');
};
const row = (name) => columns.rows('obs').find((r) => r.name === name);
/** the Columns panel's markup of one column: from its name to the next row */
const panelRow = (name) => {
  const h = html(ColumnsPanel, { frame: 'obs' });
  const at = h.indexOf(`aria-label="Select ${name}"`);
  const next = h.indexOf('data-sc="row"', at);
  return at < 0 ? '' : h.slice(at, next < 0 ? undefined : next);
};

// ---------------------------------------------------------------- the list: flags from sclab's helper
columns.toggle('obs');
await refresh();
eq(columns.list('obs').support.to_categorical, true, 'sclab has to_categorical');
eq(row('n_genes').distinct > 200, true, 'n_genes: many distinct values');
eq([row('n_genes').looks, row('qc_score').looks, row('leiden').distinct, row('leiden').looks], [false, false, null, false], 'a many-valued int and a float do not look like categories; a categorical has no count');
ok(!html(ColumnsPanel, { frame: 'obs' }).includes('looks like categories'), 'no tag on this data');

// ---------------------------------------------------------------- Attach Metadata: the table's whole-number columns
const AM = steps.items.find((i) => i.step.name === 'attach_metadata').key;
const upload = async (name, body) => (await mock.call('table.upload', { file: new Blob([body]), name })).path;
const settle = async () => {
  await new Promise((r) => setTimeout(r, 400));
  await until(() => !steps.refreshing[AM], 'panel');
};
const TABLE = await upload(
  'groups.csv',
  ['barcode,g1,g2,g3,g4,g5,score,label', 'AAAC-1,1,0,2,5,7,0.5,a', 'AAAG-1,2,1,3,6,8,1.5,b', 'AAAT-1,3,0,4,5,9,2.5,a', 'AAAA-1,4,1,5,6,10,3.5,b'].join('\n') + '\n',
);
const attach = async (overwrite) => {
  steps.setValue(AM, 'path', TABLE);
  await settle();
  steps.setValue(AM, 'on', 'barcode');
  steps.setValue(AM, 'columns', ['g1', 'g2', 'g3', 'g4', 'g5', 'score', 'label']);
  steps.setValue(AM, 'overwrite', overwrite);
  await settle();
  const r = await steps.run(AM);
  await settle();
  await refresh();
  return r;
};
steps.pick(AM);
await until(() => !!steps.panels[AM] && !steps.busy, 'panel');
eq(columns.hint(), { lines: [], more: 0 }, 'no hint before a run');
ok(!html(StepPanel).includes('looks like categories'), 'no hint lines before a run');
eq(await attach(true), true, 'Attach Metadata ran');
eq(steps.attached.columns, ['g1', 'g2', 'g3', 'g4', 'g5'], "the step's result: the added columns that look like categories (not the float, not the text)");
eq([row('g1').distinct, row('g1').looks, row('score').looks, row('score').distinct], [4, true, false, 4], 'the list: counts and flags of the new columns');
eq(row('label').distinct, null, 'text carries neither');

// ---------------------------------------------------------------- the tag and the action in the Columns panel
const g1 = panelRow('g1');
ok(g1.includes('looks like categories'), 'the muted tag "looks like categories" beside the type');
ok(g1.includes('data-make-categorical') && g1.includes('title="Make categorical"') && !/data-make-categorical[^>]*disabled/.test(g1), 'the tag icon button, tooltip "Make categorical", enabled');
ok(!panelRow('score').includes('looks like categories') && panelRow('score').includes('data-make-categorical'), 'a float: the action, no tag');
ok(!panelRow('leiden').includes('data-make-categorical') && panelRow('leiden').includes('Edit categories'), 'a categorical keeps Edit categories, no Make categorical');
ok(!panelRow('label').includes('data-make-categorical'), 'text: no action');

// ---------------------------------------------------------------- the hint under the strip: 3 lines, "+2 more", ×, expand
let h = html(StepPanel);
eq(columns.hint(), { lines: ['g1', 'g2', 'g3'], more: 2 }, 'the hint: up to 3 lines and 2 more');
for (const c of ['g1', 'g2', 'g3']) ok(h.includes(`${c} looks like categories ·`) && h.includes('Make categorical</button>'), `hint line for ${c} with the inline action`);
ok(!h.includes('g4 looks like categories') && h.includes('+2 more'), 'the 4th and 5th are folded into "+2 more"');
ok(h.includes('aria-label="Dismiss g1"'), 'each line has a × (Dismiss)');
columns.dismissHint('g2');
eq(columns.hint(), { lines: ['g1', 'g3', 'g4'], more: 1 }, '× dismisses that column; the next takes its place');
columns.expandHint();
eq(columns.hint(), { lines: ['g1', 'g3', 'g4', 'g5'], more: 0 }, '"+n more" expands');
ok(!html(StepPanel).includes('+1 more') && html(StepPanel).includes('g5 looks like categories'), 'expanded: every line');

// the step runs again: the hint clears, the dismissals and the expansion with it
eq(await attach(true), true, 'ran again');
eq(columns.hint(), { lines: ['g1', 'g2', 'g3'], more: 2 }, 'a new run: the hint is rebuilt, nothing dismissed, folded again');
{
  steps.setValue(AM, 'path', TABLE);
  await settle();
  const p = steps.run(AM);
  await until(() => steps.busy, 'running');
  eq(steps.attached.columns, [], 'while it runs: the hint is cleared');
  await p;
  await settle();
  await refresh();
}
eq(steps.attached.columns.length > 0, true, 'and rebuilt when it is done');
await attach(true);

// ---------------------------------------------------------------- Make categorical: the job, the toast, the editor, History
const before = hist().length;
const made = columns.startMake('obs', 'g1');
await until(() => steps.busy, 'the job runs');
eq(columns.makeOff('obs'), 'Unavailable while a step runs', 'disabled while a step runs: that tooltip');
ok(panelRow('g1').includes('title="Unavailable while a step runs"') && /data-make-categorical[^>]*disabled/.test(panelRow('g1')), 'the button shows it');
eq(await made, true, 'it ran');
eq(hist().length, before + 1, 'one History entry');
eq([last().step, last().params], ['to_categorical', { axis: 'obs', column: 'g1' }], 'the step and its params');
eq(lastToast(), `g1 is now categorical · 4${NB}categories`, 'toast');
eq([columns.panel('obs').mode, columns.panel('obs').edit?.column], ['edit', 'g1'], 'the category editor opens on the column');
eq(columns.panel('obs').edit?.rows.map((r) => r.name), ['1', '2', '3', '4'], 'its categories: the values as text, numeric order');
eq(columns.panel('obs').edit?.ordered, false, 'unordered');
eq(steps.historyLabel('to_categorical'), 'Make categorical', "History's step label");
eq(rowsText().at(-1).params, `g1 · 4${NB}categories`, 'History: "Make categorical · g1 · 4 categories" (label, then the params)');
eq(rowsText().at(-1).step, 'Make categorical', 'History: the step label');
columns.back('obs');
await refresh();
eq([row('g1').dtype, row('g1').looks], ['category', false], 'the column is categorical now');
eq(columns.hint().lines, ['g2', 'g3', 'g4'], 'acted on: its hint line is gone');
ok(!panelRow('g1').includes('data-make-categorical') && panelRow('g1').includes('Edit categories'), 'the row offers Edit categories now');
eq(mock.columns.cats.get('obs:g1'), ['1', '2', '3', '4'], 'the mock holds the categories');

// ---------------------------------------------------------------- more than 200 distinct values: the confirm
{
  const nGenes = row('n_genes').distinct;
  const b = hist().length;
  eq(await columns.startMake('obs', 'n_genes'), false, 'above 200: it asks first');
  eq(columns.makeAsk, { axis: 'obs', column: 'n_genes', n: nGenes }, 'the confirm holds the column and its count');
  eq(hist().length, b, 'nothing ran yet');
  const d = html(MakeCategoricalDialog);
  const want = `n_genes has ${nGenes.toLocaleString('en-US')} distinct values · make it categorical anyway?`;
  ok(d.includes(want), `the confirm text: ${want}`);
  ok(d.includes('>Cancel</button>') && d.includes('>Make categorical</button>'), 'Cancel / Make categorical');
  columns.closeMakeAsk();
  eq([columns.makeAsk, hist().length], [null, b], 'Cancel changes nothing');
  await columns.startMake('obs', 'n_genes');
  eq(await columns.confirmMake(), true, 'Make categorical: it runs');
  eq([hist().length, last().step, last().params.column], [b + 1, 'to_categorical', 'n_genes'], 'one entry');
  eq(lastToast(), `n_genes is now categorical · ${nGenes}${NB}categories`, 'toast with the count');
  eq(rowsText().at(-1).params, `n_genes · ${nGenes}${NB}categories`, 'History row, the count from the column');
  columns.back('obs');
}
// at most 200: no confirm (g4 has 3 values)
eq(await columns.startMake('obs', 'g4'), true, 'up to 200: no confirm');
eq(columns.makeAsk, null, 'no confirm');
columns.back('obs');

// ---------------------------------------------------------------- disabled reasons
await refresh();
ui.viewOnly = true;
eq(columns.makeOff('obs'), 'Not available in view only', 'view only');
ok(panelRow('g5').includes('title="Not available in view only"') && /data-make-categorical[^>]*disabled/.test(panelRow('g5')), 'the button: that tooltip, disabled');
eq(await columns.startMake('obs', 'g5'), false, 'it does nothing in view only');
ui.viewOnly = false;
eq(columns.makeOff('obs'), '', 'on again');

// ---------------------------------------------------------------- sclab's refusals: ValueError, nothing recorded
const refuse = async (params, text, what) => {
  const b = JSON.stringify(await mock.call('dataset.summary'));
  await mock.call('step.run', { step: 'to_categorical', params }).then(
    () => { throw new Error(`should refuse: ${what}`); },
    (e) => eq([e.type, e.message], ['ValueError', text], what),
  );
  eq(JSON.stringify(await mock.call('dataset.summary')) === b, true, `${what}: nothing recorded, nothing changed`);
};
await refuse({ axis: 'obs', column: 'leiden' }, "column 'leiden' is category, not numeric", 'a categorical');
await refuse({ axis: 'obs', column: 'is_doublet' }, "column 'is_doublet' is bool, not numeric", 'a boolean');
await refuse({ axis: 'obs', column: 'nope' }, "unknown column 'nope'", 'an unknown column');

// the batch key
mock.batchKeyMock = 'g5';
columns.reset();
columns.toggle('obs');
await refresh();
eq(row('g5').batch, true, 'g5 is the batch key');
ok(/data-make-categorical[^>]*disabled/.test(panelRow('g5')) && panelRow('g5').includes('title="Batch key · clear it first"'), 'the batch key: disabled, its tooltip');
eq(await columns.startMake('obs', 'g5'), false, 'not made categorical');
await refuse({ axis: 'obs', column: 'g5' }, "'g5' is the batch key: clear the batch key first", 'the batch key');
mock.batchKeyMock = undefined;

// ---------------------------------------------------------------- a sclab without the step: hidden
mock.columns.supported = { drop_columns: true, add_column: true, set_categories: true, to_categorical: false };
columns.reset();
columns.toggle('obs');
dataset.summary = { ...dataset.summary };
await refresh();
eq(columns.list('obs').support.to_categorical, false, 'support is read');
ok(!html(ColumnsPanel, { frame: 'obs' }).includes('data-make-categorical') && !html(ColumnsPanel, { frame: 'obs' }).includes('looks like categories'), 'the action and the tag are hidden');
eq(await columns.startMake('obs', 'g5'), false, 'it does nothing');
eq(columns.hint(), { lines: [], more: 0 }, 'no hint');
await mock.call('step.run', { step: 'to_categorical', params: { axis: 'obs', column: 'g5' } }).then(
  () => { throw new Error('should refuse'); },
  (e) => eq([e.type, /No step 'to_categorical'/.test(e.message)], ['KeyError', true], 'a direct run: KeyError as Session.run'),
);
mock.columns.supported = { drop_columns: true, add_column: true, set_categories: true, to_categorical: true };
columns.reset();

// ---------------------------------------------------------------- History text, pure
eq(U.columnEntryText('to_categorical', { axis: 'obs', column: 'cluster' }, 12), `cluster · 12${NB}categories`, 'obs: no axis');
eq(U.columnEntryText('to_categorical', { axis: 'var', column: 'n_hits' }, 1), `var · n_hits · 1${NB}category`, 'var: the axis first; one category');
eq(U.columnEntryText('to_categorical', { axis: 'obs', column: 'cluster' }), 'cluster', 'the count unknown: left out');
eq(U.madeToast('cluster', 12), `cluster is now categorical · 12${NB}categories`, 'toast text');
eq(U.makeAsk('cluster', 1204), 'cluster has 1,204 distinct values · make it categorical anyway?', 'confirm text');
eq(U.columnWrites('to_categorical', { axis: 'obs', column: 'cluster' }), ['obs:cluster'], 'views: what it writes');

console.log(`ok · ${n} checks on Make categorical (mock backend)`);
process.exit(0);
