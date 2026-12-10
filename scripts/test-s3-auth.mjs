// SigV4 and writes: src/lib/storage/sigv4.ts (the client signer) against scripts/fake-s3.mjs (its `private` bucket, which
// verifies signatures on its own), and the signer against AWS's published S3 examples so the two cannot agree on a shared
// mistake: signed GET and list, wrong secret / unknown key / skewed clock / session tokens / read-only key, PutObject
// round trip and listing, multipart (3 parts of 5 MiB + a tail, ETags, EntityTooSmall, InvalidPart, InvalidPartOrder,
// abort), injected part failures and a retry, presigned URLs, CORS, quota. Synthetic data and fake keys only.
//
//   node scripts/test-s3-auth.mjs
import { createHash, createHmac } from 'node:crypto';
import { startFakeS3, FAKE_S3_KEYS as K } from './fake-s3.mjs';
import { presignUrl, sha256Hex, signRequest, UNSIGNED_PAYLOAD } from '../src/lib/storage/sigv4.ts';

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const md5 = (b) => createHash('md5').update(b).digest('hex');
const sigOf = (headers) => /Signature=([0-9a-f]{64})$/.exec(headers.authorization)?.[1];

// ---- the signer against AWS's documented S3 examples (docs "Signature Calculations for the Authorization Header") ----
const AWS = { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }; // AWS's documentation keys
const t0 = new Date('2013-05-24T00:00:00Z');
const aws = { region: 'us-east-1', credentials: AWS, now: t0 };
const host = 'https://examplebucket.s3.amazonaws.com';
{
  const h = await signRequest({ ...aws, method: 'GET', url: `${host}/test.txt`, headers: { Range: 'bytes=0-9' } });
  eq(sigOf(h), 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41', 'AWS example: GET Object (Range)');
  eq(h.authorization, 'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41', 'AWS example: the header as sent');
  eq(h['x-amz-content-sha256'], 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'AWS example: empty payload hash');
  eq('host' in h, false, 'host is signed but not returned (browsers set it)');
  const put = await signRequest({
    ...aws,
    method: 'PUT',
    url: `${host}/test$file.text`,
    headers: { Date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' },
    body: 'Welcome to Amazon S3.',
  });
  eq(sigOf(put), '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd', 'AWS example: PUT Object (a $ in the key, signed Date and storage class)');
  eq(sigOf(await signRequest({ ...aws, method: 'GET', url: `${host}/?lifecycle` })), 'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543', 'AWS example: GET Bucket lifecycle (valueless query parameter)');
  eq(sigOf(await signRequest({ ...aws, method: 'GET', url: `${host}/?max-keys=2&prefix=J` })), '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7', 'AWS example: GET Bucket (list objects)');
  const pre = await presignUrl({ ...aws, url: `${host}/test.txt`, expiresIn: 86400 });
  eq(new URL(pre).searchParams.get('X-Amz-Signature'), 'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404', 'AWS example: presigned GET (query string)');
  eq(await sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'sha256Hex of nothing');
}

// ---- a presigned UploadPart URL with a session token (what the browser hands a Jupyter kernel), against SigV4 computed
// here from the spec with node:crypto: canonical query sorted by name, values RFC 3986-encoded, UNSIGNED-PAYLOAD ----
{
  const enc = (v) => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const hmac = (k, d) => createHmac('sha256', k).update(d).digest();
  const sha = (d) => createHash('sha256').update(d).digest('hex');
  const creds = { accessKeyId: 'ASIAEXAMPLETEMP', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', sessionToken: 'IQoJb3JpZ2luX2VjE+example/token==' };
  const now = new Date('2026-12-09T10:11:12Z');
  const url = 'https://s3.eu-central-1.example.org/my-bucket/out/a%20b.h5ad?partNumber=7&uploadId=VXBsb2FkIElE.x~y';
  const got = new URL(await presignUrl({ method: 'PUT', url, region: 'eu-central-1', credentials: creds, expiresIn: 3600, now }));
  const date = '20261209T101112Z';
  const scope = `20261209/eu-central-1/s3/aws4_request`;
  const q = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${creds.accessKeyId}/${scope}`],
    ['X-Amz-Date', date],
    ['X-Amz-Expires', '3600'],
    ['X-Amz-Security-Token', creds.sessionToken],
    ['X-Amz-SignedHeaders', 'host'],
    ['partNumber', '7'],
    ['uploadId', 'VXBsb2FkIElE.x~y'],
  ];
  const cq = q.map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('&');
  const canonical = ['PUT', '/my-bucket/out/a%20b.h5ad', cq, 'host:s3.eu-central-1.example.org\n', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', date, scope, sha(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${creds.secretAccessKey}`, '20261209'), 'eu-central-1'), 's3'), 'aws4_request');
  const want = createHmac('sha256', key).update(toSign).digest('hex');
  eq(got.searchParams.get('X-Amz-Signature'), want, 'presigned UploadPart (partNumber, uploadId, session token): the signature as computed from the spec');
  eq(
    [got.searchParams.get('partNumber'), got.searchParams.get('uploadId'), got.searchParams.get('X-Amz-Security-Token'), got.searchParams.get('X-Amz-Expires'), got.pathname],
    ['7', 'VXBsb2FkIElE.x~y', creds.sessionToken, '3600', '/my-bucket/out/a%20b.h5ad'],
    'presigned UploadPart: its own query kept, the token in X-Amz-Security-Token, the path as it was',
  );
}

// ---- against the fake S3 ----
const fake = await startFakeS3();
const faulty = [];
try {
  /** a signed request to a fake server: `o.creds`, `o.now`, `o.hash`, extra `o.headers`, `o.body` */
  const call = async (srv, method, path, o = {}) => {
    const url = srv.origin + path;
    const headers = await signRequest({ method, url, headers: o.headers, body: o.body, payloadHash: o.hash, region: 'us-east-1', credentials: o.creds ?? K.rw, now: o.now });
    return fetch(url, { method, headers, body: o.body });
  };
  const text = async (res) => res.text();
  const code = async (res) => /<Code>([^<]*)<\/Code>/.exec(await res.text())?.[1] ?? null;
  const errOf = async (res) => [res.status, await code(res)];
  const P = (rest = '') => `/private${rest}`;

  // reads, bad credentials
  let r = await call(fake, 'GET', P('?list-type=2&prefix='));
  const empty = await text(r);
  eq([r.status, /<KeyCount>0<\/KeyCount>/.test(empty), /<IsTruncated>false/.test(empty)], [200, true, true], 'signed list of the empty bucket');
  eq(await errOf(await call(fake, 'GET', P('?list-type=2'), { creds: { ...K.rw, secretAccessKey: 'a-wrong-secret' } })), [403, 'SignatureDoesNotMatch'], 'wrong secret: SignatureDoesNotMatch');
  eq(await errOf(await call(fake, 'GET', P('?list-type=2'), { creds: { accessKeyId: 'AKIDNOSUCHKEY', secretAccessKey: 'x' } })), [403, 'InvalidAccessKeyId'], 'unknown key: InvalidAccessKeyId');
  eq(await errOf(await fetch(fake.origin + P('?list-type=2'))), [403, 'AccessDenied'], 'no signature: AccessDenied');
  const bad = await call(fake, 'GET', P('?list-type=2'), { creds: { ...K.rw, secretAccessKey: 'a-wrong-secret' } });
  eq(/<CanonicalRequest>GET\n\/private\n/.test(await bad.text()), true, 'SignatureDoesNotMatch shows the canonical request');
  const hr = Date.now();
  for (const [what, dt] of [['an hour behind', -3600e3], ['an hour ahead', 3600e3]]) {
    eq(await errOf(await call(fake, 'GET', P('?list-type=2'), { now: new Date(hr + dt) })), [403, 'RequestTimeTooSkewed'], `clock ${what}: RequestTimeTooSkewed`);
  }
  eq((await call(fake, 'GET', P('?list-type=2'), { now: new Date(hr - 14 * 60e3) })).status, 200, 'clock 14 min behind is fine');
  eq(await errOf(await call(fake, 'GET', P('?list-type=2'), { now: new Date(hr - 20 * 60e3) })), [403, 'RequestTimeTooSkewed'], 'clock 20 min behind: RequestTimeTooSkewed');
  // an unsigned x-amz-* header is refused, as S3 does
  {
    const url = fake.origin + P('?list-type=2');
    const h = await signRequest({ method: 'GET', url, region: 'us-east-1', credentials: K.rw });
    eq(await errOf(await fetch(url, { headers: { ...h, 'x-amz-unsigned': '1' } })), [403, 'AccessDenied'], 'an x-amz-* header that is not signed: AccessDenied');
  }
  {
    const url = fake.origin + P('?list-type=2');
    const h = await signRequest({ method: 'GET', url, region: 'eu-west-1', credentials: K.rw });
    eq(await errOf(await fetch(url, { headers: h })), [400, 'AuthorizationHeaderMalformed'], 'signed for another region: AuthorizationHeaderMalformed');
  }

  // session tokens, read-only key
  eq((await call(fake, 'GET', P('?list-type=2'), { creds: K.temp })).status, 200, 'temporary key with its token: ok');
  eq(await errOf(await call(fake, 'GET', P('?list-type=2'), { creds: { ...K.temp, sessionToken: undefined } })), [400, 'InvalidToken'], 'temporary key without the token: InvalidToken');
  eq(await errOf(await call(fake, 'GET', P('?list-type=2'), { creds: { ...K.temp, sessionToken: 'another-token' } })), [400, 'InvalidToken'], 'temporary key with another token: InvalidToken');
  eq(await errOf(await call(fake, 'GET', P('?list-type=2'), { creds: K.expired })), [400, 'ExpiredToken'], 'expired temporary key: ExpiredToken');
  eq((await call(fake, 'PUT', P('/by-temp.txt'), { creds: K.temp, body: 'temp' })).status, 200, 'temporary key can write');
  eq((await call(fake, 'GET', P('?list-type=2'), { creds: K.ro })).status, 200, 'read-only key lists');
  eq((await call(fake, 'GET', P('/by-temp.txt'), { creds: K.ro }).then(text)), 'temp', 'read-only key reads');
  eq(await errOf(await call(fake, 'PUT', P('/nope.txt'), { creds: K.ro, body: 'x' })), [403, 'AccessDenied'], 'read-only key PUT: AccessDenied');
  eq(await errOf(await call(fake, 'DELETE', P('/by-temp.txt'), { creds: K.ro })), [403, 'AccessDenied'], 'read-only key DELETE: AccessDenied');
  eq(await errOf(await call(fake, 'POST', P('/nope.bin?uploads'), { creds: K.ro })), [403, 'AccessDenied'], 'read-only key CreateMultipartUpload: AccessDenied');
  eq(fake.private.objects.has('nope.txt'), false, 'the refused write stored nothing');
  await call(fake, 'DELETE', P('/by-temp.txt'));

  // PutObject round trip, keys that need encoding
  const key = "dir one/a b+c!'()*$é.txt";
  const enc = (k) => k.split('/').map((s) => encodeURIComponent(s).replace(/[!'()*]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase())).join('/');
  const data = Buffer.from('hello, synthetic world\n');
  r = await call(fake, 'PUT', P('/' + enc(key)), { body: data, headers: { 'content-type': 'text/plain', 'x-amz-meta-note': 'hi' } });
  eq([r.status, r.headers.get('etag')], [200, `"${md5(data)}"`], 'PutObject: 200 and the md5 ETag (key with space, +, !\'()*, $, non-ASCII)');
  r = await call(fake, 'GET', P('/' + enc(key)));
  eq([r.status, await text(r), r.headers.get('content-type'), r.headers.get('x-amz-meta-note')], [200, data.toString(), 'text/plain', 'hi'], 'GetObject returns it with its content type and metadata');
  r = await call(fake, 'HEAD', P('/' + enc(key)));
  eq([r.status, r.headers.get('content-length'), r.headers.get('etag')], [200, String(data.length), `"${md5(data)}"`], 'HeadObject: length and ETag');
  r = await call(fake, 'GET', P('/' + enc(key)), { headers: { Range: 'bytes=7-15' } });
  eq([r.status, await text(r), r.headers.get('content-range')], [206, 'synthetic', `bytes 7-15/${data.length}`], 'GetObject with Range: 206');
  r = await call(fake, 'GET', P('/' + enc(key)), { headers: { Range: 'bytes=-6' } });
  eq([r.status, await text(r)], [206, 'world\n'], 'suffix Range');
  eq((await call(fake, 'GET', P('/' + enc(key)), { headers: { Range: 'bytes=500-' } })).status, 416, 'Range past the end: 416');
  r = await call(fake, 'GET', P('?list-type=2&encoding-type=url&prefix=' + encodeURIComponent('dir one/')));
  let xml = await text(r);
  eq([xml.includes(`<Key>${encodeURIComponent(key).replace(/%20/g, '+').replace(/%2F/gi, '/')}</Key>`), xml.includes(`<Size>${data.length}</Size>`), xml.includes(`&quot;${md5(data)}&quot;`)], [true, true, true], 'list (prefix with a space, signed query) shows the new object with size and ETag');
  await call(fake, 'PUT', P('/dir one/b.txt'), { body: 'b', hash: UNSIGNED_PAYLOAD });
  await call(fake, 'PUT', P('/top.txt'), { body: 't' });
  xml = await call(fake, 'GET', P('?list-type=2&delimiter=%2F')).then(text);
  eq([xml.includes('<CommonPrefixes><Prefix>dir one/</Prefix></CommonPrefixes>'), xml.includes('<Key>top.txt</Key>'), xml.includes('<Key>dir one/b.txt</Key>')], [true, true, false], 'list with a delimiter: folder and top-level key');
  eq(fake.private.objects.get('dir one/b.txt').data.toString(), 'b', 'UNSIGNED-PAYLOAD PutObject stored');
  eq(await errOf(await call(fake, 'PUT', P('/wrong-hash.txt'), { body: 'abc', hash: await sha256Hex('xyz') })), [400, 'XAmzContentSHA256Mismatch'], 'body that is not the signed hash: XAmzContentSHA256Mismatch');
  eq(await errOf(await call(fake, 'PUT', P('/top.txt'), { body: 'again', headers: { 'if-none-match': '*' } })), [412, 'PreconditionFailed'], 'PutObject If-None-Match * on an existing key: 412');
  eq((await call(fake, 'DELETE', P('/top.txt'))).status, 204, 'DeleteObject: 204');
  eq(await errOf(await call(fake, 'GET', P('/top.txt'))), [404, 'NoSuchKey'], 'deleted: NoSuchKey');
  eq((await call(fake, 'DELETE', P('/top.txt'))).status, 204, 'DeleteObject of a missing key: 204 as S3');
  xml = await call(fake, 'GET', P('?list-type=2&max-keys=1')).then(text);
  const tok = /<NextContinuationToken>([^<]+)</.exec(xml)?.[1];
  const page2 = await call(fake, 'GET', P(`?list-type=2&max-keys=1&continuation-token=${encodeURIComponent(tok)}`)).then(text);
  eq([/<IsTruncated>true/.test(xml), /<Key>dir one\/a b\+c/.test(xml), /<Key>dir one\/b.txt<\/Key>/.test(page2), /<IsTruncated>false/.test(page2)], [true, true, true, true], 'listing pages with continuation tokens and reflects the writes');
  eq((await fetch(fake.origin + '/demo/new.txt', { method: 'PUT', body: 'x' })).status, 403, 'the anonymous demo bucket is read-only');
  fake.private.clear();

  // multipart: 3 parts of 5 MiB + a tail
  const MiB = 2 ** 20;
  const parts = [1, 2, 3].map((i) => Buffer.alloc(5 * MiB, i)).concat([Buffer.from('tail of the synthetic object')]);
  const whole = Buffer.concat(parts);
  const mkey = 'big/multi part.bin';
  r = await call(fake, 'POST', P('/' + enc(mkey) + '?uploads'), { headers: { 'content-type': 'application/x-synthetic' } });
  const uploadId = /<UploadId>([^<]+)</.exec(await text(r))?.[1];
  eq(typeof uploadId, 'string', 'CreateMultipartUpload returns an UploadId');
  const etags = [];
  for (const [i, p] of parts.entries()) {
    r = await call(fake, 'PUT', P(`/${enc(mkey)}?partNumber=${i + 1}&uploadId=${uploadId}`), { body: p, hash: i % 2 ? UNSIGNED_PAYLOAD : undefined });
    etags.push(r.headers.get('etag'));
    eq([r.status, etags[i]], [200, `"${md5(p)}"`], `UploadPart ${i + 1}: md5 ETag`);
  }
  xml = await call(fake, 'GET', P(`/${enc(mkey)}?uploadId=${uploadId}`)).then(text);
  eq([(xml.match(/<Part>/g) ?? []).length, xml.includes(`<Size>${5 * MiB}</Size>`), xml.includes(`<ETag>&quot;${md5(parts[3])}&quot;</ETag>`)], [4, true, true], 'ListParts: 4 parts with sizes and ETags');
  xml = await call(fake, 'GET', P('?uploads')).then(text);
  eq(xml.includes(`<UploadId>${uploadId}</UploadId>`), true, 'ListMultipartUploads shows the pending upload');
  const body = (list) => `<CompleteMultipartUpload>${list.map(([i, e]) => `<Part><PartNumber>${i}</PartNumber><ETag>${e}</ETag></Part>`).join('')}</CompleteMultipartUpload>`;
  const all = etags.map((e, i) => [i + 1, e]);
  const complete = (list, id = uploadId) => call(fake, 'POST', P(`/${enc(mkey)}?uploadId=${id}`), { body: body(list), headers: { 'content-type': 'application/xml' } });
  eq(await errOf(await complete([all[1], all[0], all[2], all[3]])), [400, 'InvalidPartOrder'], 'parts out of order: InvalidPartOrder');
  eq(await errOf(await complete([all[0], [2, '"00000000000000000000000000000000"'], all[2], all[3]])), [400, 'InvalidPart'], 'wrong part ETag: InvalidPart');
  eq(await errOf(await complete([all[0], [9, etags[1]]])), [400, 'InvalidPart'], 'a part that was never uploaded: InvalidPart');
  eq(await errOf(await complete([])), [400, 'MalformedXML'], 'no parts: MalformedXML');
  r = await complete(all);
  xml = await text(r);
  const wantEtag = md5(Buffer.concat(parts.map((p) => createHash('md5').update(p).digest()))) + '-4';
  eq([r.status, xml.includes(`<ETag>&quot;${wantEtag}&quot;</ETag>`)], [200, true], 'CompleteMultipartUpload: ETag is md5 of the part md5s, -4');
  r = await call(fake, 'HEAD', P('/' + enc(mkey)));
  eq([r.headers.get('content-length'), r.headers.get('etag'), r.headers.get('content-type')], [String(whole.length), `"${wantEtag}"`, 'application/x-synthetic'], 'the object: size, multipart ETag, the content type from Create');
  r = await call(fake, 'GET', P('/' + enc(mkey)));
  eq(createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex'), createHash('sha256').update(whole).digest('hex'), 'GetObject returns the 15 MiB + tail bytes intact');
  r = await call(fake, 'GET', P('/' + enc(mkey)), { headers: { Range: `bytes=${5 * MiB - 2}-${5 * MiB + 1}` } });
  eq([...Buffer.from(await r.arrayBuffer())], [1, 1, 2, 2], 'a Range across a part boundary');
  eq(await errOf(await call(fake, 'GET', P(`/${enc(mkey)}?uploadId=${uploadId}`))), [404, 'NoSuchUpload'], 'a completed upload is gone: NoSuchUpload');
  xml = await call(fake, 'GET', P('?list-type=2')).then(text);
  eq([xml.includes(`<Size>${whole.length}</Size>`), xml.includes(`&quot;${wantEtag}&quot;`)], [true, true], 'the listing shows the assembled object');
  eq(fake.private.usedBytes(), whole.length, 'no leftover parts counted');

  // EntityTooSmall, abort
  r = await call(fake, 'POST', P('/small.bin?uploads'));
  const smallId = /<UploadId>([^<]+)</.exec(await text(r))[1];
  const sm = [];
  for (const i of [1, 2]) sm.push((await call(fake, 'PUT', P(`/small.bin?partNumber=${i}&uploadId=${smallId}`), { body: Buffer.alloc(1000, i) })).headers.get('etag'));
  eq(await errOf(await call(fake, 'POST', P(`/small.bin?uploadId=${smallId}`), { body: body([[1, sm[0]], [2, sm[1]]]) })), [400, 'EntityTooSmall'], 'a first part under 5 MiB: EntityTooSmall');
  eq((await call(fake, 'POST', P(`/small.bin?uploadId=${smallId}`), { body: body([[2, sm[1]]]) })).status, 200, 'a single part under 5 MiB is allowed (it is the last)');
  fake.private.clear();
  r = await call(fake, 'POST', P('/abort.bin?uploads'));
  const abortId = /<UploadId>([^<]+)</.exec(await text(r))[1];
  await call(fake, 'PUT', P(`/abort.bin?partNumber=1&uploadId=${abortId}`), { body: Buffer.alloc(100) });
  eq(fake.private.usedBytes(), 100, 'pending parts count toward the usage');
  eq((await call(fake, 'DELETE', P(`/abort.bin?uploadId=${abortId}`))).status, 204, 'AbortMultipartUpload: 204');
  eq(await errOf(await call(fake, 'PUT', P(`/abort.bin?partNumber=2&uploadId=${abortId}`), { body: 'x' })), [404, 'NoSuchUpload'], 'UploadPart after abort: NoSuchUpload');
  eq(await errOf(await call(fake, 'DELETE', P(`/abort.bin?uploadId=${abortId}`))), [404, 'NoSuchUpload'], 'second abort: NoSuchUpload');
  eq([fake.private.usedBytes(), fake.private.uploads.size, fake.private.objects.size], [0, 0, 0], 'abort frees the parts and stores nothing');
  eq(await errOf(await call(fake, 'PUT', P(`/abort.bin?partNumber=0&uploadId=${abortId}`), { body: 'x' })), [404, 'NoSuchUpload'], 'unknown upload is reported before the part number');

  // presigned URLs
  await call(fake, 'PUT', P('/pre signed.txt'), { body: 'presigned body' });
  const preBase = fake.origin + P('/pre%20signed.txt');
  const cred = { region: 'us-east-1', credentials: K.rw };
  r = await fetch(await presignUrl({ ...cred, url: preBase }));
  eq([r.status, await text(r)], [200, 'presigned body'], 'presigned GET with no headers');
  r = await fetch(await presignUrl({ ...cred, url: preBase, credentials: K.temp }));
  eq(r.status, 200, 'presigned GET with a session token (X-Amz-Security-Token)');
  eq(await errOf(await fetch(await presignUrl({ ...cred, url: preBase, now: new Date(Date.now() - 2 * 3600e3), expiresIn: 60 }))), [403, 'AccessDenied'], 'expired presigned URL: AccessDenied');
  const expired = await fetch(await presignUrl({ ...cred, url: preBase, now: new Date(Date.now() - 2 * 3600e3), expiresIn: 60 })).then(text);
  eq(/Request has expired/.test(expired), true, 'the expiry message');
  eq(await errOf(await fetch(await presignUrl({ ...cred, url: preBase, now: new Date(Date.now() + 3600e3) }))), [403, 'RequestTimeTooSkewed'], 'presigned from the future: RequestTimeTooSkewed');
  eq(await errOf(await fetch((await presignUrl({ ...cred, url: preBase })).replace('pre%20signed', 'other'))), [403, 'SignatureDoesNotMatch'], 'presigned URL used for another key: SignatureDoesNotMatch');
  eq(await errOf(await fetch(await presignUrl({ ...cred, url: preBase, credentials: { ...K.rw, secretAccessKey: 'wrong' } }))), [403, 'SignatureDoesNotMatch'], 'presigned with a wrong secret: SignatureDoesNotMatch');
  r = await fetch(await presignUrl({ ...cred, method: 'PUT', url: fake.origin + P('/by-presign.txt') }), { method: 'PUT', body: 'put via presign' });
  eq([r.status, fake.private.objects.get('by-presign.txt')?.data.toString()], [200, 'put via presign'], 'presigned PUT (payload unsigned)');
  eq(await errOf(await fetch(await presignUrl({ ...cred, method: 'PUT', url: fake.origin + P('/ro.txt'), credentials: K.ro }), { method: 'PUT', body: 'x' })), [403, 'AccessDenied'], 'presigned PUT by the read-only key: AccessDenied');
  eq(await errOf(await fetch(await presignUrl({ ...cred, url: preBase, expiresIn: 60 }).then((u) => u.replace('X-Amz-Expires=60', 'X-Amz-Expires=61')))), [403, 'SignatureDoesNotMatch'], 'a changed X-Amz-Expires: SignatureDoesNotMatch');
  eq(await errOf(await fetch(fake.origin + P('/pre%20signed.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256'))), [400, 'AuthorizationQueryParametersError'], 'incomplete presigned query: AuthorizationQueryParametersError');
  // the fault switch for a kernel's links: the next N presigned requests without an Origin answer "Request has expired"
  fake.faults.expire = 2;
  const tmpPre = (u, method = 'GET') => presignUrl({ ...cred, method, url: u, credentials: K.temp });
  eq(await errOf(await fetch(await tmpPre(preBase), { headers: { origin: 'http://localhost:5173' } })).then((x) => x[0]), 200, 'expire fault: a page request (Origin) is not touched');
  const ex = await fetch(await tmpPre(preBase));
  eq([ex.status, /Request has expired/.test(await ex.text())], [403, true], 'expire fault: a presigned GET without Origin expires');
  eq(await errOf(await fetch(await tmpPre(fake.origin + P('/kernel-put.txt'), 'PUT'), { method: 'PUT', body: 'x' })), [403, 'AccessDenied'], 'expire fault: so does a presigned PUT (the second)');
  eq([(await fetch(await tmpPre(preBase))).status, fake.faults.expired, fake.faults.expire], [200, 2, 0], 'expire fault: then requests go through; `expired` counts');
  eq((await call(fake, 'GET', P('/pre%20signed.txt'))).status, 200, 'expire fault: header-signed requests never expire this way');
  fake.faults.reset();

  // CORS
  const pre = (method, headers, origin = 'http://127.0.0.1:5173') => fetch(fake.origin + P('/x'), { method: 'OPTIONS', headers: { origin, 'access-control-request-method': method, 'access-control-request-headers': headers } });
  r = await pre('PUT', 'authorization,content-type,x-amz-content-sha256,x-amz-date,x-amz-security-token,content-md5');
  eq([r.status, r.headers.get('access-control-allow-origin'), r.headers.get('access-control-allow-methods'), r.headers.get('access-control-allow-headers')], [200, '*', 'GET, HEAD, PUT, POST, DELETE', 'authorization, content-type, x-amz-content-sha256, x-amz-date, x-amz-security-token, content-md5'], 'preflight: methods, and the headers asked for (authorization, x-amz-*, content-type, content-md5)');
  for (const m of ['GET', 'HEAD', 'POST', 'DELETE']) eq((await pre(m, 'authorization,x-amz-date')).status, 200, `preflight allows ${m}`);
  eq((await pre('PATCH', 'authorization')).status, 403, 'preflight refuses PATCH');
  eq((await pre('PUT', 'authorization,x-something-else')).status, 403, 'preflight refuses an unknown header');
  r = await call(fake, 'PUT', P('/cors.txt'), { body: 'c', headers: { origin: 'http://127.0.0.1:5173' } });
  eq([r.status, r.headers.get('access-control-allow-origin'), /(^|, )ETag(,|$)/.test(r.headers.get('access-control-expose-headers') ?? '')], [200, '*', true], 'a PUT answer exposes ETag (multipart needs it in the browser)');
  r = await fetch(fake.origin + P('/x'));
  eq([r.status, r.headers.get('access-control-allow-origin'), /ETag/.test(r.headers.get('access-control-expose-headers') ?? '')], [403, '*', true], 'even an auth error carries the CORS headers');
  fake.private.clear();

  // limits and injected faults
  const lim = await startFakeS3({ quotaBytes: 100, maxObjectBytes: 80 });
  faulty.push(lim);
  eq(await errOf(await call(lim, 'PUT', P('/big'), { body: Buffer.alloc(81) })), [400, 'EntityTooLarge'], 'maxObjectBytes: EntityTooLarge');
  eq((await call(lim, 'PUT', P('/a'), { body: Buffer.alloc(60) })).status, 200, 'within the quota');
  r = await call(lim, 'PUT', P('/b'), { body: Buffer.alloc(60) });
  eq([r.status, await code(r)], [507, 'QuotaExceeded'], 'over the quota: 507 QuotaExceeded');
  eq([(await call(lim, 'PUT', P('/a'), { body: Buffer.alloc(80) })).status, lim.private.usedBytes()], [200, 80], 'overwriting replaces the old size in the usage');
  eq((await call(lim, 'DELETE', P('/a'))).status + ':' + lim.private.usedBytes(), '204:0', 'delete frees the usage');
  r = await call(lim, 'POST', P('/m?uploads'));
  const lid = /<UploadId>([^<]+)</.exec(await text(r))[1];
  eq((await call(lim, 'PUT', P(`/m?partNumber=1&uploadId=${lid}`), { body: Buffer.alloc(70) })).status, 200, 'a part within the quota');
  eq((await call(lim, 'PUT', P(`/m?partNumber=2&uploadId=${lid}`), { body: Buffer.alloc(70) })).status, 507, 'a part over the quota: 507');
  eq(await errOf(await call(lim, 'PUT', P(`/m?partNumber=3&uploadId=${lid}`), { body: Buffer.alloc(81) })), [400, 'EntityTooLarge'], 'a part over maxObjectBytes: EntityTooLarge');

  const flaky = await startFakeS3({ failPart: 2, dropPart: [4] });
  faulty.push(flaky);
  r = await call(flaky, 'POST', P('/f.bin?uploads'));
  const fid = /<UploadId>([^<]+)</.exec(await text(r))[1];
  const part = (i, p) => call(flaky, 'PUT', P(`/f.bin?partNumber=${i}&uploadId=${fid}`), { body: p });
  const fp = [Buffer.alloc(5 * MiB, 7), Buffer.alloc(5 * MiB, 8), Buffer.from('end')];
  const fe = [(await part(1, fp[0])).headers.get('etag')];
  r = await part(2, fp[1]);
  eq([r.status, await code(r)], [500, 'InternalError'], 'failPart: the 2nd UploadPart request answers 500 InternalError');
  eq([flaky.private.uploads.get(fid).parts.has(2), flaky.faults.partCalls], [false, 2], 'the failed part was not stored');
  r = await part(2, fp[1]);
  fe.push(r.headers.get('etag'));
  eq([r.status, fe[1]], [200, `"${md5(fp[1])}"`], 'the retry of that part succeeds');
  let dropped = null;
  try {
    await part(3, fp[2]);
  } catch (e) {
    dropped = e.name;
  }
  eq(dropped, 'TypeError', 'dropPart: the 4th UploadPart request loses its connection (fetch rejects)');
  r = await part(3, fp[2]);
  fe.push(r.headers.get('etag'));
  eq(r.status, 200, 'the retry after the drop succeeds');
  r = await call(flaky, 'POST', P(`/f.bin?uploadId=${fid}`), { body: body(fe.map((e, i) => [i + 1, e])) });
  eq([r.status, flaky.private.objects.get('f.bin')?.data.length], [200, 10 * MiB + 3], 'complete after the retries: the object is whole');
  flaky.faults.reset();
  flaky.faults.failPart = [1];
  r = await call(flaky, 'POST', P('/g.bin?uploads'));
  const gid = /<UploadId>([^<]+)</.exec(await text(r))[1];
  eq((await call(flaky, 'PUT', P(`/g.bin?partNumber=1&uploadId=${gid}`), { body: 'x' })).status, 500, 'faults can be set and reset at run time');
} finally {
  await fake.close();
  for (const s of faulty) await s.close();
}

console.log(`ok · ${n} checks`);
