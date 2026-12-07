// Credentialed S3 (src/lib/storage/s3auth.ts, s3upload.ts) against scripts/fake-s3.mjs's `private` bucket: which URLs
// get signed, the signing fetch hook (plain URLs and Request objects as pyfetch sends them), the connection test's
// outcomes (read and write, read only, wrong key, unknown key, clock skew, expired token, no CORS, bucket not found,
// the probe writes nothing), presigned reads, the multipart save (parts, retries after failPart / dropPart, resume
// from the kept UploadId, Cancel aborts, quota, read-only key, expired token), folder uploads (.zarr: resume, cancel
// deletes what was written, prune), HEAD, New folder, and redaction. Synthetic data and the fake keys only.
//
//   node scripts/test-s3-creds.mjs
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { startFakeS3, FAKE_S3_KEYS as K } from './fake-s3.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 's3creds-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/s3creds.entry.ts'), formats: ['es'], fileName: 'mods' } },
});
const { auth, up, s3 } = await import(pathToFileURL(join(out, 'mods.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const MiB = 2 ** 20;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const fill = (size, seed) => {
  const b = Buffer.alloc(size);
  let x = seed;
  for (let i = 0; i < size; i += 4) {
    x = (x * 1664525 + 1013904223) >>> 0;
    b.writeUInt32LE(x, Math.min(i, size - 4));
  }
  return b;
};
const ROOT = (o) => o + '/private';

// ---- which URLs belong to a credentialed bucket ----
{
  const fakeA = { endpoint: 'http://127.0.0.1:9', bucket: 'private', style: 'path' };
  eq(auth.urlInBucket(fakeA, 'http://127.0.0.1:9/private/a/b.h5ad'), true, 'path style: object in the bucket');
  eq(auth.urlInBucket(fakeA, 'http://127.0.0.1:9/private?list-type=2'), true, 'path style: the bucket listing');
  eq(auth.urlInBucket(fakeA, 'http://127.0.0.1:9/privateer/x'), false, 'path style: another bucket with the same start');
  eq(auth.urlInBucket(fakeA, 'http://127.0.0.1:10/private/x'), false, 'path style: another port');
  const aws = { endpoint: 'https://lab-data.s3.amazonaws.com', bucket: 'lab-data', style: 'virtual' };
  eq(auth.urlInBucket(aws, 'https://lab-data.s3.amazonaws.com/x.h5ad'), true, 'AWS virtual host');
  eq(auth.urlInBucket(aws, 'https://lab-data.s3.eu-west-1.amazonaws.com/x.h5ad'), true, 'AWS: the same bucket on a regional host');
  eq(auth.urlInBucket(aws, 'https://s3.us-west-2.amazonaws.com/lab-data/x.h5ad'), true, 'AWS: path style on a regional host');
  eq(auth.urlInBucket(aws, 'https://other.s3.amazonaws.com/x.h5ad'), false, 'AWS: another bucket');
  eq(auth.urlInBucket(aws, 'http://lab-data.s3.amazonaws.com/x'), false, 'AWS: plain http never');
  eq(auth.urlInBucket({ endpoint: 'https://b.minio.example.org', bucket: 'b', style: 'virtual' }, 'https://b.minio.example.org/k'), true, 'virtual host on another server');
  eq([auth.signingRegion('https://s3.eu-central-1.amazonaws.com'), auth.signingRegion('https://x.s3.amazonaws.com'), auth.signingRegion('https://s3.example.org', ' eu-1 ')], ['eu-central-1', 'us-east-1', 'eu-1'], 'signing region: from the host, default, typed');
  eq([auth.maskKey('AKIA4SCLAB6T9XQ47Q2F'), auth.keySuffix('AKIA4SCLAB6T9XQ47Q2F')], ['AKIA…7Q2F', '…7Q2F'], 'masked key and suffix');
}

const fake = await startFakeS3();
const others = [];
try {
  const O = fake.origin;
  const loc = (prefix = '') => ({ endpoint: O, bucket: 'private', prefix, style: 'path' });
  const A = (creds = K.rw) => ({ endpoint: O, bucket: 'private', style: 'path', region: 'us-east-1', credentials: creds });
  let auths = [A()];
  const sf = auth.signingFetch(fetch, () => auths);
  const seen = [];
  const spy = (u, i) => (seen.push(typeof u === 'string' ? u : u.url), fetch(u, i));
  const sfSpy = auth.signingFetch(spy, () => auths);

  // ---- the hook ----
  await sf(ROOT(O) + '/data/x.bin', { method: 'PUT', body: Buffer.from('synthetic bytes') });
  eq(fake.private.objects.get('data/x.bin')?.data.toString(), 'synthetic bytes', 'hook: PUT to the plain URL is signed and stored');
  let r = await sf(ROOT(O) + '/data/x.bin');
  eq([r.status, await r.text()], [200, 'synthetic bytes'], 'hook: GET the plain URL');
  eq((await fetch(ROOT(O) + '/data/x.bin')).status, 403, 'without the hook the same GET is refused');
  r = await sf(new Request(ROOT(O) + '/data/x.bin', { headers: { Range: 'bytes=10-14' } }));
  eq([r.status, await r.text()], [206, 'bytes'], 'hook: a Request object with a Range header (as pyfetch sends it)');
  r = await sf(ROOT(O) + '?list-type=2&delimiter=%2F&encoding-type=url&max-keys=1000&prefix=data%2F');
  eq([r.status, (await r.text()).includes('data/x.bin')], [200, true], 'hook: the listing');
  const page = await s3.listFolder(loc('data/'), { fetch: sf });
  eq([page.ok, page.files?.map((f) => f.name)], [true, ['x.bin']], "listFolder through the hook (the S3 tab's code, unchanged)");
  await sfSpy(ROOT(O) + '/data/x.bin');
  eq([/X-Amz-Signature=/.test(seen[0]), seen[0].includes(K.rw.secretAccessKey)], [true, false], 'the request carries a signature, never the secret');
  auths = [];
  eq((await sf(ROOT(O) + '/data/x.bin')).status, 403, 'hook with no credentials passes requests through');
  auths = [A({ ...K.rw, secretAccessKey: 'wrong' })];
  eq((await sf(ROOT(O) + '/data/x.bin')).status, 403, 'hook with a wrong secret: refused');
  auths = [A()];
  const scope = { fetch: (u, i) => fetch(u, i) };
  auth.installSigner(scope, () => auths);
  auth.installSigner(scope, () => auths);
  eq((await scope.fetch(ROOT(O) + '/data/x.bin')).status, 200, 'installSigner wraps a scope once');
  fake.private.clear();

  // ---- connection test ----
  const T = (creds, l = loc(), o = {}) => auth.testConnection(l, creds, '', { fetch, ...o });
  eq(await T(K.rw), { ok: true, access: 'rw', region: 'us-east-1', outcome: 'rw' }, 'test: read and write');
  eq([fake.private.objects.size, fake.private.uploads.size], [0, 0], 'the write probe left nothing (multipart created and aborted)');
  eq((await T(K.ro)).outcome, 'ro', "test: read-only key · Read only · can't write here");
  eq((await T(K.temp)).outcome, 'rw', 'test: temporary key with its session token');
  eq((await T({ ...K.rw, secretAccessKey: 'nope' })).outcome, 'badkey', 'test: wrong secret · Wrong key or secret');
  eq((await T({ accessKeyId: 'AKIDNOSUCHKEY', secretAccessKey: 'x' })).outcome, 'badkey', 'test: unknown key · Wrong key or secret');
  eq((await T(K.rw, loc(), { now: new Date(Date.now() - 3600e3) })).outcome, 'skew', "test: clock an hour off · Clock skew");
  eq((await T(K.expired)).outcome, 'expired', 'test: ExpiredToken · Credentials expired · reconnect');
  eq((await T(K.rw, { ...loc(), bucket: 'nobucket' })).outcome, 'nobucket', 'test: NoSuchBucket · Bucket not found');
  const corsFetch = async () => {
    throw new TypeError('Failed to fetch');
  };
  eq((await T(K.rw, loc(), { fetch: corsFetch })).outcome, 'cors', 'test: fetch TypeError · No CORS access');
  // a server without multipart: the probe falls back to PUT + DELETE
  const noMp = async (u, i) => (/[?&]uploads(=|&|$)/.test(u) && i?.method === 'POST' ? new Response('<Error><Code>NotImplemented</Code></Error>', { status: 501 }) : fetch(u, i));
  eq((await T(K.rw, loc(), { fetch: noMp })).outcome, 'rw', 'test: no multipart on the server: PUT and DELETE probe');
  eq(fake.private.objects.size, 0, 'the fallback probe deleted its object');
  eq((await T(K.ro, loc(), { fetch: noMp })).outcome, 'ro', 'test: no multipart, read-only key: Read only');
  // AWS-style region hint: the first answer names the region, the second (signed for it) works
  let calls = 0;
  const regional = async (u, i) => {
    calls++;
    if (calls === 1) return new Response('<Error><Code>AuthorizationQueryParametersError</Code><Region>eu-west-1</Region></Error>', { status: 400 });
    return new Response('<ListBucketResult></ListBucketResult>', { status: 200 });
  };
  eq((await T(K.rw, loc(), { fetch: regional })).region, 'eu-west-1', 'test: follows the region S3 names when none was typed');
  eq(Object.keys(auth.TEST_TEXT).map((k) => auth.TEST_TEXT[k]).slice(0, 6), ['Can read · can write', "Read only · can't write here", 'Wrong key or secret', "Clock skew · check this computer's time", 'No CORS access · the bucket must allow this site', 'Bucket not found · check the name and endpoint'], 'the six result lines as mocked');

  // ---- single object and multipart save ----
  const fast = { fetch: sf, backoff: () => 0 };
  const small = fill(3 * MiB, 1);
  await up.uploadObject(ROOT(O) + '/out/small.h5ad', up.bytesSource(small), fast);
  eq(sha(fake.private.objects.get('out/small.h5ad').data), sha(small), 'a file under one part: one PutObject');
  const big = fill(40 * MiB + 123, 2);
  const prog = [];
  await up.uploadObject(ROOT(O) + '/out/big.h5ad', up.bytesSource(big), { ...fast, onProgress: (d) => prog.push(d), contentType: 'application/x-hdf5' });
  const obj = fake.private.objects.get('out/big.h5ad');
  eq([sha(obj.data), /-3"?$/.test(obj.etag ?? ''), obj.contentType], [sha(big), true, 'application/x-hdf5'], 'multipart: 3 parts of 16 MiB, bytes intact');
  eq([prog[0], prog.at(-1), prog.every((v, i) => !i || v >= prog[i - 1])], [0, big.length, true], 'progress: 0 to the size, never backwards');
  eq(up.partSizeFor(200 * 2 ** 30), 21 * MiB, 'a 200 GB file: parts large enough for 10,000');
  eq(await up.headObject(ROOT(O) + '/out/big.h5ad', sf).then((h) => h?.size), big.length, 'HEAD: the size (overwrite warning)');
  eq(await up.headObject(ROOT(O) + '/out/none.h5ad', sf), null, 'HEAD of a missing key: null');
  fake.private.clear();

  // retries: a 500 and a dropped connection are retried in place
  const flaky = await startFakeS3({ failPart: 2, dropPart: [3] });
  others.push(flaky);
  const fA = [{ ...A(), endpoint: flaky.origin }];
  const ff = auth.signingFetch(fetch, () => fA);
  await up.uploadObject(ROOT(flaky.origin) + '/r.h5ad', up.bytesSource(big), { fetch: ff, backoff: () => 0 });
  eq([sha(flaky.private.objects.get('r.h5ad').data), flaky.faults.partCalls], [sha(big), 5], 'failPart and dropPart: the parts are retried, the object is whole');

  // network lost: retries run out, the UploadId and the parts done are kept, Retry resumes
  flaky.faults.reset();
  flaky.private.clear();
  flaky.faults.dropPart = [2, 3, 4];
  let err = null;
  try {
    await up.uploadObject(ROOT(flaky.origin) + '/lost.h5ad', up.bytesSource(big), { fetch: ff, retries: 2, backoff: () => 0 });
  } catch (e) {
    err = e;
  }
  eq([err?.kind, err?.done, err?.resume?.parts.length, flaky.private.uploads.size], ['network', 16 * MiB, 1, 1], 'network lost at 16 of 40 MB: the upload is kept for Retry');
  const resumed = [];
  await up.uploadObject(ROOT(flaky.origin) + '/lost.h5ad', up.bytesSource(big), { fetch: ff, backoff: () => 0, onProgress: (d) => resumed.push(d) }, err.resume);
  eq([sha(flaky.private.objects.get('lost.h5ad').data), resumed[0], flaky.faults.partCalls], [sha(big), 16 * MiB, 6], 'Retry resumes from part 2 (part 1 not sent again) and completes');

  // cancel: the multipart upload is aborted, nothing written
  const ac = new AbortController();
  err = null;
  try {
    await up.uploadObject(ROOT(O) + '/c.h5ad', up.bytesSource(big), { ...fast, signal: ac.signal, onProgress: (d) => d >= 16 * MiB && ac.abort() });
  } catch (e) {
    err = e;
  }
  eq([err?.kind, fake.private.uploads.size, fake.private.objects.has('c.h5ad'), fake.private.usedBytes()], ['cancelled', 0, false, 0], 'Cancel: AbortMultipartUpload, nothing written');

  // quota: aborted, nothing written
  const full = await startFakeS3({ quotaBytes: 20 * MiB });
  others.push(full);
  const qA = [{ ...A(), endpoint: full.origin }];
  err = null;
  try {
    await up.uploadObject(ROOT(full.origin) + '/q.h5ad', up.bytesSource(big), { fetch: auth.signingFetch(fetch, () => qA), backoff: () => 0 });
  } catch (e) {
    err = e;
  }
  eq([err?.kind, err?.code, full.private.uploads.size, full.private.usedBytes()], ['quota', 'QuotaExceeded', 0, 0], 'QuotaExceeded on a part: aborted · Quota exceeded · nothing written');

  // read-only key and expired credentials
  auths = [A(K.ro)];
  for (const [what, bytes] of [['multipart', big], ['single PUT', small]]) {
    err = null;
    try {
      await up.uploadObject(ROOT(O) + '/ro.h5ad', up.bytesSource(bytes), fast);
    } catch (e) {
      err = e;
    }
    eq([err?.kind, err?.code, fake.private.objects.size], ['denied', 'AccessDenied', 0], `read-only key, ${what}: No write permission`);
  }
  auths = [A(K.expired)];
  err = null;
  try {
    await up.uploadObject(ROOT(O) + '/exp.h5ad', up.bytesSource(big), fast);
  } catch (e) {
    err = e;
  }
  eq([err?.kind, err?.code], ['expired', 'ExpiredToken'], 'ExpiredToken: Credentials expired · reconnect');
  auths = [A()];

  // ---- a folder (.zarr) ----
  const files = [
    ['zarr.json', Buffer.from('{"zarr_format":3}')],
    ['X/data/c/0', fill(6 * MiB, 3)],
    ['X/indices/c/0', fill(2 * MiB, 4)],
    ['obs/zarr.json', Buffer.from('{}')],
  ].map(([rel, b]) => ({ rel, src: up.bytesSource(b), b }));
  const zbase = ROOT(O) + '/res/pbmc.zarr';
  const tp = [];
  await up.uploadTree(zbase, files, { ...fast, partSize: 5 * MiB, onProgress: (d) => tp.push(d) });
  eq(files.map((f) => sha(fake.private.objects.get('res/pbmc.zarr/' + f.rel).data) === sha(f.b)), [true, true, true, true], 'zarr: every file written (a big one multipart, small ones one PUT)');
  eq(tp.at(-1), files.reduce((s, f) => s + f.b.length, 0), 'zarr: progress reaches the total');
  // replace with a store that has fewer files: prune deletes the stale ones
  const kept = new Set(['res/pbmc.zarr/zarr.json', 'res/pbmc.zarr/obs/zarr.json']);
  eq(await up.prune({ endpoint: O, bucket: 'private', style: 'path' }, 'res/pbmc.zarr/', kept, sf), 2, 'prune: the old chunks are deleted');
  eq([...fake.private.objects.keys()].sort(), [...kept].sort(), 'prune keeps the new store');
  fake.private.clear();
  // cancel deletes what was written
  const zc = new AbortController();
  err = null;
  try {
    await up.uploadTree(zbase, files, { ...fast, partSize: 5 * MiB, signal: zc.signal, onProgress: (d) => d > 7 * MiB && zc.abort() });
  } catch (e) {
    err = e;
  }
  eq([err?.kind, fake.private.objects.size, fake.private.uploads.size], ['cancelled', 0, 0], 'zarr Cancel: the files written are deleted, nothing written');
  // network lost in the middle: resume continues with the files left
  const zf = await startFakeS3({ dropPart: [2, 3, 4, 5] });
  others.push(zf);
  const zA = [{ ...A(), endpoint: zf.origin }];
  const zff = auth.signingFetch(fetch, () => zA);
  err = null;
  try {
    await up.uploadTree(ROOT(zf.origin) + '/res/pbmc.zarr', files, { fetch: zff, partSize: 5 * MiB, retries: 1, backoff: () => 0 });
  } catch (e) {
    err = e;
  }
  eq([err?.kind, err?.resume?.done, err?.resume?.current?.rel], ['network', ['zarr.json'], 'X/data/c/0'], 'zarr network lost: files done and the multipart in progress are kept');
  zf.faults.reset();
  await up.uploadTree(ROOT(zf.origin) + '/res/pbmc.zarr', files, { fetch: zff, partSize: 5 * MiB, backoff: () => 0 }, err.resume);
  eq(files.map((f) => sha(zf.private.objects.get('res/pbmc.zarr/' + f.rel).data) === sha(f.b)), [true, true, true, true], 'zarr Retry resumes and completes');
  await up.discard(ROOT(zf.origin) + '/res/pbmc.zarr', { done: files.map((f) => f.rel), current: null }, zff);
  eq(zf.private.objects.size, 0, 'discard deletes a folder upload');

  // ---- listKeys, a read-only key ----
  await up.uploadObject(ROOT(O) + '/results/2026-12/a.txt', up.bytesSource(new Uint8Array([1])), { fetch: sf });
  const lf = await s3.listFolder(loc('results/'), { fetch: sf });
  eq(lf.folders.map((f) => f.name), ['2026-12'], 'a key under a folder lists the folder');
  eq((await up.listKeys({ endpoint: O, bucket: 'private', style: 'path' }, 'results/', sf)).map((k) => k.key), ['results/2026-12/a.txt'], 'listKeys');
  auths = [A(K.ro)];
  err = null;
  try {
    await up.uploadObject(ROOT(O) + '/results/nope.txt', up.bytesSource(new Uint8Array([1])), { fetch: sf });
  } catch (e) {
    err = e;
  }
  eq(err?.kind, 'denied', 'a PUT with a read-only key: denied');
  auths = [A()];

  // ---- redaction ----
  const pre = await auth.presign(A(K.temp), ROOT(O) + '/a.h5ad');
  const red = auth.redact(`GET ${pre} failed; secret ${K.temp.secretAccessKey}`, [K.temp.secretAccessKey, K.temp.sessionToken]);
  eq([red.includes(K.temp.sessionToken), red.includes(K.temp.secretAccessKey), /X-Amz-Signature=[0-9a-f]/.test(red), red.includes('/private/a.h5ad')], [false, false, false, true], 'redact: presigned values and known secrets gone, the object path kept');
} finally {
  await fake.close();
  for (const s of others) await s.close();
}

console.log(`ok · ${n} checks`);
