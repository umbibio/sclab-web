// The genome registry (src/lib/genomes.ts, docs/contracts/genomes.md), pure, in node (type stripping; synthetic
// entries only): the JS fallbacks of sclab.genomes (the bundled presets() snapshot and its ids, new ids, patterns (prefix / regex, the barnyard guard, counts),
// validation (a bad regex rejected with its entry id), the merge over the built-ins (user wins on the same id,
// duplicates reported, resolved entries), lookups, tags by id (migration of name tags, renames), the guess with the
// user's patterns first and the built-in guesses unchanged, the newer-copy merge of two stores, Import / Export, the
// GFF/GTF sniff), sclab's guess records read as the app's guesses, the tree, the strings.
//
//   node scripts/test-genomes.mjs
import * as G from '../src/lib/genomes.ts';
import * as O from '../src/lib/organisms.ts';

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const T = G.GENOMES_TEXT;
const doc = (parts = {}) => ({ ...G.emptyDoc(), ...parts });
const ids = (prefix, k, digits = 6) => Array.from({ length: k }, (_, i) => `${prefix}${String(200000 + i).padStart(digits, '0')}`);

// ---------------------------------------------------------------- the built-ins (sclab's presets(), the bundled snapshot)
const P = G.PRESETS;
eq(P.genomes.slice(0, 11).map((g) => g.id), ['builtin:GRCh38', 'builtin:GRCh37', 'builtin:GRCm39', 'builtin:GRCm38', 'builtin:mRatBN7.2', 'builtin:GRCz11', 'builtin:BDGP6', 'builtin:WBcel235', 'builtin:TAIR10', 'builtin:R64', 'builtin:Mmul_10'], "sclab's assemblies first");
eq([P.organisms.length, P.strains.length, P.genomes.length, P.genomes.filter((g) => g.organism_level).length], [24, 10, 36, 16], '24 organisms, 10 strains, 36 genomes, 16 organism-level');
eq(P.organisms[0], { id: 'builtin:homo-sapiens', name: 'Homo sapiens', taxon_id: '9606', source_kind: 'preset' }, "sclab's organism ids, taxon ids as text");
const r64 = G.genomeById(P, 'builtin:R64');
eq([r64.organism, r64.strain, r64.strain_name, r64.strain_taxon_id, r64.taxon_id, r64.accession, r64.refseq_accession], ['builtin:saccharomyces-cerevisiae', 'builtin:saccharomyces-cerevisiae-s288c', 'S288C', '559292', '4932', 'GCA_000146045.2', 'GCF_000146045.2'], "a genome's strain and accessions");
eq(Object.values(O.ORGANISM_IDS).filter((id) => !G.organismById(P, id)), [], "the guess rules' organisms are sclab's built-ins");
eq([P.organisms.filter((o) => !/^\d+$/.test(o.taxon_id ?? '')), P.organisms.find((o) => o.id === 'builtin:plasmodium-falciparum').taxon_id, G.genomeById(P, 'builtin:3D7').taxon_id], [[], '5833', '5833'], 'every built-in organism has a species-level taxon id');
eq(G.genomeById(P, 'builtin:ME49').id_patterns, [{ prefix: 'TGME49_', label: 'TGME49_' }], 'a strain genome: a prefix pattern');
eq(O.PRESET_GENOMES.filter((g) => !G.genomeById(P, `builtin:${g}`)), [], "the guess rules' presets are sclab's built-ins");
const grch38 = G.genomeById(P, 'builtin:GRCh38');
eq([grch38.organism_name, grch38.taxon_id, grch38[G.ORIGIN], grch38.build_regex], ['Homo sapiens', '9606', 'preset', 'GRCh38|hg38'], 'resolved: organism_name, taxon_id, preset');
eq([P.errors, P.replaced], [[], []], 'the built-ins: no errors');
eq(G.ORIGIN, 'source_kind', "the preset/user marker key (sclab's)");

// ---------------------------------------------------------------- ids
eq(G.newId('genomes', 'ME49 (copy)', []), 'genome:ME49-copy', 'a slug of the name');
eq(G.newId('organisms', 'Toxoplasma gondii', ['organism:Toxoplasma-gondii']), 'organism:Toxoplasma-gondii-2', 'unique');
eq(G.newId('annotations', 'ToxoDB 68', []), 'annotation:ToxoDB-68', 'an annotation');
eq(G.newId('genomes', '  ', []), 'genome:entry', 'no name');
ok(G.isBuiltinId('builtin:ME49') && !G.isBuiltinId('genome:ME49'), 'builtin ids');

// ---------------------------------------------------------------- patterns
eq(G.parsePattern('TGME49_'), { prefix: 'TGME49_' }, 'a prefix stays a prefix');
eq(G.parsePattern('/^TG(ME49|GT1)_\\d+/'), { regex: '^TG(ME49|GT1)_\\d+' }, '/…/: a regex, slashes stripped');
eq([G.patternText({ prefix: 'TGME49_' }), G.patternText({ regex: 'a.b' })], ['TGME49_', '/a.b/'], 'shown');
const pre = G.compilePattern({ prefix: 'TGME49_' });
eq(['TGME49_200010', 'GRCh38_TGME49_1', 'xTGME49_1', 'TGGT1_1', 'TGME49_API01'].map((v) => pre.test(v)), [true, true, false, false, false], "a prefix: then a digit (sclab's rule), also after a non-alphanumeric");
eq(G.compilePattern({ prefix: 'a.b' }).test('axb1'), false, 'a prefix is escaped');
const rx = G.compilePattern({ regex: 'PF3D7_\\d{7}' });
eq(['PF3D7_0100100', 'XPF3D7_0100100'].map((v) => rx.test(v)), [true, false], 'a regex gets the guard');
eq([G.compilePattern({ regex: '(' }), G.compilePattern({ prefix: '' })], [null, null], 'bad regex, empty prefix: nothing');
ok(G.regexError('(') !== '' && G.regexError('a+') === '', 'regexError');
eq(G.countMatches([{ prefix: 'TGME49_' }], [...ids('TGME49_', 3), 'GENE1', 'TGME49_API01']), { matched: 3, total: 5 }, 'the live count (JS)');
eq([G.derivedBuildRegex('ME49', ['me-49']), G.derivedBuildRegex('a.b'), G.derivedBuildRegex(' ')], ['^(?:ME49|me-49)$', '^(?:a\\.b)$', ''], 'a build pattern from the name and aliases');
eq([G.buildMatches({ build_regex: '^(?:ME49)$' }, 'me49'), G.buildMatches({ build_regex: '^(?:ME49)$' }, 'ME49b'), G.buildMatches(grch38, 'GRCh38.p14'), G.buildMatches({ build_regex: null }, 'x')], [true, false, true, false], 'build names: build_regex at the start, any case');
eq(G.countMatches([], ['a']), { matched: 0, total: 1 }, 'no patterns: none');

// ---------------------------------------------------------------- validation
const myOrg = { id: 'organism:Tgondii', name: 'Toxoplasma gondii', taxon_id: '5811', modified: 1 };
const myGen = { id: 'genome:RH88', name: 'RH88', organism: 'organism:Tgondii', aliases: ['RH'], id_patterns: [{ prefix: 'TGRH88_', label: 'RH88 genes' }], modified: 1 };
const badGen = { id: 'genome:bad', name: 'Bad', organism: 'builtin:toxoplasma-gondii', id_patterns: [{ regex: '(' }], modified: 1 };
let errs = G.validate(doc({ organisms: [myOrg], genomes: [myGen, badGen] }));
eq(errs.map((e) => [e.id, e.field, e.index]), [['genome:bad', 'id_patterns', 0]], 'a bad regex rejected with its entry id');
ok(errs[0].message.startsWith('Not a valid pattern · '), '"Not a valid pattern · <detail>"');
errs = G.validate(doc({ organisms: [{ id: 'organism:x', name: '', taxon_id: '12a' }], genomes: [{ id: 'genome:y', name: 'Y', organism: 'organism:none' }], annotations: [{ id: 'annotation:z', genome: 'genome:none', release: '' }] }));
eq(errs.map((e) => [e.id, e.field, e.message]), [
  ['organism:x', 'name', T.nameRequired],
  ['organism:x', 'taxon_id', 'Use digits only'],
  ['genome:y', 'organism', 'No such entry · organism:none'],
  ['annotation:z', 'release', T.releaseRequired],
  ['annotation:z', 'genome', 'No such entry · genome:none'],
], 'names, taxon digits, references');
eq(G.validate(doc({ genomes: [myGen, myGen], organisms: [myOrg] })).map((e) => e.message), ['Id used twice · genome:RH88'], 'duplicate ids');
eq(G.entryErrors('organisms', { id: 'organism:n', name: 'N' }).length, 0, 'an organism without a taxon is fine');

// ---------------------------------------------------------------- merge
const copy = { id: 'genome:ME49-copy', name: 'ME49 (copy)', organism: 'builtin:toxoplasma-gondii', aliases: [], id_patterns: [{ prefix: 'TGME49_' }], modified: 2 };
const over = { id: 'builtin:GT1', name: 'GT1', organism: 'builtin:toxoplasma-gondii', aliases: ['GT-1'], id_patterns: [{ prefix: 'TGGT1_' }], modified: 3 };
const ann = { id: 'annotation:ToxoDB-68', genome: 'genome:ME49-copy', release: 'ToxoDB 68', table: 'lib://x', modified: 4 };
const same = { id: 'builtin:ME49', name: 'ME49', organism: 'builtin:toxoplasma-gondii', strain: 'builtin:toxoplasma-gondii-me49', accession: 'GCA_000006565.2', refseq_accession: 'GCF_000006565.2', id_patterns: [{ prefix: 'TGME49_' }], source: 'VEuPathDB', modified: 5 };
const user = doc({ organisms: [myOrg], genomes: [myGen, badGen, copy, over, same], annotations: [ann] });
const R = G.merge(user);
eq([R.genomes.find((g) => g.id === 'builtin:ME49')[G.ORIGIN], R.genomes.findIndex((g) => g.id === 'builtin:ME49') > 10], ['preset', true], 'an entry equal to the built-in of its id is that built-in, in its place');
eq(G.genomeById(R, 'genome:RH88'), { id: 'genome:RH88', name: 'RH88', organism: 'organism:Tgondii', strain: null, accession: null, refseq_accession: null, aliases: ['RH'], build_regex: null, id_patterns: [{ prefix: 'TGRH88_', label: 'RH88 genes' }], organism_level: false, source: null, source_kind: 'user', organism_name: 'Toxoplasma gondii', taxon_id: '5811', strain_name: null, strain_taxon_id: null }, "normalized as sclab's load() returns it");
eq(R.genomes.slice(0, 3).map((g) => [g.id, g[G.ORIGIN]]), [['genome:RH88', 'user'], ['genome:ME49-copy', 'user'], ['builtin:GT1', 'user']], "the user's first; the bad one left out");
eq(R.genomes.filter((g) => g.id === 'builtin:GT1').length, 1, 'a user entry with a built-in id overrides it');
eq(R.replaced, ['builtin:GT1'], 'replaced listed');
eq(R.errors.map((e) => e.id), ['genome:bad'], 'errors listed');
eq(R.duplicates, [{ pattern: 'TGME49_', ids: ['genome:ME49-copy', 'builtin:ME49'] }], 'a duplicate pattern reported (the user first)');
const ra = G.annotationById(R, 'annotation:ToxoDB-68');
eq([ra.genome_name, ra.organism_id, ra.taxon_id, ra[G.ORIGIN]], ['ME49 (copy)', 'builtin:toxoplasma-gondii', '5811', 'user'], 'an annotation resolved');
eq(G.genomeById(R, 'genome:RH88').organism_name, 'Toxoplasma gondii', 'a user genome resolved');
eq(G.merge(doc({ genomes: [{ ...myGen, organism: 'organism:gone' }] })).genomes.some((g) => g.id === 'genome:RH88'), false, 'a reference to nothing: left out');

// ---------------------------------------------------------------- lookups, tags by id
eq([G.findGenome(R, 'rh88')?.id, G.findGenome(R, 'RH')?.id, G.findGenome(R, 'hg19')?.id, G.findGenome(R, 'GRCh38.p14')?.id, G.findGenome(R, 'nope')], ['genome:RH88', 'genome:RH88', 'builtin:GRCh37', 'builtin:GRCh38', null], 'a typed name: by name, alias, build pattern');
eq(G.tagIds(['GRCh38', 'ME49', 'mm10', 'TgRH88', 'builtin:GRCm39', 'GRCh38']), ['builtin:GRCh38', 'builtin:ME49', 'mm10', 'TgRH88', 'builtin:GRCm39'], "migration: a built-in's name becomes its id; the rest stays plain text");
eq([G.tagLabel('builtin:GRCh38'), G.tagLabel('TgRH88'), G.tagOrganism('builtin:ME49'), G.tagOrganism('TgRH88')], ['GRCh38', 'TgRH88', 'Toxoplasma gondii', null], 'labels and organisms; plain text has none');
const renamed = G.merge(doc({ organisms: [myOrg], genomes: [{ ...myGen, name: 'RH88 v2' }] }));
eq(G.tagLabel('genome:RH88', renamed), 'RH88 v2', 'a rename shows everywhere (tags keep the id)');
eq(G.tagLabel('genome:gone', renamed), 'genome:gone', 'an id without an entry: as it is');

// ---------------------------------------------------------------- the guess
const strip = (g) => (g ? g.map(({ genome_id, ...x }) => (void genome_id, x)) : g);
const cases = [
  ids('ENSG', 50, 11),
  ids('ENSMUSG', 40, 11),
  [...ids('ENSG', 60, 11), ...ids('ENSMUSG', 40, 11)],
  ids('TGME49_', 30),
  ids('PF3D7_', 30, 7),
  ['GRCh38_CD3E', 'GRCh38_MS4A1', 'GRCh38_LYZ', 'mm10___Cd3e', 'mm10___Ms4a1', 'mm10___Lyz2'],
  ids('ENSGALG', 10, 11),
];
for (const c of cases) eq(strip(O.guessGenes(c, P)), O.guessGenes(c), `built-in guesses unchanged with the built-ins' registry (${c[0]})`);
eq(O.guessGenes(ids('ENSG', 50, 11), P)[0].genome_id, 'builtin:GRCh38', 'with a registry: the genome id');
eq(O.guessGenes(['mm10___Cd3e', 'mm10___Ms4a1', 'mm10___Lyz2'], P)[0].genome_id, 'builtin:GRCm38', 'an alias resolved');
// the user's patterns come first; the same prefix: the user copy wins, the built-in isn't reported as well
const withCopy = G.merge(doc({ genomes: [copy] }));
eq(O.guessGenes(ids('TGME49_', 30), withCopy), [{ organism: 'Toxoplasma gondii', genome: 'ME49 (copy)', evidence: 'TGME49_ gene IDs', confidence: 'high', genome_id: 'genome:ME49-copy' }], 'a user copy with the same prefix wins');
eq(O.guessTags(O.guessGenes(ids('TGRH88_', 30), R)), ['genome:RH88'], "a user genome's pattern: its id as the tag");
eq(O.guessGenes(ids('TGRH88_', 30)), null, 'without the registry: nothing');
eq(O.guessTags(O.guessGenes([...ids('TGRH88_', 20), ...ids('ENSG', 20, 11)], R)), ['genome:RH88', 'builtin:GRCh38'], 'user and built-in together');
eq(O.guessTags(O.guessAnnotation('x.gtf', '#!genome-build RH88\n', R)), ['RH88'], 'a header naming a user genome without a build pattern: plain text (build names match through build_regex only)');
const withBuild = G.merge(doc({ organisms: [myOrg], genomes: [{ ...myGen, build_regex: G.derivedBuildRegex('RH88', ['RH']) }] }));
eq(O.guessTags(O.guessAnnotation('x.gtf', '#!genome-build rh\n', withBuild)), ['genome:RH88'], 'its build pattern names it');
eq(O.guessTags(O.guessFile('t.csv', `gene\n${ids('TGRH88_', 10).join('\n')}\n`, R)), ['genome:RH88'], 'a table with user IDs');
eq(O.guessGenomeColumn(['GRCh38', 'GRCh38', 'mm10'], P).map((g) => g.genome_id), ['builtin:GRCh38', 'builtin:GRCm38'], 'the genome column with ids');
// sclab's guess_genomes records (genomes.guess) as the app's guesses
eq(
  O.fromSclab([{ organism: 'Homo sapiens', genome: null, evidence: 'ENSG prefix', confidence: 'medium', genome_id: 'builtin:homo-sapiens-ensembl' }], P),
  [{ organism: 'Homo sapiens', genome: 'GRCh38', evidence: 'ENSG gene IDs', confidence: 'medium', assumed: true, genome_id: 'builtin:GRCh38' }],
  "sclab's organism-level match: the organism's first assembly, assumed",
);
eq(O.fromSclab([{ organism: 'Toxoplasma gondii', genome: 'ME49', evidence: 'TGME49_ prefix', confidence: 'medium', genome_id: 'builtin:ME49' }], P)[0].genome_id, 'builtin:ME49', 'a strain: its id');
eq(O.fromSclab([{ organism: null, genome: 'hs37d5', evidence: "var['genome']", confidence: 'high', genome_id: null }], P), [{ organism: null, genome: 'hs37d5', evidence: 'the genome column', confidence: 'high' }], 'an unknown build: plain text');
eq(O.fromSclab([{ organism: 'Homo sapiens', genome: null, evidence: 'ENSG prefix', confidence: 'low', genome_id: 'builtin:homo-sapiens-ensembl' }], P, { dropLow: true }), null, 'a file: low left out');
eq(O.guessInput('a.gff3', '##gff-version 3\n##species https://x?id=5811\n#!genome-build ME49\nc\tV\tgene\t1\t2\t.\t+\t.\tID=TGME49_1;Name=a\n'), { ids: ['TGME49_1'], header: { species: 'https://x?id=5811', 'genome-build': 'ME49' }, kind: 'GFF' }, "what sclab reads of a GFF");
eq(O.guessInput('a.csv', 'gene,score\nTGME49_1,2\n').ids, ['TGME49_1', '2'], 'of a table: its cells');

// ---------------------------------------------------------------- two stores: the newer copy wins
const a1 = doc({ genomes: [{ ...myGen, name: 'A', modified: 10 }] });
const b1 = doc({ genomes: [{ ...myGen, name: 'B', modified: 20 }] });
eq(G.mergeNewer(a1, b1).genomes[0].name, 'B', 'the newer wins');
eq(G.mergeNewer(b1, a1).genomes[0].name, 'B', 'either way');
const del = doc({ deleted: { 'genome:RH88': 15 } });
eq(G.mergeNewer(a1, del).genomes, [], 'a tombstone removes an older entry');
const m2 = G.mergeNewer(b1, del);
eq([m2.genomes.length, m2.deleted], [1, {}], 'a newer entry survives the tombstone, which goes');
eq(G.mergeNewer(doc(), doc({ deleted: { x: 5 } })).deleted, { x: 5 }, 'tombstones kept');
eq(G.forSclab(doc({ genomes: [myGen], deleted: { x: 1 } })), { version: 2, organisms: [], strains: [], genomes: [{ id: 'genome:RH88', name: 'RH88', organism: 'organism:Tgondii', aliases: ['RH'], id_patterns: [{ prefix: 'TGRH88_', label: 'RH88 genes' }] }], annotations: [] }, "for sclab's load(): no modified, no tombstones");
eq(G.forSclab(doc({ organisms: [{ id: 'o', name: 'O', taxon_id: 5, extra: 1 }], genomes: [{ id: 'g', name: 'G', organism: 'o', id_patterns: [{ prefix: 'A_', strain: 'x' }] }] })), { version: 2, organisms: [{ id: 'o', name: 'O', taxon_id: '5' }], strains: [], genomes: [{ id: 'g', name: 'G', organism: 'o', id_patterns: [{ prefix: 'A_' }] }], annotations: [] }, 'unknown keys dropped (load() rejects them), a numeric taxon as text');
let threw = '';
try {
  G.readDoc({ version: 7 });
} catch (e) {
  threw = e.message;
}
eq(threw, 'Not a genomes file · version 7', 'a wrong version');
eq(G.readDoc({ version: 2, genomes: [{ id: 'g' }, { name: 'no id' }, 3] }).genomes, [{ id: 'g' }], 'entries without ids dropped');

// ---------------------------------------------------------------- Export / Import
const ex = G.exportDoc(user, true);
eq([ex.genomes.length, ex.annotations[0].table, 'modified' in ex.genomes[0], 'deleted' in ex], [5, undefined, false, false], 'Export, only mine: no file links, no stamps');
eq(G.exportDoc(user, false).genomes.length, 5 + G.PRESETS.genomes.length - 2, 'Export all: the built-ins too (the overridden ones once)');
eq(Object.keys(G.exportDoc(user, false).genomes.at(-1)), ['id', 'name', 'organism', 'strain', 'accession', 'refseq_accession', 'aliases', 'build_regex', 'id_patterns', 'organism_level', 'source'], "a built-in as load() takes it (no derived keys)");
const file = JSON.stringify({
  version: 1,
  organisms: [{ ...myOrg, name: 'T. gondii (theirs)' }, { id: 'organism:Pfal', name: 'Plasmodium', taxon_id: '5833' }, G.PRESETS.organisms[0]],
  genomes: [{ id: 'genome:X', name: 'X', organism: 'organism:Pfal', id_patterns: [{ prefix: 'PFX_' }] }, { id: 'genome:Y', name: 'Y', organism: 'organism:Pfal', id_patterns: [{ regex: '[' }] }],
  annotations: [{ id: 'annotation:a', genome: 'genome:X', release: 'PlasmoDB 68' }],
});
const plan = G.planImport(file, user);
eq(plan.counts, { organisms: 2, strains: 0, genomes: 2, annotations: 1 }, 'the preview counts (built-ins repeated unchanged left out)');
eq(T.preview(plan.counts), '2 organisms, 2 genomes, 1 release', 'the preview line');
eq(T.preview({ organisms: 3, strains: 0, genomes: 5, annotations: 4 }), '3 organisms, 5 genomes, 4 releases', 'the spec example');
eq(T.preview({ organisms: 1, strains: 2, genomes: 1, annotations: 0 }), '1 organism, 2 strains, 1 genome, 0 releases', 'strains named when there are any');
eq(plan.conflicts, [{ section: 'organisms', id: 'organism:Tgondii', name: 'Toxoplasma gondii' }], 'a conflict: same id, other content');
eq(plan.errors.map((e) => e.id), ['genome:Y'], 'a bad regex in the file');
let r1 = G.applyImport(plan, user, new Set(), 99);
eq([r1.added, r1.doc.organisms.find((o) => o.id === 'organism:Tgondii').name], [3, 'Toxoplasma gondii'], 'Keep mine (default): 3 in, mine kept, the bad one left out');
r1 = G.applyImport(plan, user, new Set(['organism:Tgondii']), 99);
eq([r1.added, r1.doc.organisms.find((o) => o.id === 'organism:Tgondii').name, r1.doc.genomes.find((g) => g.id === 'genome:X').modified], [4, 'T. gondii (theirs)', 99], 'Replace: theirs, stamped');
eq(T.imported(11), 'Imported 11 entries', 'the toast');
threw = '';
try {
  G.planImport('{nope', user);
} catch (e) {
  threw = T.cantRead('sclab-genomes.json', e.message);
}
ok(threw.startsWith("Can't read sclab-genomes.json · "), "\"Can't read sclab-genomes.json · <detail>\"");

// ---------------------------------------------------------------- strains, accessions
const rh = { id: 'strain:RH', name: 'RH', organism: 'builtin:toxoplasma-gondii', taxon_id: '383379', modified: 1 };
const onRh = { id: 'genome:RHasm', name: 'RH asm', organism: 'builtin:toxoplasma-gondii', strain: 'strain:RH', accession: 'GCA_000000001.1', modified: 1 };
const S = G.merge(doc({ strains: [rh], genomes: [onRh] }));
eq([G.genomeById(S, 'genome:RHasm').strain_name, G.genomeById(S, 'genome:RHasm').strain_taxon_id, S.strains[0].organism_name, S.strains[0].aliases], ['RH', '383379', 'Toxoplasma gondii', []], 'a user strain resolved');
eq(G.validate(doc({ genomes: [{ ...onRh, strain: 'strain:none' }, { ...onRh, id: 'g2', strain: rh.id, organism: 'builtin:homo-sapiens' }, { ...onRh, id: 'g3', strain: null, accession: 'GCA_1' }, { ...onRh, id: 'g4', strain: null, organism_level: true }], strains: [rh] })).map((e) => [e.id, e.field]), [['genome:RHasm', 'strain'], ['g2', 'strain'], ['g3', 'accession'], ['g4', 'accession']], 'unknown strain, strain of another organism, bad accession, organism-level with one');
eq(G.treeRows(S, 'gca_000000001').map((r) => [r.name, r.strain ?? '']), [['Toxoplasma gondii', ''], ['RH asm', 'RH']], 'the filter: an accession; the genome row shows its strain');
eq(G.treeRows(P, 's288c').map((r) => [r.name, r.strain ?? '']), [['Saccharomyces cerevisiae', ''], ['R64', 'S288C']], 'the filter: a strain name');

// ---------------------------------------------------------------- format v1, migrated on read
const s288c = 'builtin:saccharomyces-cerevisiae-s288c';
const v1 = {
  version: 1,
  organisms: [
    { id: 'organism:RH', name: 'Toxoplasma gondii', taxon_id: '383379', strain: 'RH', modified: 5 },
    { id: 'organism:lab', name: 'Lab species', strain: 'L1', modified: 6 },
    { id: s288c, name: 'Saccharomyces cerevisiae', taxon_id: '559292', strain: 'S288C', modified: 7 },
    { id: 'builtin:plasmodium-falciparum', name: 'Plasmodium falciparum', taxon_id: '36329', strain: null, modified: 8 },
  ],
  genomes: [
    { id: 'genome:RHv1', name: 'RH v1', organism: 'organism:RH', modified: 9 },
    { id: 'genome:L', name: 'L', organism: 'organism:lab', modified: 10 },
    { id: 'builtin:R64', name: 'R64', organism: s288c, aliases: ['sacCer3'], build_regex: 'R64|sacCer3', id_patterns: [], organism_level: false, source: null, modified: 11 },
    { id: 'genome:yeast', name: 'My yeast', organism: s288c, modified: 12 },
  ],
  annotations: [],
};
const m = G.readDoc(v1);
eq(m.version, 2, 'read as v2');
eq(m.organisms.map((o) => [o.id, o.name, o.taxon_id ?? null, o.modified]), [['organism:lab-species', 'Lab species', null, 6], ['builtin:plasmodium-falciparum', 'Plasmodium falciparum', '5833', 8]], 'a new species where none has the name; a built-in stored as is is the current one');
eq(m.strains.map((s) => [s.id, s.name, s.organism, s.taxon_id, s.modified]), [['organism:RH', 'RH', 'builtin:toxoplasma-gondii', '383379', 5], ['organism:lab', 'L1', 'organism:lab-species', null, 6], [s288c, 'S288C', 'builtin:saccharomyces-cerevisiae', '559292', 7]], 'organisms with a strain become strains of the same id');
eq(m.genomes.map((g) => [g.id, g.organism, g.strain ?? null, g.accession ?? null]), [['genome:RHv1', 'builtin:toxoplasma-gondii', 'organism:RH', null], ['genome:L', 'organism:lab-species', 'organism:lab', null], ['builtin:R64', 'builtin:saccharomyces-cerevisiae', s288c, 'GCA_000146045.2'], ['genome:yeast', 'builtin:saccharomyces-cerevisiae', s288c, null]], 'their genomes follow; a built-in genome stored as is gains its accession');
const MM = G.merge(m);
eq([MM.errors, MM.replaced, G.genomeById(MM, 'builtin:R64')[G.ORIGIN], MM.strains.find((s) => s.id === s288c)[G.ORIGIN]], [[], [], 'preset', 'preset'], 'the migrated document loads; the built-ins stay built-in');
eq(G.readDoc(m), m, 'a v2 document reads as it is');
eq(G.planImport(JSON.stringify(v1), G.emptyDoc()).counts, { organisms: 1, strains: 2, genomes: 3, annotations: 0 }, 'Import of a v1 file: migrated, built-ins left out');

// ---------------------------------------------------------------- the GFF/GTF sniff
const gff = ['##gff-version 3', '##species https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=5811', ...ids('TGME49_', 5).map((id) => `chr1\tVEuPathDB\tprotein_coding_gene\t1\t9\t.\t+\t.\tID=${id};Name=x`)].join('\n');
eq(G.sniffAnnotation('ToxoDB-68_TgondiiME49.gff', gff), { taxon_id: '5811', build: 'ME49', id_prefix: 'TGME49_', source: 'VEuPathDB', organism: null, release: 'ToxoDB 68' }, 'a VEuPathDB GFF');
eq(G.sniffLine({ taxon_id: '5811', build: 'ME49', id_prefix: 'TGME49_' }), 'Read from the file: taxon 5811 · build ME49 · IDs start with TGME49_', 'the muted line');
const gtf = ['#!genome-build GRCh38.p14', '#!organism Homo sapiens', ...ids('ENSG', 3, 11).map((id) => `1\tensembl\tgene\t1\t9\t.\t+\t.\tgene_id "${id}"; gene_name "X";`)].join('\n');
eq(G.sniffAnnotation('Homo_sapiens.GRCh38.116.gtf.gz', gtf), { taxon_id: null, build: 'GRCh38', id_prefix: 'ENSG', source: 'ensembl', organism: 'Homo sapiens', release: null }, 'an Ensembl GTF');
eq(G.sniffLine({ taxon_id: null, build: null, id_prefix: null }), '', 'nothing read: no line');

// ---------------------------------------------------------------- the tree
const tree = G.treeRows(R);
eq(tree[0], { section: 'organisms', id: 'organism:Tgondii', name: 'Toxoplasma gondii', depth: 0, builtin: false, parent: true }, 'Mine first');
eq(tree.slice(0, 2).map((r) => r.name), ['Toxoplasma gondii', 'RH88'], 'organism › genome');
const toxo = tree.findIndex((r) => r.id === 'builtin:toxoplasma-gondii');
eq(tree.slice(toxo, toxo + 6).map((r) => [r.depth, r.name, r.builtin]), [[0, 'Toxoplasma gondii', true], [1, 'GT1', false], [1, 'ME49 (copy)', false], [2, 'ToxoDB 68', false], [1, 'ME49', true], [0, 'Leishmania major', true]], 'Mine first within each level; releases under genomes; Built-in marked');
eq(G.treeRows(R, 'tgrh88').map((r) => r.name), ['Toxoplasma gondii', 'RH88'], 'the filter: a pattern, with its ancestors');
eq(G.treeRows(R, '9606').map((r) => r.name), ['Homo sapiens', 'GRCh38', 'GRCh37', 'Homo sapiens (Ensembl)'], 'the filter: a taxon id');
eq(G.treeRows(R, '', 'mine').map((r) => [r.depth, r.name, r.builtin]), [[0, 'Toxoplasma gondii', false], [1, 'RH88', false], [0, 'Toxoplasma gondii', true], [1, 'GT1', false], [1, 'ME49 (copy)', false], [2, 'ToxoDB 68', false]], 'Mine: built-in rows only as ancestors (the entry equal to the built-in is the built-in)');
ok(G.treeRows(R, '', 'builtin').every((r) => r.builtin || r.depth === 0), 'Built-in: built-ins');
eq(G.treeRows(P, '', 'mine'), [], 'no entries of my own');

// ---------------------------------------------------------------- strings
eq(T.deleteConfirm('ME49', 4, 2, null), 'Delete ME49? · used by 4 files and 2 datasets · their tags stay as plain text', 'Delete, with usage');
eq(T.deleteConfirm('Toxoplasma gondii', 4, 2, 2), 'Delete Toxoplasma gondii? · used by 4 files and 2 datasets · their tags stay as plain text · and its 2 genomes', 'an organism adds its genomes');
eq(T.deleteConfirm('RH88', 0, 0, null), 'Delete RH88?', 'unused');
eq(T.deleteConfirm('RH88', 1, 0, null), 'Delete RH88? · used by 1 file · their tags stay as plain text', 'one file');
eq(T.matches(8104, 8322, 'pbmc-12k'), 'Matches 8,104 of 8,322 genes in pbmc-12k', 'the test line');
eq(T.genes(8104), '8,104 genes', 'a row count');
eq(T.added('ME49', 'ToxoDB 68'), 'Added ME49 · ToxoDB 68', 'the GFF toast');
eq(T.copyName('ME49'), 'ME49 (copy)', 'Duplicate to edit');
eq(T.alsoUsedBy('GT1'), 'Also used by GT1', 'a duplicate pattern');
eq(T.replaces('ME49'), 'Replaces the built-in ME49', 'replaces');
eq([T.prefixHint, T.speciesWide], ['Followed by a digit · use a regex for other IDs', 'Species-wide IDs'], 'the new strings');
ok(G.taxonUrl(5811).endsWith('id=5811') && G.taxonUrl('', 'Toxoplasma gondii').includes('term=Toxoplasma%20gondii'), 'Look up ↗');

console.log(`test-genomes: ${n} checks passed`);
