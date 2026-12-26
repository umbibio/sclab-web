// The gene label rules (src/lib/state/geneLabels.ts; docs/contracts/gene-names.md), in node: whether var_names are ids
// (the classifier), which columns give names and descriptions (auto-detect, the saved choice, both layouts), the search
// ranking (id, then symbol, then other id, then description; prefix before contains; every gene; the matched part),
// the display (short text, uniqueness, mono, tooltip, History) and the CSV columns. A 60,000-gene search stays fast.
//
//   node scripts/test-gene-labels.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-labels-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/state/geneLabels.ts'), formats: ['es'], fileName: 'labels' } },
});
const L = await import(pathToFileURL(join(out, 'labels.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};

// ---------------------------------------------------------------- the classifier
eq(
  ['ENSG00000198851', 'ENSMUSG00000002111', '7157', 'FBgn0000490', 'WBGene00000001', 'AT1G01010', 'YAL001C', 'NM_000546', 'XR_001', 'TGME49_233460', 'PF3D7_0102200.1', 'CD3E', 'Gm12345', 'MT-CO1', 'LOC100'].map(L.idPattern),
  ['ensembl', 'ensembl', 'numeric', 'flybase', 'wormbase', 'agi', 'yeast', 'refseq', 'refseq', 'locus', 'locus', '', '', '', ''],
  'id patterns: Ensembl, numeric, FlyBase, WormBase, AGI, yeast, RefSeq, locus tags; else a symbol',
);
eq(L.geneIdKind(['TGME49_233460', 'TGME49_200010', 'SAG1']), { kind: 'id', share: 2 / 3, pattern: 'locus' }, 'locus tags: ids (not symbols, as sclab\'s _id_kind says)');
eq(L.geneIdKind(['ENSG00000198851', 'ENSG00000167286', 'CD3E']).kind, 'ensembl', 'mostly Ensembl: ensembl');
eq(L.geneIdKind(['CD3E', 'CD8A', 'ENSG00000167286']), { kind: 'symbol', share: 2 / 3, pattern: null }, 'mostly symbols: symbol');
eq(L.geneIdKind(['CD3E', 'ENSG00000167286']).kind, 'mixed', 'a tie: mixed');
eq(L.geneIdKind(['ENSG00000198851', '7157', '7158']), { kind: 'id', share: 1, pattern: 'numeric' }, 'ids of several patterns: id, the most common pattern');
eq(L.geneIdKind([]).kind, 'symbol', 'no genes: symbol');

// ---------------------------------------------------------------- which columns
const st = (name, filled = 1, differs = 1) => ({ name, filled, differs });
eq(L.pickLabelCols('id', [st('gene_name'), st('symbol'), st('description'), st('product')]), { names: 'symbol', descs: 'description', alt: null }, 'ids: names and descriptions in the listed order');
eq(L.pickLabelCols('id', [st('symbol', 0.4), st('gene_name', 0.9, 0.3), st('feature_name', 0.9, 0.8)]).names, 'feature_name', 'a column counts only when most values are filled and differ from the ids');
eq(L.pickLabelCols('symbol', [st('gene_ids'), st('gene_name', 1, 0)]), { names: null, descs: null, alt: 'gene_ids' }, 'symbols (10x): no names column, the gene_ids column as the other id');
eq(L.pickLabelCols('symbol', [st('symbol'), st('description')]), { names: null, descs: 'description', alt: null }, 'symbols: names never auto-detected, descriptions are');
eq(L.pickLabelCols('id', [st('gene_ids', 1, 0), st('gene_symbols')]), { names: 'gene_symbols', descs: null, alt: null }, 'scanpy var_names=gene_ids: gene_symbols names them');
eq(L.pickLabelCols('mixed', [st('symbol')]).names, 'symbol', 'mixed: look for names');
eq(L.pickLabelCols('id', [st('symbol'), st('description')], { names: null, descs: null }), { names: null, descs: null, alt: null }, 'saved "None (use IDs)" for both');
eq(L.pickLabelCols('id', [st('symbol'), st('alias', 0.2)], { names: 'alias' }), { names: 'alias', descs: null, alt: null }, 'saved column wins over detection, even a sparse one');
eq(L.pickLabelCols('id', [st('symbol')], { names: 'gone' }).names, 'symbol', 'a saved column no longer there: auto-detect');
eq(L.pickLabelCols('symbol', [st('symbol')], { names: 'symbol' }), { names: 'symbol', descs: null, alt: null }, 'symbols with a saved names column: no other id');

// ---------------------------------------------------------------- the index and the search
const v = {
  ids: ['TGME49_233460', 'TGME49_270250', 'TGME49_200001', 'TGME49_291890', 'TGME49_SAG9'],
  names: ['SAG1', 'GRA1', null, 'SAG1', 'XSAG'],
  alt: null,
  descriptions: { codes: [0, 1, 2, 0, -1], values: ['surface antigen 1', 'dense granule protein', 'hypothetical SAG-like protein'] },
};
const ix = new L.LabelIndex(v);
eq(ix.label('TGME49_233460'), { id: 'TGME49_233460', symbol: 'SAG1', description: 'surface antigen 1' }, 'a label: id, symbol, description');
eq(ix.label('TGME49_200001'), { id: 'TGME49_200001', description: 'hypothetical SAG-like protein' }, 'no symbol: none');
eq(ix.label('nope'), { id: 'nope' }, 'an unknown gene: its id');
eq([ix.dup('SAG1'), ix.dup('GRA1'), ix.dup(undefined)], [true, false, false], 'a symbol two genes share is not unique');
const hits = (q, rows = ix) => (rows.search ? rows.search(q, 8) : L.gsRankLabels(q, rows, 8)).map((h) => [h.id, h.field, h.at]);
eq(hits('sag'), [['TGME49_SAG9', 'id', 7], ['TGME49_233460', 'symbol', 0], ['TGME49_291890', 'symbol', 0], ['TGME49_200001', 'desc', 13]], 'id first, then symbol prefix, then (symbol contains: XSAG is an id hit) description');
eq(hits('2702'), [['TGME49_270250', 'id', 7]], 'the id from 1 character on (no 4-character minimum)');
eq(hits('granule'), [['TGME49_270250', 'desc', 6]], 'a description word');
eq(hits('surface'), [['TGME49_233460', 'desc', 0], ['TGME49_291890', 'desc', 0]], 'description prefix');
eq(hits('  '), [], 'blank: none');
const labels = v.ids.map((id) => ix.label(id));
eq(hits('sag', labels), hits('sag'), 'gsRankLabels over labels ranks as the index');
eq(L.gsRankLabels('E', Array.from({ length: 20 }, (_, i) => ({ id: `E${i}` })), 8).length, 8, '8 at most');
eq(L.gsRankLabels('cd3', [{ id: 'XCD3' }, { id: 'CD3E', altId: 'ENSG00000198851' }, { id: 'GNLY', altId: 'ENSG0000CD3X' }, { id: 'CD3D' }], 8).map((h) => h.id), ['CD3E', 'CD3D', 'XCD3', 'GNLY'], '10x: var_name prefix, contains, then the other id');
eq(L.hitParts('surface antigen 1', { at: 8, len: 3 }), ['surface ', 'ant', 'igen 1'], 'the matched part');
eq(L.hitParts('SAG1', { at: -1, len: 0 }), ['SAG1', '', ''], 'no match: plain');

// ---------------------------------------------------------------- display
const sag = ix.label('TGME49_233460');
const gra = ix.label('TGME49_270250');
const bare = ix.label('TGME49_200001');
eq([L.geneShort(gra), L.geneShort(sag, ix.dup(sag.symbol)), L.geneShort(bare)], ['GRA1', 'SAG1 · TGME49_233460', 'TGME49_200001'], 'short: the symbol; "SAG1 · id" when not unique; the id when none');
eq([L.geneMono(gra), L.geneMono(bare)], [false, true], 'mono: only an id');
eq(L.geneTip(sag), 'SAG1 · TGME49_233460\nsurface antigen 1', 'tooltip: "SAG1 · id", the description on a second line');
eq(L.geneTip({ id: 'CD3E', altId: 'ENSG00000198851' }), 'CD3E · ENSG00000198851', 'tooltip (10x): the var_name and its other id');
eq([L.geneHistory(sag), L.geneHistory(bare)], ['SAG1 (TGME49_233460)', 'TGME49_200001'], 'History: "SAG1 (id)"');
eq(L.geneRows(sag), { main: 'SAG1', mainMono: false, sub: 'TGME49_233460', desc: 'surface antigen 1' }, 'dropdown: symbol, then the id, the description below');
eq(L.geneRows({ id: 'TGME49_1' }), { main: 'TGME49_1', mainMono: true, sub: '', desc: '' }, 'dropdown without symbol nor description: the id in mono, one line');
eq([L.geneCsvCols(true), L.geneCsvCols(false)], [['gene_id', 'symbol', 'description'], ['gene_id', 'symbol']], 'CSV: gene_id and symbol, description when there is one');
eq([L.geneCsvVals(sag, true, false), L.geneCsvVals({ id: 'CD3E', altId: 'ENSG1' }, false, true), L.geneCsvVals(bare, false, false)], [['TGME49_233460', 'SAG1', 'surface antigen 1'], ['ENSG1', 'CD3E'], ['TGME49_200001', '']], 'CSV values in both layouts');

// ---------------------------------------------------------------- a Make gene table description attached (gene descriptions in gene tables)
{
  // var["description"] as Attach gene info writes it from a Make gene table TSV: blank where the table had none
  eq(L.pickLabelCols('id', [st('Name'), st('description', 0.76, 0.76)]).descs, 'description', 'the saved name: auto-detect finds it (over half filled)');
  eq(L.pickLabelCols('id', [st('description', 0.3, 0.3)]).descs, null, 'under half filled: not auto-detected (gene-names unchanged)');
  const dx = new L.LabelIndex({ ids: ['XYZ_1', 'XYZ_2'], names: ['abcA', 'abcB'], alt: null, descriptions: { codes: [0, -1], values: ['kinase A'] } });
  const [d1, d2] = [dx.label('XYZ_1'), dx.label('XYZ_2')];
  eq([L.geneTip(d1), L.geneTip(d2)], ['abcA · XYZ_1\nkinase A', 'abcB · XYZ_2'], 'tooltip: the description line; none: the line dropped');
  eq([L.geneRows(d1).desc, L.geneRows(d2).desc], ['kinase A', ''], 'search rows: line 2; none: one line');
  eq(L.geneCsvVals(d2, true, false), ['XYZ_2', 'abcB', ''], 'CSV: an empty cell, no "No description"');
}

// ---------------------------------------------------------------- 60,000 genes
{
  const N = 60000;
  const big = {
    ids: Array.from({ length: N }, (_, i) => `ENSG${String(i).padStart(11, '0')}`),
    names: Array.from({ length: N }, (_, i) => `G${i}`),
    alt: null,
    descriptions: { codes: Array.from({ length: N }, (_, i) => i % 500), values: Array.from({ length: 500 }, (_, k) => `protein family ${k} member`) },
  };
  let t = performance.now();
  const bx = new L.LabelIndex(big);
  bx.search('x', 8);
  const built = performance.now() - t;
  t = performance.now();
  for (const q of ['g1', 'family 49', 'zzz', 'ENSG000000', 'member']) bx.search(q, 8);
  const per = (performance.now() - t) / 5;
  eq(bx.search('family 499', 8).length, 8, '60,000 genes: a description search');
  eq(built < 500 && per < 50, true, `60,000 genes: index ${built.toFixed(0)} ms, a search ${per.toFixed(1)} ms`);
}

console.log(`\n${n} checks passed`);
