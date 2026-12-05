// A fake S3 for tests and for checking the picker's S3 tab in a browser: path-style, anonymous, ListObjectsV2 (delimiter
// "/", url-encoded keys, 1,000 keys a page with continuation tokens), CORS headers, plus a bucket whose listing is
// denied (403) and one without CORS. All data is synthetic (generated here); nothing is read from disk except the
// optional --h5ad file.
//
//   node scripts/fake-s3.mjs [--port 8787] [--h5ad /path/to/synthetic.h5ad]     serve until killed
//   import { startFakeS3 } from './fake-s3.mjs'                                  in a test: await startFakeS3()
//
// Buckets (path style, `http://127.0.0.1:PORT/<bucket>`):
//   demo     .h5ad, 10x .h5, a .zarr folder, 10x mtx folders: standard, GSM prefix, legacy, missing a file, renamed, mixed
//            compression, and a 2,500-object folder (samples/) for Load more
//   locked   listing denied (403 AccessDenied); objects are public (locked/data/pbmc.h5ad)
//   nocors   answers without CORS headers (the browser shows "No CORS access")
//   anything else: 404 NoSuchBucket
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

/** Synthetic 10x matrix: genes x cells counts from a seeded generator. */
export function synthetic10x(nGenes = 400, nCells = 300, seed = 7) {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const lines = [];
  for (let c = 1; c <= nCells; c++) {
    for (let g = 1; g <= nGenes; g++) if (rnd() < 0.12) lines.push(`${g} ${c} ${1 + Math.floor(rnd() * rnd() * 30)}`);
  }
  const matrix = `%%MatrixMarket matrix coordinate integer general\n%\n${nGenes} ${nCells} ${lines.length}\n${lines.join('\n')}\n`;
  const features = Array.from({ length: nGenes }, (_, i) => `ENSG${String(i).padStart(11, '0')}\tGENE${i}\tGene Expression`).join('\n') + '\n';
  const barcodes = Array.from({ length: nCells }, (_, i) => `${[0, 1, 2, 3, 4, 5, 6, 7].map((k) => 'ACGT'[(i >> (2 * k)) & 3]).join('')}-1`).join('\n') + '\n';
  return { matrix, features, genes: features.replace(/\tGene Expression/g, ''), barcodes };
}

const XML = { 'content-type': 'application/xml' };
const urlEnc = (s) => encodeURIComponent(s).replace(/%20/g, '+').replace(/%2F/gi, '/');
const err = (code, message) => `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`;

/** The `demo` bucket's objects: key -> Buffer | () => Buffer. */
function demoObjects(h5adPath) {
  const d = synthetic10x();
  const gz = (t) => gzipSync(t);
  const o = new Map();
  const put = (k, v) => o.set(k, typeof v === 'string' ? Buffer.from(v) : v);
  put('README.md', '# fake bucket\n');
  put('cell annotations.csv', 'barcode,celltype\nAAAA,T\n');
  put('pbmc-10k_filtered.h5', Buffer.from('not a real hdf5 file'));
  if (h5adPath) o.set('pbmc-12k.h5ad', () => readFileSync(h5adPath));
  for (const k of ['zarr.json', 'X/zarr.json', 'obs/zarr.json']) put(`lung-subset.zarr/${k}`, '{"zarr_format":3,"node_type":"group"}');
  // 10x mtx folders
  const std = { 'matrix.mtx.gz': gz(d.matrix), 'features.tsv.gz': gz(d.features), 'barcodes.tsv.gz': gz(d.barcodes) };
  for (const [n, b] of Object.entries(std)) put(`pbmc-10k-mtx/${n}`, b);
  for (const [n, b] of Object.entries(std)) put(`GSM5123-pbmc/GSM5123_${n}`, b);
  put('GSM5123-pbmc/GSM5123_metadata.csv', 'barcode,sample\n');
  put('pbmc-3k-v2/matrix.mtx', d.matrix);
  put('pbmc-3k-v2/genes.tsv', d.genes);
  put('pbmc-3k-v2/barcodes.tsv', d.barcodes);
  put('pbmc-5k-mtx/matrix.mtx.gz', std['matrix.mtx.gz']);
  put('pbmc-5k-mtx/features.tsv.gz', std['features.tsv.gz']);
  put('pbmc-renamed/counts.mtx.gz', std['matrix.mtx.gz']);
  put('pbmc-renamed/genes_renamed.tsv.gz', std['features.tsv.gz']);
  put('pbmc-renamed/cells.tsv.gz', std['barcodes.tsv.gz']);
  put('pbmc-renamed/notes.txt', 'renamed files\n');
  put('mixed/matrix.mtx.gz', std['matrix.mtx.gz']);
  put('mixed/features.tsv', d.features);
  put('mixed/barcodes.tsv.gz', std['barcodes.tsv.gz']);
  for (let i = 1; i <= 2500; i++) put(`samples/sample_${String(i).padStart(4, '0')}_filtered.h5`, 'x');
  return o;
}

export async function startFakeS3({ port = 0, h5ad = '' } = {}) {
  const buckets = {
    demo: demoObjects(h5ad),
    locked: new Map([['data/pbmc.h5ad', Buffer.from('0123456789')]]),
    nocors: new Map([['data/pbmc.h5ad', Buffer.from('0123456789')]]),
  };
  const requests = [];
  const body = (v) => (typeof v === 'function' ? v() : v);

  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    requests.push(`${req.method} ${req.url}`);
    const segs = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const bucket = segs[0] ?? '';
    const cors = bucket !== 'nocors';
    const send = (status, headers, text) => {
      res.writeHead(status, {
        ...(cors ? { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Length, Content-Range, ETag, Content-Type' } : {}),
        ...headers,
      });
      res.end(req.method === 'HEAD' ? undefined : text);
    };
    if (req.method === 'OPTIONS') {
      return cors
        ? (res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, HEAD', 'access-control-allow-headers': '*' }), res.end())
        : (res.writeHead(403), res.end());
    }
    const objects = buckets[bucket];
    if (u.searchParams.get('list-type') === '2') {
      if (!objects) return send(404, XML, err('NoSuchBucket', 'The specified bucket does not exist'));
      if (bucket === 'locked') return send(403, XML, err('AccessDenied', 'Access Denied'));
      const prefix = u.searchParams.get('prefix') ?? '';
      const max = Math.min(Number(u.searchParams.get('max-keys')) || 1000, 1000);
      const entries = new Map(); // name -> { prefix } | { key }
      for (const key of [...objects.keys()].sort()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const i = rest.indexOf('/');
        if (i < 0) entries.set(key, { key });
        else entries.set(prefix + rest.slice(0, i + 1), { prefix: prefix + rest.slice(0, i + 1) });
      }
      const all = [...entries.values()].sort((a, b) => ((a.key ?? a.prefix) < (b.key ?? b.prefix) ? -1 : 1));
      const start = u.searchParams.get('continuation-token') ? Number(Buffer.from(u.searchParams.get('continuation-token'), 'base64url').toString()) : 0;
      const page = all.slice(start, start + max);
      const more = start + max < all.length;
      const xml =
        `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${bucket}</Name><Prefix>${urlEnc(prefix)}</Prefix><KeyCount>${page.length}</KeyCount>` +
        `<MaxKeys>${max}</MaxKeys><Delimiter>/</Delimiter><EncodingType>url</EncodingType><IsTruncated>${more}</IsTruncated>` +
        (more ? `<NextContinuationToken>${Buffer.from(String(start + max)).toString('base64url')}</NextContinuationToken>` : '') +
        page
          .filter((e) => e.key)
          .map((e) => `<Contents><Key>${urlEnc(e.key)}</Key><LastModified>2026-11-02T10:00:00.000Z</LastModified><ETag>"x"</ETag><Size>${body(objects.get(e.key)).length}</Size><StorageClass>STANDARD</StorageClass></Contents>`)
          .join('') +
        page
          .filter((e) => e.prefix)
          .map((e) => `<CommonPrefixes><Prefix>${urlEnc(e.prefix)}</Prefix></CommonPrefixes>`)
          .join('') +
        '</ListBucketResult>';
      return send(200, XML, xml);
    }
    const key = segs.slice(1).join('/');
    const v = objects?.get(key);
    if (v === undefined) return send(404, XML, err('NoSuchKey', 'The specified key does not exist.'));
    const data = body(v);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (range) {
      const a = Number(range[1]);
      const b = Math.min(range[2] ? Number(range[2]) : data.length - 1, data.length - 1);
      return send(206, { 'content-range': `bytes ${a}-${b}/${data.length}`, 'content-length': b - a + 1, 'content-type': 'application/octet-stream' }, data.subarray(a, b + 1));
    }
    return send(200, { 'content-length': data.length, 'content-type': 'application/octet-stream', etag: '"x"' }, data);
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, requests, objects: buckets, close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (n, d) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d);
  const s = await startFakeS3({ port: Number(arg('--port', 8787)), h5ad: arg('--h5ad', '') });
  console.log(`fake S3 on ${s.origin}  (Ctrl-C to stop)`);
  console.log(`  S3 tab: endpoint ${s.origin}, bucket demo   (or Bucket field: demo with the S3-compatible endpoint open)`);
  console.log(`  also: bucket locked (listing denied, object ${s.origin}/locked/data/pbmc.h5ad), bucket nocors, bucket nobucket (not found)`);
  console.log(`  URL tab, folder URL: ${s.origin}/demo/pbmc-10k-mtx/   file: ${s.origin}/demo/pbmc-12k.h5ad${arg('--h5ad', '') ? '' : '  (needs --h5ad)'}`);
}
