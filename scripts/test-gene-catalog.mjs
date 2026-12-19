// Hosted gene tables' catalog (src/lib/geneCatalog.ts; docs/contracts/gene-info.md §3), in node: parsing (malformed
// entries dropped, relative urls, the inventory's alias shape), the overlap (ids, id_sample, Bloom filter; versions
// stripped), ranking and the 50% cutoff, the row text, and the download from a local 127.0.0.1 server (progress, sha256:
// a mismatch rejected, the right one accepted). No catalog configured: no entries, nothing fetched. All ids made up.
//
//   node scripts/test-gene-catalog.mjs
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-catalog-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/geneCatalog.ts'), formats: ['es'], fileName: 'catalog' } },
});
const C = await import(pathToFileURL(join(out, 'catalog.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};
const ok = (c, what) => eq(!!c, true, what);
const rejects = async (p, re, what) => {
  n++;
  try {
    await p;
  } catch (e) {
    if (!re.test(String(e?.message ?? e))) throw new Error(`FAILED: ${what}: wrong error ${e?.message}`);
    console.log(`ok ${what}`);
    return;
  }
  throw new Error(`FAILED: ${what}: no error`);
};

// ---------------------------------------------------------------- synthetic data
const ids = Array.from({ length: 400 }, (_, i) => `SYNA_${String(100000 + i * 3).padStart(6, '0')}`);
const tsv = `gene_id\tname\tdescription\n${ids.map((id, i) => `${id}\tsyn${i}\tmade-up protein ${i}`).join('\n')}\n`;
const table = Buffer.from(tsv);
const sha = createHash('sha256').update(table).digest('hex');
const ZERO = '0'.repeat(64);
const base = { source: 'SynDB', release: '7', genome: 'SYN1', organism: 'Synthetica exempli', n_genes: 400, size: table.length, license: 'CC BY 4.0', citation: 'SynDB release 7 (made up)' };

// ---------------------------------------------------------------- parse
{
  const raw = [
    { ...base, id: 'full', url: 'tables/syn1.tsv', sha256: sha, ids },
    { ...base, id: 'sample', release: 8, url: 'https://example.test/x.tsv', sha256: sha.toUpperCase(), id_sample: ids.slice(0, 50) },
    { ...base, id: 'nobits', url: 'x.tsv', sha256: sha }, // no overlap data
    { ...base, id: 'badsha', url: 'x.tsv', sha256: 'abc', ids },
    { ...base, id: 'nogenes', n_genes: 'many', url: 'x.tsv', sha256: sha, ids },
    { ...base, id: 'badbloom', url: 'x.tsv', sha256: sha, bloom: { m: 1024, k: 3, bits: 'AAAA' } }, // too few bits
    { ...base, id: 'full', url: 'again.tsv', sha256: sha, ids }, // repeated id
    'junk',
    null,
  ];
  const es = C.parseCatalog(raw, 'http://127.0.0.1:9/cat/catalog.json');
  eq(es.map((e) => e.id), ['full', 'sample'], 'malformed and repeated entries dropped');
  eq(es[0].url, 'http://127.0.0.1:9/cat/tables/syn1.tsv', 'a relative url resolves against the catalog');
  eq([es[1].release, es[1].sha256], ['8', sha], 'a number release as text; sha256 lowercased');
  eq(es[0].file, 'syn1.tsv', 'saved under the url file name');
  eq(C.parseCatalog({ entries: [raw[0]] }, 'http://127.0.0.1:9/').length, 1, '{entries: [...]} accepted');
  eq(C.parseCatalog({ nope: 1 }), [], 'anything else: no entries');

  // the research inventory's shape (docs/research/gene-table-inventory.md §5) as aliases
  const inv = C.parseCatalog(
    [
      {
        source: 'synbase',
        source_release: 'synbase-12',
        genome: { accession: 'GCF_000000000.1', name: 'SYN2' },
        organism: { scientific_name: 'Synthetica alterum', taxid: 0, common_name: 'none' },
        gene_count: 300,
        files: [
          { format: 'parquet', url: 'syn2.parquet', size_bytes: 10, sha256: ZERO },
          { format: 'tsv.gz', url: 'syn2.tsv.gz', size_bytes: 2048, sha256: sha },
        ],
        licence: { text: 'CC0 1.0', url: 'https://example.test/terms', attribution: 'Synbase (made up)' },
        id_sample: ids.slice(0, 10),
      },
    ],
    'http://127.0.0.1:9/',
  );
  eq(
    inv.map((e) => [e.id, e.release, e.genome, e.organism, e.n_genes, e.size, e.license, e.citation, e.url, e.file, e.sha256 === sha]),
    [['synbase-synbase-12-SYN2', 'synbase-12', 'SYN2', 'Synthetica alterum', 300, 2048, 'CC0 1.0', 'Synbase (made up)', 'http://127.0.0.1:9/syn2.tsv.gz', 'syn2.tsv.gz', true]],
    'inventory shape: gene_count, source_release, licence object, organism/genome objects, the tsv.gz of files[]',
  );
}

// ---------------------------------------------------------------- overlap and ranking
{
  const url = 'http://127.0.0.1:9/t.tsv';
  const e = (id, extra) => C.parseEntry({ ...base, id, url, sha256: sha, ...extra });
  const versioned = ids.map((id) => `${id}.2`);
  eq(C.overlap(e('a', { ids }), ids), 1, 'ids: every gene');
  eq(C.overlap(e('a', { ids }), versioned), 1, 'versions (".2") stripped: every gene');
  eq(C.overlap(e('a', { ids: ids.slice(0, 300) }), ids), 0.75, 'ids: 300 of 400');
  const bloom = C.bloomBuild(ids.slice(0, 200), 8192, 5);
  const ov = C.overlap(e('b', { bloom }), ids);
  ok(ov >= 0.5 && ov < 0.53, `bloom: about half (${ov})`);
  eq(C.overlap(e('b', { bloom }), ids.slice(0, 200).map((id) => `${id}.11`)), 1, 'bloom: versions stripped');
  const t = C.bloomTest(bloom);
  ok(t(ids[0]) && t(ids[199]), 'bloom: members test true');
  eq(C.overlap(e('c', { id_sample: ids.filter((_, i) => i % 8 === 0) }), ids), 1, 'id_sample: all found, scaled by n_genes');
  eq(C.overlap(e('c', { n_genes: 800, id_sample: [...ids.slice(0, 25), ...Array.from({ length: 25 }, (_, i) => `SYNZ_${i}`)] }), ids), 1, 'id_sample: half of a 800-gene table found covers 400');
  eq(C.overlap(e('c', { n_genes: 400, id_sample: [...ids.slice(0, 20), ...Array.from({ length: 30 }, (_, i) => `SYNZ_${i}`)] }), ids), 0.4, 'id_sample: 40% found');
  eq(C.overlap(e('a', { ids }), []), 0, 'no genes: 0');

  const es = [e('half', { ids: ids.slice(0, 200) }), e('low', { ids: ids.slice(0, 199) }), e('most', { ids: ids.slice(0, 388) }), e('all', { ids })];
  const r = C.rankCatalog(es, ids);
  eq(r.map((m) => [m.entry.id, m.share]), [['all', 1], ['most', 0.97], ['half', 0.5]], 'ranked by overlap; under 50% not listed');
  eq(C.rowTitle(r[0].entry), 'SynDB 7 · SYN1', 'row: "source release · genome"');
  const big = { ...r[1], entry: { ...r[1].entry, n_genes: 8322, size: 1_200_000 } };
  eq(C.rowLine(big), '8,322 genes · 97% match · 1.2\u00a0MB · CC BY 4.0', 'muted line: genes · match · size · license');
  eq(C.sharePct(0.999), '99%', 'match floored (100% only when all match)');
}

// ---------------------------------------------------------------- fetch and download (local server)
const served = { catalog: 0, table: 0 };
const srv = createServer((req, res) => {
  if (req.url === '/cat/catalog.json') {
    served.catalog++;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify([
      { ...base, id: 'good', url: 'syn1.tsv', sha256: sha, ids },
      { ...base, id: 'bad', url: 'syn1.tsv', sha256: ZERO, ids },
      { ...base, id: 'gone', url: 'missing.tsv', sha256: sha, ids },
    ]));
  } else if (req.url === '/cat/syn1.tsv') {
    served.table++;
    res.writeHead(200, { 'content-type': 'text/tab-separated-values', 'content-length': String(table.length) });
    // two chunks: progress twice
    res.write(table.subarray(0, 1000));
    setTimeout(() => res.end(table.subarray(1000)), 10);
  } else {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${srv.address().port}`;
try {
  eq(C.geneCatalogUrl(), '', 'no catalog configured by default');
  eq(await C.fetchCatalog(), [], 'none configured: no entries');
  eq(served.catalog, 0, 'none configured: nothing fetched');

  C.setGeneCatalogUrl(`${origin}/cat/catalog.json`);
  const es = await C.fetchCatalog();
  eq(es.map((e) => e.id), ['good', 'bad', 'gone'], 'the catalog fetched and parsed');
  eq(served.table, 0, 'reading the catalog downloads no table');

  const prog = [];
  const bytes = await C.downloadTable(es[0], (d, t) => prog.push([d, t]));
  eq([bytes.length, createHash('sha256').update(bytes).digest('hex')], [table.length, sha], 'the right sha256: the bytes');
  ok(prog.length >= 2 && prog.at(-1)[0] === table.length && prog.every(([, t]) => t === table.length), 'progress as bytes arrive, of the total');
  await rejects(C.downloadTable(es[1]), /checksum mismatch/, 'a sha256 mismatch rejected');
  await rejects(C.downloadTable(es[2]), /HTTP 404/, 'a missing table: HTTP 404');

  C.setGeneCatalogUrl(`${origin}/nope.json`);
  await rejects(C.fetchCatalog(), /HTTP 404/, 'a missing catalog: HTTP 404');
  C.setGeneCatalogUrl('');
} finally {
  srv.close();
}

console.log(`\n${n} checks passed`);
