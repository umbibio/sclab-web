// Split genomes (specs split-genomes.md; docs/contracts/split-genomes.md) over the mock backend, in node (SSR build).
// Synthetic data only: the mock's made-up gene IDs with genome prefixes (?backend=mock&prefixes=…) and made-up gene
// tables served from a local fake host (127.0.0.1). Checks:
//   - the rules: detection (prefixes; "MT-CO1" and whole IDs never one), the offer, proposals and evidence lines, the
//     params, the History record, lines and toast;
//   - hidden when not needed: symbols, ids, no prefixes, one row, a backend without the detection;
//   - the name column (gene_name written, or the dataset's own kept), "Names from" preset to it, gene lists matched on
//     gene_id and their "· matched on gene_id" tail;
//   - the offer line; the table's states (suggested, genome column, unassigned, none set, two prefixes on one genome,
//     repeats, Not a prefix, Add genome, a step running);
//   - the run: var gene_id / gene_genome, the toast, the History line, the gene search's other ID;
//   - blocks after a split: per genome of gene_genome, counts, match lines, extras only when there are extras, Match on
//     gene_id, Aligned to; Attach gene info's run; Change, Split again and the stale line;
//   - a sclab-reads file; the switches; replay;
//   - sclab dev117 / dev120's shapes (detection rows, the step's record, Attach gene info over an existing gene_genome), genome
//     codes by their source, and where focus goes (which keys open a select, Add genome…, Change).
//   The detection and record shapes are those sclab's source gives (detect_prefixes, split_genomes).
//
//   node scripts/test-split-genomes-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { buildFixtures, H116, sha, tsv } from './gene-host-fixtures.mjs';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'split-genomes-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/split-genomes-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
URL.createObjectURL = () => 'blob:x';
URL.revokeObjectURL = () => {};
globalThis.document = {
  baseURI: `${ORIGIN}/`,
  getElementById: () => null,
  querySelector: () => null,
  createElement: () => ({ click() {}, remove() {} }),
  body: { appendChild() {} },
  documentElement: {},
  addEventListener() {},
  removeEventListener() {},
};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { MATCH_TEXT, render, runtime, dataset, dsInfo, steps, openPending, toasts, genomeStore, genomeForm, datasetOrg, geneLabels, geneInfoUi, geneInfoPanel: gp, splitGenomes: sg, columns, enrichUi, SG, setGeneInfoUrl, setMockPrefixes, setMockGeneLayout, parseMockPrefixes, detectPrefixes, splitPreview, splitRun, pickLabelCols, EnrichmentFields, geneSetHistoryParams, PRESETS, glossaryEntry, valueText, rowParams, rowParamSegments, GeneInfoFields, genomeCodes, genomeForCode, geneInfoRuns, latestByGenome } = U;
/** what a split would do about a name column (the mock's preview, no prefix) */
const nameColumn = (v, before = null) => splitPreview(v, [], PRESETS, before).name_column;
const T = SG.SPLIT_TEXT;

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
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 9000)}`);
};
const hasnt = (html, s, what) => {
  n++;
  if (html.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found in\n${html.slice(0, 9000)}`);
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
const clean = (h) => h.replace(/<!--[^]*?-->/g, '').replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/class="svelte-[a-z0-9]+ /g, 'class="');
const text = (h) => h.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|\u00a0/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const fmt = (x) => x.toLocaleString('en-US');
const toastMark = () => Math.max(0, ...toasts.msgs.map((m) => m.id));
const toastsSince = (id) => toasts.msgs.filter((m) => m.id > id);

// ================================================================ the rules (pure)
{
  const ens = (i) => `ENSG9${String(i).padStart(10, '0')}`;
  const rows = detectPrefixes(['GRCh38_ENSG00000000003', 'GRCh38_ENSG00000000005', 'mm10___ENSMUSG00000000001', 'Pf_PF3D7_0100100', 'MT-CO1', 'MT-CO2'], PRESETS);
  eq(rows.map((r) => [r.prefix, r.n, r.how]), [['GRCh38_', 2, 'id pattern'], ['mm10___', 1, 'id pattern'], ['Pf_', 1, 'id pattern'], ['', 2, 'none']], 'prefix rows by count, no prefix last; MT- is not one');
  eq(rows.map((r) => r.genome), ['builtin:homo-sapiens-ensembl', 'builtin:mus-musculus-ensembl', 'builtin:3D7', null], "the genomes: the ID pattern's (an Ensembl ID names only the species)");
  eq(rows.map((r) => [r.needs_split, r.column]), [[true, null], [true, null], [true, null], [false, null]], 'needs_split, column');
  eq(rows[0].examples, ['GRCh38_ENSG00000000003', 'GRCh38_ENSG00000000005'], 'examples are whole IDs');
  const one = (ids) => detectPrefixes(ids, PRESETS).map((r) => [r.prefix, r.genome, r.n, r.how, r.needs_split]);
  eq(one(['CD3E', 'MS4A1', 'MT-CO1', 'HLA-A']), [['', null, 4, 'none', false]], 'symbols: the one row');
  eq(one(['PF3D7_0100100', 'PF3D7_0100200', 'TGME49_200000', ens(1)]), [['', null, 4, 'none', false]], 'whole gene IDs are no prefix');
  eq(one([]), [], 'no genes: no rows');
  ok(SG.needsSplit(rows), 'needed: a row needs a split');
  ok(!SG.needsSplit([]), 'not needed: no rows');
  ok(!SG.needsSplit(detectPrefixes(['CD3E', 'MS4A1'], PRESETS)), 'not needed: one row without a prefix');
  const common = { prefix: 'zz1_', genome: null, n: 40, examples: ['zz1_a1'], how: 'common prefix', needs_split: true, column: null };
  ok(SG.needsSplit([common]), "needed: sclab's needs_split decides, a genome or not");
  eq(SG.proposal(PRESETS, rows[0]), 'builtin:GRCh38', 'proposed: the assembly the prefix names');
  eq(SG.proposal(PRESETS, rows[1]), 'builtin:GRCm38', "mm10___: GRCm38, not the species' first assembly");
  eq(SG.proposal(PRESETS, rows[3]), SG.NO_GENOME, 'No prefix: No genome');
  eq(SG.evidence(PRESETS, rows[0]), { text: 'Suggested · from the prefix', warn: false }, 'evidence: the prefix names the assembly');
  eq(SG.evidence(PRESETS, rows[1]), { text: 'Suggested · from the prefix · mm10 is GRCm38', warn: false }, 'evidence: an alias of it');
  eq(SG.evidence(PRESETS, rows[2]), { text: 'Suggested · gene ID pattern', warn: false }, 'evidence: the ID pattern (Pf says too little)');
  const hs = detectPrefixes([`Hs-${ens(1)}`, `Hs-${ens(2)}`], PRESETS)[0];
  eq([SG.proposal(PRESETS, hs), SG.evidence(PRESETS, hs).text], ['builtin:GRCh38', 'Suggested · gene ID pattern · check the assembly'], 'Hs- names no assembly: check it');
  eq(SG.evidence(PRESETS, common), { text: 'Common prefix · no genome found', warn: true }, 'evidence: a common prefix');
  eq(SG.proposal(PRESETS, common), SG.NO_GENOME, 'a prefix no genome matches: No genome');
  const named = (prefix) => ({ ...common, prefix });
  eq([SG.proposal(PRESETS, named('hg38_')), SG.evidence(PRESETS, named('hg38_')).text], ['builtin:GRCh38', 'Suggested · from the prefix · hg38 is GRCh38'], 'a common prefix that names a genome');
  eq(SG.evidence(PRESETS, named('Pfalciparum3D7_')).text, 'Suggested · from the prefix', "a genome's code is its name");
  eq([SG.prefixGenome(PRESETS, 'H-'), SG.prefixGenome(PRESETS, 'Pf_'), SG.prefixGenome(PRESETS, 'hg99_')], [null, null, null], 'too short, unknown or species-wide: no assembly named');
  const col = (prefix, genome) => ({ prefix, genome, n: 40, examples: [], how: 'genome column', needs_split: true, column: 'genome' });
  eq(SG.evidence(PRESETS, col('GRCh38_', 'builtin:GRCh38')).text, 'Suggested · from the prefix', 'a column value that names the assembly: the prefix');
  eq(SG.evidence(PRESETS, col('mmu_custom___', null)), { text: 'Genome column says mmu_custom · not in Genomes', warn: true }, 'a column value the library lacks');
  eq(SG.proposal(PRESETS, col('mmu_custom___', null)), SG.NO_GENOME, 'No genome');
  eq(SG.evidence(PRESETS, col('hg99_', 'builtin:homo-sapiens-ensembl')).text, 'Suggested · genome column · check the assembly', 'a species-wide match');
  eq(SG.proposal(PRESETS, col('hg99_', 'builtin:homo-sapiens-ensembl')), 'builtin:GRCh38', 'species-wide: an assembly of the species');
  eq(SG.splitParams([col('GRCh38_', 'builtin:GRCh38')], () => 'builtin:GRCh38'), { prefixes: { GRCh38_: 'builtin:GRCh38' }, genome_column: 'genome' }, "a column row: the params' genome_column");
  eq([' ', 'Enter', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].map(SG.opensSelect), [true, true, true, true, true, true], 'the keys that open or change a select');
  eq(['Tab', 'Shift', 'Escape', 'Alt', 'a'].map(SG.opensSelect), [false, false, false, false, false], 'Tab passing a select does not');

  const choice = (r) => ({ GRCh38_: 'builtin:GRCh38', mm10___: SG.NOT_PREFIX, Pf_: SG.NO_GENOME, '': SG.AS_EXTRA })[r.prefix];
  const table = SG.tableRows(rows, choice);
  eq(table.at(-1).n, 3, "a Not a prefix row's genes count under No prefix");
  eq(SG.splitParams(table, choice), { prefixes: { GRCh38_: 'builtin:GRCh38', Pf_: null, '': 'extra' } }, 'params: Not a prefix left out');
  eq(SG.repeatCount(['a_X', 'b_X', 'a_Y'], ['a_', 'b_'], ['a_', 'b_']), 2, "repeats: the genes whose ID repeats, as the step's duplicates.n");
  eq(T.both(['GRCh38_', 'hg38_'], 'GRCh38') + T.repeats(212), 'GRCh38_ and hg38_ both go to GRCh38 · 212 gene IDs repeat', 'two on one genome');
  eq([T.unassigned(1), T.unassigned(2)], ['1 prefix without a genome · its genes stay as they are', '2 prefixes without a genome · their genes stay as they are'], 'unassigned');

  // a History entry's params as sclab's step records them
  const to = (genome, code) => ({ genome, code });
  const human = to('builtin:GRCh38', 'Homo_sapiens.GRCh38');
  const prefixes = { GRCh38_: human, mm10___: null, Pf_: to('builtin:3D7', 'Pfalciparum3D7'), hg38_: human, YFP_: 'extra', '': 'extra' };
  const counted = { GRCh38_: 59886, mm10___: 32285, Pf_: 5720, hg38_: 100, YFP_: 1, '': 2 };
  const rec = SG.splitRecord({
    prefixes,
    genome_column: null,
    on_conflict: 'error',
    rows: Object.entries(prefixes).map(([prefix, target]) => ({ prefix, target, n: counted[prefix] })),
    counts: { 'Homo_sapiens.GRCh38': 59986, Pfalciparum3D7: 5720, extra: 3 },
    n_unmapped: 32285,
    n_extra: 3,
    duplicates: { n: 212, examples: ['ENSG90000000001'] },
  });
  eq(SG.historyLines(PRESETS, rec).map((l) => l.prefix + l.text), [
    '2 genomes · 59,986 + 5,720 genes · 3 extra sequences',
    'GRCh38_ → GRCh38 · 59,886 genes',
    'mm10___ · 32,285 genes · no genome',
    'Pf_ → 3D7 · 5,720 genes',
    'hg38_ → GRCh38 · 100 genes · 212 gene IDs repeat',
    'YFP_ → extra sequences · 1 gene',
    'no prefix → extra sequences · 2 genes',
  ], 'History lines');
  eq(SG.splitToast(rec), 'Split genomes · 65,706 genes in 2 genomes · 3 extra sequences', 'toast, from counts');
  eq(SG.historyLines(PRESETS, SG.splitRecord({ prefixes: { '': null, a_: 'gone' } })).map((l) => l.prefix + l.text), ['a_ → gone'], 'No genome left out; an unknown genome as text; no counts recorded');
  eq(SG.historyLines(PRESETS, SG.splitRecord({ prefixes: { a_: to('builtin:3D7', 'made-up-code') } })).map((l) => l.text), [' → 3D7'], 'a code the library lacks: its genome id');
  eq(SG.splitValueText(PRESETS, { GRCh38_: human, Pf_: 'builtin:3D7' }), 'GRCh38_ → GRCh38, Pf_ → 3D7', 'value text');
  ok(SG.splitValueText(PRESETS, Object.fromEntries('abcdefg'.split('').map((c) => [`${c}_`, 'builtin:3D7']))).endsWith(' and 2 more'), 'value text past 5');
  eq(valueText(SG.SPLIT_STEP, { name: 'prefixes', type: 'dict' }, { Pf_: 'builtin:3D7' }, {}), 'Pf_ → 3D7', 'Workflows: the params as words');

  const e = (step, params = {}) => ({ step, params, status: 'success' });
  const cols = ['gene_id', 'gene_genome'];
  const tagging = e('Attach Gene Info', { genome: 'GRCh38', provenance: { genome: 'GRCh38', n_tagged: 3 } });
  const selecting = e('Attach Gene Info', { genome: 'GRCh38', provenance: { genome: 'GRCh38', n_selected: 3, selected_by: 'tag' } });
  eq(SG.splitKind({ var_columns: cols, history: [] }), 'file', 'written by the file');
  eq(SG.splitKind({ var_columns: cols, history: [selecting] }), 'file', 'a run over the tags: still the file');
  eq(SG.splitKind({ var_columns: cols, history: [e('Split Genomes', { prefixes: {} })] }), 'split', 'written by the split');
  eq(SG.splitKind({ var_columns: cols, history: [tagging, e('Split Genomes', { prefixes: {} })] }), 'split', 'a split record wins over earlier tags');
  eq(SG.splitKind({ var_columns: cols, history: [tagging] }), null, "gene info's own tags (n_tagged)");
  eq(SG.splitKind({ var_columns: ['gene_id'], history: [] }), null, 'no gene_genome');
  ok(SG.splitStale({ var_columns: cols, history: [e('Attach Gene Info'), e('Split Genomes')] }), 'stale: split after gene info');
  ok(!SG.splitStale({ var_columns: cols, history: [e('Split Genomes'), selecting] }), 'not stale after a rerun');

  // genome codes: the source's first (the code of its hosted tables); both forms still resolve
  const g = (id) => PRESETS.genomes.find((x) => x.id === id);
  eq(genomeCodes(g('builtin:GRCh38')), ['Homo_sapiens.GRCh38', 'HsapiensGRCh38'], "Ensembl's first");
  eq(genomeCodes(g('builtin:3D7')), ['Pfalciparum3D7', 'Plasmodium_falciparum.3D7'], "VEuPathDB's first");
  eq(genomeCodes({ ...g('builtin:3D7'), source: null, name: 'Dd2', strain_name: 'Dd2' })[0], 'PfalciparumDd2', "a VEuPathDB species' strain without a source: VEuPathDB's");
  eq(['HsapiensGRCh38', 'Homo_sapiens.GRCh38', 'homo_sapiens.grch38', 'Pfalciparum3D7', 'Plasmodium_falciparum.3D7'].map((c) => genomeForCode(PRESETS, c)?.id), ['builtin:GRCh38', 'builtin:GRCh38', 'builtin:GRCh38', 'builtin:3D7', 'builtin:3D7'], 'both forms resolve');

  // gene info runs: a run over existing tags counts n_selected; old and new codes are one genome
  const run = (genome, extra) => e('Attach Gene Info', { genome, provenance: { genome, gene_info: {}, ...extra } });
  eq(geneInfoRuns([run('Homo_sapiens.GRCh38', { n_selected: 5720, selected_by: 'tag' })])[0].tagged, 5720, 'n_selected as the genes tagged');
  eq(geneInfoRuns([run('GRCh38', { n_tagged: 7 })])[0].tagged, 7, 'n_tagged as before');
  eq(latestByGenome([run('HsapiensGRCh38', {}), run('Homo_sapiens.GRCh38', {})]).map((r) => r.genome), ['Homo_sapiens.GRCh38'], 'one genome, the latest run');
  eq(parseMockPrefixes('?backend=mock&prefixes=two&split=1&attached=0'), { kind: 'two', split: true, attached: false }, 'mock URL');
  eq(parseMockPrefixes('?backend=mock&prefixes=no'), null, 'mock URL: an unknown layout');
  eq(SG.SPLIT_OPTIONS, { nameColumn: true, setsByGeneId: true, lackingGene: 'unknown' }, "the switches as the user answered");

  // the name column (sclab dev120): written without the mapped prefix, or the dataset's own kept
  const text_ = (name, values) => ({ name, kind: 'text', dtype: 'object', values });
  const names3 = ['GRCh38_AAA1', 'Pf_BBB1', 'YFP'];
  const frame = (cols = []) => ({ index: [...names3], cols });
  const prefixes3 = { GRCh38_: 'Homo_sapiens.GRCh38', Pf_: null, '': 'extra' };
  const wrote = frame();
  const splitRec = splitRun(wrote, { prefixes: prefixes3, name_column: true }, PRESETS);
  eq([nameColumn(frame()), splitRec.added, wrote.cols.find((c) => c.name === 'gene_name').values], ['gene_name', ['gene_id', 'gene_genome', 'gene_name'], ['AAA1', 'Pf_BBB1', 'YFP']], 'gene_name: without a mapped prefix, else the name');
  for (const col of ['symbol', 'gene_symbols', 'gene_name', 'Name', 'feature_name']) {
    const kept = frame([text_(col, ['a', 'b', 'c'])]);
    const r = splitRun(kept, { prefixes: prefixes3, name_column: true }, PRESETS);
    eq([nameColumn(frame([text_(col, [])])), r.added, kept.cols.find((c) => c.name === col).values], [`kept existing ${col}`, ['gene_id', 'gene_genome'], ['a', 'b', 'c']], `a ${col} the dataset has is kept`);
  }
  eq([nameColumn(wrote, splitRec), splitRun(wrote, { prefixes: prefixes3, name_column: true, on_conflict: 'replace' }, PRESETS, splitRec).added], ['gene_name', ['gene_id', 'gene_genome', 'gene_name']], "an earlier split's gene_name is written again");
  // an entry recorded before name_column (dev117 / dev118) writes none
  eq(splitRun(frame(), { prefixes: prefixes3 }, PRESETS).added, ['gene_id', 'gene_genome'], 'no name_column: no gene_name');

  // the History line and what wrote gene_name
  const named_ = { step: 'Split Genomes', status: 'success', params: splitRec };
  eq(SG.historyLines(PRESETS, SG.splitRecord(splitRec))[0].text.endsWith(' · adds gene_name'), true, 'History head names the column');
  eq(SG.historyLines(PRESETS, SG.splitRecord(splitRec)).slice(1).some((l) => l.text.includes('gene_name')), false, 'not on a prefix line');
  eq(SG.historyLines(PRESETS, SG.splitRecord({ ...splitRec, added: ['gene_id', 'gene_genome'] }))[0].text.includes('adds'), false, 'kept column: no adds');
  eq([SG.wroteNameColumn([named_]), SG.wroteNameColumn([{ ...named_, params: { added: ['gene_id', 'gene_genome'] } }]), SG.wroteNameColumn([])], [true, false, false], 'wroteNameColumn');

  // "Names from": the split's column, also when the prefixed var_names read as symbols; a saved choice and the symbols
  // Attach gene info wrote come first
  const filled = (name) => ({ name, filled: 1, differs: 1 });
  const stats = [filled('gene_id'), filled('gene_name')];
  const picked = (kind, cols, saved, preset) => pickLabelCols(kind, cols, saved, true, preset).names;
  eq(picked('symbol', stats, null, 'gene_name'), 'gene_name', 'preset, symbol var_names');
  eq(picked('symbol', stats, null, null), null, 'no preset: as before');
  eq(picked('id', stats, { names: null }, 'gene_name'), null, 'a saved None stays');
  eq(picked('id', stats, { names: 'gene_id' }, 'gene_name'), 'gene_id', 'a saved column stays');
  eq(picked('id', stats, { names: 'gone' }, 'gene_name'), 'gene_name', 'a saved column no longer there');
  eq(picked('symbol', [...stats, filled('symbol')], null, 'gene_name'), 'symbol', 'attached symbols first');
  eq(picked('symbol', [...stats, { name: 'symbol', filled: 0.2, differs: 0.2 }], null, 'gene_name'), 'gene_name', 'a mostly empty symbol: the preset');

  // the match line's tail for any column but the var_names; History shows the column, never the match counts
  eq([MATCH_TEXT.on('gene_id'), MATCH_TEXT.on('symbol'), MATCH_TEXT.on(null)], [' · matched on gene_id', ' · matched on symbol', ''], 'the tail');
  for (const step of ['gene_set_scores', 'enrichment']) {
    const counts = { n_listed: 3, n_matched: 2 };
    eq([geneSetHistoryParams(step, { alpha: 0.05, gene_key: null, ...counts }), geneSetHistoryParams(step, { alpha: 0.05, gene_key: 'gene_id', ...counts })], [{ alpha: 0.05 }, { alpha: 0.05, gene_key: 'gene_id' }], `${step}: the column, not the counts`);
  }
  eq(glossaryEntry('genome prefix').meaning, 'Text before each gene ID that names its genome · added when genomes share one reference', 'glossary: genome prefix');
  ok(glossaryEntry('extra sequences'), 'glossary: extra sequences');
  section('rules');
}

// ================================================================ the fake host: made-up tables, GRCh38 and 3D7
const fx = buildFixtures({ human: true });
const PF_STEM = 'PlasmoDB-68_Pfalciparum3D7';
const pf = (i) => `PF3D7_${String(100000 + i * 100).padStart(7, '0')}`;
const PF_N = 700;
{
  const genes = gzipSync(Buffer.from(tsv([['gene_id', 'name', 'description', 'biotype'], ...Array.from({ length: PF_N }, (_, i) => [pf(i), `pfsyn${i}`, 'made-up', 'protein_coding'])])));
  const aliases = gzipSync(Buffer.from('alias\tgene_id\tkind\tsource\nPF3D7_0000001\tPF3D7_0100000\told_id\tPlasmoDB\n'));
  fx.files.set(`${PF_STEM}.genes.tsv.gz`, genes);
  fx.files.set(`${PF_STEM}.aliases.tsv.gz`, aliases);
  fx.metas[PF_STEM] = { ...fx.metas[H116], stem: PF_STEM, source: 'PlasmoDB', release: 68, genome: 'Pfalciparum3D7', counts: { genes: PF_N, aliases: { total: 1, old_id: 1 } }, files: { [`${PF_STEM}.genes.tsv.gz`]: sha(genes), [`${PF_STEM}.aliases.tsv.gz`]: sha(aliases) } };
  fx.index.genomes.unshift({ source: 'PlasmoDB', genome: 'Pfalciparum3D7', latest: 68, releases: [{ release: 68, stem: PF_STEM }] });
}
let filesDown = false;
const srv = createServer((req, res) => {
  const u = req.url ?? '';
  const meta = /^\/v1\/([^/]+)\/\1\.meta\.json$/.exec(u);
  const file = /^\/v1\/([^/]+)\/(\1\.(genes|aliases)\.tsv\.gz)$/.exec(u);
  const json = (v) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(v));
  };
  if (u === '/v1/index.json') return json(fx.index);
  if (meta && fx.metas[meta[1]]) return json(fx.metas[meta[1]]);
  const body = file && fx.files.get(file[2]);
  if (body && !filesDown) {
    res.writeHead(200, { 'content-length': String(body.length) });
    return void res.end(req.method === 'HEAD' ? undefined : body);
  }
  res.writeHead(filesDown ? 503 : 404);
  res.end();
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const HOST = `127.0.0.1:${srv.address().port}`;

let key;
let opened = 0;
/** what the panel's effects do (SSR has none) */
async function settle() {
  for (let i = 0; i < 4; i++) {
    sg.ensure();
    gp.ensure();
    void sg.same;
    for (const b of gp.blocks) (gp.genesLine(b), gp.matchLine(b));
    await sleep(120);
  }
  await until(() => !Object.values(gp.fetches).includes('loading'), 'fetched');
  sg.ensure();
  gp.ensure();
  await sleep(120);
}
/** open a mock dataset of a prefixes= layout (null: the genes as set), with its Attach gene info panel */
async function open(kind, o = {}) {
  if (kind) setMockPrefixes({ kind, split: !!o.split, attached: !!o.attached });
  await dataset.prepare({ kind: 'url', url: `http://example.test/split${++opened}.h5ad` });
  await openPending(null);
  await until(() => dataset.summary && !dataset.pending && !steps.busy, 'open');
  key = geneInfoUi.key;
  gp.reset();
  sg.reset();
  steps.pick(key);
  await until(() => steps.panels[key], 'panel');
  await datasetOrg.refresh();
  await dsInfo.ensure();
  await geneLabels.refresh();
  await settle();
}
const fields = (locked = false) => clean(render(GeneInfoFields, { props: { key, panel: steps.panels[key], values: steps.values[key] ?? {}, locked } }).body);
const row = (h, p) => {
  const at = h.indexOf(`data-sg-row="${p}"`);
  return at < 0 ? '' : h.slice(at, h.indexOf('</tr>', at));
};
const block = (h, k) => {
  const at = h.indexOf(`data-gi-block="${k}"`);
  return at < 0 ? '' : h.slice(at, h.indexOf('</section>', at));
};
const rowOf = (p) => sg.table.find((r) => r.prefix === p);
const col = async (name) => (await runtime.backend.call('var.table', { offset: 0, limit: dataset.summary.n_vars, columns: [name] })).rows.map((r) => r[1]);
/** nothing of the split shows */
function hidden(what) {
  const h = fields();
  for (const s of ['data-sg', 'Split genomes', 'data-gi="extra"', 'data-gi="stale"', 'data-gi="change-split"', 'genome prefix']) hasnt(h, s, `${what}: nothing of the split (${s})`);
}

await runtime.boot();
setGeneInfoUrl(`http://${HOST}/v1`);

try {
  // ================================================================ hidden when not needed
  {
    await open(null);
    hidden('symbols');
    setMockGeneLayout(true);
    await open(null);
    hidden('ids (TGME49_…)');
    await open('none');
    eq(sg.rows.map((r) => [r.prefix, r.needs_split]), [['', false]], 'whole IDs: the one row');
    hidden('no prefixes');

    const call = runtime.backend.call.bind(runtime.backend);
    runtime.backend.call = (m, ...a) => (m === 'genomes.detect_prefixes' ? Promise.resolve({ rows: [{ prefix: '', genome: null, n: 10, examples: [], how: 'none', needs_split: false, column: null }] }) : call(m, ...a));
    await open('two');
    hidden('one row, no prefix');
    runtime.backend.call = (m, ...a) => (m === 'genomes.detect_prefixes' ? Promise.reject(new Error('Unknown method')) : call(m, ...a));
    await open('two');
    hidden('a backend without the detection');
    runtime.backend.call = call;
    section('hidden when not needed');
  }

  // ================================================================ the offer line and the table
  {
    await open('two');
    const h = fields();
    has(text(h), "Gene IDs have genome prefixes · gene info can't match them", 'the folded line');
    has(h, 'role="status"', 'announced');
    has(h, 'aria-expanded="false"', 'folded');
    has(h, `>${T.open}</button>`, 'Split genomes…');
    ok(/\u00a0·<\/span>\s*<button/.test(h), 'the dot keeps to the text before it, then the link');
    hasnt(h, 'data-sg="table"', 'no table while folded');
    hasnt(h, 'data-gi="extra"', 'no extras line before the split');
    ok(h.indexOf('data-sg="offer"') < h.indexOf('gi-genomes'), 'above Genomes');
    section('the offer line');

    sg.toggle();
    const t = fields();
    has(t, 'data-sg="table"', 'the table');
    has(t, 'aria-expanded="true"', 'open');
    for (const th of ['Prefix', 'Genes', 'Examples', 'Genome']) has(text(t), th, `header ${th}`);
    eq(sg.table.map((r) => r.prefix), ['GRCh38_', 'Pf_', ''], 'rows by genes, No prefix last');
    has(text(row(t, 'GRCh38_')), 'Suggested · from ', 'evidence');
    has(row(t, 'GRCh38_'), 'aria-label="Genome for GRCh38_"', 'the select is named by its row');
    has(row(t, 'GRCh38_'), 'aria-describedby="p-', 'described by the evidence');
    has(text(row(t, 'Pf_')), 'Suggested · gene ID pattern', 'Pf: from its gene IDs');
    has(text(row(t, 'GRCh38_')), 'Suggested · from the prefix', 'GRCh38: from the prefix');
    has(row(t, 'none'), 'aria-label="Genome for genes with no prefix"', 'No prefix row');
    has(row(t, 'none'), `>${T.noGenome}</option>`, 'No genome, the No prefix default');
    has(row(t, 'none'), `>${T.extra}</option>`, 'Extra sequences on No prefix');
    hasnt(row(t, 'GRCh38_'), `>${T.extra}</option>`, 'not on a row with a proposed genome');
    hasnt(row(t, 'GRCh38_'), `>${T.notPrefix}</option>`, 'Not a prefix: only for a common prefix');
    hasnt(row(t, 'GRCh38_'), `>${T.noGenome}</option>`, 'No genome: not on a proposed row');
    hasnt(t, 'Choose a genome<', 'no placeholder');
    has(row(t, 'GRCh38_'), `>${T.addGenome}</option>`, 'Add genome…');
    has(row(t, 'GRCh38_'), '<optgroup label="', "species' groups");
    has(text(t), "Adds gene_id, gene_genome, gene_name · the dataset's gene IDs stay as they are", 'what it adds');
    // a name column the dataset has (sclab's answer): not listed
    sg.nameColumn = 'kept existing symbol';
    has(text(fields()), "Adds gene_id, gene_genome · the dataset's gene IDs stay as they are", 'kept: not listed');
    sg.nameColumn = 'gene_name';
    has(t, `>${T.split}</button>`, 'Split genomes');
    has(t, `>${T.cancel}</button>`, 'Cancel');
    hasnt(t, 'data-sg="why"', 'on: no reason');
    has(text(fields(true)), T.busy, 'a step running: locked, with why');

    // Suggested until changed, or opened and left
    sg.markSeen('Pf_');
    hasnt(text(row(fields(), 'Pf_')), 'Suggested', 'opened and left: no longer Suggested');

    // nothing set: the button is off
    for (const p of ['GRCh38_', 'Pf_']) sg.set(rowOf(p), SG.NO_GENOME);
    const off = fields();
    has(off, T.off, 'none set: Choose a genome for a prefix');
    ok(!sg.canSplit, 'off');
    has(text(off), '2 prefixes without a genome · their genes stay as they are · Add genome…', 'the note, with nothing set too');
    sg.set(rowOf('GRCh38_'), 'builtin:GRCh38');
    has(text(fields()), '1 prefix without a genome · its genes stay as they are', 'open, some unassigned');
    ok(sg.canSplit, 'on');

    // Add genome…: the dialog, the new genome comes back selected
    sg.set(rowOf('Pf_'), SG.ADD_GENOME);
    ok(genomeForm.draft, 'Add genome… opens the form');
    eq(sg.choice(rowOf('Pf_')), SG.NO_GENOME, 'the earlier value until it is added');
    eq(sg.returnTo, 'Pf_', 'the row whose select gets focus back');
    genomeForm.close();

    sg.cancel();
    eq([sg.returnTo, sg.focus], [null, null], 'folded: nothing to focus');
    hasnt(fields(), 'data-sg="table"', 'Cancel folds');
    sg.toggle();
    eq(sg.choice(rowOf('GRCh38_')), 'builtin:GRCh38', 'Cancel drops the edits');
    sg.cancel();
    section('the table');

    await open('barnyard');
    sg.toggle();
    eq(sg.focus, null, 'Split genomes… keeps focus on its button');
    const b = fields();
    has(text(row(b, 'hg99_')), 'Suggested · genome column · check the assembly', 'from the column, species-wide');
    has(text(row(b, 'mmu_custom___')), 'Genome column says mmu_custom · not in Genomes', 'a value not in the library');
    eq(sg.choice(rowOf('mmu_custom___')), SG.NO_GENOME, 'No genome');
    has(row(b, 'mmu_custom___'), `>${T.noGenome}</option>`, 'offered');
    eq(sg.params().genome_column, 'genome', 'the column the prefixes come from');
    sg.set(rowOf('mmu_custom___'), 'builtin:GRCm39');
    ok(await sg.run(), 'run');
    const col39 = dataset.summary.history.at(-1).params;
    eq([col39.genome_column, Object.keys(col39.counts).sort()], ['genome', ['Homo_sapiens.GRCh38', 'Mus_musculus.GRCm39']], 'recorded with the column');
    eq(col39.n_unmapped, 0, 'every gene in a genome');

    await open('one');
    sg.toggle();
    eq(sg.table.map((r) => [r.prefix, sg.choice(r)]), [['Hs-', 'builtin:GRCh38']], 'one genome behind Hs-; no No prefix row');

    await open('unassigned');
    sg.toggle();
    let u = fields();
    has(text(row(u, 'zz1_')), 'Common prefix · no genome found', 'a common prefix');
    has(row(u, 'zz1_'), `>${T.notPrefix}</option>`, 'Not a prefix');
    has(row(u, 'zz1_'), `>${T.extra}</option>`, 'Extra sequences');
    has(row(u, 'zz1_'), `>${T.noGenome}</option>`, 'No genome');
    eq(sg.choice(rowOf('zz1_')), SG.NO_GENOME, 'on No genome');
    has(text(u), `${T.unassigned(1)} · Add genome…`, 'its genes stay as they are · Add genome…');
    ok(/·\s*<button[^>]*data-sg="add-genome"[^>]*>Add genome…<\/button>/.test(u), 'a link in the amber note');
    sg.markSeen('zz1_');
    has(text(row(fields(), 'zz1_')), T.common, 'opened and left: still amber');
    const bare = rowOf('').n;
    sg.set(rowOf('zz1_'), SG.NOT_PREFIX);
    ok(rowOf('').n > bare, 'its genes count under No prefix');
    eq(sg.announce, `No prefix · ${fmt(rowOf('').n)} genes`, 'announced once');
    u = fields();
    ok(row(u, 'zz1_'), 'the row stays in place, to set back');
    hasnt(u, 'data-sg="unassigned"', 'no longer unassigned');
    eq(Object.keys(sg.params().prefixes), ['GRCh38_', ''], 'left out of the params');

    await open('same');
    sg.toggle();
    await settle();
    has(text(fields()), 'GRCh38_ and hg38_ both go to GRCh38', 'two prefixes, one genome');
    has(text(row(fields(), 'hg38_')), 'Suggested · from the prefix · hg38 is GRCh38', 'an alias');
    hasnt(text(fields()), 'repeat', 'no repeats');

    await open('repeat');
    sg.toggle();
    void sg.same;
    await until(() => sg.ids, 'ids read');
    has(text(fields()), 'GRCh38_ and hg38_ both go to GRCh38 · 212 gene IDs repeat', 'repeats');
    ok(await sg.run(), 'run');
    const again212 = dataset.summary.history.at(-1);
    eq(again212.params.duplicates.n, 212, 'duplicates.n');
    ok(rowParams(again212.step, again212.params).includes('· 212 gene IDs repeat'), 'History: the same number');
    const call = runtime.backend.call.bind(runtime.backend);
    const unknown = (prefix) => ({ prefix, genome: null, n: 40, examples: [`${prefix}GENE1`], how: 'common prefix', needs_split: true, column: null });
    runtime.backend.call = (m, ...a) => (m === 'genomes.detect_prefixes' ? Promise.resolve({ rows: [unknown('aa_'), unknown('bb_')] }) : call(m, ...a));
    await open('two');
    runtime.backend.call = call;
    has(fields(), 'data-sg="offer"', 'prefixes no genome matches: offered');
    sg.toggle();
    const none = fields();
    eq(sg.table.map((r) => sg.choice(r)), [SG.NO_GENOME, SG.NO_GENOME], 'both on No genome');
    has(text(row(none, 'aa_')), T.common, 'amber evidence');
    has(text(none), `${T.unassigned(2)} · Add genome…`, 'the note with its link');
    has(none, T.off, 'nothing to split yet');
    hasnt(none, 'Choose a genome<', 'no placeholder');
    section("the table's states");
  }

  // ================================================================ the run, History, blocks after a split
  {
    await open('two');
    const N = dataset.summary.n_vars;
    const tail = Math.floor(N / 11);
    const host = N - tail - 2;
    sg.toggle();
    sg.set(rowOf(''), SG.AS_EXTRA);
    eq(sg.params().prefixes, { GRCh38_: 'Homo_sapiens.GRCh38', Pf_: 'Pfalciparum3D7', '': 'extra' }, "params: the codes of the genomes' hosted tables");
    ok(!('on_conflict' in sg.params()) && !('genome_column' in sg.params()), 'nothing to replace, no column');
    eq(sg.params().name_column, true, 'name_column sent');
    const mark = toastMark();
    ok(await sg.run(), 'run');
    eq(toastsSince(mark).map((m) => m.text), [`Split genomes · ${fmt(host + tail)} genes in 2 genomes · 2 extra sequences`], 'the toast');
    eq(sg.focus, 'change', 'focus goes to Change');
    ok(dataset.summary.var_columns.includes('gene_id') && dataset.summary.var_columns.includes('gene_genome'), 'the columns');
    const entry = dataset.summary.history.at(-1);
    eq(entry.params.prefixes.GRCh38_, { genome: 'builtin:GRCh38', code: 'Homo_sapiens.GRCh38' }, 'recorded as genome and code');
    eq(entry.params.rows.map((r) => [r.prefix, r.n]), [['GRCh38_', host], ['Pf_', tail], ['', 2]], 'rows');
    eq(entry.params.counts, { 'Homo_sapiens.GRCh38': host, Pfalciparum3D7: tail, extra: 2 }, 'counts');
    eq([entry.params.n_unmapped, entry.params.n_extra, entry.params.duplicates], [0, 2, { n: 0, examples: [] }], 'n_unmapped, n_extra, duplicates');
    eq(steps.historyLabel(entry.step), 'Split genomes', 'History step');
    eq(rowParams(entry.step, entry.params), `2 genomes · ${fmt(host)} + ${fmt(tail)} genes · 2 extra sequences · adds gene_name, GRCh38_ → GRCh38 · ${fmt(host)} genes, Pf_ → 3D7 · ${fmt(tail)} genes, no prefix → extra sequences · 2 genes`, 'History params');
    const parts = rowParamSegments(entry.step, entry.params);
    eq(parts.filter((p) => p.br).length, 3, 'a head line, then a line per row');
    eq(parts.filter((p) => p.mono).map((p) => p.text), ['GRCh38_', 'Pf_', 'no prefix'], 'prefix monospace');
    await columns.ensure('var');
    const by = Object.fromEntries(columns.rows('var').map((r) => [r.name, r.by]));
    eq([by.gene_id, by.gene_genome, by.gene_name], ['Split genomes', 'Split genomes', 'Split genomes'], 'Columns panel: Written by Split genomes');
    eq((await col('gene_name'))[0], 'ENSG90000000000', 'gene_name without the prefix');
    section('the run and History');

    await settle();
    await until(() => gp.held, 'held');
    await until(() => gp.counts?.members, 'counted');
    let h = fields();
    hasnt(h, 'data-sg="offer"', 'the folded line is gone');
    hasnt(h, 'data-sg="table"', 'the section folded away');
    has(text(h), 'split by genome prefix · Change', 'the Genomes heading');
    has(h, 'aria-label="Change the split"', "Change's name");
    eq(gp.blocks.map((b) => [b.tag, b.short, b.nGenes]), [['Homo_sapiens.GRCh38', 'GRCh38', host], ['Pfalciparum3D7', '3D7', tail]], 'a block per genome of gene_genome, in table order');
    const human = block(h, 'builtin:GRCh38');
    const para = block(h, 'builtin:3D7');
    has(text(human), `${fmt(host)} genes · by genome prefix`, 'the count');
    has(text(para), `${fmt(tail)} genes · by genome prefix`, 'the count');
    has(text(para), `${fmt(PF_N)} of ${fmt(tail)} genes matched`, 'a match line in every block');
    has(text(human), 'genes matched', 'a match line in every block (GRCh38)');
    has(human, 'data-gi="set-in-info"', 'no reference: Aligned to Not set · Set in Info');
    has(text(h), '2 extra sequences · skipped', 'the extras');
    has(h, 'title="YFP\ntdTomato"', 'their IDs');
    hasnt(h, 'data-gi="no-genome"', 'no genes in no genome');
    hasnt(h, 'data-gi="multi"', 'never the 2-genomes line');
    eq(gp.matchKey, 'gene_id', 'Match on preset to gene_id');
    await geneLabels.refresh();
    eq([geneLabels.cols.names, geneLabels.cols.alt], ['gene_name', 'gene_id'], '"Names from" preset to gene_name; the search\'s other ID');
    const first = (await runtime.backend.call('var.table', { offset: 0, limit: 1, columns: ['gene_id'] })).rows[0][0];
    eq(geneLabels.short(first), 'ENSG90000000000', 'genes show without the prefix');
    section('blocks after a split');

    // Attach gene info over the split
    eq(gp.reason(), null, 'Run is on');
    await steps.run(key);
    await until(() => !steps.busy, 'attached');
    const runs = dataset.summary.history.filter((e) => /attach/i.test(e.step));
    eq(runs.map((e) => [e.params.genome, e.params.key]), [['Homo_sapiens.GRCh38', 'gene_id'], ['Pfalciparum3D7', 'gene_id']], 'a run per genome, on gene_id');
    eq(runs[1].params.matched, PF_N, 'matched on gene_id');
    await geneLabels.refresh();
    // the fixtures' symbols fill under half the genes (colCounts): the split's names stay
    eq(geneLabels.cols.names, 'gene_name', 'after Attach gene info, sparse symbols: the preset stays');
    eq(runs[1].params.n_extra, 2, 'extras skipped');
    const prov = runs[1].params.provenance;
    eq([prov.n_selected, prov.selected_by, prov.n_extra, 'n_tagged' in prov], [tail, 'tag', 2, false], 'over the split: the genes so tagged, nothing tagged anew');
    has(rowParams(runs[0].step, runs[0].params), `${fmt(host)} tagged`, "History's gene count, from n_selected");
    eq(SG.splitKind(dataset.summary), 'split', 'still the split');
    const tags = await col('gene_genome');
    eq([tags.filter((x) => x === 'Homo_sapiens.GRCh38').length, tags.filter((x) => x === 'Pfalciparum3D7').length, tags.filter((x) => x === 'extra').length], [host, tail, 2], 'gene_genome as the split wrote it');
    const status = await col('gene_id_status');
    eq(status.filter((x, i) => tags[i] === 'Pfalciparum3D7' && x === 'unknown').length, tail - PF_N, 'a gene its release lacks: Unknown');
    await settle();
    hasnt(fields(), 'data-gi="stale"', 'not stale');
    section('Attach gene info after a split');

    // Change, Split again
    sg.toggle();
    eq(sg.focus, 'first', 'Change: focus to the first select');
    await settle();
    let c = fields();
    has(c, 'data-sg="table"', 'Change opens the table');
    eq(sg.table.map((r) => sg.choice(r)), ['builtin:GRCh38', 'builtin:3D7', SG.AS_EXTRA], "that run's choices");
    hasnt(c, 'data-sg="evidence"', 'no evidence on recorded choices');
    has(c, `>${T.again}</button>`, 'Split again');
    has(text(c), T.replaces, 'Replaces the earlier split');
    has(text(c), 'Gene info is attached · rerun Attach gene info after this', 'gene info attached');
    has(row(c, 'none'), `>${T.noGenome}</option>`, 'the earlier extras can go to No genome');
    sg.set(rowOf(''), SG.NO_GENOME);
    eq(sg.params().on_conflict, 'replace', 'replace');
    ok(await sg.run(), 'split again');
    await settle();
    await until(() => gp.held && gp.held.extra.n === 0, 'held again');
    await settle();
    c = fields();
    has(text(c), 'Genomes changed since this run · rerun to update', 'stale');
    ok(c.indexOf('data-gi="stale"') < c.indexOf('gi-genomes'), 'at the top');
    hasnt(c, 'data-gi="extra"', "undone: the earlier split's extras follow the new mapping");
    has(text(c), '2 genes in no genome · skipped', 'no genome');
    eq(dataset.summary.history.at(-1).params.n_extra, 0, 'recorded');
    eq(dataset.summary.history.filter((e) => e.step === 'Split Genomes').length, 2, 'both entries stay');
    section('Change and Split again');
  }

  // ================================================================ no extras, tables not there, a reference
  {
    await open('one');
    sg.toggle();
    await sg.run();
    await settle();
    await until(() => gp.held, 'held');
    const h = fields();
    hasnt(h, 'data-gi="extra"', 'no extras');
    hasnt(h, 'data-gi="no-genome"', 'none unassigned');
    eq(gp.blocks.map((b) => b.short), ['GRCh38'], 'one block');

    // a release not in Files and not there: the match line says so, the count is known
    await open('two', { split: true });
    await settle();
    await until(() => gp.held, 'held');
    filesDown = true;
    gp.set(gp.blocks[0], 'hosted:Ensembl-115_Homo_sapiens.GRCh38');
    await settle();
    has(text(block(fields(), 'builtin:GRCh38')), `Counted at Run · can't reach ${HOST}`, 'tables not there: the match line says so');
    has(text(block(fields(), 'builtin:GRCh38')), 'genes · by genome prefix', 'the count is known');
    filesDown = false;

    // the reference fills Aligned to; a genome it lacks is Not set; its genomes head the table's choices
    await genomeStore.putRefs([{ id: 'reference:split-test', name: 'Human only (made up)', components: [{ genome: 'builtin:GRCh38', annotation: null }], extras: [] }]);
    await open('two', { split: true });
    await dsInfo.save({ reference: 'reference:split-test' });
    await until(() => dsInfo.info.reference === 'reference:split-test', 'reference set');
    await settle();
    await until(() => gp.held, 'held');
    eq(gp.blocks.map((b) => [b.short, b.aligned]), [['GRCh38', ''], ['3D7', '']], 'blocks from gene_genome, not the reference');
    sg.toggle();
    await settle();
    has(row(fields(), 'GRCh38_'), '<optgroup label="Human only (made up)">', "the reference's genomes, listed first");
    sg.cancel();
    section('no extras, tables not there, a reference');
  }

  // ================================================================ a sclab-reads file
  {
    await open('reads');
    await settle();
    await until(() => gp.held, 'held');
    const h = fields();
    hasnt(h, 'data-sg', 'nothing to split');
    hasnt(h, 'data-gi="change-split"', 'no Change');
    hasnt(h, 'split by genome prefix', 'the heading as today');
    has(text(h), 'genes · from the file', 'the count tail');
    has(text(h), '2 extra sequences · skipped', 'extras');
    eq(gp.blocks.map((b) => b.short), ['GRCh38', '3D7'], 'blocks by gene count');
    eq(gp.matchKey, 'gene_id', 'Match on gene_id');
    eq(gp.reason(), null, 'Run is on');
    await steps.run(key);
    await until(() => !steps.busy, 'attached');
    const last = dataset.summary.history.at(-1).params;
    eq([last.genome, last.provenance.selected_by, last.provenance.n_extra], ['Pfalciparum3D7', 'tag', 2], "the file's tags select the genes");
    await settle();
    eq(SG.splitKind(dataset.summary), 'file', 'still the file after a run');
    // the file's extras (gene_extra_flag) stay through a replayed split that replaces its columns
    const replayed = await runtime.backend.call('session.replay', { entries: [{ step: 'Split Genomes', params: { prefixes: { '': 'Homo_sapiens.GRCh38' }, on_conflict: 'replace' } }] });
    const after = replayed.history.at(-1).params;
    eq([after.n_extra, after.counts.extra], [2, 2], "the file's extras keep their tag");
    section('sclab-reads');
  }

  // ================================================================ the file's own gene_id, no gene_genome
  {
    const line = "Replaces the file's gene_id column";
    for (const kind of ['two', 'reads']) {
      await open(kind);
      sg.toggle();
      hasnt(fields(), 'data-sg="replaces-gene-id"', `${kind}: not said`);
    }
    await open('two', { split: true });
    sg.toggle();
    await settle();
    hasnt(fields(), 'data-sg="replaces-gene-id"', 'after a split: not said');
    has(text(fields()), 'Replaces the earlier split', 'that line instead');

    await open('ownid');
    hasnt(fields(), 'data-sg="replaces-gene-id"', 'folded: nothing');
    sg.toggle();
    const h = fields();
    has(text(h), line, 'said');
    ok(/class="sub warn[^"]*" role="status" data-sg="replaces-gene-id"/.test(h), 'amber, announced');
    ok(h.indexOf('</table>') < h.indexOf('data-sg="replaces-gene-id"') && h.indexOf('data-sg="replaces-gene-id"') < h.indexOf('data-sg="split"'), 'under the table, above the buttons');
    eq(sg.params().on_conflict, 'replace', 'on_conflict: replace');
    ok(await sg.run(), 'run anyway');
    await settle();
    eq([dataset.summary.history.at(-1).params.on_conflict, (await col('gene_id'))[0]], ['replace', 'ENSG90000000000'], 'sent, and the column replaced');
    section("the file's own gene_id");
  }

  // ================================================================ everything extra: no blocks, Change stays
  {
    await open('one');
    sg.toggle();
    sg.set(rowOf('Hs-'), SG.AS_EXTRA);
    await sg.run();
    await settle();
    await until(() => gp.held, 'held');
    await settle();
    eq(gp.blocks, [], 'no genome: no block');
    const h = fields();
    has(h, 'data-gi="change-split"', 'Change stays');
    has(text(h), `${fmt(dataset.summary.n_vars)} extra sequences · skipped`, 'all extra');
    sg.toggle();
    eq(sg.choice(rowOf('Hs-')), SG.AS_EXTRA, 'the recorded choice');
    has(row(fields(), 'Hs-'), `>${T.extra}</option>`, 'listed, though the row has a proposed genome');
    sg.set(rowOf('Hs-'), 'builtin:GRCh38');
    ok(await sg.run(), 'split again');
    await settle();
    await until(() => gp.held && gp.held.extra.n === 0, 'held again');
    await settle();
    eq([gp.blocks.map((b) => b.short), (await col('gene_id'))[0]], [['GRCh38'], 'ENSG90000000000'], 'Extra sequences undone: in the genome again');
    hasnt(fields(), 'data-gi="extra"', 'no extras line');
    section('all extra sequences');
  }

  // ================================================================ gene lists matched on gene_id, and the switches off
  {
    const EN = 'enrichment';
    const ids = () => ['ENSG90000000000', 'PF3D7_0100000', 'NOPE1'];
    const paste = async (genes = ids()) => {
      enrichUi.setPaste(EN, genes.join('\n'));
      await until(() => enrichUi.of(EN).found, 'matched');
      return enrichUi.of(EN).found;
    };
    const clear = async () => {
      enrichUi.setPaste(EN, '');
      await until(() => !enrichUi.of(EN).found, 'cleared');
    };
    const panel = () => text(clean(render(EnrichmentFields, { props: { key: EN, panel: steps.panels[EN], values: steps.values[EN] ?? {}, locked: false } }).body));

    await open('two');
    steps.pick(EN);
    await until(() => steps.panels[EN], 'enrichment panel');
    enrichUi.reset();
    eq(await paste(), { found: 0, n: 3, key: null }, "not split: the dataset's IDs");
    enrichUi.setFrom(EN, 'lists');
    has(panel(), '0 of 3 genes found', 'found line');
    hasnt(panel(), 'matched on', 'no tail');
    sg.toggle();
    ok(await sg.run(), 'split');
    // the panel's effect (SSR has none): counted again after the split
    await enrichUi.rematch(EN);
    eq(enrichUi.of(EN).found, { found: 2, n: 3, key: 'gene_id' }, 'split: matched on gene_id, counted again');
    has(panel(), '2 of 3 genes found · matched on gene_id', 'the tail');
    const match = await runtime.backend.call('gene_sets.match', { genes: ids() });
    eq(match.matched.map((x) => x.split('_')[0]), ['GRCh38', 'Pf'], 'the names matched are still the var_names');
    ok(!('key' in (await runtime.backend.call('gene_sets.match', { genes: ['AAA1'], var_names: ['AAA1'] }))), "a gene table's names: no key");

    // the steps record the column they matched on
    const sum = await runtime.backend.call('step.run', { step: 'gene_set_scores', params: { sets: [{ id: 'gene_set:Syn', name: 'Syn', kind: 'qc', component: null, genes: ids(), source: { kind: 'custom' } }] } });
    eq([sum.entry.params.gene_key, sum.entry.params.n_listed, sum.entry.params.n_matched], ['gene_id', 3, 2], 'gene_key recorded, with the counts');
    has(rowParams(sum.entry.step, sum.entry.params), 'gene_key=gene_id', 'History: the column');
    hasnt(rowParams(sum.entry.step, sum.entry.params), 'n_matched', 'History: not the counts');
    await clear();

    SG.SPLIT_OPTIONS.setsByGeneId = false;
    eq(await paste(), { found: 0, n: 3, key: null }, "off: the dataset's IDs");
    SG.SPLIT_OPTIONS.setsByGeneId = true;
    await clear();

    SG.SPLIT_OPTIONS.nameColumn = false;
    await open('two');
    sg.toggle();
    has(text(fields()), 'Adds gene_id, gene_genome ·', 'name column off: not listed');
    ok(!('name_column' in sg.params()), 'not sent');
    await sg.run();
    ok(!dataset.summary.var_columns.includes('gene_name'), 'not written');
    SG.SPLIT_OPTIONS.nameColumn = true;

    SG.SPLIT_OPTIONS.lackingGene = 'no_genome';
    await open('two', { split: true });
    await settle();
    await until(() => gp.held && gp.counts?.members, 'counted');
    await settle();
    const lacking = gp.blocks.reduce((k, b) => k + b.nGenes, 0) - gp.counts.members.blocks.reduce((k, b) => k + b.n_genes, 0);
    ok(lacking > 0, 'some genes lack');
    has(text(fields()), `${fmt(lacking)} genes in no genome · skipped`, 'no_genome: counted with the genes in no genome');
    SG.SPLIT_OPTIONS.lackingGene = 'unknown';
    await settle();
    hasnt(fields(), 'data-gi="no-genome"', 'unknown: not');
    section('gene lists on gene_id, switches');
  }

  // ================================================================ gene_id from a prefixed column (sclab dev122)
  {
    await open('tenx');
    sg.toggle();
    await until(() => sg.idSource, 'preview');
    eq(sg.idSource, { column: 'gene_ids', fallback: 3 }, 'what the run would do');
    has(text(fields()), 'Adds gene_id, gene_genome, gene_name · IDs from gene_ids · 3 IDs from gene names · the dataset', 'under the table');
    ok(!('id_column' in sg.params()), "not sent: sclab's auto");
    ok(await sg.run(), 'split');
    const entry = JSON.parse(JSON.stringify(dataset.summary.history.at(-1)));
    eq([entry.params.id_column, entry.params.n_id_fallback, entry.params.name_source], ['gene_ids', 3, null], 'recorded');
    ok(SG.historyLines(genomeStore.reg, SG.splitRecord(entry.params))[0].text.endsWith(' · adds gene_name · IDs from gene_ids · 3 IDs from gene names'), 'History head');
    eq([(await col('gene_id'))[3], (await col('gene_name'))[3]], ['ENSG90000000003', 'SYN3'], 'the ID and the name, both without the prefix');
    eq((await col('gene_id'))[0], 'SYN0', 'no usable ID: from the name');
    eq(SG.splitRecord({ id_column: null, n_id_fallback: 0 }).ids, null, 'from var_names: no fragment');
    eq(SG.splitRecord({ id_column: 'auto' }).ids, null, 'a parameter not run yet: no fragment');
    eq(SG.SPLIT_TEXT.adds(['gene_id'], { column: 'gene_ids', fallback: 0 }), "Adds gene_id · IDs from gene_ids · the dataset's gene IDs stay as they are", 'no fallback: no count');

    // an entry recorded before id_column replays on var_names
    const { id_column: _c, n_id_fallback: _n, name_source: _s, ...old } = entry.params;
    await open('tenx');
    const sum = await runtime.backend.call('session.replay', { entries: [{ ...entry, params: old }] });
    eq(sum.history.at(-1).params.id_column, null, 'old entry: var_names');
    eq((await col('gene_id'))[3], 'SYN3', 'gene_id from the name');

    // names as ids, the prefixed names in gene_symbols: gene_name from them
    const v = { index: ['GRCh38_ENSG90000000001', 'Pf_PF3D7_0100000'], cols: [{ name: 'gene_symbols', kind: 'text', dtype: 'object', values: ['GRCh38_SYN1', 'Pf_SYN2'] }] };
    const run = splitRun(v, { prefixes: { GRCh38_: 'Homo_sapiens.GRCh38', Pf_: 'Pfalciparum3D7' }, name_column: true }, PRESETS);
    eq([run.id_column, run.name_source, run.added, v.cols.find((c) => c.name === 'gene_name').values], [null, 'gene_symbols', ['gene_id', 'gene_genome', 'gene_name'], ['SYN1', 'SYN2']], 'name_source');
    section('ids from a prefixed column');
  }

  // ================================================================ replay
  {
    await open('two');
    sg.toggle();
    sg.set(rowOf(''), SG.AS_EXTRA);
    await sg.run();
    const entry = JSON.parse(JSON.stringify(dataset.summary.history.at(-1)));
    await open('two');
    ok(!dataset.summary.var_columns.includes('gene_genome'), 'reopened: not split');
    const call = runtime.backend.call.bind(runtime.backend);
    let detected = 0;
    runtime.backend.call = (m, ...a) => ((m === 'genomes.detect_prefixes' && detected++, call(m, ...a)));
    const sum = await runtime.backend.call('session.replay', { entries: [entry] });
    runtime.backend.call = call;
    eq(detected, 0, 'replay detects nothing again');
    ok(sum.var_columns.includes('gene_id') && sum.var_columns.includes('gene_genome'), 'replay writes the columns');
    const again = sum.history.at(-1);
    eq(again.params.prefixes, entry.params.prefixes, 'the recorded rows, as they are');
    eq(again.params.counts, entry.params.counts, 'the same genes');
    // a recorded prefix no ID has now: a row of 0 genes, not a stop
    const other = await runtime.backend.call('session.replay', { entries: [{ step: 'Split Genomes', params: { prefixes: { nope_: 'builtin:3D7' }, on_conflict: 'replace' } }] });
    eq(other.history.at(-1).params.rows.map((r) => [r.prefix, r.n]), [['nope_', 0]], '0 genes, not a stop');
    section('replay');
  }

  // ================================================================ a dataset tagged by an earlier version's run
  {
    setMockGeneLayout(false);
    await open(null);
    const code = gp.blocks[0]?.tag;
    const human = PRESETS.genomes.find((x) => x.id === 'builtin:GRCh38');
    await dsInfo.save({ reference: 'reference:split-test' });
    await settle();
    eq(gp.blocks.map((b) => b.tag), [genomeCodes(human)[0]], `a run's genome=: the hosted tables' code (was ${code})`);
    dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, { step: 'Attach Gene Info', status: 'success', params: { genome: 'HsapiensGRCh38', provenance: { genome: 'HsapiensGRCh38', n_tagged: 3 } } }] };
    eq(gp.blocks.map((b) => b.tag), ['HsapiensGRCh38'], 'an earlier run tagged the genes in the compact spelling: kept');
    section('earlier tags');
  }

  // ================================================================ Add genome… added: the choice, and focus back
  {
    await open('two');
    sg.toggle();
    sg.set(rowOf('Pf_'), SG.ADD_GENOME);
    eq(genomeForm.submit(), false, 'Enter with no name: nothing');
    genomeForm.draft.name = 'MockAsm2';
    eq(genomeForm.submit(), true, 'Enter in Name, valid: Add');
    await until(() => !genomeForm.draft && !genomeForm.busy, 'added');
    ok(!genomeForm.draft, 'added: the dialog closes');
    await settle();
    ok(sg.choice(rowOf('Pf_')) !== 'builtin:3D7', 'the new genome is chosen');
    has(row(fields(), 'Pf_'), '>MockAsm2</option>', 'and listed');
    eq(sg.returnTo, 'Pf_', 'focus goes back to its select');
    // the component (no DOM here): arms on those keys, focuses the returned row's select and Change's first
    const src = readFileSync(join(root, 'src/lib/ui/workspace/SplitGenomes.svelte'), 'utf8');
    ok(/onkeydown=\{\(e\) => \{\s*if \(opensSelect\(e\.key\)/.test(src), 'a select arms only on the keys that open it');
    ok(/select\(sg\.returnTo\)\?\.focus\(\)/.test(src) && /sg\.focus === 'first'/.test(src), 'focus moves');
    ok(/data-sg="add-genome" onclick=\{\(\) => ui\.goto\('genomes'\)\}/.test(src), "the note's Add genome… opens the Genomes page");
    // no bar before Change: its span is not clipped, and a pointer's click draws no ring
    ok(/onclick=\{split\}/.test(src) && (src.match(/sg\.quiet = e\.detail > 0/g) ?? []).length === 2, 'Split and Cancel say how they were clicked');
    const panel = readFileSync(join(root, 'src/lib/ui/workspace/GeneInfoFields.svelte'), 'utf8');
    ok(/\.from\.whole \{\s*overflow: visible;/.test(panel) && /quiet = sg\.quiet;\s*change\.focus\(\)/.test(panel), 'the ring: whole, or none');
    const dialog = readFileSync(join(root, 'src/lib/ui/genomes/GenomeFormDialog.svelte'), 'utf8');
    ok(/e\.key === 'Enter'[^\n]*e\.target\.name === 'genome-name'\) \{\s*if \(genomeForm\.submit\(\)\)/.test(dialog), 'the dialog submits on Enter in Name');
    section('focus');
  }
} finally {
  srv.close();
}

console.log(`${n} checks ok`);
process.exit(0);
