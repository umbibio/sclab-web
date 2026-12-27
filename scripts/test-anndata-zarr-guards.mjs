// The AnnData Zarr reader's guardrails against stores built to hurt (packages/anndata-zarr), each a store made byte by
// byte in memory (scripts/zarr-memory-store.mjs), no fixtures, no network:
//   H1 a gzip bomb: the input goes to DecompressionStream in slices, cut off at the cap (in a browser too:
//      scripts/browser/inflate-bomb.html, judged by memory: npm run browser:inflate-bomb)
//   H2 a CSR / CSC X whose indptr or indices lie: malformed, at once (no endless scan)
//   H3 a read that touches large chunks for a few values: refused before any request; the view's decoded bytes
//      (strings by their UTF-8 bytes)
//   M1 a read over very many chunks: refused before any request (chunks per read, requests per view); requests in
//      flight at once
//   M2 Blosc frames with a 4 GB block size, a block outside the frame: malformed (a ZarrError), nothing allocated
//   M3 a string array with huge chunks: refused at open; fill chunks: only the part read
//   L1 an aborted view's reads are not handed to the next view
//   L2 a host that drips its answer: the request deadline
//   S1 string chunks that decode to 64 MB each (gzip, a zstd run-length frame): counted against the view before they
//      decode, clamped to what their strings can hold; the read stops at the first failure
//   S2 a read whose first chunk fails: no request after that, and at most a few made before it
//   S3 stacked compressors ([bytes, zstd, zstd]): refused at open
//
//   node --expose-gc scripts/test-anndata-zarr-guards.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { anndataBase, f32, f64, i32, memoryStore, obsColumns, STORE_URL } from './zarr-memory-store.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'anndata-zarr-guards-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'packages/anndata-zarr/src/index.ts'), formats: ['es'], fileName: 'reader' } },
});
const R = await import(pathToFileURL(join(out, 'reader.js')).href);

let n = 0;
const ok = (c, what) => {
  n++;
  if (!c) throw new Error(`FAILED: ${what}`);
};
const within = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`FAILED: ${what}: still running after ${ms} ms`)), ms))]);
const rejects = async (p, test, what, ms = 10_000) => {
  try {
    await within(p, ms, what);
  } catch (e) {
    if (String(e?.message).startsWith('FAILED')) throw e;
    ok(test(e), `${what}: wrong error ${e?.name} ${e?.code}/${e?.reason}: ${e?.message}`);
    return e;
  }
  ok(false, `${what}: did not fail`);
};
const isZ = (code, reason) => (e) => e?.name === 'ZarrError' && e.code === code && (!reason || e.reason === reason);
const openS = async (S, limits) => {
  const r = await R.open(STORE_URL, { fetch: S.fetch, limits });
  ok(r.ok, 'the store opens');
  return r.dataset;
};
/** The peak of process.memoryUsage()[k] over `f` (sampled), minus where it started. */
async function peak(k, f) {
  globalThis.gc?.();
  const base = process.memoryUsage()[k];
  let top = base;
  const iv = setInterval(() => (top = Math.max(top, process.memoryUsage()[k])), 2);
  const delta = () => Math.max(top, process.memoryUsage()[k]) - base;
  try {
    return { result: await f(), delta };
  } catch (e) {
    return { error: e, delta };
  } finally {
    clearInterval(iv);
  }
}
const GZIP = [{ name: 'bytes', configuration: { endian: 'little' } }, { name: 'gzip', configuration: { level: 9 } }];

// ================================================================ H1 gzip: sliced, capped
{
  ok(R.INFLATE_SLICE > 0 && R.INFLATE_SLICE <= 16 * 1024, 'DecompressionStream gets slices of at most 16 KB');
  // a 1 GB gzip bomb (about 1 MB) in a chunk that says it holds 64 MB
  const W = 8_000_000;
  const S = memoryStore();
  anndataBase(S, 2, 2);
  S.grp('obsm');
  S.arr('obsm/X_umap', 'float64', [2, W], [1, W], GZIP);
  const zero = Buffer.alloc(64 * 1024 * 1024);
  const member = gzipSync(zero, { level: 9 });
  const bomb = Buffer.concat(Array(16).fill(member)); // concatenated members: 1 GB of zeros
  S.put('obsm/X_umap/c/0/0', bomb);
  S.put('obsm/X_umap/c/1/0', bomb);
  S.finish();
  const d = await openS(S);
  const m = await peak('arrayBuffers', () => d.embedding('X_umap'));
  ok(isZ('refused', 'decoded-bytes')(m.error), `a 1 GB gzip bomb in a 64 MB chunk: refused (${m.error?.message})`);
  ok(m.delta() < 300_000_000, `the bomb is cut off near the cap: ${Math.round(m.delta() / 1e6)} MB of ArrayBuffers`);
  // gzip that needs many slices decodes whole and right
  const N = 300_000;
  const vals = Float64Array.from({ length: N }, (_, i) => Math.sin(i * 12.9898) * 43758.5453);
  const z = gzipSync(new Uint8Array(vals.buffer));
  ok(z.length > 20 * R.INFLATE_SLICE, `the gzip chunk spans ${Math.ceil(z.length / R.INFLATE_SLICE)} slices`);
  const S3 = memoryStore();
  anndataBase(S3, N, 2);
  obsColumns(S3, N, ['n']);
  S3.arr('obs/n', 'float64', [N], [N], GZIP);
  S3.put('obs/n/c/0', z);
  S3.finish();
  const col = await (await openS(S3)).column('n');
  ok(col.kind === 'number' && col.values.length === N && col.values.every((v, i) => v === Math.fround(vals[i])), 'a gzip chunk of many slices decodes to its values');
  // gzip cut short, and gzip of the wrong size: malformed
  const S4 = memoryStore();
  anndataBase(S4, 1000, 2);
  obsColumns(S4, 1000, ['a', 'b']);
  S4.arr('obs/a', 'float64', [1000], [1000], GZIP);
  S4.arr('obs/b', 'float64', [1000], [1000], GZIP);
  const good = gzipSync(new Uint8Array(new Float64Array(1000).buffer));
  S4.put('obs/a/c/0', good.subarray(0, good.length - 12));
  S4.put('obs/b/c/0', gzipSync(new Uint8Array(new Float64Array(10).buffer)));
  S4.finish();
  const d4 = await openS(S4);
  await rejects(d4.column('a'), isZ('malformed'), 'gzip cut short: malformed');
  await rejects(d4.column('b'), isZ('malformed'), 'gzip of the wrong size: malformed');
}

// ================================================================ H2 indptr and indices that lie
{
  const sparse = (enc, ptr, idx, data, nObs = 3, nVars = 2) => {
    const S = memoryStore();
    anndataBase(S, nObs, nVars);
    S.grp('X', { 'encoding-type': enc, 'encoding-version': '0.1.0', shape: [nObs, nVars] });
    S.arr('X/indptr', 'float64', [ptr.length], [ptr.length]);
    S.arr('X/indices', 'int32', [idx.length], [Math.max(1, idx.length)]);
    S.arr('X/data', 'float32', [data.length], [Math.max(1, data.length)]);
    S.put('X/indptr/c/0', f64(ptr));
    S.put('X/indices/c/0', i32(idx));
    S.put('X/data/c/0', f32(data));
    S.finish();
    return S;
  };
  // the probe: indptr [0, 1e15, …] scanned 10^15 values
  for (const [ptr, idx, what] of [
    [[0, 1e15, 1e15, 1e15], [1], 'indptr [0, 1e15, …]'],
    [[0, 0.5, 1, 1], [1], 'an indptr that is not an integer'],
    [[0, 1, 0, 1], [1], 'an indptr that goes down'],
    [[1, 1, 1, 1], [1], 'an indptr that does not start at 0'],
    [[0, 0, 0, 2], [1], 'an indptr that ends past the values'],
    [[0, 1, 1, 1], [7], 'a gene index past n_vars'],
    [[0, 1, 1, 1], [-1], 'a negative gene index'],
  ]) {
    const d = await openS(sparse('csr_matrix', ptr, idx, [5]));
    ok(d.summary.genes === 'cell-ordered', `${what}: X by cell`);
    await rejects(d.gene(0), isZ('malformed'), `${what}: malformed`, 3000);
  }
  const good = await openS(sparse('csr_matrix', [0, 1, 1, 2], [1, 0], [5, 7]));
  ok([...(await good.gene(1))].join() === '5,0,0' && [...(await good.gene(0))].join() === '0,0,7', 'a CSR X that holds together reads');
  // CSC (gene-major): the indptr pair, and the cell indices
  for (const [ptr, idx, what] of [
    [[0, 1e15, 1e15], [1], 'CSC indptr past the values'],
    [[0, 0.5, 1], [1], 'CSC indptr not an integer'],
    [[1, 0, 1], [1], 'CSC indptr that goes down'],
    [[0, 1, 1], [9], 'a cell index past n_obs'],
  ]) {
    const d = await openS(sparse('csc_matrix', ptr, idx, [5]));
    ok(d.summary.genes === 'gene-major', `${what}: gene-major`);
    await rejects(d.gene(0), isZ('malformed'), `${what}: malformed`, 3000);
  }
  const g = await openS(sparse('csc_matrix', [0, 2, 3], [0, 2, 1], [1, 2, 3]));
  ok([...(await g.gene(0))].join() === '1,0,2' && [...(await g.gene(1))].join() === '0,3,0', 'a CSC X that holds together reads');
}

// ================================================================ H3 decoded bytes: per read, before any request; per view
{
  // the probe: 5 chunks of 64 MB (gzip, 64 KB each) for 10 values
  const W = 8_000_000;
  const S = memoryStore();
  anndataBase(S, 5, 2);
  S.grp('obsm');
  S.arr('obsm/X_umap', 'float64', [5, W], [1, W], GZIP);
  const z = gzipSync(new Uint8Array(W * 8), { level: 9 });
  for (let i = 0; i < 5; i++) S.put(`obsm/X_umap/c/${i}/0`, z);
  S.finish();
  const d = await openS(S);
  ok(d.summary.embeddings.some((e) => e.key === 'X_umap'), 'the embedding is listed (each chunk is under the chunk cap)');
  S.reset();
  await rejects(d.embedding('X_umap'), isZ('refused', 'decoded-bytes'), '5 chunks of 64 MB for 10 values: refused');
  ok(S.stats().calls === 0, `refused before any request (${S.stats().calls})`);
  // the view's decoded bytes: reads that each fit, together over the view's cap
  const S2 = memoryStore();
  anndataBase(S2, 1000, 2);
  obsColumns(S2, 1000, ['a', 'b', 'c']);
  for (const c of ['a', 'b', 'c']) {
    S2.arr(`obs/${c}`, 'float64', [1000], [1000]);
    S2.put(`obs/${c}/c/0`, f64(new Float64Array(1000)));
  }
  S2.finish();
  const d2 = await openS(S2, { maxViewDecodedBytes: 20_000 });
  await d2.column('a');
  await d2.column('b');
  S2.reset();
  await rejects(d2.column('c'), isZ('refused', 'decoded-bytes'), "a third 8 KB read over the view's 20 KB of decoded bytes");
  ok(S2.stats().calls === 0, 'refused before its request');
  d2.newView();
  ok((await d2.column('c')).kind === 'number', 'a new view, a new count');
  // strings: by their UTF-8 bytes
  const S3 = memoryStore();
  anndataBase(S3, 10, 2);
  obsColumns(S3, 10, ['s']);
  S3.arr('obs/s', 'string', [10], [10], [{ name: 'vlen-utf8' }], '');
  S3.put('obs/s/c/0', S3.vlen(Array.from({ length: 10 }, (_, i) => 'x'.repeat(16_000) + i)));
  S3.finish();
  await rejects((await openS(S3, { maxViewDecodedBytes: 100_000 })).column('s'), isZ('refused', 'decoded-bytes'), "10 strings of 16 KB over a view's 100 KB (at 8 bytes each they'd fit)");
  ok((await (await openS(S3, { maxViewDecodedBytes: 200_000 })).column('s')).kind === 'category', 'the same strings in a 200 KB view');
}

// ================================================================ M1 chunks per read, requests per view, in flight
{
  const many = (N) => {
    const S = memoryStore();
    anndataBase(S, N, 2);
    S.grp('obsm');
    S.arr('obsm/X_umap', 'float32', [N, 2], [1, 1]);
    S.finish();
    return S;
  };
  // the probe: 100k cells in 1×1 chunks, every one missing (a 404: free fill values) → 200k requests
  const S = many(100_000);
  const d = await openS(S);
  S.reset();
  await rejects(d.embedding('X_umap'), isZ('refused', 'chunks'), '200,000 chunks for one read: refused');
  ok(S.stats().calls === 0, 'before any request');
  // under the chunk cap, over the view's requests
  const S2 = many(1000);
  const d2 = await openS(S2);
  S2.reset();
  await rejects(d2.embedding('X_umap'), isZ('refused', 'requests'), "2,000 chunks: over the view's 1,024 requests");
  ok(S2.stats().calls === 0, 'before any request');
  // under both: requests in flight at once stay at the gate's size
  const S3 = many(400);
  const d3 = await openS(S3);
  S3.reset();
  const e = await d3.embedding('X_umap');
  ok(e.x.length === 400 && S3.stats().calls === 800, '800 chunks: read (fill values)');
  ok(S3.stats().maxInflight <= R.DEFAULT_LIMITS.maxConcurrentRequests, `at most ${R.DEFAULT_LIMITS.maxConcurrentRequests} requests in flight (${S3.stats().maxInflight})`);
  ok(d3.viewStats().requests === 800, '404s count as requests');
  const d4 = await openS(S3, { maxConcurrentRequests: 2 });
  S3.reset();
  await d4.embedding('X_umap');
  ok(S3.stats().maxInflight <= 2, `the gate's size is a limit (${S3.stats().maxInflight})`);
  // an aborted view leaves its place in line
  const d5 = await openS(many(400), { maxConcurrentRequests: 1 });
  const ac = new AbortController();
  d5.newView(ac.signal);
  const p = d5.embedding('X_umap');
  setTimeout(() => ac.abort(), 20);
  await rejects(p, isZ('aborted'), 'an aborted view: aborted');
  d5.newView();
  ok((await d5.embedding('X_umap')).x.length === 400, 'the next view reads (the gate is free)');
}

// ================================================================ M2 Blosc frames that lie
{
  const frame = (flags, typesize, nbytes, blocksize, words = []) => {
    const f = new Uint8Array(16 + 32 + 64);
    const dv = new DataView(f.buffer);
    f[0] = 2;
    f[1] = 1;
    f[2] = flags;
    f[3] = typesize;
    dv.setUint32(4, nbytes, true);
    dv.setUint32(8, blocksize, true);
    dv.setUint32(12, f.length, true);
    for (const [o, v] of words) dv.setInt32(o, v, true);
    return f;
  };
  const store = (fr) => {
    const S = memoryStore();
    anndataBase(S, 4, 2);
    obsColumns(S, 4, ['n']);
    S.arr('obs/n', 'float64', [4], [4], [{ name: 'bytes', configuration: { endian: 'little' } }, { name: 'blosc', configuration: {} }]);
    S.put('obs/n/c/0', fr);
    S.finish();
    return S;
  };
  // the probe: shuffle + memcpyed, 32 bytes, a block size of 0xFFFFFFF0 (the shuffle buffer was that size)
  const d = await openS(store(frame(0x1 | 0x2, 8, 32, 0xfffffff0)));
  const m = await peak('arrayBuffers', () => d.column('n'));
  ok(isZ('malformed')(m.error), `a 4 GB block size: malformed (${m.error?.name} ${m.error?.message})`);
  ok(m.delta() < 50_000_000, `nothing large allocated (${Math.round(m.delta() / 1e6)} MB)`);
  const LZ4 = 1 << 5;
  for (const [fr, what] of [
    [frame(0x1 | 0x2, 8, 32, 0), 'a block size of 0'],
    [frame(0x1 | 0x2, 8, 32, 64), 'a block size over the data'],
    [frame(LZ4, 8, 32, 32, [[16, 1_000_000]]), 'a block that starts past the frame'],
    [frame(LZ4, 8, 32, 32, [[16, -5]]), 'a block that starts before the frame'],
    [frame(LZ4, 8, 32, 32, [[16, 20], [20, 0x7fffffff]]), 'a block of 2 GB'],
    [frame(LZ4, 8, 32, 32, [[16, 20], [20, 8], [24, 0x0f0f0f0f]]), 'lz4 that reaches back past the start'],
    [frame(0x2, 8, 16, 16), 'a frame of 16 bytes for a 32-byte chunk'],
  ]) {
    await rejects((await openS(store(fr))).column('n'), isZ('malformed'), `${what}: malformed`);
  }
}

// ================================================================ M3 strings and fill chunks
{
  // the probe: 10 strings in a chunk of 64M (a fill chunk of 64M '' when missing)
  const S = memoryStore();
  anndataBase(S, 10, 2);
  obsColumns(S, 10, ['s', 't']);
  S.arr('obs/s', 'string', [10], [64_000_000], [{ name: 'vlen-utf8' }], '');
  S.arr('obs/t', 'string', [10], [1_000_000], [{ name: 'vlen-utf8' }], 'none');
  S.finish();
  const d = await openS(S);
  ok(!d.summary.obs.some((c) => c.name === 's') && d.summary.refused.some((r) => r.path === 'obs/s'), 'a chunk of 64M strings (8 bytes each: 512 MB): refused at open');
  const m = await peak('rss', () => d.column('t'));
  ok(m.result?.kind === 'category' && m.result.categories.join() === 'none' && m.result.codes.length === 10, 'a missing chunk of 1M strings: the fill value for the 10 cells read');
  ok(m.delta() < 30_000_000, `no array of 1M strings (${Math.round(m.delta() / 1e6)} MB)`);
  // numbers: a missing chunk of 8M float64 for 10 cells, with a fill value
  const S2 = memoryStore();
  anndataBase(S2, 10, 2);
  obsColumns(S2, 10, ['x']);
  S2.arr('obs/x', 'float64', [10], [8_000_000], undefined, 3);
  S2.finish();
  const d2 = await openS(S2);
  const m2 = await peak('arrayBuffers', () => d2.column('x'));
  ok(m2.result?.kind === 'number' && [...m2.result.values].every((v) => v === 3), 'a missing numeric chunk: its fill value');
  ok(m2.delta() < 10_000_000, `no 64 MB fill chunk (${Math.round(m2.delta() / 1e6)} MB)`);
}

// ================================================================ L1 views: an aborted view's reads stay with it
{
  const S = memoryStore();
  anndataBase(S, 3, 2);
  S.grp('X', { 'encoding-type': 'csr_matrix', 'encoding-version': '0.1.0', shape: [3, 2] });
  S.arr('X/indptr', 'float64', [4], [4]);
  S.arr('X/indices', 'int32', [2], [2]);
  S.arr('X/data', 'float32', [2], [2]);
  S.put('X/indptr/c/0', f64([0, 1, 1, 2]));
  S.put('X/indices/c/0', i32([1, 0]));
  S.put('X/data/c/0', f32([5, 7]));
  let hold = true;
  S.answer('X/data/c/0', async (b, init) => {
    while (hold && !init.signal.aborted) await new Promise((r) => setTimeout(r, 5));
    if (init.signal.aborted) throw new DOMException('aborted', 'AbortError');
    return new Response(b, { status: 200 });
  });
  S.finish();
  const d = await openS(S);
  const ac = new AbortController();
  d.newView(ac.signal);
  const first = d.gene(0);
  await new Promise((r) => setTimeout(r, 30));
  ac.abort();
  d.newView();
  hold = false;
  const second = d.gene(1);
  await rejects(first, isZ('aborted'), 'the first view: aborted');
  ok([...(await second)].join() === '5,0,0', "the next view reads X itself (not the aborted view's read)");
  ok(d.viewStats().requests === 3, `the next view's requests: indptr, indices, data (${d.viewStats().requests})`);
}

// ================================================================ L2 the request deadline
{
  const S = memoryStore();
  anndataBase(S, 4, 2);
  obsColumns(S, 4, ['n']);
  S.arr('obs/n', 'float64', [4], [4]);
  S.put('obs/n/c/0', f64([1, 2, 3, 4]));
  // a byte every 50 ms: never idle for the timeout, never done
  S.answer('obs/n/c/0', (b) => {
    let i = 0;
    let t;
    const body = new ReadableStream({
      pull: (c) =>
        new Promise((res) => {
          t = setTimeout(() => {
            if (i < b.length) c.enqueue(b.slice(i, ++i));
            else c.close();
            res();
          }, 50);
        }),
      cancel: () => clearTimeout(t),
    });
    return new Response(body, { status: 200 });
  });
  S.finish();
  ok(R.DEFAULT_LIMITS.requestDeadlineMs === 60_000 && R.DEFAULT_LIMITS.timeoutMs === 8_000, 'a request: 8 s idle, 60 s in all');
  const d = await openS(S, { timeoutMs: 300, requestDeadlineMs: 700 });
  const t0 = Date.now();
  const e = await rejects(d.column('n'), isZ('timeout'), 'a host that drips: timeout');
  const ms = Date.now() - t0;
  ok(ms >= 650 && ms < 1500, `at the deadline (${ms} ms), not at the idle timeout`);
  ok(/not done in 700 ms/.test(e.message), 'the error says which');
}

// ================================================================ S1 string chunks: counted before they decode
{
  /** A zstd frame of `size` bytes of one byte: run-length blocks of 128 KB, 4 bytes each (2 KB for 64 MB). */
  const zstdRle = (size, byte = 0x41) => {
    const B = 131072;
    const nb = Math.ceil(size / B);
    const f = new Uint8Array(13 + nb * 4);
    const dv = new DataView(f.buffer);
    dv.setUint32(0, 0xfd2fb528, true);
    f[4] = 0xe0; // single segment, 8-byte content size
    dv.setBigUint64(5, BigInt(size), true);
    for (let i = 0, p = 13; i < nb; i++, p += 4) {
      const h = (i === nb - 1 ? 1 : 0) | (1 << 1) | (Math.min(B, size - i * B) << 3);
      f[p] = h & 255;
      f[p + 1] = (h >> 8) & 255;
      f[p + 2] = (h >> 16) & 255;
      f[p + 3] = byte;
    }
    return f;
  };
  const CH = 256;
  const NCH = 200;
  const N = CH * NCH;
  const gz = gzipSync(Buffer.alloc(64_000_000, 0x41), { level: 9 });
  // a Blosc frame (lz4) that says it holds 64 MB
  const bl = new Uint8Array(64);
  {
    const dv = new DataView(bl.buffer);
    bl[0] = 2;
    bl[1] = 1;
    bl[2] = 1 << 5; // lz4, no shuffle
    bl[3] = 1;
    dv.setUint32(4, 64_000_000, true);
    dv.setUint32(8, 262_144, true);
    dv.setUint32(12, bl.length, true);
  }
  for (const [mode, big] of [
    ['gzip', gz],
    ['zstd', zstdRle(64_000_000)],
    ['blosc', bl],
  ]) {
    const S = memoryStore();
    anndataBase(S, N, 2);
    obsColumns(S, N, ['s']);
    S.arr('obs/s', 'string', [N], [CH], [{ name: 'vlen-utf8' }, { name: mode }], '');
    for (let i = 0; i < NCH; i++) S.put(`obs/s/c/${i}`, big);
    S.finish();
    const d = await openS(S);
    const before = S.stats().calls;
    const t0 = Date.now();
    const m = await peak('rss', () => within(d.column('s'), 10_000, `${mode}: 200 string chunks of 64 MB`));
    const ms = Date.now() - t0;
    ok(isZ('refused', 'decoded-bytes')(m.error), `${mode}: refused (decoded bytes), not ${m.error?.code}/${m.error?.reason}: ${m.error?.message}`);
    ok(ms < 3000, `${mode}: at once (${ms} ms)`);
    ok(m.delta() < 300_000_000, `${mode}: memory stays low (${Math.round(m.delta() / 1e6)} MB; the old reader: 12.9 GB)`);
    const at = S.stats().calls - before;
    await new Promise((r) => setTimeout(r, 300));
    ok(S.stats().calls - before === at, `${mode}: no request after the read failed`);
    ok(at <= R.DEFAULT_LIMITS.maxConcurrentRequests, `${mode}: ${at} requests of 200 made (at most the requests in flight)`);
    ok(d.viewStats().decoded < 64_000_000, `${mode}: under 64 MB counted (${d.viewStats().decoded})`);
  }
  // a string chunk legitimately long: decodes (the clamp is what its strings can hold)
  const S = memoryStore();
  anndataBase(S, 4, 2);
  obsColumns(S, 4, ['s']);
  S.arr('obs/s', 'string', [4], [4], [{ name: 'vlen-utf8' }, { name: 'gzip' }], '');
  const long = 'x'.repeat(R.DEFAULT_LIMITS.maxStringBytes);
  S.put('obs/s/c/0', gzipSync(S.vlen([long, 'a', long, 'b'])));
  S.finish();
  const d = await openS(S);
  const col = await d.column('s');
  ok(col.kind === 'category' && col.categories.length === 3, 'strings at the string cap: read');
}

// ================================================================ S2 a read stops at its first failure
{
  const CH = 100;
  const NCH = 200;
  const S = memoryStore();
  anndataBase(S, CH * NCH, 2);
  obsColumns(S, CH * NCH, ['x']);
  S.arr('obs/x', 'float64', [CH * NCH], [CH]);
  const vals = f64(Array.from({ length: CH }, (_, i) => i));
  for (let i = 0; i < NCH; i++) {
    S.put(`obs/x/c/${i}`, vals);
    // the others answer slowly; chunk 3 is cut (malformed)
    S.answer(`obs/x/c/${i}`, (b) => (i === 3 ? new Response(b.slice(0, 7)) : new Promise((r) => setTimeout(() => r(new Response(b)), 50))));
  }
  S.finish();
  const d = await openS(S);
  const before = S.stats().calls;
  await rejects(d.column('x'), isZ('malformed'), 'a cut chunk: malformed');
  const at = S.stats().calls - before;
  await new Promise((r) => setTimeout(r, 400));
  ok(S.stats().calls - before === at, `no request after the read failed (${at} made, ${S.stats().calls - before} later)`);
  ok(at <= 2 * R.DEFAULT_LIMITS.maxConcurrentRequests, `${at} of ${NCH} chunks asked for`);
}

// ================================================================ S3 one compressor per chunk
{
  const N = 50;
  const S = memoryStore();
  anndataBase(S, N, 2);
  obsColumns(S, N, ['zz', 'gz', 'ok', 'crc']);
  const B = { name: 'bytes', configuration: { endian: 'little' } };
  S.arr('obs/zz', 'float64', [N], [1], [B, { name: 'zstd', configuration: {} }, { name: 'zstd', configuration: {} }]);
  S.arr('obs/gz', 'string', [N], [N], [{ name: 'vlen-utf8' }, { name: 'gzip' }, { name: 'zstd' }], '');
  S.arr('obs/ok', 'float64', [N], [N], [B, { name: 'zstd', configuration: {} }, { name: 'crc32c' }]);
  S.arr('obs/crc', 'float64', [N], [N], [B, { name: 'crc32c' }, { name: 'crc32c' }]);
  // the probe's chunk would decode 64 MB in its outer stage: never asked for
  for (let i = 0; i < N; i++) S.put(`obs/zz/c/${i}`, zstdRleNum());
  S.finish();
  const d = await openS(S);
  const refusedAt = (p) => d.summary.refused.find((r) => r.path === p);
  ok(/more than one compressor/.test(refusedAt('obs/zz')?.detail ?? refusedAt('obs/zz')?.reason ?? ''), `[bytes, zstd, zstd]: refused at open (${JSON.stringify(refusedAt('obs/zz'))})`);
  ok(!!refusedAt('obs/gz'), '[vlen-utf8, gzip, zstd]: refused at open');
  ok(!!refusedAt('obs/crc'), 'two crc32c: refused at open');
  ok(!refusedAt('obs/ok'), '[bytes, zstd, crc32c]: allowed');
  const before = S.stats().calls;
  await rejects(d.column('zz'), (e) => e?.name === 'ZarrError', 'a stacked column: not read');
  ok(S.stats().calls === before, 'no request for it');
}
function zstdRleNum() {
  // a zstd frame of 1 MB (the outer stage of the probe, small here): never decoded, only stored
  const f = new Uint8Array(17);
  const dv = new DataView(f.buffer);
  dv.setUint32(0, 0xfd2fb528, true);
  f[4] = 0xe0;
  dv.setBigUint64(5, 1_000_000n, true);
  return f;
}

console.log(`test-anndata-zarr-guards: ${n} checks passed`);
process.exit(0);
