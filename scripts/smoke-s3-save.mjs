// Node smoke test of Save to S3 on the self-hosted bundle (public/pyodide/) against scripts/fake-s3.mjs's credentialed
// `private` bucket, the way the worker does it (src/lib/backend/pyodide/worker.ts "Save to S3"): Python writes the
// dataset into MEMFS (dataset.export_h5ad, gzip; dataset.export_zarr), the upload reads it back a slice at a time
// (storage/memfs.ts) and sends it with storage/s3upload.ts through a fetch the signer hook presigns
// (storage/s3auth.ts installSigner, as in the worker). Checks: the object's bytes match the MEMFS file, a multipart
// upload with 5 MiB parts survives a dropped part (retry), Cancel mid-upload aborts it (nothing left), the saved .h5ad
// reads back through the signed fetch and opens in Python with the same shape, the .zarr folder's files all arrive
// (zarr.json first) and the store opens; Python never sees a secret. With URL=1 the saved .zarr is also opened over
// the credentialed URL by sclab's FetchStore (needs JSPI in this node).
//
//   node scripts/smoke-s3-save.mjs                    # a synthetic dataset made here
//   H5AD=/path/synthetic.h5ad node scripts/smoke-s3-save.mjs
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { startFakeS3, FAKE_S3_KEYS as K } from './fake-s3.mjs';
import { rpcReply } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);
const assert = (ok, what) => {
  if (!ok) throw new Error(`FAILED: ${what}`);
  console.log(`ok · ${what}`);
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
const MiB = 2 ** 20;

// the storage modules, bundled for node (as scripts/test-s3-creds.mjs)
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 's3save-smoke-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/s3creds.entry.ts'), formats: ['es'], fileName: 'mods' } },
});
const { auth, up, s3, memfs } = await import(pathToFileURL(join(out, 'mods.js')).href);

const fake = await startFakeS3({ dropPart: [2] });
const O = fake.origin;
const loc = { endpoint: O, bucket: 'private', style: 'path', prefix: '' };
// as the worker: the credentials live in JS only, the global fetch signs requests to the bucket
let auths = [{ endpoint: O, bucket: 'private', style: 'path', region: 'us-east-1', credentials: K.rw }];
auth.installSigner(globalThis, () => auths);

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('import sclab');

const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}`);
  return res.result;
};
const sentToPython = [];
const pyCall = (method, params = {}) => (sentToPython.push(JSON.stringify(params)), call(method, params));

// ---- the dataset: a synthetic file given, else one made here ----
py.FS.mkdirTree('/data');
let name = 'synthetic.h5ad';
if (process.env.H5AD) {
  name = basename(process.env.H5AD);
  py.FS.writeFile(`/data/${name}`, readFileSync(process.env.H5AD));
} else {
  await py.runPythonAsync(`
import numpy as np, scipy.sparse as sp, pandas as pd, anndata as ad
n, g = 3000, 4000
X = sp.random(n, g, density=0.2, format="csr", dtype=np.float32, random_state=0)
X.data = np.ceil(X.data * 30)
ad.AnnData(X=X, obs=pd.DataFrame(index=[f"c{i}" for i in range(n)]), var=pd.DataFrame(index=[f"g{i}" for i in range(g)])).write_h5ad("/data/${name}")
`);
}
const info = await pyCall('dataset.inspect', { path: `/data/${name}` });
const opened = await pyCall('dataset.open', { path: `/data/${name}`, name, workflow: 'standard' });
lap(`opened ${name}: ${opened.n_obs} x ${opened.n_vars}`);

try {
  // ---- .h5ad: write to MEMFS, upload from MEMFS (multipart, 5 MiB parts, part 2 dropped once and retried) ----
  py.FS.mkdirTree('/export/s3-smoke');
  const h5 = '/export/s3-smoke/smoke.h5ad';
  await pyCall('dataset.export_h5ad', { path: h5 });
  const src = memfs.memfsSource(py.FS, h5);
  const local = py.FS.readFile(h5);
  lap(`written ${h5}: ${(src.size / MiB).toFixed(1)} MiB`);
  const key = 'results/smoke.h5ad';
  const url = s3.objectUrl(loc, key);
  const prog = [];
  await up.uploadObject(url, src, { partSize: 5 * MiB, backoff: () => 50, contentType: 'application/x-hdf5', onProgress: (d) => prog.push(d) }, null);
  const obj = fake.private.objects.get(key);
  assert(!!obj && sha(obj.data) === sha(local), `uploaded: ${key} matches the MEMFS file (${obj?.data.length} bytes)`);
  assert(src.size > 5 * MiB ? prog.length > 2 && prog.at(-1) === src.size : prog.at(-1) === src.size, `progress up to the size (${prog.length} reports)`);
  assert(fake.private.uploads.size === 0, 'multipart completed, nothing left open');
  py.FS.unlink(h5);

  // ---- read back through the signed fetch, open in Python ----
  const res = await fetch(url);
  assert(res.ok, 'signed GET of the saved object');
  py.FS.writeFile('/data/back.h5ad', new Uint8Array(await res.arrayBuffer()));
  const back = await pyCall('dataset.inspect', { path: '/data/back.h5ad' });
  assert(back.n_obs === info.n_obs && back.n_vars === info.n_vars, `saved .h5ad opens: ${back.n_obs} x ${back.n_vars}`);
  py.FS.unlink('/data/back.h5ad');

  // ---- Cancel mid-upload: the multipart is aborted, nothing written ----
  py.FS.writeFile('/export/s3-smoke/big.bin', new Uint8Array(12 * MiB).map((_, i) => i * 31));
  const big = memfs.memfsSource(py.FS, '/export/s3-smoke/big.bin');
  const ac = new AbortController();
  let err = null;
  try {
    await up.uploadObject(s3.objectUrl(loc, 'results/cancel.h5ad'), big, { partSize: 5 * MiB, signal: ac.signal, onProgress: (d) => d > 0 && ac.abort() }, null);
  } catch (e) {
    err = e;
  }
  assert(err?.kind === 'cancelled' && !fake.private.objects.has('results/cancel.h5ad') && fake.private.uploads.size === 0, 'Cancel: aborted, nothing written');

  // ---- a read-only key: AccessDenied, nothing written ----
  auths = [{ ...auths[0], credentials: K.ro }];
  err = null;
  try {
    await up.uploadObject(s3.objectUrl(loc, 'results/ro.h5ad'), big, { partSize: 5 * MiB }, null);
  } catch (e) {
    err = e;
  }
  assert(err?.kind === 'denied' && fake.private.uploads.size === 0, 'read-only key: denied, upload aborted');
  auths = [{ ...auths[0], credentials: K.rw }];
  py.FS.unlink('/export/s3-smoke/big.bin');

  // ---- .zarr: write_web_zarr into MEMFS, upload each file ----
  const zp = '/export/s3-smoke/smoke.zarr';
  await pyCall('dataset.export_zarr', { path: zp });
  const files = memfs.walkFiles(py.FS, zp);
  const total = files.reduce((s, f) => s + f.src.size, 0);
  lap(`written ${zp}: ${files.length} files, ${(total / MiB).toFixed(1)} MiB`);
  assert(files[0].rel.endsWith('zarr.json'), 'zarr.json files first');
  const zkey = 'results/smoke.zarr';
  await up.uploadTree(s3.objectUrl(loc, zkey), files, { partSize: 5 * MiB, backoff: () => 50 });
  const keys = [...fake.private.objects.keys()].filter((k) => k.startsWith(`${zkey}/`));
  assert(keys.length === files.length && files.every((f) => sha(fake.private.objects.get(`${zkey}/${f.rel}`).data) === sha(f.src.read(0, f.src.size))), `zarr: ${keys.length} files arrived intact`);
  // the store as Python reads it: the uploaded files copied back into MEMFS
  const zback = '/data/back.zarr';
  for (const k of keys) {
    const r = await fetch(s3.objectUrl(loc, k));
    const p = `${zback}/${k.slice(zkey.length + 1)}`;
    py.FS.mkdirTree(p.slice(0, p.lastIndexOf('/')));
    py.FS.writeFile(p, new Uint8Array(await r.arrayBuffer()));
  }
  const zi = await pyCall('dataset.inspect', { path: zback });
  assert(zi.format === 'zarr' && zi.n_obs === info.n_obs && zi.n_vars === info.n_vars, `saved .zarr opens: ${zi.n_obs} x ${zi.n_vars}`);

  if (process.env.URL === '1') {
    // sclab's FetchStore over the credentialed URL: pyfetch -> the signing fetch (Python sees the plain URL)
    const zurl = s3.objectUrl(loc, zkey);
    const ui = await pyCall('dataset.inspect', { path: zurl });
    assert(ui.n_obs === info.n_obs, 'URL: the saved .zarr opens over the credentialed URL');
  }

  const secrets = Object.values(K).flatMap((k) => [k.secretAccessKey, k.sessionToken].filter(Boolean));
  assert(!sentToPython.some((p) => secrets.some((s) => p.includes(s))), 'no secret in anything sent to Python');
} finally {
  await fake.close();
}
console.log('SMOKE S3 SAVE OK');
process.exit(0);
