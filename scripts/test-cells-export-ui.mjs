// Export cells table (docs/contracts/feedback-2026-12-17-ui.md §2: state/cellsExport.svelte.ts, CellsExportDialog, the
// Cells tab's Export…) in node on the mock backend: an SSR build, so the components render to HTML with the same
// stores; no DOM, no Python (tests/py/test_cells_export.py covers sclab_web.cells_export and the round trip).
// Checks:
//   - Export… on the Cells tab only; it opens the dialog with cells.export_info;
//   - merged: Samples (each with its cells, All), the summary "3 of 5 samples · 8,200 cells", Columns with All / None,
//     the barcode locked "Always included", Barcodes Original (default) | Merged and the note;
//   - Original with more than one sample: the sample column on and locked "Needed to tell repeated barcodes apart"; one
//     sample or Merged: not;
//   - not kept: Original disabled with "Original barcodes weren't kept for this merge", Merged chosen;
//   - the filter field above 12 columns only; All / None act on the filtered columns;
//   - the file name: "<dataset>_cells.csv", "<sample>_cells.csv" for one sample, a typed name kept;
//   - not merged: no Samples, no Barcodes;
//   - Download: the params cells.export_csv gets, the CSV saved under the file name, the toast; no sample: blocked.
//
//   node scripts/test-cells-export-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'cells-export-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/cells-export-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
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
const { render, runtime, toasts, cellsExport, CellsExportForm, CX_TEXT: T, CX_FILTER_ABOVE, samplesSummary, MOCK_SUMMARY, CellsExportDialog, FrameTools } = U;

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
const dialog = () => html(CellsExportDialog, { form: cellsExport.form });
const last = () => toasts.msgs[toasts.msgs.length - 1];
const NB = '\u00a0';

await runtime.boot();
const mock = runtime.backend;
ok(mock.cellsExport, 'the mock backend has Export cells table');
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
  ok(new RegExp(`data-sc="btn-secondary"[^>]*title="${T.title}"[^>]*>${T.open}</button>`).test(h), 'Cells: Export… (secondary), its tooltip the dialog title');
  hasnt(h, 'role="dialog"', 'no dialog yet');
  hasnt(html(FrameTools, { frame: 'var' }), T.open, 'Genes: no Export…');

  mock.cellsExport.force = { label: 'sample', samples: FIVE, kept: true };
  await cellsExport.open();
  const f = cellsExport.form;
  ok(f, 'the dialog opens');
  has(html(FrameTools, { frame: 'obs' }), `<h2 id="sc-cx-title">${T.title}</h2>`, 'mounted by the Cells tools');
  eq([f.info.merged, f.info.label, f.info.original, f.info.name], [true, 'sample', true, MOCK_SUMMARY.name], 'cells.export_info: merged, label, kept, name');
  eq(f.info.columns, ['sample', ...COLS], 'columns: the label first, then the obs columns');
  h = dialog();
  has(h, `<span id="sc-cx-samples" class="rlabel">${T.samples}</span>`, 'Samples');
  eq(count(h, 'name="cx-sample"'), 5, 'one row per sample');
  has(h, '<span class="cname mono">s-3</span> <span class="cnum">3,200</span>', 'a sample with its cells');
  ok(/name="cx-samples-all" checked=""/.test(h), 'All checked');
  eq(f.summary, `5 of 5 samples · 18,518${NB}cells`, 'the summary: all');
  has(h, `<p class="hint" role="status" data-cx="summary">${f.summary}</p>`, 'the summary under the list');
  f.toggleSample('D', false);
  f.toggleSample('E', false);
  eq(f.summary, `3 of 5 samples · 8,200${NB}cells`, 'the summary as the spec writes it');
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
  const f = cellsExport.form;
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
  cellsExport.close();

  mock.cellsExport.force = { label: 'sample', samples: FIVE, kept: false };
  await cellsExport.open();
  const g = cellsExport.form;
  eq(g.barcodes, 'merged', 'not kept: Merged');
  h = dialog();
  ok(new RegExp(`<span class="segwrap" title="${T.notKept}"><button type="button" role="radio" data-sc="seg" aria-checked="false" disabled=""[^>]*>Original</button>`).test(h), 'Original disabled with its tooltip');
  eq(T.notKept, "Original barcodes weren't kept for this merge", 'verbatim');
  g.setBarcodes('original');
  eq(g.barcodes, 'merged', 'Original can\'t be chosen');
  eq(g.forced, null, 'nothing forced');
  cellsExport.close();
  section('the sample column forced; not kept');
}

// ================================================================ the filter field; All / None on the filtered columns
{
  const many = Array.from({ length: CX_FILTER_ABOVE + 1 }, (_, i) => (i % 2 ? `qc_${i}` : `col_${i}`));
  const f = new CellsExportForm({ merged: false, label: null, samples: [], original: false, columns: many, name: 'big.h5ad' });
  ok(f.showFilter, `${many.length} columns: the filter`);
  has(html(CellsExportDialog, { form: f }), `name="cx-filter" type="search"`, 'the filter field');
  const twelve = new CellsExportForm({ merged: false, label: null, samples: [], original: false, columns: many.slice(0, CX_FILTER_ABOVE), name: 'x' });
  ok(!twelve.showFilter, '12 columns: none');
  f.filter = 'QC';
  eq(f.shownCols, many.filter((c) => c.startsWith('qc_')), 'the filter, case-insensitive');
  f.setCols(false);
  eq(f.cols, many.filter((c) => c.startsWith('col_')), 'None: the filtered ones off, the rest kept');
  f.setCols(true);
  eq(f.cols, many, 'All: back on');
  f.filter = 'zzz';
  has(html(CellsExportDialog, { form: f }), T.noColumns, 'no match');
  section('the filter field and All / None');
}

// ================================================================ file names; not merged
{
  mock.cellsExport.force = { label: 'sample', samples: FIVE, kept: true };
  await cellsExport.open();
  const f = cellsExport.form;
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
  cellsExport.close();

  mock.cellsExport.force = null;
  await cellsExport.open();
  const g = cellsExport.form;
  eq([g.info.merged, g.hasSamples, g.merged], [false, false, false], 'not merged');
  const h = dialog();
  hasnt(h, 'data-cx="samples"', 'no Samples');
  hasnt(h, 'data-cx="barcodes"', 'no Barcodes');
  has(h, 'data-cx="columns"', 'Columns stay');
  eq(g.fileName, 'mock_pbmc_cells.csv', 'the dataset\'s name');
  cellsExport.close();

  // the history decides without the hook: a merge entry first
  mock.cellsExport.force = undefined;
  const hist = MOCK_SUMMARY.history.splice(0);
  MOCK_SUMMARY.history.push({ step: 'merge', params: { label: 'batch', keys: ['x', 'y'], index_unique: '-' } });
  await cellsExport.open();
  eq([cellsExport.form.info.merged, cellsExport.form.info.label, cellsExport.form.info.samples.map((s) => s.value)], [true, 'batch', ['x', 'y']], 'merged from its history');
  eq(cellsExport.form.info.samples.reduce((t, s) => t + s.n, 0), MOCK_SUMMARY.n_obs, 'the cells split between the samples');
  cellsExport.close();
  MOCK_SUMMARY.history.splice(0, MOCK_SUMMARY.history.length, ...hist);
  section('file names; not merged');
}

// ================================================================ Download
{
  const N = MOCK_SUMMARY.n_obs;
  mock.cellsExport.force = { label: 'sample', samples: [{ value: 'A', n: 3 }, { value: 'B', n: N - 3 }], kept: true };
  await cellsExport.open();
  let f = cellsExport.form;
  f.cols = [];
  await cellsExport.download();
  eq(mock.cellsExport.last, { samples: null, columns: ['sample'], barcodes: 'original' }, 'all samples, Original, the sample column forced');
  eq(saved.at(-1).name, 'mock_pbmc_cells.csv', 'saved under the file name');
  let text = await saved.at(-1).blob.text();
  const lines = text.trim().split('\n');
  eq(lines[0], 'barcode,sample', 'the header: barcode, then the sample');
  ok(/^[ACGT]{16}-1,A$/.test(lines[1]), `an original barcode with its sample (${lines[1]})`);
  eq(lines.length - 1, N, 'every cell');
  ok(/,B$/.test(lines[4]), 'the 4th cell is in B');
  eq(last().text, `Cells table saved · ${N.toLocaleString('en-US')}${NB}rows`, 'the toast');
  eq(cellsExport.form, null, 'the dialog closes');

  await cellsExport.open();
  f = cellsExport.form;
  f.setAllSamples(false);
  f.toggleSample('B', true);
  f.setBarcodes('merged');
  f.cols = ['stage'];
  await cellsExport.download();
  eq(mock.cellsExport.last, { samples: ['B'], columns: ['stage'], barcodes: 'merged' }, 'one sample, Merged, the chosen column');
  eq(saved.at(-1).name, 'B_cells.csv', '"<sample>_cells.csv"');
  text = await saved.at(-1).blob.text();
  ok(/^[ACGT]{16}-1-B,/.test(text.split('\n')[1]), 'merged barcodes');
  eq(text.trim().split('\n').length - 1, N - 3, 'the sample\'s cells only');

  await cellsExport.open();
  f = cellsExport.form;
  f.setAllSamples(false);
  eq(f.blocked, T.noSample, 'no sample: blocked');
  ok(/data-sc="btn-primary" disabled="" title="Choose at least one sample">Download<\/button>/.test(dialog()), 'Download disabled with why');
  const before = saved.length;
  await cellsExport.download();
  eq(saved.length, before, 'nothing saved');
  cellsExport.close();
  section('Download');
}

console.log(`test-cells-export-ui: ${n} checks passed`);
process.exit(0);
