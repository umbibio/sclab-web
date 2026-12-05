// The 10x mtx open path on the real Python backend (public/pyodide/, as smoke-node.mjs boots it): synthetic folders
// served by scripts/fake-s3.mjs are downloaded like the worker's stageMtx does (each file written into one MEMFS
// folder under the standard name stagePlan gives it), then dataset.inspect and dataset.open read them.
//
//   node scripts/smoke-mtx.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startFakeS3 } from './fake-s3.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'public/pyodide') + '/';
const mtx = await import(pathToFileURL(join(root, 'src/lib/storage/mtx.ts')).href);
const s3 = await import(pathToFileURL(join(root, 'src/lib/storage/s3.ts')).href);
const mtxHeader = await import(pathToFileURL(join(root, 'src/lib/storage/mtxheader.ts')).href);
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('python ready');
const call = async (method, params = {}) => {
  const d = py.pyimport('sclab_web').dispatch;
  try {
    const res = JSON.parse(await d(method, JSON.stringify(params)));
    if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}`);
    return res.result;
  } finally {
    d.destroy?.();
  }
};
await call('packages.offer', { optional: manifest.optional ?? {} });

let n = 0;
const eq = (got, want, what) => {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`FAILED: ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};

/** What the worker's stageMtx does for a URL source: clear /data, one folder, each file under its standard name. */
function clearDir(d) {
  py.FS.mkdirTree(d);
  for (const f of py.FS.readdir(d)) {
    if (f === '.' || f === '..') continue;
    const p = `${d}/${f}`;
    if (py.FS.isDir(py.FS.stat(p).mode)) {
      clearDir(p);
      py.FS.rmdir(p);
    } else py.FS.unlink(p);
  }
}
async function stage(name, files) {
  clearDir('/data');
  const dirPath = `/data/${name}`;
  py.FS.mkdirTree(dirPath);
  for (const f of files) {
    const res = await fetch(f.url);
    if (!res.ok) throw new Error(`${f.url}: HTTP ${res.status}`);
    py.FS.writeFile(`${dirPath}/${f.name}`, new Uint8Array(await res.arrayBuffer()));
  }
  return dirPath;
}

const fake = await startFakeS3();
try {
  py.FS.mkdirTree('/data');
  const loc = s3.parseBucket('demo', fake.origin);
  const run = async (folder, picks, expectFiles) => {
    const r = await s3.listFolder({ ...loc, prefix: `${folder}/` });
    const det = mtx.detectMtx(r.files.map((f) => f.name));
    const roles = picks ?? det.roles;
    eq(mtx.checkRoles(roles), null, `${folder}: roles readable`);
    const plan = mtx.stagePlan(roles);
    const path = await stage(folder, plan.map((p) => ({ name: p.to, url: s3.objectUrl(loc, `${folder}/${p.from}`) })));
    eq(py.FS.readdir(path).filter((x) => x[0] !== '.').sort(), expectFiles, `${folder}: staged under standard names`);
    const info = await call('dataset.inspect', { path });
    eq([info.format, info.missing, info.problem ?? null, info.n_obs, info.n_vars], ['mtx', [], null, 300, 400], `${folder}: inspect reads shape, nothing missing`);
    // the size check's info built from the matrix header (before any download) equals what inspect says of the staged folder
    const hdr = await mtxHeader.readMtxHeader(s3.objectUrl(loc, `${folder}/${roles.matrix}`));
    const fromHeader = mtxHeader.mtxInfoFromHeader(hdr, info.bytes);
    eq(fromHeader, { ...info, missing: [] }, `${folder}: info from the matrix header matches inspect of the staged folder`);
    const s = await call('dataset.open', { path, name: folder });
    eq([s.name, s.n_obs, s.n_vars], [folder, 300, 400], `${folder}: dataset.open`);
    lap(`${folder}: ${s.n_obs} x ${s.n_vars} (staged ${plan.map((p) => `${p.from}->${p.to}`).join(', ')})`);
  };
  await run('pbmc-10k-mtx', null, ['barcodes.tsv.gz', 'features.tsv.gz', 'matrix.mtx.gz']);
  await run('GSM5123-pbmc', null, ['barcodes.tsv.gz', 'features.tsv.gz', 'matrix.mtx.gz']); // GSM5123_ prefix
  await run('pbmc-3k-v2', null, ['barcodes.tsv', 'genes.tsv', 'matrix.mtx']); // legacy, plain
  await run('pbmc-renamed', { matrix: 'counts.mtx.gz', features: 'genes_renamed.tsv.gz', barcodes: 'cells.tsv.gz' }, ['barcodes.tsv.gz', 'features.tsv.gz', 'matrix.mtx.gz']); // roles chosen by hand
  const r5 = await s3.listFolder({ ...loc, prefix: 'pbmc-5k-mtx/' });
  eq(mtx.checkRoles(mtx.detectMtx(r5.files.map((f) => f.name)).roles), 'No barcodes file', 'pbmc-5k-mtx: the missing barcodes file is caught before staging');
  // the same incomplete folder staged anyway: inspect names what is missing (the app never gets here: Open is off)
  const part = await stage('partial', ['matrix.mtx.gz', 'features.tsv.gz'].map((x) => ({ name: x, url: s3.objectUrl(loc, `pbmc-5k-mtx/${x}`) })));
  const pinfo = await call('dataset.inspect', { path: part });
  eq([pinfo.format, pinfo.missing.length > 0], ['mtx', true], 'partial folder: inspect says what is missing');
  console.log(`ok · ${n} checks on the real backend (${fake.requests.length} requests to the fake S3)`);
} finally {
  await fake.close();
}
