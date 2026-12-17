// The genome guess and tag rules (src/lib/organisms.ts), pure, in node (type stripping; synthetic gene lists only):
// gene ID prefixes (an organism: its most recent preset genome, assumed; a strain prefix: the strain), genome prefixes
// (barnyard), mixed lists, thresholds, symbol case as a weak hint, GTF/GFF headers, the 10x genome column, tables (an ID
// column anywhere, a gene-named column's symbols), .gmt, compressed and other files; organisms of genomes; the tag text
// and tooltip, effective tags, the filter, the header label, the menu's groups; the genes of a step's file and their
// overlap with the dataset, the overlap line; the dataset line.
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
const tags = (g) => O.guessTags(g);

// ---------------------------------------------------------------- presets
eq(O.PRESET_GENOMES, ['GRCh38', 'GRCh37', 'GRCm39', 'GRCm38', 'mRatBN7.2', 'GRCz11', 'BDGP6', 'WBcel235', 'R64'], 'the presets');
eq(O.ORGANISMS, ['human', 'mouse', 'rat', 'zebrafish', 'fly', 'worm', 'yeast'], 'their organisms');
eq([O.latestGenome('human'), O.latestGenome('mouse'), O.latestGenome('chicken')], ['GRCh38', 'GRCm39', null], 'the most recent preset');
eq([O.organismOf('GRCh37'), O.organismOf('mm10'), O.organismOf('GT1'), O.organismOf('hg19'), O.organismOf('XYZ1'), O.organismOf('XYZ1', { XYZ1: 'axolotl' })], ['human', 'mouse', 'toxoplasma', 'human', null, 'axolotl'], 'organisms of genomes');

// ---------------------------------------------------------------- gene ID prefixes
eq(O.guessFromIds(ids('ENSG', 50)), [{ organism: 'human', genome: 'GRCh38', evidence: 'ENSG gene IDs', confidence: 'medium', assumed: true }], 'ENSG: human, GRCh38 assumed');
eq(tags(O.guessFromIds(ids('ENSMUSG', 50))), ['GRCm39'], 'ENSMUSG: GRCm39');
eq(tags(O.guessFromIds(ids('ENSRNOG', 30))), ['mRatBN7.2'], 'ENSRNOG: mRatBN7.2');
eq(tags(O.guessFromIds(ids('ENSDARG', 30))), ['GRCz11'], 'ENSDARG');
eq(tags(O.guessFromIds(ids('FBgn', 30, 7))), ['BDGP6'], 'FBgn');
eq(tags(O.guessFromIds(ids('WBGene', 30, 8))), ['WBcel235'], 'WBGene');
eq(tags(O.guessFromIds(['YAL001C', 'YBR002W', 'YCL003W-A', 'YDR004C', 'YER005W'])), ['R64'], 'yeast systematic names');
eq(tags(O.guessFromIds(ids('ENSG', 20).map((x) => `${x}.12`))), ['GRCh38'], 'versioned ids');
eq(O.guessFromIds(['ENSGALG00000000001', 'ENSGALG00000000002', 'ENSGALG00000000003']), [{ organism: 'chicken', genome: null, evidence: 'ENSGALG gene IDs', confidence: 'medium' }], 'no preset: the organism only, no tag');
const barn = O.guessFromIds([...ids('ENSG', 60), ...ids('ENSMUSG', 40)]);
eq([tags(barn), barn.map((g) => g.evidence)], [['GRCh38', 'GRCm39'], ['ENSG gene IDs', 'ENSMUSG gene IDs']], 'barnyard ids');
const gp = O.guessFromIds(['GRCh38_CD3E', 'GRCh38_MS4A1', 'GRCh38_LYZ', 'mm10___Cd3e', 'mm10___Ms4a1', 'mm10___Lyz2']);
eq(gp.map((g) => [g.organism, g.genome, g.evidence, g.confidence]), [['human', 'GRCh38', 'GRCh38 genes', 'high'], ['mouse', 'mm10', 'mm10 genes', 'high']], 'genome prefixes: as named');
eq(O.guessFromIds([...ids('ENSG', 2), ...Array.from({ length: 50 }, (_, i) => `cell${i}`)]), null, 'under 20% matched: nothing');
eq(tags(O.guessFromIds([...ids('ENSG', 80), ...ids('ENSMUSG', 2)])), ['GRCh38'], 'a stray other id is ignored');
eq(O.guessFromIds([]), null, 'nothing: null');
// strains
eq(O.guessFromIds(['TGME49_200010', 'TGME49_200020', 'TGME49_200030']), [{ organism: 'toxoplasma', genome: 'ME49', evidence: 'TGME49 gene IDs', confidence: 'high' }], 'ToxoDB ME49');
eq(tags(O.guessFromIds(['TGGT1_200010', 'TGGT1_200020', 'TGGT1_200030'])), ['GT1'], 'ToxoDB GT1');
eq(tags(O.guessFromIds(['PF3D7_0100100', 'PF3D7_0100200', 'PF3D7_0100300'])), ['3D7'], 'PlasmoDB 3D7');
eq(
  O.guessGenomeColumn(['GRCh38', 'GRCh38', 'mm10']),
  [
    { organism: 'human', genome: 'GRCh38', evidence: 'the genome column', confidence: 'high' },
    { organism: 'mouse', genome: 'mm10', evidence: 'the genome column', confidence: 'high' },
  ],
  "10x var 'genome': as it is",
);
eq(tags(O.guessGenomeColumn(['', 'myRef'])), ['myRef'], 'an unknown genome value: kept');
eq(O.guessGenomeColumn(['', '']), null, 'an empty column: nothing');

// ---------------------------------------------------------------- symbol case (weak)
const human = ['CD3E', 'MS4A1', 'LYZ', 'NKG7', 'GNLY', 'CD14', 'FCGR3A', 'MT-CO1', 'IL7R', 'CCR7', 'S100A8', 'S100A9', 'CST3', 'PPBP', 'HLA-DRA', 'CD79A', 'CD8A', 'GZMB', 'FCER1A', 'LST1', 'AIF1'];
const mouse = human.map((g) => (g.startsWith('MT-') ? `mt-${g[3]}${g.slice(4).toLowerCase()}` : g[0] + g.slice(1).toLowerCase()));
eq(O.guessFromSymbols(human), [{ organism: 'human', genome: 'GRCh38', evidence: 'gene symbol case', confidence: 'low', assumed: true }], 'ALL CAPS: human (low)');
eq(tags(O.guessFromSymbols(mouse)), ['GRCm39'], 'Capitalized: mouse, mt-Co1 counts');
eq(O.guessFromSymbols(human.slice(0, 10)), null, 'under 20 symbols: nothing');
eq(O.guessFromSymbols([...human.slice(0, 11), ...mouse.slice(0, 10)]), null, 'mixed case: nothing');
eq(tags(O.guessGenes(ids('ENSMUSG', 30))), ['GRCm39'], 'guessGenes: ids first');
eq(tags(O.guessGenes(human)), ['GRCh38'], 'guessGenes: then symbol case');

// ---------------------------------------------------------------- files
const gtfHead = ['#!genome-build GRCm39.p6', '#!genome-version GRCm39', '1\tensembl\tgene\t3143476\t3144545\t.\t+\t.\tgene_id "ENSMUSG00000102693";'].join('\n');
eq(O.guessFile('Mus_musculus.GRCm39.110.gtf', gtfHead), [{ organism: 'mouse', genome: 'GRCm39', evidence: 'the GTF header', confidence: 'high' }], 'a GTF header: the genome');
eq(
  O.guessFile('genes.gff3', '##gff-version 3\n##species https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=9606\n'),
  [{ organism: 'human', genome: 'GRCh38', evidence: 'the GFF header', confidence: 'medium', assumed: true }],
  'a GFF ##species line: the organism, its latest preset',
);
const gtfNoHead = Array.from({ length: 10 }, (_, i) => `1\tx\tgene\t1\t2\t.\t+\t.\tgene_id "ENSDARG0000000${1000 + i}"; gene_name "g${i}";`).join('\n');
eq(tags(O.guessFile('anno.gtf', gtfNoHead)), ['GRCz11'], 'a GTF without a header: its gene_ids');
const csv = ['gene_id,cell_type,score', ...ids('ENSMUSG', 20).map((g, i) => `${g},T${i % 3},${i}`)].join('\n');
eq(tags(O.guessFile('markers.csv', csv)), ['GRCm39'], 'a table with an id column');
const tsv = ['cell_type\tgene', ...human.map((g, i) => `T${i % 3}\t${g}`)].join('\n');
eq(O.guessFile('markers.tsv', tsv)[0].confidence, 'low', 'a table with a gene column: symbol case');
eq(O.guessFile('meta.csv', ['barcode,leiden', ...Array.from({ length: 40 }, (_, i) => `AAAC${i}-1,${i % 4}`)].join('\n')), null, 'a cell table: nothing');
const gmt = ['SET_A\tna\t' + mouse.slice(0, 11).join('\t'), 'SET_B\tna\t' + mouse.slice(10).join('\t')].join('\n');
eq(tags(O.guessFile('sets.gmt', gmt)), ['GRCm39'], 'a .gmt: its genes');
eq(O.guessFile('markers.csv.gz', 'binary'), null, 'compressed: nothing read');
eq(O.guessFile('model.pkl', 'x'), null, 'other kinds: nothing');
eq(O.guessFile('markers.csv', ''), null, 'no head: nothing');

// ---------------------------------------------------------------- tags, filter, menu
eq([O.tagText([]), O.tagText(['GRCh38']), O.tagText(['GRCh38', 'GRCm39']), O.tagText(['GRCh38', 'GRCm39', 'ME49'])], ['', 'GRCh38', 'GRCh38 + GRCm39', 'GRCh38 + GRCm39 +1'], 'tag text: +1 past two');
eq(O.tagText(['ToxoDB-68_TgondiiME49']), 'ToxoDB-68…', 'a long name: about 10 characters');
eq([O.tagTip(['GRCh38']), O.tagTip(['GRCh38', 'GRCm39', 'ME49']), O.tagTip(['ToxoDB-68_TgondiiME49'])], ['', 'GRCh38, GRCm39, ME49', 'ToxoDB-68_TgondiiME49'], 'tooltip: the full names when shortened');
eq(O.tagTip(['GRCh38'], O.guessFromIds(ids('ENSG', 10))), 'Suggested · from ENSG gene IDs · check the assembly', 'an assumed genome');
eq(O.tagTip(['ME49'], O.guessFromIds(['TGME49_1', 'TGME49_2', 'TGME49_3'])), 'Suggested · from TGME49 gene IDs', 'a named strain');
eq(O.tagTip(['GRCm39'], O.guessFile('a.gtf', gtfHead)), 'Suggested · from the GTF header', 'from the GTF header');
const g = O.guessFromIds(ids('ENSMUSG', 5));
eq([O.effectiveTags(undefined, g), O.effectiveTags(['GRCm38'], g), O.effectiveTags([], g), O.effectiveTags(null, null)], [['GRCm39'], ['GRCm38'], [], []], 'effective tags: confirmed, else the guess; [] saved means none');
eq([O.orgVisible(['GRCm39'], []), O.orgVisible([], ['GRCh38']), O.orgVisible(['GRCm39'], ['GRCh38']), O.orgVisible(['GRCh38', 'GRCm39'], ['GRCm39'])], [true, true, false, true], 'filter: none active, untagged, no match, any match');
eq([O.activeLabel([]), O.activeLabel(['GRCh38']), O.activeLabel(['GRCh38', 'GRCm39'])], ['All genomes', 'GRCh38', 'GRCh38, GRCm39'], 'header button');
const menu = O.menuGroups(['GRCm39', 'mm10', 'ME49', 'myRef', 'galGal6'], { galGal6: 'chicken' });
eq(
  menu.map((m) => [m.organism, m.genomes]),
  [
    ['human', ['GRCh38', 'GRCh37']],
    ['mouse', ['GRCm39', 'GRCm38', 'mm10']],
    ['rat', ['mRatBN7.2']],
    ['zebrafish', ['GRCz11']],
    ['fly', ['BDGP6']],
    ['worm', ['WBcel235']],
    ['yeast', ['R64']],
    ['chicken', ['galGal6']],
    ['toxoplasma', ['ME49']],
    ['Other', ['myRef']],
  ],
  'menu: genomes under organisms',
);
eq([O.cleanTag('  GRCh38 '), O.cleanTag('Tg  ME49'), O.cleanTag('  ')], ['GRCh38', 'Tg ME49', null], 'a typed genome: case kept');

// ---------------------------------------------------------------- gene overlap
eq(O.fileGenes('sets.gmt', 'A\tna\tCD3E\tLYZ\nB\tna\tLYZ\tNKG7\n'), ['CD3E', 'LYZ', 'NKG7'], '.gmt genes, unique');
eq(O.fileGenes('markers.csv', 'cluster,gene,score\n0,CD3E,1\n1,LYZ,2\n'), ['CD3E', 'LYZ'], 'a gene-named column');
eq(O.fileGenes('genes.tsv', 'id\tdesc\nENSG00000000003.15\tx\nENSG00000000005\ty\n'), ['ENSG00000000003.15', 'ENSG00000000005'], 'else the first column');
eq(O.fileGenes('list.txt', 'CD3E\nLYZ\nNKG7\n'), ['CD3E', 'LYZ', 'NKG7'], 'a plain list: the first line too');
eq(O.fileGenes('meta.csv', ['barcode,leiden', ...Array.from({ length: 10 }, (_, i) => `AAACCTGAG${'ACGT'[i % 4]}TTG-1,${i}`)].join('\n')), null, 'cell-level (barcodes): no check');
eq(O.fileGenes('model.pkl', 'x'), null, 'another format: no check');
const ds = O.datasetGeneSet(['CD3E', 'LYZ'], ['ENSG00000000003.14']);
eq(O.geneOverlap(['CD3E', 'NKG7', 'ENSG00000000003.15', 'ENSG00000000003'], ds), { matched: 3, total: 4 }, 'overlap: names and ids, versions ignored');
eq(O.overlapLine({ matched: 3, total: 4 }), '', 'fine: no line');
eq(O.overlapLine({ matched: 480, total: 2400 }), '', '20%: no line');
eq(O.overlapLine({ matched: 312, total: 2400 }), 'Only 312 of 2,400 table genes are in this dataset', 'low');
eq(O.overlapLine({ matched: 0, total: 2400 }), "None of the table's genes are in this dataset · check IDs vs symbols", 'none');
eq(O.overlapLine({ matched: 312, total: 2400 }, ['GT1'], ['ME49']), 'Only 312 of 2,400 table genes are in this dataset · table is GT1, dataset looks ME49', 'tags on both sides, dataset guessed');
eq(O.overlapLine({ matched: 312, total: 2400 }, ['GT1'], ['ME49'], false), 'Only 312 of 2,400 table genes are in this dataset · table is GT1, dataset is ME49', 'dataset confirmed');
eq(O.overlapLine({ matched: 312, total: 2400 }, ['GT1'], []), 'Only 312 of 2,400 table genes are in this dataset', 'one side untagged: no tags part');
eq(O.overlapLine({ matched: 0, total: 0 }), '', 'nothing to compare');
eq([O.ORG_TEXT.datasetLine(['GRCh38']), O.ORG_TEXT.datasetLine(['hg19', 'mm10'])], ['Genome: GRCh38 (guessed)', 'Genomes: hg19, mm10'], 'the dataset line');

console.log(`test-organisms: ${n} checks passed`);
