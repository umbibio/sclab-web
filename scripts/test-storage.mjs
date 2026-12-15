// Tests of src/lib/storage (s3.ts, mtx.ts) on synthetic data: URL forms, ListObjectsV2 parsing, error
// classification, region retry, mtx role detection and probing, then the same listing/probing through
// the real fetch against a throwaway local HTTP server (127.0.0.1) in this process.
//
//   node scripts/test-storage.mjs
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
const ok = (cond, what) => eq(!!cond, true, what);

// --- parseBucket ---
const loc = (endpoint, bucket, prefix, style) => ({ endpoint, bucket, prefix, style });
const P = s3.parseBucket;
eq(P('s3://my-bucket/some/prefix/'), loc('https://my-bucket.s3.amazonaws.com', 'my-bucket', 'some/prefix/', 'virtual'), 's3:// with prefix');
eq(P('s3://my-bucket'), loc('https://my-bucket.s3.amazonaws.com', 'my-bucket', '', 'virtual'), 's3:// bare bucket');
eq(P('s3://my-bucket/a'), loc('https://my-bucket.s3.amazonaws.com', 'my-bucket', 'a/', 'virtual'), 'prefix gets a trailing slash');
eq(P('my-bucket/data'), loc('https://my-bucket.s3.amazonaws.com', 'my-bucket', 'data/', 'virtual'), 'bare bucket/prefix is AWS');
eq(P('s3://my.dotted.bucket/x/'), loc('https://s3.amazonaws.com', 'my.dotted.bucket', 'x/', 'path'), 'dotted AWS bucket goes path-style');
eq(P('https://my-bucket.s3.us-west-2.amazonaws.com/pre/fix'), loc('https://my-bucket.s3.us-west-2.amazonaws.com', 'my-bucket', 'pre/fix/', 'virtual'), 'virtual-host regional');
eq(P('https://my-bucket.s3.amazonaws.com/'), loc('https://my-bucket.s3.amazonaws.com', 'my-bucket', '', 'virtual'), 'virtual-host global');
eq(P('https://my-bucket.s3-eu-west-1.amazonaws.com/p/'), loc('https://my-bucket.s3-eu-west-1.amazonaws.com', 'my-bucket', 'p/', 'virtual'), 'virtual-host legacy dash region');
eq(P('https://foo-s3-bar.s3.amazonaws.com/p/').bucket, 'foo-s3-bar', 'bucket containing "s3"');
eq(P('https://s3.us-west-2.amazonaws.com/my-bucket/pre/fix/'), loc('https://s3.us-west-2.amazonaws.com', 'my-bucket', 'pre/fix/', 'path'), 'path-style regional');
eq(P('https://s3.amazonaws.com/my-bucket'), loc('https://s3.amazonaws.com', 'my-bucket', '', 'path'), 'path-style global');
eq(P('https://my-bucket.s3.amazonaws.com/some%20dir/x'), loc('https://my-bucket.s3.amazonaws.com', 'my-bucket', 'some dir/x/', 'virtual'), 'percent-encoded prefix decoded');
eq(P('https://my-bucket.s3.amazonaws.com/a?versionId=1#x').prefix, 'a/', 'query and hash dropped');
eq(P('bucket1/data', 'https://minio.example.org'), loc('https://minio.example.org', 'bucket1', 'data/', 'path'), 'compatible endpoint + bucket/prefix');
eq(P('s3://bucket1/data', 'minio.example.org:9000'), loc('https://minio.example.org:9000', 'bucket1', 'data/', 'path'), 'endpoint without scheme');
eq(P('https://minio.example.org/bucket1/data/x', 'https://minio.example.org'), loc('https://minio.example.org', 'bucket1', 'data/x/', 'path'), 'URL on the endpoint');
eq(P('https://bucket1.s3.example.org/data', 'https://s3.example.org'), loc('https://bucket1.s3.example.org', 'bucket1', 'data/', 'virtual'), 'virtual-host on a compatible endpoint');
eq(P('x_bucket', 'https://s3.wasabisys.com').bucket, 'x_bucket', 'compatible bucket names are lenient');
eq(P('b1/x', 'http://127.0.0.1:9000'), loc('http://127.0.0.1:9000', 'b1', 'x/', 'path'), 'http allowed for loopback');
eq(P('https://s3.example.org/sclab-data/'), loc('https://s3.example.org', 'sclab-data', '', 'path'), 'https host without endpoint: path-style');
eq(P('https://minio.example.org/b1/data/x'), loc('https://minio.example.org', 'b1', 'data/x/', 'path'), 'https host without endpoint: bucket + prefix');
for (const [input, endpoint, what] of [
  ['', undefined, 'empty'],
  ['https://example.org/', undefined, 'https host without bucket or endpoint'],
  ['https://other.org/bucket/x', 'https://minio.example.org', 'URL off the endpoint'],
  ['ftp://x/y', undefined, 'other scheme'],
  ['s3://', undefined, 's3:// without bucket'],
  ['https://s3.amazonaws.com/', undefined, 'path-style without bucket'],
  ['b1/x', 'http://minio.example.org', 'http endpoint, not loopback'],
  ['s3://UPPER/x', undefined, 'invalid AWS bucket name'],
  ['Hello World', undefined, 'not a bucket'],
]) ok(typeof P(input, endpoint) === 'string', `error: ${what}`);

// --- helpers ---
eq(s3.objectUrl(loc('https://b.s3.amazonaws.com', 'b', '', 'virtual'), 'a b/c#d/é+.h5ad'), 'https://b.s3.amazonaws.com/a%20b/c%23d/%C3%A9%2B.h5ad', 'objectUrl virtual');
eq(s3.objectUrl(loc('https://s3.example.org', 'bk', '', 'path'), 'x/y.h5ad'), 'https://s3.example.org/bk/x/y.h5ad', 'objectUrl path');
eq(
  [s3.formatOf('a.h5ad'), s3.formatOf('A.H5AD'), s3.formatOf('raw.h5'), s3.formatOf('raw.hdf5'), s3.formatOf('x.csv'), s3.formatOf('x.zarr'), s3.formatOf('x.zarr', 'folder'), s3.formatOf('x.zarr/', 'folder'), s3.formatOf('x', 'folder')],
  ['h5ad', 'h5ad', '10x-h5', '10x-h5', null, null, 'zarr', 'zarr', null],
  'formatOf',
);

// --- listing parse ---
const LIST = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>bk</Name><Prefix>data/</Prefix><KeyCount>5</KeyCount><MaxKeys>1000</MaxKeys><Delimiter>/</Delimiter><EncodingType>url</EncodingType><IsTruncated>true</IsTruncated><NextContinuationToken>1ueGcxLPRx1Tr/XYExHnhbYLgveDs2J/wm36Hy4vbOwM=</NextContinuationToken>
<Contents><Key>data/</Key><LastModified>2024-01-01T00:00:00.000Z</LastModified><Size>0</Size></Contents>
<Contents><Key>data/pbmc+3k%20v2.h5ad</Key><LastModified>2024-03-04T10:11:12.000Z</LastModified><ETag>&quot;abc&quot;</ETag><Size>123456789</Size><StorageClass>STANDARD</StorageClass></Contents>
<Contents><Key>data/caf%C3%A9%20%26%20co.h5</Key><LastModified>2024-03-05T00:00:00.000Z</LastModified><Size>42</Size></Contents>
<Contents><Key>data/a%2Bb.txt</Key><LastModified>2024-03-05T00:00:00.000Z</LastModified><Size>n/a</Size></Contents>
<CommonPrefixes><Prefix>data/sample%201.zarr/</Prefix></CommonPrefixes>
<CommonPrefixes><Prefix>data/raw/</Prefix></CommonPrefixes>
</ListBucketResult>`;
const page = s3.parseListing(LIST, 'data/');
eq(page.folders, [{ name: 'sample 1.zarr', prefix: 'data/sample 1.zarr/' }, { name: 'raw', prefix: 'data/raw/' }], 'listing: folders (url-decoded, no trailing slash in name)');
eq(
  page.files.map((f) => [f.name, f.key, f.size, f.modified]),
  [
    ['pbmc 3k v2.h5ad', 'data/pbmc 3k v2.h5ad', 123456789, '2024-03-04T10:11:12.000Z'],
    ['café & co.h5', 'data/café & co.h5', 42, '2024-03-05T00:00:00.000Z'],
    ['a+b.txt', 'data/a+b.txt', 0, '2024-03-05T00:00:00.000Z'],
  ],
  'listing: files (placeholder key skipped; "+" is a space, %2B a plus; bad Size is 0)',
);
eq(page.next, '1ueGcxLPRx1Tr/XYExHnhbYLgveDs2J/wm36Hy4vbOwM=', 'listing: next token (opaque, not decoded)');
const entityList = `<ListBucketResult><Name>b</Name><Prefix></Prefix><IsTruncated>false</IsTruncated><Contents><Key>a&amp;b &lt;1&gt; &#65;&#x42; &apos;q&apos;.h5ad</Key><Size>1</Size><LastModified>x</LastModified></Contents></ListBucketResult>`;
const ep = s3.parseListing(entityList, '');
eq(ep.files[0].name, "a&b <1> AB 'q'.h5ad", 'listing: XML entities decoded, no url decoding without EncodingType');
eq(ep.next, null, 'listing: IsTruncated false -> next null');
eq(s3.parseListing('<ListBucketResult><IsTruncated>false</IsTruncated><Prefix>p/</Prefix></ListBucketResult>', 'p/'), { folders: [], files: [], next: null }, 'listing: empty');
eq(s3.parseListing('<html>nope</html>', ''), null, 'listing: not XML listing -> null');
eq(s3.parseListing('<ListBucketResult><Prefix>x/</Prefix><IsTruncated>true</IsTruncated></ListBucketResult>', 'x/').next, null, 'listing: truncated without token -> null');

// --- listFolder with a fake fetch ---
const xml = (status, body, headers = {}) => new Response(body, { status, headers });
const err = (code, message, extra = '') => `<?xml version="1.0"?><Error><Code>${code}</Code><Message>${message}</Message>${extra}<RequestId>R</RequestId></Error>`;
const awsLoc = P('s3://bkt/data/');
const urls = [];
const fake = (handler) => async (url, init) => {
  urls.push(url);
  return handler(url, init);
};

let r = await s3.listFolder(awsLoc, { fetch: fake(() => xml(200, LIST)) });
ok(r.ok && r.files.length === 3 && r.loc === awsLoc, 'listFolder: ok page');
eq(urls[0], 'https://bkt.s3.amazonaws.com/?list-type=2&delimiter=%2F&encoding-type=url&max-keys=1000&prefix=data%2F', 'listFolder: request URL (virtual)');
r = await s3.listFolder(P('bk/x y/', 'https://minio.example.org'), { token: 'a b/c=', fetch: fake(() => xml(200, LIST)) });
eq(urls.at(-1), 'https://minio.example.org/bk?list-type=2&delimiter=%2F&encoding-type=url&max-keys=1000&prefix=x%20y%2F&continuation-token=a%20b%2Fc%3D', 'listFolder: request URL (path, token encoded)');

r = await s3.listFolder(awsLoc, { fetch: fake(() => xml(404, err('NoSuchBucket', 'The specified bucket does not exist'), { 'content-type': 'application/xml' })) });
eq([r.ok, r.error.kind, r.error.code, r.error.detail, r.error.status], [false, 'not-found', 'NoSuchBucket', 'The specified bucket does not exist', 404], 'error: NoSuchBucket');
r = await s3.listFolder(awsLoc, { fetch: fake(() => xml(403, err('AccessDenied', 'Access Denied'))) });
eq([r.error.kind, r.error.code, r.error.message], ['denied', 'AccessDenied', "Can't list · listing not allowed"], 'error: AccessDenied');
r = await s3.listFolder(awsLoc, { fetch: fake(() => xml(500, err('InternalError', 'Try again'))) });
eq([r.error.kind, r.error.message], ['other', 'S3 error · InternalError: Try again'], 'error: 500');
r = await s3.listFolder(awsLoc, { fetch: fake(() => xml(503, 'down')) });
eq([r.error.kind, r.error.message], ['other', 'HTTP 503'], 'error: plain 503');
r = await s3.listFolder(awsLoc, { fetch: fake(() => xml(200, '<html>hi</html>')) });
eq(r.error.kind, 'other', 'error: 200 that is not a listing');
r = await s3.listFolder(awsLoc, { fetch: fake(() => { throw new TypeError('Failed to fetch'); }) });
eq([r.error.kind, r.error.message], ['cors', "Can't list · bucket doesn't allow this site"], 'error: fetch TypeError -> cors');
r = await s3.listFolder(awsLoc, { fetch: fake(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); }) });
eq(r.error.kind, 'network', 'error: ECONNREFUSED -> network');
let aborted = false;
try {
  await s3.listFolder(awsLoc, { fetch: fake(() => { throw new DOMException('x', 'AbortError'); }) });
} catch (e) {
  aborted = e.name === 'AbortError';
}
ok(aborted, 'abort rejects with AbortError');

// region retry
urls.length = 0;
const wrong = (code, extra, headers) => (url) =>
  url.startsWith('https://bkt.s3.amazonaws.com/') ? xml(301, err(code, 'The bucket you are attempting to access must be addressed using the specified endpoint.', extra), headers) : xml(200, LIST);
r = await s3.listFolder(awsLoc, { fetch: fake(wrong('PermanentRedirect', '<Endpoint>bkt.s3.eu-west-1.amazonaws.com</Endpoint><Bucket>bk</Bucket>', {})) });
ok(r.ok && r.loc.endpoint === 'https://bkt.s3.eu-west-1.amazonaws.com' && urls.length === 2, 'region retry: PermanentRedirect <Endpoint>');
ok(urls[1].startsWith('https://bkt.s3.eu-west-1.amazonaws.com/?list-type=2'), 'region retry: second request at the regional endpoint');
r = await s3.listFolder(awsLoc, { fetch: fake(wrong('PermanentRedirect', '', { 'x-amz-bucket-region': 'ap-south-1' })) });
ok(r.ok && r.loc.endpoint === 'https://bkt.s3.ap-south-1.amazonaws.com', 'region retry: x-amz-bucket-region header');
r = await s3.listFolder(awsLoc, { fetch: fake(wrong('AuthorizationHeaderMalformed', '<Region>us-west-2</Region>', {})) });
ok(r.ok && r.loc.endpoint === 'https://bkt.s3.us-west-2.amazonaws.com', 'region retry: <Region> in the error');
r = await s3.listFolder(awsLoc, { fetch: fake((u) => (u.startsWith('https://bkt.s3.amazonaws.com/') ? xml(301, '', { location: 'https://bkt.s3.eu-central-1.amazonaws.com/?list-type=2' }) : xml(200, LIST))) });
ok(r.ok && r.loc.endpoint === 'https://bkt.s3.eu-central-1.amazonaws.com', 'region retry: Location header');
r = await s3.listFolder(P('https://s3.amazonaws.com/my.bk/p/'), { fetch: fake((u) => (u.startsWith('https://s3.amazonaws.com/') ? xml(301, err('PermanentRedirect', 'm'), { 'x-amz-bucket-region': 'us-west-1' }) : xml(200, LIST))) });
ok(r.ok && r.loc.endpoint === 'https://s3.us-west-1.amazonaws.com' && r.loc.style === 'path', 'region retry: path-style');
urls.length = 0;
r = await s3.listFolder(awsLoc, { fetch: fake(() => xml(301, err('PermanentRedirect', 'm', '<Endpoint>bkt.s3.eu-west-1.amazonaws.com</Endpoint>'))) });
ok(!r.ok && urls.length === 2, 'region retry: only once');
urls.length = 0;
r = await s3.listFolder(P('bk/p/', 'https://minio.example.org'), { fetch: fake(() => xml(301, err('PermanentRedirect', 'm', '<Endpoint>bkt.s3.eu-west-1.amazonaws.com</Endpoint>'))) });
ok(!r.ok && urls.length === 1, 'region retry: not for non-AWS endpoints');

// --- mtx: detectMtx ---
const D = mtx.detectMtx;
let d = D(['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz', 'README.txt']);
eq([d.status, d.roles, d.missing, d.prefix], ['mtx', { matrix: 'matrix.mtx.gz', features: 'features.tsv.gz', barcodes: 'barcodes.tsv.gz' }, [], ''], 'detect: standard v3');
d = D(['matrix.mtx', 'genes.tsv', 'barcodes.tsv']);
eq([d.status, d.roles], ['mtx', { matrix: 'matrix.mtx', features: 'genes.tsv', barcodes: 'barcodes.tsv' }], 'detect: legacy');
d = D(['GSM123_matrix.mtx.gz', 'GSM123_features.tsv.gz', 'GSM123_barcodes.tsv.gz']);
eq([d.status, d.prefix, d.roles.features], ['mtx', 'GSM123_', 'GSM123_features.tsv.gz'], 'detect: GEO prefix');
d = D(['GSM1_matrix.mtx.gz', 'GSM1_genes.tsv.gz', 'GSM1_barcodes.tsv.gz']);
eq([d.status, d.roles.features], ['mtx', 'GSM1_genes.tsv.gz'], 'detect: prefixed genes.tsv.gz');
d = D(['GSM1_matrix.mtx.gz', 'GSM2_matrix.mtx.gz', 'GSM1_features.tsv.gz', 'GSM1_barcodes.tsv.gz', 'GSM2_features.tsv.gz', 'GSM2_barcodes.tsv.gz']);
eq([d.status, d.prefix, d.roles.matrix, d.candidates.matrix.length], ['mtx', 'GSM1_', 'GSM1_matrix.mtx.gz', 2], 'detect: two samples, first complete one, both listed');
d = D(['GSM1_matrix.mtx.gz', 'GSM2_matrix.mtx.gz', 'GSM2_features.tsv.gz', 'GSM2_barcodes.tsv.gz']);
eq([d.status, d.roles.matrix], ['mtx', 'GSM2_matrix.mtx.gz'], 'detect: two samples, the complete one wins');
d = D(['counts.mtx.gz', 'my_genes.tsv.gz', 'cells_barcodes.tsv.gz']);
eq([d.status, d.roles.matrix, d.missing], ['mtx', 'counts.mtx.gz', []], 'detect: renamed matrix, partners still recognized by suffix');
d = D(['counts.mtx.gz', 'genes_list.tsv.gz', 'cells.tsv.gz']);
eq([d.status, d.roles, d.missing], ['maybe', { matrix: 'counts.mtx.gz' }, ['features', 'barcodes']], 'detect: renamed files -> maybe (user assigns)');
d = D(['sample1.mtx', 'sample1_genes.tsv', 'sample1_barcodes.tsv']);
eq([d.status, d.roles.features, d.roles.barcodes], ['mtx', 'sample1_genes.tsv', 'sample1_barcodes.tsv'], 'detect: renamed matrix, partners by prefix');
d = D(['matrix.mtx.gz', 'features.tsv.gz']);
eq([d.status, d.missing], ['maybe', ['barcodes']], 'detect: missing barcodes');
d = D(['matrix.mtx.gz', 'barcodes.tsv.gz']);
eq([d.status, d.missing], ['maybe', ['features']], 'detect: missing features');
d = D(['matrix.mtx.gz']);
eq([d.status, d.missing], ['maybe', ['features', 'barcodes']], 'detect: matrix only');
d = D(['matrix.mtx.gz', 'features.tsv', 'barcodes.tsv']);
eq([d.status, d.roles.features, mtx.checkRoles(d.roles)], ['mtx', 'features.tsv', 'Features must be gzipped like the matrix'], 'detect: mixed compression is detected, then rejected by checkRoles');
d = D(['matrix.mtx.gz', 'matrix.mtx', 'features.tsv.gz', 'features.tsv', 'genes.tsv', 'barcodes.tsv.gz', 'barcodes.tsv']);
eq([d.status, d.roles.matrix, d.roles.features, d.roles.barcodes], ['mtx', 'matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'], 'detect: both sets present -> same compression as the matrix');
d = D(['MATRIX.MTX.GZ', 'Features.TSV.GZ', 'Barcodes.tsv.gz']);
eq(d.status, 'mtx', 'detect: case-insensitive');
d = D(['._matrix.mtx.gz', 'matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz']);
eq(d.candidates.matrix, ['matrix.mtx.gz'], 'detect: AppleDouble files ignored');
for (const names of [[], ['a.h5ad', 'b.csv'], ['features.tsv.gz', 'barcodes.tsv.gz']]) eq(D(names).status, 'no', `detect: no mtx in ${JSON.stringify(names)}`);

// standardName / checkRoles
const v3 = { matrix: 'GSM1_matrix.mtx.gz', features: 'GSM1_genes.tsv.gz', barcodes: 'GSM1_barcodes.tsv.gz' };
eq(['matrix', 'features', 'barcodes'].map((x) => mtx.standardName(x, v3)), ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'], 'standardName: gzipped -> v3');
const legacy = { matrix: 'a.mtx', features: 'b.tsv', barcodes: 'c.tsv' };
eq(['matrix', 'features', 'barcodes'].map((x) => mtx.standardName(x, legacy)), ['matrix.mtx', 'genes.tsv', 'barcodes.tsv'], 'standardName: plain -> legacy');
eq(mtx.standardName('features', {}), 'features.tsv.gz', 'standardName: no matrix yet -> v3');
eq(mtx.checkRoles(v3), null, 'checkRoles: ok gz');
eq(mtx.checkRoles(legacy), null, 'checkRoles: ok plain');
eq(mtx.checkRoles({ ...v3, barcodes: 'barcodes.tsv' }), 'Barcodes must be gzipped like the matrix', 'checkRoles: plain barcodes with gz matrix');
eq(mtx.checkRoles({ ...legacy, features: 'genes.tsv.gz' }), 'Features must be plain like the matrix', 'checkRoles: gz features with plain matrix');
eq(mtx.checkRoles({ matrix: 'm.mtx.gz', features: 'f.tsv.gz' }), 'No barcodes file', 'checkRoles: missing role');
eq(mtx.checkRoles({ matrix: 'm.mtx.gz', features: 'x.tsv.gz', barcodes: 'x.tsv.gz' }), 'Features and barcodes are the same file', 'checkRoles: same file twice');

// local grouping
const F = (path, size = 1) => ({ name: path.split('/').pop(), webkitRelativePath: path, size });
const groups = mtx.detectLocalMtx([
  F('study/s1/matrix.mtx.gz'), F('study/s1/features.tsv.gz'), F('study/s1/barcodes.tsv.gz'),
  F('study/s2/GSM2_matrix.mtx'), F('study/s2/GSM2_genes.tsv'),
  F('study/notes.txt'), F('study/s3/x.h5ad'),
]);
eq(groups.map((g) => [g.folder, g.status, g.files.length]), [['study', 'no', 1], ['study/s1', 'mtx', 3], ['study/s2', 'maybe', 2], ['study/s3', 'no', 1]], 'local: grouped by parent folder');
eq(mtx.detectLocalMtx([{ name: 'matrix.mtx.gz' }, { name: 'features.tsv.gz' }, { name: 'barcodes.tsv.gz' }])[0].status, 'mtx', 'local: loose files without relative path');

// --- probeMtxUrl with a fake fetch ---
const site = (present, opts = {}) => async (url, init) => {
  const name = url.split('/').pop();
  if (opts.throwHead && init.method === 'HEAD') throw new TypeError('x');
  if (init.method === 'HEAD' && opts.noHead) return new Response(null, { status: 405 });
  if (init.method === 'GET' && init.headers?.Range !== 'bytes=0-0') throw new Error('GET without Range');
  if (opts.html) return new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } });
  const here = present.includes(name);
  return new Response(init.method === 'HEAD' ? null : here ? 'x' : 'no', { status: here ? (init.method === 'GET' ? 206 : 200) : (opts.missing ?? 404) });
};
const V3 = ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'];
let pr = await mtx.probeMtxUrl('https://h.example.org/data/pbmc', { fetch: site(V3) });
eq([pr.status, pr.base, pr.roles.matrix, pr.error], ['mtx', 'https://h.example.org/data/pbmc/', 'matrix.mtx.gz', undefined], 'probe: v3 folder');
pr = await mtx.probeMtxUrl('https://h.example.org/data/pbmc/?x=1#y', { fetch: site(['matrix.mtx', 'genes.tsv', 'barcodes.tsv']) });
eq([pr.status, pr.base, pr.roles], ['mtx', 'https://h.example.org/data/pbmc/', { matrix: 'matrix.mtx', features: 'genes.tsv', barcodes: 'barcodes.tsv' }], 'probe: legacy folder');
pr = await mtx.probeMtxUrl('https://h.example.org/d', { fetch: site(['matrix.mtx.gz', 'features.tsv.gz']) });
eq([pr.status, pr.missing], ['maybe', ['barcodes']], 'probe: partial -> maybe');
pr = await mtx.probeMtxUrl('https://h.example.org/d', { fetch: site([]) });
eq([pr.status, pr.error], ['no', undefined], 'probe: nothing there');
pr = await mtx.probeMtxUrl('https://h.example.org/d', { fetch: site(V3, { noHead: true }) });
eq(pr.status, 'mtx', 'probe: HEAD 405 -> GET with Range');
pr = await mtx.probeMtxUrl('https://h.example.org/d', { fetch: site(V3, { throwHead: true }) });
eq(pr.status, 'mtx', 'probe: HEAD blocked -> GET with Range');
pr = await mtx.probeMtxUrl('https://h.example.org/d', { fetch: site(V3, { missing: 403 }) });
eq(pr.status, 'mtx', 'probe: S3-style 403 for missing keys does not break found ones');
pr = await mtx.probeMtxUrl('https://h.example.org/d', { fetch: site([], { html: true }) });
eq(pr.status, 'no', 'probe: catch-all 200 HTML page is not a file');
pr = await mtx.probeMtxUrl('https://h.example.org/d', { fetch: async () => { throw new TypeError('x'); } });
eq([pr.status, pr.error], ['no', "Can't check · server doesn't allow this site"], 'probe: no answer at all');
pr = await mtx.probeMtxUrl('not a url', { fetch: site([]) });
eq([pr.status, pr.error], ['no', 'Not a URL'], 'probe: bad URL');
console.log(`ok · ${n} checks (fake fetch)`);

// --- real fetch against a local server ---
const files = new Map([
  ['/bk/data/matrix.mtx.gz', 'MTX'], ['/bk/data/features.tsv.gz', 'F'], ['/bk/data/barcodes.tsv.gz', 'B'],
  ['/bk/data/pbmc.h5ad', '0123456789'], ['/plain/legacy/matrix.mtx', 'M'], ['/plain/legacy/genes.tsv', 'G'], ['/plain/legacy/barcodes.tsv', 'B'],
]);
const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  res.setHeader('access-control-allow-origin', '*');
  if (u.searchParams.get('list-type') === '2') {
    if (u.pathname === '/nobucket') return res.writeHead(404, { 'content-type': 'application/xml' }).end(err('NoSuchBucket', 'The specified bucket does not exist'));
    if (u.pathname === '/closed') return res.writeHead(403, { 'content-type': 'application/xml' }).end(err('AccessDenied', 'Access Denied'));
    const token = u.searchParams.get('continuation-token');
    const prefix = u.searchParams.get('prefix');
    res.writeHead(200, { 'content-type': 'application/xml' });
    return res.end(
      token
        ? `<ListBucketResult><Prefix>${prefix}</Prefix><EncodingType>url</EncodingType><IsTruncated>false</IsTruncated><Contents><Key>${prefix}page2.h5</Key><Size>7</Size><LastModified>2024-01-01T00:00:00.000Z</LastModified></Contents></ListBucketResult>`
        : `<ListBucketResult><Prefix>${prefix}</Prefix><EncodingType>url</EncodingType><IsTruncated>true</IsTruncated><NextContinuationToken>tok/en=1</NextContinuationToken><Contents><Key>${prefix}my%2Bfile%20one.h5ad</Key><Size>5</Size><LastModified>2024-01-01T00:00:00.000Z</LastModified></Contents><CommonPrefixes><Prefix>${prefix}s%20z.zarr/</Prefix></CommonPrefixes></ListBucketResult>`,
    );
  }
  const body = files.get(u.pathname);
  if (body === undefined) return res.writeHead(404).end();
  if (req.method === 'HEAD') return res.writeHead(200, { 'content-length': body.length }).end();
  res.writeHead(200).end(body);
});
await new Promise((resolveListening) => server.listen(0, '127.0.0.1', resolveListening));
const origin = `http://127.0.0.1:${server.address().port}`;
try {
  const l = s3.parseBucket('bk/data/', origin);
  const p1 = await s3.listFolder(l);
  ok(p1.ok, 'server: list ok');
  eq([p1.files[0].name, p1.files[0].size, p1.folders[0].name, p1.next], ['my+file one.h5ad', 5, 's z.zarr', 'tok/en=1'], 'server: page 1 (real fetch)');
  const p2 = await s3.listFolder(p1.loc, { token: p1.next });
  eq([p2.ok, p2.files[0].key, p2.next], [true, 'data/page2.h5', null], 'server: page 2 by token');
  const get = await fetch(s3.objectUrl(l, 'data/pbmc.h5ad'));
  eq(await get.text(), '0123456789', 'server: objectUrl GETs the object');
  const nb = await s3.listFolder(s3.parseBucket('nobucket/', origin));
  eq([nb.ok, nb.error.kind, nb.error.code], [false, 'not-found', 'NoSuchBucket'], 'server: NoSuchBucket');
  const dn = await s3.listFolder(s3.parseBucket('closed/', origin));
  eq([dn.ok, dn.error.kind], [false, 'denied'], 'server: AccessDenied');
  const closed = createServer();
  await new Promise((r) => closed.listen(0, '127.0.0.1', r));
  const closedPort = closed.address().port;
  await new Promise((r) => closed.close(r));
  const down = await s3.listFolder(s3.parseBucket('bk/', `http://127.0.0.1:${closedPort}`));
  eq([down.ok, down.error.kind], [false, 'network'], 'server: closed port -> network');
  const pm = await mtx.probeMtxUrl(`${origin}/bk/data`);
  eq([pm.status, pm.roles.matrix], ['mtx', 'matrix.mtx.gz'], 'server: probe v3 folder (real HEAD)');
  const pl = await mtx.probeMtxUrl(`${origin}/plain/legacy/`);
  eq([pl.status, pl.roles.features], ['mtx', 'genes.tsv'], 'server: probe legacy folder');
  const pn = await mtx.probeMtxUrl(`${origin}/nothing/here`);
  eq([pn.status, pn.error], ['no', undefined], 'server: probe empty -> no');
  console.log(`ok · ${n} checks in all (real fetch against ${origin})`);
} finally {
  server.close();
}
