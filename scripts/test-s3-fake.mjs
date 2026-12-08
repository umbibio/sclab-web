// The picker's storage logic against scripts/fake-s3.mjs (started in this process, so one command does both):
// listing with continuation tokens, folder detection per demo folder, 403 / NoSuchBucket / no-CORS, object sizes,
// folder URL probing with sizes and typed file names, role models and the staging plan. Synthetic data only.
//
//   node scripts/test-s3-fake.mjs
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startFakeS3 } from './fake-s3.mjs';

const dir = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'src/lib/storage') + '/';
const s3 = await import(pathToFileURL(dir + 's3.ts').href);
const mtx = await import(pathToFileURL(dir + 'mtx.ts').href);
const head = await import(pathToFileURL(dir + 'mtxheader.ts').href);
const sizing = await import(pathToFileURL(join(dir, '../sizing.ts')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};

const fake = await startFakeS3();
/** a one-off server for header reads: `serve(req, res)` decides what a request gets */
const listen = async (serve) => {
  const srv = createServer(serve);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}/matrix.mtx.gz`, close: () => new Promise((r) => (srv.closeAllConnections?.(), srv.close(r))) };
};
const throws = async (p, what) => {
  n++;
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error(`FAILED: ${what} (did not throw)`);
};
try {
  const loc = (bucket, prefix = '') => s3.parseBucket(prefix ? `${bucket}/${prefix}` : bucket, fake.origin);
  const list = (bucket, prefix = '', token) => s3.listFolder(loc(bucket, prefix), { token });

  // --- root listing: folders (no size, no format but .zarr by name) then files, keys url-decoded ---
  const root = await list('demo');
  eq(root.ok, true, 'root lists');
  eq(root.folders.map((f) => f.name), ['GSM5123-pbmc', 'commented-mtx', 'lung-subset.zarr', 'mixed', 'pbmc-10k-mtx', 'pbmc-3k-v2', 'pbmc-5k-mtx', 'pbmc-renamed', 'samples', 'tables'], 'root folders');
  eq(root.files.map((f) => f.name), ['README.md', 'cell annotations.csv', 'huge-claimed.h5ad', 'pbmc-10k_filtered.h5'], 'root files (a space survives url encoding)');
  eq(root.folders.map((f) => s3.formatOf(f.name, 'folder')), [null, null, 'zarr', null, null, null, null, null, null, null], 'only the .zarr folder has a name-based format');
  eq(root.files.map((f) => s3.formatOf(f.name)), [null, null, 'h5ad', '10x-h5'], 'file formats by name');
  const tables = await list('demo', 'tables');
  eq([tables.folders.map((f) => f.name), tables.files.map((f) => f.name)], [['old'], ['README.md', 'batch-info.xlsx', 'cell_annotations.csv', 'cell_annotations.csv.gz', 'donors.tsv', 'notes.txt', 'pbmc-12k.h5ad']], 'tables/: the table browser demo folder');
  const csv = await (await fetch(s3.objectUrl(tables.loc, 'tables/cell_annotations.csv'))).text();
  eq([csv.split('\n')[0], csv.split('\n').length, tables.files[2].size === csv.length], ['barcode,cell_type,donor', 302, true], 'tables/: a synthetic table of 300 barcodes');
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
  eq(mtx.loadEstimate(2 ** 30), 'about 5.4\u00a0GB', 'estimate: 1 GB matrix');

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

  // --- matrix header: the size line parsed from the first bytes, before anything is downloaded ---
  const P = head.parseMtxHeader;
  eq(P('%%MatrixMarket matrix coordinate integer general\n%\n400 300 5000\n1 1 1\n'), { rows: 400, cols: 300, nnz: 5000 }, 'header: plain, one comment line');
  eq(P('%%MatrixMarket matrix coordinate real general\r\n% a\r\n%\r\n% b\r\n\r\n12 34 56\r\n'), { rows: 12, cols: 34, nnz: 56 }, 'header: comments, a blank line and CRLF');
  eq(P('%%MatrixMarket matrix coordinate integer general\n400 300 5000'), null, 'header: a size line cut before its end is not taken');
  eq(P('%%MatrixMarket matrix coordinate integer general\n400 300 5000', true), { rows: 400, cols: 300, nnz: 5000 }, 'header: a final size line without a line end counts');
  eq(P('%%MatrixMarket matrix coordinate integer general\n% only comments\n'), null, 'header: comments only so far');
  eq(P(''), null, 'header: nothing yet');
  for (const [t, why] of [['hello\n1 2 3\n', 'not Matrix Market'], ['%%MatrixMarket matrix array real general\n2 2\n', 'dense array format'], ['%%MatrixMarket matrix coordinate real general\na b c\n', 'bad size line'], ['%%MatrixMarket matrix coordinate real general\n1 2\n', 'two numbers']]) {
    n++;
    let threw = false;
    try {
      P(t);
    } catch {
      threw = true;
    }
    if (!threw) throw new Error(`FAILED: header: ${why} must throw`);
  }
  const want = (body) => {
    const [r, c, nz] = body.split('\n').find((l) => l && !l.startsWith('%')).split(' ').map(Number);
    return { rows: r, cols: c, nnz: nz };
  };
  const demo = fake.objects.demo;
  const wantStd = want(demo.get('pbmc-3k-v2/matrix.mtx').toString());
  eq([wantStd.rows, wantStd.cols, wantStd.nnz > 1000], [400, 300, true], 'header: the synthetic matrix has 400 genes x 300 cells');
  eq(await head.readMtxHeader(`${fake.origin}/demo/pbmc-3k-v2/matrix.mtx`), wantStd, 'header: plain matrix by Range (206)');
  eq(await head.readMtxHeader(`${fake.origin}/demo/pbmc-10k-mtx/matrix.mtx.gz`), wantStd, 'header: gzipped matrix by Range (206)');
  eq(await head.readMtxHeader(`${fake.origin}/demo/commented-mtx/matrix.mtx`), wantStd, 'header: three comment lines before the size line');
  eq(await head.readMtxHeader(`${fake.origin}/norange/pbmc-3k-v2/matrix.mtx`), wantStd, 'header: plain matrix from a server that ignores Range (200)');
  eq(await head.readMtxHeader(`${fake.origin}/norange/pbmc-10k-mtx/matrix.mtx.gz`), wantStd, 'header: gzipped matrix from a server that ignores Range (200)');
  const ranged = await fetch(`${fake.origin}/demo/pbmc-3k-v2/matrix.mtx`, { headers: { Range: 'bytes=0-99' } });
  const unranged = await fetch(`${fake.origin}/norange/pbmc-3k-v2/matrix.mtx`, { headers: { Range: 'bytes=0-99' } });
  eq([ranged.status, unranged.status], [206, 200], 'fake: demo honors Range, norange ignores it');
  await ranged.arrayBuffer();
  await unranged.arrayBuffer();
  eq((await throws(head.readMtxHeader(`${fake.origin}/demo/pbmc-3k-v2/nope.mtx`), 'header: 404')).message, 'HTTP 404', 'header: a missing file');
  await throws(head.readMtxHeader(`${fake.origin}/demo/pbmc-3k-v2/genes.tsv`), 'header: not a matrix');
  eq(await head.readMtxHeader(`${fake.origin}/demo/pbmc-10k-mtx/matrix.mtx.gz`, { fetch: (u, i) => (i?.headers?.Range ? Promise.reject(new TypeError('Failed to fetch')) : fetch(u, i)) }), wantStd, 'header: a Range request the browser refuses falls back to a plain GET');

  // a large gzipped matrix: the size line sits in the first bytes of megabytes of data
  const bigHead = '%%MatrixMarket matrix coordinate integer general\n%metadata_json: {"software_version": "cellranger-7.1.0"}\n% second comment\n11834 18210 24100000\n';
  const bigGz = gzipSync(Buffer.concat([Buffer.from(bigHead), randomBytes(24 * 2 ** 20)]), { level: 1 }); // incompressible body
  const wantBig = { rows: 11834, cols: 18210, nnz: 24100000 };
  let sent = 0;
  const bigServer = await listen((req, res) => {
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
    const ranged = !!m && !req.url.includes('norange');
    const part = ranged ? bigGz.subarray(Number(m[1]), Number(m[2]) + 1) : bigGz;
    res.writeHead(ranged ? 206 : 200, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-length': part.length, ...(ranged ? { 'content-range': `bytes 0-${part.length - 1}/${bigGz.length}` } : {}) });
    let at = 0;
    const tick = () => {
      if (res.destroyed || at >= part.length) return res.end();
      const chunk = part.subarray(at, at + 65536);
      at += chunk.length;
      sent += chunk.length;
      res.write(chunk);
      setTimeout(tick, 2);
    };
    tick();
  });
  try {
    eq(await head.readMtxHeader(bigServer.url), wantBig, 'header: gzip cut after 64 KB (truncated stream) still gives the size line');
    eq(sent <= head.HEADER_RANGE_BYTES, true, 'header: only the range was sent');
    sent = 0;
    eq(await head.readMtxHeader(bigServer.url.replace('matrix.mtx.gz', 'norange/matrix.mtx.gz')), wantBig, 'header: gzip from a server that ignores Range gives the size line');
    await new Promise((r) => setTimeout(r, 150));
    eq([sent > 0, sent < bigGz.length / 4], [true, true], `header: the 200 stream is aborted once the line is parsed (${(sent / 2 ** 20).toFixed(1)} of ${(bigGz.length / 2 ** 20).toFixed(1)} MB sent)`);
  } finally {
    await bigServer.close();
  }
  // a gzip body cut inside the first bytes, before the size line is complete: an error, not a wrong number
  const cutGz = gzipSync(Buffer.from('%%MatrixMarket matrix coordinate integer general\n' + '% pad\n'.repeat(5000) + '5 6 7\n'));
  const cutServer = await listen((req, res) => {
    res.writeHead(206, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-range': 'bytes 0-99/1000' });
    res.end(cutGz.subarray(0, 100));
  });
  try {
    await throws(head.readMtxHeader(cutServer.url), 'header: a truncated gzip with no complete size line');
  } finally {
    await cutServer.close();
  }
  // gzip is told by its magic bytes, not the name (a server that gunzips for the client, or a renamed file)
  const odd = await listen((req, res) => {
    res.writeHead(200, { 'access-control-allow-origin': '*' });
    res.end(gzipSync('%%MatrixMarket matrix coordinate integer general\n7 8 9\n'));
  });
  try {
    eq(await head.readMtxHeader(odd.url.replace('.gz', '')), { rows: 7, cols: 8, nnz: 9 }, 'header: gzip detected by its bytes, whatever the name');
  } finally {
    await odd.close();
  }
  // what the size check gets: the info `dataset.inspect` gives a staged mtx folder (rpc.py _mtx_inspect)
  eq(head.mtxInfoFromHeader(wantBig, 123456), { format: 'mtx', format_label: '10x mtx folder', bytes: 123456, n_obs: 18210, n_vars: 11834, matrices: [{ name: 'X', nnz: 24100000, dtype: 'float32', sparse: true }], obsm: [], can_cap_barcodes: false, missing: [] }, 'info: cells are the columns, genes the rows');
  const srcOf = (files) => ({ kind: 'mtx', name: 'x', files });
  eq(head.remoteMtxMatrix(srcOf([{ name: 'matrix.mtx.gz', url: 'https://h/a', bytes: 10 }, { name: 'features.tsv.gz', url: 'https://h/b', bytes: 5 }, { name: 'barcodes.tsv.gz', url: 'https://h/c' }])), { url: 'https://h/a', bytes: 15 }, 'remote: matrix URL and the known bytes');
  eq(head.remoteMtxMatrix(srcOf([{ name: 'matrix.mtx.gz', file: {} }, { name: 'features.tsv.gz', file: {} }])), null, 'remote: a local folder keeps the old way');
  eq(head.remoteMtxMatrix({ kind: 'url', url: 'https://h/a.h5ad' }), null, 'remote: not a folder');

  // --- early warning for a remote .h5ad / .h5, from its byte size ---
  const free = sizing.WASM_LIMIT - sizing.BASELINE;
  eq(sizing.earlyWarning(0), null, 'early: no size known, no line');
  eq(sizing.earlyWarning(null), null, 'early: size null');
  eq(sizing.earlyWarning(undefined), null, 'early: size undefined');
  eq(sizing.earlyWarning(100 * 2 ** 20), null, 'early: 100 MB fits (peak about 1.2 GB)');
  eq(sizing.earlyWarning(Math.floor(free / sizing.EARLY_PEAK_PER_FILE_BYTE)), null, 'early: exactly the free memory does not warn');
  eq(sizing.earlyWarning(Math.floor(free / sizing.EARLY_PEAK_PER_FILE_BYTE) + 1000)?.free, free, 'early: just over warns with the free memory');
  const w = sizing.earlyWarning(800 * 2 ** 20);
  eq([w.needed, sizing.earlyWarningText(w)], [800 * 2 ** 20 * 12, 'Likely too large · about 9.4\u00a0GB needed · 3.8\u00a0GB free'], 'early: 800 MB -> 9.4 GB needed, 3.8 GB free');
  eq(sizing.earlyWarningText({ needed: 1.5 * 2 ** 30, free: 700 * 2 ** 20 }), 'Likely too large · about 1.5\u00a0GB needed · 700\u00a0MB free', 'early: MB under 1 GB');
  const hugeRow = (await list('demo')).files.find((f) => f.name === 'huge-claimed.h5ad');
  eq([hugeRow.size, sizing.earlyWarning(hugeRow.size) !== null, s3.formatOf(hugeRow.name)], [400 * 2 ** 20, true, 'h5ad'], 'early: the listing size of the 400 MB object warns');

  console.log(`ok · ${n} checks against the fake S3 at ${fake.origin} (${fake.requests.length} requests)`);
} finally {
  await fake.close();
}
