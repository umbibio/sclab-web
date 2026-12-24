// The reference library's rules (src/lib/references.ts; docs/contracts/genomes.md, "Reference library"), pure, in node
// (type stripping; synthetic entries only): the stored shapes (sclab's references and gene sets: unknown keys refused,
// an extra's name / flag / genes optional, a set's six keys, GO collections), labels and summaries, the checks (a genome
// twice, an extra gene id twice, an extra id equal to a genome id), assign_summary's rows, gene lists (parse_gene_list),
// match, the gene check (versions stripped, "X*" prefix rules expanded), FASTA / GTF gene ids, the registry's migration (v1 and v2), Export / Import with
// duplicates.
//
//   node scripts/test-references.mjs
import * as G from '../src/lib/genomes.ts';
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
eq(R.readReference({ id: 'reference:x', name: 'X', components: [], extras: [], color: 1 }), null, 'unknown keys refused (reference)');
eq(R.referenceShapeError({ id: 'reference:x', name: 'X', components: [{ genome: 'g', annotation: null, x: 1 }] }), 'Unknown key · x', 'unknown keys refused (component)');
eq(R.referenceShapeError({ id: 'reference:x', name: 'X', extras: [{ id: 'e', seq: 'ACGT' }] }), 'Unknown key · seq', 'unknown keys refused (extra)');
const goSet = (term, genes) => ({ id: term, name: term, kind: 'enrichment', component: 'builtin:ME49', genes, source: { kind: 'gaf', gaf: 'ToxoDB 68', go_release: 'go-basic.obo', namespace: 'BP', term } });
const go = { id: 'go:BP:ToxoDB-68', name: 'GO BP', component: 'builtin:ME49', source: { kind: 'gaf', gaf: 'ToxoDB 68', go_release: 'go-basic.obo', namespace: 'BP' }, sets: [goSet('GO:0006412', ['TGME49_200010', 'TGME49_200020', 'TGME49_200030'])] };
const mito = { id: 'gene_set:m', name: 'M', kind: 'qc', component: 'g', genes: ['MT-CO1'], source: { kind: 'custom' } };
const lib = R.readLibrary({ version: 1, references: [{ id: 'reference:a', name: 'A', components: [{ genome: 'g' }], extras: [] }, { bad: 1 }], gene_sets: [mito, go, JSON.parse(JSON.stringify({ ...mito, id: 'x', component: undefined }))], set_rules: { 'gene_set:m': ['MT-*'] } });
eq([lib.references.length, lib.references[0].components, lib.gene_sets.map((s) => s.id), R.isCollection(lib.gene_sets[1]), lib.set_rules], [1, [{ genome: 'g', annotation: null }], ['gene_set:m', 'go:BP:ToxoDB-68'], true, { 'gene_set:m': ['MT-*'] }], 'a stored document read back, malformed entries dropped; the typed rules apart');
// gene sets: sclab.gene_sets.validate's rules
const gse = R.geneSetShapeError;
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
const v = R.componentView(reg, two.components[1]);
eq([v.species, v.strain, v.assembly, v.release, R.groupTitle(v), R.componentLabel(v)], ['Toxoplasma gondii', 'ME49', 'ME49', 'ToxoDB 68', 'Toxoplasma gondii · ME49', 'Toxoplasma gondii · ME49 · ME49'], 'a component as shown');
const tables = { '/files/aa/syn.tsv': { genes: 120, example: 'SYN_0001' } };
eq(R.refGenes(reg, two, tables), 3, 'genes: no gene table known, the extras only');
const syn = { id: 'reference:syn', name: 'Syn', components: [{ genome: 'genome:SYN1', annotation: 'annotation:Syn-1' }], extras: [] };
eq([R.componentGenes(reg, syn.components[0], tables), R.refGenes(reg, syn, tables)], [120, 120], "a component's genes: its gene table's rows (stand-in for assign_summary)");
eq(R.assignSummary(reg, { ...syn, extras: [{ id: 'extra:GFP', name: 'GFP', flag: 'marker', genes: ['GFP', 'GFP2'] }] }, tables), [
  { component: 'genome:SYN1', kind: 'genome', n_genes: 120, fraction: 120 / 122 },
  { component: 'extra:GFP', kind: 'extra', n_genes: 2, fraction: 2 / 122 },
  { component: null, kind: null, n_genes: 0, fraction: 0 },
], "assign_summary's rows: components in order, then the unassigned");

// ---------------------------------------------------------------- checks (stand-in for assign_components)
eq(R.checkReference(reg, two), [], 'two genomes and three extras: fine');
eq(R.checkReference(reg, { ...two, components: [...two.components, { genome: 'builtin:ME49', annotation: null }] }), ['Already in this reference · ME49'], 'a genome twice');
eq(R.checkReference(reg, { ...two, extras: [...two.extras, { id: 'extra:GFP2', name: 'GFP2', flag: 'marker', genes: ['GFP'] }] }), ['Gene ID used twice · GFP'], 'an extra gene id twice');
eq(R.checkReference(reg, two, new Set(['NeoR'])), ['Gene ID used twice · NeoR'], "an extra gene id in a component's gene table");
eq(R.checkReference(reg, { ...two, extras: [{ id: 'builtin:ME49', name: 'x', flag: null, genes: ['X1'] }] }), ['Extra id is a genome id · builtin:ME49'], "an extra's id equal to a component's genome id");

// ---------------------------------------------------------------- files
eq(R.fastaNames('>tdTomato synthetic\nACGT\n>GFP\nAC\n'), ['tdTomato', 'GFP'], 'FASTA sequence names');
eq(R.gtfGeneIds(['c\tx\texon\t1\t9\t.\t+\t.\tgene_id "tdTomato"; transcript_id "t1";', 'c\tx\texon\t20\t29\t.\t+\t.\tgene_id "tdTomato"; transcript_id "t2";', 'c\tx\texon\t30\t39\t.\t+\t.\tgene_id "NeoR";'].join('\n')), ['tdTomato', 'NeoR'], "GTF: every row's gene_id (exons only)");
eq(R.gtfGeneIds(['##gff-version 3', 'c\tx\tgene\t1\t9\t.\t+\t.\tID=gene:G1;Name=a', 'c\tx\tmRNA\t1\t9\t.\t+\t.\tID=T1;Parent=gene:G1'].join('\n')), ['G1'], 'GFF3: the gene features’ ID=');

// ---------------------------------------------------------------- gene sets
eq(R.parseGeneList('TGME49_200010, TGME49_200020\n# a comment\nTGME49_200030;TGME49_200010  # tail\r\n\tMT-*'), ['TGME49_200010', 'TGME49_200020', 'TGME49_200030', 'MT-*'], 'parse_gene_list: whitespace, commas, semicolons, newlines; # comments dropped; once each');
eq(R.matchGenes(['ENSG00000141510.5', 'CD3E', 'NOPE', 'ENSG00000000009'], ['CD3E', 'ENSG00000141510', 'MT-CO1', 'ENSG00000000009.2_PAR_Y']), { matched: ['CD3E', 'ENSG00000141510'], unmatched: ['NOPE', 'ENSG00000000009'] }, 'match: var_names in their order, versions stripped both ways (_PAR_Y kept)');
const ix = R.geneIndexOf('ID\tName\tdescription\nENSG00000000001.5\tMT-CO1\tx\nENSG00000000002.3\tMT-ND1\tx\nENSG00000000003\tRPS3\tx\nENSG00000000004\tRPL5\tx\nENSG00000000005\tCD3E\tx\n');
eq([ix.ids.length, ix.names[0]], [5, 'MT-CO1'], 'a gene table read: ids and names');
const ck = R.checkGenes(['ENSG00000000001', 'ENSG00000000003.9', 'CD3E', 'NOPE1', 'RPS*', 'RPL*', 'XYZ*'], ix);
eq([ck.n, ck.genes, ck.kept, ck.missing], [5, ['ENSG00000000001', 'ENSG00000000003.9', 'CD3E', 'RPS3', 'RPL5'], ['ENSG00000000001', 'ENSG00000000003.9', 'CD3E', 'RPS*', 'RPL*'], ['NOPE1', 'XYZ*']], 'found: ids and names, versions stripped; prefix rules expanded to the names they matched; the rules kept apart');
eq(R.checkGenes(['MT-*', 'MT-CO1'], ix).genes, ['MT-CO1', 'MT-ND1'], 'each gene once');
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
const p0 = R.planLibraryImport('sclab-genomes.json', JSON.stringify(out), fresh);
eq([p0.refs.length, p0.dups], [2, []], 'into an empty library: no duplicates');
eq([T.importAsk(2), T.fromFile('sclab-genomes.json')], ['Import 2 genomes?', 'From sclab-genomes.json'], 'the ask');
const a0 = R.applyLibraryImport(p0, fresh, G.emptyDoc(), 'skip', 5);
eq([a0.imported, a0.doc.references.length, a0.doc.gene_sets.length, a0.doc.set_rules, a0.user.genomes.map((g) => g.id), a0.user.organisms.length, T.imported(a0.imported, a0.skipped, a0.replaced)], [2, 2, 4, { a: ['MT-*'] }, ['genome:SYN1'], 1, 'Imported 2 genomes'], 'imported with their sets and registry entries');
const third = { id: 'reference:third', name: 'Third', components: [{ genome: 'builtin:GRCm39', annotation: null }], extras: [] };
const file2 = JSON.stringify({ ...out, references: [...out.references.map((r) => (r.id === 'reference:syn' ? { ...r, name: 'Syn (theirs)' } : r)), third] });
const mine = { ...libDoc, references: [two, { ...syn }] };
const p1 = R.planLibraryImport('sclab-genomes.json', file2, mine);
eq([p1.refs.length, p1.dups, T.alreadyIn(p1.dups.length)], [3, ['reference:two', 'reference:syn'], '2 already in your library'], 'duplicates found by id');
const skip = R.applyLibraryImport(p1, mine, user, 'skip', 6);
eq([skip.doc.references.map((r) => r.name), T.imported(skip.imported, skip.skipped, skip.replaced)], [['Human + T. gondii', 'Syn', 'Third'], 'Imported 1 genome · skipped 2'], 'Skip duplicates: mine stay');
const rep = R.applyLibraryImport(p1, mine, user, 'replace', 6);
eq([rep.doc.references.map((r) => r.name), T.imported(rep.imported, rep.skipped, rep.replaced)], [['Human + T. gondii', 'Syn (theirs)', 'Third'], 'Imported 3 genomes · replaced 2'], 'Replace: the file’s win');
let err = '';
try {
  R.planLibraryImport('x.json', '{"version": 2, "organisms": []}', fresh);
} catch (e) {
  err = e.message;
}
eq(err, 'Not a genomes file', 'a registry file is no library');
try {
  R.planLibraryImport('x.json', JSON.stringify({ ...out, references: [{ ...two, color: 'red' }] }), fresh);
} catch (e) {
  err = e.message;
}
eq(err, 'Unknown key · color', 'unknown keys refused on Import');
try {
  R.planLibraryImport('x.json', JSON.stringify({ ...out, gene_sets: [noComp] }), fresh);
} catch (e) {
  err = e.message;
}
eq(err, 'Missing key · component', "a gene set not in sclab's shape refused on Import");

console.log(`test-references: ${n} checks passed`);
