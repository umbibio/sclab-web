// A fake S3 for tests and for checking the picker's S3 tab in a browser: path-style, ListObjectsV2 (delimiter "/",
// url-encoded keys, 1,000 keys a page with continuation tokens), CORS headers, plus a bucket whose listing is denied
// (403) and one without CORS, and a `private` bucket that needs AWS SigV4 and takes writes. All data is synthetic
// (generated here); nothing is read from disk except the optional --h5ad file.
//
//   node scripts/fake-s3.mjs [--port 8787] [--h5ad /path/to/synthetic.h5ad]     serve until killed
//        [--quota BYTES] [--max-object BYTES] [--fail-part N] [--drop-part N]   private bucket limits / faults (below)
//   import { startFakeS3 } from './fake-s3.mjs'                                  in a test: await startFakeS3()
//
// Buckets (path style, `http://127.0.0.1:PORT/<bucket>`):
//   demo     .h5ad, 10x .h5, a .zarr folder, 10x mtx folders: standard, GSM prefix, legacy, missing a file, renamed, mixed
//            compression, a 2,500-object folder (samples/) for Load more, and tables/ (csv, tsv, txt, gz, xlsx and non-table
//            files, a sub-folder) for Attach Metadata's table browser
//   locked   listing denied (403 AccessDenied); objects are public (locked/data/pbmc.h5ad)
//   nocors   answers without CORS headers (the browser shows "No CORS access")
//   norange  the demo objects from a server that ignores Range (answers 200 with the whole body), for header reads
//   private  empty, in memory, SigV4 only (region us-east-1, service s3; Authorization header or presigned query
//            X-Amz-Signature; x-amz-content-sha256 hex or UNSIGNED-PAYLOAD; x-amz-date within 15 min; x-amz-* headers
//            must be signed). Read-write: PutObject, DeleteObject, HeadObject, GetObject (Range, If-Match, If-None-Match),
//            ListObjectsV2 (prefix, delimiter, start-after, tokens, encoding-type), PutObject/Complete with If-None-Match: *,
//            multipart: Create / UploadPart / Complete / Abort / ListParts / ListMultipartUploads (ETag = md5 per part,
//            md5(concat of part md5s)-N for the object; parts under 5 MiB except the last: EntityTooSmall at Complete;
//            InvalidPart, InvalidPartOrder, NoSuchUpload). Errors are S3 XML: SignatureDoesNotMatch (shows the canonical
//            request), InvalidAccessKeyId, RequestTimeTooSkewed, ExpiredToken, InvalidToken, AccessDenied (no auth, read-only
//            key writing, expired presign), XAmzContentSHA256Mismatch, BadDigest, EntityTooLarge, QuotaExceeded (507).
//            CORS: preflight allows GET HEAD PUT POST DELETE and the headers authorization, content-type, content-md5,
//            range, if-*, x-amz-*; responses expose ETag (and Content-Length, Content-Range, x-amz-*)
//   anything else: 404 NoSuchBucket. The anonymous buckets are read-only (PUT/POST/DELETE: 403 AccessDenied)
//
// Test keys (FAKE_S3_KEYS, obviously fake): rw AKIDTESTFAKE / fake-secret-for-tests; ro AKIDTESTFAKERO (reads only, a write is
// AccessDenied) / fake-readonly-secret-for-tests; temp ASIDTESTFAKETMP / fake-temp-secret-for-tests with sessionToken
// fake-session-token-for-tests (x-amz-security-token required); expired ASIDTESTFAKEEXP (ExpiredToken).
//
// startFakeS3 options (all for `private`): quotaBytes (objects + pending parts; over it: 507 QuotaExceeded), maxObjectBytes
// (a PutObject / part / completed object over it: 400 EntityTooLarge), minPartBytes (5 MiB), failPart / dropPart (N or [N, M]:
// the Nth UploadPart request since start, or since faults.reset(), answers 500 InternalError / has its connection dropped; the
// retry is the next request and succeeds). The result has `private` (objects, uploads, usedBytes(), clear()) and `faults`
// (failPart, dropPart arrays and partCalls, all assignable; expire = N: the next N presigned requests without an Origin
// header answer 403 "Request has expired", counted in `expired`; partDelayMs: each UploadPart waits first), `keys`,
// `region`.
import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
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
const err = (code, message, extra = '') => `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message>${extra}</Error>`;

/** Synthetic cell table for Attach Metadata: the barcodes of `synthetic10x` (so a table matches a dataset built from it), made-up columns. */
export function syntheticTable(nCells = 300, sep = ',') {
  const types = ['CD4 T', 'B', 'Monocyte', 'NK', 'CD8 T'];
  const code = (i) => `${[0, 1, 2, 3, 4, 5, 6, 7].map((k) => 'ACGT'[(i >> (2 * k)) & 3]).join('')}-1`;
  const rows = Array.from({ length: nCells }, (_, i) => [code(i), types[i % types.length], `D${1 + (i % 3)}`]);
  return [['barcode', 'cell_type', 'donor'], ...rows].map((r) => r.join(sep)).join('\n') + '\n';
}

/** The `demo` bucket's objects: key -> Buffer | () => Buffer. */
function demoObjects(h5adPath) {
  const d = synthetic10x();
  const gz = (t) => gzipSync(t);
  const o = new Map();
  const put = (k, v) => o.set(k, typeof v === 'string' ? Buffer.from(v) : v);
  put('README.md', '# fake bucket\n');
  put('cell annotations.csv', 'barcode,celltype\nAAAA,T\n');
  put('pbmc-10k_filtered.h5', Buffer.from('not a real hdf5 file'));
  // claims 400 MB (listing and Content-Length), streams zeros: for the early "likely too large" line; not a real h5ad
  o.set('huge-claimed.h5ad', { fakeSize: 400 * 2 ** 20 });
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
  // a header with comment lines before the size line, plain and gzipped (Cell Ranger writes one "%" line, others more)
  const commented = d.matrix.replace('%\n', '% generated by a test\n%\n% another comment\n');
  put('commented-mtx/matrix.mtx', commented);
  put('commented-mtx/genes.tsv', d.genes);
  put('commented-mtx/barcodes.tsv', d.barcodes);
  put('pbmc-5k-mtx/matrix.mtx.gz', std['matrix.mtx.gz']);
  put('pbmc-5k-mtx/features.tsv.gz', std['features.tsv.gz']);
  put('pbmc-renamed/counts.mtx.gz', std['matrix.mtx.gz']);
  put('pbmc-renamed/genes_renamed.tsv.gz', std['features.tsv.gz']);
  put('pbmc-renamed/cells.tsv.gz', std['barcodes.tsv.gz']);
  put('pbmc-renamed/notes.txt', 'renamed files\n');
  put('mixed/matrix.mtx.gz', std['matrix.mtx.gz']);
  put('mixed/features.tsv', d.features);
  put('mixed/barcodes.tsv.gz', std['barcodes.tsv.gz']);
  // tables/: Attach Metadata's table browser (csv, tsv, txt, gz are tables; the rest is listed greyed out)
  put('tables/cell_annotations.csv', syntheticTable());
  put('tables/cell_annotations.csv.gz', gz(syntheticTable()));
  put('tables/donors.tsv', syntheticTable(300, '\t'));
  put('tables/notes.txt', 'synthetic notes\n');
  put('tables/batch-info.xlsx', Buffer.from('not a real xlsx file'));
  put('tables/README.md', '# synthetic tables\n');
  put('tables/pbmc-12k.h5ad', Buffer.from('not a real h5ad'));
  put('tables/old/cell_annotations.2023.csv', syntheticTable(50));
  for (let i = 1; i <= 2500; i++) put(`samples/sample_${String(i).padStart(4, '0')}_filtered.h5`, 'x');
  return o;
}

// ---- the `private` bucket: SigV4 verification and an in-memory read-write store ----

export const FAKE_S3_REGION = 'us-east-1';
/** Test credentials, obviously fake. `temp` needs its sessionToken; `ro` can only read. */
export const FAKE_S3_KEYS = {
  rw: { accessKeyId: 'AKIDTESTFAKE', secretAccessKey: 'fake-secret-for-tests' },
  ro: { accessKeyId: 'AKIDTESTFAKERO', secretAccessKey: 'fake-readonly-secret-for-tests' },
  temp: { accessKeyId: 'ASIDTESTFAKETMP', secretAccessKey: 'fake-temp-secret-for-tests', sessionToken: 'fake-session-token-for-tests' },
  expired: { accessKeyId: 'ASIDTESTFAKEEXP', secretAccessKey: 'fake-expired-secret-for-tests', sessionToken: 'fake-expired-token-for-tests' },
};
const KEY_FLAGS = { AKIDTESTFAKERO: { readOnly: true }, ASIDTESTFAKEEXP: { expired: true } };
const KEY_TABLE = new Map(Object.values(FAKE_S3_KEYS).map((k) => [k.accessKeyId, { ...k, ...KEY_FLAGS[k.accessKeyId] }]));

const MIN_PART = 5 * 2 ** 20;
const SKEW_MS = 15 * 60 * 1000;
const sha256hex = (b) => createHash('sha256').update(b).digest('hex');
const hmac = (k, s) => createHmac('sha256', k).update(s).digest();
const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
/** RFC 3986 unreserved only (what SigV4 wants): encodeURIComponent also leaves ! ' ( ) * alone. */
const sigEnc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const etagXml = (hex) => `&quot;${hex}&quot;`;
const parseQuery = (qs) =>
  qs
    .split('&')
    .filter(Boolean)
    .map((p) => {
      const i = p.indexOf('=');
      const dec = (t) => safeDecode(t.replace(/\+/g, ' '));
      return i < 0 ? [dec(p), ''] : [dec(p.slice(0, i)), dec(p.slice(i + 1))];
    });
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const parseAmzDate = (s) => {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(s ?? '');
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
};
const toAmzDate = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');

/**
 * Verifies a request signed with SigV4 (Authorization header or presigned query). Returns { key, payloadHash } or
 * { error: [status, code, message, extraXml] }.
 */
function verifySigV4(req, now) {
  const E = (status, code, message, extra = '') => ({ error: [status, code, message, extra] });
  const rawUrl = req.url;
  const qi = rawUrl.indexOf('?');
  const rawPath = qi < 0 ? rawUrl : rawUrl.slice(0, qi);
  const pairs = parseQuery(qi < 0 ? '' : rawUrl.slice(qi + 1));
  const q = (n) => pairs.find((p) => p[0] === n)?.[1];
  const h = req.headers;
  let presigned = false;
  let credential, signedList, signature, amzDate, expires;
  if (h.authorization !== undefined) {
    const m = /^AWS4-HMAC-SHA256\s+(.*)$/.exec(h.authorization);
    if (!m) return E(400, 'AuthorizationHeaderMalformed', 'The authorization header is malformed; the algorithm must be AWS4-HMAC-SHA256.');
    const f = Object.fromEntries(m[1].split(/\s*,\s*/).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));
    if (!f.Credential || !f.SignedHeaders || !f.Signature) return E(400, 'AuthorizationHeaderMalformed', 'The authorization header is malformed; Credential, SignedHeaders and Signature are required.');
    ({ Credential: credential, Signature: signature } = f);
    signedList = f.SignedHeaders.split(';');
    amzDate = h['x-amz-date'];
    if (!amzDate && h.date) {
      const t = Date.parse(h.date);
      amzDate = Number.isNaN(t) ? undefined : toAmzDate(t);
    }
  } else if (q('X-Amz-Algorithm') !== undefined) {
    presigned = true;
    if (q('X-Amz-Algorithm') !== 'AWS4-HMAC-SHA256') return E(400, 'AuthorizationQueryParametersError', 'X-Amz-Algorithm only supports "AWS4-HMAC-SHA256".');
    credential = q('X-Amz-Credential');
    signedList = (q('X-Amz-SignedHeaders') ?? '').split(';');
    signature = q('X-Amz-Signature');
    amzDate = q('X-Amz-Date');
    expires = Number(q('X-Amz-Expires'));
    if (!credential || !signature || !amzDate || !q('X-Amz-SignedHeaders') || q('X-Amz-Expires') === undefined) return E(400, 'AuthorizationQueryParametersError', 'Query-string authentication requires the X-Amz-Algorithm, X-Amz-Credential, X-Amz-Signature, X-Amz-Date, X-Amz-SignedHeaders, and X-Amz-Expires parameters.');
    if (!(expires >= 1 && expires <= 604800)) return E(400, 'AuthorizationQueryParametersError', 'X-Amz-Expires must be between 1 and 604800 seconds.');
  } else {
    return E(403, 'AccessDenied', 'Access Denied');
  }
  const scope = credential.split('/');
  if (scope.length !== 5 || scope[4] !== 'aws4_request') return E(400, 'AuthorizationHeaderMalformed', 'The authorization header is malformed; the Credential is mal-formed; expecting "<YOUR-AKID>/YYYYMMDD/REGION/SERVICE/aws4_request".');
  const [akid, day, region, service] = scope;
  const key = KEY_TABLE.get(akid);
  if (!key) return E(403, 'InvalidAccessKeyId', 'The AWS Access Key Id you provided does not exist in our records.', `<AWSAccessKeyId>${xmlEsc(akid)}</AWSAccessKeyId>`);
  const t = parseAmzDate(amzDate);
  if (Number.isNaN(t)) return E(403, 'AccessDenied', 'AWS authentication requires a valid Date or x-amz-date header');
  if (region !== FAKE_S3_REGION) return E(400, 'AuthorizationHeaderMalformed', `The authorization header is malformed; the region '${xmlEsc(region)}' is wrong; expecting '${FAKE_S3_REGION}'`, `<Region>${FAKE_S3_REGION}</Region>`);
  if (service !== 's3' || day !== amzDate.slice(0, 8)) return E(400, 'AuthorizationHeaderMalformed', 'The authorization header is malformed; the Credential scope does not match the request (date or service).');
  const skewed = () => E(403, 'RequestTimeTooSkewed', 'The difference between the request time and the current time is too large.', `<RequestTime>${amzDate}</RequestTime><ServerTime>${new Date(now).toISOString()}</ServerTime><MaxAllowedSkewMilliseconds>${SKEW_MS}</MaxAllowedSkewMilliseconds>`);
  if (presigned) {
    if (t - now > SKEW_MS) return skewed();
    if (now > t + expires * 1000) return E(403, 'AccessDenied', 'Request has expired', `<X-Amz-Expires>${expires}</X-Amz-Expires><Expires>${new Date(t + expires * 1000).toISOString()}</Expires><ServerTime>${new Date(now).toISOString()}</ServerTime>`);
  } else if (Math.abs(now - t) > SKEW_MS) {
    return skewed();
  }
  if (!signedList.includes('host')) return E(403, 'AccessDenied', 'There were headers present in the request which were not signed', '<HeadersNotSigned>host</HeadersNotSigned>');
  if (!presigned) {
    const unsigned = Object.keys(h).filter((n) => n.startsWith('x-amz-') && !signedList.includes(n));
    if (unsigned.length) return E(403, 'AccessDenied', 'There were headers present in the request which were not signed', `<HeadersNotSigned>${xmlEsc(unsigned.join(','))}</HeadersNotSigned>`);
    if (h['x-amz-content-sha256'] === undefined) return E(400, 'InvalidRequest', 'Missing required header for this request: x-amz-content-sha256');
  }
  const payloadHash = presigned ? (q('X-Amz-Content-Sha256') ?? 'UNSIGNED-PAYLOAD') : h['x-amz-content-sha256'];
  // canonical request
  const raw = new Map();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const n = req.rawHeaders[i].toLowerCase();
    raw.set(n, [...(raw.get(n) ?? []), req.rawHeaders[i + 1].trim().replace(/\s+/g, ' ')]);
  }
  const canonHeaders = signedList.map((n) => `${n}:${(raw.get(n) ?? ['']).join(',')}\n`).join('');
  const canonUri = (rawPath || '/').split('/').map((s) => sigEnc(safeDecode(s))).join('/');
  const canonQuery = pairs
    .filter((p) => !(presigned && p[0] === 'X-Amz-Signature'))
    .map(([k, v]) => [sigEnc(k), sigEnc(v)])
    .sort((a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const canonical = [req.method, canonUri, canonQuery, canonHeaders, signedList.join(';'), payloadHash].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, `${day}/${region}/${service}/aws4_request`, sha256hex(canonical)].join('\n');
  const kSigning = hmac(hmac(hmac(hmac('AWS4' + key.secretAccessKey, day), region), service), 'aws4_request');
  const want = Buffer.from(createHmac('sha256', kSigning).update(stringToSign).digest('hex'));
  const got = Buffer.from(String(signature));
  if (want.length !== got.length || !timingSafeEqual(want, got)) {
    return E(403, 'SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided. Check your key and signing method.',
      `<AWSAccessKeyId>${akid}</AWSAccessKeyId><StringToSign>${xmlEsc(stringToSign)}</StringToSign><CanonicalRequest>${xmlEsc(canonical)}</CanonicalRequest>`);
  }
  if (key.sessionToken) {
    const tok = presigned ? q('X-Amz-Security-Token') : h['x-amz-security-token'];
    if (tok !== key.sessionToken) return E(400, 'InvalidToken', 'The provided token is malformed or otherwise invalid.');
    if (key.expired) return E(400, 'ExpiredToken', 'The provided token has expired.');
  }
  return { key, payloadHash, presigned };
}

const CORS_EXPOSE = 'ETag, Content-Length, Content-Range, Content-Type, Last-Modified, x-amz-request-id, x-amz-id-2, x-amz-version-id';
const CORS_METHODS = ['GET', 'HEAD', 'PUT', 'POST', 'DELETE'];
const CORS_HEADER_OK = /^(authorization|content-type|content-md5|content-length|range|cache-control|expect|if-(match|none-match|modified-since|unmodified-since)|x-amz-.+)$/;

/** The `private` bucket's handler and store. */
function createPrivateBucket({ quotaBytes = Infinity, maxObjectBytes = Infinity, minPartBytes = MIN_PART, failPart = [], dropPart = [] }) {
  const objects = new Map(); // key -> { data, etag, lastModified, contentType, meta }
  const uploads = new Map(); // uploadId -> { key, initiated, contentType, meta, parts: Map(n -> { data, md5, etag, lastModified }) }
  const faults = {
    failPart: [failPart].flat().filter((n) => n !== undefined),
    dropPart: [dropPart].flat().filter((n) => n !== undefined),
    partCalls: 0,
    /** the next N presigned requests without an Origin header (a link a non-browser client holds: a Jupyter kernel's
     *  GET, PUT, UploadPart) answer 403 AccessDenied "Request has expired", as a link past its X-Amz-Expires does: a
     *  client that signs again once gets through when N is 1, and fails when N is 2. A page's requests (signed just
     *  before they go) are not touched. */
    expire: 0,
    /** presigned requests answered as expired so far */
    expired: 0,
    /** ms each UploadPart waits before it is read (a slow link, for a Cancel mid-upload) */
    partDelayMs: 0,
    reset() {
      faults.partCalls = 0;
      faults.expire = 0;
      faults.expired = 0;
      faults.partDelayMs = 0;
    },
  };
  const usedBytes = () => {
    let n = 0;
    for (const o of objects.values()) n += o.data.length;
    for (const u of uploads.values()) for (const p of u.parts.values()) n += p.data.length;
    return n;
  };

  const handle = async (req, res, u) => {
    const rid = randomBytes(8).toString('hex').toUpperCase();
    const base = { 'access-control-allow-origin': '*', 'access-control-expose-headers': CORS_EXPOSE, 'x-amz-request-id': rid, 'x-amz-id-2': randomBytes(12).toString('base64'), server: 'FakeS3' };
    const send = (status, headers = {}, payload) => {
      res.writeHead(status, { ...base, ...headers });
      res.end(payload);
    };
    const xml = (status, body, headers = {}) => send(status, { 'content-type': 'application/xml' , ...headers }, `<?xml version="1.0" encoding="UTF-8"?>${body}`);
    const fail = (status, code, message, extra = '') => xml(status, `<Error><Code>${code}</Code><Message>${message}</Message>${extra}<RequestId>${rid}</RequestId></Error>`);

    if (req.method === 'OPTIONS') {
      req.resume();
      const method = req.headers['access-control-request-method'];
      const asked = (req.headers['access-control-request-headers'] ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      if (!method || !CORS_METHODS.includes(method) || !asked.every((n) => CORS_HEADER_OK.test(n))) {
        res.writeHead(403, { 'content-type': 'application/xml' });
        return res.end(err('AccessForbidden', "CORSResponse: This CORS request is not allowed. This is usually because the evaluation of Origin, request method / Access-Control-Request-Method or Access-Control-Request-Headers are not whitelisted by the resource's CORS spec."));
      }
      return send(200, {
        'access-control-allow-methods': CORS_METHODS.join(', '),
        'access-control-allow-headers': asked.join(', '),
        'access-control-max-age': '3000',
        vary: 'Origin, Access-Control-Request-Headers, Access-Control-Request-Method',
        'content-length': '0',
      });
    }

    const auth = verifySigV4(req, Date.now());
    if (auth.error) {
      req.resume();
      return fail(...auth.error);
    }
    if (auth.presigned && faults.expire > 0 && !req.headers.origin) {
      faults.expire--;
      faults.expired++;
      req.resume();
      return fail(403, 'AccessDenied', 'Request has expired', '<X-Amz-Expires>1</X-Amz-Expires>');
    }
    const writes = req.method !== 'GET' && req.method !== 'HEAD';
    if (writes && auth.key.readOnly) {
      req.resume();
      return fail(403, 'AccessDenied', 'Access Denied');
    }
    const q = u.searchParams;
    const key = safeDecode(u.pathname.replace(/^\/[^/]*\/?/, ''));
    const uploadId = q.get('uploadId');
    const isPart = req.method === 'PUT' && uploadId !== null && q.has('partNumber');
    if (isPart) {
      faults.partCalls++;
      if (faults.dropPart.includes(faults.partCalls)) return req.socket.destroy();
      if (faults.partDelayMs) await new Promise((r) => setTimeout(r, faults.partDelayMs));
    }
    const failThis = isPart && faults.failPart.includes(faults.partCalls);

    // body (PUT / POST): hashed while read, kept unless over the cap
    let body = { data: Buffer.alloc(0), size: 0, over: false, sha: sha256hex(''), md5: createHash('md5').update('').digest() };
    if (req.method === 'PUT' || req.method === 'POST') {
      const limit = failThis ? 0 : req.method === 'POST' ? 2 ** 20 : maxObjectBytes;
      body = await new Promise((resolve, reject) => {
        const chunks = [];
        const sha = createHash('sha256');
        const md5 = createHash('md5');
        let size = 0;
        let over = false;
        req.on('data', (c) => {
          size += c.length;
          sha.update(c);
          md5.update(c);
          if (over) return;
          if (size > limit) {
            over = true;
            chunks.length = 0;
          } else chunks.push(c);
        });
        req.on('end', () => resolve({ data: over ? null : Buffer.concat(chunks), size, over, sha: sha.digest('hex'), md5: md5.digest() }));
        req.on('error', reject);
        req.on('close', () => req.complete || reject(new Error('client closed')));
      });
    } else {
      req.resume();
    }
    if (failThis) return fail(500, 'InternalError', 'We encountered an internal error. Please try again.');
    if (writes) {
      const ph = auth.payloadHash;
      if (/^STREAMING-/.test(ph)) return fail(501, 'NotImplemented', 'aws-chunked uploads are not supported by the fake');
      if (ph !== 'UNSIGNED-PAYLOAD') {
        if (!/^[0-9a-f]{64}$/.test(ph)) return fail(400, 'InvalidArgument', 'x-amz-content-sha256 must be UNSIGNED-PAYLOAD, STREAMING-AWS4-HMAC-SHA256-PAYLOAD, or a valid sha256 value.');
        if (ph !== body.sha) return fail(400, 'XAmzContentSHA256Mismatch', "The provided 'x-amz-content-sha256' header does not match what was computed.", `<ClientComputedContentSHA256>${ph}</ClientComputedContentSHA256><S3ComputedContentSHA256>${body.sha}</S3ComputedContentSHA256>`);
      }
      const md5h = req.headers['content-md5'];
      if (md5h !== undefined) {
        if (!/^[A-Za-z0-9+/]{22}==$/.test(md5h)) return fail(400, 'InvalidDigest', 'The Content-MD5 you specified was invalid.');
        if (md5h !== body.md5.toString('base64')) return fail(400, 'BadDigest', 'The Content-MD5 you specified did not match what we received.');
      }
    }

    const tooBig = () => fail(400, 'EntityTooLarge', 'Your proposed upload exceeds the maximum allowed size', `<ProposedSize>${body.size}</ProposedSize><MaxSizeAllowed>${maxObjectBytes}</MaxSizeAllowed>`);
    const quotaHit = (extra) => {
      if (usedBytes() + extra <= quotaBytes) return false;
      fail(507, 'QuotaExceeded', 'The bucket quota would be exceeded.', `<Quota>${quotaBytes}</Quota><Used>${usedBytes()}</Used>`);
      return true;
    };
    const noUpload = () => fail(404, 'NoSuchUpload', 'The specified upload does not exist. The upload ID may be invalid, or the upload may have been aborted or completed.', `<UploadId>${xmlEsc(uploadId)}</UploadId>`);
    const objHeaders = (o) => ({
      etag: `"${o.etag}"`,
      'last-modified': new Date(o.lastModified).toUTCString(),
      'content-type': o.contentType,
      'accept-ranges': 'bytes',
      ...Object.fromEntries(Object.entries(o.meta).map(([k, v]) => [`x-amz-meta-${k}`, v])),
    });
    const metaOf = () => Object.fromEntries(Object.entries(req.headers).filter(([k]) => k.startsWith('x-amz-meta-')).map(([k, v]) => [k.slice(11), v]));
    const ctOf = () => req.headers['content-type'] ?? 'binary/octet-stream';
    const etagIn = (v) => String(v).replace(/^W\//, '').replace(/^"|"$/g, '').replace(/^&quot;|&quot;$/g, '');
    const preconditionFails = () => {
      const cur = objects.get(key);
      const inm = req.headers['if-none-match'];
      const im = req.headers['if-match'];
      return (inm === '*' && cur) || (im !== undefined && im !== '*' && (!cur || etagIn(im) !== cur.etag)) || (im === '*' && !cur);
    };
    const preFail = () => fail(412, 'PreconditionFailed', 'At least one of the pre-conditions you specified did not hold', '<Condition>If-Match/If-None-Match</Condition>');
    if (Buffer.byteLength(key) > 1024) return fail(400, 'KeyTooLongError', 'Your key is too long');

    // --- bucket level
    if (key === '') {
      if (req.method === 'HEAD') return send(200, { 'content-length': '0' });
      if (req.method === 'GET' && q.get('list-type') === '2') {
        const prefix = q.get('prefix') ?? '';
        const delim = q.get('delimiter') ?? '';
        const max = Math.min(q.has('max-keys') ? Number(q.get('max-keys')) : 1000, 1000);
        if (!(max >= 0)) return fail(400, 'InvalidArgument', 'Argument maxKeys must be an integer between 0 and 2147483647');
        const tokenRaw = q.get('continuation-token');
        const marker = tokenRaw ? Buffer.from(tokenRaw, 'base64url').toString() : (q.get('start-after') ?? '');
        const entries = [];
        const seen = new Set();
        for (const k of [...objects.keys()].sort()) {
          if (!k.startsWith(prefix)) continue;
          const rest = k.slice(prefix.length);
          const i = delim ? rest.indexOf(delim) : -1;
          if (i < 0) entries.push({ name: k, key: k });
          else {
            const p = prefix + rest.slice(0, i + delim.length);
            if (!seen.has(p)) {
              seen.add(p);
              entries.push({ name: p, prefix: p });
            }
          }
        }
        const after = entries.filter((e) => e.name > marker);
        const page = after.slice(0, max);
        const more = after.length > max;
        const url = q.get('encoding-type') === 'url';
        const kx = (s) => (url ? urlEnc(s) : xmlEsc(s));
        const contents = (e) => {
          const o = objects.get(e.key);
          return `<Contents><Key>${kx(e.key)}</Key><LastModified>${new Date(o.lastModified).toISOString()}</LastModified><ETag>${etagXml(o.etag)}</ETag><Size>${o.data.length}</Size><StorageClass>STANDARD</StorageClass></Contents>`;
        };
        return xml(
          200,
          `<ListBucketResult><Name>private</Name><Prefix>${kx(prefix)}</Prefix>${tokenRaw ? `<ContinuationToken>${xmlEsc(tokenRaw)}</ContinuationToken>` : ''}` +
            `${q.has('start-after') ? `<StartAfter>${kx(q.get('start-after'))}</StartAfter>` : ''}<KeyCount>${page.length}</KeyCount><MaxKeys>${max}</MaxKeys>` +
            `${delim ? `<Delimiter>${kx(delim)}</Delimiter>` : ''}${url ? '<EncodingType>url</EncodingType>' : ''}<IsTruncated>${more}</IsTruncated>` +
            (more ? `<NextContinuationToken>${Buffer.from(page[page.length - 1].name).toString('base64url')}</NextContinuationToken>` : '') +
            page.filter((e) => e.key).map(contents).join('') +
            page.filter((e) => e.prefix).map((e) => `<CommonPrefixes><Prefix>${kx(e.prefix)}</Prefix></CommonPrefixes>`).join('') +
            '</ListBucketResult>',
        );
      }
      if (req.method === 'GET' && q.has('uploads')) {
        const prefix = q.get('prefix') ?? '';
        const list = [...uploads.entries()].filter(([, up]) => up.key.startsWith(prefix)).sort((a, b) => cmp(a[1].key, b[1].key) || cmp(a[1].initiated, b[1].initiated));
        const items = list.map(([id, up]) => `<Upload><Key>${xmlEsc(up.key)}</Key><UploadId>${id}</UploadId><Initiated>${new Date(up.initiated).toISOString()}</Initiated><StorageClass>STANDARD</StorageClass></Upload>`);
        return xml(200, `<ListMultipartUploadsResult><Bucket>private</Bucket><Prefix>${xmlEsc(prefix)}</Prefix><MaxUploads>1000</MaxUploads><IsTruncated>false</IsTruncated>${items.join('')}</ListMultipartUploadsResult>`);
      }
      return fail(501, 'NotImplemented', 'A header you provided implies functionality that is not implemented');
    }

    // --- object level
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (uploadId !== null) {
        const up = uploads.get(uploadId);
        if (!up || up.key !== key) return noUpload();
        const marker = Number(q.get('part-number-marker') ?? 0);
        const max = Math.min(q.has('max-parts') ? Number(q.get('max-parts')) : 1000, 1000);
        const parts = [...up.parts.entries()].sort((a, b) => a[0] - b[0]).filter(([n]) => n > marker);
        const page = parts.slice(0, max);
        const more = parts.length > max;
        const items = page.map(([n, p]) => `<Part><PartNumber>${n}</PartNumber><LastModified>${new Date(p.lastModified).toISOString()}</LastModified><ETag>${etagXml(p.etag)}</ETag><Size>${p.data.length}</Size></Part>`);
        return xml(200, `<ListPartsResult><Bucket>private</Bucket><Key>${xmlEsc(key)}</Key><UploadId>${uploadId}</UploadId><PartNumberMarker>${marker}</PartNumberMarker>${more ? `<NextPartNumberMarker>${page[page.length - 1][0]}</NextPartNumberMarker>` : ''}<MaxParts>${max}</MaxParts><IsTruncated>${more}</IsTruncated>${items.join('')}</ListPartsResult>`);
      }
      const o = objects.get(key);
      if (!o) return fail(404, 'NoSuchKey', 'The specified key does not exist.', `<Key>${xmlEsc(key)}</Key>`);
      const inm = req.headers['if-none-match'];
      const im = req.headers['if-match'];
      if (im !== undefined && im !== '*' && etagIn(im) !== o.etag) return preFail();
      if (inm !== undefined && (inm === '*' || etagIn(inm) === o.etag)) return send(304, { etag: `"${o.etag}"` });
      const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      if (r && (r[1] || r[2])) {
        const len = o.data.length;
        const a = r[1] ? Number(r[1]) : Math.max(len - Number(r[2]), 0);
        const b = r[1] && r[2] ? Math.min(Number(r[2]), len - 1) : len - 1;
        if (a >= len || a > b) return fail(416, 'InvalidRange', 'The requested range is not satisfiable', `<RangeRequested>${xmlEsc(req.headers.range)}</RangeRequested><ActualObjectSize>${len}</ActualObjectSize>`);
        return send(206, { ...objHeaders(o), 'content-range': `bytes ${a}-${b}/${len}`, 'content-length': String(b - a + 1) }, req.method === 'HEAD' ? undefined : o.data.subarray(a, b + 1));
      }
      return send(200, { ...objHeaders(o), 'content-length': String(o.data.length) }, req.method === 'HEAD' ? undefined : o.data);
    }
    if (req.method === 'DELETE') {
      if (uploadId !== null) {
        const up = uploads.get(uploadId);
        if (!up || up.key !== key) return noUpload();
        uploads.delete(uploadId);
        return send(204);
      }
      objects.delete(key);
      return send(204);
    }
    if (req.method === 'PUT') {
      if (req.headers['x-amz-copy-source'] !== undefined) return fail(501, 'NotImplemented', 'CopyObject is not implemented by the fake');
      if (isPart) {
        const up = uploads.get(uploadId);
        if (!up || up.key !== key) return noUpload();
        const n = Number(q.get('partNumber'));
        if (!Number.isInteger(n) || n < 1 || n > 10000) return fail(400, 'InvalidArgument', 'Part number must be an integer between 1 and 10000, inclusive', `<ArgumentName>partNumber</ArgumentName><ArgumentValue>${xmlEsc(q.get('partNumber'))}</ArgumentValue>`);
        if (body.over) return tooBig();
        if (quotaHit(body.size - (up.parts.get(n)?.data.length ?? 0))) return;
        up.parts.set(n, { data: body.data, md5: body.md5, etag: body.md5.toString('hex'), lastModified: Date.now() });
        return send(200, { etag: `"${body.md5.toString('hex')}"`, 'content-length': '0' });
      }
      if (uploadId !== null) return fail(400, 'InvalidArgument', 'partNumber is required with uploadId');
      if (body.over) return tooBig();
      if (preconditionFails()) return preFail();
      if (quotaHit(body.size - (objects.get(key)?.data.length ?? 0))) return;
      const etag = body.md5.toString('hex');
      objects.set(key, { data: body.data, etag, lastModified: Date.now(), contentType: ctOf(), meta: metaOf() });
      return send(200, { etag: `"${etag}"`, 'content-length': '0' });
    }
    if (req.method === 'POST') {
      if (q.has('uploads')) {
        const id = 'fakeupload-' + randomBytes(12).toString('hex');
        uploads.set(id, { key, initiated: Date.now(), contentType: ctOf(), meta: metaOf(), parts: new Map() });
        return xml(200, `<InitiateMultipartUploadResult><Bucket>private</Bucket><Key>${xmlEsc(key)}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
      }
      if (uploadId !== null) {
        const up = uploads.get(uploadId);
        if (!up || up.key !== key) return noUpload();
        const text = body.data?.toString('utf8') ?? '';
        const listed = [...text.matchAll(/<Part>([\s\S]*?)<\/Part>/g)].map((m) => ({
          n: Number(/<PartNumber>\s*(\d+)\s*<\/PartNumber>/.exec(m[1])?.[1]),
          etag: etagIn(/<ETag>([\s\S]*?)<\/ETag>/.exec(m[1])?.[1]?.trim() ?? ''),
        }));
        if (!/<CompleteMultipartUpload[\s>]/.test(text) || !listed.length || listed.some((p) => !Number.isInteger(p.n))) return fail(400, 'MalformedXML', 'The XML you provided was not well-formed or did not validate against our published schema.');
        if (listed.some((p, i) => i > 0 && p.n <= listed[i - 1].n)) return fail(400, 'InvalidPartOrder', 'The list of parts was not in ascending order. Parts must be ordered by part number.', `<UploadId>${uploadId}</UploadId>`);
        for (const p of listed) {
          const have = up.parts.get(p.n);
          if (!have || have.etag !== p.etag) return fail(400, 'InvalidPart', "One or more of the specified parts could not be found.  The part may not have been uploaded, or the specified entity tag may not match the part's entity tag.", `<UploadId>${uploadId}</UploadId><PartNumber>${p.n}</PartNumber>`);
        }
        for (const p of listed.slice(0, -1)) {
          const size = up.parts.get(p.n).data.length;
          if (size < minPartBytes) return fail(400, 'EntityTooSmall', 'Your proposed upload is smaller than the minimum allowed size', `<ProposedSize>${size}</ProposedSize><MinSizeAllowed>${minPartBytes}</MinSizeAllowed><PartNumber>${p.n}</PartNumber>`);
        }
        const total = listed.reduce((s, p) => s + up.parts.get(p.n).data.length, 0);
        if (total > maxObjectBytes) return fail(400, 'EntityTooLarge', 'Your proposed upload exceeds the maximum allowed size', `<ProposedSize>${total}</ProposedSize><MaxSizeAllowed>${maxObjectBytes}</MaxSizeAllowed>`);
        if (preconditionFails()) return preFail();
        const etag = createHash('md5').update(Buffer.concat(listed.map((p) => up.parts.get(p.n).md5))).digest('hex') + `-${listed.length}`;
        objects.set(key, { data: Buffer.concat(listed.map((p) => up.parts.get(p.n).data)), etag, lastModified: Date.now(), contentType: up.contentType, meta: up.meta });
        uploads.delete(uploadId);
        return xml(200, `<CompleteMultipartUploadResult><Location>http://${req.headers.host}/private/${urlEnc(key)}</Location><Bucket>private</Bucket><Key>${xmlEsc(key)}</Key><ETag>${etagXml(etag)}</ETag></CompleteMultipartUploadResult>`);
      }
    }
    return fail(501, 'NotImplemented', 'A header you provided implies functionality that is not implemented');
  };
  return {
    handle,
    objects,
    uploads,
    usedBytes,
    faults,
    clear: () => {
      objects.clear();
      uploads.clear();
    },
  };
}

export async function startFakeS3({ port = 0, h5ad = '', quotaBytes, maxObjectBytes, minPartBytes, failPart, dropPart } = {}) {
  const demo = demoObjects(h5ad);
  const buckets = {
    demo,
    norange: demo,
    locked: new Map([['data/pbmc.h5ad', Buffer.from('0123456789')]]),
    nocors: new Map([['data/pbmc.h5ad', Buffer.from('0123456789')]]),
  };
  const requests = [];
  const priv = createPrivateBucket({ quotaBytes, maxObjectBytes, minPartBytes, failPart, dropPart });
  const body = (v) => (typeof v === 'function' ? v() : v);
  const sizeOf = (v) => (v.fakeSize ?? body(v).length);

  const server = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    requests.push(`${req.method} ${req.url}`);
    const segs = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const bucket = segs[0] ?? '';
    if (bucket === 'private') {
      priv.handle(req, res, u).catch((e) => {
        if (res.headersSent) return res.destroy();
        res.writeHead(500, { 'content-type': 'application/xml', 'access-control-allow-origin': '*' });
        res.end(err('InternalError', e.message === 'client closed' ? 'client closed' : 'We encountered an internal error. Please try again.'));
      });
      return;
    }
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
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      req.resume();
      return send(403, XML, err('AccessDenied', 'Access Denied'));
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
          .map((e) => `<Contents><Key>${urlEnc(e.key)}</Key><LastModified>2026-11-02T10:00:00.000Z</LastModified><ETag>"x"</ETag><Size>${sizeOf(objects.get(e.key))}</Size><StorageClass>STANDARD</StorageClass></Contents>`)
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
    if (v.fakeSize) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      const a = m ? Number(m[1]) : 0;
      const b = m ? Math.min(m[2] ? Number(m[2]) : v.fakeSize - 1, v.fakeSize - 1) : v.fakeSize - 1;
      res.writeHead(m ? 206 : 200, {
        ...(cors ? { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'Content-Length, Content-Range, ETag, Content-Type' } : {}),
        ...(m ? { 'content-range': `bytes ${a}-${b}/${v.fakeSize}` } : {}),
        'content-length': b - a + 1,
        'content-type': 'application/octet-stream',
      });
      if (req.method === 'HEAD') return res.end();
      let left = b - a + 1;
      const zeros = Buffer.alloc(1 << 20);
      const pump = () => {
        while (left > 0) {
          const n = Math.min(left, zeros.length);
          left -= n;
          if (!res.write(n === zeros.length ? zeros : zeros.subarray(0, n))) return void res.once('drain', pump);
        }
        res.end();
      };
      req.on('close', () => (left = 0));
      pump();
      return;
    }
    const data = body(v);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && bucket !== 'norange') {
      const a = Number(range[1]);
      const b = Math.min(range[2] ? Number(range[2]) : data.length - 1, data.length - 1);
      return send(206, { 'content-range': `bytes ${a}-${b}/${data.length}`, 'content-length': b - a + 1, 'content-type': 'application/octet-stream' }, data.subarray(a, b + 1));
    }
    return send(200, { 'content-length': data.length, 'content-type': 'application/octet-stream', etag: '"x"' }, data);
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, requests, objects: buckets, private: priv, faults: priv.faults, keys: FAKE_S3_KEYS, region: FAKE_S3_REGION, close: () => new Promise((r) => (server.closeAllConnections?.(), server.close(r))) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (n, d) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d);
  const num = (n) => (process.argv.includes(n) ? Number(arg(n)) : undefined);
  const s = await startFakeS3({ port: Number(arg('--port', 8787)), h5ad: arg('--h5ad', ''), quotaBytes: num('--quota'), maxObjectBytes: num('--max-object'), failPart: num('--fail-part'), dropPart: num('--drop-part') });
  console.log(`fake S3 on ${s.origin}  (Ctrl-C to stop)`);
  console.log(`  S3 tab: endpoint ${s.origin}, bucket demo   (or Bucket field: demo with the S3-compatible endpoint open)`);
  console.log(`  header-first mtx: demo/pbmc-10k-mtx (gz), demo/pbmc-3k-v2 (plain), demo/commented-mtx; bucket norange = same files, server ignores Range`);
  console.log(`  early warning: demo/huge-claimed.h5ad claims 400 MB (not a real h5ad: Open fails after the download)`);
  console.log(`  also: bucket locked (listing denied, object ${s.origin}/locked/data/pbmc.h5ad), bucket nocors, bucket nobucket (not found)`);
  console.log(`  URL tab, folder URL: ${s.origin}/demo/pbmc-10k-mtx/   file: ${s.origin}/demo/pbmc-12k.h5ad${arg('--h5ad', '') ? '' : '  (needs --h5ad)'}`);
  console.log(`  private (SigV4, read-write, in memory): endpoint ${s.origin}, bucket private, region ${FAKE_S3_REGION}`);
  for (const [n, k] of Object.entries(FAKE_S3_KEYS)) console.log(`    ${n.padEnd(8)} ${k.accessKeyId} / ${k.secretAccessKey}${k.sessionToken ? ` / token ${k.sessionToken}` : ''}`);
}
