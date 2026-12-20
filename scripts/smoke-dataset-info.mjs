// Dataset info on the real backend (Pyodide, the self-hosted bundle, the worker's reply path; docs/contracts/dataset-info.md):
// dataset_info.get on a fresh dataset (row column found, nothing written, the checklist's counts with the app's own
// rules from src/lib/datasetInfo.ts), dataset-level fields and per-sample maps written through the step as the editor
// sends them (step.run "dataset_info"), Mixed after a copy from a column that varies within a row, a bad value refused
// without writing, the checklist counting up, the History entries (one burst row), session code, an .h5ad export
// reopened with the info intact, and the History replayed on the reopened source.
//
//   node scripts/smoke-dataset-info.mjs path/to/data.h5ad     (categorical obs columns, e.g. synthetic_3k.h5ad)
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { rpcReply } from './pyfiles.mjs';

const data = process.argv[2];
if (!data) throw new Error('usage: node scripts/smoke-dataset-info.mjs path/to/data.h5ad');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// the app's pure rules (checklist, maps, bursts)
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'dsinfo-smoke-'));
await build({ configFile: false, root, logLevel: 'warn', build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/datasetInfo.ts'), formats: ['es'], fileName: 'dsinfo' } } });
const D = await import(pathToFileURL(join(out, 'dsinfo.js')).href);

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
const fails = async (method, params) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  return res.ok ? null : res.error;
};
let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};

py.FS.mkdirTree('/data');
py.FS.writeFile('/data/src.h5ad', readFileSync(data));
await call('packages.offer', { optional: manifest.optional ?? {} });
const ins = await call('dataset.inspect', { path: '/data/src.h5ad' });
const open = (path = '/data/src.h5ad') => call('dataset.open', { path, name: basename(data), max_barcodes: ins.can_cap_barcodes ? 50_000 : null });
const s0 = await open();
console.log(`opened ${s0.n_obs} x ${s0.n_vars}`);

const COLS = ['assay', 'tissue', 'tissue_ontology_term_id', 'disease', 'disease_ontology_term_id', 'sex', 'sex_ontology_term_id', 'donor_id', 'condition', 'cell_type'];
const get = (by) => call('dataset_info.get', { by, columns: COLS });
const count = (g) => D.doneCount(D.checklist(g, g.samples));

// ---------------------------------------------------------------- a fresh dataset
eq((await call('steps.list')).some((x) => x.name === 'dataset_info'), false, 'Edit Dataset Info is not a step panel');
let g = await get();
const by = g.by;
eq([by !== null, g.row_columns.includes(by)], [true, true], `a row column found (${by})`);
eq(Object.keys(g.info).filter((k) => !['cell_type'].includes(k)), [], 'nothing written yet (only columns already there)');
const rows = g.samples.rows;
eq(rows.reduce((a, r) => a + r.n, 0) + g.samples.missing, s0.n_obs, 'the rows\' cells add up');
const c0 = count(g);
console.log(`  checklist before: ${c0} of 15`);
eq(g.fields.some((f) => f.name === 'organism_ontology_term_id'), true, 'fields() drives the editor');

// ---------------------------------------------------------------- dataset-level fields
let last = null;
const save = async (info) => {
  const r = await call('step.run', { step: 'dataset_info', params: { info } });
  eq(r.entry.status, 'success', `saved ${Object.keys(info).join(', ')}`);
  last = r;
  return r;
};
await save({ title: 'Synthetic atlas' });
await save({ description: 'Synthetic cells for a smoke test', organism: 'Homo sapiens', organism_ontology_term_id: 'NCBITaxon:9606' });
await save({ genome: [{ assembly: 'GRCh38', annotation: 'Ensembl 116' }], pipeline: { name: 'Cell Ranger', version: '9.0.1' } });
await save({ license: 'CC-BY-4.0', publication_doi: '10.1000/synthetic.0001', accessions: [{ db: 'GEO', id: 'GSE000001' }], contact: 'someone@example.org', contributors: [{ name: 'Ada Example' }] });
const bad = await fails('step.run', { step: 'dataset_info', params: { info: { title: 'Ignored', tissue: { from: 'no_such_column' } } } });
eq([bad?.type, /no_such_column/.test(bad?.message ?? '')], ['ValueError', true], `a bad mapping refused (${bad?.message})`);
g = await get(by);
eq(g.info.title, 'Synthetic atlas', 'nothing of the refused save written');
eq([g.info.organism, g.info.organism_ontology_term_id, g.info.license], ['Homo sapiens', 'NCBITaxon:9606', 'CC-BY-4.0'], 'read back');
const c1 = count(g);
eq(c1, c0 + 9, 'the 9 dataset-level items count');

// ---------------------------------------------------------------- per-sample maps, as the Samples tab builds them
const map = (f) => Object.fromEntries(rows.map((r, i) => [r.key, f(r, i)]));
await save({
  assay: D.sampleMap(g.samples, 'assay', map(() => "10x 3' v3")),
  tissue: D.sampleMap(g.samples, 'tissue', map(() => 'lung')),
  tissue_ontology_term_id: D.sampleMap(g.samples, 'tissue_ontology_term_id', map(() => 'UBERON:0002048')),
  sex_ontology_term_id: { from: by, map: map(() => 'PATO:0000383') },
  disease_ontology_term_id: { from: by, map: map(() => 'PATO:0000461') },
  donor_id: { from: by, map: map((r, i) => `donor${i + 1}`) },
});
g = await get(by);
eq(g.samples.values.tissue, rows.map(() => 'lung'), 'Tissue: every row');
eq(g.samples.values.donor_id, rows.map((r, i) => `donor${i + 1}`), 'Donor: one per row');
const cellTypeDone = g.checklist.find((c) => c.field === 'cell_type')?.status === 'present';
eq(count(g), 14 + (cellTypeDone ? 1 : 0), 'per-sample items count');

// Copy from column: a column that varies within a row stays as is (Mixed)
const other = g.row_columns.find((c) => c !== by && !['condition', 'donor_id', 'assay', 'tissue'].includes(c));
eq(typeof other, 'string', `a column to copy from (${other})`);
{
  const src = await call('dataset_info.samples', { by, columns: [other] });
  const spec = D.copySpec(g.samples, other, src.values[other]);
  await save({ condition: spec });
  const cs = (await call('dataset_info.samples', { by, columns: ['condition'] })).values.condition;
  eq(cs.map((v) => (D.isMixed(v) ? 'mixed' : typeof v)), src.values[other].map((v) => (D.isMixed(v) ? 'mixed' : typeof v)), `Copy from column ${other}: Mixed where it varies`);
  // edit one Mixed row: the confirm's numbers, then the map
  const mi = cs.findIndex((v) => D.isMixed(v));
  eq(mi >= 0, true, 'a Mixed row');
  {
    const hit = D.mixedHit({ ...g.samples, values: { condition: cs } }, 'condition', { [rows[mi].key]: 'treated' });
    eq([hit.set, hit.cells], [[rows[mi].key], rows[mi].n], 'Mixed: the confirm names the row and its cells');
    eq(D.INFO_TEXT.setConfirm('Condition', hit.cells, hit.set), `Set Condition for all ${rows[mi].n.toLocaleString('en-US')} cells in ${rows[mi].key}?`, 'the confirm text');
    await save({ condition: D.sampleMap({ ...g.samples, values: { condition: cs } }, 'condition', { [rows[mi].key]: 'treated' }) });
    const after = (await call('dataset_info.samples', { by, columns: ['condition'] })).values.condition;
    eq(after[mi], 'treated', 'the Mixed row set');
  }
}
// no batch field: batches are marked by batch_condition only (a write of one is refused); sclab hints at an obs "batch"
// column in the batch_condition check, never anything else
eq(g.fields.some((f) => f.name === 'batch'), false, 'batch is not a field');
const refused = await fails('step.run', { step: 'dataset_info', params: { info: { batch: 'b1' } } });
eq(refused && /batch/.test(refused.message), true, 'a batch write is refused');
const HINT = "the 'batch' column looks like one; add it to batch_condition";
const bc = (await get(by)).checklist.find((c) => c.field === 'batch_condition');
eq(bc.message === '' || bc.message === HINT, true, 'batch_condition check: no message, or sclab\'s hint');

// ---------------------------------------------------------------- History, code
const hist = last.summary.history;
const infoEntries = hist.filter((e) => e.step === 'Edit Dataset Info' && e.status !== 'failed');
eq(infoEntries.every((e) => e.params && typeof e.params.info === 'object'), true, 'History records {"info": ...}');
eq(hist.filter((e) => e.step === 'Edit Dataset Info').length, infoEntries.length, 'the refused save left no History entry');
eq(D.bursts(hist).filter((b) => hist[b[0]].step === 'Edit Dataset Info').map((b) => b.length), [infoEntries.length], 'one burst row for every save');
const code = (await call('session.code')).code;
eq(code.includes('dataset_info.write('), true, 'session code: sclab.dataset_info.write');
const final = await get(by);
const cFinal = count(final);

// ---------------------------------------------------------------- export .h5ad, reopen
await call('dataset.export_h5ad', { path: '/data/out.h5ad' });
await call('dataset.inspect', { path: '/data/out.h5ad' });
await open('/data/out.h5ad');
const re = await get(by);
eq([re.info.title, re.info.license, re.info.publication_doi, re.info.accessions], [final.info.title, final.info.license, final.info.publication_doi, final.info.accessions], 'export: the info survives');
eq(re.info.genome, final.info.genome, 'export: genome');
eq(re.samples.values.donor_id, final.samples.values.donor_id, 'export: per-sample values');
eq(count(re), cFinal, `export: the same checklist (${cFinal} of 15)`);

// ---------------------------------------------------------------- replay on the source
await open();
const rep = await call('session.replay', { entries: hist });
eq(rep.history.filter((e) => e.step === 'Edit Dataset Info' && e.status !== 'failed').length, infoEntries.length, 'replay: every save');
const rp = await get(by);
eq([rp.info.title, rp.samples.values.donor_id, rp.samples.values.tissue], [final.info.title, final.samples.values.donor_id, final.samples.values.tissue], 'replay: the same info');
eq(count(rp), cFinal, 'replay: the same checklist');
console.log(`\n${n} checks passed\nSMOKE OK`);
process.exit(0);
