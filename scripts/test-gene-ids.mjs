// Renamed, ambiguous and unknown gene ids after Attach gene info with an alias table (specs gene-aliases.md §3-4), in
// node: Vite bundles the rules (geneLabels.ts, geneIdFilter.ts, the mock's var.labels fields) and the stores and
// components as a server (SSR) build over the mock backend. Checks:
//   - the labels: status, current id, candidates, release; an ambiguous gene's "now one of" note is not a description;
//   - the tooltip line per status, "and 2 more" over 3 candidates, the fallback "maps to several genes in <release>";
//   - search by current id (after the other id, before the description), bold inside line 2's "now <id>"; typing it
//     finds the gene; the search row's marks and accessible name;
//   - the Genes filter: options after the gene tags, live counts, off at 0, the table limited to a status,
//     showGenesWithStatus; the gene cell's mark; gene_id_current in mono; Export table's status filter;
//   - result tables: the Gene cell's mark, the Columns menu's Current ID (off by default, filled only where it
//     differs); CSV adds gene_id_current and gene_id_status after symbol; the Columns panel names the step.
//
//   node scripts/test-gene-ids.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-ids-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/gene-ids.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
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
const { L, render } = U;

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
const section = (s) => console.log(`ok ${s}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await sleep(20);
  }
  throw new Error(`timeout: ${what}`);
};
const clean = (h) => h.replace(/<!--[^]*?-->/g, '').replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');

// ================================================================ the rules (pure)
// made-up ids: SYN_0001 same, SYN_0003 renamed to SYN_0103, SYN_0004 ambiguous, SYN_0005 ambiguous with 5
// candidates, SYN_0006 ambiguous without a note, SYN_0007 renamed without a description, SYN_0009 unknown, SYN_0010
// outside the run's genes
const V = {
  ids: ['SYN_0001', 'SYN_0003', 'SYN_0004', 'SYN_0005', 'SYN_0006', 'SYN_0007', 'SYN_0009', 'SYN_0010'],
  names: ['AAA1', 'CCC1', null, null, null, 'GGG1', null, 'JJJ1'],
  alt: null,
  descriptions: {
    codes: [0, 1, 2, 3, -1, 4, -1, 5],
    values: ['alpha protein', 'gamma protein · now SYN_0103', 'now one of SYN_0104, SYN_0105', 'now one of SYN_0201, SYN_0202, SYN_0203, SYN_0204, SYN_0205', 'now SYN_0107', 'jay protein'],
  },
  id_status: ['same', 'renamed', 'ambiguous', 'ambiguous', 'ambiguous', 'renamed', 'unknown', null],
  id_current: [null, 'SYN_0103', null, null, null, 'SYN_0107', null, null],
  id_targets: [null, null, ['SYN_0104', 'SYN_0105'], ['SYN_0201', 'SYN_0202', 'SYN_0203', 'SYN_0204', 'SYN_0205'], null, null, null, null],
  id_release: { codes: [0, 0, 0, 0, 0, 0, 0, -1], values: ['PlasmoDB 72'] },
};
{
  const ix = new L.LabelIndex(V);
  eq(ix.label('SYN_0001'), { id: 'SYN_0001', symbol: 'AAA1', description: 'alpha protein', release: 'PlasmoDB 72' }, 'Same: no status');
  eq(ix.label('SYN_0003'), { id: 'SYN_0003', symbol: 'CCC1', description: 'gamma protein · now SYN_0103', status: 'renamed', current: 'SYN_0103', release: 'PlasmoDB 72' }, 'Renamed: the current id; the description as written');
  eq(ix.label('SYN_0004'), { id: 'SYN_0004', status: 'ambiguous', targets: ['SYN_0104', 'SYN_0105'], release: 'PlasmoDB 72' }, 'Ambiguous: the candidates; its "now one of" note is not a description');
  eq(ix.label('SYN_0010'), { id: 'SYN_0010', symbol: 'JJJ1', description: 'jay protein' }, 'outside the run: nothing');
  eq([ix.hasStatus, ix.rawStatus('SYN_0001'), ix.rawStatus('SYN_0010'), ix.statusCounts()], [true, 'same', null, { renamed: 2, ambiguous: 3, unknown: 1 }], 'statuses and their counts');
  eq(new L.LabelIndex({ ...V, id_status: null }).hasStatus, false, 'no gene_id_status: no statuses');

  const tip = (id) => L.geneTip(ix.label(id));
  eq(tip('SYN_0003'), 'CCC1 · SYN_0003\ngamma protein · now SYN_0103\nRenamed ID · gene info from PlasmoDB 72', 'tooltip: Renamed');
  eq(tip('SYN_0007'), 'GGG1 · SYN_0007\nnow SYN_0107\nRenamed ID · gene info from PlasmoDB 72', 'tooltip: Renamed, no description');
  eq(L.geneTip({ id: 'SYN_0007', symbol: 'GGG1', status: 'renamed', current: 'SYN_0107', release: 'PlasmoDB 72' }), 'GGG1 · SYN_0007\nnow SYN_0107\nRenamed ID · gene info from PlasmoDB 72', 'tooltip: Renamed, Descriptions from None');
  eq(tip('SYN_0004'), 'SYN_0004\nAmbiguous ID · maps to SYN_0104, SYN_0105', 'tooltip: Ambiguous');
  eq(tip('SYN_0005'), 'SYN_0005\nAmbiguous ID · maps to SYN_0201, SYN_0202, SYN_0203 and 2 more', 'tooltip: more than 3 candidates');
  eq(tip('SYN_0006'), 'SYN_0006\nAmbiguous ID · maps to several genes in PlasmoDB 72', 'tooltip: candidates not recorded');
  eq(tip('SYN_0009'), 'SYN_0009\nUnknown ID · not in PlasmoDB 72', 'tooltip: Unknown');
  eq(tip('SYN_0001'), 'AAA1 · SYN_0001\nalpha protein', 'tooltip: Same, no line');
  eq(L.geneTip({ id: 'X1', status: 'renamed', current: 'X2' }), 'X1\nnow X2\nRenamed ID', 'no release recorded: the status alone');
  eq(L.geneTip({ id: 'X1', status: 'ambiguous' }), 'X1\nAmbiguous ID · maps to several genes', 'no release, no candidates');
  eq(['SYN_0003', 'SYN_0004', 'SYN_0009', 'SYN_0001'].map((id) => L.geneMark(ix.label(id))), ['renamed', 'ambiguous', null, null], 'marks: Renamed, Ambiguous; Unknown and Same none');
  eq([L.geneShort(ix.label('SYN_0004')), L.geneMono(ix.label('SYN_0004'))], ['SYN_0004', true], 'an ambiguous gene: the id in mono');
  eq(L.geneHistory(ix.label('SYN_0003')), 'CCC1 (SYN_0003)', 'History params unchanged');

  // search: id, name, other id, current id, description
  const hits = (q) => ix.search(q, 8).map((h) => [h.id, h.field]);
  eq(hits('SYN_0103'), [['SYN_0003', 'current']], 'the current id finds the gene');
  eq(hits('SYN_0003'), [['SYN_0003', 'id']], 'the old id still does');
  eq(hits('SYN_01')[0], ['SYN_0003', 'current'], 'a current id before a description');
  eq(L.gsRankLabels('SYN_0107', [ix.label('SYN_0007'), ix.label('SYN_0001')], 8).map((h) => h.field), ['current'], 'gsRankLabels: the current id');
  eq([ix.find('syn_0103'), ix.find('SYN_0107')], ['SYN_0003', 'SYN_0007'], 'typing the new id resolves the gene');
  const [h3] = ix.search('0103', 8);
  eq(L.hitLine2(h3), { text: 'gamma protein · now SYN_0103', at: 24, len: 4 }, 'line 2: the match bold inside "now SYN_0103"');
  eq(L.hitParts(L.hitLine2(h3).text, L.hitLine2(h3)), ['gamma protein · now SYN_', '0103', ''], 'the bold part');
  const none = new L.LabelIndex({ ...V, descriptions: null });
  eq(L.hitLine2(none.search('SYN_0103', 8)[0]), { text: 'now SYN_0103', at: 4, len: 8 }, 'Descriptions from None: line 2 "now <id>" when the current id matched');
  eq(L.hitLine2(none.search('CCC', 8)[0]).text, '', 'else one line');
  eq(L.hitLine2(ix.search('gamma', 8)[0]), { text: 'gamma protein · now SYN_0103', at: 0, len: 5 }, 'a description hit as before');
  eq(L.geneHitName(ix.label('SYN_0003')), 'CCC1, SYN_0003, renamed, now SYN_0103', 'a renamed row\'s accessible name');
  eq(L.geneHitName(ix.label('SYN_0004')), 'SYN_0004, ambiguous', 'an ambiguous row\'s');
  eq([L.geneHitName(ix.label('SYN_0009')), L.geneHitName(ix.label('SYN_0001'))], [null, null], 'no mark: the row\'s text names it');

  // CSV
  eq(L.geneCsvCols(true, true), ['gene_id', 'symbol', 'gene_id_current', 'gene_id_status', 'description'], 'CSV: gene_id_current, gene_id_status after symbol');
  eq(L.geneCsvCols(false), ['gene_id', 'symbol'], 'CSV without statuses: as before');
  eq(L.geneCsvVals(ix.label('SYN_0003'), true, false, 'renamed'), ['SYN_0003', 'CCC1', 'SYN_0103', 'renamed', 'gamma protein · now SYN_0103'], 'CSV: a renamed gene');
  eq(L.geneCsvVals(ix.label('SYN_0001'), false, false, 'same'), ['SYN_0001', 'AAA1', 'SYN_0001', 'same'], 'CSV: Same, its own id current');
  eq(L.geneCsvVals(ix.label('SYN_0010'), false, false, null), ['SYN_0010', 'JJJ1', '', ''], 'CSV: no status');

  // the Genes filter's options
  eq(U.statusChoice(ix.statusCounts()).map((o) => [o.label, o.disabled]), [['Renamed IDs · 2', false], ['Ambiguous IDs · 3', false], ['Unknown IDs · 1', false]], 'Genes filter: three options with counts');
  eq(U.statusChoice({ renamed: 1413, ambiguous: 0, unknown: 61 }).map((o) => [o.label, o.disabled]), [['Renamed IDs · 1,413', false], ['Ambiguous IDs · 0', true], ['Unknown IDs · 61', false]], 'an option with no genes is off');
  eq(U.statusChoice(null), null, 'no statuses: no options');
  eq([U.statusOfValue(U.statusValue('ambiguous')), U.statusOfValue('highly_variable'), U.statusOfValue('')], ['ambiguous', null, null], 'a status value vs a gene tag');
  section('the rules: labels, tooltip lines, search by current id, CSV, Genes filter options');
}

// ================================================================ the mock's var.labels fields
{
  const v = {
    index: ['G1', 'G2', 'G3', 'G4'],
    cols: [
      { name: 'gene_id_status', kind: 'text', dtype: 'object', values: ['same', 'renamed', 'ambiguous', null] },
      { name: 'gene_id_current', kind: 'text', dtype: 'object', values: ['G1', 'G2b', null, null] },
      { name: 'description', kind: 'text', dtype: 'object', values: ['x', 'y · now G2b', 'mine', null] },
      { name: 'description_2', kind: 'text', dtype: 'object', values: [null, null, 'now one of G9a, G9b', null] },
      { name: 'gene_id_targets', kind: 'text', dtype: 'object', values: ['', 'G2b', 'G3a;G3b', null] },
      { name: 'half', kind: 'text', dtype: 'bool', values: ['True', 'True', 'False', 'False'] },
      { name: 'gene_genome', kind: 'text', dtype: 'category', values: ['Pa', null, 'Pb', 'Pb'] },
    ],
  };
  const run = (path, extra = {}) => ({ step: 'Attach Gene Info', status: 'success', params: { path, provenance: { genome: 'g', gene_info: { source: path }, status_counts: { same: 1, renamed: 1, ambiguous: 1, unknown: 0 } }, ...extra } });
  const r = U.geneIdLabels(v, [run('/x/PlasmoDB-72_Psyn.genes.tsv'), { step: 'attach_gene_info', params: { path: '/x/plain.tsv' } }, run('/x/mine.tsv', { genes: 'half' })]);
  eq(r.id_status, ['same', 'renamed', 'ambiguous', null], 'mock: statuses');
  eq(r.id_current, [null, 'G2b', null, null], 'mock: the current id of renamed genes only');
  eq(r.id_targets, [null, null, ['G3a', 'G3b'], null], 'mock: candidates from gene_id_targets (";"-joined), not a description note');
  eq(U.geneIdLabels({ ...v, cols: v.cols.filter((c) => c.name !== 'gene_id_targets') }, []).id_targets, [null, null, null, null], 'mock: no gene_id_targets, no candidates');
  eq(r.id_release, { codes: [1, 1, 0, 0], values: ['PlasmoDB 72', 'mine.tsv'] }, 'mock: each run sets its genes\' release (a file without a release: its name; runs without provenance skipped)');
  // sclab dev114: a genome run's genes are those gene_genome tags with it (with `genes` too: both)
  const g = U.geneIdLabels(v, [run('/x/PlasmoDB-72_Psyn.genes.tsv'), run('/x/ToxoDB-68_Pb.genes.tsv', { genome: 'Pb' }), run('/x/mine.tsv', { genome: 'Pa', genes: 'half' })]);
  eq(g.id_release, { codes: [2, 0, 1, 1], values: ['PlasmoDB 72', 'ToxoDB 68', 'mine.tsv'] }, 'mock: a genome run sets the release of its gene_genome genes only');
  const noTags = { ...v, cols: v.cols.filter((c) => c.name !== 'gene_genome') };
  eq(U.geneIdLabels(noTags, [run('/x/PlasmoDB-72_Psyn.genes.tsv'), run('/x/ToxoDB-68_Pb.genes.tsv', { genome: 'Pb' })]).id_release, { codes: [1, 1, 1, 1], values: ['PlasmoDB 72', 'ToxoDB 68'] }, 'mock: no gene_genome column: the run\'s genes as before');
  eq(U.geneIdLabels({ index: ['G1'], cols: [] }, []), { id_status: null, id_current: null, id_targets: null, id_release: null }, 'mock: no gene_id_status, all null');
  section('the mock\'s var.labels fields');
}

// ================================================================ the app over the mock
const { runtime, dataset, steps, openPending, geneLabels, geneSearch, tables, results, ui, MOCK_SUMMARY } = U;
const idOf = (i) => `TGME49_${200000 + i * 7}`;
const REN = idOf(3); // LYZ, renamed to TGME49_900021
const AMB = idOf(7);
const UNK = idOf(17);
const CUR = 'TGME49_900021';

async function open(name) {
  await dataset.prepare({ kind: 'url', url: `http://example.test/${name}` });
  await openPending(null);
  await until(() => dataset.summary && !dataset.pending && !steps.busy, 'open');
  await geneLabels.refresh();
}

U.setMockGeneLayout(true, true, true);
await runtime.boot();
await open('toxo.h5ad');
await until(() => geneLabels.index, 'labels read');
// the run's History entry gives the release
MOCK_SUMMARY.history.push({ step: 'Attach Gene Info', status: 'success', time: new Date().toISOString(), params: { path: '/files/PlasmoDB-72_TgondiiME49.genes.tsv', added: ['symbol', 'description', 'gene_id_current', 'gene_id_status'], provenance: { genome: 'TgondiiME49', gene_info: { source: '/files/PlasmoDB-72_TgondiiME49.genes.tsv' }, status_counts: { same: 1, renamed: 1, ambiguous: 1, unknown: 1 } } } });
await geneLabels.refresh(true);

{
  ok(geneLabels.hasStatus, 'the dataset has id statuses');
  const c = geneLabels.statusCounts();
  ok(c.renamed > 0 && c.ambiguous > 0 && c.unknown > 0, `live counts (${JSON.stringify(c)})`);
  eq(geneLabels.label(REN).current, CUR, 'a renamed gene\'s current id');
  eq(geneLabels.tip(REN), `LYZ · ${REN}\nlysozyme · now ${CUR}\nRenamed ID · gene info from PlasmoDB 72`, 'its tooltip (chips, titles: geneLabels.tip)');
  eq(geneLabels.tip(UNK), `${UNK}\nUnknown ID · not in PlasmoDB 72`, 'an unknown gene\'s tooltip (no mark)');
  eq([geneLabels.short(AMB), geneLabels.mono(AMB)], [AMB, true], 'an ambiguous gene: its id in mono');
  eq(geneLabels.withIdLine(REN, 'Open LYZ in the gene plot'), 'Open LYZ in the gene plot\nRenamed ID · gene info from PlasmoDB 72', 'Enrichment chips, PCA loadings: the tooltip line only');
  eq(geneLabels.withIdLine(idOf(0), idOf(0)), idOf(0), 'a Same gene: the tooltip as before');
  section('the labels over the mock');
}

// ---------------------------------------------------------------- search rows
{
  const { GeneHitText } = U;
  const [hit] = await geneSearch.search(CUR);
  eq([hit.id, hit.field], [REN, 'current'], 'the gene search finds the current id');
  const h = clean(render(GeneHitText, { props: { hit } }).body);
  has(h, '<span class="main">LYZ</span>', 'line 1: the name');
  has(h, `<span class="sub mono">${REN}</span><span class="gid renamed" role="img" aria-label="Renamed ID" data-gene-mark="renamed">`, 'then the id, then the Renamed mark');
  has(h, `lysozyme · now <b>${CUR}</b></span>`, 'line 2: the description, the current id bold');
  const a = clean(render(GeneHitText, { props: { hit: geneSearch.row(AMB) } }).body);
  has(a, `<span class="main mono">${AMB}</span><span class="gid ambiguous" role="img" aria-label="Ambiguous ID" data-gene-mark="ambiguous">`, 'ambiguous: the id in mono ink, then the split mark');
  hasnt(a, 'class="desc"', 'ambiguous: no line 2');
  const u = clean(render(GeneHitText, { props: { hit: geneSearch.row(UNK) } }).body);
  hasnt(u, 'data-gene-mark', 'unknown: no mark');
  eq(L.geneHitName(geneSearch.row(REN)), `LYZ, ${REN}, renamed, now ${CUR}`, 'the option\'s accessible name');
  section('search rows: marks, line 2, search by current id');
}

// ---------------------------------------------------------------- the Genes table
{
  const { FrameTools, FrameTab, GeneIdMark } = U;
  const c = geneLabels.statusCounts();
  const t = clean(render(FrameTools, { props: { frame: 'var' } }).body);
  const sel = t.slice(t.indexOf('<select'), t.indexOf('</select>'));
  const hr = sel.indexOf('<hr');
  ok(hr > sel.indexOf('All genes') && hr > sel.indexOf('Highly variable genes'), 'the statuses come after the gene tags, behind a separator');
  for (const s of ['renamed', 'ambiguous', 'unknown']) has(sel.slice(hr), `>${L.GENE_ID_TEXT.filter[s]} · ${c[s].toLocaleString('en-US')}</option>`, `option ${s} with its live count`);

  U.showGenesWithStatus('renamed');
  eq([ui.section, ui.secTab, tables.genesStatus('var'), tables.genesTag('var')], ['data', 'genes', 'renamed', null], 'showGenesWithStatus: History & tables › Genes, filtered');
  const t2 = clean(render(FrameTools, { props: { frame: 'var' } }).body);
  ok(/<option value="gene_id_status=renamed"[^>]*selected/.test(t2), 'the select shows the status');
  const page = await tables.page('var');
  eq(page.total, c.renamed, 'the table: the renamed genes only');
  const st = page.columns.findIndex((x) => x.name === 'gene_id_status');
  ok(page.rows.every((r) => r[st] === 'renamed'), 'every row renamed');
  tables.keep('var', page, tables.tag('var'));
  const f = clean(render(FrameTab, { props: { frame: 'var' } }).body);
  has(f, `${REN}</span><span class="gid renamed" role="img" aria-label="Renamed ID"`, 'the gene cell: the mark after the id');
  {
    // the mark never costs the ID (UX shot 11a): the ID column is the longest ID plus 16 px for the mark
    const track = Number(/class="row head" style="grid-template-columns:(\d+)px/.exec(f)?.[1]);
    const longest = Math.max(...page.rows.map((r) => String(r[0]).length));
    ok(track >= Math.round(longest * 7.4 + 4 + 16), `the ID column fits the longest ID and its mark (${track} px, ${longest} chars)`);
  }
  has(f, `title="LYZ · ${REN}\nlysozyme · now ${CUR}\nRenamed ID · gene info from PlasmoDB 72"`, 'the gene cell\'s tooltip');
  has(f, `<span role="cell" class="cell mono">${CUR}</span>`, 'gene_id_current in mono');
  has(f, `of ${c.renamed.toLocaleString('en-US')}`, 'the footer counts the filtered rows');
  // Search rows matches the columns
  tables.setStatus('var', null);
  tables.setQuery('var', CUR);
  eq((await tables.page('var')).rows.map((r) => r[0]), [REN], 'Search rows matches gene_id_current');
  tables.setQuery('var', '');
  // one filter: a gene tag clears the status
  tables.setStatus('var', 'unknown');
  tables.setGenes('var', 'highly_variable');
  eq([tables.genesStatus('var'), tables.views.var.genes], [null, 'highly_variable'], 'a gene tag replaces the status');
  tables.setGenes('var', null);
  // Export table: the status filter
  tables.setStatus('var', 'unknown');
  const info = await runtime.backend.call('table.export_info', { table: 'var', query: null, scope: null, status: 'unknown' });
  eq(info.shown, c.unknown, 'Export table: the shown rows are the status\'s');
  const csv = await runtime.backend.call('table.export_csv', { table: 'var', rows: 'shown', query: null, sort: null, desc: false, scope: null, samples: null, columns: ['gene_id_status'], barcodes: 'merged', status: 'unknown' });
  eq(csv.rows, c.unknown, 'Download CSV gives the list');
  tables.setStatus('var', null);
  // the mark itself
  eq(clean(render(GeneIdMark, { props: { mark: null } }).body), '', 'no mark for null');
  // the Columns panel names the step
  const e = MOCK_SUMMARY.history.at(-1);
  ok(U.writesOf(e).includes('var:gene_id_status') && U.writesOf(e).includes('var:gene_id_current'), 'Attach gene info writes its added columns (Written by Attach gene info)');
  section('the Genes table: filter, marks, gene_id_current, export');
}

// ---------------------------------------------------------------- result tables and CSV
{
  const { ResultTable, GENE_CUR_COL } = U;
  const keyOf = (name) => steps.items.find((i) => i.step.name === name)?.key;
  ok(await steps.run(keyOf('differential_expression')), 'DE ran on the mock');
  await results.reload();
  const info = results.list.find((r) => r.kind === 'de');
  const view = results.view(info.key);
  results.setQuery(info.key, 'LYZ');
  const page = await results.table(info, results.view(info.key));
  eq(page.rows.map((r) => r[0]), [REN], 'the renamed gene in a DE table');
  results.lastTable.set(info.key, { ...page, tag: `${info.key}|${view.group}|${view.identity ?? ''}` });
  const html = () => clean(render(ResultTable, { props: { info, view, size: 'full', onentity: () => {} } }).body);
  let h = html();
  has(h, `>LYZ</span><span class="gid renamed" role="img" aria-label="Renamed ID"`, 'the Gene cell: the name, then the mark');
  has(h, `<span role="cell" class="cell mono muted">${REN}</span>`, 'the ID column: the dataset\'s id, unchanged');
  let heads = [...h.matchAll(/<span class="hlabel">([^<]*)<\/span>/g)].map((m) => m[1]);
  hasnt(heads.join('|'), 'Current ID', 'Current ID off by default');
  results.setHidden(info.key, GENE_CUR_COL, false);
  h = html();
  heads = [...h.matchAll(/<span class="hlabel">([^<]*)<\/span>/g)].map((m) => m[1]);
  ok(heads.includes('Current ID'), 'Current ID shown from the Columns menu');
  has(h, `<span role="cell" class="cell mono muted">${CUR}</span>`, 'Current ID: mono, muted, the current id');
  results.setQuery(info.key, '');
  await results.exportCsv(info, true);
  await until(() => saved.length, 'csv');
  const text = await saved.at(-1).blob.text();
  const lines = text.split('\n');
  ok(lines[0].startsWith('gene_id,symbol,gene_id_current,gene_id_status,description,'), `CSV header (${lines[0].slice(0, 70)})`);
  const row = lines.find((l) => l.startsWith(`${REN},`));
  ok(row && row.startsWith(`${REN},LYZ,${CUR},renamed,`), `CSV: the renamed gene's row (${row?.slice(0, 80)})`);
  section('result tables: mark, Current ID, CSV');
}

console.log(`\n${n} checks passed`);
process.exit(0);
