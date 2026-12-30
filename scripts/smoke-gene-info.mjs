// Gene info on the real backend (Pyodide, the self-hosted bundle, the worker's reply path; docs/contracts/gene-info.md):
// a synthetic GFF3 whose gene IDs are the dataset's var_names (gene0, gene1, ...) is scanned, previewed and made into a
// gene table (gene_table.*); the table, saved as the browser library keeps it (/files/<sha256>/<name>), is attached with
// Attach gene info (panel_state, run, Keep both), then the History is replayed on the reopened dataset. Then a gzipped
// GTF with versioned IDs ("gene0.1") is made and attached (matched by the IDs without versions).
//
//   node scripts/smoke-gene-info.mjs path/to/data.h5ad     (var_names gene0..geneN, e.g. synthetic_3k.h5ad)
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { rpcReply } from './pyfiles.mjs';

const data = process.argv[2];
if (!data) throw new Error('usage: node scripts/smoke-gene-info.mjs path/to/data.h5ad');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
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
/** a file as the browser library holds it (the worker mounts /files/<sha256>/<name>) */
const libFile = (name, bytes) => {
  const sha = createHash('sha256').update(bytes).digest('hex');
  py.FS.mkdirTree(`/files/${sha}`);
  py.FS.writeFile(`/files/${sha}/${name}`, bytes);
  return `/files/${sha}/${name}`;
};

py.FS.mkdirTree('/data');
py.FS.writeFile('/data/src.h5ad', readFileSync(data));
await call('packages.offer', { optional: manifest.optional ?? {} });
const info = await call('dataset.inspect', { path: '/data/src.h5ad' });
const open = () => call('dataset.open', { path: '/data/src.h5ad', name: basename(data), max_barcodes: info.can_cap_barcodes ? 50_000 : null });
const s = await open();
const genes = (await call('var.table', { limit: s.n_vars, columns: [] })).rows.map((r) => String(r[0]));
console.log(`opened ${s.n_obs} x ${s.n_vars}, var_names ${genes.slice(0, 3).join(', ')}, ...`);

// ---------------------------------------------------------------- Make gene table (GFF3)
const sym = (i) => (i % 10 === 9 ? null : `SYM${i}`);
const gff = ['##gff-version 3'];
genes.forEach((g, i) => {
  const name = sym(i);
  gff.push(`chr1\tsynth\tgene\t${1000 + i * 100}\t${1080 + i * 100}\t.\t+\t.\tID=${g}${name ? `;Name=${name}` : ''};description=synthetic%20protein%20${i}`);
  gff.push(`chr1\tsynth\tmRNA\t${1000 + i * 100}\t${1080 + i * 100}\t.\t+\t.\tID=${g}-t1;Parent=${g}`);
});
gff.push(`chr2\tsynth\tgene\t1\t50\t.\t-\t.\tID=${genes[0]};Name=REPEAT`); // a repeated ID: the first row is kept
const gffPath = libFile('synth.gff3', new TextEncoder().encode(gff.join('\n') + '\n'));
const scan = await call('gene_table.scan', { path: gffPath });
eq([scan.format, scan.default_feature, scan.id_default.gene], ['gff3', 'gene', 'ID'], 'scan: GFF3, gene, ID');
eq(scan.features.find((f) => f.type === 'gene').count, genes.length + 1, 'scan: gene count');
const fill = Object.fromEntries(scan.attributes.gene.map((a) => [a.key, Math.round(a.filled * 100)]));
eq([fill.ID, fill.Name, fill.description], [100, 90, 100], 'scan: attribute fill');
const opts = { path: gffPath, feature: 'gene', id_from: 'ID', columns: ['Name', 'description'], location: false };
const pv = await call('gene_table.preview', opts);
eq([pv.header, pv.rows.length, pv.n_rows, pv.repeats], [['ID', 'Name', 'description'], 5, genes.length, 1], 'preview: 5 rows, 1 repeat');
eq(pv.rows[0], [genes[0], 'SYM0', 'synthetic protein 0'], 'preview: the first row kept, attributes decoded');
const made = await call('gene_table.make', opts);
eq([made.name, made.n_rows, made.repeats], ['synth_genes.tsv', genes.length, 1], 'make: synth_genes.tsv');
const tsv = new TextEncoder().encode(made.text);
const table = libFile(made.name, tsv);

// ---------------------------------------------------------------- Genome and Release (Make gene table's two fields)
// the header's guess (sniff_annotation: the dashed Genome suggestion), then the table linked as a new release's gene table
const head = ['##gff-version 3', '#!genome-build SYNTH1', ...gff.slice(1, 5)].join('\n') + '\n';
const sn = await call('genomes.sniff', { name: 'synth.gff3', head, doc: { version: 1, organisms: [], genomes: [], annotations: [] } });
eq([sn.available, sn.build, sn.id_prefix], [true, 'SYNTH1', 'gene'], 'sniff: the header build and the ID prefix');
const doc = {
  version: 1,
  organisms: [{ id: 'organism:synth', name: 'Synthetic organism' }],
  genomes: [{ id: 'genome:SYNTH1', name: 'SYNTH1', organism: 'organism:synth', id_patterns: [{ prefix: 'gene' }] }],
  annotations: [{ id: 'annotation:synthdb-1', genome: 'genome:SYNTH1', release: 'SynthDB 1', table }],
};
const ld = await call('genomes.load', { doc });
eq(ld.errors, [], 'load: the release linked to the table is accepted');
const rel = ld.registry.annotations.find((a) => a.id === 'annotation:synthdb-1');
eq([rel?.genome, rel?.release, rel?.table], ['genome:SYNTH1', 'SynthDB 1', table], "the release carries the made table's path");
eq(ld.registry.genomes.find((g) => g.id === 'genome:SYNTH1')?.id_patterns.map((p) => p.prefix), ['gene'], 'the genome the header names is in the registry');

// ---------------------------------------------------------------- Attach gene info
const STEP = 'attach_gene_info';
eq((await call('steps.list')).some((x) => x.name === STEP), true, 'the step is listed');
const ps = await call('step.panel_state', { step: STEP, params: { path: table } });
eq([ps.reason, ps.gene_info.matched, ps.gene_info.total], [null, genes.length, genes.length], 'panel: every gene matched');
eq(ps.params.id_column.options[0][0], `ID · ${genes.length.toLocaleString('en-US')} matched`, 'panel: ID column option label');
eq(ps.params.columns.value, ['Name', 'description'], 'panel: all columns checked');
eq(ps.params.on_conflict.value, 'replace', 'panel: Replace by default');
eq(ps.gene_info.preview.rows.length, 5, 'panel: preview of 5 matched rows');
const run = await call('step.run', { step: STEP, params: { path: table } });
eq(run.entry.status, 'success', 'run: success');
eq(run.done, `Attached 2 columns to ${genes.length.toLocaleString('en-US')} genes`, 'run: the toast');
const rec = run.entry.params;
eq([rec.path_file, rec.path_sha256?.length, rec.matched, rec.total, rec.added], ['synth_genes.tsv', 64, genes.length, genes.length, ['Name', 'description']], 'History records the file and counts');
const vt = await call('var.table', { limit: 10, columns: ['Name', 'description'] });
eq([vt.rows[0], vt.rows[9][1]], [[genes[0], 'SYM0', 'synthetic protein 0'], null], 'var: Name, description (gene 9 has no name)');
const ps2 = await call('step.panel_state', { step: STEP, params: { path: table, on_conflict: 'keep_both' } });
eq(ps2.gene_info.exists, ['Name', 'description'], 'panel: existing columns tagged');
const kb = await call('step.run', { step: STEP, params: { path: table, on_conflict: 'keep_both', columns: ['Name'] } });
eq(kb.entry.params.added, ['Name_2'], 'Keep both adds Name_2');
const hist = kb.summary.history;
const code = (await call('session.code')).code;
eq(code.includes('sclab.io.read_table(') && code.includes('attach_gene_info(') && code.includes('keep_both'), true, 'session code: sclab\'s read_table and attach_gene_info');

// ---------------------------------------------------------------- replay
await open();
const rep = await call('session.replay', { entries: hist });
eq(rep.history.map((h) => h.step).filter((x) => x === 'Attach Gene Info').length, 2, 'replay: both runs (sclab\'s description)');
eq(['Name', 'description', 'Name_2'].every((c) => rep.var_columns.includes(c)), true, 'replay: the var columns');
const vr = await call('var.table', { limit: 1, columns: ['Name', 'Name_2'] });
eq(vr.rows[0], [genes[0], 'SYM0', 'SYM0'], 'replay: the values');

// ---------------------------------------------------------------- an entry of the app's earlier step (dev.50)
await open();
const sha = createHash('sha256').update(tsv).digest('hex');
const dev50 = { step: 'Attach gene info', status: 'success', params: { path: table, id_column: 'ID', match_on: null, columns: ['Name', 'description'], if_exists: 'replace', source: null, path_file: 'synth_genes.tsv', path_sha256: sha, path_size: tsv.length, matched: genes.length, total: genes.length, added: ['Name', 'description'], added_from: ['Name', 'description'], strip_version: false } };
const rep50 = await call('session.replay', { entries: [dev50] });
eq(rep50.history.map((h) => h.step), ['Attach Gene Info'], 'dev.50 entry: replayed as sclab\'s step');
const v50 = await call('var.table', { limit: 1, columns: ['Name', 'description'] });
eq(v50.rows[0], [genes[0], 'SYM0', 'synthetic protein 0'], 'dev.50 entry: the values');

// ---------------------------------------------------------------- GTF.gz with versioned IDs
const gtf = genes.map((g, i) => `chr1\tsynth\tgene\t${1 + i * 10}\t${8 + i * 10}\t.\t-\t.\tgene_id "${g}.1"; gene_name "G${i}"; tag "a"; tag "b";`);
const gz = libFile('synth.gtf.gz', gzipSync(Buffer.from(gtf.join('\n') + '\n')));
const scan2 = await call('gene_table.scan', { path: gz });
eq([scan2.format, scan2.id_default.gene], ['gtf', 'gene_id'], 'GTF.gz: scanned, gene_id');
const made2 = await call('gene_table.make', { path: gz, feature: 'gene', id_from: 'gene_id', columns: ['gene_name', 'tag'], location: true });
eq([made2.name, made2.header], ['synth_genes.tsv', ['gene_id', 'gene_name', 'tag', 'seqid', 'start', 'end', 'strand']], 'GTF.gz: header with Location');
const t2 = libFile('synth_gtf_genes.tsv', new TextEncoder().encode(made2.text));
const ps3 = await call('step.panel_state', { step: STEP, params: { path: t2 } });
eq([ps3.params.id_column.value, ps3.gene_info.matched], ['gene_id', genes.length], 'versioned IDs match without versions');
const r3 = await call('step.run', { step: STEP, params: { path: t2, columns: ['gene_name', 'tag', 'strand'] } });
const v3 = await call('var.table', { limit: 1, columns: ['gene_name', 'tag', 'strand'] });
eq([r3.entry.params.strip_version, v3.rows[0]], [true, [genes[0], 'G0', 'a,b', '-']], 'GTF attributes attached (repeated tag joined)');

// ---------------------------------------------------------------- NCBI-style GFF3 (sclab dev99: a child's product=)
const ncbi = ['##gff-version 3', ...genes.slice(0, 4).flatMap((g, i) => [
  `chr1\tRefSeq\tgene\t${1 + i * 10}\t${8 + i * 10}\t.\t+\t.\tID=gene-${g};Name=gene-n${i}${i === 0 ? ';description=own%20text' : ''}`,
  `chr1\tRefSeq\tmRNA\t${1 + i * 10}\t${8 + i * 10}\t.\t+\t.\tID=rna-${g}.1;Parent=gene-${g};product=protein%20${i}`,
])];
const nf = libFile('ncbi.gff3', new TextEncoder().encode(ncbi.join('\n') + '\n'));
const scan3 = await call('gene_table.scan', { path: nf });
eq(scan3.description.gene, { filled: 1, sample: 'own text', source: 'product (mRNA)', keys: ['description'] }, "NCBI GFF3: every gene a Description, from product (mRNA)");
const pv3 = await call('gene_table.preview', { path: nf, feature: 'gene', id_from: 'Name', columns: ['ID', 'description'], location: false });
eq(pv3.rows.slice(0, 2), [['gene-n0', `gene-${genes[0]}`, 'own text'], ['gene-n1', `gene-${genes[1]}`, 'protein 1']], 'NCBI GFF3: ID from Name kept whole, the own description first, else the product');
// ---------------------------------------------------------------- gene aliases (specs gene-aliases.md; sclab dev114)
// the file's genes 0..9 are current ids; 10..14 were renamed (made-up new ids); the rest are unknown to these tables
{
  await open();
  const cur = genes.slice(0, 10);
  const renamed = genes.slice(10, 15);
  const newIds = renamed.map((_, k) => `SYNNEW_${k}`);
  const g3 = ['##gff-version 3', ...[...cur, ...newIds].map((g, i) => `c1\tSynDB\tprotein_coding_gene\t${i * 10 + 1}\t${i * 10 + 8}\t.\t+\t.\tID=${g};Name=N${i};description=thing%20${i}`)];
  const gffA = libFile('SynDB-9_Xsyn.gff', new TextEncoder().encode(g3.join('\n') + '\n'));
  const veu = newIds.map((id, k) => `${id}\t${renamed[k]}`).join('\n') + '\n';
  const aliA = libFile('SynDB-9_Xsyn_GeneAliases.txt', new TextEncoder().encode(veu));
  const sg = await call('gene_info.sniff', { path: gffA, name: 'SynDB-9_Xsyn.gff' });
  eq([sg.role, sg.format, sg.n, sg.source, sg.release, sg.genome], ['gene_info', 'gff', 15, 'SynDB', '9', 'Xsyn'], 'sniff: a GFF, its genes and stem');
  const sa = await call('gene_info.sniff', { path: aliA, name: 'SynDB-9_Xsyn_GeneAliases.txt' });
  eq([sa.role, sa.format, sa.n], ['aliases', 'veupathdb', 5], 'sniff: VEuPathDB aliases, the old ids');
  const sb = await call('gene_info.sniff', { path: libFile('notes.txt', new TextEncoder().encode('hello\n')), name: 'notes.txt' });
  eq([sb.role, sb.error], [null, 'not gene info'], 'sniff: not gene info');
  // genes per genome by table membership (sclab dev114's genome=): files, and a hosted release's ids read in the browser
  const m0 = await call('gene_info.members', { blocks: [{ genome: 'Xsyn', path: gffA, aliases: aliA }] });
  eq([m0.blocks[0].n_genes, m0.blocks[0].n_conflict, m0.none.n, m0.none.ids.length, m0.multi.n], [15, 0, s.n_vars - 15, Math.min(10, s.n_vars - 15), 0], 'members: a GFF and its aliases');
  const m1 = await call('gene_info.members', { blocks: [{ genome: 'Xsyn', gene_ids: [...cur, ...newIds], alias_rows: { alias: renamed, gene_id: newIds } }, { genome: 'Ysyn', gene_ids: genes.slice(14, 20) }] });
  eq(m1.blocks.map((x) => [x.n_genes, x.n_conflict]), [[15, 0], [5, 1]], 'members: ids and alias rows from the browser; a gene in both counted as a conflict');
  eq(m1.multi, { n: 1, ids: [genes[14]] }, 'members: the gene in 2 genomes');
  const ck = await call('gene_info.check', { path: gffA, aliases: aliA });
  eq([ck.matched, ck.total, ck.status_counts], [15, s.n_vars, { same: 10, renamed: 5, ambiguous: 0, unknown: s.n_vars - 15 }], 'check: the dry run counts');
  const all = { alignment_release: '', genes: null, id_column: null, on_conflict: 'replace' };
  const r = await call('step.run', { step: STEP, params: { ...all, path: gffA, aliases: aliA, alignment_release: 'SynDB 8', genome: 'Xsyn', columns: ['symbol', 'description'] } });
  const px = r.entry.params.provenance;
  eq([px.genome, px.status_counts, px.n_tagged, px.n_conflict], ['Xsyn', { same: 10, renamed: 5, ambiguous: 0, unknown: 0 }, 15, 0], 'run with genome=: provenance, n_tagged');
  const v = await call('var.table', { offset: 10, limit: 1, columns: ['gene_id_status', 'gene_id_current', 'gene_id_targets', 'gene_genome'] });
  eq(v.rows[0].slice(1).sort(), ['SYNNEW_0', 'SYNNEW_0', 'Xsyn', 'renamed'].sort(), 'run: gene_id_status, gene_id_current, gene_id_targets, gene_genome');
  // a second genome without aliases: aliases '' given (the session keeps the last run's values); a conflict
  const yt = libFile('SynDB-9_Ysyn.genes.tsv', new TextEncoder().encode(['gene_id\tname', ...genes.slice(14, 20).map((g, k) => `${g}\ty${k}`)].join('\n') + '\n'));
  const r2 = await call('step.run', { step: STEP, params: { ...all, path: yt, aliases: '', genome: 'Ysyn', id_column: 'gene_id', columns: ['name'] } });
  const py = r2.entry.params.provenance;
  eq([py.genome, py.aliases, py.status_counts ?? null, py.n_tagged, py.n_conflict], ['Ysyn', null, null, 5, 1], 'second genome: no aliases, no status counts, its genes tagged, 1 conflict');
  eq(['symbol', 'gene_genome'].every((c) => r2.entry.params.added.includes(c)), true, `name written as symbol, gene_genome (${r2.entry.params.added})`);
  const tags = await call('var.table', { offset: 14, limit: 2, columns: ['gene_genome'] });
  eq(tags.rows.map((x) => x[1]), ['Xsyn', 'Ysyn'], 'gene_genome: the first genome keeps the shared gene');
}

console.log(`\n${n} checks passed\nSMOKE OK`);
