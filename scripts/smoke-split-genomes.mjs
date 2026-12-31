// Split genomes on the real backend (Pyodide, the self-hosted bundle, the worker's reply path;
// docs/contracts/split-genomes.md): a tiny synthetic dataset with prefixed gene IDs (GRCh38_ENSG9…, Pf_PF3D7_99…, two
// extra sequences), made in the Pyodide FS, is opened; detect, split (with gene_name), gene lists matched on gene_id,
// Attach gene info per genome (by the gene_genome tag), then the History replayed on the reopened file.
//
//   node scripts/smoke-split-genomes.mjs
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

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
const libFile = (name, text) => {
  const bytes = new TextEncoder().encode(text);
  const sha = createHash('sha256').update(bytes).digest('hex');
  py.FS.mkdirTree(`/files/${sha}`);
  py.FS.writeFile(`/files/${sha}/${name}`, bytes);
  return `/files/${sha}/${name}`;
};

const host = Array.from({ length: 20 }, (_, i) => `ENSG9${String(i).padStart(10, '0')}`);
const para = Array.from({ length: 8 }, (_, i) => `PF3D7_99${String(i).padStart(5, '0')}`);
const extras = ['tdTomato', 'GFP'];
const names = [...host.map((g) => `GRCh38_${g}`), ...para.map((g) => `Pf_${g}`), ...extras];
const HS = 'Homo_sapiens.GRCh38';
const PF = 'Pfalciparum3D7';

py.FS.mkdirTree('/data');
py.globals.set('NAMES_JSON', JSON.stringify(names));
await py.runPythonAsync(`
import json
import anndata as ad, numpy as np, pandas as pd, scipy.sparse as sp
_names = json.loads(NAMES_JSON)
_x = np.random.default_rng(0).poisson(1.0, (12, len(_names))).astype(np.float32)
_a = ad.AnnData(sp.csr_matrix(_x), obs=pd.DataFrame(index=[f"c{i}" for i in range(12)]), var=pd.DataFrame(index=_names))
_a.write_h5ad("/data/mixed.h5ad")
`);
await call('packages.offer', { optional: manifest.optional ?? {} });
const info = await call('dataset.inspect', { path: '/data/mixed.h5ad' });
const open = () => call('dataset.open', { path: '/data/mixed.h5ad', name: 'mixed.h5ad', max_barcodes: info.can_cap_barcodes ? 50_000 : null });
const var_ = async (columns) => (await call('var.table', { offset: 0, limit: names.length, columns })).rows.map((r) => r.slice(1));
const s = await open();
eq(s.n_vars, names.length, 'opened the synthetic prefixed dataset');
eq((await call('steps.list')).some((x) => x.name === 'split_genomes'), false, 'not in the step list (Attach gene info runs it)');

// the Genomes page's document with no user entries
const registry = { version: 1, organisms: [], genomes: [], annotations: [] };
const { rows, name_column } = await call('genomes.detect_prefixes', { registry, reference: null });
eq(name_column, 'gene_name', 'detect: the name column a split writes');
eq(rows.map((r) => [r.prefix, r.n, r.how, r.needs_split]), [['GRCh38_', 20, 'id pattern', true], ['Pf_', 8, 'id pattern', true], ['', 2, 'none', false]], 'detect: two prefixes and the rest');
eq([!!rows[0].genome, !!rows[1].genome, rows[2].genome], [true, true, null], 'detect: a genome for each prefix');

const run = await call('step.run', { step: 'split_genomes', params: { prefixes: { GRCh38_: HS, Pf_: PF, '': 'extra' }, name_column: true, registry } });
const p = run.entry.params;
eq([run.entry.step, run.entry.status], ['Split Genomes', 'success'], 'split: run');
eq(p.rows.map((r) => [r.prefix, r.n]), [['GRCh38_', 20], ['Pf_', 8], ['', 2]], 'split: rows');
eq([p.counts, p.n_unmapped, p.n_extra, p.duplicates.n, p.added], [{ [HS]: 20, [PF]: 8, extra: 2 }, 0, 2, 0, ['gene_id', 'gene_genome', 'gene_name']], 'split: the recorded counts');
const split = await var_(['gene_id', 'gene_genome', 'gene_name']);
eq([split[0], split[20], split[28]], [[host[0], HS, host[0]], [para[0], PF, para[0]], ['tdTomato', 'extra', 'tdTomato']], 'var: gene_id, gene_genome, gene_name');
const found = await call('gene_sets.match', { genes: [host[0], para[0], 'NOPE1'] });
eq([found.matched, found.unmatched, found.key], [[names[0], names[20]], ['NOPE1'], 'gene_id'], 'a pasted list: on gene_id');
const scored = await call('step.run', { step: 'gene_set_scores', params: { sets: [{ id: 'gene_set:Syn', name: 'Syn', kind: 'qc', component: null, genes: host.slice(0, 5), source: { kind: 'custom' } }] } });
eq([scored.entry.status, scored.entry.params.gene_key], ['success', 'gene_id'], 'gene set scores: on gene_id, recorded');

const table = (name, ids, sym) => libFile(name, ['gene_id\tname', ...ids.map((g, i) => `${g}\t${sym}${i}`)].join('\n') + '\n');
const hs = table('hs.genes.tsv', host.slice(0, 15), 'H');
const pf = table('pf.genes.tsv', para, 'P');
const members = await call('gene_info.members', { blocks: [{ genome: HS, path: hs }, { genome: PF, path: pf }], key: 'gene_id' });
eq(members.blocks.map((b) => b.n_genes), [15, 8], 'members on gene_id');
const all = { columns: ['name'], on_conflict: 'replace', aliases: '', alignment_release: '', genes: null, id_column: 'gene_id' };
const a = await call('step.run', { step: 'attach_gene_info', params: { ...all, path: hs, genome: HS, key: 'gene_id' } });
const pa = a.entry.params.provenance;
eq([a.entry.params.matched, pa.n_selected, pa.selected_by, pa.n_extra], [15, 20, 'tag', 2], 'attach by tag: the tagged genes, extras skipped');
const b = await call('step.run', { step: 'attach_gene_info', params: { ...all, path: pf, genome: PF } });
eq([b.entry.params.key, b.entry.params.matched], ['gene_id', 8], 'attach with no key: gene_id, recorded');
const symbols = await var_(['symbol']);
eq([symbols[0][0], symbols[19][0], symbols[20][0], symbols[28][0]], ['H0', null, 'P0', null], 'var: symbol per genome');

await open();
const rep = await call('session.replay', { entries: b.summary.history });
eq(rep.history.map((h) => [h.step, h.status]), ['Split Genomes', scored.entry.step, 'Attach Gene Info', 'Attach Gene Info'].map((s) => [s, 'success']), 'replay: the split, the scores and both runs');
eq(await var_(['gene_id', 'gene_genome', 'gene_name']), split, 'replay: gene_id, gene_genome, gene_name');
eq(await var_(['symbol']), symbols, 'replay: the attached values');

console.log(`\nSPLIT GENOMES SMOKE OK · ${n} checks`);
process.exit(0);
