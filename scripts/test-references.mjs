// The reference library's rules (src/lib/references.ts; docs/contracts/genomes.md, "Reference library"), pure, in node
// (type stripping; synthetic entries only): the stored shapes (references in the registry document: read, merged,
// newer wins, tombstones, for sclab; gene sets read back), labels and summaries, the JS fallback of load()'s reference
// checks (a genome twice, an extra gene id twice, an extra id equal to a genome id), the unassigned line, the gene check
// (sclab's unmatched, "X*" prefix rules expanded), FASTA names, the registry's migration (v1 and v2), Export / Import
// with duplicates (into the registry's references); and the mock backend's mirrors of sclab (mockGeneSets.ts:
// validate, parse_gene_list, match, gtf_gene_ids, assign_summary, read_obo + read_gaf + go_collections; gene ids without
// an id prefix as sclab dev98, a gene table's columns picked as dev99: geneIds.ts).
//
//   node scripts/test-references.mjs
import * as M from '../src/lib/backend/mockGeneSets.ts';
import * as GI from '../src/lib/backend/mockGeneInfo.ts';
import * as G from '../src/lib/genomes.ts';
import * as I from '../src/lib/geneIds.ts';
import * as O from '../src/lib/organisms.ts';
import * as R from '../src/lib/references.ts';

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const T = R.REF_TEXT;
const doc = (parts = {}) => ({ ...G.emptyDoc(), ...parts });

// ---------------------------------------------------------------- shapes
eq(R.readReference({ id: 'reference:x', name: 'X', components: [{ genome: 'builtin:GRCh38', annotation: null }], extras: [{ id: 'extra:GFP' }] }).extras, [{ id: 'extra:GFP', name: null, flag: null, genes: [] }], 'an extra may leave out name, flag, genes: null, null, []');
eq([R.readReference({ id: 'reference:x', name: 'X' }), R.readReference({ name: 'X', components: [] })], [null, null], 'no components or no id: not a reference');
// references in the registry document (sclab's `references` section)
const refA = { id: 'reference:a', name: 'A', components: [{ genome: 'builtin:ME49', annotation: null }], extras: [], modified: 5 };
const rd = G.readDoc({ version: 2, references: [refA, { id: 'reference:no-comps' }, { id: 'reference:b', name: 'B', components: [{ genome: 'builtin:GRCh38', annotation: null }] }] });
eq([rd.references.map((r) => r.id), rd.references[1].extras], [['reference:a', 'reference:b'], []], 'read back: entries without components dropped, extras default []');
eq(G.forSclab(rd).references, [{ id: 'reference:a', name: 'A', components: [{ genome: 'builtin:ME49', annotation: null }], extras: [] }, { id: 'reference:b', name: 'B', components: [{ genome: 'builtin:GRCh38', annotation: null }], extras: [] }], "for sclab: the section's keys, no modified");
eq('references' in G.forSclab(G.emptyDoc()), false, 'no references: no section (older sclab refuses it)');
const newer = G.mergeNewer({ ...G.emptyDoc(), references: [refA] }, { ...G.emptyDoc(), references: [{ ...refA, name: 'A2', modified: 9 }], deleted: { 'reference:b': 3 } });
eq(newer.references.map((r) => r.name), ['A2'], 'per reference the newer copy wins');
eq(G.mergeNewer({ ...G.emptyDoc(), references: [refA] }, { ...G.emptyDoc(), deleted: { 'reference:a': 6 } }).references, [], 'a newer tombstone removes it');
const mreg = G.merge({ ...G.emptyDoc(), references: [refA, { id: 'reference:bad', name: 'Bad', components: [{ genome: 'genome:none', annotation: null }], extras: [] }] });
eq([mreg.references.map((r) => [r.id, r.organisms, r.accessions, r.source_kind]), mreg.errors.map((e) => [e.section, e.id, e.message])], [[['reference:a', ['builtin:toxoplasma-gondii'], ['GCA_000006565.2'], 'user']], [['references', 'reference:bad', 'No such entry · genome:none']]], "the JS merge: resolved (organisms, accessions), refused ones listed");
eq(G.exportDoc({ ...G.emptyDoc(), references: [refA] }, true).references, undefined, "the registry's Export leaves references to the library's");
const goSet = (term, genes) => ({ id: term, name: term, kind: 'enrichment', component: 'builtin:ME49', genes, source: { kind: 'gaf', gaf: 'ToxoDB 68', go_release: 'go-basic.obo', namespace: 'BP', term } });
const go = { id: 'go:BP:ToxoDB-68', name: 'GO BP', component: 'builtin:ME49', source: { kind: 'gaf', gaf: 'ToxoDB 68', go_release: 'go-basic.obo', namespace: 'BP' }, sets: [goSet('GO:0006412', ['TGME49_200010', 'TGME49_200020', 'TGME49_200030'])] };
const mito = { id: 'gene_set:m', name: 'M', kind: 'qc', component: 'g', genes: ['MT-CO1'], source: { kind: 'custom' } };
const lib = R.readLibrary({ version: 1, references: [{ id: 'reference:a', name: 'A', components: [{ genome: 'g' }], extras: [] }, { bad: 1 }], gene_sets: [mito, go, { id: 'x' }], set_rules: { 'gene_set:m': ['MT-*'] }, migrated: true, moved: true });
eq([lib.references.length, lib.references[0].components, lib.gene_sets.map((s) => s.id), R.isCollection(lib.gene_sets[1]), lib.set_rules, lib.moved], [1, [{ genome: 'g', annotation: null }], ['gene_set:m', 'go:BP:ToxoDB-68'], true, { 'gene_set:m': ['MT-*'] }, true], 'a stored document read back, malformed entries dropped; the typed rules apart; moved kept');
// gene sets: the mock's mirror of sclab.gene_sets.validate (the app asks sclab: gene_sets.validate)
const gse = M.validateGeneSet;
eq([gse(mito), gse({ ...mito, component: null }), gse(go), gse({ ...go, component: undefined }), gse({ id: 'go:BP', name: 'GO BP', source: go.source, sets: [] })], ['', '', '', '', ''], 'a set (component null allowed), a GO collection (component optional)');
const { component: _c, ...noComp } = mito;
eq([gse(noComp), gse({ ...mito, rule: 'MT-*' }), gse({ ...mito, kind: 'other' }), gse({ ...mito, genes: [1] }), gse({ ...mito, source: { kind: 'custom', x: 1 } })], ['Missing key · component', 'Unknown key · rule', 'Not a gene set', 'Not a gene set', 'Unknown key · x'], 'a set: all six keys, no others, kind, genes, source');
eq([gse({ ...go, sets: [{ ...go.sets[0], source: { ...go.sets[0].source, namespace: 'biological process' } }] }), gse({ ...go, source: { ...go.source, term: 'GO:1' } }), gse({ ...go, sets: [go.sets[0], go.sets[0]] }), gse({ ...goSet('GO:1', []), source: { kind: 'gaf', gaf: null, go_release: null, namespace: 'MF' } })], ['Not a gene set', 'Unknown key · term', 'Set id used twice · GO:0006412', 'Missing key · term'], 'GAF sources: BP / MF / CC, a term in sets only; a set id once per collection');
eq(R.newRefId('reference', 'Human + T. gondii', ['reference:Human-T.-gondii']), 'reference:Human-T.-gondii-2', 'ids unique');
eq(R.fileSlug('Human + T. gondii'), 'human-t-gondii', 'the export file name');

// ---------------------------------------------------------------- labels (a registry with a strain, an assembly, releases)
const user = doc({
  organisms: [{ id: 'organism:Synth', name: 'Synthetica exemplaris', taxon_id: '99999' }],
  strains: [{ id: 'strain:S1', name: 'S1', organism: 'organism:Synth' }],
  genomes: [{ id: 'genome:SYN1', name: 'SYN1', organism: 'organism:Synth', strain: 'strain:S1', accession: 'GCA_000000001.1' }],
  annotations: [
    { id: 'annotation:Syn-1', genome: 'genome:SYN1', release: 'SynDB 1', table: '/files/aa/syn.tsv' },
    { id: 'annotation:Ensembl-113', genome: 'builtin:GRCh38', release: 'Ensembl 113' },
    { id: 'annotation:ToxoDB-68', genome: 'builtin:ME49', release: 'ToxoDB 68' },
  ],
});
const reg = G.merge(user);
eq(reg.errors, [], 'the registry loads');
eq([R.speciesSource(reg, 'builtin:toxoplasma-gondii'), R.speciesSource(reg, 'builtin:homo-sapiens'), R.speciesSource(reg, 'organism:Synth')], ['VEuPathDB', 'Ensembl', ''], 'download sources');
eq([R.compTag('ME49', 'TGA4', 'VEuPathDB'), R.compTag('C57BL/6J', 'GRCm39', 'Ensembl'), R.compTag('', 'GRCh38', 'Ensembl'), R.compTag('S1', 'SYN1', '')], ['ME49', 'GRCm39', 'GRCh38', 'S1'], 'short labels: strain (VEuPathDB, new species), else the assembly');
eq([R.shortName('Toxoplasma gondii'), R.autoName('Toxoplasma gondii', 'ME49', 'ToxoDB 68'), R.autoName('Homo sapiens', 'GRCh38', 'Ensembl 113')], ['T. gondii', 'T. gondii ME49 · ToxoDB 68', 'H. sapiens GRCh38 · Ensembl 113'], 'names');

const two = {
  id: 'reference:two',
  name: 'Human + T. gondii',
  components: [
    { genome: 'builtin:GRCh38', annotation: 'annotation:Ensembl-113' },
    { genome: 'builtin:ME49', annotation: 'annotation:ToxoDB-68' },
  ],
  extras: [
    { id: 'extra:GFP', name: 'GFP', flag: 'marker', genes: ['GFP'] },
    { id: 'extra:NeoR', name: 'NeoR', flag: 'marker', genes: ['NeoR'] },
    { id: 'extra:plain', name: 'plain', flag: null, genes: ['P1'] },
  ],
};
eq(R.refSummary(reg, two), 'GRCh38 · Ensembl 113 + ME49 · ToxoDB 68 + 2 markers + 1 extra sequence', 'the library row summary');
eq(R.refSummary(reg, { ...two, extras: [{ id: 'extra:markers', name: 'markers', flag: 'marker', genes: ['GFP', 'NeoR'] }] }), 'GRCh38 · Ensembl 113 + ME49 · ToxoDB 68 + 2 markers', 'one FASTA of two markers: counted per sequence (a row each)');
const v = R.componentView(reg, two.components[1]);
eq([v.species, v.strain, v.assembly, v.release, R.groupTitle(v), R.componentLabel(v)], ['Toxoplasma gondii', 'ME49', 'TGA4', 'ToxoDB 68', 'Toxoplasma gondii · ME49', 'Toxoplasma gondii · ME49 · TGA4'], 'a component as shown: the strain, then the assembly (TGA4, not ME49 again)');
eq([R.releasePresets('builtin:toxoplasma-gondii'), R.releasePresets('builtin:plasmodium-falciparum'), R.releasePresets('builtin:homo-sapiens')], [['ToxoDB 68'], ['PlasmoDB 68'], []], 'release presets: VEuPathDB species, none for Ensembl');
const tables = { '/files/aa/syn.tsv': { genes: 120, example: 'SYN_0001' } };
eq(R.refGenes(reg, two, tables), 3, 'genes: no gene table known, the extras only');
const syn = { id: 'reference:syn', name: 'Syn', components: [{ genome: 'genome:SYN1', annotation: 'annotation:Syn-1' }], extras: [] };
eq([R.componentGenes(reg, syn.components[0], tables), R.refGenes(reg, syn, tables)], [120, 120], "a component's genes without a dataset: its gene table's rows");
// assign_summary (the mock's mirror; the app shows sclab's rows for the open dataset)
const sreg = G.merge({ ...user, genomes: [{ ...user.genomes[0], id_patterns: [{ prefix: 'SYN_' }] }], references: [two, { ...syn, extras: [{ id: 'extra:GFP', name: 'GFP', flag: 'marker', genes: ['GFP', 'GFP2'] }] }] });
const rows = M.assignSummary(sreg, 'reference:syn', ['SYN_0001', 'SYN_0002', 'GFP', 'GFP2', 'ENSG00000141510', 'x']);
eq(rows.map((r) => [r.component, r.kind, r.n_genes]), [['genome:SYN1', 'genome', 2], ['extra:GFP', 'extra', 2], [null, null, 2]], "assign_summary's rows: components in order, extras exactly, then the unassigned");
eq(M.assignSummary(sreg, 'reference:two', ['ENSG00000141510.5', 'TGME49_200010', 'GFP', 'q']).map((r) => r.n_genes), [1, 1, 1, 0, 0, 1], 'a named assembly (GRCh38) uses its organism-level patterns (ENSG)');
// the line under Components (Mockups 2026-12-24): whole percents found, the dataset without its extension; amber with the
// count when under 90% found (no threshold in the spec)
const un = (n, total) => [{ component: 'genome:SYN1', kind: 'genome', n_genes: total - n, fraction: (total - n) / total }, { component: null, kind: null, n_genes: n, fraction: n / total }];
eq(
  [R.datasetLine('pbmc-12k.h5ad', rows), R.datasetLine('synthetic_3k.h5ad', un(312, 15600)), R.datasetLine('d', un(12, 40000)), R.datasetLine('d.zarr', un(0, 10)), R.datasetLine('d', un(10, 100)), R.datasetLine('d', un(11, 100))],
  [
    { text: 'pbmc-12k · 2 of 6 genes not in this reference', warn: true },
    { text: 'synthetic_3k · 98% of genes found in this reference', warn: false },
    { text: 'd · 99% of genes found in this reference', warn: false },
    { text: 'd · 100% of genes found in this reference', warn: false },
    { text: 'd · 90% of genes found in this reference', warn: false },
    { text: 'd · 11 of 100 genes not in this reference', warn: true },
  ],
  'the dataset line',
);
// the dataset line by gene table membership (the review's 08s / 08t): sclab's assign_summary with the components' gene
// tables (gene_tables, as the app sends them: geneTableWire; the mock's mirror here, sclab's in tests/py/test_references.py):
// a symbol-indexed dataset whose names are all in the table; ENSG ids against a 47-gene table
const treg = G.merge({ ...user, genomes: [{ ...user.genomes[0], id_patterns: [{ prefix: 'SYN_' }] }], references: [
  { id: 'reference:hs', name: 'Hs', components: [{ genome: 'builtin:GRCh38', annotation: null }], extras: [{ id: 'extra:GFP', name: 'GFP', flag: 'marker', genes: ['GFP'] }] },
  { id: 'reference:hs-syn', name: 'Hs + Syn', components: [{ genome: 'builtin:GRCh38', annotation: null }, { genome: 'genome:SYN1', annotation: null }], extras: [{ id: 'extra:GFP', name: 'GFP', flag: 'marker', genes: ['GFP'] }] },
] });
const symbols = Array.from({ length: 2000 }, (_, i) => `G${i + 1}`);
const fullTable = { ids: symbols.map((_, i) => `ENSG${String(i + 1).padStart(11, '0')}.3`), names: symbols };
eq(R.geneTableWire({ ids: ['a', 'b'], names: ['A', ''] }), { gene_id: ['a', 'b'], gene_name: ['A', null] }, "gene_tables' wire: gene_id and gene_name, '' names as null");
eq(R.geneTableWire({ ids: ['a'], names: [''] }), { gene_id: ['a'] }, '…no names: gene_id only');
const byTable = M.assignSummary(treg, 'reference:hs', symbols, { 'builtin:GRCh38': R.geneTableWire(fullTable) });
eq(byTable.map((r) => [r.component, r.kind, r.n_genes, r.method, r.n_table]), [['builtin:GRCh38', 'genome', 2000, 'table', 2000], ['extra:GFP', 'extra', 0, 'list', null], [null, null, 0, null, null]], 'symbols: every name in the table (by name)');
eq(M.assignSummary(treg, 'reference:hs', symbols).map((r) => [r.component, r.n_genes, r.method]), [['builtin:GRCh38', 0, 'pattern'], ['extra:GFP', 0, 'list'], [null, 2000, null]], 'no table: ID patterns, none of the symbols');
eq(R.datasetLine('synthetic_3k_mt.h5ad', byTable), { text: 'synthetic_3k_mt · 100% of genes found in this reference', warn: false }, '…100% found, not amber');
const ensg = Array.from({ length: 2000 }, (_, i) => `ENSG${String(i + 1).padStart(11, '0')}`);
const small = { ids: ensg.slice(0, 47).map((x) => `${x}.7`), names: ensg.slice(0, 47).map((_, i) => `S${i}`) };
const byIds = M.assignSummary(treg, 'reference:hs', ensg, { 'builtin:GRCh38': R.geneTableWire(small) });
eq(byIds.map((r) => [r.component, r.n_genes]), [['builtin:GRCh38', 47], ['extra:GFP', 0], [null, 1953]], 'ENSG ids against 47 genes: 47 found (versions stripped), the rest not');
eq(R.datasetLine('synthetic_3k_ensg.h5ad', byIds), { text: 'synthetic_3k_ensg · 1,953 of 2,000 genes not in this reference', warn: true }, '…amber, not "97% found"');
eq(R.datasetLine('x.h5ad', un(8799, 8799)), { text: 'x · none of 8,799 genes found in this reference · check the gene IDs or the reference', warn: true }, 'none found: the hint');
const mixed = M.assignSummary(treg, 'reference:hs-syn', ['GFP', 'S1', 'SYN_0001', 'ENSG00000000048.2', 'x.2'], { 'builtin:GRCh38': R.geneTableWire(small) });
eq(mixed.map((r) => [r.component, r.n_genes, r.method]), [['builtin:GRCh38', 1, 'table'], ['genome:SYN1', 1, 'pattern'], ['extra:GFP', 1, 'list'], [null, 2, null]], 'per component: a table where given, ID patterns for the other; extras exactly');
const twice = M.assignSummary(treg, 'reference:hs-syn', ['S1', 'Q'], { 'builtin:GRCh38': R.geneTableWire(small), 'genome:SYN1': ['S1', 'Q'] });
eq(twice.map((r) => [r.component, r.n_genes, r.ambiguous]), [['builtin:GRCh38', 1, 1], ['genome:SYN1', 1, 0], ['extra:GFP', 0, 0], [null, 0, 0]], 'a gene in two tables: the first component, counted ambiguous');
// sclab dev98: ids compared without an id prefix on both sides (gene:ENSG… in the data, ENSG… in the table, or back)
const pre = M.assignSummary(treg, 'reference:hs', ['gene:ENSG00000000001', 'ENSG00000000002.1', 'rna-S3', 'x'], { 'builtin:GRCh38': { gene_id: ['ENSG00000000001.7', 'gene:ENSG00000000002'], gene_name: ['S1', 'S2'] } });
eq(pre.map((r) => [r.component, r.n_genes]), [['builtin:GRCh38', 2], ['extra:GFP', 0], [null, 2]], 'assign_summary: id prefixes stripped on both sides (not from names)');
let refused = '';
try {
  M.assignSummary(treg, 'reference:hs', ['x'], { 'genome:none': ['x'] });
} catch (e) {
  refused = e.message;
}
eq(refused.includes("not component genomes"), true, `gene_tables for no component: refused (${refused})`);

// ---------------------------------------------------------------- load()'s reference checks (the JS fallback; sclab's with Python)
const gmap = new Map(reg.genomes.map((g) => [g.id, g]));
const amap = new Map(reg.annotations.map((a) => [a.id, a]));
const rerr = (r) => G.referenceErrors(r, gmap, amap).map((e) => e.message);
eq(rerr(two), [], 'two genomes and three extras: fine');
eq(rerr({ ...two, components: [...two.components, { genome: 'builtin:ME49', annotation: null }] }), ['Already in this reference · ME49'], 'a genome twice');
eq(rerr({ ...two, extras: [...two.extras, { id: 'extra:GFP2', name: 'GFP2', flag: 'marker', genes: ['GFP'] }] }), ['Gene ID used twice · GFP'], 'an extra gene id twice');
eq(rerr({ ...two, extras: [{ id: 'builtin:ME49', name: 'x', flag: null, genes: ['X1'] }] }), ['Extra id is a genome id · builtin:ME49'], "an extra's id equal to a component's genome id");
eq(rerr({ ...two, components: [{ genome: 'builtin:ME49', annotation: 'annotation:Ensembl-113' }] }), ['Release of another genome · annotation:Ensembl-113'], "a release of another genome");
eq(rerr({ ...two, components: [] }), ['Needs a genome'], 'no component');

// ---------------------------------------------------------------- files
eq(R.fastaNames('>tdTomato synthetic\nACGT\n>GFP\nAC\n'), ['tdTomato', 'GFP'], 'FASTA sequence names');
eq(M.gtfGeneIds(['c\tx\texon\t1\t9\t.\t+\t.\tgene_id "tdTomato"; transcript_id "t1";', 'c\tx\texon\t20\t29\t.\t+\t.\tgene_id "tdTomato"; transcript_id "t2";', 'c\tx\texon\t30\t39\t.\t+\t.\tgene_id "NeoR";'].join('\n')), ['tdTomato', 'NeoR'], "GTF: every row's gene_id (exons only)");
eq(M.gtfGeneIds(['##gff-version 3', 'c\tx\tgene\t1\t9\t.\t+\t.\tID=gene:G1;Name=a', 'c\tx\tmRNA\t1\t9\t.\t+\t.\tID=T1;Parent=gene:G1'].join('\n')), ['G1'], 'GFF3: the gene features’ ID=');
// sclab dev98 (these from sclab.genomes.gtf_gene_ids): every id without its prefix, a gene_id= of any feature
eq(M.gtfGeneIds(['##gff-version 3', 'c\tx\tgene\t1\t9\t.\t+\t.\tID=gene-G1;Name=a', 'c\tx\tmRNA\t1\t9\t.\t+\t.\tID=rna-T1;Parent=gene-G1', 'c\tx\tCDS\t1\t9\t.\t+\t.\tID=cds-C1;gene_id=transcript:G2', 'c\tx\tncRNA_gene\t1\t9\t.\t+\t.\tID=gene:G3'].join('\n')), ['G1', 'G2', 'G3'], 'GFF3: id prefixes stripped (gene-, transcript:, gene:), a gene_id= of any feature');
eq(M.gtfGeneIds('c\tx\texon\t1\t9\t.\t+\t.\tgene_id "gene:tdTomato"; transcript_id "t1";\n'), ['tdTomato'], 'GTF: gene_id without its prefix');
eq([I.stripIdPrefix('gene:ENSG1'), I.stripIdPrefix('rna-gene-x'), I.stripIdPrefix('cds-1'), I.stripIdPrefix('transcript-T'), I.stripIdPrefix('genes:x'), I.stripIdPrefix('MT-CO1')], ['ENSG1', 'gene-x', '1', 'T', 'genes:x', 'MT-CO1'], "stripIdPrefix: one of sclab's GENE_ID_PREFIXES, once");
eq([...'c\tx\tgene\t1\t9\t.\t+\t.\tID=gene:ENSG00000000001;Name=a\nc\tx\tgene\t1\t9\t.\t+\t.\tgene_id "rna-TGME49_1";'.matchAll(I.GENE_ID_RE_G)].map((m) => m[1]), ['ENSG00000000001', 'TGME49_1'], 'the ids sniffed from a GFF / GTF head: without their prefix');
eq(G.sniffAnnotation('x.gff3', '##gff-version 3\nc\tx\tgene\t1\t9\t.\t+\t.\tID=gene-TGME49_200010\nc\tx\tgene\t1\t9\t.\t+\t.\tID=gene-TGME49_200020\n').id_prefix, 'TGME49_', "sniffAnnotation: an NCBI gene- prefix isn't the ID prefix");
eq(O.guessInput('x.gff3', 'c\tx\tgene\t1\t9\t.\t+\t.\tID=gene:ENSG00000141510\n')?.ids, ['ENSG00000141510'], "guessInput: a GFF3's ids without gene:");

// ---------------------------------------------------------------- gene sets
eq(M.parseGeneList('TGME49_200010, TGME49_200020\n# a comment\nTGME49_200030;TGME49_200010  # tail\r\n\tMT-*'), ['TGME49_200010', 'TGME49_200020', 'TGME49_200030', 'MT-*'], 'parse_gene_list: whitespace, commas, semicolons, newlines; # comments dropped; once each');
eq(M.matchGenes(['ENSG00000141510.5', 'CD3E', 'NOPE', 'ENSG00000000009'], ['CD3E', 'ENSG00000141510', 'MT-CO1', 'ENSG00000000009.2_PAR_Y']), { matched: ['CD3E', 'ENSG00000141510'], unmatched: ['NOPE', 'ENSG00000000009'] }, 'match: var_names in their order, versions stripped both ways (_PAR_Y kept)');
const ix = R.geneIndexOf('ID\tName\tdescription\nENSG00000000001.5\tMT-CO1\tx\nENSG00000000002.3\tMT-ND1\tx\nENSG00000000003\tRPS3\tx\nENSG00000000004\tRPL5\tx\nENSG00000000005\tCD3E\tx\n');
eq([ix.ids.length, ix.names[0]], [5, 'MT-CO1'], 'a gene table read: ids and names');
eq(R.geneIndexOf('ID\tsymbol\ngene:ENSG1\tA\nrna-NM_2\tB\nX3\t\n'), { ids: ['ENSG1', 'NM_2', 'X3'], names: ['A', 'B', ''] }, 'a gene table read: ids without an id prefix (sclab dev98 read_gene_table)');
// sclab dev99 (these from sclab.genomes._pick): a table's columns, as written first, else ignoring case, spaces and _
const pick = (cols) => [I.pickColumn(cols, I.TABLE_ID_COLUMNS), I.pickColumn(cols, I.TABLE_NAME_COLUMNS)];
eq([pick(['Gene stable ID', 'Gene name']), pick(['id', 'GENE_ID']), pick(['GENE NAME', 'x']), pick(['Name', 'gene_name']), pick(['a'])],
  [['Gene stable ID', 'Gene name'], ['id', null], [null, 'GENE NAME'], [null, 'gene_name'], [null, null]], "pickColumn: sclab dev99's picks");
eq([I.idLike('ID'), I.idLike('parent'), I.idLike('Gene_ID'), I.idLike('transcript_id'), I.idLike('Name'), I.idLike('locus_tag'), I.idLike('gene_id_version')], [true, true, true, true, false, false, false], "idLike: sclab dev99's _id_like");
eq(R.geneIndexOf('Gene stable ID\tGene name\tGene description\ngene:ENSG1\tA\tx\nENSG2\t\ty\n'), { ids: ['ENSG1', 'ENSG2'], names: ['A', ''], descs: ['x', 'y'] }, "a gene table read: BioMart's headers (sclab dev99 read_gene_table)");
eq(R.geneIndexOf('symbol\tGENE_ID\nA\tX1\nB\tX2\n'), { ids: ['X1', 'X2'], names: ['A', 'B'] }, 'a gene table read: the ID column wherever it is, any case');
eq(R.geneIndexOf('locus_tag\tName\nL1\tA\n'), { ids: ['L1'], names: ['A'] }, 'a gene table read: no ID column sclab knows, the first column');
eq(R.geneIndexOf('Name\tdescription\nA\tx\n'), { ids: ['A'], names: [''], descs: ['x'] }, 'a gene table read: a name column taken as the ID gives no names');
const listed = ['ENSG00000000001', 'ENSG00000000003.9', 'CD3E', 'NOPE1', 'RPS*', 'RPL*', 'XYZ*'];
const um = M.matchGenes(listed.filter((t) => !R.isRule(t)), [...ix.ids, ...ix.names]).unmatched;
eq(um, ['NOPE1'], "match's unmatched: versions stripped, IDs and names");
const ck = R.checkGenes(listed, ix, um);
eq([ck.n, ck.genes, ck.kept, ck.missing], [5, ['ENSG00000000001', 'ENSG00000000003.9', 'CD3E', 'RPS3', 'RPL5'], ['ENSG00000000001', 'ENSG00000000003.9', 'CD3E', 'RPS*', 'RPL*'], ['NOPE1', 'XYZ*']], 'found: ids and names, versions stripped; prefix rules expanded to the names they matched; the rules kept apart');
eq(R.checkGenes(['MT-*', 'MT-CO1'], ix, []).genes, ['MT-CO1', 'MT-ND1'], 'each gene once');
eq(R.checkGenes(['A', 'B*'], null), { n: 1, genes: ['A'], kept: ['A'], missing: ['B*'], prefixes: ['B'] }, 'no gene table: plain entries unchecked, prefix rules cannot expand');
eq([R.setRule(['MT-*']), R.setRule(['RPS*', 'RPL*']), R.setRule(['A', 'B']), R.setRule(['A', 'RPS*'])], ['Names start with MT-', 'Names start with RPS or RPL', 'List', 'List + names starting with RPS'], 'the rule column');
eq(R.collectionRule(lib.gene_sets[1]), 'GAF · ToxoDB 68 · terms from go-basic.obo', 'a GAF collection');
eq(T.notIn(['TGME49_999999', 'TGGT1_259020', 'TGME49_999990']), '3 genes not in this reference · TGME49_999999, …', 'the warning');
const items = [
  { id: 'a', name: 'Mito', kind: 'qc', component: 'builtin:GRCh38', genes: ['MT-CO1', 'MT-ND1'], source: { kind: 'custom' } },
  { id: 'b', name: 'Brady', kind: 'enrichment', component: 'builtin:ME49', genes: ['X'], source: { kind: 'custom' } },
  go,
  { id: 'c', name: 'Other', kind: 'qc', component: 'genome:SYN1', genes: ['X'], source: { kind: 'custom' } },
];
eq([R.setsOf(items, 'builtin:ME49', 'enrichment').map((s) => s.id), R.setsOf(items, 'builtin:ME49', 'qc').length, R.refSets(items, two).length], [['b', 'go:BP:ToxoDB-68'], 0, 3], 'sets per component and tab (collections: enrichment); a reference’s sets');

// ---------------------------------------------------------------- the registry's migration
const v1 = G.readDoc({
  version: 1,
  organisms: [{ id: 'organism:RH', name: 'Toxoplasma gondii', taxon_id: '383379', strain: 'RH' }],
  genomes: [{ id: 'genome:RHv1', name: 'RH v1', organism: 'organism:RH', id_patterns: [{ prefix: 'TGRH1_' }] }],
});
const m1 = R.migrateRegistry(v1, G.merge(v1));
eq(m1, [{ id: 'reference:T.-gondii-RH', name: 'T. gondii RH', components: [{ genome: 'genome:RHv1', annotation: null }], extras: [] }], 'v1: a genome without a release, one component');
const m2 = R.migrateRegistry(user, reg);
eq(m2.map((r) => [r.name, r.components]), [
  ['S. exemplaris S1 · SynDB 1', [{ genome: 'genome:SYN1', annotation: 'annotation:Syn-1' }]],
  ['H. sapiens GRCh38 · Ensembl 113', [{ genome: 'builtin:GRCh38', annotation: 'annotation:Ensembl-113' }]],
  ['T. gondii ME49 · ToxoDB 68', [{ genome: 'builtin:ME49', annotation: 'annotation:ToxoDB-68' }]],
], 'v2: each release (on the user’s genome or a built-in); a genome with a release only once');

// ---------------------------------------------------------------- Export / Import
const libDoc = { ...R.emptyLibrary(), references: [two, syn], gene_sets: items, tables, extra_files: { 'extra:GFP': { fasta: 'markers.fa', gtf: null } }, set_rules: { a: ['MT-*'] } };
const out = R.exportLibrary(libDoc, [two, syn], user);
eq([out.format, out.references.length, out.gene_sets.map((s) => s.id), out.registry.genomes.map((g) => g.id), out.registry.annotations.map((a) => 'table' in a), Object.keys(out.extra_files), out.set_rules], ['sclab-genomes', 2, ['a', 'b', 'go:BP:ToxoDB-68', 'c'], ['genome:SYN1'], [false, false, false], ['extra:GFP'], { a: ['MT-*'] }], 'export: the references, their sets (rules as typed apart), the registry entries they need (no file links)');
const fresh = { ...R.emptyLibrary() };
const p0 = R.planLibraryImport('sclab-genomes.json', JSON.stringify(out), []);
eq([p0.refs.length, p0.dups, p0.raw.references.length, p0.raw.gene_sets.length], [2, [], 2, 4], 'into an empty library: no duplicates; the entries as written kept for sclab');
eq([T.importAsk(2), T.fromFile('sclab-genomes.json')], ['Import 2 genomes?', 'From sclab-genomes.json'], 'the ask');
const a0 = R.applyLibraryImport(p0, fresh, G.emptyDoc(), 'skip', 5);
eq([a0.imported, a0.user.references.map((r) => [r.id, r.modified]), a0.doc.gene_sets.length, a0.doc.set_rules, a0.user.genomes.map((g) => g.id), a0.user.organisms.length, T.imported(a0.imported, a0.skipped, a0.replaced)], [2, [['reference:two', 5], ['reference:syn', 5]], 4, { a: ['MT-*'] }, ['genome:SYN1'], 1, 'Imported 2 genomes'], "imported into the registry's references (stamped) with their sets and registry entries");
const third = { id: 'reference:third', name: 'Third', components: [{ genome: 'builtin:GRCm39', annotation: null }], extras: [] };
const file2 = JSON.stringify({ ...out, references: [...out.references.map((r) => (r.id === 'reference:syn' ? { ...r, name: 'Syn (theirs)' } : r)), third] });
const mineUser = { ...user, references: [two, { ...syn }], deleted: { 'reference:third': 2 } };
const p1 = R.planLibraryImport('sclab-genomes.json', file2, mineUser.references.map((r) => r.id));
eq([p1.refs.length, p1.dups, T.alreadyIn(p1.dups.length)], [3, ['reference:two', 'reference:syn'], '2 already in your library'], 'duplicates found by id');
const skip = R.applyLibraryImport(p1, libDoc, mineUser, 'skip', 6);
eq([skip.user.references.map((r) => r.name), 'reference:third' in skip.user.deleted, T.imported(skip.imported, skip.skipped, skip.replaced)], [['Human + T. gondii', 'Syn', 'Third'], false, 'Imported 1 genome · skipped 2'], 'Skip duplicates: mine stay; an imported id comes back from its tombstone');
const rep = R.applyLibraryImport(p1, libDoc, mineUser, 'replace', 6);
eq([rep.user.references.map((r) => r.name), T.imported(rep.imported, rep.skipped, rep.replaced)], [['Human + T. gondii', 'Syn (theirs)', 'Third'], 'Imported 3 genomes · replaced 2'], 'Replace: the file’s win');
let err = '';
try {
  R.planLibraryImport('x.json', '{"version": 2, "organisms": []}', []);
} catch (e) {
  err = e.message;
}
eq(err, 'Not a genomes file', 'a registry file is no library');
err = '';
try {
  R.planLibraryImport('x.json', JSON.stringify({ ...out, references: [{ id: 'reference:x', name: 'X' }] }), []);
} catch (e) {
  err = e.message;
}
eq(err, 'Not a genomes file', 'a reference without components refused');
// sclab checks the rest on Import (gene_sets.validate; genomes.check with section references): the mock's mirror here
eq(M.validateGeneSet(noComp), 'Missing key · component', "a gene set not in sclab's shape");

// ---------------------------------------------------------------- GO: read_obo + read_gaf + go_collections (the mock's mirror)
const obo = ['format-version: 1.2', 'data-version: releases/2026-10-01', '', '[Term]', 'id: GO:0008150', 'name: biological_process', 'namespace: biological_process', '', '[Term]', 'id: GO:0000001', 'name: alpha process', 'namespace: biological_process', 'is_a: GO:0008150 ! biological_process', '', '[Term]', 'id: GO:0000002', 'name: beta function', 'namespace: molecular_function', '', '[Term]', 'id: GO:0000003', 'name: gone', 'namespace: biological_process', 'is_obsolete: true', 'replaced_by: GO:0000001', ''].join('\n');
const onto = M.readObo(obo);
eq([onto.terms.size, onto.data_version], [4, 'releases/2026-10-01'], 'read_obo: the terms; the release');
const gafRow = (gene, q, go, aspect) => ['SynDB', gene, gene.toLowerCase(), q, go, 'REF:1', 'IEA', '', aspect, '', '', 'gene', 'taxon:1', '20260101', 'SynDB'].join('\t');
const gaf = ['!gaf-version: 2.2', gafRow('SYN_0001', '', 'GO:0000001', 'P'), gafRow('SYN_0002', '', 'GO:0000001', 'P'), gafRow('SYN_0003', 'NOT', 'GO:0000001', 'P'), gafRow('SYN_0004', '', 'GO:0000003', 'P'), gafRow('SYN_0001', '', 'GO:0000002', 'F')].join('\n');
const ann = M.readGaf(gaf, onto);
eq([...ann.keys()], ['SYN_0001', 'SYN_0002', 'SYN_0004'], 'read_gaf: NOT rows dropped');
eq([...ann.get('SYN_0004')], ['GO:0000001'], "an obsolete term becomes its replaced_by");
const cols = M.goCollections(ann, onto, 'genome:SYN1', 'syn.gaf');
eq(cols.map((c) => [c.id, c.component, c.sets.length, c.source.namespace]), [['go:BP:syn.gaf', 'genome:SYN1', 1, 'BP'], ['go:MF:syn.gaf', 'genome:SYN1', 0, 'MF'], ['go:CC:syn.gaf', 'genome:SYN1', 0, 'CC']], 'go_collections: BP, MF, CC (ids go:<ns>:<gaf>); roots and sets under 3 genes left out');
eq([cols[0].sets[0].id, cols[0].sets[0].genes, cols[0].sets[0].source.term, M.validateGeneSet(cols[0])], ['GO:0000001', ['SYN_0001', 'SYN_0002', 'SYN_0004'], 'GO:0000001', ''], "a term's set; the collection in sclab's shape");
eq([T.goNames.BP, T.addedGo(2), T.readingPct('Reading go.obo', 44.6)], ['GO · biological process', 'Added GO · 2 terms', 'Reading go.obo · 45%'], "the board's names, the toast, the progress line");

// ---------------------------------------------------------------- sclab dev97+: gene tables recorded by reference
// gene_table_sha as sclab computes it (these shas from sclab.genomes.gene_table_sha in Python)
eq(M.geneTableSha({ gene_id: ['X2', 'X1', 'é'], gene_name: ['b', null, 'ä'] }), 'sha256:240f1dd2bad9adeffd8fa7038c46597d5efe5153c91f78ceb4cd79c1da75048b', 'gene_table_sha: id and name columns, rows sorted by code point');
eq(M.geneTableSha(['b', 'a']), 'sha256:7e18f737311b2dc3b2f269dd78396b0351f14fb66efa879f768cb23181883c78', 'gene_table_sha: a list of ids');
// sclab dev98: ids hashed without an id prefix, names as they are
eq(M.geneTableSha({ gene_id: ['gene:X2', 'X1', 'é'], gene_name: ['b', null, 'ä'] }), 'sha256:240f1dd2bad9adeffd8fa7038c46597d5efe5153c91f78ceb4cd79c1da75048b', 'gene_table_sha: ids without their prefix (the same sha)');
eq(M.geneTableSha(['rna-b', 'a']), 'sha256:7e18f737311b2dc3b2f269dd78396b0351f14fb66efa879f768cb23181883c78', 'gene_table_sha: a list of ids without their prefix');
// sclab dev99: the same columns under other headers, the same sha
eq([M.geneTableSha({ 'Gene stable ID': ['gene:X2', 'X1', 'é'], 'Gene name': ['b', null, 'ä'] }), M.geneTableSha({ GENE_ID: ['X2', 'X1', 'é'], Symbol: ['b', null, 'ä'] }), M.geneTableSha({ id: ['X2', 'X1', 'é'], GENE_ID: ['Q', 'Q', 'Q'], gene_symbol: ['b', null, 'ä'] })],
  Array(3).fill('sha256:240f1dd2bad9adeffd8fa7038c46597d5efe5153c91f78ceb4cd79c1da75048b'), "gene_table_sha: BioMart's and other-case headers (an exact alias first)");
eq(M.recordTables({ gene_tables: { 'g:1': ['X1'] }, gene_table_sources: { 'g:1': '/x.tsv' }, gene_table_source_mismatch: 'record_null' }).gene_table_source_mismatch, undefined, 'gene_table_source_mismatch not recorded');
eq([M.geneTableSha({ gene_name: ['gene:A', 'B'] }), M.geneTableSha({ gene_name: ['A', 'B'] })], ['sha256:7b13a9e1e27eeafa4b342b4fd406727149e293e171e9096b2473f0d3a58e3b51', 'sha256:23519a43c66b4c342f25b32e09797ec5f3fc0be388cd8243fb3449afbdce4013'], 'gene_table_sha: names keep theirs');
{
  const t = { gene_id: ['X1', 'X2', 'X3'], gene_name: ['A', null, 'C'] };
  const reg = { annotations: [{ id: 'ann:1', genome: 'g:1', release: 'r1', table: '/files/aa/t.tsv' }], references: [{ id: 'ref:1', components: [{ genome: 'g:1', annotation: 'ann:1' }, { genome: 'g:2', annotation: null }] }] };
  const rec = M.recordTables({ reference: 'ref:1', registry: reg, gene_tables: { 'g:1': t, 'g:2': ['Y1'] }, gene_table_sources: { 'g:2': '/files/bb/y.gtf' } });
  eq(rec.gene_tables, { 'g:1': { source: '/files/aa/t.tsv', n: 3, sha: M.geneTableSha(t) }, 'g:2': { source: '/files/bb/y.gtf', n: 1, sha: M.geneTableSha(['Y1']) } }, "recorded {source, n, sha}: the source given, else the annotation's table");
  eq('gene_table_sources' in rec, false, 'gene_table_sources not recorded');
  const bare = M.recordTables({ reference: 'ref:1', registry: R.withoutTables(reg), gene_tables: { 'g:1': t } });
  eq(bare.gene_tables['g:1'].source, null, 'the registry without its tables (as the app sends it) and no source: null');
  eq(R.withoutTables(reg).annotations, [{ id: 'ann:1', genome: 'g:1', release: 'r1' }], 'withoutTables: the annotations without their table');
  eq(M.tableProblem(bare).startsWith("The gene table of 'g:1' (3 rows, sha256:") && M.tableProblem(bare).includes('recorded without its source'), true, "a replay's reason: no source");
  eq([M.tableProblem(rec), M.tableProblem({ gene_tables: { 'g:1': t } })], ['', ''], 'a source, or a table inlined (dev96): no problem');
}

// ---------------------------------------------------------------- sclab dev98 / dev99 in the mock's gene info (mockGeneInfo.ts)
{
  const gff = ['##gff-version 3', 'c\tx\tgene\t1\t9\t.\t+\t.\tID=gene:ENSG1;Name=A;gene_id=gene:ENSG1;description=gene-rich%20protein', 'c\tx\tgene\t20\t29\t.\t+\t.\tID=gene:ENSG2;Name=B'].join('\n');
  const t = GI.gffTable(gff, { feature: 'gene', id_from: 'ID', columns: ['Name', 'gene_id', 'description'], location: false });
  eq([t.header, t.rows], [['ID', 'Name', 'gene_id', 'description'], [['ENSG1', 'A', 'ENSG1', 'gene-rich protein'], ['ENSG2', 'B', '', '']]], 'Make gene table, ID from ID: ids without gene: (a gene_id column too), the description as written');
  // dev99: an ID from that holds no ids (Name) is kept whole; a symbol column too
  const named = ['##gff-version 3', 'c\tx\tgene\t1\t9\t.\t+\t.\tID=gene-G1;Name=gene-rich1;symbol=gene-s', 'c\tx\tmRNA\t1\t9\t.\t+\t.\tID=rna-T1;Parent=gene-G1;product=p%201'].join('\n');
  const tn = GI.gffTable(named, { feature: 'gene', id_from: 'Name', columns: ['symbol', 'description'], location: false });
  eq(tn.rows, [['gene-rich1', 'gene-s', 'p 1']], "Make gene table, ID from Name: kept whole (sclab dev99), the mRNA's product the Description");
  eq(GI.gffScan('n.gff3', named).description.gene, { filled: 1, sample: 'p 1', source: 'product (mRNA)', keys: [] }, "the scan: the child's product, its source");
  eq(GI.matchIds(['gene:ENSG1', 'ENSG2.3', 'X'], ['ENSG1', 'rna-ENSG2']), { pos: [0, 1, -1], strip: true }, "attach_gene_info's retry: versions and id prefixes stripped on both sides");
  eq(GI.matchIds(['ENSG1', 'ENSG2'], ['ENSG1', 'ENSG2']).strip, false, '…only when that matches more');
}

console.log(`test-references: ${n} checks passed`);
