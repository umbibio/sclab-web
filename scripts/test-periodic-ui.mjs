// Periodic genes in node against the mock backend (docs/contracts/periodic-genes.md): Vite bundles the stores and the
// components as a server (SSR) build; they render to HTML with the same stores. The result RPCs are answered here (the
// mock has no such step). No DOM, no Python: tests/py/test_periodic.py covers the step itself. Checks:
//   - the pure parts: field errors, History's and the summary's line, Profile's caption, the Time options, the Genes
//     choice, the peak time range (wrapping), the reasons' links;
//   - the panel's fields: Time (periodic columns only), Bins with its live line, field errors;
//   - the result: Periodic | All, Profile | Peak times, the summary and stale lines, the table's columns and formats,
//     the empty line with "Show all";
//   - its actions: a row sets Profile's gene, Cmd/Ctrl+click a Genes tab, Expand a plot tab, Copy genes, the CSV with
//     the Peak time shown;
//   - elsewhere: the Genes filter, the check column, the "gene tag" row, Enrichment's Tags, Export's Rows.
//
//   node scripts/test-periodic-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'periodic-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/periodic-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, runtime, steps, results, plots, tables, toasts, columns, enrichUi, TableExportForm, openPending } = U;
const { PE_TEXT, binsError, harmonicsError, typed, historyParams, summaryText, profileCaption, peakRange, peakBands } = U;
const { timeOptionLabel, fmtTime, fmtTimeRange, genesChoice, periodOfRecord, kindOf, fmtCell, reasonLink, rowParams, expandFigure, pickPeriodicGene } = U;
const { ResultView, ProfileFigure, PeakTimes, PeriodicFields, StepPanel, SlotDefaults, FrameTools, DataGrid, ColumnsPanel } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const has = (html, s, what) => {
  n++;
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 6000)}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
/** the rendered HTML's text: comments and tags out, entities back, whitespace collapsed */
const text = (h) =>
  h
    .replace(/<!--[^]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ');

// ================================================================ the pure parts
eq([binsError(10), binsError(3), binsError(101), binsError(4.5), binsError('abc')], ['', PE_TEXT.errBins, PE_TEXT.errBins, PE_TEXT.errBins, PE_TEXT.errBins], 'Bins: a whole number from 4 to 100');
eq([harmonicsError(4, 10), harmonicsError(5, 10), harmonicsError(0, 10)], ['', 'Use a whole number from 1 to 4', 'Use a whole number from 1 to 4'], "Harmonics' top follows Bins");
eq(
  [harmonicsError(2, 5), harmonicsError(2, 3), harmonicsError(1, 3), harmonicsError(2, 1)],
  ['Use 1 · 5 bins allow 1 harmonic', 'Use 1 · 3 bins allow 1 harmonic', '', 'Use 1 · 1 bin allows 1 harmonic'],
  'one value left: it says so',
);
eq([harmonicsError(2, 'abc'), harmonicsError(0, 200)], ['', 'Use a whole number from 1 to 49'], 'no usable Bins: the widest range');
eq([typed('12'), typed('1,000'), typed('ab')], [12, 1000, 'ab'], 'a typed field');
const params = { time_key: 'pseudotime', n: 10, alpha: 0.05, n_harmonics: 1, layer: 'counts' };
eq(historyParams(params), 'pseudotime · counts · 10 bins · 1 harmonic · adj. p 0.05', "History's parameters");
eq(rowParams('Periodic Genes', params), 'pseudotime · counts · 10 bins · 1 harmonic · adj. p 0.05', 'the History row');
eq(rowParams('Periodic Genes', { ...params, method: 'cosinor', min_pct_power_below: null }), 'pseudotime · counts · 10 bins · 1 harmonic · adj. p 0.05', 'cosinor, the default, is not named');
eq(
  rowParams('Periodic Genes', { time_key: 'pseudotime', method: 'periodogram', n: 12, layer: 'counts', n_harmonics: null, alpha: null, min_pct_power_below: 0.75 }),
  'pseudotime · counts · 12 bins · periodogram',
  'a periodogram run names its method',
);
eq(summaryText({ n_periodic: 412, n_genes: 18204, bins: 10 }, params), '412 of 18,204 genes · 10 bins · 1 harmonic · adj. p 0.05 · counts', 'the summary');
eq(profileCaption('SAG1', 0.31, 1.24, 2.1e-8, null), 'SAG1 · peak 0.31 · amplitude 1.24 · adj. p 2.1e-8', "Profile's caption");
eq(profileCaption('SAG1', 0.31, 1.24, 2.1e-8, null, 4.12), 'SAG1 · peak 0.31 · peak value 4.12 · amplitude 1.24 · adj. p 2.1e-8', 'with Harmonics above 1');

eq(timeOptionLabel({ column: 'pseudotime', t_range: [0, 1], periodic: true, t_units: null }), 'pseudotime · periodic', 'a periodic time');
eq(timeOptionLabel({ column: 'real_time', t_range: [0, 24], periodic: true, t_units: 'h' }), 'real_time · 24 h · periodic', 'a real time');
eq(timeOptionLabel({ column: 'pseudotime_2', t_range: [0, 1], periodic: false, t_units: null }), 'pseudotime_2', 'an open one');
eq([fmtTime(0.1234, null), fmtTime(5.25, 'h'), fmtTimeRange(0.12, 0.3, null), fmtTimeRange(5.2, 9, 'h')], ['0.12', '5.3 h', '0.12–0.30', '5.2–9.0 h'], 'time values');
eq([fmtCell(0.314, 'time', null), fmtCell(5.21, 'time', 'h')], ['0.31', '5.2 h'], 'the time cell');
const times = [
  { column: 'pseudotime', t_range: [0, 1], periodic: true, t_units: null },
  { column: 'real_time', t_range: [0, 24], periodic: true, t_units: 'h' },
  { column: 'open', t_range: [0, 1], periodic: false, t_units: null },
];
eq([periodOfRecord(times, 'pseudotime'), periodOfRecord(times, 'real_time'), periodOfRecord(times, 'open'), periodOfRecord(times, 'x')], [1, 24, null, null], 'the Cyclic period');
const tags = [
  { column: 'periodic', n: 412 },
  { column: 'highly_variable', n: 2000 },
  { column: 'mt', n: 0 },
];
eq(
  genesChoice(18204, tags).map((o) => [o.label, o.disabled]),
  [['All genes · 18,204', false], ['Highly variable genes · 2,000', false], ['Periodic genes · 412', false], ['mt · 0', true]],
  'the Genes choice',
);

const round = (r) => r.map((v) => +v.toFixed(3));
eq(round(peakRange(0.2, 0.4, 0, 1)), [0.2, 0.4], 'a range');
eq(round(peakRange(0.4, 0.2, 0, 1)), [0.2, 0.4], 'dragged backwards');
eq(round(peakRange(0.9, 1.1, 0, 1)), [0.9, 0.1], 'over the end: wraps');
eq(round(peakRange(0.1, -0.1, 0, 24)), [21.6, 2.4], 'over the start, in hours');
eq(peakRange(0, 1.2, 0, 1), null, 'the whole cycle: no range');
eq(peakBands([0.9, 0.1], 0, 1), [[0.9, 1], [0, 0.1]], "a wrapped range's two bands");

eq(reasonLink('Needs a pseudotime · see Guided Pseudotime')?.text, 'Guided Pseudotime', 'the link in "Needs a pseudotime"');
eq(reasonLink('Needs a periodic pseudotime · fit a closed path in Guided Pseudotime')?.target, { step: 'guided_pseudotime' }, 'and in "Needs a periodic pseudotime"');

// ================================================================ a dataset with a periodic time and a result
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary && steps.items.length, 'open');

const GENES = ['SAG1', 'BAG1', 'ROP1'];
const COLUMNS = ['cosinor_amplitude', 'cosinor_curve_peak_time', 'cosinor_padj', 'cosinor_r_squared', 'cosinor_pvalue', 'cosinor_intercept'];
const info = (over = {}) => ({
  key: 'periodic_genes',
  kind: 'periodic_genes',
  name: 'Periodic genes · pseudotime',
  method: null,
  params,
  groups: ['periodic', 'all'],
  identities: [],
  skipped: [],
  columns: [{ name: 'gene', kind: 'gene' }, ...COLUMNS.map((name) => ({ name, kind: 'number' }))],
  n_rows: 60,
  history_id: 0,
  time: null,
  periodic: { time_key: 'pseudotime', t_range: [0, 1], t_units: null, n_periodic: 3, n_genes: 60, bins: 10, dropped: 2, stale: false, ...over },
});
let listed = info();
let found = GENES;
const table = (p) => ({
  columns: ['gene', ...COLUMNS],
  rows: found.slice(p.offset ?? 0, (p.offset ?? 0) + (p.limit ?? 100)).map((g, i) => [g, 1.24, 0.31 + i / 10, 2.1e-8, 0.91, 1e-9, 1.1]),
  total: found.length,
  offset: p.offset ?? 0,
});
const calls = [];
const real = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = (method, p, o) => {
  calls.push([method, p]);
  if (method === 'results.list') return Promise.resolve([listed]);
  if (method === 'result.table') return Promise.resolve(table(p));
  if (method === 'genes.tagged') return Promise.resolve({ genes: GENES });
  return real(method, p, o);
};
dataset.summary = {
  ...dataset.summary,
  obs: [...dataset.summary.obs, { name: 'pseudotime', kind: 'numeric' }],
  times,
  gene_tags: [
    { column: 'highly_variable', n: 20 },
    { column: 'periodic', n: 3 },
    { column: 'mt', n: 0 },
  ],
};
eq([plots.periodOf('pseudotime'), plots.periodOf('real_time'), plots.periodOf('open')], [1, 24, null], 'the Genes tab reads the time record');

// ================================================================ the panel's fields
const panel = (over = {}) => ({
  params: {
    time_key: { value: 'real_time' },
    n: { value: 10 },
    alpha: { value: 0.05 },
    n_harmonics: { value: 1 },
    layer: { value: 'counts', options: [['counts', 'counts'], ['X', 'X']] },
  },
  reason: null,
  warning: null,
  periodic: { bins: 10, smallest: 212, under: 0 },
  ...over,
});
const fields = (p, values = {}) => render(PeriodicFields, { props: { key: 'periodic_genes', panel: p, values, locked: false } }).body;
let h = fields(panel());
let t = text(h);
for (const s of ['Time', 'pseudotime · periodic', 'real_time · 24 h · periodic', 'Bins', '10 bins · 212 cells in the smallest', 'Adjusted p below', 'More options']) has(t, s, `the fields: ${s}`);
ok(!/>open</.test(h), 'only periodic times');
has(text(fields(panel({ periodic: { bins: 10, smallest: 3, under: 2 } }))), '2 of 10 bins under 30 cells · left out', 'bins under 30 cells');
t = text(fields(panel(), { n: 3, alpha: 2 }));
has(t, 'Use a whole number from 4 to 100', "Bins' error");
has(t, 'Use a number above 0, up to 1', "Adjusted p's error");
ok(!t.includes('cells in the smallest'), 'no bins line under an error');
has(text(fields(panel(), { n_harmonics: 2 })), 'More options · 1 set', 'a changed harmonic counts');
const allTimes = dataset.summary.times;
dataset.summary = { ...dataset.summary, times: allTimes.filter((x) => !x.periodic) };
h = fields(panel());
const select = h.slice(h.indexOf('<select'), h.indexOf('</select>'));
ok(/^<select[^>]* disabled/.test(select) && select.includes('No periodic time yet'), 'no periodic time: the Time select is off and says so');
dataset.summary = { ...dataset.summary, times: allTimes };

// ================================================================ the result
await results.reload();
await until(() => results.list.length === 1, 'the result');
const view = results.view('periodic_genes');
eq([view.group, view.fig, view.peak, view.gene], ['periodic', 'profile', null, null], 'Periodic and Profile to start');
const kind = kindOf(results.list[0]);
eq([kind.exportable, kind.deletable, kind.defaultSort(results.list[0])], [true, false, { column: 'cosinor_padj', desc: false }], 'export, no delete, adj. p low first');
eq(
  kind.code(results.list[0], 'periodic', null),
  'df = adata.var.loc[adata.var["periodic"], ["cosinor_amplitude", "cosinor_curve_peak_time", "cosinor_padj"]].sort_values("cosinor_padj")\n',
  'the Code',
);
const keep = () => results.lastTable.set('periodic_genes', { ...table({}), tag: 'periodic_genes|periodic|' });
keep();
const show = (size) => render(ResultView, { props: { info: results.list[0], size } }).body;
for (const size of ['compact', 'full']) {
  h = show(size);
  t = text(h);
  for (const s of ['Periodic genes · pseudotime', '3 of 60 genes · 10 bins · 1 harmonic · adj. p 0.05 · counts', 'Periodic · 3', 'All · 60', 'Profile', 'Peak times', 'Amplitude', 'Peak time', 'adj. p', 'SAG1', '2 bins left out · under 30 cells'])
    has(t, s, `${size}: ${s}`);
  ok(!t.includes('Contrast') && !t.includes('rerun to update'), `${size}: no Contrast, not stale`);
  eq(/R²|Mean/.test(t), size === 'full', `${size}: R² and Mean in History & tables only`);
  ok(!t.includes('cosinor_phase'), `${size}: the phase isn't shown`);
}
has(h, 'aria-label="Export"', 'Export');
ok(!h.includes('aria-label="Delete"'), 'no Delete');
listed = info({ stale: true });
await results.reload();
has(text(show('compact')), 'pseudotime changed since this run · rerun to update', 'the stale line');
listed = info({ n_periodic: 0 });
found = [];
await results.reload();
keep();
t = text(show('compact'));
has(t, 'No periodic genes at adj. p 0.05 · Show all', 'no genes found');
ok(!t.includes('No genes at adj. p ≤'), 'not DE’s line');
results.setGene('periodic_genes', 'SAG1');
results.setGroup('periodic_genes', 'periodic');
eq(results.view('periodic_genes').gene, null, 'none periodic: no gene kept');
h = render(ProfileFigure, { props: { info: results.list[0], size: 'mini' } }).body;
ok(h.includes('data-profile=""') && text(h).includes('No periodic genes at adj. p 0.05') && !text(h).includes('SAG1'), 'Profile draws none, though rows were listed before');
listed = info();
found = GENES;
await results.reload();

// ================================================================ actions
pickPeriodicGene('periodic_genes', 'pseudotime', 'BAG1', false, 'inspector');
eq([results.view('periodic_genes').gene, plots.shownColor?.gene], ['BAG1', 'BAG1'], 'a row: Profile draws it, the plot colors by it');
has(render(ProfileFigure, { props: { info: results.list[0], size: 'mini' } }).body, 'data-profile', 'Profile renders');
pickPeriodicGene('periodic_genes', 'pseudotime', 'ROP1', true, 'inspector');
const genesTab = plots.tabs.find((x) => x.kind === 'genes');
eq([genesTab?.gene, genesTab?.x], ['ROP1', 'pseudotime'], 'Cmd/Ctrl+click: a Genes tab along the time');
eq(plots.label(genesTab), 'ROP1 · along pseudotime', 'its name');
eq(results.view('periodic_genes').gene, 'BAG1', 'Profile keeps its gene');
expandFigure('profile', 'periodic_genes', 'periodic', null, '', 'inspector');
eq(plots.label(plots.active), 'Profile · BAG1', "Expand: Profile's tab");
expandFigure('peaks', 'periodic_genes', 'periodic', null, '', 'inspector');
eq(plots.label(plots.active), 'Peak times', "Expand: Peak times' tab");
results.setPeak('periodic_genes', [0.9, 0.1]);
has(text(render(PeakTimes, { props: { info: results.list[0], size: 'mini' } }).body), '0.90–0.10', "the range's chip");
eq(results.view('periodic_genes').fig, 'profile', 'Profile is shown');
for (const size of ['compact', 'full']) {
  h = show(size);
  ok(h.includes('data-peak-chip') && text(h).includes('0.90–0.10'), `${size}: the chip over Profile too`);
}
calls.length = 0;
await results.table(results.list[0], results.view('periodic_genes'));
eq(calls[0][1].peak, [0.9, 0.1], 'the table asks for the range');
let copied = '';
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (s) => void (copied = s) } }, configurable: true });
await results.copyGenes(results.list[0]);
eq(copied, 'SAG1\nBAG1\nROP1', 'Copy genes: the shown genes, one per line');
ok(
  toasts.items.some((m) => m.text === 'Copied 3 genes'),
  'the toast',
);
results.setPeak('periodic_genes', null);
let csv = null;
globalThis.URL.createObjectURL = (b) => ((csv = b), 'blob:x');
globalThis.URL.revokeObjectURL = () => {};
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
await results.exportCsv(results.list[0]);
const [head, first] = (await csv.text()).split('\n');
ok(head.startsWith('gene') && head.includes(',cosinor_curve_peak_time,') && !/cosinor_phase|cosinor_peak_time/.test(head), `the CSV carries the Peak time shown (${head})`);
has(first, ',0.31,', "and the screen's value");
// a result from before sclab dev107 has the first harmonic's column only: the same "Peak time"
const older = { ...listed, columns: listed.columns.map((c) => (c.name === 'cosinor_curve_peak_time' ? { ...c, name: 'cosinor_peak_time' } : c)) };
for (const [what, i] of [['now', listed], ['before dev107', older]])
  eq(results.visibleColumns(i, 'full').filter((c) => c.label() === 'Peak time').map((c) => c.name), [i === older ? 'cosinor_peak_time' : 'cosinor_curve_peak_time'], `one Peak time column, ${what}`);
// with 2 or more harmonics the two peak times differ: the Code takes the table's
for (const [what, i] of [['now', listed], ['before dev107', older]]) {
  const two = { ...i, params: { ...i.params, n_harmonics: 2 } };
  const shown = results.visibleColumns(two, 'full').find((c) => c.label() === 'Peak time').name;
  eq(kindOf(two).code(two, 'periodic', null).match(/cosinor\w*peak_time/g), [shown], `the Code and the table name one column, ${what}`);
}
delete globalThis.document;

// ================================================================ elsewhere
h = render(FrameTools, { props: { frame: 'var' } }).body;
for (const s of ['All genes ·', 'Highly variable genes · 20', 'Periodic genes · 3', 'mt · 0']) has(text(h), s, `the Genes filter: ${s}`);
ok(!render(FrameTools, { props: { frame: 'obs' } }).body.includes('frame-genes'), 'not on Cells');
tables.setGenes('var', 'periodic');
eq(tables.genesTag('var'), 'periodic', 'the filter');
calls.length = 0;
await tables.page('var').catch(() => {});
eq(calls[0][1].tag, 'periodic', 'var.table gets the tag');
tables.setGenes('var', 'mt');
eq(tables.genesTag('var'), null, 'a tag with no genes limits nothing');
tables.setGenes('var', null);
const form = (tag) =>
  new TableExportForm(
    'var',
    { merged: false, label: null, samples: [], original: false, columns: ['periodic'], rows: 60, shown: 3, name: 'd' },
    { query: null, sort: null, desc: false, visible: null, ...(tag ? { tag } : {}) },
  );
eq([form().searched, form('periodic').searched, form('periodic').rowCount, form('periodic').params().tag], [false, true, 3, 'periodic'], "Export's Rows while filtered");

const col = { name: 'periodic', label: 'periodic', at: 1, w: '80px', right: false, mono: false, check: true, text: (v) => String(v) };
const geneCol = { name: 'gene', label: 'gene', at: 0, w: '80px', right: false, mono: true, text: String };
h = render(DataGrid, { props: { label: 'Genes', columns: [geneCol, col], rows: [['SAG1', 'True'], ['BAG1', 'False']], first: 0, total: 2, sort: null, entity: 0 } }).body;
eq([(h.match(/aria-label="True"/g) ?? []).length, /\b(True|False)\b/.test(text(h))], [1, false], 'periodic draws as a check, not True/False');

const column = (name, dtype) => ({ name, dtype, ordered: false });
columns.lists = { var: { id: 0, axis: 'var', columns: [column('periodic', 'bool'), column('mean', 'float')], total: 60, batch_key: null, support: { drop_columns: true, add_column: true, set_categories: true } } };
columns.panel('var').open = true;
h = render(ColumnsPanel, { props: { frame: 'var' } }).body;
eq((h.match(/data-gene-tag/g) ?? []).length, 1, 'the tag column’s row');
has(text(h), 'gene tag', '"gene tag"');

eq(
  enrichUi.tagRows('enrich').map((r) => [r.name, r.n, r.on]),
  [['Highly variable genes', 20, false], ['Periodic genes', 3, false], ['mt', 0, false]],
  "Enrichment's Tags",
);
enrichUi.toggleList('enrich', 'tag:periodic');
await until(() => enrichUi.st.enrich?.tags.periodic?.length === 3, 'the tag’s genes');
ok(enrichUi.tagRows('enrich')[1].on, 'ticked');
// All · None on the Tags group (the tag with no genes is left out by CheckGroups)
const tagIds = enrichUi.tagRows('enrich').filter((r) => r.n).map((r) => r.id);
const ticks = () => enrichUi.tagRows('enrich').map((r) => r.on);
enrichUi.setLists('enrich', tagIds, true);
await until(() => enrichUi.st.enrich?.tags.highly_variable?.length === 3, 'All reads the other tag');
eq(ticks(), [true, true, false], 'All ticks the tags');
enrichUi.setLists('enrich', tagIds, false);
eq(ticks(), [false, false, false], 'None unticks them');
eq(Object.keys(enrichUi.of('enrich').lists), [], 'no tag among the lists');

// Integration's Genes: sclab's options (highly variable, all, then the boolean var columns), read as the Genes choice, in
// its order
const integration = steps.items.find((i) => i.step.name === 'integration');
const genes = [['Highly variable genes', 'highly_variable'], ['All genes', null], ['mt', 'mt'], ['periodic', 'periodic']];
integration.step.params.push({ type: 'Choice', name: 'mask_var', label: 'Genes', help: '', default: null, visible: true, enabled: true, omit_hidden: false, options: genes });
steps.pick(integration.key);
await until(() => steps.panels[integration.key] && !steps.refreshing[integration.key], 'the Integration panel');
steps.panels[integration.key] = { ...steps.panels[integration.key], params: { ...steps.panels[integration.key].params, mask_var: { value: 'periodic', visible: true, enabled: true, options: genes } } };
h = render(StepPanel, { props: {} }).body;
const options = [...h.matchAll(/<option([^>]*)>([\s\S]*?)<\/option>/g)].map((m) => [text(m[2]).trim(), m[1].includes('disabled')]);
eq(
  options.filter(([label]) => /genes|mt/i.test(label)),
  [[`All genes · ${dataset.summary.n_vars.toLocaleString('en-US')}`, false], ['Highly variable genes · 20', false], ['Periodic genes · 3', false], ['mt · 0', true]],
  "Integration's Genes",
);

// the workflow editor: a param with no control (File, Data) has a row only when the workflow sets it, its value as text
const editorText = (name, params, values, readOnly = false) =>
  text(render(SlotDefaults, { props: { step: { name, label: name, params }, inst: name, values, errors: {}, readOnly, onparam: () => {} } }).body).trim();
const data = (name, label, type = 'Data') => ({ type, name, label, help: '', default: null });
const gp = [
  data('cells_selection', 'Cells selection'),
  data('order_dims', 'Components'),
  data('order_fit_selection', 'Fit selection'),
  data('n_dims', 'Dimensions'),
  data('guide', 'Path'),
  { type: 'Text', name: 'key_added', label: 'Key added', help: '', default: 'pseudotime' },
];
eq(editorText('guided_pseudotime', gp, {}), 'Key added', 'nothing set: no row for a param with no control');
eq(
  editorText('guided_pseudotime', gp, {
    cells_selection: { filters: { total_counts: { ge: 500 } } },
    order_dims: [0, 2],
    order_fit_selection: { mask: 'm1', n: 4305 },
    n_dims: 20,
    guide: { path: 'M0 0 L1 1 L2 0', basis: 'X_umap', dims: [0, 1] },
  }),
  'Cells selection total_counts ≥ 500 Components UMAP 1, UMAP 3 Fit selection cell mask · 4,305 cells Dimensions 20 Path Drawn · 3 points · UMAP 1 × UMAP 2 Key added',
  'set: the value as text',
);
eq(editorText('guided_pseudotime', gp, { order_dims: [0, 1, 2] }), 'Components 1, 2, 3 Key added', 'components with no embedding set');
eq(editorText('guided_pseudotime', gp, { order_rep: 'X_pca', order_dims: [1, 2] }), 'Components PC2, PC3 Key added', "the embedding's names");
eq(editorText('guided_pseudotime', gp, { guide: { path: 'auto' } }), 'Path Auto Key added', 'a legacy Automatic guide');
eq(editorText('attach_metadata', [data('path', 'Table', 'File')], {}), 'No parameters', 'no file set');
eq(editorText('attach_metadata', [data('path', 'Table', 'File')], { path: '/files/meta.csv' }), 'Table meta.csv', "a file's name");
eq(
  editorText('gene_set_scores', [data('sets', 'Gene sets'), data('reference', 'Reference'), data('registry', 'Genome registry')], {
    sets: [
      { id: 'a', name: 'Cell cycle', genes: ['g1', 'g2'] },
      { id: 'b', name: 'Hypoxia', genes: Array.from({ length: 40 }, (_, i) => `h${i}`) },
    ],
    reference: 'ref1',
  }),
  'Gene sets Cell cycle · 2 genes, Hypoxia · 40 genes Reference ref1',
  'gene sets by name',
);
eq(
  editorText('enrichment', [data('gene_lists', 'Gene lists'), data('background', 'Background')], { gene_lists: { up: ['g1'] }, background: ['g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7'] }),
  'Gene lists up · 1 gene Background g1, g2, g3, g4, g5 and 2 more',
  'lists',
);
eq(editorText('set_layer_roles', [data('roles', 'Roles')], { roles: { X: 'lognorm', counts: 'counts' } }), 'Roles X: log-normalized · counts: raw counts', 'layer roles');
eq(editorText('gene_set_scores', [data('sets', 'Gene sets')], { sets: [] }), 'Gene sets None', 'set, and empty');
eq(editorText('enrichment', [data('background', 'Background')], { background: [''] }), 'Background None', 'a set value whose text is empty keeps its row');
const blank = render(SlotDefaults, { props: { step: { name: 'enrichment', label: 'Enrichment', params: [data('background', 'Background')] }, inst: 'e', values: { background: [''] }, errors: {}, readOnly: false, onparam: () => {} } }).body;
eq(blank.includes('Reset Background'), true, 'and its reset');
const set = (readOnly) => render(SlotDefaults, { props: { step: { name: 'sctype', label: 'scType', params: [data('markers_path', 'Markers file', 'File')] }, inst: 's', values: { markers_path: 'm.csv' }, errors: {}, readOnly, onparam: () => {} } }).body;
eq([set(false).includes('Reset Markers file'), set(true).includes('Reset Markers file')], [true, false], 'a set value has its reset');

// Periodic genes' alpha there (the schema as steps.list gives it, without bounds): a number field, not a slider
const alphaParam = { type: 'Float', name: 'alpha', label: 'Adjusted p below', help: '', default: 0.05, min: null, max: null, step: null };
const alphaForm = render(SlotDefaults, { props: { step: { name: 'periodic_genes', label: 'Periodic genes', params: [alphaParam] }, inst: 'pg', values: { alpha: 0.0001 }, errors: {}, readOnly: false, onparam: () => {} } }).body;
const alphaInput = alphaForm.match(/<input[^>]*>/g) ?? [];
eq(alphaInput.length, 1, 'one field');
ok(/type="number"/.test(alphaInput[0]) && /value="0\.0001"/.test(alphaInput[0]) && /step="any"/.test(alphaInput[0]), 'a number field that takes 0.0001');
ok(!/ (min|max)=/.test(alphaInput[0]), 'no bounds');

console.log(`test-periodic-ui: ${n} checks passed`);
process.exit(0);
