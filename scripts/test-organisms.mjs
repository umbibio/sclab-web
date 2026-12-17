// The organism guess and tag rules (src/lib/organisms.ts), pure, in node (type stripping; synthetic gene lists only):
// gene ID prefixes per organism, genome prefixes (barnyard), mixed lists, thresholds, symbol case as a weak hint,
// GTF/GFF headers, tables (an ID column anywhere, a gene-named column's symbols), .gmt, compressed and other files;
// the tag text and tooltip, effective tags, the filter, the header label, the menu's list, the mismatch line.
//
//   node scripts/test-organisms.mjs
import * as O from '../src/lib/organisms.ts';

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ids = (prefix, k, digits = 11) => Array.from({ length: k }, (_, i) => `${prefix}${String(1000 + i).padStart(digits, '0')}`);
const orgs = (g) => g?.organisms ?? null;

// ---------------------------------------------------------------- gene ID prefixes
eq(orgs(O.guessFromIds(ids('ENSG', 50))), ['human'], 'ENSG: human');
eq(O.guessFromIds(ids('ENSMUSG', 50)).from, 'ENSMUSG gene IDs', 'the source names the prefix');
eq(orgs(O.guessFromIds(ids('ENSRNOG', 30))), ['rat'], 'ENSRNOG: rat');
eq(orgs(O.guessFromIds(ids('ENSDARG', 30))), ['zebrafish'], 'ENSDARG: zebrafish');
eq(orgs(O.guessFromIds(ids('FBgn', 30, 7))), ['fly'], 'FBgn: fly');
eq(orgs(O.guessFromIds(ids('WBGene', 30, 8))), ['worm'], 'WBGene: worm');
eq(orgs(O.guessFromIds(['YAL001C', 'YBR002W', 'YCL003W-A', 'YDR004C', 'YER005W'])), ['yeast'], 'yeast systematic names');
eq(orgs(O.guessFromIds(ids('ENSG', 20).map((x) => `${x}.12`))), ['human'], 'versioned ids');
eq(orgs(O.guessFromIds(['ENSGALG00000000001', 'ENSGALG00000000002', 'ENSGALG00000000003'])), ['chicken'], 'more than the presets: chicken');
// a barnyard: both, the larger first, both prefixes named
const barn = O.guessFromIds([...ids('ENSG', 60), ...ids('ENSMUSG', 40)]);
eq([barn.organisms, barn.from], [['human', 'mouse'], 'ENSG and ENSMUSG gene IDs'], 'human + mouse');
// genome prefixes name the organism on their own
const gp = O.guessFromIds(['GRCh38_CD3E', 'GRCh38_MS4A1', 'GRCh38_LYZ', 'mm10___Cd3e', 'mm10___Ms4a1', 'mm10___Lyz2']);
eq([gp.organisms, gp.from], [['human', 'mouse'], 'GRCh38 genes and mm10 genes'], 'genome prefixes');
// thresholds: a few ids in a big list say nothing; a stray other id doesn't add an organism
eq(O.guessFromIds([...ids('ENSG', 2), ...Array.from({ length: 50 }, (_, i) => `cell${i}`)]), null, 'under 20% matched: nothing');
eq(orgs(O.guessFromIds([...ids('ENSG', 80), ...ids('ENSMUSG', 2)])), ['human'], 'a stray other id is ignored');
eq(O.guessFromIds([]), null, 'nothing: null');

// genomes, where the evidence names one
eq(O.guessFromIds(['TGME49_200010', 'TGME49_200020', 'TGME49_200030']), { organisms: ['toxoplasma'], from: 'TGME49 gene IDs', genome: 'ME49' }, 'ToxoDB ME49');
eq(O.guessFromIds(['TGGT1_200010', 'TGGT1_200020', 'TGGT1_200030']).genome, 'GT1', 'ToxoDB GT1: another strain');
eq(gp.genome, 'GRCh38', 'genome prefixes: the leading genome');
eq(O.guessFromIds(ids('ENSG', 5)).genome, undefined, 'an ENSG id names no assembly');
eq(O.guessGenomeColumn(['GRCh38', 'GRCh38', 'mm10']), { organisms: ['human', 'mouse'], from: 'the genome column', genome: 'GRCh38' }, "10x var 'genome' column");
eq(O.guessGenomeColumn(['', 'x']), null, 'an unknown genome column: nothing');

// ---------------------------------------------------------------- symbol case (weak)
const human = ['CD3E', 'MS4A1', 'LYZ', 'NKG7', 'GNLY', 'CD14', 'FCGR3A', 'MT-CO1', 'IL7R', 'CCR7', 'S100A8', 'S100A9', 'CST3', 'PPBP', 'HLA-DRA', 'CD79A', 'CD8A', 'GZMB', 'FCER1A', 'LST1', 'AIF1'];
const mouse = human.map((g) => (g.startsWith('MT-') ? `mt-${g[3]}${g.slice(4).toLowerCase()}` : g[0] + g.slice(1).toLowerCase()));
eq(O.guessFromSymbols(human), { organisms: ['human'], from: 'gene symbol case', weak: true }, 'ALL CAPS: human (weak)');
eq(O.guessFromSymbols(mouse), { organisms: ['mouse'], from: 'gene symbol case', weak: true }, 'Capitalized: mouse (weak), mt-Co1 counts');
eq(O.guessFromSymbols(human.slice(0, 10)), null, 'under 20 symbols: nothing');
eq(O.guessFromSymbols([...human.slice(0, 11), ...mouse.slice(0, 10)]), null, 'mixed case: nothing');
eq(orgs(O.guessGenes([...ids('ENSMUSG', 30)])), ['mouse'], 'guessGenes: ids first');
eq(orgs(O.guessGenes(human)), ['human'], 'guessGenes: then symbol case');

// ---------------------------------------------------------------- files
const gtfHead = ['#!genome-build GRCm39', '#!genome-version GRCm39', '#!genome-date 2020-06', '1\tensembl\tgene\t3143476\t3144545\t.\t+\t.\tgene_id "ENSMUSG00000102693";'].join('\n');
eq(O.guessFile('Mus_musculus.GRCm39.110.gtf', gtfHead), { organisms: ['mouse'], from: 'the GTF header', genome: 'GRCm39' }, 'a GTF header: organism and genome');
eq(O.guessFile('genes.gff3', '##gff-version 3\n##species https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=9606\n'), { organisms: ['human'], from: 'the GFF header' }, 'a GFF ##species line');
const gtfNoHead = Array.from({ length: 10 }, (_, i) => `1\tx\tgene\t1\t2\t.\t+\t.\tgene_id "ENSDARG0000000${1000 + i}"; gene_name "g${i}";`).join('\n');
eq(orgs(O.guessFile('anno.gtf', gtfNoHead)), ['zebrafish'], 'a GTF without a header: its gene_ids');
const csv = ['gene_id,cell_type,score', ...ids('ENSMUSG', 20).map((g, i) => `${g},T${i % 3},${i}`)].join('\n');
eq(O.guessFile('markers.csv', csv), { organisms: ['mouse'], from: 'ENSMUSG gene IDs' }, 'a table with an id column');
const tsv = ['cell_type\tgene', ...human.map((g, i) => `T${i % 3}\t${g}`)].join('\n');
eq(O.guessFile('markers.tsv', tsv), { organisms: ['human'], from: 'gene symbol case', weak: true }, 'a table with a gene column: symbol case');
eq(O.guessFile('meta.csv', ['barcode,leiden', ...Array.from({ length: 40 }, (_, i) => `AAAC${i}-1,${i % 4}`)].join('\n')), null, 'a cell table: nothing');
const gmt = ['SET_A\tna\t' + mouse.slice(0, 11).join('\t'), 'SET_B\tna\t' + mouse.slice(10).join('\t')].join('\n');
eq(orgs(O.guessFile('sets.gmt', gmt)), ['mouse'], 'a .gmt: its genes');
eq(O.guessFile('markers.csv.gz', 'binary'), null, 'compressed: nothing read');
eq(O.guessFile('model.pkl', 'x'), null, 'other kinds: nothing');
eq(O.guessFile('markers.csv', ''), null, 'no head: nothing');

// ---------------------------------------------------------------- tags, filter, mismatch
eq([O.tagText([]), O.tagText(['human']), O.tagText(['human', 'mouse']), O.tagText(['human', 'mouse', 'rat'])], ['', 'human', 'human + mouse', 'human +2'], 'tag text');
eq([O.tagTip(['human']), O.tagTip(['human', 'mouse', 'rat'])], ['', 'human, mouse, rat'], 'tag tooltip: the full list when shortened');
eq(O.tagTip(['mouse'], { organisms: ['mouse'], from: 'ENSMUSG gene IDs' }), 'Suggested · from ENSMUSG gene IDs', 'a suggested tag');
eq(O.tagTip(['mouse'], { organisms: ['mouse'], from: 'the GTF header' }), 'Suggested · from the GTF header', 'from the GTF header');
const g = { organisms: ['mouse'], from: 'x' };
eq([O.effectiveTags(undefined, g), O.effectiveTags(['rat'], g), O.effectiveTags([], g), O.effectiveTags(null, null)], [['mouse'], ['rat'], [], []], 'effective tags: confirmed, else the guess; [] saved means none');
eq([O.orgVisible(['mouse'], []), O.orgVisible([], ['human']), O.orgVisible(['mouse'], ['human']), O.orgVisible(['human', 'mouse'], ['mouse', 'rat'])], [true, true, false, true], 'filter: none active, untagged, no match, any match');
eq([O.activeLabel([]), O.activeLabel(['human']), O.activeLabel(['human', 'mouse'])], ['All organisms', 'human', 'human, mouse'], 'header button');
eq(O.menuOrganisms(['mouse', 'chicken', 'axolotl', 'chicken']), ['human', 'mouse', 'rat', 'zebrafish', 'fly', 'worm', 'yeast', 'axolotl', 'chicken'], 'menu: presets then tags in use');
eq([O.cleanTag('  Xenopus   laevis '), O.cleanTag('  ')], ['xenopus laevis', null], 'a typed tag');
eq(O.mismatchLine(['mouse'], ['human']), 'Table is tagged mouse · this dataset looks human', 'mismatch');
eq(O.mismatchLine(['human', 'mouse'], ['human']), '', 'a shared organism: no line');
eq([O.mismatchLine([], ['human']), O.mismatchLine(['mouse'], [])], ['', ''], 'either side unknown: no line');
eq(O.mismatchLine(['mouse', 'rat', 'fly'], ['human', 'zebrafish']), 'Table is tagged mouse +2 · this dataset looks human + zebrafish', 'mismatch with several');
eq(O.ORG_TEXT.datasetLine(['human']), 'Organism: human (guessed)', 'the dataset line');

console.log(`test-organisms: ${n} checks passed`);
