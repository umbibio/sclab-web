// The picker's storage logic against scripts/fake-s3.mjs (started in this process, so one command does both):
// listing with continuation tokens, folder detection per demo folder, 403 / NoSuchBucket / no-CORS, object sizes,
// folder URL probing with sizes and typed file names, role models and the staging plan. Synthetic data only.
//
//   node scripts/test-s3-fake.mjs
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startFakeS3 } from './fake-s3.mjs';

const dir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'src/lib/storage') + '/';
const s3 = await import(pathToFileURL(dir + 's3.ts').href);
const mtx = await import(pathToFileURL(dir + 'mtx.ts').href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};

const fake = await startFakeS3();
try {
  const loc = (bucket, prefix = '') => s3.parseBucket(prefix ? `${bucket}/${prefix}` : bucket, fake.origin);
  const list = (bucket, prefix = '', token) => s3.listFolder(loc(bucket, prefix), { token });

  // --- root listing: folders (no size, no format but .zarr by name) then files, keys url-decoded ---
  const root = await list('demo');
  eq(root.ok, true, 'root lists');
  eq(root.folders.map((f) => f.name), ['GSM5123-pbmc', 'lung-subset.zarr', 'mixed', 'pbmc-10k-mtx', 'pbmc-3k-v2', 'pbmc-5k-mtx', 'pbmc-renamed', 'samples'], 'root folders');
  eq(root.files.map((f) => f.name), ['README.md', 'cell annotations.csv', 'pbmc-10k_filtered.h5'], 'root files (a space survives url encoding)');
  eq(root.folders.map((f) => s3.formatOf(f.name, 'folder')), [null, 'zarr', null, null, null, null, null, null], 'only the .zarr folder has a name-based format');
  eq(root.files.map((f) => s3.formatOf(f.name)), [null, null, '10x-h5'], 'file formats by name');
  eq(root.next, null, 'root is one page');
  eq(root.files[0].modified.slice(0, 10), '2026-11-02', 'modified date');

  // --- Load more: 2,500 objects in samples/ come in 1,000 + 1,000 + 500 ---
  const p1 = await list('demo', 'samples');
  eq([p1.files.length, p1.next !== null], [1000, true], 'samples page 1');
  const p2 = await list('demo', 'samples', p1.next);
  eq([p2.files.length, p2.next !== null, p2.files[0].name], [1000, true, 'sample_1001_filtered.h5'], 'samples page 2 by token');
  const p3 = await list('demo', 'samples', p2.next);
  eq([p3.files.length, p3.next], [500, null], 'samples last page');

  // --- each demo folder as the picker sees it after entering it ---
  const entered = async (prefix) => {
    const r = await list('demo', prefix);
    return mtx.detectMtx(r.files.map((f) => f.name));
  };
  let d = await entered('pbmc-10k-mtx');
  eq([d.status, d.roles], ['mtx', { matrix: 'matrix.mtx.gz', features: 'features.tsv.gz', barcodes: 'barcodes.tsv.gz' }], 'folder: standard names');
  d = await entered('GSM5123-pbmc');
  eq([d.status, d.prefix, d.roles.matrix], ['mtx', 'GSM5123_', 'GSM5123_matrix.mtx.gz'], 'folder: GSM prefix (metadata.csv ignored)');
  d = await entered('pbmc-3k-v2');
  eq([d.status, d.roles.features], ['mtx', 'genes.tsv'], 'folder: legacy plain names');
  d = await entered('pbmc-5k-mtx');
  eq([d.status, d.missing], ['maybe', ['barcodes']], 'folder: no barcodes -> Maybe');
  d = await entered('pbmc-renamed');
  eq([d.status, d.roles, d.missing], ['maybe', { matrix: 'counts.mtx.gz' }, ['features', 'barcodes']], 'folder: renamed files -> Maybe, user assigns');
  d = await entered('mixed');
  eq([d.status, mtx.checkRoles(d.roles)], ['mtx', 'Features must be gzipped like the matrix'], 'folder: mixed compression is caught');
  eq((await entered('lung-subset.zarr')).status, 'no', 'zarr folder has no mtx');

  // --- role models: what the aside needs (names, sizes, why Open is off) ---
  const rr = await list('demo', 'pbmc-5k-mtx');
  const files = rr.files.map((f) => ({ name: f.name, size: f.size }));
  const det = mtx.detectMtx(files.map((f) => f.name));
  let m = mtx.selectModel(files, det.roles);
  eq([m.blocked, m.unset, m.bytes > 0], ['Choose the barcodes file', ['barcodes'], true], 'model: one role unset');
  m = mtx.selectModel(files, { matrix: 'matrix.mtx.gz' });
  eq(m.blocked, 'Choose the features and barcodes files', 'model: two unset');
  m = mtx.selectModel([], {});
  eq(m.blocked, 'Choose the matrix, features and barcodes files', 'model: three unset');
  m = mtx.selectModel(files, { matrix: 'matrix.mtx.gz', features: 'matrix.mtx.gz', barcodes: 'features.tsv.gz' });
  eq(m.blocked, 'Matrix and features are the same file', 'model: same file twice');
  const full = await list('demo', 'pbmc-10k-mtx');
  const ff = full.files.map((f) => ({ name: f.name, size: f.size }));
  m = mtx.selectModel(ff, mtx.detectMtx(ff.map((f) => f.name)).roles);
  eq([m.blocked, m.roles.map((r) => r.size > 0), m.matrixBytes === ff.find((f) => f.name === 'matrix.mtx.gz').size], ['', [true, true, true], true], 'model: complete folder has sizes and no reason');
  eq(mtx.loadEstimate(0), '', 'estimate: unknown size');
  eq(mtx.loadEstimate(2 ** 30), 'about 5.4 GB', 'estimate: 1 GB matrix');

  // --- staging plan: chosen files -> standard names, whatever they were called ---
  eq(mtx.stagePlan({ matrix: 'GSM5123_matrix.mtx.gz', features: 'GSM5123_features.tsv.gz', barcodes: 'GSM5123_barcodes.tsv.gz' }), [
    { role: 'matrix', from: 'GSM5123_matrix.mtx.gz', to: 'matrix.mtx.gz' },
    { role: 'features', from: 'GSM5123_features.tsv.gz', to: 'features.tsv.gz' },
    { role: 'barcodes', from: 'GSM5123_barcodes.tsv.gz', to: 'barcodes.tsv.gz' },
  ], 'plan: prefixed gz set -> v3 names');
  eq(mtx.stagePlan({ matrix: 'a.mtx', features: 'b.tsv', barcodes: 'c.tsv' }).map((x) => x.to), ['matrix.mtx', 'genes.tsv', 'barcodes.tsv'], 'plan: plain set -> legacy names');
  eq(mtx.stagePlan({ matrix: 'counts.mtx.gz', features: 'genes_renamed.tsv.gz', barcodes: 'cells.tsv.gz' }).map((x) => x.to), ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'], 'plan: renamed files');

  // --- errors ---
  const locked = await list('locked');
  eq([locked.ok, locked.error.kind, locked.error.code, locked.error.status], [false, 'denied', 'AccessDenied', 403], '403: listing denied');
  const obj = await fetch(`${fake.origin}/locked/data/pbmc.h5ad`);
  eq([obj.status, await obj.text()], [200, '0123456789'], '403 bucket: the object itself is public');
  const nb = await list('nobucket');
  eq([nb.ok, nb.error.kind, nb.error.code], [false, 'not-found', 'NoSuchBucket'], 'NoSuchBucket');
  const nc = await fetch(`${fake.origin}/nocors/data/pbmc.h5ad`);
  eq([nc.status, nc.headers.get('access-control-allow-origin')], [200, null], 'nocors: no CORS header (a browser blocks it)');
  eq(fake.requests.some((r) => /^GET \/demo\/?\?.*prefix=pbmc-10k-mtx%2F/.test(r)), true, 'the listing asked for the folder prefix with a delimiter');

  // --- plain https folder (no listing): probing by name, with sizes ---
  let pr = await mtx.probeMtxUrl(`${fake.origin}/demo/pbmc-10k-mtx/`);
  eq([pr.status, pr.missing, Object.keys(pr.sizes).sort()], ['mtx', [], ['barcodes.tsv.gz', 'features.tsv.gz', 'matrix.mtx.gz']], 'probe: standard folder, sizes from Content-Length');
  eq(pr.sizes['matrix.mtx.gz'], ff.find((f) => f.name === 'matrix.mtx.gz').size, 'probe: size matches the object');
  let pm = mtx.probeModel(pr);
  eq([pm.blocked, pm.roles.map((r) => r.value)], ['', ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz']], 'probe model: complete');
  pr = await mtx.probeMtxUrl(`${fake.origin}/demo/pbmc-3k-v2`);
  eq([pr.status, pr.roles.features], ['mtx', 'genes.tsv'], 'probe: legacy folder without trailing slash');
  pr = await mtx.probeMtxUrl(`${fake.origin}/demo/pbmc-5k-mtx/`);
  eq([pr.status, pr.missing, pr.tried.barcodes], ['maybe', ['barcodes'], 'barcodes.tsv.gz'], 'probe: missing barcodes');
  pm = mtx.probeModel(pr);
  eq(pm.blocked, 'Set the barcodes file name under Other file names', 'probe model: reason names the role and the disclosure');
  pr = await mtx.probeMtxUrl(`${fake.origin}/demo/pbmc-renamed/`);
  eq([pr.status, pr.missing], ['no', ['matrix', 'features', 'barcodes']], 'probe: renamed files are not found by standard names');
  eq(mtx.probeModel(pr).blocked, 'Set the matrix, features and barcodes file names under Other file names', 'probe model: all three');
  pr = await mtx.probeMtxUrl(`${fake.origin}/demo/pbmc-renamed/`, { names: { matrix: 'counts.mtx.gz', features: 'genes_renamed.tsv.gz', barcodes: 'cells.tsv.gz' } });
  eq([pr.status, pr.roles, pr.missing], ['mtx', { matrix: 'counts.mtx.gz', features: 'genes_renamed.tsv.gz', barcodes: 'cells.tsv.gz' }, []], 'probe: all three typed');
  eq(mtx.stagePlan(pr.roles).map((x) => x.to), ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'], 'probe + plan: typed names map to standard ones');
  pr = await mtx.probeMtxUrl(`${fake.origin}/demo/pbmc-5k-mtx/`, { names: { barcodes: 'nope.tsv.gz' } });
  eq([pr.status, pr.missing, pr.tried.barcodes], ['maybe', ['barcodes'], 'nope.tsv.gz'], 'probe: a typed name that is not there stays missing');
  pr = await mtx.probeMtxUrl(`${fake.origin}/demo/pbmc-renamed/`, { names: { matrix: 'counts.mtx.gz' } });
  eq([pr.status, pr.roles, pr.missing], ['maybe', { matrix: 'counts.mtx.gz' }, ['features', 'barcodes']], 'probe: one typed name, the others stay missing');
  pr = await mtx.probeMtxUrl(`${fake.origin}/demo/GSM5123-pbmc/`, { names: { matrix: 'GSM5123_matrix.mtx.gz', features: 'GSM5123_features.tsv.gz', barcodes: 'GSM5123_barcodes.tsv.gz' } });
  eq([pr.status, mtx.stagePlan(pr.roles).map((x) => x.to)], ['mtx', ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz']], 'probe: prefixed names typed');
  pr = await mtx.probeMtxUrl(`${fake.origin}/demo/mixed/`);
  eq([pr.status, pr.missing], ['maybe', ['features']], 'probe: features.tsv next to a gz matrix is not a standard pair, so not found by name');
  pr = await mtx.probeMtxUrl(`${fake.origin}/demo/mixed/`, { names: { features: 'features.tsv' } });
  eq([pr.status, mtx.probeModel(pr).blocked], ['mtx', 'Features must be gzipped like the matrix'], 'probe: typed mixed compression is reported by the model');

  console.log(`ok · ${n} checks against the fake S3 at ${fake.origin} (${fake.requests.length} requests)`);
} finally {
  await fake.close();
}
