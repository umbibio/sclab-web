// Export table (docs/contracts/table-export.md: state/tableExport.svelte.ts, TableExportDialog, the Cells and Genes tabs'
// Export…) in node on the mock backend: an SSR build, so the components render to HTML with the same stores; no DOM,
// no Python (tests/py/test_cells_export.py covers sclab_web.cells_export and the round trip).
// Checks:
//   - Export… (secondary, tooltip "Export this table to a file") on both tabs, the old Download CSV and its chevron menu
//     gone; it opens the dialog with table.export_info; both titles;
//   - Rows: while a search is active Shown · N | All · M (Shown the default), else no control and the muted "All M rows";
//     Rows and Samples combine, the counts live;
//   - the table's visible columns start ticked, in table order;
//   - merged: Samples (each with its cells, All), "3 of 5 samples · 8,200 cells", Columns with All / None,
//     the barcode locked "Always included", Barcodes Original (default) | Merged and the note;
//   - Original with more than one sample: the sample column on and locked "Needed to tell repeated barcodes apart"; one
//     sample or Merged: not;
//   - not kept: Original disabled with "Original barcodes weren't kept for this merge", Merged chosen;
//   - the filter field above 12 columns only; All / None act on the filtered columns;
//   - the file name: "<dataset>_cells.csv" / "<dataset>_genes.csv", "<sample>_cells.csv" for one sample, a typed name kept;
//   - not merged: no Samples, no Barcodes;
//   - the summary line ("1,204 rows · 12 columns", "No rows to export", "Choose at least one column"), Export disabled
//     for the last two;
//   - Export: the params table.export_csv gets (search, sort, scope), the CSV saved under the file name, the toasts.
//
//   node scripts/test-table-export-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'table-export-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/table-export-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
// downloads: the file name and the blob
const saved = [];
let lastBlob = null;
URL.createObjectURL = (b) => ((lastBlob = b), 'blob:x');
URL.revokeObjectURL = () => {};
globalThis.document = {
  baseURI: `${ORIGIN}/`,
  getElementById: () => null,
  createElement: () => {
    const a = { href: '', download: '', click: () => saved.push({ name: a.download, blob: lastBlob }), remove() {} };
    return a;
  },
  body: { appendChild() {} },
  documentElement: {},
  addEventListener() {},
  removeEventListener() {},
};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, toasts, tables, dataset, tableExport, TableExportForm, TX_TEXT: T, TX_FILTER_ABOVE, samplesSummary, MOCK_SUMMARY, TableExportDialog, FrameTools } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const has = (html, s, what) => {
  n++;
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 4000)}`);
};
const hasnt = (html, s, what) => {
  n++;
  if (html.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found`);
};
const count = (html, s) => html.split(s).length - 1;
const section = (s) => console.log(`ok ${s}`);
const html = (C, props) => render(C, props ? { props } : undefined).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');
const dialog = () => html(TableExportDialog, { form: tableExport.form });
const last = () => toasts.msgs[toasts.msgs.length - 1];
const NB = '\u00a0';
const N0 = () => MOCK_SUMMARY.n_obs;

await runtime.boot();
const mock = runtime.backend;
ok(mock.tableExport, 'the mock backend has Export table');
const COLS = MOCK_SUMMARY.obs.map((c) => c.name);
const FIVE = [
  { value: 'A', n: 2000 },
  { value: 'B', n: 3000 },
  { value: 's-3', n: 3200 },
  { value: 'D', n: 5000 },
  { value: 'E', n: 5318 },
];

// ================================================================ the button, merged dialog
{
  let h = html(FrameTools, { frame: 'obs' });
  ok(new RegExp(`data-sc="btn-secondary"[^>]*title="${T.tip}"[^>]*>${T.open}</button>`).test(h), 'Cells: Export… (secondary) with its tooltip');
  eq(T.tip, 'Export this table to a file', 'tooltip verbatim');
  hasnt(h, 'role="dialog"', 'no dialog yet');
  has(html(FrameTools, { frame: 'var' }), `>${T.open}</button>`, 'Genes: Export… too');
  hasnt(h, 'Download CSV', 'no Download CSV');
  hasnt(h, 'aria-haspopup', 'no chevron menu');
  hasnt(h, 'role="menu"', 'no menu');

  mock.tableExport.force = { label: 'sample', samples: FIVE, kept: true };
  await tableExport.open('obs');
  const f = tableExport.form;
  ok(f, 'the dialog opens');
  has(html(FrameTools, { frame: 'obs' }), `<h2 id="sc-cx-title">${T.titleObs}</h2>`, 'mounted by the Cells tools');
  eq([f.info.merged, f.info.label, f.info.original, f.info.name], [true, 'sample', true, MOCK_SUMMARY.name], 'table.export_info: merged, label, kept, name');
  eq(f.info.columns, ['sample', ...COLS], 'columns: the label first, then the obs columns');
  h = dialog();
  has(h, `<span id="sc-cx-samples" class="rlabel">${T.samples}</span>`, 'Samples');
  eq(count(h, 'name="cx-sample"'), 5, 'one row per sample');
  has(h, '<span class="cname mono">s-3</span> <span class="cnum">3,200</span>', 'a sample with its cells');
  ok(/name="cx-samples-all" checked=""/.test(h), 'All checked');
  eq(f.samplesSummary, `5 of 5 samples · 18,518${NB}cells`, 'the summary: all');
  has(h, `<p class="hint" data-cx="samples-summary">${f.samplesSummary}</p>`, 'the samples summary under the list');
  f.toggleSample('D', false);
  f.toggleSample('E', false);
  eq(f.samplesSummary, `3 of 5 samples · 8,200${NB}cells`, 'the summary as the spec writes it');
  eq(samplesSummary(1, 1, 1), `1 of 1 sample · 1${NB}cell`, 'singular');
  ok(!/name="cx-samples-all" checked=""/.test(dialog()), 'All not checked with some');
  f.setAllSamples(true);
  eq(f.samples, ['A', 'B', 's-3', 'D', 'E'], 'All: every sample, in order');

  has(h, `<span id="sc-cx-columns" class="rlabel">${T.columns}</span>`, 'Columns');
  ok(new RegExp(`>${T.all}</button> <button[^>]*>${T.none}</button>`).test(h), 'All / None');
  ok(new RegExp(`<label class="crow locked" title="${T.always}"><input type="checkbox" name="cx-col-barcode" checked="" disabled=""/>`).test(h), 'the barcode: locked, "Always included"');
  eq(T.always, 'Always included', 'verbatim');
  hasnt(h, 'name="cx-filter"', `${COLS.length + 1} columns: no filter`);

  has(h, 'aria-label="Barcodes"', 'Barcodes');
  ok(/aria-checked="true"[^>]*>Original<\/button>/.test(h), 'Original by default');
  has(h, `<p class="hint">Original: as in each sample's file</p>`, 'its note');
  section('merged: samples, summary, columns, barcodes');
}

// ================================================================ the sample column forced; not kept
{
  const f = tableExport.form;
  eq(f.forced, 'sample', 'Original + 5 samples: the sample column forced');
  f.toggleCol('sample', false);
  ok(f.isOn('sample'), 'it stays on');
  let h = dialog();
  ok(new RegExp(`<label class="crow locked" title="${T.forced}"><input type="checkbox" name="cx-col" value="sample" checked="" disabled=""/>`).test(h), 'locked, with its tooltip');
  eq(T.forced, 'Needed to tell repeated barcodes apart', 'verbatim');
  f.setAllSamples(false);
  f.toggleSample('B', true);
  eq(f.forced, null, 'one sample: not forced');
  f.setAllSamples(true);
  f.setBarcodes('merged');
  eq(f.forced, null, 'Merged: not forced');
  hasnt(dialog(), `title="${T.forced}"`, 'no lock on the sample column');
  tableExport.close();

  mock.tableExport.force = { label: 'sample', samples: FIVE, kept: false };
  await tableExport.open('obs');
  const g = tableExport.form;
  eq(g.barcodes, 'merged', 'not kept: Merged');
  h = dialog();
  ok(new RegExp(`<span class="segwrap" title="${T.notKept}"><button type="button" role="radio" data-sc="seg" aria-checked="false" disabled=""[^>]*>Original</button>`).test(h), 'Original disabled with its tooltip');
  eq(T.notKept, "Original barcodes weren't kept for this merge", 'verbatim');
  g.setBarcodes('original');
  eq(g.barcodes, 'merged', 'Original can\'t be chosen');
  eq(g.forced, null, 'nothing forced');
  tableExport.close();
  section('the sample column forced; not kept');
}

// ================================================================ the filter field; All / None on the filtered columns
{
  const many = Array.from({ length: TX_FILTER_ABOVE + 1 }, (_, i) => (i % 2 ? `qc_${i}` : `col_${i}`));
  const f = new TableExportForm('obs', { merged: false, label: null, samples: [], original: false, columns: many, name: 'big.h5ad', rows: 10, shown: 10 });
  ok(f.showFilter, `${many.length} columns: the filter`);
  has(html(TableExportDialog, { form: f }), `name="cx-filter" type="search"`, 'the filter field');
  const twelve = new TableExportForm('obs', { merged: false, label: null, samples: [], original: false, columns: many.slice(0, TX_FILTER_ABOVE), name: 'x', rows: 10, shown: 10 });
  ok(!twelve.showFilter, '12 columns: none');
  f.filter = 'QC';
  eq(f.shownCols, many.filter((c) => c.startsWith('qc_')), 'the filter, case-insensitive');
  f.setCols(false);
  eq(f.cols, many.filter((c) => c.startsWith('col_')), 'None: the filtered ones off, the rest kept');
  f.setCols(true);
  eq(f.cols, many, 'All: back on');
  f.filter = 'zzz';
  has(html(TableExportDialog, { form: f }), T.noColumns, 'no match');
  section('the filter field and All / None');
}

// ================================================================ file names; not merged
{
  mock.tableExport.force = { label: 'sample', samples: FIVE, kept: true };
  await tableExport.open('obs');
  const f = tableExport.form;
  eq(f.fileName, 'mock_pbmc_cells.csv', '"<dataset>_cells.csv"');
  f.setAllSamples(false);
  f.toggleSample('s-3', true);
  eq(f.fileName, 's-3_cells.csv', 'one sample: "<sample>_cells.csv"');
  has(dialog(), 'name="cx-file" class="field mono" data-sc="field" value="s-3_cells.csv"', 'in the field');
  f.toggleSample('A', true);
  eq(f.fileName, 'mock_pbmc_cells.csv', 'two: the dataset again');
  f.setName('mine.csv');
  f.setAllSamples(true);
  eq(f.fileName, 'mine.csv', 'a typed name stays');
  tableExport.close();

  mock.tableExport.force = null;
  await tableExport.open('obs');
  const g = tableExport.form;
  eq([g.info.merged, g.hasSamples, g.merged], [false, false, false], 'not merged');
  const h = dialog();
  hasnt(h, 'data-cx="samples"', 'no Samples');
  hasnt(h, 'data-cx="barcodes"', 'no Barcodes');
  has(h, 'data-cx="columns"', 'Columns stay');
  eq(g.fileName, 'mock_pbmc_cells.csv', 'the dataset\'s name');
  tableExport.close();

  // the history decides without the hook: a merge entry first
  mock.tableExport.force = undefined;
  const hist = MOCK_SUMMARY.history.splice(0);
  MOCK_SUMMARY.history.push({ step: 'merge', params: { label: 'batch', keys: ['x', 'y'], index_unique: '-' } });
  await tableExport.open('obs');
  eq([tableExport.form.info.merged, tableExport.form.info.label, tableExport.form.info.samples.map((s) => s.value)], [true, 'batch', ['x', 'y']], 'merged from its history');
  eq(tableExport.form.info.samples.reduce((t, s) => t + s.n, 0), MOCK_SUMMARY.n_obs, 'the cells split between the samples');
  tableExport.close();
  MOCK_SUMMARY.history.splice(0, MOCK_SUMMARY.history.length, ...hist);
  section('file names; not merged');
}

// ================================================================ Export
{
  const N = MOCK_SUMMARY.n_obs;
  mock.tableExport.force = { label: 'sample', samples: [{ value: 'A', n: 3 }, { value: 'B', n: N - 3 }], kept: true };
  await tableExport.open('obs');
  let f = tableExport.form;
  f.cols = [];
  await tableExport.download();
  eq(mock.tableExport.last, { table: 'obs', rows: 'all', query: null, sort: null, desc: false, scope: null, samples: null, columns: ['sample'], barcodes: 'original' }, 'all samples, Original, the sample column forced');
  eq(saved.at(-1).name, 'mock_pbmc_cells.csv', 'saved under the file name');
  let text = await saved.at(-1).blob.text();
  const lines = text.trim().split('\n');
  eq(lines[0], 'barcode,sample', 'the header: barcode, then the sample');
  ok(/^[ACGT]{16}-1,A$/.test(lines[1]), `an original barcode with its sample (${lines[1]})`);
  eq(lines.length - 1, N, 'every cell');
  ok(/,B$/.test(lines[4]), 'the 4th cell is in B');
  eq(last().text, `Cells table saved · ${N.toLocaleString('en-US')}${NB}rows`, 'the toast');
  eq(tableExport.form, null, 'the dialog closes');

  await tableExport.open('obs');
  f = tableExport.form;
  f.setAllSamples(false);
  f.toggleSample('B', true);
  f.setBarcodes('merged');
  f.cols = ['stage'];
  await tableExport.download();
  eq(mock.tableExport.last, { table: 'obs', rows: 'all', query: null, sort: null, desc: false, scope: null, samples: ['B'], columns: ['stage'], barcodes: 'merged' }, 'one sample, Merged, the chosen column');
  eq(saved.at(-1).name, 'B_cells.csv', '"<sample>_cells.csv"');
  text = await saved.at(-1).blob.text();
  ok(/^[ACGT]{16}-1-B,/.test(text.split('\n')[1]), 'merged barcodes');
  eq(text.trim().split('\n').length - 1, N - 3, 'the sample\'s cells only');

  await tableExport.open('obs');
  f = tableExport.form;
  f.setAllSamples(false);
  eq(f.blocked, T.noRows, 'no sample: nothing to export');
  ok(/data-sc="btn-primary" disabled="" title="No rows to export">Export<\/button>/.test(dialog()), 'Export disabled with why');
  const before = saved.length;
  await tableExport.download();
  eq(saved.length, before, 'nothing saved');
  tableExport.close();
  section('Export');
}

// ================================================================ Rows, visible columns, the summary line
dataset.summary = MOCK_SUMMARY;
const rowsN = (n) => `${n.toLocaleString('en-US')}${NB}${n === 1 ? 'row' : 'rows'}`;
// the summary's column count: the n columns ticked plus the barcode / gene id column (the file's columns)
const colsN = (n) => `${n + 1}${NB}columns`;
const summaryOf = (h) => /<p class="hint" role="status" data-cx="summary">([^<]*)<\/p>/.exec(h)?.[1];
const total = async (table, query) => (await mock.call(table === 'obs' ? 'obs.table' : 'var.table', { query, limit: 1 })).total;
{
  mock.tableExport.force = null;
  tables.setQuery('obs', '');
  await tableExport.open('obs');
  let f = tableExport.form;
  let h = dialog();
  hasnt(h, 'aria-label="Rows"', 'no search: no Rows control');
  has(h, `<p class="hint" data-cx="rows">All ${rowsN(N0())}</p>`, 'no search: the muted line "All 8,057 rows"');
  eq(f.params().rows, 'all', 'no search: all rows');
  eq(summaryOf(h), `${rowsN(N0())} · ${colsN(COLS.length)}`, 'summary: rows · columns');
  tableExport.close();

  // a search: Rows Shown | All
  const q = 'ACG';
  tables.setQuery('obs', q);
  const hits = await total('obs', q);
  ok(hits > 0 && hits < N0(), `the search finds some cells (${hits})`);
  await tableExport.open('obs');
  f = tableExport.form;
  h = dialog();
  has(h, '<span class="rlabel">Rows</span>', 'Rows label');
  has(h, `>${T.shown} · ${hits.toLocaleString('en-US')}</button>`, 'Shown · N');
  has(h, `>${T.allRows} · ${N0().toLocaleString('en-US')}</button>`, 'All · M');
  ok(new RegExp(`aria-checked="true"[^>]*>${T.shown} · `).test(h), 'Shown is the default');
  ok(new RegExp(`aria-checked="false"[^>]*>${T.allRows} · `).test(h), 'All is not');
  hasnt(h, 'data-cx="rows">All', 'no muted line while searching');
  eq(summaryOf(h), `${rowsN(hits)} · ${colsN(COLS.length)}`, 'summary follows Shown');
  eq(f.params().rows, 'shown', 'params: shown');
  f.setRows('all');
  eq(summaryOf(dialog()), `${rowsN(N0())} · ${colsN(COLS.length)}`, 'summary follows All');
  ok(new RegExp(`aria-checked="true"[^>]*>${T.allRows} · `).test(dialog()), 'All chosen');
  tableExport.close();

  // Rows x Samples: the counts follow live
  mock.tableExport.force = { label: 'sample', samples: [{ value: 'A', n: 3 }, { value: 'B', n: N0() - 3 }], kept: true };
  await tableExport.open('obs');
  f = tableExport.form;
  const [sa, sb] = f.info.samples;
  eq([sa.n, sb.n, sa.shown + sb.shown], [3, N0() - 3, hits], 'per-sample counts: all, and the search\'s');
  eq([f.rowsOf('shown'), f.rowsOf('all')], [hits, N0()], 'all samples: the totals');
  f.setAllSamples(false);
  f.toggleSample('B', true);
  eq([f.rowsOf('shown'), f.rowsOf('all'), f.rowCount], [sb.shown, sb.n, sb.shown], 'sample B: its rows');
  h = dialog();
  has(h, `>${T.shown} · ${sb.shown.toLocaleString('en-US')}</button>`, 'Shown follows the samples');
  has(h, `>${T.allRows} · ${sb.n.toLocaleString('en-US')}</button>`, 'All follows the samples');
  eq(summaryOf(h), `${rowsN(sb.shown)} · ${colsN(f.chosen.length)}`, 'summary follows both');
  f.setRows('all');
  eq(summaryOf(dialog()), `${rowsN(sb.n)} · ${colsN(f.chosen.length)}`, 'All x B');
  f.toggleSample('A', true);
  f.setRows('shown');
  eq(f.rowCount, hits, 'both samples: the search\'s rows');
  f.setAllSamples(false);
  eq(summaryOf(dialog()), T.noRows, 'no sample: No rows to export');
  tableExport.close();
  mock.tableExport.force = null;
  tables.setQuery('obs', '');
  section('Rows, Rows x Samples');
}
{
  // the table's visible columns start ticked, in its order
  const hidden = [COLS[1], COLS[3]];
  for (const c of hidden) tables.setHidden('obs', c, true);
  await tableExport.open('obs');
  let f = tableExport.form;
  const visible = COLS.filter((c) => !hidden.includes(c));
  eq(f.cols, visible, 'visible columns ticked, in table order');
  eq(f.params().scope, visible, 'the search scope: the visible columns');
  eq(f.params().columns, visible, 'exported columns: those');
  let h = dialog();
  for (const c of hidden) ok(!new RegExp(`name="cx-col" value="${c}" checked`).test(h), `${c}: hidden in the table, not ticked`);
  for (const c of visible) ok(new RegExp(`name="cx-col" value="${c}" checked`).test(h), `${c}: ticked`);
  eq(summaryOf(h), `${rowsN(N0())} · ${colsN(visible.length)}`, 'the summary counts the ticked columns');
  f.toggleCol(hidden[0], true);
  eq(f.cols, COLS.filter((c) => c !== hidden[1]), 'a hidden column can be added, the order stays the table\'s');
  tableExport.close();
  tables.showAll('obs');
  await tableExport.open('obs');
  eq(tableExport.form.cols, COLS, 'nothing hidden: all ticked');
  tableExport.close();
  section('visible columns');
}
{
  // summary lines, singular, both disabled states
  tables.setQuery('obs', 'zzzz-nothing');
  await tableExport.open('obs');
  let f = tableExport.form;
  let h = dialog();
  eq(summaryOf(h), T.noRows, 'nothing found: No rows to export');
  eq(T.noRows, 'No rows to export', 'verbatim');
  ok(/data-sc="btn-primary" disabled="" title="No rows to export">Export<\/button>/.test(h), 'Export disabled');
  has(h, `>${T.shown} · 0</button>`, 'Shown · 0');
  f.setRows('all');
  eq(summaryOf(dialog()), `${rowsN(N0())} · ${colsN(COLS.length)}`, 'All: rows again');
  ok(!/data-sc="btn-primary" disabled=""/.test(dialog()), 'Export enabled');
  f.cols = [];
  h = dialog();
  eq(summaryOf(h), T.noCols, 'no column: Choose at least one column');
  eq(T.noCols, 'Choose at least one column', 'verbatim');
  ok(/data-sc="btn-primary" disabled="" title="Choose at least one column">Export<\/button>/.test(h), 'Export disabled, with why');
  const before = saved.length;
  await tableExport.download();
  eq(saved.length, before, 'nothing saved');
  f.cols = [COLS[0]];
  eq(summaryOf(dialog()), `${rowsN(N0())} · ${colsN(1)}`, 'one column ticked: 2 columns with the id');
  f.setRows('shown');
  eq(summaryOf(dialog()), T.noRows, 'Shown again: nothing to export beats the columns');
  f.cols = [];
  eq(summaryOf(dialog()), T.noRows, 'both: No rows to export first');
  tableExport.close();
  tables.setQuery('obs', '');
  section('the summary line');
}

// ================================================================ Genes
{
  const V = MOCK_SUMMARY.var_columns;
  tables.setQuery('var', '');
  let h = html(FrameTools, { frame: 'var' });
  has(h, `data-sc="btn-secondary" title="${T.tip}">${T.open}</button>`, 'Genes: Export… with its tooltip');
  await tableExport.open('var');
  let f = tableExport.form;
  h = html(FrameTools, { frame: 'var' });
  has(h, `<h2 id="sc-cx-title">${T.titleVar}</h2>`, 'title: Export genes table');
  eq([T.titleObs, T.titleVar], ['Export cells table', 'Export genes table'], 'both titles verbatim');
  hasnt(html(FrameTools, { frame: 'obs' }), 'role="dialog"', 'the Cells tools do not mount the Genes dialog');
  h = dialog();
  hasnt(h, 'data-cx="samples"', 'no Samples');
  hasnt(h, 'data-cx="barcodes"', 'no Barcodes');
  has(h, '<span class="cname mono">gene</span>', 'the gene id first');
  eq(f.fileName, 'mock_pbmc_genes.csv', '"<dataset>_genes.csv"');
  eq(f.cols, V, 'the genes table\'s columns ticked');
  const nv = MOCK_SUMMARY.n_vars;
  has(h, `<p class="hint" data-cx="rows">All ${rowsN(nv)}</p>`, 'no search: All 18,210 rows');
  eq(summaryOf(h), `${rowsN(nv)} · ${colsN(V.length)}`, 'summary');
  tableExport.close();

  // a search and a sort: Python's order, here the mock's
  tables.setQuery('var', 'cd');
  tables.sortBy('var', 'means', true);
  const hits = await total('var', 'cd');
  ok(hits > 1 && hits < nv, `the search finds some genes (${hits})`);
  await tableExport.open('var');
  f = tableExport.form;
  h = dialog();
  has(h, `>${T.shown} · ${hits.toLocaleString('en-US')}</button>`, 'Shown · N');
  has(h, `>${T.allRows} · ${nv.toLocaleString('en-US')}</button>`, 'All · M');
  eq(summaryOf(h), `${rowsN(hits)} · ${colsN(V.length)}`, 'summary');
  const n0 = toasts.msgs.length;
  await tableExport.download();
  eq(mock.tableExport.last, { table: 'var', rows: 'shown', query: 'cd', sort: 'means', desc: true, scope: null, samples: null, columns: V, barcodes: 'merged' }, 'params: the search, the sort');
  eq(saved.at(-1).name, 'mock_pbmc_genes.csv', 'saved under the genes name');
  const lines = (await saved.at(-1).blob.text()).trim().split('\n');
  eq(lines[0], ['gene', ...V].join(','), 'header: gene, then the columns');
  eq(lines.length - 1, hits, 'the searched genes only');
  ok(lines.slice(1).every((l) => /cd/i.test(l)), 'all match');
  const means = lines.slice(1).map((l) => Number(l.split(',')[V.indexOf('means') + 1]));
  ok(means.every((m, i) => i === 0 || means[i - 1] >= m), 'sorted by means, high to low');
  eq(last().text, `Genes table saved · ${rowsN(hits)}`, 'the toast');
  eq(toasts.msgs.length, n0 + 1, 'one toast');
  eq(tableExport.form, null, 'the dialog closes');

  // All rows with the same sort; hidden column left unticked
  tables.setHidden('var', 'means', true);
  tables.setQuery('var', 'cd');
  await tableExport.open('var');
  f = tableExport.form;
  eq(f.cols, V.filter((c) => c !== 'means'), 'a hidden gene column is not ticked');
  f.setRows('all');
  await tableExport.download();
  eq([mock.tableExport.last.rows, mock.tableExport.last.scope, mock.tableExport.last.columns], ['all', V.filter((c) => c !== 'means'), V.filter((c) => c !== 'means')], 'All rows: the whole table');
  eq((await saved.at(-1).blob.text()).trim().split('\n').length - 1, nv, 'every gene');
  eq(last().text, `Genes table saved · ${rowsN(nv)}`, 'the toast: 18,210 rows');
  tables.showAll('var');
  tables.setQuery('var', '');
  section('Genes');
}
console.log(`test-table-export-ui: ${n} checks passed`);
process.exit(0);
