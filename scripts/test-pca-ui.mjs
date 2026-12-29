// The PCA view and PC subsets in node against the mock backend (docs/contracts/pca-tools.md): Vite bundles the stores and
// the components as a server (SSR) build; they render to HTML with the same stores. The pca.* RPCs and the three runs
// are answered here (the mock has no such steps). No DOM, no Python: tests/py/test_pca_tools.py covers the steps and
// numbers. Checks:
//   - the pure parts: a subset's key and name, the field's errors, the strongest column, the representation lists,
//     History's rows, axis names, the enrichment result's name;
//   - the view, full and compact: list, loadings, columns, gene sets and their empty states, its strings;
//   - the subset: field, Save subset (toast, History step), the saved list, Delete off while used;
//   - the step panels' lines: none, "6 of 30 components", "Neighbors on PCA · …", older PCA, changed.
//
//   node scripts/test-pca-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'pca-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/pca-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, runtime, steps, results, plots, toasts, ui, openPending, pcaViews, openPca, writeLock } = U;
const { PCA_TEXT, subsetPcs, pcsRanges, pcsText, subsetName, parsePcs, percent, strength, statValue, topColumn, repList, pcHistory, pcRowParams } = U;
const { basisName, componentName, axisLabel, nameEnrichmentResults, kindOf, rowParams, PcaView, PcaCompact, PcaGeneSetsBlock, PcStepNotes } = U;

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
const KEY = 'X_pca_pcs_1-5_7';
eq([subsetPcs(KEY), subsetPcs('X_pca'), subsetPcs('X_pca_pcs_1-2_harmony'), subsetPcs('X_umap')], [[1, 2, 3, 4, 5, 7], null, null, null], 'a subset key');
eq([pcsRanges([7, 1, 2, 3, 5, 4]), pcsText([3]), pcsText([1, 2, 3, 4, 5, 7]), subsetName([2, 3])], ['1–5, 7', 'PC 3', 'PCs 1–5, 7', 'PCA · PCs 2–3'], 'a subset read');
eq(parsePcs('1-5, 7', 30), { pcs: [1, 2, 3, 4, 5, 7], error: '' }, 'the field, a hyphen');
eq(parsePcs('1–3,2', 30), { pcs: [1, 2, 3], error: '' }, 'the field, an en dash and a repeat');
eq([parsePcs('', 30).error, parsePcs('4', 30).error, parsePcs('0-3', 30).error, parsePcs('29-31', 30).error, parsePcs('a', 30).error],
  ['', 'Choose at least 2 PCs', 'Use numbers and ranges from 1 to 30', 'Use numbers and ranges from 1 to 30', 'Use numbers and ranges from 1 to 30'], "the field's errors");
eq([percent(0.1234), strength('numeric', -0.5), strength('categorical', 0.5), strength('numeric', null), statValue(-0.714), statValue(null)], ['12.3%', 0.25, 0.5, 0, '−0.71', '—'], 'numbers');
const columns = [
  { key: 'leiden', kind: 'categorical', values: [0.82, 0.1, null] },
  { key: 'total_counts', kind: 'numeric', values: [0.3, -0.71, null] },
];
eq(
  [topColumn(columns, 0), topColumn(columns, 1), topColumn(columns, 2), topColumn([], 0)],
  [{ key: 'leiden', value: 'R² 0.82' }, { key: 'total_counts', value: 'r −0.71' }, null, null],
  'the strongest column',
);
const col = (key, kind, v) => ({ key, kind, values: [v] });
eq(topColumn([col('n', 'numeric', -0.099), col('g', 'categorical', 0.049)], 0), null, 'under |r| 0.1 and R² 0.05: none');
eq(topColumn([col('g', 'categorical', 0.04), col('n', 'numeric', -0.1)], 0), { key: 'n', value: 'r −0.10' }, 'at the limit, over a weaker category');
eq(
  topColumn([col('drawn_path', 'numeric', 0.99), col('drawn_path_residue', 'numeric', 0.98), col('pseudotime_path_residue', 'numeric', 0.97), col('X_exact', 'categorical', 0.96), col('total_counts', 'numeric', 0.5)], 0),
  { key: 'total_counts', value: 'r 0.50' },
  "the app's own columns are passed over, QC sums are not",
);
eq([statValue(-0.001), statValue(0.001), statValue(-0.006)], ['0.00', '0.00', '−0.01'], 'no minus zero');
eq(repList(['X_harmony', 'X_pca_pcs_2-3', 'X_pca'], 30, true, basisName).map((o) => o.label), ['PCA · all 30', 'PCA · PCs 2–3', basisName('X_harmony')], 'representations with subsets');
eq(repList(['X_harmony', 'X_pca'], 30, false, basisName).map((o) => o.key), ['X_harmony', 'X_pca'], 'without: as listed');
eq([basisName(KEY), componentName(KEY, 5), componentName('X_pca_pcs_2-3', 0)], ['PCA · PCs 1–5, 7', 'PC7', 'PC2'], "a subset's names keep PCA's numbers");
eq([basisName(`${KEY}_harmony`), componentName(`${KEY}_harmony`, 0)], ['PCA · PCs 1–5, 7 harmony', 'PCA · PCs 1–5, 7 harmony 1'], 'integrated on a subset');
eq(axisLabel(KEY, 5), 'PC 7', 'an axis');
const HUGE = 'X_pca_pcs_1-1000000000';
const t0 = performance.now();
eq(['X_pca_pcs_1-10001', 'X_pca_pcs_10001', 'X_pca_pcs_1-10000_1-10000', 'X_pca_pcs_5-3', HUGE].map(subsetPcs), [null, null, null, null, null], 'too many or too high: not a subset');
eq([basisName(HUGE), componentName(HUGE, 0), basisName(`${HUGE}_harmony`)], ['PCA pcs 1-1000000000', 'PCA pcs 1-1000000000 1', 'PCA pcs 1-1000000000 harmony'], 'a plain embedding name');
eq(repList(['X_pca', HUGE], 30, true, basisName).map((o) => o.label), ['PCA · all 30', 'PCA pcs 1-1000000000'], 'in the lists');
eq(rowParams('Neighbors', { use_rep: HUGE }), `use_rep=${HUGE}`, 'in History');
ok(axisLabel(HUGE, 0).length < 60 && performance.now() - t0 < 500, 'at once');
eq(subsetPcs('X_pca_pcs_1-10000').length, 10000, 'at the cap');

eq(rowParams('PC subset', { pcs: [1, 2, 3, 4, 5, 7], of: 30, key_added: KEY }), 'PCs 1–5, 7 · 6 of 30', "History: a subset");
eq(rowParams('pc_subset', { pcs: [2, 3], of: 30 }), 'PCs 2–3 · 2 of 30', 'a cancelled one (the step name)');
eq(rowParams('Delete PC subset', { key: KEY, pcs: [1, 2, 3, 4, 5, 7] }), 'PCs 1–5, 7', 'History: Delete');
eq(rowParams('Neighbors', { use_rep: KEY, dims: [1, 6], n_neighbors: 20 }), 'use_rep=PCA · PCs 1–5, 7, n_neighbors=20', 'History: Neighbors on a subset, dims left out');
eq(rowParams('Neighbors', { use_rep: 'X_pca', dims: [1, 30] }), 'use_rep=X_pca, dims=1–30', 'on all PCs: as today');
eq(pcRowParams({ use_rep: 'X_pca' }), null, 'no subset named');
eq(
  pcHistory('PCA enrichment', { pcs: [3], n: 100, collections: [{ name: 'GO BP', source: { kind: 'gaf', namespace: 'BP' }, sets: { __summary__: 'list', len: 1204 } }] }, 30),
  'PC 3 · top 100 · GO BP (1,204 sets)',
  'History: enrichment',
);
eq(pcHistory('PCA enrichment', { pcs: null, n: 50, collections: [{ name: 'Mine', sets: [1] }] }, 30), 'All · 30 · top 50 · Mine (1 set)', 'every component');

// ================================================================ a dataset with a PCA
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary && steps.items.length, 'open');

const N = 30;
const summaryRpc = {
  n: N,
  ratio: Array.from({ length: N }, (_, i) => 0.124 / (i + 1)),
  loadings: true,
  columns: [
    { key: 'leiden', kind: 'categorical', values: Array(N).fill(0.82) },
    { key: 'total_counts', kind: 'numeric', values: Array(N).fill(-0.4) },
  ],
  left_out: ['barcode', 'note', 'id'],
};
const loads = { plus: [['G1', 0.21], ['G2', 0.1]], minus: [['G4', -0.19]] };
let numbers = summaryRpc;
let found = null;
let subsets = [];
let graph = null;
let history = [];
const calls = [];
const real = runtime.backend.call.bind(runtime.backend);
const info = { key: 'pca', kind: 'pca', name: 'PCA · 30 components', method: null, params: {}, groups: [], identities: [], skipped: [], columns: [], n_rows: N, history_id: 0 };
let base = dataset.summary;
const now = () => ({ ...base, pc_subsets: subsets, graph_rep: graph, history });
runtime.backend.call = async (method, p, o) => {
  calls.push([method, p]);
  if (method === 'results.list') return [info];
  if (method === 'pca.summary') return numbers;
  if (method === 'pca.loadings') return loads;
  if (method === 'pca.enrichment') return found;
  if (method === 'step.run' && ['pc_subset', 'drop_pc_subset'].includes(p.step)) {
    const pcs = p.params.pcs;
    const key = `X_pca_pcs_${pcsRanges(pcs).replaceAll('–', '-').replaceAll(', ', '_')}`;
    subsets = p.step === 'pc_subset' ? [...subsets, { key, pcs, stale: false, used_by: [] }] : subsets.filter((s) => s.key !== p.params.key);
    const entry = { step: p.step === 'pc_subset' ? 'PC subset' : 'Delete PC subset', params: { ...p.params, key_added: key }, status: 'success' };
    history = [...history, entry];
    return { summary: now(), entry };
  }
  return real(method, p, o);
};
dataset.summary = now();
await results.reload();
await until(() => results.list.length === 1, 'the PCA result');
eq([kindOf(info).label, kindOf(info).exportable, kindOf(info).deletable], ['PCA', false, false], 'its Results entry');

openPca();
eq([plots.active.kind, plots.label(plots.active), results.picked ?? 'pca'], ['pca', 'PCA · components', 'pca'], 'the plot tab');
await pcaViews.load();

// ================================================================ the view
const show = (C, props = {}) => text(render(C, { props }).body);
let t = show(PcaView);
for (const s of ['30 components', 'PC', 'Variance', 'Top column', '12.4%', 'leiden', 'R² 0.82', 'PC subset · none', 'Save subset']) has(t, s, `the view: ${s}`);
ok(!t.includes('Top genes leave') && !t.includes('G1, G2, G3') && !t.includes('PCs 1–10 · Expand for all'), 'no top genes in the list, no cap line in the full view');
const heads = (C) => [...render(C, { props: {} }).body.matchAll(/data-head="\d+"[^>]*><span class="pct[^"]*">(?:<!--[^>]*-->)*([^<]*)/g)].map((m) => m[1]);
eq(heads(PcaView), Array.from({ length: 20 }, (_, i) => (i === 0 || (i + 1) % 5 === 0 ? String(i + 1) : '')), 'grid header: every 5th PC of 20');
for (const s of ['PC 1 · 12.4% of variance', 'Top', '+ genes', '− genes', 'Copy genes', '0.210', '−0.190']) has(t, s, `loadings: ${s}`);
ok(!t.includes('No genes'), 'both poles have genes');
pcaViews.loads = { plus: loads.plus, minus: [] };
has(show(PcaView), 'No genes', 'an empty pole says so');
pcaViews.loads = loads;
for (const s of ['Columns', 'PCs × columns', 'Column', 'Type', 'r', 'R²', 'category', 'number', '−0.40', '3 columns left out']) has(t, s, `columns: ${s}`);
for (const s of ['Gene sets', 'No enrichment of top genes yet', 'PCs', 'PC 1', 'Subset · 0', 'All · 30', 'Collections', 'Significance (q) below', 'Enrich', 'Under 5 s']) has(t, s, `gene sets: ${s}`);
const compact = show(PcaCompact);
for (const s of ['30 components', 'PC 1 · 12.4% of variance', 'PCs × columns', 'Gene sets']) has(compact, s, `compact: ${s}`);
ok(!compact.includes('Top column'), 'compact: no column heads');
has(compact, 'PCs 1–10 · Expand for all', 'compact: the grid stops at PC 10');
eq(heads(PcaCompact), ['1', '', '', '', '5', '', '', '', '', '10'], 'compact: 10 components');
numbers = { ...summaryRpc, loadings: false };
pcaViews.reset();
await pcaViews.load();
t = show(PcaView);
has(t, 'No loadings in this dataset · run PCA', 'no loadings');
ok(!t.includes('Gene sets'), 'and no gene sets');
numbers = summaryRpc;
pcaViews.reset();
await pcaViews.load();

found = {
  key: 'pc_enrichment',
  pcs: [1],
  poles: [
    { sign: '+', tested: true, n: 1, terms: [{ set_id: 's1', set_name: 'glycolysis', q: 1.2e-6, genes: ['G1', 'G2'] }] },
    { sign: '-', tested: true, n: 0, terms: [] },
  ],
};
pcaViews.reset();
await pcaViews.load();
t = show(PcaGeneSetsBlock);
for (const s of ['+ genes', '− genes', 'glycolysis q 1.2e-6 · 2 genes', 'No significant terms', 'Open enrichment']) has(t, s, `enrichment: ${s}`);
ok(!t.includes('No genes'), 'a pole with genes and no term says so, not "No genes"');
const termRow = (props) => render(PcaGeneSetsBlock, { props }).body;
has(termRow({}), 'title="glycolysis · q 1.2e-6 · 2 genes"', 'the whole row in the tooltip');
ok(/class="ttext[^"]*">glycolysis<\/span>\s*(<!--[^>]*-->)*\s*<span class="nums[^"]*">q 1\.2e-6 · 2 genes<\/span>/.test(termRow({})), 'the name and the numbers apart');
ok(/class="nums[^"]*">q 1\.2e-6<\/span>/.test(termRow({ compact: true })), 'compact: the q value alone');
has(termRow({ compact: true }), 'title="glycolysis · q 1.2e-6 · 2 genes"', 'compact: the count in the tooltip');
pcaViews.open = '+|s1';
has(text(termRow({ compact: true })), '2 genes', 'compact: the count in the opened row');
pcaViews.open = '';
const style = (file) => readFileSync(join(root, 'src/lib/ui/results', file), 'utf8');
ok(/\.nums \{[^}]*flex: 0 0 auto;/.test(style('PcaGeneSetsBlock.svelte')) && /\.ttext \{[^}]*min-width: 0;[^}]*text-overflow: ellipsis;/.test(style('PcaGeneSetsBlock.svelte')), 'the name is cut, never the numbers');
const first = found;
found = { ...first, poles: [first.poles[0], { sign: '-', tested: false, n: 0, terms: [] }] };
pcaViews.found = found;
t = show(PcaGeneSetsBlock);
ok(t.includes('No genes') && !t.includes('No significant terms'), 'a pole without genes to test');
found = first;
pcaViews.found = found;
ok(!t.includes('No enrichment of top genes yet'), 'no empty line with a result');
eq(
  nameEnrichmentResults(
    [{ ...info, kind: 'enrichment', key: 'pc_enrichment', name: 'PCA enrichment · GO BP', enrichment: { method: 'ora', collections: [{ id: 'a', short: 'GO BP' }] } }],
    (x) => x,
  )[0].name,
  'PCA enrichment · GO BP',
  "the result keeps its name's start",
);

// ================================================================ the subset
eq([pcaViews.text, pcaViews.notApplied], ['', false], 'nothing chosen');
pcaViews.toggle(1);
pcaViews.toggle(2);
pcaViews.toggle(3);
pcaViews.toggle(5);
eq([pcaViews.text, pcaViews.notApplied], ['1–3, 5', true], 'the checkboxes write the field');
t = show(PcaView);
for (const s of ['PC subset · 4 of 30', 'Not applied', 'Subset · 4']) has(t, s, `edited: ${s}`);
pcaViews.setText('1-5, 7');
eq(writeLock(), '', 'can write');
ok(await pcaViews.save(), 'saved');
eq(calls.filter(([m]) => m === 'step.run').map(([, p]) => p), [{ step: 'pc_subset', params: { pcs: [1, 2, 3, 4, 5, 7] } }], 'Save subset runs the step');
ok(toasts.items.some((m) => m.text === 'Saved PC subset · PCs 1–5, 7 · choose it in Neighbors, Integration or Guided Pseudotime'), "the toast");
eq([pcaViews.text, pcaViews.notApplied], ['1–5, 7', false], 'the field shows the saved subset');
pcaViews.setText('2, 3');
ok(await pcaViews.save(), 'a second subset');
t = show(PcaView);
for (const s of ['PCs 1–5, 7', 'PCs 2–3', 'Delete', '2 of 30']) has(t, s, `saved: ${s}`);
eq(rowParams('PC subset', history[0].params), 'PCs 1–5, 7 · 6 of 30', 'its History row');

subsets = subsets.map((s) => (s.key === KEY ? { ...s, used_by: ['Neighbors'] } : s));
dataset.summary = now();
let h = render(PcStepNotes, { props: { at: 'pca' } }).body;
has(h, 'title="Used by Neighbors"', 'Delete off with its reason');
ok(!(await pcaViews.remove(subsets[0])), 'a used subset is not deleted');
ok(await pcaViews.remove(subsets[1]), 'an unused one is');
eq(subsets.map((s) => s.key), [KEY], 'gone');
ui.viewOnly = true;
eq(writeLock(), 'Not available in view only', 'view only');
ui.viewOnly = false;

// ================================================================ the panel's list of saved subsets
const one = subsets;
const five = [[1, 2], [3, 4], [5, 6], [7, 8], [9, 10]].map((pcs) => ({ key: `X_pca_pcs_${pcs[0]}-${pcs[1]}`, pcs, stale: false, used_by: [] }));
const savedAs = (s) => ({ step: 'PC subset', params: { pcs: s.pcs }, status: 'success' });
const before = history;
// as a file may list them: not in the order saved
subsets = five;
history = [1, 0, 3, 4, 2].map((i) => savedAs(five[i]));
dataset.summary = now();
const names = (html) => [...html.matchAll(/class="name[^"]*" title="([^"]*)"/g)].map((m) => m[1]);
let panel = render(PcStepNotes, { props: { at: 'pca' } }).body;
eq(names(panel), ['PCs 7–8', 'PCs 9–10', 'PCs 5–6'], 'the 3 saved last');
has(text(panel), 'Show all 5', 'then the link');
pcaViews.allSaved = true;
panel = render(PcStepNotes, { props: { at: 'pca' } }).body;
eq(names(panel), ['PCs 3–4', 'PCs 1–2', 'PCs 7–8', 'PCs 9–10', 'PCs 5–6'], 'expanded in place: every one');
ok(!text(panel).includes('Show all'), 'no link then');
has(text(panel), 'Show fewer', '"Show fewer" in its place');
ok(/aria-expanded="true"[^>]*>(<!--[^>]*-->)*Show fewer/.test(panel), 'the same link, expanded');
ok(/onclick=\{\(\) => \(pcaViews\.allSaved = !pcaViews\.allSaved\)\}/.test(style('PcSubsets.svelte')), 'it opens and closes');
pcaViews.allSaved = false;
panel = render(PcStepNotes, { props: { at: 'pca' } }).body;
eq(names(panel), ['PCs 7–8', 'PCs 9–10', 'PCs 5–6'], 'collapsed: the 3 saved last again');
ok(!text(panel).includes('Show fewer'), 'and "Show all 5"');
eq(names(render(PcaView).body).length, 5, 'the PCA view lists them all');
subsets = five.slice(0, 3);
dataset.summary = now();
for (const all of [false, true]) {
  pcaViews.allSaved = all;
  ok(!/Show (all|fewer)/.test(show(PcStepNotes, { at: 'pca' })), '3 or fewer: all shown, no link');
}
pcaViews.allSaved = false;
ok(/li \{[^}]*height: 26px;/.test(style('PcSubsets.svelte')), 'rows of 26 px');
subsets = one;
history = before;
dataset.summary = now();

// ================================================================ the subset bar's one line
pcaViews.setText('1-3');
has(show(PcaView), 'Not applied', 'edited');
subsets = [{ ...one[0], stale: true }];
dataset.summary = now();
t = show(PcaView);
ok(t.includes('PC subset is from an older PCA · choose again') && !t.includes('Not applied'), 'older PCA: that line alone');
eq((render(PcaView).body.match(/class="msg[ "]/g) ?? []).length, 1, 'one slot');
pcaViews.setText('1');
t = show(PcaView);
ok(t.includes('Choose at least 2 PCs') && !t.includes('older PCA · choose again') && !t.includes('Not applied'), 'an input error wins: why Save is off');
subsets = one;
dataset.summary = now();
pcaViews.setText('1-5, 7');

// ================================================================ the app's own columns
const own = ['drawn_path', 'pseudotime_path_residue', 'X_exact'];
numbers = { ...summaryRpc, columns: [...summaryRpc.columns, ...own.map((key) => ({ key, kind: 'numeric', values: Array(N).fill(0.99) }))], left_out: [...summaryRpc.left_out, 'drawn_path_residue'] };
dataset.summary = now();
await results.reload();
pcaViews.summary = numbers;
const whole = render(PcaView).body;
for (const key of [...own, 'drawn_path_residue']) ok(!whole.includes(key), `not in Top column, the grid, the table or the left-out names: ${key}`);
has(text(whole), '3 columns left out', 'the count without them');
has(text(whole), 'total_counts', 'QC sums are kept');
ok(/<span class="mono sc-num[^"]*">R² 0\.82<\/span>/.test(whole), "Top column's value in the mono face");
ok(/data-head=\{pc\} onpointerenter=\{\(\) => \(hover = pc\)\}/.test(style('PcaColumnsBlock.svelte')), 'the header row highlights its column too');
numbers = summaryRpc;
pcaViews.summary = summaryRpc;

// ================================================================ the step panels' lines
const notes = (props) => show(PcStepNotes, props);
for (const s of ['PC subset', 'PCs 1–5, 7', 'Delete', 'New subset']) has(notes({ at: 'pca' }), s, `PCA panel: ${s}`);
has(notes({ at: 'rep', value: KEY }), '6 of 30 components · Change', 'under Use representation');
eq(notes({ at: 'rep', value: 'X_pca' }).trim(), '', 'all PCs: no line');
eq(notes({ at: 'top' }).trim(), '', 'graph on all PCs: no line');
graph = KEY;
dataset.summary = now();
has(notes({ at: 'top' }), 'Neighbors on PCA · PCs 1–5, 7', 'the graph line');
const nb = steps.items.find((i) => i.step.name === 'neighbors');
const CHANGED = 'PC subset changed since Neighbors ran · rerun Neighbors';
steps.setValue(nb.key, 'use_rep', 'X_pca');
ok(!notes({ at: 'top' }).includes(CHANGED), 'another choice in the panel is not a change');
const kept = subsets[0];
subsets = [{ ...kept, stale: true }];
dataset.summary = now();
has(notes({ at: 'top' }), CHANGED, 'the graph was built on a subset of an older PCA');
for (const at of ['pca']) has(notes({ at }), 'PC subset is from an older PCA · choose again', `older PCA: ${at}`);
has(notes({ at: 'rep', value: KEY }), 'PC subset is from an older PCA · choose again', 'older PCA: under the choice');
eq(repList(['X_pca', KEY], 30, true, basisName, (k) => k === KEY).map((o) => o.label), ['PCA · all 30', 'PCA · PCs 1–5, 7 · older PCA'], 'marked in the lists');
subsets = [];
dataset.summary = now();
has(notes({ at: 'top' }), CHANGED, 'the graph was built on a deleted subset');
subsets = [kept];
const run = (step, params) => ({ step, params, status: 'success' });
history = [run('PC subset', { pcs: kept.pcs }), run('Neighbors', { use_rep: KEY })];
dataset.summary = now();
ok(!notes({ at: 'top' }).includes(CHANGED), 'built on the subset as it is');
history = [...history, run('PCA', {})];
dataset.summary = now();
ok(!notes({ at: 'top' }).includes(CHANGED), 'a PCA that left the subset as it was');
history = [...history, run('PC subset', { pcs: kept.pcs })];
dataset.summary = now();
has(notes({ at: 'top' }), CHANGED, 'saved again from a newer PCA');
history = [...history, run('Neighbors', { use_rep: KEY })];
dataset.summary = now();
ok(!notes({ at: 'top' }).includes(CHANGED), 'Neighbors ran again');
subsets = [];
graph = null;
dataset.summary = now();
for (const s of ['PC subset · none', 'Choose']) has(notes({ at: 'pca' }), s, `no subset: ${s}`);

console.log(`test-pca-ui: ${n} checks passed`);
process.exit(0);
