// Keep / Drop in the Workflows page's editor (drafts) in node against the mock backend: the pure rows and filters of
// state/filterDefaults (every test, types, incomplete rows, duplicates, values kept as they were), then the editor
// with an active workflow that has no Keep / Drop slot (steps.list leaves the step out): the catalog still offers it,
// its schema comes from workflow.extra, Add step makes a slot with no "not installed" issue, its defaults (filters,
// Keep or Drop) go through workflow.edit and the TOML, and a workflow that has the slot does not list it twice.
//
//   node scripts/test-wf-keep-drop.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'wf-keep-drop-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/wf-keep-drop.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { rowsOf, filtersOf, FILTER_OPS, editor, dataset, runtime, steps, workflows, openPending } = S;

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

// ---------- the pure rows and filters ----------
eq(FILTER_OPS.map((o) => o.op), ['isin', 'not_in', 'between', 'ge', 'le', 'isna', 'notna'], 'the tests sclab has');
const f0 = { leiden: { isin: ['0', '3'] }, in_bam_qc: { isin: [true] }, sample: { not_in: ['s1'] }, total_counts: { between: [500, 900] }, n_genes: { ge: 200 }, pct_counts_mt: { le: 20 } };
const rows = rowsOf(f0);
eq(rows.map((r) => [r.column, r.op, r.a, r.b]), [['leiden', 'isin', '0, 3', ''], ['in_bam_qc', 'isin', 'true', ''], ['sample', 'not_in', 's1', ''], ['total_counts', 'between', '500', '900'], ['n_genes', 'ge', '200', ''], ['pct_counts_mt', 'le', '20', '']], 'rows of filters');
eq(filtersOf(rows, () => undefined, f0), { filters: f0, errors: ['', '', '', '', '', ''] }, 'unchanged rows give the same filters (types kept)');
eq(filtersOf(rows, () => undefined).filters.in_bam_qc, { isin: [true] }, 'true reads as a boolean without a type');
eq(rowsOf(null), [], 'no filters, no rows');
eq(rowsOf([1]), [], 'not a table, no rows');

const T = { leiden: 'cat', flag: 'bool', n_genes: 'num' };
const typeOf = (c) => T[c];
const row = (column, op, a = '', b = '') => ({ column, op, a, b });
eq(filtersOf([row('leiden', 'isin', ' 0 , 3 ,')], typeOf), { filters: { leiden: { isin: ['0', '3'] } }, errors: [''] }, 'a category keeps text, blanks dropped');
eq(filtersOf([row('n_genes', 'isin', '200, 300')], typeOf).filters, { n_genes: { isin: [200, 300] } }, 'a number column takes numbers');
eq(filtersOf([row('n_genes', 'not_in', '200, x')], typeOf), { filters: undefined, errors: ['Not a number · use digits'] }, 'text in a number column');
eq(filtersOf([row('flag', 'isin', 'false')], typeOf).filters, { flag: { isin: [false] } }, 'a boolean column takes true / false');
eq(filtersOf([row('flag', 'isin', 'yes')], typeOf).errors, ['Not a boolean · use true or false'], 'not a boolean');
eq(filtersOf([row('leiden', 'isin', 'true')], typeOf).filters, { leiden: { isin: ['true'] } }, 'text stays text in a category column');
eq(filtersOf([row('n_genes', 'between', '200', '5000')], typeOf).filters, { n_genes: { between: [200, 5000] } }, 'between');
eq(filtersOf([row('n_genes', 'between', '5000', '200'), row('n_genes', 'between', '200', '')], typeOf).errors, ['Min above max · swap them', 'Numbers needed · fill both'], 'between errors');
eq(filtersOf([row('n_genes', 'ge', '1.5')], typeOf).filters, { n_genes: { ge: 1.5 } }, '≥');
eq(filtersOf([row('n_genes', 'le', '-2')], typeOf).filters, { n_genes: { le: -2 } }, '≤ negative');
eq(filtersOf([row('n_genes', 'ge', '')], typeOf).errors, ['Number needed · use digits'], '≥ without a number');
eq(filtersOf([row('', 'isin', 'a'), row('leiden', 'isin', '')], typeOf), { filters: undefined, errors: ['Column needed · pick one', 'Values needed · add one or more'] }, 'incomplete rows are left out');
eq(filtersOf([row('leiden', 'isin', '1'), row('leiden', 'not_in', '2'), row('sample', 'isin', 'A')], typeOf), { filters: { leiden: { isin: ['1'] }, sample: { isin: ['A'] } }, errors: ['', 'Column already filtered · remove one', ''] }, 'one filter per column');
eq(filtersOf([row('leiden', 'isin', '1'), row('n_genes', 'ge', '')], typeOf).filters, { leiden: { isin: ['1'] } }, 'the whole rows count, the incomplete stay out');

// missing values (sclab dev111): isna / notna rows without values, an In with `na`
const fNa = { a: { isna: true }, b: { notna: true }, c: { isin: ['1', '3'], na: true }, d: { isin: [], na: true }, e: { isin: ['NA'] } };
const naRows = rowsOf(fNa);
eq(naRows.map((r) => [r.column, r.op, r.a, r.na]), [['a', 'isna', '', undefined], ['b', 'notna', '', undefined], ['c', 'isin', '1, 3', true], ['d', 'isin', '', true], ['e', 'isin', 'NA', undefined]], 'rows of NA filters');
eq(filtersOf(naRows, () => undefined, fNa), { filters: fNa, errors: ['', '', '', '', ''] }, 'unchanged rows give the same filters');
eq(filtersOf(naRows, () => undefined).filters, fNa, 'the same without the slot\'s filters');
eq(filtersOf([{ ...naRows[2], a: '1, 5' }], () => 'cat', fNa).filters, { c: { isin: ['1', '5'], na: true } }, 'an edit of the values keeps na');
eq(filtersOf([{ ...naRows[2], op: 'not_in' }], () => 'cat', fNa).filters, { c: { not_in: ['1', '3'] } }, 'na is In\'s alone');
eq(filtersOf([{ ...row('n', 'isin'), na: true }, row('m', 'isna')], () => 'num').filters, { n: { isin: [], na: true }, m: { isna: true } }, 'the missing values only, and Is NA');

// ---------- the editor, on the mock ----------
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');

eq(steps.list.some((s) => s.name === 'filter_rows'), false, 'steps.list has no Keep / Drop while the workflow has no slot of it');
eq(editor.stepOf('filter_rows'), null, 'the editor does not know it before it reads the extras');
await editor.ensureOpen();
await until(() => editor.draft, 'a draft');
await until(() => editor.extra.length, 'the extras');
const kd = editor.stepOf('filter_rows');
eq([kd?.label, kd?.available, kd?.params.map((p) => p.name)], ['Keep / Drop', true, ['filters', 'shape', 'not', 'drop']], 'its schema from workflow.extra');
eq(editor.catalog.filter((s) => s.name === 'filter_rows').length, 1, 'the catalog offers it once');
eq(editor.catalog.some((s) => s.name === 'qc'), true, 'the catalog keeps the steps of steps.list');
eq(steps.list.some((s) => s.name === 'filter_rows'), false, 'the editor does not change steps.list');

// a copy of the built-in to edit
await editor.duplicateWorkflow();
eq(editor.readOnly, false, 'the copy is editable');
const before = editor.draft.steps.length;
await editor.add('filter_rows');
const at = editor.draft.steps.findIndex((s) => s.step === 'filter_rows');
eq(editor.draft.steps.length, before + 1, 'a slot more');
eq(editor.issues.filter((q) => q.slot === at), [], 'no issue: it is no "not installed" step');
eq(editor.stepLabel('filter_rows'), 'Keep / Drop', 'its label');

// the defaults the form writes: filters and Drop
editor.setDefault(at, 'filters', { leiden: { isin: ['0', '3'] }, n_genes: { ge: 200 } });
await until(() => editor.draft.steps[at].defaults?.filters, 'the filters');
editor.setDefault(at, 'drop', true);
await until(() => editor.draft.steps[at].defaults?.drop === true, 'Drop');
eq(editor.draft.steps[at].defaults, { filters: { leiden: { isin: ['0', '3'] }, n_genes: { ge: 200 } }, drop: true }, 'defaults in the draft');
eq(editor.issues.filter((q) => q.slot === at && q.level === 'error'), [], 'no error');
editor.setDefault(at, 'drop', undefined);
await until(() => editor.draft.steps[at].defaults?.drop === undefined, 'Keep again');
eq(editor.draft.steps[at].defaults, { filters: { leiden: { isin: ['0', '3'] }, n_genes: { ge: 200 } } }, 'Keep: the key is left out');
eq(rowsOf(editor.draft.steps[at].defaults.filters).map((r) => r.column), ['leiden', 'n_genes'], 'the form reads the rows back');

// the workflow has a slot: listed by steps.list, not twice in the catalog
await steps.setWorkflow({ toml: 'sclab_workflow = 1\nname = "Has slot"\n\n[[steps]]\nstep = "filter_rows"\n\n[[steps]]\nstep = "qc"\n' });
eq(steps.list.some((s) => s.name === 'filter_rows'), true, 'steps.list has it with a slot');
eq(editor.catalog.filter((s) => s.name === 'filter_rows').length, 1, 'still once in the catalog');
eq(editor.stepOf('filter_rows')?.label, 'Keep / Drop', 'the schema either way');

console.log(`ok · ${n} checks on Keep / Drop in the workflow editor (mock backend)`);
process.exit(0);
