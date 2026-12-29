// The embed's AnnData Zarr reader (packages/anndata-zarr) against synthetic stores (scripts/gen-zarr-fixtures.py),
// served by scripts/zarr-fixture-server.mjs and read through a CORS-checking fetch (scripts/cors-fetch.mjs):
//   1. the address guard: https only, public host names only (no localhost, IP literals in any form, private names);
//   2. parity: summary, obs columns, embeddings and genes equal what Python reads (anndata.read_zarr, sclab.io.gene_values)
//      for sclab's previews (x="csc", "none"), a full store (x="both"), plain anndata stores (v3 CSR, v2 blosc, dense X);
//   3. requests: credentials omitted, no referrer, no-cache, no redirects; Range: 206, a host that ignores Range, a suffix
//      range a preflight refuses (HEAD fallback), no CORS at all; 404 / 410 / 503; a timeout; caps on a response;
//   4. the malicious set: a huge declared shape, a huge chunk, codecs off the allowlist (v3, v2 pickle), decompression
//      bombs (with and without a declared size), HTML in names (read as plain strings), a Zarr store that is not AnnData;
//      the view's byte budget, the cell cap, the gene cap of a store by cell.
//
//   (the fixtures: made on first run with .venv-kernel's Python, scripts/gen-zarr-fixtures.py --small-only)
//   node scripts/test-anndata-zarr.mjs [FIXTURES_DIR]
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { corsFetch } from './cors-fetch.mjs';
import { ensureFixtures, serveFixtures } from './zarr-fixture-server.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = resolve(process.argv[2] ?? process.env.SCLAB_ZARR_FIXTURES ?? '/tmp/claude-1001/zarr-fixtures');
ensureFixtures(root, FIX);
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'anndata-zarr-'));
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
const eq = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}\n  got  ${JSON.stringify(a)?.slice(0, 300)}\n  want ${JSON.stringify(b)?.slice(0, 300)}`);
const rejects = async (p, test, what) => {
  try {
    await p;
  } catch (e) {
    ok(test(e), `${what}: wrong error ${e?.code}/${e?.reason}: ${e?.message}`);
    return e;
  }
  ok(false, `${what}: did not fail`);
};
const H = 'https://data.example.org';

// ================================================================ 1. the address guard
{
  const c = (s, b) => R.checkAddress(s, b);
  eq(c('').why, 'no-src', 'empty: no-src');
  eq(c(undefined).why, 'no-src', 'missing: no-src');
  eq(c('http://data.example.org/a.zarr').why, 'not-https', 'http refused');
  eq(c('ftp://data.example.org/a.zarr').why, 'not-https', 'ftp refused');
  for (const bad of [
    'https://localhost/a.zarr',
    'https://foo.localhost/a.zarr',
    'https://127.0.0.1/a.zarr',
    'https://2130706433/a.zarr',
    'https://0x7f.1/a.zarr',
    'https://017700000001/a.zarr',
    'https://[::1]/a.zarr',
    'https://[fd00::1]/a.zarr',
    'https://10.1.2.3/a.zarr',
    'https://192.168.0.10/a.zarr',
    'https://172.16.5.4/a.zarr',
    'https://169.254.169.254/latest',
    'https://100.64.0.1/a.zarr',
    'https://0.0.0.0/a.zarr',
    'https://intranet/a.zarr',
    'https://nas.local/a.zarr',
    'https://db.internal/a.zarr',
    'https://box.lan/a.zarr',
    'https://router.home.arpa/a.zarr',
    'https://1.0.0.10.in-addr.arpa/a.zarr',
    'https://x.test/a.zarr',
  ])
    eq(c(bad).why, 'blocked', `refused: ${bad}`);
  // wildcard DNS services that answer with loopback or private addresses: the names and every subdomain, always
  for (const bad of [
    'https://10.0.0.1.nip.io/a.zarr',
    'https://nip.io/a.zarr',
    'https://app-10-0-0-1.NIP.IO./a.zarr',
    'https://192-168-1-5.sslip.io/a.zarr',
    'https://127.0.0.1.xip.io/a.zarr',
    'https://10.0.0.1.traefik.me/a.zarr',
    'https://readme.localtest.me/a.zarr',
    'https://lvh.me/a.zarr',
    'https://a.b.lvh.me/a.zarr',
    'https://x.localho.st/a.zarr',
    'https://x.lacolhost.com/a.zarr',
    'https://x.localhost.direct/a.zarr',
    'https://x.local.gd/a.zarr',
    'https://127.0.0.1.backname.io/a.zarr',
    'https://make-1.2.3.4-rebind-127.0.0.1-rr.1u.ms/a.zarr',
    'https://7f000001.c0a80001.rbndr.us/a.zarr',
    'https://minio.storage.svc/a.zarr',
    'https://minio.storage.svc.cluster.local/a.zarr',
  ])
    eq(c(bad).why, 'blocked', `wildcard DNS refused: ${bad}`);
  eq(c('https://10.0.0.1.nip.io/a.zarr', []).why, 'blocked', 'the default blocklist holds with an empty caller list');
  for (const good of ['https://nip.io.example.org/a.zarr', 'https://notnip.io/a.zarr', 'https://lvh.me.data.example.org/a.zarr', 'https://svc.example.org/a.zarr', 'https://example.svcs.org/a.zarr'])
    ok(c(good).ok, `a name that only looks like one passes: ${good}`);
  ok(R.DEFAULT_BLOCKED.includes('nip.io') && R.DEFAULT_BLOCKED.includes('svc') && Object.isFrozen(R.DEFAULT_BLOCKED), 'DEFAULT_BLOCKED exported, frozen');
  await rejects(R.open('https://10.0.0.1.nip.io/a.zarr', { fetch: () => ok(false, 'no request for a wildcard DNS name') }), (e) => e.code === 'refused' && e.reason === 'address', 'open() refuses a wildcard DNS name itself');
  eq(c('https://user:pw@data.example.org/a.zarr').why, 'bad', 'credentials in the address refused');
  eq(c('https://data.example.org/atlas.h5ad').why, 'not-zarr', '.h5ad: not-zarr without a request');
  eq(c('https://data.example.org/atlas.h5').why, 'not-zarr', '.h5: not-zarr without a request');
  eq(c('https://data.example.org/a.zarr', ['example.org']).why, 'blocked', 'a blocked parent domain');
  eq(c('https://evil.example.org:8443/a.zarr', ['evil.example.org']).host, 'evil.example.org:8443', 'host with port for the message');
  const g = c('https://Data.Example.org:8443/x/atlas.zarr/?q=1#f');
  ok(g.ok && g.host === 'data.example.org:8443' && g.url.href === 'https://data.example.org:8443/x/atlas.zarr/', 'a good address: host lower case, query and fragment dropped');
  ok(R.isPublicHost('s3.eu-central-1.amazonaws.com') && R.isPublicHost('xn--bcher-kva.de'), 'public names pass (punycode too)');
  await rejects(R.open('https://127.0.0.1/a.zarr', { fetch: () => ok(false, 'no request for a refused address') }), (e) => e.code === 'refused' && e.reason === 'address', 'open() refuses a private address itself');
}

// ================================================================ 2. parity with Python
const srv = await serveFixtures(FIX);
const mk = (o) => corsFetch({ server: srv.url, ...o });
const openFx = async (name, o = {}) => {
  const f = mk();
  const r = await R.open(`${H}/${name}.zarr`, { fetch: f, ...o });
  return { r, f };
};
const close = (a, b, tol) => a === b || (Number.isNaN(a) && b === null) || (b !== null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)));

async function parity(name, want) {
  const exp = JSON.parse(readFileSync(join(FIX, `${name}.expected.json`), 'utf8'));
  const { r, f } = await openFx(name);
  ok(r.ok, `${name}: opens`);
  const d = r.dataset;
  const s = d.summary;
  eq([s.nObs, s.nVars], [exp.n_obs, exp.n_vars], `${name}: cells × genes`);
  eq(s.x.kind, want.x, `${name}: X kind`);
  eq(s.genes, want.genes, `${name}: gene access`);
  eq(s.preview, want.preview, `${name}: preview flag`);
  eq(f.calls.length, s.format === 3 ? 1 : 2, `${name}: open is one request (v2: after zarr.json's 404)`);
  eq(s.embeddings.map((e) => e.key), Object.keys(exp.obsm).sort(), `${name}: embeddings`);
  eq(
    s.obs.map((c) => c.name),
    Object.keys(exp.obs),
    `${name}: columns in order`,
  );
  for (const [col, e] of Object.entries(exp.obs)) {
    const v = await d.column(col);
    if (e.kind === 'category') {
      ok(v.kind === 'category', `${name}/${col}: category`);
      eq(v.categories, e.categories, `${name}/${col}: categories`);
      eq(Array.from(v.codes), e.codes, `${name}/${col}: codes`);
    } else if (e.kind === 'bool') {
      ok(v.kind === 'category' && v.categories.join() === 'False,True', `${name}/${col}: bool as False / True`);
      eq(Array.from(v.codes, (c) => (c < 0 ? null : c === 1)), e.values, `${name}/${col}: bool values`);
    } else if (e.kind === 'number') {
      ok(v.kind === 'number', `${name}/${col}: number`);
      ok(
        e.values.every((x, i) => close(v.values[i], x, 1e-6)),
        `${name}/${col}: values`,
      );
    } else {
      ok(v.kind === 'category', `${name}/${col}: strings as categories`);
      eq(Array.from(v.codes, (c) => (c < 0 ? null : v.categories[c])), e.values, `${name}/${col}: string values`);
    }
  }
  for (const [k, e] of Object.entries(exp.obsm)) {
    const em = await d.embedding(k, [0, 1]);
    ok(e.dim0.every((x, i) => em.x[i] === Math.fround(x)) && e.dim1.every((x, i) => em.y[i] === Math.fround(x)), `${name}/obsm/${k}: components 1, 2 exact`);
    if (e.dim2) {
      // a 3D basis: three components in one read, in any order
      const e3 = await d.embedding(k, [0, 1, 2]);
      ok([e.dim0, e.dim1, e.dim2].every((col, c) => col.every((x, i) => [e3.x, e3.y, e3.z][c][i] === Math.fround(x))), `${name}/obsm/${k}: components 1, 2, 3 exact`);
      const r3 = await d.embedding(k, [2, 0, 1]);
      ok(r3.x.every((x, i) => x === e3.z[i]) && r3.y.every((x, i) => x === e3.x[i]) && r3.z.every((x, i) => x === e3.y[i]), `${name}/obsm/${k}: three components in any order`);
    }
  }
  if (exp.obsm.X_pca) {
    const p3 = await d.embedding('X_pca', [0, 1, 19]);
    ok(p3.z.length === s.nObs && p3.x.every((x, i) => x === Math.fround(exp.obsm.X_pca.dim0[i])), `${name}: components far apart, a read each`);
    await d.embedding('X_pca', [0, 1, 20]).then(() => ok(false, 'component 21 of 20'), (e) => ok(e.code === 'missing', `${name}: a component past the basis refused`));
  }
  if (exp.obsm.X_pca) {
    const a = await d.embedding('X_pca', [3, 1]);
    const b = await d.embedding('X_pca', [1, 3]);
    ok(a.x.every((x, i) => x === b.y[i]) && a.y.every((x, i) => x === b.x[i]), `${name}: components in either order`);
  }
  eq(await d.varNames(), exp.var_names, `${name}: var names`);
  for (const [g, vals] of Object.entries(exp.genes)) {
    if (s.genes === 'none') continue;
    const j = await d.findGene(g);
    const v = await d.gene(j);
    ok(
      vals.every((x, i) => close(v[i], x, 1e-6)),
      `${name}: gene ${g} equals Python`,
    );
  }
  if (s.symbolColumns.length) {
    eq(await d.findGene('SYM7'), 7, `${name}: a unique symbol finds its gene`);
    eq(await d.findGene('DUP'), null, `${name}: a symbol two genes share finds none`);
    eq(await d.findGene('gene3'), 3, `${name}: the ID first`);
  }
  eq(await d.findGene('nope'), null, `${name}: an unknown gene`);
  return d;
}

await parity('small-csc', { x: 'csc', genes: 'gene-major', preview: { x: 'csc' } });
const none = await parity('small-none', { x: 'none', genes: 'none', preview: { x: 'none' } });
await rejects(none.gene(0), (e) => e.code === 'refused' && e.reason === 'gene-cap', 'labels-only: no gene reads');
await parity('small-both', { x: 'csr', genes: 'gene-major', preview: null });
await parity('small-plain', { x: 'csr', genes: 'cell-ordered', preview: null });
await parity('small-plain-v2', { x: 'csr', genes: 'cell-ordered', preview: null });
await parity('small-dense', { x: 'dense', genes: 'cell-ordered', preview: null });
await parity('small-3d', { x: 'csc', genes: 'gene-major', preview: { x: 'csc' } });
const noemb = await parity('small-noemb', { x: 'csc', genes: 'gene-major', preview: { x: 'csc' } });
eq(noemb.summary.embeddings, [], 'no obsm: no embeddings');

// a gene read of a csc preview is a few small range requests
{
  const { r, f } = await openFx('small-csc');
  const d = r.dataset;
  d.newView();
  await d.gene(7);
  const st = d.viewStats();
  ok(st.requests <= 7 && st.bytes < 40_000, `one gene of a csc preview: ${st.requests} requests, ${st.bytes} bytes`);
  ok(f.calls.slice(1).every((c) => /^bytes=/.test(c.init.headers?.Range ?? '')), 'every chunk read is a Range request');
}

// ================================================================ 3. requests
{
  const { r, f } = await openFx('small-both');
  await r.dataset.column('cell_type');
  await r.dataset.gene(1);
  for (const c of f.calls) {
    ok(c.init.credentials === 'omit' && c.init.referrerPolicy === 'no-referrer' && c.init.cache === 'no-cache' && c.init.redirect === 'error' && c.init.mode === 'cors', `request options of ${c.url}`);
    const h = Object.keys(c.init.headers ?? {}).map((k) => k.toLowerCase());
    ok(h.every((k) => k === 'range'), `no header but Range: ${c.url}`);
  }
  ok(srv.log.every((e) => !e.headers.cookie && !e.headers.authorization && !e.headers.referer), 'the host never sees a cookie, an authorization or a referrer');
}
// a host that ignores Range: whole objects, sliced
srv.set({ ranges: false });
await parity('small-csc', { x: 'csc', genes: 'gene-major', preview: { x: 'csc' } });
srv.set({ ranges: true });
// a preflight that refuses Range: the shard index comes from HEAD + a plain range
srv.set({ cors: 'simple' });
{
  const { r, f } = await openFx('small-csc');
  const v = await r.dataset.gene(7);
  ok(v.length === 2000, 'genes read without suffix ranges');
  ok(f.log.some((l) => l[2] === 'preflight') && f.calls.some((c) => c.init.method === 'HEAD'), 'suffix range refused by the preflight, then HEAD');
  ok(f.calls.every((c) => !c.init.headers?.Range || /^bytes=\d+-\d+$/.test(c.init.headers.Range) || /^bytes=-\d+$/.test(c.init.headers.Range)), 'ranges are well formed');
}
// no CORS at all: unreachable (the browser can't tell why)
srv.set({ cors: 'none' });
await rejects(openFx('small-csc'), (e) => e.code === 'unreachable', 'no CORS: unreachable');
srv.set({ cors: 'all' });
// statuses
srv.set({ status: 503 });
await rejects(openFx('small-csc'), (e) => e.code === 'http' && e.status === 503, 'HTTP 503');
srv.set({ status: 0 });
eq((await openFx('missing-store')).r, { ok: false, why: 'not-zarr' }, 'nothing at the address: not-zarr (zarr.json, .zmetadata, .zgroup all 404)');
ok(srv.log.slice(-3).map((e) => e.path.split('/').pop()).join() === 'zarr.json,.zmetadata,.zgroup', 'the v2 keys after a 404 on zarr.json');
// a timeout
srv.set({ hang: true });
await rejects(openFx('small-csc', { limits: { timeoutMs: 300 } }), (e) => e.code === 'timeout', 'no answer: timeout');
srv.set({ hang: false });
// response caps: announced, and streamed without a length
{
  await rejects(openFx('small-csc', { limits: { maxMetadataBytes: 2000 } }), (e) => e.code === 'refused' && e.reason === 'request-bytes', 'metadata over its cap (Content-Length)');
  srv.set({ chunked: true });
  await rejects(openFx('small-csc', { limits: { maxMetadataBytes: 2000 } }), (e) => e.code === 'refused' && e.reason === 'request-bytes', 'metadata over its cap (streamed)');
  srv.set({ chunked: false });
}

// ================================================================ 4. the malicious set and the caps
{
  // the cell cap
  const { r } = await openFx('small-csc', { limits: { maxCells: 1000 } });
  ok(r.ok && r.dataset.summary.tooLarge && r.dataset.summary.obs.length === 0, 'over the cell cap: too large, nothing else read');
  const huge = (await openFx('evil-huge-shape')).r;
  ok(huge.ok && huge.dataset.summary.tooLarge && huge.dataset.summary.nObs === 1e9, 'a declared 10^9 cells: too large');
  // a 10^9-element chunk: the column is refused at open, never requested
  const big = (await openFx('evil-big-array')).r.dataset;
  ok(!big.summary.obs.some((c) => c.name === 'total_counts') && big.summary.refused.some((x) => x.path === 'obs/total_counts'), 'a huge chunk: the column is left out');
  // codecs off the allowlist
  const codec = (await openFx('evil-codec')).r.dataset;
  ok(!codec.summary.embeddings.some((e) => e.key === 'X_umap') && !codec.summary.obs.some((c) => c.name === 'pseudotime'), 'pickle codec: the embedding and the column are left out');
  ok(codec.summary.refused.some((x) => /pickle/.test(x.reason)), 'the refusal names the codec');
  const v2 = (await openFx('evil-codec-v2')).r.dataset;
  ok(v2.summary.refused.some((x) => /pickle/.test(x.reason)), 'v2 object column with pickle: refused');
  eq(R.CODECS_V3, ['bytes', 'vlen-utf8', 'zstd', 'gzip', 'crc32c', 'blosc', 'sharding_indexed'], 'the v3 codec allowlist');
  eq(R.COMPRESSORS_V2, ['zstd', 'gzip', 'zlib', 'blosc'], 'the v2 compressor allowlist');
  // decompression bombs
  const bomb = (await openFx('evil-bomb')).r.dataset;
  const before = process.memoryUsage().arrayBuffers;
  await rejects(bomb.embedding('X_umap'), (e) => e.code === 'refused' && e.reason === 'decoded-bytes', 'a 256 MB zstd frame in a 16 KB chunk: refused');
  ok(process.memoryUsage().arrayBuffers - before < 50_000_000, 'the bomb is never allocated');
  const nosize = (await openFx('evil-bomb-nosize')).r.dataset;
  await rejects(nosize.column('total_counts'), (e) => e.code === 'refused' && e.reason === 'decoded-bytes', 'a zstd frame without a content size: refused');
  // HTML in names: plain strings (the embed renders them as text; test-embed checks that)
  const html = (await openFx('evil-html')).r.dataset;
  const ct = await html.column('cell_type');
  ok(ct.categories.includes('<img src=x onerror="alert(1)">') && ct.categories.includes('</script><script>alert(2)</script>'), 'category names come back as written');
  ok(html.summary.obs.some((c) => c.name.startsWith('<i onmouseover')), 'a column name with HTML is listed as written');
  // not AnnData
  eq((await openFx('not-anndata')).r, { ok: false, why: 'not-anndata' }, 'a Zarr store without AnnData attributes');
  // the view's byte budget
  const { r: rb } = await openFx('small-csc', { limits: { maxViewBytes: 3000 } });
  rb.dataset.newView();
  await rejects(
    Promise.all(['cell_type', 'sample', 'leiden', 'total_counts', 'pseudotime', 'n_genes_by_counts'].map((c) => rb.dataset.column(c)).concat(rb.dataset.embedding('X_pca'))),
    (e) => e.code === 'refused' && e.reason === 'view-bytes',
    'over the view budget',
  );
  rb.dataset.newView();
  ok((await rb.dataset.column('sample')).categories.length === 4, 'a new view has a new budget');
  // categories cap
  const { r: rc } = await openFx('small-csc', { limits: { maxCategories: 5 } });
  ok(!rc.dataset.summary.obs.some((c) => c.name === 'cell_type') && rc.dataset.summary.obs.some((c) => c.name === 'sample'), 'a categorical over the categories cap is left out');
  await rejects(rc.dataset.column('note'), (e) => e.code === 'refused' && e.reason === 'categories', 'strings over the categories cap: refused when read');
  // the gene cap of a store by cell
  const { r: rg } = await openFx('small-plain', { limits: { maxCellOrderedGeneBytes: 1000 } });
  eq(rg.dataset.summary.genes, 'over-cap', 'CSR over the gene cap');
  await rejects(rg.dataset.gene(0), (e) => e.code === 'refused' && e.reason === 'gene-cap', 'no gene read over the cap');
  const { r: rd } = await openFx('small-dense', { limits: { maxCellOrderedGeneBytes: 1000 } });
  eq(rd.dataset.summary.genes, 'over-cap', 'dense X over the gene cap');
  // a chunk over the request cap (a shard run is split, a single chunk refused)
  const { r: rr } = await openFx('small-csc', { limits: { maxRequestBytes: 100 } });
  await rejects(rr.dataset.embedding('X_pca'), (e) => e.code === 'refused' && e.reason === 'request-bytes', 'a chunk over the request cap');
}

await srv.close();
console.log(`test-anndata-zarr: ${n} checks passed`);
