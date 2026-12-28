// Measurements for the embed's caps and timeouts (SPEC.md §5; confirmed by the user on 2026-12-27): time to the first
// plot's data, bytes and requests, CPU for fetching and decoding, memory, and the compute before drawing (encode, the
// hover grid, a 1D model), on synthetic stores of 20k, 100k and 500k cells (scripts/gen-zarr-fixtures.py --sizes-only), served locally with
// and without a throttled link. The gene plots (Box, Trend, Dot plot of 12 genes): their reads (bytes, requests,
// time per link) and their compute (src/embed/genes.ts and the app's drawing models). Node only: the canvas drawing
// itself is not measured here.
//
//   node scripts/measure-embed.mjs [FIXTURES_DIR] [--sizes 20000,100000,500000] [--profiles local,fast,4g,slow] [--json OUT]
//                                  [--only first|genes]
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { corsFetch } from './cors-fetch.mjs';
import { serveFixtures } from './zarr-fixture-server.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: args, positionals } = parseArgs({ allowPositionals: true, options: { sizes: { type: 'string', default: '20000,100000,500000' }, profiles: { type: 'string', default: 'local,fast,4g,slow' }, json: { type: 'string' }, only: { type: 'string' } } });
const FIX = resolve(positionals[0] ?? '/tmp/claude-1001/zarr-fixtures');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'measure-embed-'));
await build({ configFile: false, root, logLevel: 'warn', publicDir: false, build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/measure-embed.entry.ts'), formats: ['es'], fileName: 'm' } } });
const M = await import(pathToFileURL(join(out, 'm.js')).href);

/** link profiles: bandwidth (bytes/s) and latency per request (ms) */
const PROFILES = { local: [0, 0], fast: [6_250_000, 20], '4g': [1_500_000, 60], slow: [200_000, 150] };
const srv = await serveFixtures(FIX);
const H = 'https://data.example.org';
const ms = (t) => Math.round(t);
const mb = (b) => +(b / 1e6).toFixed(2);
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const rows = [];

async function firstPlot(name, color) {
  const f = corsFetch({ server: srv.url });
  const t0 = performance.now();
  const r = await M.open(`${H}/${name}.zarr`, { fetch: f });
  const tOpen = performance.now() - t0;
  const d = r.dataset;
  const openBytes = d.totals.bytes;
  d.newView();
  const cpu0 = process.cpuUsage();
  const [emb, col] = await Promise.all([d.embedding('X_umap'), d.column(color)]);
  const cpu = process.cpuUsage(cpu0);
  const tPlot = performance.now() - t0;
  const v = d.viewStats();
  return { d, emb, col, tOpen, tPlot, openBytes, viewBytes: v.bytes, requests: v.requests + 1, cpuMs: (cpu.user + cpu.system) / 1000 };
}

/** The gene plots on `name`, as the embed reads them after the first plot (a new view each, the columns cached): the
 *  view's bytes and requests, the time to the plot's data, and the compute (genes.ts, then the app's drawing model). */
async function genePlots(name, d) {
  const pal = Array.from({ length: 20 }, () => '#000000');
  const [ct, sample, pt] = await Promise.all([d.column('cell_type'), d.column('sample'), d.column('pseudotime')]);
  const cats = (c) => ({ codes: c.codes, categories: c.categories });
  const out = {};
  const view = async (k, read, compute) => {
    d.newView();
    const t0 = performance.now();
    const data = await read();
    const tRead = performance.now() - t0;
    const v = d.viewStats();
    const t1 = performance.now();
    compute(data);
    out[k] = { readMs: ms(tRead), viewKB: Math.round(v.bytes / 1000), requests: v.requests, computeMs: ms(performance.now() - t1) };
  };
  const nv = d.summary.nVars;
  await view('box', () => d.gene(11 % nv), (g) => M.catModel(M.byGroup(g, cats(ct), null, { gene: 'g', groupby: 'cell_type', layer: 'X' }), pal));
  await view('boxSplit', () => d.gene(12 % nv), (g) => M.catModel(M.byGroup(g, cats(ct), cats(sample), { gene: 'g', groupby: 'cell_type', split_by: 'sample', layer: 'X' }), pal));
  await view('trend', () => d.gene(13 % nv), (g) => M.numModel(M.trend(g, pt.values, { gene: 'g', xKey: 'pseudotime', layer: 'X', fit: 'loess' }), false));
  await view('dots12', () => Promise.all(Array.from({ length: 12 }, (_, i) => d.gene((100 + i) % nv))), (gs) => M.dotMatrix(M.groupSummary(gs.map((values, i) => ({ name: `g${i}`, values })), cats(ct), 'cell_type', 'X')));
  return out;
}

for (const n of args.sizes.split(',').map(Number)) {
  const csc = `size-${n}-csc`;
  const plain = `size-${n}-plain`;
  if (!existsSync(join(FIX, csc + '.zarr'))) {
    console.log(`skip ${n}: no ${csc}.zarr (gen-zarr-fixtures.py --sizes-only)`);
    continue;
  }
  if (args.only !== 'first') {
    for (const prof of args.profiles.split(',')) {
      const [bps, lat] = PROFILES[prof];
      srv.set({ bytesPerSec: bps, latencyMs: lat });
      const r = await firstPlot(csc, 'cell_type');
      const row = { cells: n, profile: prof, genePlots: await genePlots(csc, r.d) };
      // a store by cell under the gene cap: X once, then a scan per gene
      if (prof === 'local' || prof === 'fast') {
        const p = await M.open(`${H}/${plain}.zarr`, { fetch: corsFetch({ server: srv.url }) });
        if (p.dataset.summary.genes === 'cell-ordered') row.genePlotsCsr = await genePlots(plain, p.dataset);
      }
      rows.push(row);
      console.log(JSON.stringify(row));
    }
    srv.set({ bytesPerSec: 0, latencyMs: 0 });
    // memory of a 12-gene dot plot's reads
    global.gc?.();
    const m0 = process.memoryUsage();
    const r = await firstPlot(csc, 'cell_type');
    r.d.newView();
    const gs = await Promise.all(Array.from({ length: 12 }, (_, i) => r.d.gene(200 + i)));
    const m1 = process.memoryUsage();
    const mrow = { cells: n, dots12Memory: { arrayBuffersMB: mb(m1.arrayBuffers - m0.arrayBuffers), genes: gs.length } };
    rows.push(mrow);
    console.log(JSON.stringify(mrow));
  }
  if (args.only === 'genes') continue;
  for (const prof of args.profiles.split(',')) {
    const [bps, lat] = PROFILES[prof];
    srv.set({ bytesPerSec: bps, latencyMs: lat });
    const reps = prof === 'local' ? 5 : 1;
    const runs = [];
    for (let k = 0; k < reps; k++) runs.push(await firstPlot(csc, 'cell_type'));
    const r = runs[0];
    const row = { cells: n, profile: prof, openMs: ms(med(runs.map((x) => x.tOpen))), firstPlotMs: ms(med(runs.map((x) => x.tPlot))), metadataMB: mb(r.openBytes), viewMB: mb(r.viewBytes), requests: r.requests, cpuMs: ms(med(runs.map((x) => x.cpuMs))) };
    // one gene, gene-major preview
    let t = performance.now();
    r.d.newView();
    await r.d.gene(7);
    row.geneCscMs = ms(performance.now() - t);
    row.geneCscKB = Math.round(r.d.viewStats().bytes / 1000);
    row.geneCscRequests = r.d.viewStats().requests;
    // a numeric column (color) and the same gene again from cache-free reader state of a new dataset: second gene
    t = performance.now();
    r.d.newView();
    await r.d.gene(1234 % r.d.summary.nVars);
    row.gene2CscMs = ms(performance.now() - t);
    // a store by cell (CSR): first gene reads all of X, when under the gene cap
    const p = await M.open(`${H}/${plain}.zarr`, { fetch: corsFetch({ server: srv.url }) });
    const pd = p.dataset;
    row.csrXMB = mb(pd.summary.x.cellOrderedBytes);
    row.csrAccess = pd.summary.genes;
    if (pd.summary.genes === 'cell-ordered' && (prof !== 'slow' || n <= 20000)) {
      pd.newView();
      t = performance.now();
      await pd.gene(7);
      row.geneCsrFirstMs = ms(performance.now() - t);
      row.geneCsrMB = mb(pd.viewStats().bytes);
      t = performance.now();
      await pd.gene(8);
      row.geneCsrNextMs = ms(performance.now() - t);
    }
    rows.push(row);
    console.log(JSON.stringify(row));
  }
  // memory and compute (local)
  srv.set({ bytesPerSec: 0, latencyMs: 0 });
  global.gc?.();
  const m0 = process.memoryUsage();
  const r = await firstPlot(csc, 'cell_type');
  const g = await r.d.gene(7);
  const m1 = process.memoryUsage();
  const color = M.toPlotColor(r.col, 'cell_type');
  let t = performance.now();
  for (let k = 0; k < 3; k++) M.encode(n, color, { highlight: [], colorscale: 'viridis', emphasize: true, gene: false });
  const encodeCatMs = (performance.now() - t) / 3;
  const gc = M.numberColor(g, 'gene7', true);
  t = performance.now();
  for (let k = 0; k < 3; k++) M.encode(n, gc, { highlight: [], colorscale: 'Oryel', emphasize: true, gene: true });
  const encodeGeneMs = (performance.now() - t) / 3;
  t = performance.now();
  M.buildGrid(r.emb.x, r.emb.y, M.finiteRange(r.emb.x), M.finiteRange(r.emb.y));
  const gridMs = performance.now() - t;
  const tc = await r.d.column('total_counts');
  t = performance.now();
  M.distModel({ values: tc.values, scale: 'linear', group: { codes: r.col.codes, categories: r.col.categories } });
  const violinModelMs = performance.now() - t;
  const mrow = { cells: n, memory: { arrayBuffersMB: mb(m1.arrayBuffers - m0.arrayBuffers), rssMB: mb(m1.rss - m0.rss), heapMB: mb(m1.heapUsed - m0.heapUsed) }, compute: { encodeCatMs: ms(encodeCatMs), encodeGeneMs: ms(encodeGeneMs), gridMs: ms(gridMs), violinModelMs: ms(violinModelMs) } };
  rows.push(mrow);
  console.log(JSON.stringify(mrow));
}
await srv.close();
if (args.json) writeFileSync(args.json, JSON.stringify(rows, null, 1));
