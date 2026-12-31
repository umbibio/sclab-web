// Gene sets, QC's gene set Filters and Enrichment (docs/contracts/enrichment.md; enrichment-mock.md) in node over the
// mock backend, no DOM: the pure rules (sclab's score column names, Writes, field checks, Run reasons in the mock's
// order, the estimate line), then the panels: a reference with two genomes and an extra, its QC sets, a Gene sets run
// (columns, toast, "replaces"), the QC cards (cells over, the amber error, Check the Filters, a run's toast), the Color
// picker's labels, and Enrichment (DE result, contrasts, collections staged, GSEA's set sizes and estimate, Gene lists,
// a run: its toast and its result). Synthetic data only.
//
//   node scripts/test-gene-set-steps.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-set-steps-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/gene-set-steps.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const sess = new Map();
globalThis.sessionStorage = { getItem: (k) => sess.get(k) ?? null, setItem: (k, v) => sess.set(k, String(v)), removeItem: (k) => sess.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { rowParams, plots, render, runtime, dataset, steps, results, toasts, library, dsInfo, openPending, G, enrichUi, geneSetsUi, qcFilters, scoreColumns, refContext, MOCK_SUMMARY, StepPanel, files, genomeStore, geneTableSha, replayRefusal, FILES_TEXT, MATCH_TEXT } = U;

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
const decode = (h) => h.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const text = (h) => decode(h.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const panelText = () => text(render(StepPanel, { props: {} }).body).replace(/\u00a0/g, ' ');
const panelHtml = () => render(StepPanel, { props: {} }).body.replace(/\u00a0/g, ' ');
const has = (t, s, what) => eq(t.includes(s), true, `${what}: "${s}"`);
const lastToast = () => toasts.msgs.at(-1)?.text ?? '';
const settle = async (key) => {
  await new Promise((r) => setTimeout(r, 400));
  await until(() => !steps.refreshing[key], 'panel refreshed');
};

// ---------------------------------------------------------------- pure
eq(G.scoreColumns(['gene_set:Mitochondrial', 'builtin:GRCh38', 'extra:GFP', 'GO:0006412', 'gene_set:Mitochondrial']), ['pct_counts_gene_set_Mitochondrial', 'pct_counts_builtin_GRCh38', 'pct_counts_extra_GFP', 'pct_counts_GO_0006412', 'pct_counts_gene_set_Mitochondrial_2'], "sclab's score_columns");
eq(G.writesOf([{ id: 'gene_set:Mito', label: '% Mito' }], [{ id: 'builtin:ME49', label: '% T. gondii' }], new Set(['pct_counts_builtin_ME49'])), [
  { id: 'gene_set:Mito', label: '% Mito', col: 'pct_counts_gene_set_Mito', rep: false },
  { id: 'builtin:ME49', label: '% T. gondii', col: 'pct_counts_builtin_ME49', rep: true },
], 'Writes: sets then genomes, existing ones replaced');
eq(G.geneSetHistoryParams('gene_set_scores', { sets: [{ id: 'gene_set:Mito', name: 'Mitochondrial', genes: ['a', 'b'] }], layer: 'counts', registry: { version: 2 }, columns: { pct_counts_gene_set_Mito: 'gene_set:Mito' } }),
  { sets: ['Mitochondrial (2 genes)'], layer: 'counts', columns: ['pct_counts_gene_set_Mito'] }, 'History: Gene sets by name and count, no library');
eq(G.geneSetHistoryParams('gene_set_scores', { reference: 'r', gene_tables: { 'builtin:GRCh38': { gene_id: ['a', 'b', 'c'], gene_name: ['A', null, 'C'] }, 'builtin:ME49': ['x'] } }, (id) => (id === 'builtin:GRCh38' ? 'Human' : 'T. gondii')),
  { reference: 'r', gene_tables: ['Human (3 genes)', 'T. gondii (1 gene)'] }, 'History: gene tables by genome and size, not the lists');
// sclab dev97+: recorded by reference ({source, n, sha}); a table without a source reads the same
eq(G.geneSetHistoryParams('gene_set_scores', { gene_tables: { 'builtin:GRCh38': { source: '/files/ab/h.gtf', n: 3, sha: 'sha256:00' }, 'builtin:ME49': { source: null, n: 1, sha: 'sha256:01' } } }, (id) => (id === 'builtin:GRCh38' ? 'Human' : 'T. gondii')),
  { gene_tables: ['Human (3 genes)', 'T. gondii (1 gene)'] }, 'History: gene tables recorded by reference, by genome and size');
eq(G.geneSetHistoryParams('enrichment', { method: 'ora', collections: [{ id: 'c', name: 'Markers A', sets: [{ id: 's', genes: { __summary__: 'list', len: 60 } }] }], gene_lists: { Mine: ['x'] } }),
  { method: 'ora', collections: ['Markers A (1 set)'], gene_lists: ['Mine (1 gene)'] }, 'History: Enrichment collections and gene lists by name and count');
eq(G.geneSetHistoryParams('pca', { n: 1 }), null, 'History: other steps untouched');
{
  const SP = (id) => ({ 'builtin:GRCh38': 'Human', 'builtin:ME49': 'T. gondii' })[id] ?? id;
  const go = (comp) => ({ id: `go_bp:${comp}`, name: 'GO · biological process', component: comp, sets: [{}, {}] });
  eq(G.geneSetHistoryParams('enrichment', { collections: [go('builtin:GRCh38'), go('builtin:ME49')] }, SP).collections,
    ['GO · biological process · Human (2 sets)', 'GO · biological process · T. gondii (2 sets)'], 'History: collections of one name, the species');
  eq(G.geneSetHistoryParams('enrichment', { collections: [go('builtin:GRCh38'), { id: 'm', name: 'Markers', component: 'builtin:GRCh38', sets: [{}] }] }, SP).collections,
    ['GO · biological process (2 sets)', 'Markers (1 set)'], 'History: no collision, names alone');
}
eq([G.probErr('0.05'), G.probErr('0'), G.probErr('1.5'), G.nonnegErr('-1'), G.permErr('10,000'), G.permErr('50'), G.seedErr('1.5')], ['', 'Use a number above 0, up to 1', 'Use a number above 0, up to 1', 'Use 0 or more', '', 'Use a whole number from 100', 'Use a whole number'], 'field errors');
eq([G.sizeErr('3', ''), G.sizeErr('15', '500'), G.sizeErr('0', ''), G.sizeErr('20', '10'), G.sizeErr('', '')], ['', '', 'Use whole numbers from 1 · max at least min', 'Use whole numbers from 1 · max at least min', 'Use whole numbers from 1 · max at least min'], 'Set size: an empty max is no maximum');
eq([G.sizeDefaults('ora'), G.sizeDefaults('gsea')], [{ min: '3', max: '' }, { min: '15', max: '500' }], "sclab's set size defaults");
const R = (o) => G.enrichReason({ fromDe: true, lists: 3, hasColl: true, collOn: 1, errors: [], ...o });
eq([R({ lists: 0 }), R({ fromDe: false, lists: 0 }), R({ hasColl: false }), R({ collOn: 0 }), R({ errors: [['Set size', 'x']] }), R({})], ['Choose a contrast', 'Choose a list or paste genes', 'No collections · add them on the Genomes page', 'Choose a collection', 'Check Set size', ''], "Run's reasons in the mock's order");
const L = (o) => G.estimateLine({ method: 'gsea', contrasts: 3, perms: 10000, seconds: null, browser: true, ...o })?.text.replace(/\u00a0/g, ' ');
eq(L({ method: 'ora' }), 'Under 5 s', 'ORA');
eq(L({ perms: 1000 }), 'About 8 s · 3 contrasts × 1,000 permutations · in the browser', 'GSEA at 1,000');
eq(L({}), 'About 1 min · 3 contrasts × 10,000 permutations · in the browser', 'GSEA at 10,000');
eq([L({ contrasts: 10 }), G.estimateLine({ method: 'gsea', contrasts: 10, perms: 10000, seconds: null, browser: true }).warn], ['About 3 min in the browser · fewer permutations or a server is faster', true], 'over 2 min: amber');
eq(L({ contrasts: 10, browser: false }), 'About 3 min · fewer permutations or a server is faster', 'a kernel: no "in the browser"');
eq(G.deLabel({ name: 'DE · leiden · wilcoxon', groups: ['2_vs_rest', '5_vs_rest', '9_vs_rest'], params: { group_key: 'leiden' } }), 'DE · leiden · 3 groups vs rest', 'DE result label');
eq(G.contrastLabel('leiden', '2_vs_rest'), 'leiden 2 vs rest', 'contrast label');
eq(G.autoName('ora', ['GO BP', 'GO BP', 'Bradyzoite markers']), 'Enrichment · ORA · GO BP + Bradyzoite markers', 'automatic name');
eq([G.qcValue(''), G.qcValue('20'), G.qcValue('120')], [{ has: false, ok: true, value: null }, { has: true, ok: true, value: 20 }, { has: true, ok: false, value: null }], 'QC filter values');
eq(G.violinPath([0, 2, 4]).startsWith('M0 18 L'), true, 'violin path');

// ---------------------------------------------------------------- the mock: a dataset with a reference
await runtime.boot();
const mock = runtime.backend;
mock.runMs = 50;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const key = (name) => steps.items.find((i) => i.step.name === name)?.key;
const [GS, QC, EN] = ['gene_set_scores', 'qc', 'enrichment'].map(key);
eq([!!GS, !!EN, steps.label(GS), steps.label(EN)], [true, true, 'Gene sets', 'Enrichment'], 'both steps listed');

// no reference yet: the note, Score each genome off, Run's reason
steps.sel = GS;
await until(() => steps.panels[GS], 'gs panel');
await dsInfo.load();
let t = panelText();
has(t, 'This dataset has no reference', 'no reference');
has(t, 'Open Genomes', 'no reference: Open Genomes');
has(t, 'Nothing · needs a reference', 'Writes');
eq(steps.reasons(GS).blocked, 'Needs a reference', 'no reference: Run');

await library.putRef({ id: 'reference:hp', name: 'Human + T. gondii', components: [{ genome: 'builtin:GRCh38', annotation: null }, { genome: 'builtin:ME49', annotation: null }], extras: [{ id: 'extra:GFP', name: 'GFP', flag: 'marker', genes: ['GFP'] }] });
eq(await library.putSet({ id: 'gene_set:Mitochondrial', name: 'Mitochondrial', kind: 'qc', component: 'builtin:GRCh38', genes: ['MT-CO1', 'CD14'], source: { kind: 'custom' } }, ['MT-*']), '', 'a QC set');
eq(await library.putSet({ id: 'gene_set:Apicoplast', name: 'Apicoplast', kind: 'qc', component: 'builtin:ME49', genes: ['CD3E', 'LYZ', 'NKG7'], source: { kind: 'custom' } }), '', 'a QC set of the parasite');
eq(await library.putSet({ id: 'gene_set:Bradyzoite markers', name: 'Bradyzoite markers', kind: 'enrichment', component: 'builtin:ME49', genes: ['CD3E', 'CD8A', 'MS4A1', 'GNLY'], source: { kind: 'custom' } }), '', 'an enrichment set');
const w = await mock.call('step.run', { step: 'dataset_info', params: { info: { reference: 'reference:hp' } } });
dataset.summary = w.summary;
await dsInfo.load();
eq(refContext()?.comps.map((c) => c.head), ['Human · GRCh38', 'T. gondii · ME49'], 'group heads');
geneSetsUi.apply(GS); // the panel's effect (no effects in a server render)
await settle(GS);
t = panelText();
has(t, 'Reference · Human + T. gondii', 'the lead');
has(t, 'Gene sets 2 of 2', 'the count');
has(t, 'Mitochondrial Names start with MT- · 2 genes', 'a set row');
has(t, '% Mitochondrial · pct_counts_gene_set_Mitochondrial', 'Writes');
// sclab dev126: symbol names and no gene tables, so no gene is either genome's: no "%" columns; their sets, which
// match genes, are written
eq([t.includes('pct_counts_builtin_GRCh38'), t.includes('pct_counts_builtin_ME49')], [false, false], 'Writes: no % of a genome the data has no gene of');
has(t, '% Apicoplast · pct_counts_gene_set_Apicoplast', 'Writes: its set');
eq(t.includes('genes found · skipped'), false, 'no line: its set is written');
// no gene table for any genome, so none can get a "%": one line under Writes, none per genome
has(t, 'No % columns · they need a gene table per genome', 'the line');
eq(t.indexOf('No % columns ·') > t.indexOf('pct_counts_gene_set_Mitochondrial'), true, 'under Writes');
eq(t.includes('% column skipped'), false, 'no line per genome then');
has(t, '% GFP · pct_counts_extra_GFP', 'Writes: an extra');
eq(steps.values[GS].reference, 'reference:hp', 'reference sent');
eq(steps.reasons(GS).blocked, null, 'Run on');
// All / None of a group: one change (one `sets` sent)
{
  const setValue = steps.setValue;
  const sent = [];
  steps.setValue = (k, name, v) => (name === 'sets' && sent.push(v?.map((s) => s.id) ?? null), setValue.call(steps, k, name, v));
  const both = ['gene_set:Mitochondrial', 'gene_set:Apicoplast'];
  geneSetsUi.setMany(GS, both, false);
  geneSetsUi.setMany(GS, both, true);
  steps.setValue = setValue;
  eq(sent, [null, both], 'gene sets: one value per click, in option order');
}
geneSetsUi.toggle(GS, 'gene_set:Mitochondrial');
geneSetsUi.toggle(GS, 'gene_set:Apicoplast');
geneSetsUi.setGenome(GS, false);
eq(steps.reasons(GS).blocked, 'Choose a gene set or Score each genome', 'nothing chosen');
has(panelText(), 'Nothing · choose a gene set', 'Writes: nothing');
geneSetsUi.toggle(GS, 'gene_set:Mitochondrial');
geneSetsUi.toggle(GS, 'gene_set:Apicoplast');
geneSetsUi.setGenome(GS, true);
await settle(GS);
eq(await steps.run(GS), true, 'Gene sets run');
eq(lastToast(), 'Gene sets · 3 columns added', 'its toast');
eq(scoreColumns().map((c) => c.label), ['% Mitochondrial', '% Apicoplast', '% GFP'], 'gene set columns, labelled');
eq(dataset.summary.history.at(-1).params.skipped, [{ genome: 'builtin:GRCh38', set: null }, { genome: 'builtin:ME49', set: null }], 'History: the % columns skipped');
{
  const row = rowParams('gene_set_scores', dataset.summary.history.at(-1).params);
  has(row, 'No % columns · no gene tables', 'History: one line, with no gene table at all');
  eq([row.includes('% column skipped'), row.split('No % columns').length], [false, 2], 'no line per genome');
  // gene tables, and a genome none of whose genes the data has: its own line
  const p = { ...dataset.summary.history.at(-1).params, gene_tables: { 'builtin:GRCh38': { source: 'genes.tsv', n: 3, sha: 'a' } } };
  has(rowParams('gene_set_scores', p), 'GRCh38 · % column skipped', 'History: Human\'s "%"');
  has(rowParams('gene_set_scores', p), 'ME49 · % column skipped', 'History: T. gondii\'s "%"');
  eq(rowParams('gene_set_scores', p).includes('no gene tables'), false, 'not the one line then');
  eq(row.includes('genes found'), false, 'its sets are written');
}
has(panelText(), 'pct_counts_gene_set_Mitochondrial replaces', 'Writes: replaces once there');
geneSetsUi.setGenome(GS, false);
await settle(GS);
eq(await steps.run(GS), true, 'a second run');
eq(lastToast(), 'Gene sets · 2 columns replaced', 'replaced only');

// a genome none of whose sets match (Score each genome, sclab dev126): its muted line, no columns of it, one an
// earlier run wrote removed, the run goes ahead for the others
{
  const apico = library.doc.gene_sets.find((x) => x.id === 'gene_set:Apicoplast');
  await library.putSet({ ...apico, genes: ['TG1', 'TG2', 'TG3'] });
  geneSetsUi.setGenome(GS, true);
  geneSetsUi.apply(GS);
  await settle(GS);
  eq(steps.panels[GS].genome_skips, [{ genome: 'builtin:GRCh38', total: null, sets: [], column: true, partial: true }, { genome: 'builtin:ME49', total: 3, sets: ['gene_set:Apicoplast'], column: true }], 'the genome skipped');
  eq(panelText().includes('Human · 0'), false, 'no line for a genome whose set is written');
  has(panelText(), 'No % columns · they need a gene table per genome', 'still no tables');
  has(panelText(), 'T. gondii · 0 of 3 genes found · skipped', 'its line');
  eq(panelText().includes('pct_counts_builtin_ME49'), false, 'Writes: without its columns');
  eq(panelText().includes('pct_counts_gene_set_Apicoplast'), false, 'Writes: nor its set');
  has(panelText(), 'pct_counts_gene_set_Mitochondrial', 'Writes: the others');
  eq(steps.reasons(GS).blocked, null, 'Run on');
  eq(scoreColumns().some((c) => c.col === 'pct_counts_gene_set_Apicoplast'), true, 'written by an earlier run');
  eq(await steps.run(GS), true, 'it runs');
  eq(scoreColumns().map((c) => c.label), ['% Mitochondrial', '% GFP'], 'the empty column is gone');
  const { step, params } = dataset.summary.history.at(-1);
  eq(Object.keys(params.columns).length, 2, 'History: the columns written');
  eq(params.skipped, [{ genome: 'builtin:ME49', set: 'gene_set:Apicoplast' }, { genome: 'builtin:GRCh38', set: null }, { genome: 'builtin:ME49', set: null }], 'History: skipped');
  eq(lastToast(), 'Gene sets · 2 columns replaced · 1 genome skipped', 'the toast');
  has(rowParams(step, params), 'ME49 skipped · 0 of 3 genes found', 'the History line');
  eq(rowParams(step, params).includes('skipped='), false, 'the raw param left out');
  const none = { ...params, sets: [], skipped: [{ genome: 'builtin:ME49', set: null }] };
  eq(rowParams(step, { ...none, gene_tables: { 'builtin:GRCh38': { source: 'g.tsv', n: 3, sha: 'a' } } }).endsWith('ME49 skipped'), true, 'no count known');
  eq(rowParams(step, none).endsWith('No % columns · no gene tables'), true, 'its "%" alone, no tables: the one line');
  // one set of two skipped (the genome's other one written): the set is named
  const two = { ...params, sets: [...params.sets, { id: 'gene_set:H2', name: 'Hemoglobin', component: 'builtin:GRCh38', genes: ['HBB', 'HBA1'] }], skipped: [{ genome: 'builtin:GRCh38', set: 'gene_set:H2' }] };
  has(rowParams(step, two), 'GRCh38 · Hemoglobin skipped · 0 of 2 genes found', 'a skipped set of a written genome');
  // the toast counts sets skipped in genomes that are written too: alone, then beside a whole genome
  await library.putSet({ id: 'gene_set:H2', name: 'Hemoglobin', kind: 'qc', component: 'builtin:GRCh38', genes: ['NOPE1', 'NOPE2'], source: { kind: 'custom' } });
  await library.putSet(apico);
  geneSetsUi.apply(GS);
  geneSetsUi.toggle(GS, apico.id);
  geneSetsUi.toggle(GS, apico.id);
  if (!steps.values[GS].sets.some((s) => s.id === 'gene_set:H2')) geneSetsUi.toggle(GS, 'gene_set:H2');
  await settle(GS);
  has(panelText(), 'Human · Hemoglobin · 0 of 2 genes found · skipped', 'a set\'s line');
  eq(await steps.run(GS), true, 'it runs');
  eq(lastToast().replace(/^.*(?= · \d+ set skipped$)/, ''), ' · 1 set skipped', 'the toast: a set');
  await library.putSet({ ...apico, genes: ['TG1', 'TG2', 'TG3'] });
  geneSetsUi.toggle(GS, apico.id);
  geneSetsUi.toggle(GS, apico.id);
  await settle(GS);
  eq(await steps.run(GS), true, 'and again');
  eq(lastToast().endsWith(' · 1 genome · 1 set skipped'), true, `the toast: both (${lastToast()})`);
  await library.removeSet('gene_set:H2');
  await library.putSet(apico);
  geneSetsUi.toggle(GS, apico.id); // a set's genes alone don't resend: off and on
  geneSetsUi.toggle(GS, apico.id);
  await settle(GS);
  eq(await steps.run(GS), true, 'with the set back');
  eq(scoreColumns().length, 3, 'its column again');
}

// ---------------------------------------------------------------- sclab dev97+: gene tables by reference, their sources
{
  // GRCh38's table made from a GTF (Make gene table: the GTF kept in Files, named in the table's meta); ME49's uploaded,
  // its IDs with NCBI's gene- prefix (read without it, as sclab dev98 reads them)
  const gtf = (await files.call('files.add', { file: new File(['##gtf\n1\tx\tgene\t1\t9\t.\t+\t.\tgene_id "G1"; gene_name "CD14";\n'], 'human.gtf'), name: 'human.gtf', kind: 'gene_table' })).file;
  let tab = (await files.call('files.add', { file: new File(['gene_id\tgene_name\nG1\tCD14\n'], 'human_genes.tsv'), name: 'human_genes.tsv', kind: 'gene_table' })).file;
  tab = (await files.call('files.set_meta', { sha256: tab.sha256, meta: { source: { name: 'human.gtf', sha256: gtf.sha256, feature: 'gene', id_from: 'gene_id', columns: ['gene_name'], location: false } } })).file;
  const up = (await files.call('files.add', { file: new File(['gene_id\ngene-TG1\n'], 'me49.tsv'), name: 'me49.tsv', kind: 'gene_table' })).file;
  await files.load();
  await genomeStore.put('annotations', { id: 'annotation:E113', genome: 'builtin:GRCh38', release: 'Ensembl 113', table: tab.path });
  await genomeStore.put('annotations', { id: 'annotation:T68', genome: 'builtin:ME49', release: 'ToxoDB 68', table: up.path });
  await library.putRef({ ...library.get('reference:hp'), components: [{ genome: 'builtin:GRCh38', annotation: 'annotation:E113' }, { genome: 'builtin:ME49', annotation: 'annotation:T68' }] });
  await Promise.all([library.loadIndex(tab.path), library.loadIndex(up.path)]);
  geneSetsUi.setGenome(GS, true);
  await settle(GS);
  eq(steps.values[GS].gene_table_sources, { 'builtin:GRCh38': tab.path, 'builtin:ME49': up.path }, "gene_table_sources: each table's own TSV (made or uploaded)");
  eq(steps.values[GS].gene_tables['builtin:ME49'], { gene_id: ['TG1'] }, 'the uploaded table sent with its IDs read without gene-');
  eq(Object.keys(steps.values[GS].gene_tables).sort(), ['builtin:GRCh38', 'builtin:ME49'], 'both tables sent');
  eq(steps.values[GS].registry.annotations.filter((a) => 'table' in a), [], 'the registry goes without its gene tables');
  eq(panelText().includes('No % columns'), false, 'tables: no such line');
  eq(await steps.run(GS), true, 'Gene sets with gene tables');
  eq(scoreColumns().map((c) => c.label).includes('% Human'), true, 'the table gives Human a gene: its % column');
  const entry = dataset.summary.history.at(-1);
  eq(entry.params.gene_tables, {
    'builtin:GRCh38': { source: tab.path, n: 1, sha: geneTableSha({ gene_id: ['G1'], gene_name: ['CD14'] }) },
    'builtin:ME49': { source: up.path, n: 1, sha: geneTableSha({ gene_id: ['gene-TG1'] }) },
  }, 'History: each table by reference, {source, n, sha}, its TSV the source');
  eq('gene_table_sources' in entry.params, false, 'gene_table_sources not recorded');
  const SP = (id) => ({ 'builtin:GRCh38': 'Human', 'builtin:ME49': 'T. gondii' })[id] ?? id;
  const shown = G.geneSetHistoryParams('gene_set_scores', entry.params, SP);
  eq(shown.gene_tables, ['Human (1 gene)', 'T. gondii (1 gene)'], 'History reads "Human (1 gene)"');
  eq(JSON.stringify(shown).includes('/files/') || JSON.stringify(shown).includes('sha256:'), false, 'History shows no source path or sha');
  eq(await runtime.backend.call('session.replay', { entries: [entry] }).then(() => '', (e) => e.message), '', 'a replay of it: the sources read again');
  // an entry whose table was recorded without a source (one the backend dropped): refused before anything applies
  const unsourced = { ...entry, params: { ...entry.params, gene_tables: { ...entry.params.gene_tables, 'builtin:ME49': { ...entry.params.gene_tables['builtin:ME49'], source: null } } } };
  eq(G.geneSetHistoryParams('gene_set_scores', unsourced.params, SP).gene_tables, ['Human (1 gene)', 'T. gondii (1 gene)'], 'History reads the same without a source');
  const err = await runtime.backend.call('session.replay', { entries: [unsourced] }).then(() => null, (e) => e);
  const why = replayRefusal(err?.message);
  eq(!!why?.startsWith("The gene table of 'builtin:ME49' (1 rows, sha256:") && why.includes('was recorded without its source'), true, `the refusal's reason (${why})`);
  eq(FILES_TEXT.replayRefused('Gene sets', why), `Replay stopped at Gene sets · ${why}`, 'the toast: the reason as sclab gives it');
  // a table for Human alone: T. gondii's set is written, its "%" isn't, and the panel says why
  await genomeStore.put('annotations', { id: 'annotation:T68', genome: 'builtin:ME49', release: 'ToxoDB 68' });
  geneSetsUi.apply(GS);
  await settle(GS);
  await settle(GS);
  has(panelText(), 'T. gondii · % column skipped · none of its genes found', 'a skipped "%" column');
  eq(panelText().includes('No % columns'), false, 'Human has a table');
  geneSetsUi.setGenome(GS, false);
  await settle(GS);
}

// ---------------------------------------------------------------- QC's Filters
steps.sel = QC;
await until(() => steps.panels[QC], 'qc panel');
eq(qcFilters.cards(QC).map((c) => c.label), ['% Mitochondrial', '% Apicoplast'], "the sets' cards; the genomes' through + Add filter");
eq(qcFilters.addable(QC).map((c) => c.label).sort(), ['% GFP', '% Human'], '+ Add filter (ME49: no gene in the data, no column)');
qcFilters.set(QC, 'pct_counts_gene_set_Mitochondrial', '20');
qcFilters.fetch(QC, true);
await until(() => qcFilters.stats.pct_counts_gene_set_Mitochondrial?.over != null, 'stats');
t = panelText();
has(t, 'Filters 2 filters', 'Filters');
has(t, 'cells over', 'cells over');
qcFilters.set(QC, 'pct_counts_gene_set_Apicoplast', '120');
has(panelText(), 'Use a number from 0 to 100', 'amber error');
eq(steps.reasons(QC).blocked, 'Check the Filters', 'Run reason');
qcFilters.remove(QC, 'pct_counts_gene_set_Apicoplast');
eq(steps.reasons(QC).blocked, null, 'removed: Run on');
qcFilters.add(QC, 'pct_counts_builtin_GRCh38');
eq(qcFilters.cards(QC).map((c) => c.label), ['% Mitochondrial', '% Human'], 'added');
const nBefore = MOCK_SUMMARY.n_obs;
steps.setValue(QC, 'min_counts', 0);
await settle(QC);
eq(await steps.run(QC), true, 'QC run with a filter');
eq(/^QC · [\d,]+ cells? removed$/.test(lastToast()), true, `QC toast (${lastToast()})`);
eq(dataset.summary.history.at(-1).step, 'Filter rows', 'the filter as its own History entry');
eq(MOCK_SUMMARY.n_obs < nBefore, true, 'cells removed');

// ---------------------------------------------------------------- Enrichment
steps.sel = EN;
await until(() => steps.panels[EN], 'en panel');
await results.reload();
await settle(EN);
eq(steps.reasons(EN).blocked != null, true, 'no DE result: blocked');
steps.setValue(key('differential_expression'), 'groupby', 'leiden');
eq(await steps.run(key('differential_expression')), true, 'DE');
await results.reload();
steps.sel = EN;
enrichUi.setDe(EN, results.list.filter((r) => r.kind === 'de').at(-1).key);
await settle(EN);
t = panelText();
has(t, 'Method ORA GSEA', 'Method');
has(t, 'DE result DE · leiden · 9 groups vs rest', 'DE result');
has(t, 'Contrasts 9 of 9', 'contrasts');
has(t, 'leiden 0 vs rest', 'a contrast');
has(t, 'Collections 0 of 1', 'collections: the custom set as one');
has(t, 'Bradyzoite markers 4 genes', 'its row');
eq(steps.reasons(EN).blocked, 'Choose a collection', 'none chosen');
enrichUi.toggleColl(EN, enrichUi.chosen(EN)[0] ?? enrichUi.collections(refContext())[0].items[0]);
await until(() => Array.isArray(steps.values[EN]?.collections), 'collections sent');
eq(steps.values[EN].collections[0].$staged.startsWith('collection:gene_set:Bradyzoite markers#'), true, 'staged stub sent');
await settle(EN);
eq(steps.panels[EN].params.collections.value, steps.values[EN].collections, 'the panel answers the stubs as sent');
eq(steps.reasons(EN).blocked, null, 'Run on');
has(panelText(), 'Under 5 s', 'ORA estimate');
eq(enrichUi.autoName(EN), 'Enrichment · ORA · Bradyzoite markers', 'Name placeholder: one collection, no species');
for (const c of enrichUi.contrastOptions(EN)) enrichUi.toggleContrast(EN, c);
eq(steps.reasons(EN).blocked, 'Choose a contrast', 'no contrast');
for (const c of enrichUi.contrastOptions(EN).slice(0, 3)) enrichUi.toggleContrast(EN, c);
eq(steps.values[EN].contrasts.length, 3, 'three contrasts sent');
// All / None: one change each; a disabled (not passed) contrast keeps its state
{
  const all = enrichUi.contrastOptions(EN);
  const before = steps.values[EN].contrasts;
  const setValue = steps.setValue;
  const sent = [];
  steps.setValue = (k, name, v) => (name === 'contrasts' && sent.push(v), setValue.call(steps, k, name, v));
  enrichUi.setContrasts(EN, all, true);
  enrichUi.setContrasts(EN, all, false);
  eq([sent, enrichUi.contrastsOn(EN), steps.reasons(EN).blocked], [[[]], [], 'Choose a contrast'], "All sends sclab's () once; None sends nothing");
  sent.length = 0;
  enrichUi.setContrasts(EN, [all[2], all[0], all[1]], true);
  eq(sent, [before], 'the ticked ones, in option order, once');
  steps.setValue = setValue;
  const colls = enrichUi.collections(refContext()).flatMap((g) => g.items);
  enrichUi.setColls(EN, colls.map((c) => c.id), false);
  eq(enrichUi.chosen(EN).length, 0, 'collections: None');
  enrichUi.setColls(EN, colls.map((c) => c.id), true);
  eq(enrichUi.chosen(EN).map((c) => c.id), colls.map((c) => c.id), 'collections: All');
  await until(() => steps.values[EN].collections?.length === colls.length, 'collections sent again');
}
enrichUi.setMethod(EN, 'gsea');
eq([enrichUi.of(EN).raw.min, enrichUi.of(EN).raw.max, steps.values[EN].min_size, steps.values[EN].max_size], ['15', '500', 15, 500], 'GSEA: set sizes reset');
await settle(EN);
has(panelText(), '3 contrasts × 10,000 permutations · in the browser', 'GSEA estimate');
enrichUi.setRaw(EN, 'nperm', '50');
eq(steps.reasons(EN).blocked, 'Check Permutations', 'bad permutations');
has(panelText(), 'Use a whole number from 100', 'the field error');
enrichUi.setRaw(EN, 'nperm', '1000');
enrichUi.setFrom(EN, 'lists');
eq(enrichUi.fromDe(EN), true, 'GSEA keeps DE result');
enrichUi.setMethod(EN, 'ora');
eq([enrichUi.of(EN).raw.min, enrichUi.of(EN).raw.max], ['3', ''], 'ORA: set sizes reset');
enrichUi.setFrom(EN, 'lists');
eq(steps.reasons(EN).blocked, 'Choose a list or paste genes', 'Gene lists: none');
enrichUi.toggleList(EN, 'gene_set:Apicoplast');
eq([steps.reasons(EN).blocked, Object.keys(steps.values[EN].gene_lists)], [null, ['Apicoplast']], 'a list ticked');
{
  const lists = enrichUi.listSets(refContext()).flatMap((g) => g.sets).map((s) => s.id);
  enrichUi.setLists(EN, lists, false);
  eq(steps.values[EN].gene_lists, {}, 'lists: None');
  enrichUi.setLists(EN, lists, true);
  enrichUi.setLists(EN, lists.filter((id) => id !== 'gene_set:Apicoplast'), false);
  enrichUi.setLists(EN, ['gene_set:Apicoplast'], true);
  eq(Object.keys(steps.values[EN].gene_lists), ['Apicoplast'], 'lists: All, then back to one');
}
enrichUi.setPaste(EN, 'CD3E\nLYZ\nNOPE1');
await until(() => enrichUi.of(EN).found, 'found');
eq(enrichUi.of(EN).found, { found: 2, n: 3, key: null }, 'pasted: found');
has(panelText(), '2 of 3 genes found', 'found line');
eq(Object.keys(steps.values[EN].gene_lists), ['Apicoplast', 'Pasted genes'], 'gene lists sent');
enrichUi.setFrom(EN, 'de');
eq(steps.values[EN].gene_lists, null, 'back to DE: no gene lists');
await settle(EN);
eq(await steps.run(EN), true, 'Enrichment run');
eq(/^Enrichment · (no significant terms|[\d,]+ significant terms?)$/.test(lastToast()), true, `its toast (${lastToast()})`);
await results.reload();
eq(results.list.some((r) => r.kind === 'enrichment'), true, 'the result listed');
await until(() => plots.tabs.some((x) => x.kind === 'enrichment'), 'the result opened in a plot tab');

// History: the mock's Enrichment entry (its description "Gene-set enrichment") is summarised by the step's name; any
// big value is cut whatever the step
const enEntry = MOCK_SUMMARY.history.findLast((h) => steps.list.find((x) => x.name === 'enrichment')?.description === h.step);
eq(!!enEntry, true, 'History: the mock records Enrichment under its description');
const enText = rowParams(enEntry.step, enEntry.params);
eq([enText.length < 2000, enText.includes('"genes"'), /collections=\[.*\(\d[\d,]* sets?\)/.test(enText)], [true, false, true], `History: Enrichment short (${enText.length} chars)`);
const big = rowParams('Some step', { table: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, 'x'.repeat(20)])), ids: Array.from({ length: 500 }, (_, i) => i), note: 'y'.repeat(5000), n: 3 });
eq(big, `table={300 keys}, ids=[500 items], note=${'y'.repeat(200)}…, n=3`, 'History: big values cut');

// ---------------------------------------------------------------- "Match on" (sclab dev121's gene_key)
for (const [name, sel] of [['gene_set_scores', GS], ['enrichment', EN]]) {
  steps.sel = sel;
  if (name === 'enrichment') {
    enrichUi.setFrom(EN, 'lists');
    enrichUi.toggleList(EN, 'gene_set:Mitochondrial');
  }
  await settle(sel);
  steps.unsetValue(sel, 'gene_key'); // a replay above holds the column it recorded
  await settle(sel);
  const m = steps.panels[sel].match_on;
  eq([m.set, m.total > 0, m.auto], [false, true, null], `${name}: Auto follows the genes (the var_names here)`);
  const found = m.counts.find(([k]) => k === null)[1];
  has(panelText(), `Match on ${MATCH_TEXT.auto} · var_names · ${found} of ${m.total}`, `${name}: Auto with its column and count`);
  has(panelText(), `var_names (index) · ${found} of ${m.total}`, `${name}: the var_names option`);
  has(panelText(), `gene_ids · 0 of ${m.total}`, `${name}: a column with its count`);
  eq(steps.settingsChanged(sel) && steps.values[sel].gene_key !== null, false, `${name}: Auto`);

  // a column chosen: held and sent; none of the genes in it: the run is refused, nothing recorded
  steps.setValue(sel, 'gene_key', 'gene_ids');
  await settle(sel);
  eq([steps.panels[sel].match_on.set, steps.panels[sel].match_on.auto, steps.values[sel].gene_key], [true, null, 'gene_ids'], `${name}: held, Auto still the var_names`);
  const before = MOCK_SUMMARY.history.length;
  const none = `0 of ${m.total} genes found · matched on gene_ids · try another Match on column`;
  eq([steps.reasons(sel).blocked, steps.panels[sel].no_match, steps.canRun(sel)], [none, none, false], `${name}: Run is off`);
  has(panelText(), none, `${name}: in the panel`);
  eq(panelHtml().includes(`title="${none}"`), true, `${name}: the Run button's tooltip`);
  // the backend refuses it too (a queued run): the step error, the job card's
  const refused = await runtime.backend.call('step.run', { step: name, params: { ...steps.values[sel] } }).then(() => '', (e) => e.message);
  eq([refused, MOCK_SUMMARY.history.length], [none, before], `${name}: refused, nothing recorded`);

  // Auto again: the column it resolves to is recorded, with the counts History leaves out
  steps.unsetValue(sel, 'gene_key');
  await settle(sel);
  eq([steps.panels[sel].match_on.set, steps.values[sel].gene_key], [false, null], `${name}: unset`);
  eq(await steps.run(sel), true, `${name}: runs on Auto`);
  const entry = dataset.summary.history.at(-1);
  eq([entry.params.gene_key, entry.params.n_listed, entry.params.n_matched], [null, m.total, found], `${name}: recorded`);
  const shown = rowParams(entry.step, entry.params);
  eq([shown.includes('gene_key'), shown.includes('n_listed'), shown.includes('n_matched')], [false, false, false], `${name}: History`);
  eq(rowParams(entry.step, { ...entry.params, gene_key: 'symbol' }).includes('gene_key=symbol'), true, `${name}: History names a column`);

  // a replay's panel shows the column recorded
  await runtime.backend.call('session.replay', { entries: [{ ...entry, params: { ...entry.params, gene_key: 'symbol' } }] });
  await steps.refreshPanel(sel);
  eq([steps.panels[sel].match_on.set, steps.values[sel].gene_key], [true, 'symbol'], `${name}: replayed`);
  steps.unsetValue(sel, 'gene_key');
  await settle(sel);
}
{
  // the workflow export leaves the column out (it names the data's)
  const { toml } = await runtime.backend.call('workflow.export', { name: 'mine', values: { gene_set_scores: { gene_key: 'symbol' } } });
  eq(toml.includes('gene_key'), false, 'workflow export');
}

// ---------------------------------------------------------------- the mock's skip layouts (UX shots), each a fresh page
/** the Gene sets panel's text and the run's toast on ?backend=mock&genes=<layout> */
async function skipLayout(layout) {
  store.clear();
  sess.clear();
  location.search = `?backend=mock&genes=${layout}`;
  const P = await import(`${pathToFileURL(join(out, 'ui.js')).href}?${layout}`);
  await P.runtime.boot();
  P.runtime.backend.runMs = 50;
  await P.seedSkipSets(layout);
  await P.dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await P.openPending(null);
  await until(() => !P.dataset.pending && !P.steps.busy && P.dataset.summary, `open ${layout}`);
  await P.dsInfo.load();
  const gs = P.steps.items.find((i) => i.step.name === 'gene_set_scores').key;
  P.steps.sel = gs;
  await until(() => P.steps.panels[gs], 'gs panel');
  P.geneSetsUi.apply(gs);
  await new Promise((r) => setTimeout(r, 400));
  await until(() => !P.steps.refreshing[gs], 'panel refreshed');
  const panel = text(P.render(P.StepPanel, { props: {} }).body).replace(/\u00a0/g, ' ');
  eq(await P.steps.run(gs), true, `${layout}: it runs`);
  return { panel, toast: P.toasts.msgs.at(-1).text, lines: P.geneSetsUi.skipLines(gs).map((l) => l.text.replace(/\u00a0/g, ' ')) };
}
{
  const r = await skipLayout('mixed-skip');
  eq(r.lines, ['Human · Hemoglobin · 0 of 2 genes found · skipped', 'P. falciparum · 0 of 3 genes found · skipped', 'Mouse · % column skipped · none of its genes found'], 'mixed-skip: a set, a genome, a "%"');
  eq(r.panel.includes('No % columns'), false, 'mixed-skip: IDs say which genes are whose');
  eq(r.toast, 'Gene sets · 5 columns added · 1 genome · 1 set skipped', 'mixed-skip: toast');
}
{
  const r = await skipLayout('symbols-skip');
  eq(r.lines, ['Human · Hemoglobin · 0 of 2 genes found · skipped'], 'symbols-skip: the set alone');
  has(r.panel, 'No % columns · they need a gene table per genome', 'symbols-skip');
  eq(r.toast, 'Gene sets · 2 columns added · 1 set skipped', 'symbols-skip: toast');
}

console.log(`test-gene-set-steps: ${n} checks passed`);
process.exit(0);
