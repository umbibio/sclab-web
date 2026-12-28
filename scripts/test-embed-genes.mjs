// The embed's gene plots (src/embed/genes.ts: Box, Trend, Dot plot) against sclab, as the app computes them
// (src/py/sclab_web/rpc.py genes.by_group, genes.trend, result.dotplot over sclab.tools expression_by_group,
// expression_trend, group_summary). The store and sclab's numbers: scripts/gen-genes-parity.py (synthetic, made with
// .venv-kernel's Python when missing or older than the generator). The store is read as the embed reads it (the
// reader through the local fixture server, a view's budget), then each case is computed in JS and compared:
// statistics within 1e-9 (relative, or absolute near 0), densities within 1e-6 of the largest, the LOESS and its band
// within 1e-7 of the y range.
//
//   node scripts/test-embed-genes.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { corsFetch } from './cors-fetch.mjs';
import { serveFixtures } from './zarr-fixture-server.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = resolve(process.env.SCLAB_FIXTURES ?? '/tmp/claude-1001/zarr-fixtures');
const gen = join(root, 'scripts/gen-genes-parity.py');
const expPath = join(FIX, 'genes-parity.expected.json');
if (!existsSync(expPath) || statSync(expPath).mtimeMs < statSync(gen).mtimeMs) {
  const py = join(root, '.venv-kernel/bin/python');
  if (!existsSync(py)) {
    console.error(`no ${expPath} and no ${py}: run npm run kernel:env`);
    process.exit(1);
  }
  console.log('making the gene parity store with sclab');
  execFileSync(py, ['-I', gen, '--out', FIX], { stdio: ['ignore', 'ignore', 'inherit'] });
}
const want = JSON.parse(readFileSync(expPath, 'utf8'));

const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'test-embed-genes-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  ssr: { noExternal: true },
  build: { outDir: tmp, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/test-embed-genes.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'g.js' } } },
});
const G = await import(pathToFileURL(join(tmp, 'g.js')).href);

let n = 0;
let worst = { stat: 0, dens: 0, fit: 0 };
const fail = (what, got, exp) => {
  throw new Error(`FAILED: ${what}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(exp)}`);
};
const eq = (got, exp, what) => {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(exp)) fail(what, got, exp);
};
/** numbers equal within `rel` (relative; absolute under 1); null and NaN alike */
const close = (got, exp, what, rel = 1e-9, kind = 'stat') => {
  n++;
  const g = got == null || Number.isNaN(got) ? null : got;
  if (exp === null || g === null) return g === exp || fail(what, got, exp);
  const err = Math.abs(g - exp) / Math.max(1, Math.abs(exp));
  if (err > worst[kind]) worst[kind] = err;
  if (!(err <= rel)) fail(`${what} (error ${err.toExponential(2)})`, got, exp);
};
/** arrays within `tol` of their scale (the largest absolute value, at least 1e-300) */
const closeArr = (got, exp, what, tol, kind) => {
  n++;
  if (got.length !== exp.length) fail(`${what}: length`, got.length, exp.length);
  let scale = 0;
  for (const v of exp) if (v != null) scale = Math.max(scale, Math.abs(v));
  for (let i = 0; i < exp.length; i++) {
    const e = exp[i];
    const g = got[i] == null || Number.isNaN(got[i]) ? null : got[i];
    if (e === null || g === null) {
      if (e !== g) fail(`${what}[${i}]`, got[i], e);
      continue;
    }
    const err = Math.abs(g - e) / Math.max(scale, 1e-300);
    if (err > worst[kind]) worst[kind] = err;
    if (!(err <= tol)) fail(`${what}[${i}] (error ${err.toExponential(2)} of ${scale})`, g, e);
  }
};

// the store, as the embed reads it
const srv = await serveFixtures(FIX);
const H = 'https://data.example.org';
const o = await G.openDataset(`${H}/genes-parity.zarr`, 'data.example.org', { blocked: [], fetch: corsFetch({ server: srv.url }) });
if (!o.ok) throw new Error(`can't open the parity store: ${JSON.stringify(o.fail)}`);
const A = new G.Arrays(o.ds);
const names = await o.ds.varNames();
const gene = async (g) => {
  A.view();
  return A.gene(names.indexOf(g), null);
};
const cats = async (c) => {
  const col = await A.column(c);
  return { codes: col.codes, categories: col.categories };
};
const num = async (c) => (await A.column(c)).values;

// ---------------------------------------------------------------- numpy helpers
eq([G.npQuantile([1, 2, 3, 4], 0.25), G.npQuantile([1, 2, 3, 4], 0.5), G.npQuantile([1, 2, 3, 4], 0.95), G.npQuantile([7], 0.3)], [1.75, 2.5, 3.8499999999999996, 7], 'numpy quantile (linear)');
eq(Array.from(G.linspace(0, 1, 5)), [0, 0.25, 0.5, 0.75, 1], 'numpy linspace');

// ---------------------------------------------------------------- Box: genes.by_group
const STATS = ['n', 'n_expressing', 'pct_expressing', 'zero_fraction', 'mean', 'median', 'q1', 'q3', 'whisker_low', 'whisker_high', 'min', 'max', 'p5', 'p95'];
for (const w of want.by_group) {
  const tag = `by_group ${w.gene} by ${w.groupby}${w.split_by ? ` split ${w.split_by}` : ''}`;
  const t0 = performance.now();
  const v = await gene(w.gene);
  const r = G.byGroup(v, await cats(w.groupby), w.split_by ? await cats(w.split_by) : null, { gene: w.gene, groupby: w.groupby, split_by: w.split_by, layer: 'X' });
  const ms = performance.now() - t0;
  eq(r.categories, w.categories, `${tag}: categories`);
  eq(r.groups.map((g) => [g.group, g.cat, g.split ?? null, g.split_cat ?? null]), w.groups.map((g) => [g.group, g.cat, g.split ?? null, g.split_cat ?? null]), `${tag}: entries`);
  eq(r.splits, w.splits ?? null, `${tag}: splits`);
  eq([r.n, r.n_cells, r.n_dropped], [w.n, w.n_cells, w.n_cells - w.n], `${tag}: cells`);
  close(r.bandwidth, w.bandwidth, `${tag}: bandwidth`);
  closeArr(Array.from(r.grid), w.grid, `${tag}: grid`, 1e-7, 'stat');
  close(r.value_range[0], w.value_range[0], `${tag}: value range`);
  close(r.value_range[1], w.value_range[1], `${tag}: value range`);
  const ng = r.n_grid;
  w.groups.forEach((e, k) => {
    for (const s of STATS) close(r.groups[k][s], e[s], `${tag}: ${e.group}${e.split ? `/${e.split}` : ''} ${s}`);
    closeArr(Array.from(r.density.subarray(k * ng, (k + 1) * ng)), e.density, `${tag}: ${e.group} density`, 1e-6, 'dens');
  });
  if (ms > 2000) throw new Error(`${tag}: ${ms.toFixed(0)} ms`);
}
// the binned KDE ran (group A of g_dense: over 2^20 expressing cells x grid points)
ok(want.by_group[0].groups[0].n_expressing * 64 > 2 ** 20, 'the parity set reaches the binned KDE');

// ---------------------------------------------------------------- Trend: genes.trend
const BINS = ['left', 'right', 'center', 'n', 'mean', 'sd', 'sem', 'q1', 'median', 'q3', 'pct_expressing'];
for (const w of want.trend) {
  const tag = `trend ${w.gene} along ${w.x_key} (${w.binning}, ${w.fit_asked ?? 'no fit'})`;
  const t0 = performance.now();
  const v = await gene(w.gene);
  const r = G.trend(v, await num(w.x_key), { gene: w.gene, xKey: w.x_key, layer: 'X', bins: w.bins_n, binning: w.binning, fit: w.fit_asked, nPoints: 2000 });
  const ms = performance.now() - t0;
  eq([r.n, r.n_dropped], [w.n, w.n_dropped], `${tag}: cells`);
  for (const c of BINS) {
    eq(r.bins[c].length, w.bins[c].length, `${tag}: bins`);
    w.bins[c].forEach((e, i) => close(r.bins[c][i], e, `${tag}: bin ${i} ${c}`));
  }
  eq(!!r.fit, !!w.fit, `${tag}: a fit`);
  if (w.fit) {
    closeArr(r.fit.x, w.fit.x, `${tag}: fit x`, 1e-12, 'fit');
    let lo = Infinity;
    let hi = -Infinity;
    for (const y of w.fit.y) if (y != null) [lo, hi] = [Math.min(lo, y), Math.max(hi, y)];
    const scale = Math.max(hi - lo, 1e-9);
    for (const k of ['y', 'lo', 'hi'])
      w.fit[k].forEach((e, i) => {
        n++;
        const g = r.fit[k][i];
        if (e === null || g === null) return g === e || fail(`${tag}: fit ${k}[${i}]`, g, e);
        const err = Math.abs(g - e) / scale;
        worst.fit = Math.max(worst.fit, err);
        if (!(err <= 1e-7)) fail(`${tag}: fit ${k}[${i}] (error ${err.toExponential(2)})`, g, e);
      });
  }
  if (w.fit_asked && w.n < 50) eq(r.fit_note, 'Fit needs 50+ cells', `${tag}: the note under 50 cells`);
  // the sample: at most 2,000 cells, x and value of the same cell
  ok(r.points_x.length === Math.min(2000, w.n) && r.points_y.length === r.points_x.length, `${tag}: the sample`);
  if (ms > 3000) throw new Error(`${tag}: ${ms.toFixed(0)} ms`);
}

// ---------------------------------------------------------------- Dot plot: group_summary
for (const w of want.dots) {
  const tag = `dots ${w.genes.join(',')} by ${w.groupby}`;
  const list = [];
  for (const g of w.genes) list.push({ name: g, values: await gene(g) });
  const r = G.groupSummary(list, await cats(w.groupby), w.groupby, 'X');
  eq([r.genes, r.groups, r.n_cells], [w.genes, w.groups, w.n_cells], `${tag}: genes, groups, cells`);
  // float32 as the app's buffers
  w.mean.forEach((e, i) => close(r.mean[i], Math.fround(e), `${tag}: mean ${i}`, 1e-7));
  w.fraction.forEach((e, i) => close(r.fraction[i], Math.fround(e), `${tag}: fraction ${i}`, 1e-7));
}

// ---------------------------------------------------------------- the app's drawing models take the results
{
  const pal = Array.from({ length: 20 }, (_, i) => `#${String(i).padStart(6, '0')}`);
  const v = await gene('g_dense');
  const b = G.byGroup(v, await cats('grp'), await cats('cond'), { gene: 'g_dense', groupby: 'grp', split_by: 'cond', layer: 'X' });
  const m = G.catModel(b, pal);
  eq([m.units.length, m.nG, m.nS, m.split, m.splitColors], [8, 4, 2, 'cond', [pal[0], pal[1]]], 'Box: the Genes tab model (split colors by the palette, as in Pyodide)');
  const geo = G.geometry(m, 600, 400);
  const hit = G.hitAt(m, geo, geo.x0 + geo.gslot / 2, 100);
  eq(G.tipOf(m, hit, 'grp', 'cond', false)?.head.startsWith('grp A · cond'), true, 'Box: the tooltip head');
  const t = G.trend(await gene('g_trend'), await num('xt'), { gene: 'g_trend', xKey: 'xt', layer: 'X', fit: 'loess' });
  const nm = G.numModel(t, false);
  eq([nm.bins.length, nm.fit.length, nm.xs.length], [20, 100, 2000], 'Trend: the Genes tab model (20 bins, the LOESS on 100 points, 2,000 cells)');
  const d = G.groupSummary([{ name: 'g_dense', values: v }], await cats('grp'), 'grp', 'X');
  const M = G.dotMatrix(d);
  eq([M.unit, M.vmin, M.vmax > 0], ['Mean expression', 0, true], 'Dot plot: the app\'s matrix');
}

// ---------------------------------------------------------------- bounds
{
  // the keyed sort of float32 x (negatives, -0 and 0, ties, NaN) orders as a comparison sort does
  const m = 5000;
  const x = new Float32Array(m);
  const y = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    x[i] = i % 11 === 0 ? NaN : i % 7 === 0 ? (i % 2 ? -0 : 0) : Math.round(Math.sin(i) * 40) / 8 - 1;
    y[i] = (i * 31) % 17;
  }
  const a = G.trend(y, x, { gene: 'g', xKey: 'x', layer: 'X', fit: 'loess', nPoints: 0 });
  const b = G.trend(y, Array.from(x), { gene: 'g', xKey: 'x', layer: 'X', fit: 'loess', nPoints: 0 });
  eq([a.bins, a.fit, a.n], [b.bins, b.fit, b.n], 'the keyed sort of float32 x: the same as a comparison sort');
}
{
  // LOESS cost: the grid and the sigma cells, each a window of ceil(0.3 n) cells (no cell list grows with ties)
  const m = 200000;
  const x = new Float32Array(m);
  const y = new Float32Array(m);
  for (let i = 0; i < m; i++) {
    x[i] = i < m * 0.9 ? 0 : (i % 97) / 97;
    y[i] = (i * 7919) % 13;
  }
  const t0 = performance.now();
  const r = G.trend(y, x, { gene: 'g', xKey: 'x', layer: 'X', fit: 'loess' });
  const ms = performance.now() - t0;
  ok(r.fit && r.fit.y.every((v) => v === null || Number.isFinite(v)), 'a LOESS over 90% tied x');
  ok(ms < 5000, `200,000 cells, 90% tied x: ${ms.toFixed(0)} ms`);
}

// ---------------------------------------------------------------- the groups' bounds, whatever the column's kind
{
  // text columns (string-array, nullable-string-array) as groups and splits: read and bounded (bounds.ts readGroups,
  // as Embed.svelte's build) before a gene is read; over a bound: TooMany, the band's 'limit' (column · why)
  const catOf = (c) => (c ? cats(c) : Promise.resolve(null));
  const geneReads = (from) => srv.log.slice(from).filter((e) => /\/(X|layers)\//.test(e.path)).length;
  ok(geneReads(0) > 0, 'gene reads are seen in the request log');
  const kinds = new Map(o.ds.summary.obs.map((c) => [c.name, c.kind]));
  eq(['t150', 't10k', 't12', 't9', 't6', 't4'].map((c) => kinds.get(c)), ['string', 'string', 'string', 'string', 'string', 'string'], 'the text columns: no categories in the summary');
  const over = [
    ['box', 't150', null, 't150', '150 groups · 100 at most'],
    ['box', 't10k', null, 't10k', '10,000 groups · 100 at most'],
    ['box', 't12', 't9', 't9', '9 values · 8 at most'],
    ['box', 't12', 't6', 't6', '72 groups · 60 at most'],
    ['box', 't12', 't10k', 't10k', '10000 values · 8 at most'],
    ['dots', 't150', null, 't150', '150 groups · 100 at most'],
    ['dots', 't10k', null, 't10k', '10,000 groups · 100 at most'],
    ['violin', 't150', null, 't150', '150 groups · 100 at most'],
    ['violin', 't12', 't9', 't9', '9 values · 8 at most'],
    ['violin', 't12', 't6', 't6', '72 groups · 60 at most'],
    ['strip', 't10k', null, 't10k', '10,000 groups · 100 at most'],
    ['strip', 't12', 't9', 't9', '9 values · 8 at most'],
    ['strip', 't12', 't6', 't6', '72 groups · 60 at most'],
    ['density', 't150', null, 't150', '150 groups · 100 at most'],
  ];
  for (const [plot, group, split, column, text] of over) {
    const tag = `${plot} by ${group}${split ? ` split ${split}` : ''}`;
    A.view();
    const from = srv.log.length;
    let err = null;
    try {
      await G.readGroups({ plot, group, split }, catOf);
    } catch (e) {
      err = e;
    }
    ok(err instanceof G.TooMany, `${tag}: refused (TooMany)`);
    eq(G.readFailure(err, group), { kind: 'limit', name: column, text }, `${tag}: the band`);
    eq(geneReads(from), 0, `${tag}: no gene read`);
  }
  // the computations refuse too (nothing allocated by groups): Box, Box + split, Dot plot
  const v = await gene('g_dense');
  const refused = (f) => {
    try {
      f();
      return null;
    } catch (e) {
      return e instanceof G.TooMany ? [e.column, e.text] : String(e);
    }
  };
  eq(refused(() => G.byGroup(v.subarray(0, 0), { codes: new Int32Array(0), categories: [] }, null, { gene: 'g', groupby: 'e', layer: 'X' })), null, 'no cells: not a bound');
  const [t150, t12, t9, t6] = await Promise.all(['t150', 't12', 't9', 't6'].map(cats));
  eq(refused(() => G.byGroup(v, t150, null, { gene: 'g_dense', groupby: 't150', layer: 'X' })), ['t150', '150 groups · 100 at most'], 'byGroup refuses 150 text groups');
  eq(refused(() => G.byGroup(v, t12, t9, { gene: 'g_dense', groupby: 't12', split_by: 't9', layer: 'X' })), ['t9', '9 values · 8 at most'], 'byGroup refuses 9 split values');
  eq(refused(() => G.byGroup(v, t12, t6, { gene: 'g_dense', groupby: 't12', split_by: 't6', layer: 'X' })), ['t6', '72 groups · 60 at most'], 'byGroup refuses 72 groups x values');
  eq(refused(() => G.groupSummary([{ name: 'g_dense', values: v }], t150, 't150', 'X')), ['t150', '150 groups · 100 at most'], 'groupSummary refuses 150 text groups');
  // within the bounds a text column is drawn: Box, Violin and Strip split, Dot plot (sclab's numbers: the parity cases above)
  for (const plot of ['box', 'violin', 'strip', 'dots', 'density']) {
    const [g, sp] = await G.readGroups({ plot, group: 't12', split: 't4' }, catOf);
    eq([g.categories.length, sp?.categories.length ?? null], [12, plot === 'dots' || plot === 'density' ? null : 4], `${plot} by t12 split t4: read, within the bounds`);
  }
  eq(await G.readGroups({ plot: 'hist', group: 't150', split: 't9' }, catOf), [null, null], 'Histogram: no groups read');
  eq(await G.readGroups({ plot: 'trend', group: 't150', split: 't9' }, catOf), [null, null], 'Trend: no groups read');
  ok(want.by_group.some((w) => w.groupby === 't12' && w.split_by === 't4') && want.dots.some((w) => w.groupby === 't12'), 'parity cases with text groups and a nullable text split');

  // the bound counts categories with cells, not categories (a categorical with many unused categories is drawn)
  const used = { codes: Int32Array.from({ length: 1000 }, (_, i) => (i % 5) * 40 - (i % 13 === 0 ? 1000 : 0)), categories: Array.from({ length: 200 }, (_, k) => `c${k}`) };
  eq(G.usedCount(used), 5, 'categories with cells (codes out of range left out)');
  eq(G.overBounds(used, 'u', null, ''), null, '200 categories, 5 with cells: within');
  // Split by's values: only those with cells, in category order (one pass)
  const m = 600;
  const gr = { codes: Int32Array.from({ length: m }, (_, i) => i % 3), categories: ['a', 'b', 'c'] };
  const sp = { codes: Int32Array.from({ length: m }, (_, i) => [0, 2, 4][i % 5 % 3]), categories: ['p', 'q', 'r', 's', 't'] };
  const r = G.byGroup(Float32Array.from({ length: m }, (_, i) => i % 4), gr, sp, { gene: 'g', groupby: 'gr', split_by: 'sp', layer: 'X' });
  eq(r.splits, ['p', 'r', 't'], "Split by's values with cells");

  // the review's probes: 1,000,000 cells, K x K text groups x split values (K = 1,000 took 6 s and 1.7 GB, K = 10,000
  // minutes): refused in one pass over the codes, nothing allocated by groups
  const n1 = 1_000_000;
  const vals = new Float32Array(n1).map((_, i) => (i % 7) / 3);
  for (const K of [1000, 10000]) {
    const mk = (spread) => ({ codes: Int32Array.from({ length: n1 }, (_, i) => (spread ? Math.floor(i / K) % K : i % K)), categories: Array.from({ length: K }, (_, k) => `c${String(k).padStart(5, '0')}`) });
    const g = mk(false);
    const s = mk(true);
    const rss = process.memoryUsage().rss;
    const t0 = performance.now();
    eq(refused(() => G.byGroup(vals, g, s, { gene: 'x', groupby: 'g', split_by: 's', layer: 'X' })), ['g', `${K.toLocaleString('en-US')} groups · 100 at most`], `1M cells, ${K} x ${K}: refused`);
    eq(refused(() => G.byGroup(vals, { codes: g.codes.map((c) => c % 12), categories: g.categories }, s, { gene: 'x', groupby: 'g', split_by: 's', layer: 'X' })), ['s', `${Math.min(K, n1 / K)} values · 8 at most`], `1M cells, 12 x ${K}: refused (split values with cells)`);
    eq(refused(() => G.groupSummary([{ name: 'x', values: vals }], g, 'g', 'X')), ['g', `${K.toLocaleString('en-US')} groups · 100 at most`], `1M cells, ${K} dot plot groups: refused`);
    const ms = performance.now() - t0;
    const mb = (process.memoryUsage().rss - rss) / 1e6;
    ok(ms < 1000 && mb < 100, `1M cells, ${K} x ${K}: ${ms.toFixed(0)} ms, ${mb.toFixed(0)} MB more`);
  }
}

await srv.close();
console.log(`${n} checks passed (worst: statistics ${worst.stat.toExponential(1)}, densities ${worst.dens.toExponential(1)}, LOESS ${worst.fit.toExponential(1)})`);

function ok(v, what) {
  eq(!!v, true, what);
}
