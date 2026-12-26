// The Genomes page on the real backend (Pyodide, the self-hosted bundle, the worker's reply path;
// docs/contracts/genomes.md): genomes.features / presets (equal to the bundled snapshot the page renders with first) /
// load (a refused entry left out with sclab's message; the JS merge agrees on the rest) / check / count (sclab's count on
// the open dataset agrees with the JS fallback for prefixes) / sniff / guess (the user's genome first, ids),
// dataset_info.get with the user's registry; the reference library: references in load / check (and the JS mirror's
// refusal agreeing), summary (assign_summary on the open dataset, by ID patterns and by gene table), Gene Set Scores'
// gene tables by reference (sclab dev97+: gene_table_sources, a GTF, a TSV gene table and a GFF3 made with "ID from" ID
// recorded and replayed, one that holds another table recorded without a source, the run going on; a replay reading
// them again or refusing), gene_ids (gtf_gene_ids of a text), gene_sets.validate
// / parse / match, gene_sets.go (read_obo + read_gaf + go_collections on files in the FS).
//
//   node scripts/smoke-genomes.mjs path/to/data.h5ad
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { rpcReply } from './pyfiles.mjs';

const data = process.argv[2];
if (!data) throw new Error('usage: node scripts/smoke-genomes.mjs path/to/data.h5ad');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'genomes-smoke-'));
await build({ configFile: false, root, logLevel: 'warn', build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: { genomes: join(root, 'src/lib/genomes.ts'), references: join(root, 'src/lib/references.ts') }, formats: ['es'], fileName: (_f, name) => `${name}.js` } } });
const G = await import(pathToFileURL(join(out, 'genomes.js')).href);
const R = await import(pathToFileURL(join(out, 'references.js')).href);

const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const lock = JSON.parse(readFileSync(base + 'sclab-lock.json', 'utf8'));
const py = await loadPyodide({ indexURL: base, lockFileContents: lock, packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');

const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}\n${res.error.traceback ?? ''}`);
  return res.result;
};
let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};

// ---------------------------------------------------------------- the registry
eq(await call('genomes.features'), { available: true }, 'sclab.genomes in Pyodide');
const presets = (await call('genomes.presets')).registry;
eq(G.fromWire(presets).genomes.map((g) => g.id), G.PRESETS.genomes.map((g) => g.id), 'presets() equal the bundled snapshot (ids)');
eq(presets.genomes, G.PRESETS.genomes, 'presets() equal the bundled snapshot (entries)');
eq([presets.version, presets.strains, presets.organisms], [2, G.PRESETS.strains, G.PRESETS.organisms], 'format v2: strains and organisms');
// a v1 document of an earlier version: the app's migration, loaded by sclab
const old = G.readDoc({ version: 1, organisms: [{ id: 'organism:RH', name: 'Toxoplasma gondii', strain: 'RH' }], genomes: [{ id: 'genome:RHv1', name: 'RH v1', organism: 'organism:RH' }] });
const migrated = await call('genomes.load', { doc: G.forSclab(old) });
eq([migrated.errors, migrated.registry.genomes[0].id, migrated.registry.genomes[0].strain_name], [[], 'genome:RHv1', 'RH'], 'a migrated v1 document loads');
const user = {
  ...G.emptyDoc(),
  organisms: [{ id: 'organism:Synth', name: 'Synthetic organism', taxon_id: '99999', modified: 1 }],
  genomes: [
    { id: 'genome:SY1', name: 'SY1', organism: 'organism:Synth', aliases: ['sy-1'], build_regex: G.derivedBuildRegex('SY1', ['sy-1']), id_patterns: [{ prefix: 'gene' }], modified: 2 },
    { id: 'genome:Bad', name: 'Bad', organism: 'organism:Synth', id_patterns: [{ regex: '(?<=a' }], modified: 3 },
    { id: 'builtin:ME49', name: 'ME49', organism: 'builtin:toxoplasma-gondii', strain: 'builtin:toxoplasma-gondii-me49', accession: 'GCA_000006565.2', refseq_accession: 'GCF_000006565.2', id_patterns: [{ prefix: 'TGME49_' }], source: 'VEuPathDB', modified: 4 },
  ],
};
const loaded = await call('genomes.load', { doc: G.forSclab(user) });
eq(loaded.errors.map((e) => e.id), ['genome:Bad'], 'load: a regex Python refuses is left out');
const js = G.merge(user, G.fromWire(presets));
eq(js.errors.map((e) => e.id), ['genome:Bad'], 'the JS merge refuses it too');
eq(loaded.registry.genomes.map((g) => [g.id, g.source_kind]), js.genomes.map((g) => [g.id, g.source_kind]), 'load and the JS merge agree (order, source_kind; ME49 equal to the built-in: preset)');
eq(loaded.registry.genomes[0], js.genomes[0], 'and on the normalized entry');
const chk = await call('genomes.check', { doc: G.forSclab(user), section: 'genomes', entry: { id: 'genome:N', name: 'N', organism: 'organism:Synth', id_patterns: [{ prefix: 'A_' }, { regex: '(?P<x>a)' }] } });
eq([chk.patterns[0], /name its groups/.test(chk.patterns[1] ?? '')], [null, true], "check: Python's regex rules (named groups)");

// ---------------------------------------------------------------- on the dataset
py.FS.mkdirTree('/data');
py.FS.writeFile('/data/src.h5ad', readFileSync(data));
await call('packages.offer', { optional: manifest.optional ?? {} });
const ins = await call('dataset.inspect', { path: '/data/src.h5ad' });
const s0 = await call('dataset.open', { path: '/data/src.h5ad', name: basename(data), max_barcodes: ins.can_cap_barcodes ? 50_000 : null });
console.log(`opened ${s0.n_obs} x ${s0.n_vars}`);
const names = (await call('var.table', { offset: 0, limit: s0.n_vars, columns: [] })).rows.map((r) => String(r[0]));
for (const p of [[{ prefix: 'gene' }], [{ prefix: 'gene1' }, { prefix: 'gene2' }], [{ regex: '^gene\\d{3}$' }], [{ prefix: 'nope' }]]) {
  const c = await call('genomes.count', { patterns: p });
  eq([c.matched, c.total], [G.countMatches(p, names).matched, names.length], `count ${JSON.stringify(p)}: Python and JS agree (${c.matched})`);
}
eq((await call('genomes.count', { patterns: [{ regex: '(' }] })).error?.startsWith("invalid regex '('"), true, 'a bad regex: its error');
const guesses = (await call('genomes.guess', { doc: G.forSclab(user) })).guesses;
eq(guesses[0]?.genome_id, 'genome:SY1', "guess: the user's genome first, by id");
const gff = ['##gff-version 3', '##species https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=5811', ...[0, 1, 2].map((i) => `c\tVEuPathDB\tprotein_coding_gene\t1\t9\t.\t+\t.\tID=TGME49_20001${i};Name=g`)].join('\n');
const sn = await call('genomes.sniff', { name: 'ToxoDB-68_TgondiiME49.gff', head: gff, doc: G.forSclab(user) });
eq([sn.taxon_id, sn.id_prefix, sn.source, sn.organism], ['5811', 'TGME49_', 'VEuPathDB', 'Toxoplasma gondii'], 'sniff');
const fileGuess = (await call('genomes.guess', { doc: G.forSclab(user), ids: [0, 1, 2, 3].map((i) => `TGME49_20001${i}`), header: { 'genome-build': 'sy-1' } })).guesses;
eq(fileGuess.map((g) => g.genome_id), ['genome:SY1', 'builtin:ME49'], "a file's header build (through build_regex) and its ids");
const info = await call('dataset_info.get', { registry: G.forSclab(user) });
eq(Array.isArray(info.checklist), true, 'dataset_info.get with the registry');

// ---------------------------------------------------------------- the reference library
const { matched } = G.countMatches([{ prefix: 'gene' }], names);
const withRefs = { ...user, genomes: user.genomes.filter((g) => g.id !== 'genome:Bad'), references: [{ id: 'reference:sy', name: 'SY', components: [{ genome: 'genome:SY1', annotation: null }], extras: [{ id: 'extra:x', name: 'x', flag: 'marker', genes: [names[0]] }], modified: 5 }] };
const lr = await call('genomes.load', { doc: G.forSclab(withRefs) });
eq([lr.errors, lr.registry.references?.map((r) => [r.id, r.organisms])], [[], [['reference:sy', ['organism:Synth']]]], 'load: the references section');
const twice = { id: 'reference:t', name: 'T', components: [{ genome: 'genome:SY1', annotation: null }, { genome: 'genome:SY1', annotation: null }], extras: [] };
const ck2 = await call('genomes.check', { doc: G.forSclab(withRefs), section: 'references', entry: twice });
const jsReg = G.merge(withRefs, G.fromWire(presets));
const jsErr = G.referenceErrors(twice, new Map(jsReg.genomes.map((g) => [g.id, g])), new Map(jsReg.annotations.map((a) => [a.id, a])));
eq([!!ck2.error, jsErr.length > 0], [true, true], `check: a genome twice refused by sclab (${ck2.error}) and the JS mirror`);
const sum = await call('genomes.summary', { doc: G.forSclab(withRefs), reference: 'reference:sy' });
eq(sum.rows.map((r) => [r.component, r.kind, r.n_genes]), [['genome:SY1', 'genome', matched - 1], ['extra:x', 'extra', 1], [null, null, names.length - matched]], 'summary: assign_summary on the open dataset');
// sclab dev96: a gene table (as the app sends it: {gene_id, gene_name}) instead of the ID patterns; versions stripped
const tableNames = names.slice(1, 4);
const byTable = await call('genomes.summary', { doc: G.forSclab(withRefs), reference: 'reference:sy', gene_tables: { 'genome:SY1': { gene_id: tableNames.map((x, i) => `ID${i}.1`), gene_name: tableNames } } });
eq(byTable.rows.map((r) => [r.component, r.n_genes, r.method, r.n_table]), [['genome:SY1', 3, 'table', 3], ['extra:x', 1, 'list', null], [null, names.length - 4, null, null]], 'summary: by gene table (gene_tables), the extra by its list');
eq(!!(await call('genomes.summary', { doc: G.forSclab(withRefs), reference: 'reference:sy', gene_tables: { 'genome:none': ['x'] } })).error, true, 'summary: gene_tables for no component refused');
// sclab dev97: Gene Set Scores records each gene table by reference ({source, n, sha}); the app's gene_table_sources
// kept where the file reads back (gtf_genes) to the table sent; a replay reads the source again, or refuses
py.FS.writeFile('/data/sy.gtf', tableNames.map((x, i) => `c\tx\tgene\t${i * 10 + 1}\t${i * 10 + 9}\t.\t+\t.\tgene_id "ID${i}.1"; gene_name "${x}";`).join('\n') + '\n');
const gsParams = { sets: [], reference: 'reference:sy', registry: G.forSclab(withRefs), gene_tables: { 'genome:SY1': { gene_id: tableNames.map((x, i) => `ID${i}.1`), gene_name: tableNames } } };
const gs1 = (await call('step.run', { step: 'gene_set_scores', params: { ...gsParams, gene_table_sources: { 'genome:SY1': '/data/sy.gtf' } } })).entry;
const ref1 = gs1.params.gene_tables['genome:SY1'];
eq([ref1.source, ref1.n, /^sha256:[0-9a-f]{64}$/.test(ref1.sha), 'gene_table_sources' in gs1.params], ['/data/sy.gtf', 3, true, false], 'gene_set_scores: the table by reference, the GTF as its source');
const gs2 = (await call('step.run', { step: 'gene_set_scores', params: { ...gsParams, gene_table_sources: { 'genome:SY1': '/data/syn.gaf.missing' } } })).entry;
eq(gs2.params.gene_tables['genome:SY1'].source, null, 'a source that does not read back: none recorded');
const reopen = () => call('dataset.open', { path: '/data/src.h5ad', name: basename(data), max_barcodes: ins.can_cap_barcodes ? 50_000 : null });
await reopen();
eq('pct_counts_genome_SY1' in Object.fromEntries((await call('session.replay', { entries: [gs1] })).obs.map((o) => [o.name, 1])), true, 'replay: the GTF read again, the column written');
await reopen();
const refused = JSON.parse(await rpcReply(py, 'session.replay', { entries: [gs2] }));
eq([refused.ok, refused.error?.message.startsWith('Cannot replay the loaded history here, nothing was applied:'), refused.error?.message.includes('recorded without its source')], [false, true, true], "replay: no source, refused with sclab's reason");
// sclab dev98: a TSV gene table as its own source (the app's gene table file, read as the app reads it: geneIndexOf)
const tsvText = ['gene_id\tgene_name\tdescription', ...tableNames.map((x, i) => `gene-ID${i}.1\t${x}\tprotein ${i}`)].join('\n') + '\n';
py.FS.writeFile('/data/sy_genes.tsv', tsvText);
const tsvParams = { ...gsParams, gene_tables: { 'genome:SY1': R.geneTableWire(R.geneIndexOf(tsvText)) } };
eq(tsvParams.gene_tables['genome:SY1'].gene_id, tableNames.map((_, i) => `ID${i}.1`), 'the app reads the TSV ids without gene-');
const gs3 = (await call('step.run', { step: 'gene_set_scores', params: { ...tsvParams, gene_table_sources: { 'genome:SY1': '/data/sy_genes.tsv' } } })).entry;
eq([gs3.params.gene_tables['genome:SY1'].source, gs3.params.gene_tables['genome:SY1'].sha], ['/data/sy_genes.tsv', ref1.sha], 'a TSV gene table recorded as its source (the same sha as the GTF)');
// a source that holds another table: dropped by the backend, recorded without a source, the run goes on
py.FS.writeFile('/data/other_genes.tsv', `gene_id\tgene_name\nID0.1\t${tableNames[0]}\n`);
const gs4 = await call('step.run', { step: 'gene_set_scores', params: { ...tsvParams, gene_table_sources: { 'genome:SY1': '/data/other_genes.tsv' } } });
eq([gs4.entry.status, gs4.entry.params.gene_tables['genome:SY1'].source, 'pct_counts_genome_SY1' in Object.fromEntries(gs4.summary.obs.map((o) => [o.name, 1]))], ['success', null, true], 'a mismatched source: recorded as null, the run not failed');
// sclab dev99: BioMart's headers, read alike by the app (geneIndexOf) and sclab (read_gene_table): the source kept
const biomart = ['Gene stable ID\tGene name\tGene description', ...tableNames.map((x, i) => `ID${i}.1\t${x}\tp ${i}`)].join('\n') + '\n';
py.FS.writeFile('/data/sy_biomart.tsv', biomart);
const bmTable = R.geneTableWire(R.geneIndexOf(biomart));
const gs5 = (await call('step.run', { step: 'gene_set_scores', params: { ...gsParams, gene_tables: { 'genome:SY1': bmTable }, gene_table_sources: { 'genome:SY1': '/data/sy_biomart.tsv' } } })).entry;
eq([gs5.params.gene_tables['genome:SY1'].source, gs5.params.gene_tables['genome:SY1'].sha, 'gene_table_source_mismatch' in gs5.params], ['/data/sy_biomart.tsv', ref1.sha, false], "a BioMart TSV recorded as its source (the same sha as the GTF)");
// Make gene table from a GFF3 with "ID from" ID (Ensembl ID=gene:…): its TSV and the GFF3 both hold the table
py.FS.writeFile('/data/sy.gff3', ['##gff-version 3', ...tableNames.map((x, i) => `c\tx\tgene\t${i * 10 + 1}\t${i * 10 + 9}\t.\t+\t.\tID=gene:ID${i}.1;Name=${x}`)].join('\n') + '\n');
const made = await call('gene_table.make', { path: '/data/sy.gff3', feature: 'gene', id_from: 'ID', columns: ['Name'] });
eq(made.text.split('\n')[1], `ID0.1\t${tableNames[0]}`, 'Make gene table, ID from ID: the ids without gene:');
py.FS.writeFile('/data/sy_gff_genes.tsv', made.text);
const madeParams = { ...gsParams, gene_tables: { 'genome:SY1': R.geneTableWire(R.geneIndexOf(made.text)) } };
for (const src of ['/data/sy_gff_genes.tsv', '/data/sy.gff3']) {
  const e = (await call('step.run', { step: 'gene_set_scores', params: { ...madeParams, gene_table_sources: { 'genome:SY1': src } } })).entry;
  eq(e.params.gene_tables['genome:SY1'].source, src, `a table made from a GFF3 by ID: ${basename(src)} recorded as its source`);
}
await reopen();
eq('pct_counts_genome_SY1' in Object.fromEntries((await call('session.replay', { entries: [gs3] })).obs.map((o) => [o.name, 1])), true, 'replay: the TSV read again, the column written');
const gtf = ['c\tx\texon\t1\t9\t.\t+\t.\tgene_id "tdTomato"; transcript_id "t1";', 'c\tx\texon\t20\t29\t.\t+\t.\tgene_id "NeoR";'].join('\n');
eq((await call('genomes.gene_ids', { text: gtf })).ids, ['tdTomato', 'NeoR'], 'gene_ids: gtf_gene_ids of the text');
const set = { id: 'gene_set:x', name: 'X', kind: 'qc', component: 'genome:SY1', genes: names.slice(0, 2), source: { kind: 'custom' } };
eq((await call('gene_sets.validate', { items: [set, { ...set, rule: 'x' }] })).errors.map((e) => !!e), [false, true], 'validate: a set fine, an unknown key refused');
eq((await call('gene_sets.parse', { text: `${names[0]}, ${names[1]}\n# c\nNOPE` })).genes, [names[0], names[1], 'NOPE'], 'parse_gene_list');
eq(await call('gene_sets.match', { genes: [names[0], 'NOPE'], var_names: names.slice(0, 5) }), { matched: [names[0]], unmatched: ['NOPE'] }, 'match');
const obo = ['format-version: 1.2', 'data-version: releases/2026-10-01', '', '[Term]', 'id: GO:0008150', 'name: biological_process', 'namespace: biological_process', '', '[Term]', 'id: GO:0000001', 'name: alpha process', 'namespace: biological_process', 'is_a: GO:0008150', ''].join('\n');
const gafRow = (gene) => ['SynDB', gene, gene, '', 'GO:0000001', 'REF:1', 'IEA', '', 'P', '', '', 'gene', 'taxon:1', '20260101', 'SynDB'].join('\t');
py.FS.writeFile('/data/syn.gaf', ['!gaf-version: 2.2', ...names.slice(0, 3).map(gafRow)].join('\n'));
py.FS.writeFile('/data/go-basic.obo', obo);
const go = await call('gene_sets.go', { gaf: '/data/syn.gaf', obo: '/data/go-basic.obo', component: 'genome:SY1', gaf_name: 'syn.gaf', obo_name: 'go-basic.obo' });
eq([go.collections.map((c) => c.id), go.terms, go.genes, go.go_release, go.collections[0].sets[0].genes], [['go:BP:syn.gaf', 'go:MF:syn.gaf', 'go:CC:syn.gaf'], { BP: 1, MF: 0, CC: 0 }, 3, 'releases/2026-10-01', names.slice(0, 3).sort()], 'gene_sets.go: GO collections from a GAF and go.obo');
eq((await call('gene_sets.validate', { items: go.collections })).errors, [null, null, null], 'the collections validate');

console.log(`\n${n} checks passed\nSMOKE OK`);
process.exit(0);
