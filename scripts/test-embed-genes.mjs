// The embed's gene plots (src/embed/genes.ts: Box, Trend, Dot plot) against sclab, as the app computes them
// (src/py/sclab_web/rpc.py genes.by_group, genes.trend, result.dotplot over sclab.tools expression_by_group,
// expression_trend, group_summary). The store and sclab's numbers: scripts/gen-genes-parity.py (synthetic, made with
// .venv-kernel's Python when missing or older than the generator). The store is read as the embed reads it (the
// reader through the local fixture server, a view's budget), then each case is computed in JS and compared:
// statistics within 1e-9 (relative, or absolute near 0), densities within 1e-6 of the largest, the LOESS and its band
// within 1e-7 of the y range. Then the drawing on recording canvases (Box and Trend keep their size and pixels across
// a hover; Box fits the width; the dot plot fits the box, names on top) and the groups' bounds (bounds.ts: text
// columns over each bound refused with the band, no gene read).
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

// ---------------------------------------------------------------- the embed's drawing (fake canvases: every call recorded)
{
  /** A 2D context recording each call and property set (12 px text: 6.5 px a character); same record, same pixels. */
  const fakeCanvas = () => {
    const ops = [];
    const target = {
      measureText: (t) => ({ width: [...String(t)].length * 6.5 }),
      createLinearGradient: () => ({ addColorStop() {} }),
    };
    const ctx = new Proxy(target, {
      get: (o, k) => (k in o ? o[k] : (...a) => ops.push([k, ...a])),
      set: (o, k, v) => (ops.push([k, v]), true),
    });
    const cv = { width: 0, height: 0, getContext: () => ctx, ops };
    target.canvas = cv;
    return cv;
  };
  const th = { ink: '#111', axis: '#222', frame: '#333', track: '#444', point: '#555', halo: '#666', hover: '#777', cat: Array.from({ length: 20 }, (_, i) => `#${String(i).padStart(6, '0')}`), font: 'sans', mono: 'mono' };
  const v = await gene('g_dense');
  const box = { res: G.byGroup(v, await cats('grp'), await cats('cond'), { gene: 'g_dense', groupby: 'grp', split_by: 'cond', layer: 'X' }), title: 'g_dense · X', xName: 'grp', split: 'cond', log: false };
  const tr = { res: G.trend(await gene('g_trend'), await num('xt'), { gene: 'g_trend', xKey: 'xt', layer: 'X', fit: 'loess' }), title: 'g_trend · X', xName: 'xt', split: '', log: false };
  for (const [name, d] of [['Box', box], ['Trend', tr]]) {
    for (const [w, h, dpr] of [[720, 400, 1], [390, 700, 3]]) {
      const ax = fakeCanvas();
      const ch = fakeCanvas();
      const p0 = G.genesPaint(ax, ch, d, th, w, h, dpr, -1);
      const size0 = [p0.cw, p0.ch, ax.width, ax.height, ch.width, ch.height];
      const ops0 = JSON.stringify([ax.ops, ch.ops]);
      const Gg = p0.g.G;
      const hit = G.genesHover(d, p0.g, Gg.kind === 'cat' ? Gg.x0 + Gg.gslot / 2 : (Gg.x0 + Gg.x1) / 2, 100);
      ok(hit && hit.i >= 0, `${name} ${w}×${h}: a hover hits`);
      ax.ops.length = ch.ops.length = 0;
      const p1 = G.genesPaint(ax, ch, d, th, w, h, dpr, hit.i);
      eq([p1.cw, p1.ch, ax.width, ax.height, ch.width, ch.height], size0, `${name} ${w}×${h}: hovered, the canvases keep their size`);
      ok(JSON.stringify([ax.ops, ch.ops]) !== ops0, `${name} ${w}×${h}: hovered, drawn with the hover`);
      ax.ops.length = ch.ops.length = 0;
      const p2 = G.genesPaint(ax, ch, d, th, w, h, dpr, -1);
      eq([p2.cw, p2.ch, ax.width, ax.height, ch.width, ch.height], size0, `${name} ${w}×${h}: left, the same size`);
      eq(JSON.stringify([ax.ops, ch.ops]), ops0, `${name} ${w}×${h}: left, the same pixels as before the hover`);
      ok(p0.cw <= Math.max(120, w - G.AXIS_W) && p0.ch === Math.max(200, h), `${name} ${w}×${h}: fitted to the box (${p0.cw} × ${p0.ch})`);
    }
  }
  // Plot.svelte sizes the canvases only through bound styles (an imperative style was never restored: a blank chart)
  const plotSrc = readFileSync(join(root, 'src/embed/Plot.svelte'), 'utf8');
  ok(!/\.style\.\w+\s*=/.test(plotSrc), 'Plot.svelte: no imperative canvas style');

  // Box fits the width at any count: 100 groups, 12 x 4 split units, at a phone's 390 px (labels cut or left out)
  const many = { codes: Int32Array.from({ length: v.length }, (_, i) => i % 100), categories: Array.from({ length: 100 }, (_, k) => `group ${k}`) };
  for (const [tag, d] of [
    ['100 groups', { res: G.byGroup(v, many, null, { gene: 'g_dense', groupby: 'g', layer: 'X' }), title: 't', xName: 'g', split: '', log: false }],
    ['12 groups × 4 values', { res: G.byGroup(v, await cats('t12'), await cats('t4'), { gene: 'g_dense', groupby: 't12', split_by: 't4', layer: 'X' }), title: 't', xName: 't12', split: 't4', log: false }],
  ]) {
    for (const w of [390, 480, 720]) {
      const p = G.genesPaint(fakeCanvas(), fakeCanvas(), d, th, w, 300, 1, -1);
      eq([p.cw, p.g.G.scroll], [w - G.AXIS_W, false], `Box ${tag} at ${w} px: fitted, no sideways scroll`);
      const lastX = p.g.G.x0 + p.g.G.gslot * ((p.g.m.split ? p.g.m.nG : p.g.m.units.length) - 0.5);
      ok(G.genesHover(d, p.g, lastX, 100), `Box ${tag} at ${w} px: the last group is in view and has a tooltip`);
    }
  }

  // labels cut in a few measures each (cutLabel), not one per character: 100 groups of 16 KB labels, the X column's
  // name 16 KB too, at a fitted width, painted and hovered
  {
    const long = (k) => `${String(k).padStart(3, '0')} ${'y'.repeat(16380)}`;
    const big = { codes: many.codes, categories: Array.from({ length: 100 }, (_, k) => long(k)) };
    const d = { res: G.byGroup(v, big, null, { gene: 'g_dense', groupby: 'g', layer: 'X' }), title: 't', xName: long(999), split: '', log: false };
    const sp = { res: G.byGroup(v, { codes: big.codes.map((c) => c % 12), categories: big.categories.slice(0, 12) }, await cats('t4'), { gene: 'g_dense', groupby: 'g', split_by: 't4', layer: 'X' }), title: 't', xName: long(998), split: 't4', log: false };
    for (const [tag, dd] of [['100 groups', d], ['12 groups × 4 values', sp]]) {
      const ax = fakeCanvas();
      const ch = fakeCanvas();
      let calls = 0;
      for (const c of [ax, ch]) {
        const ctx = c.getContext('2d');
        const m = ctx.measureText;
        Object.defineProperty(ctx, 'measureText', { value: (t) => (calls++, m(t)) });
      }
      const t0 = performance.now();
      const p = G.genesPaint(ax, ch, dd, th, 720, 400, 1, -1);
      G.genesPaint(ax, ch, dd, th, 720, 400, 1, 0);
      const ms = performance.now() - t0;
      const per = calls / 2 / (dd.res.groups.length + 1);
      if (process.env.SHOW_MEASURES) console.log(`  ${tag}: ${calls} measures, ${per.toFixed(1)} a label, ${ms.toFixed(0)} ms`);
      ok(calls > dd.res.groups.length && per < 40, `Box, ${tag} of 16 KB labels: ${calls} measures for two paints (${per.toFixed(1)} a label), ${ms.toFixed(0)} ms`);
      ok(p.cw === 720 - G.AXIS_W, `Box, ${tag} of 16 KB labels: fitted`);
    }
  }

  // group labels: level while the slot keeps 6 characters (or a shorter label whole), else all at -45°, the band at
  // most 30% of the plot's height; cut in the middle (start and at least 4 characters of the end); never "…" alone; the
  // same rule at every size
  /** `t` is `l` whole, or cut in the middle: its start and its end around "…" (at least 4 of the end, or the start only
   *  under 5 characters kept) */
  const cutOf = (t, l) => {
    if (t === l) return true;
    const k = t.indexOf('…');
    if (k < 0) return false;
    const head = t.slice(0, k);
    const tail = t.slice(k + 1);
    return l.startsWith(head) && l.endsWith(tail) && (tail.length >= 4 || (tail === '' && head.length < 5));
  };
  const kept = (t, l) => (t === l ? l.length : t.length - 1);
  {
    const texts = (c) => c.ops.filter((o) => o[0] === 'fillText').map((o) => o[1]);
    const rotated = (c) => c.ops.some((o) => o[0] === 'rotate' && Math.abs(o[1] + Math.PI / 4) < 1e-9);
    const named = (labels) => ({ codes: many.codes.map((c) => c % labels.length), categories: labels });
    const shortL = named(['A', 'B', 'C', 'D']);
    const longL = named(Array.from({ length: 12 }, (_, k) => `Dendritic cell type ${k}`));
    for (const [tag, cat, w, h, rot] of [
      ['4 short labels, 390 px', shortL, 390, 400, false],
      ['4 short labels, 1000 px', shortL, 1000, 400, false],
      ['12 long labels, 390 px', longL, 390, 400, true],
      ['12 long labels, 390 × 200 px (the band capped)', longL, 390, 200, true],
      ['12 long labels, 1000 px (6 characters and more kept)', longL, 1000, 400, false],
      ['40 long labels, 1000 px', named(Array.from({ length: 40 }, (_, k) => `Dendritic cell type ${k}`)), 1000, 400, true],
    ]) {
      const d = { res: G.byGroup(v, cat, null, { gene: 'g_dense', groupby: 'g', layer: 'X' }), title: 't', xName: 'g', split: '', log: false };
      const ax = fakeCanvas();
      const ch = fakeCanvas();
      const p = G.genesPaint(ax, ch, d, th, w, h, 1, -1);
      eq([!!p.g.G.rot, rotated(ch)], [rot, rot], `labels, ${tag}: ${rot ? '-45°' : 'level'}`);
      ok(!texts(ch).includes('…'), `labels, ${tag}: never "…" alone`);
      const labs = texts(ch).filter((t) => cat.categories.some((c) => cutOf(t, c)));
      if (rot) {
        const H = Math.max(200, h);
        const cap = Math.max(10 * 6.5, (G.BAND_MAX_FRAC * H - 12) / Math.SQRT1_2);
        ok(labs.length > 0 && labs.every((t) => t.length * 6.5 <= cap + 1e-9), `labels, ${tag}: cut to the band (${cap.toFixed(0)} px)`);
        const labH = p.g.G.t0 - p.g.G.y1 - 2;
        ok(labH <= Math.ceil(G.BAND_MAX_FRAC * H) + 1, `labels, ${tag}: the band ${labH} px, at most 30% of ${H} px`);
        ok(p.g.G.t0 - p.g.G.lab >= Math.min(...labs.map((t) => t.length * 6.5)) * Math.SQRT1_2, `labels, ${tag}: the label row as high as they hang`);
        ok(labs.every((t, k) => cutOf(t, cat.categories[k])), `labels, ${tag}: each whole or cut in the middle (${labs.slice(0, 3).join(', ')})`);
        eq(new Set(labs).size, labs.length, `labels, ${tag}: look-alike names stay distinct`);
        const hit = G.genesHover(d, p.g, p.g.G.x0 + p.g.G.slot / 2, p.g.G.lab + 4);
        eq(hit?.title.includes('Dendritic cell type 0'), true, `labels, ${tag}: the full name in the tooltip`);
        // down the slanted label (45° down-left from its slot's center): still the first group
        const hit2 = G.genesHover(d, p.g, p.g.G.x0 + p.g.G.slot / 2 - 20, p.g.G.lab + 4 + 20);
        eq(hit2?.title.includes(cat.categories[0]), true, `labels, ${tag}: hovering along the slanted label names its group`);
      } else {
        eq(labs.length, cat.categories.length, `labels, ${tag}: every label drawn`);
        ok(labs.every((t, k) => kept(t, cat.categories[k]) >= Math.min(6, cat.categories[k].length)), `labels, ${tag}: whole, or 6 characters and more`);
      }
    }
  }

  // look-alike names (gametocyte_STAGE_HR1…HR5) at -45° under a short band: cut in the middle, all distinct
  {
    const names = [1, 2, 3, 4, 5].map((k) => `gametocyte_STAGE_HR${k}`);
    const cat = { codes: many.codes.map((c) => c % 5), categories: names };
    const d = { res: G.byGroup(v, cat, null, { gene: 'g_dense', groupby: 'STAGE_HR2', layer: 'X' }), title: 't', xName: 'STAGE_HR2', split: '', log: false };
    const ch = fakeCanvas();
    const p = G.genesPaint(fakeCanvas(), ch, d, th, 200, 200, 1, -1);
    const labs = ch.ops.filter((o) => o[0] === 'fillText' && names.some((n) => cutOf(o[1], n))).map((o) => o[1]);
    ok(p.g.G.rot, 'look-alike names: -45°');
    eq(labs.length, 5, `look-alike names: 5 labels (${labs.join(', ')})`);
    ok(labs.some((t) => t.includes('…')), 'look-alike names: cut');
    eq(new Set(labs).size, 5, 'look-alike names: distinct');
    ok(labs.every((t, k) => t.endsWith(`HR${k + 1}`)), 'look-alike names: each keeps its end');
  }

  // look-alike names a middle cut makes read the same (gametocyte_…_A three times): told apart, still cut in the middle
  {
    const names = ['gametocyte_mixed_late_A', 'gametocyte_female_late_A', 'gametocyte_male_late_A'];
    const cat = { codes: many.codes.map((c) => c % 3), categories: names };
    const d = { res: G.byGroup(v, cat, null, { gene: 'g_dense', groupby: 'stage', layer: 'X' }), title: 't', xName: 'stage', split: '', log: false };
    for (const [w, h] of [[200, 400], [150, 400], [390, 400]]) {
      const ch = fakeCanvas();
      G.genesPaint(fakeCanvas(), ch, d, th, w, h, 1, -1);
      const labs = ch.ops.filter((o) => o[0] === 'fillText' && names.some((n) => cutOf(o[1], n) || (o[1].endsWith('…') && n.startsWith(o[1].slice(0, -1))))).map((o) => o[1]);
      eq(labs.length, 3, `gametocyte_…_A at ${w} × ${h}: 3 labels (${labs.join(', ')})`);
      eq(new Set(labs).size, 3, `gametocyte_…_A at ${w} × ${h}: told apart (${labs.join(", ")})`);
    }
  }

  // gametocyte_STAGE_HR1/2/3_replicate_A (the browser check: "gametoc…te_A" three times in the Genes tab,
  // "gametocyte_ST…cate_A" in the embed at 390 px): told apart, each keeping its HR number
  {
    const names = [1, 2, 3].map((k) => `gametocyte_STAGE_HR${k}_replicate_A`);
    const cat = { codes: many.codes.map((c) => c % 3), categories: names };
    const d = { res: G.byGroup(v, cat, null, { gene: 'g_dense', groupby: 'cell_type', layer: 'X' }), title: 't', xName: 'cell_type', split: '', log: false };
    const isHr = (t) => t.includes('…') && names.some((n) => t.split('…').filter(Boolean).every((p) => n.includes(p)));
    for (const [w, h] of [[390, 400], [390, 700], [390, 844], [200, 400], [150, 400], [120, 300]]) {
      const ch = fakeCanvas();
      G.genesPaint(fakeCanvas(), ch, d, th, w, h, 1, -1);
      const labs = ch.ops.filter((o) => o[0] === 'fillText' && typeof o[1] === 'string' && isHr(o[1])).map((o) => o[1]);
      eq(labs.length, 3, `HR1/2/3_replicate_A at ${w} × ${h}: 3 cut labels (${labs.join(', ')})`);
      eq(new Set(labs).size, 3, `HR1/2/3_replicate_A at ${w} × ${h}: told apart (${labs.join(', ')})`);
      ok(labs.every((t, k) => t.includes(`R${k + 1}`) || t.includes(`${k + 1}_`)), `HR1/2/3_replicate_A at ${w} × ${h}: each keeps its number (${labs.join(', ')})`);
    }
  }

  // the labels' overhang (room left of the first group) at most BAND_MAX_FRAC of the width, as their band is of the
  // height: at 390 px long names don't push the violins into the right of the chart; the first labels cut to the room
  {
    const names = Array.from({ length: 12 }, (_, k) => `gametocyte_female_late_stage_${k}`);
    const cat = { codes: many.codes.map((c) => c % 12), categories: names };
    const d = { res: G.byGroup(v, cat, null, { gene: 'g_dense', groupby: 'stage', layer: 'X' }), title: 't', xName: 'stage', split: '', log: false };
    for (const [w, h] of [[390, 700], [390, 400], [480, 700]]) {
      const ch = fakeCanvas();
      const p = G.genesPaint(fakeCanvas(), ch, d, th, w, h, 1, -1);
      const Gg = p.g.G;
      ok(Gg.rot, `overhang at ${w} × ${h}: labels at -45°`);
      ok(Gg.x0 <= Math.ceil(G.BAND_MAX_FRAC * Gg.cw) + 1, `overhang at ${w} × ${h}: the first group ${Gg.x0.toFixed(0)} px in, at most 30% of ${Gg.cw} px`);
      ok(Gg.slot * 12 >= (1 - G.BAND_MAX_FRAC) * Gg.cw - 2, `overhang at ${w} × ${h}: the violins over 70% of the width (${(Gg.slot * 12).toFixed(0)} px)`);
      // each label (right-aligned at its slot's center, at -45°) stays on the canvas
      let x = 0;
      let left = Infinity;
      for (const o of ch.ops) {
        if (o[0] === 'translate') x = o[1];
        if (o[0] === 'fillText' && names.some((n) => cutOf(o[1], n))) left = Math.min(left, x - o[1].length * 6.5 * Math.SQRT1_2);
      }
      ok(left >= 0, `overhang at ${w} × ${h}: every label on the canvas (leftmost at ${left.toFixed(1)} px)`);
    }
  }

  // the first rotated labels get room on the left: every group's label drawn, whole or 6 characters and more, at
  // 390 and 480 px (the screenshot's cell types; Split by too, labels per group)
  {
    const types = ['T cell', 'B cell', 'NK cell', 'Monocyte', 'DC', 'Platelet', 'Erythrocyte', 'Stem', 'Neutrophil', 'Mast', 'Plasma', 'Other'];
    const ct = { codes: many.codes.map((c) => c % 12), categories: types };
    const plain = { res: G.byGroup(v, ct, null, { gene: 'g_dense', groupby: 'cell_type', layer: 'X' }), title: 't', xName: 'cell_type', split: '', log: false };
    const t2 = { codes: many.codes.map((c) => c % 2), categories: ['ctl', 'trt'] };
    const split = { res: G.byGroup(v, ct, t2, { gene: 'g_dense', groupby: 'cell_type', split_by: 'cond', layer: 'X' }), title: 't', xName: 'cell_type', split: 'cond', log: false };
    for (const [tag, d] of [['by cell_type', plain], ['by cell_type × cond', split]]) {
      for (const w of [390, 480]) {
        const ch = fakeCanvas();
        const p = G.genesPaint(fakeCanvas(), ch, d, th, w, 700, 1, -1);
        const labs = ch.ops.filter((o) => o[0] === 'fillText' && !/%$/.test(o[1])).map((o) => o[1]);
        const ok6 = (t, l) => cutOf(t, l) && kept(t, l) >= Math.min(6, l.length);
        ok(p.g.G.rot, `${tag} at ${w} px: labels at -45°`);
        eq(labs.length, 12, `${tag} at ${w} px: a label for every group (${labs.join(', ')})`);
        ok(labs.every((t, k) => ok6(t, types[k])), `${tag} at ${w} px: each whole or 6 characters and more`);
        eq(labs[0], 'T cell', `${tag} at ${w} px: the first group's label whole`);
        ok(p.g.G.x0 + (p.g.G.split ? p.g.G.gslot : p.g.G.slot) / 2 >= 6 * 6.5 * Math.SQRT1_2, `${tag} at ${w} px: room left of the first group`);
      }
    }
  }

  // a split under 12 px a violin: drawn unsplit (the note, no split legend); checked again at each size
  {
    const t12 = await cats('t12');
    const t4 = await cats('t4');
    const res = G.byGroup(v, t12, t4, { gene: 'g_dense', groupby: 't12', split_by: 't4', layer: 'X' });
    const unsplit = G.byGroup(v, t12, null, { gene: 'g_dense', groupby: 't12', layer: 'X' });
    const d = { res, title: 't', xName: 't12', split: 't4', log: false, unsplit };
    const at = (w, splitW) => G.genesPaint(fakeCanvas(), fakeCanvas(), d, th, w, 400, 1, -1, splitW).g;
    const narrow = at(390);
    eq([narrow.narrow, !!narrow.m.split, narrow.m.units.length], [true, false, 12], '12 × 4 at 390 px: under 12 px a violin, drawn unsplit');
    eq(G.genesHover(d, narrow, narrow.G.x0 + narrow.G.slot / 2, 100).title.includes('t4'), false, '12 × 4 unsplit: the tooltip names no split');
    const wide = at(1000);
    eq([wide.narrow, !!wide.m.split, wide.G.slot >= G.SPLIT_MIN_PX], [false, true, true], '12 × 4 at 1000 px (Enlarge): split again');
    // judged with the split's legend column beside it: hiding that legend doesn't flip it back
    const edge = Math.ceil(G.AXIS_W + 12 * 12 * 4.7) + 1;
    eq([at(edge).narrow, at(edge + 124, edge + 124 - 124).narrow, at(edge - 2).narrow], [false, false, true], '12 × 4 at the edge: judged at the width with the legend');
    ok(!unsplit.groups.some((g) => g.split), 'the unsplit result has no split');
  }

  // Dot plot: the cells fill the box (within 24–120 × 16–80 px), gene names on top, every row in view when it can be
  const ctx = fakeCanvas().getContext('2d');
  const dt = { show: undefined, font: 'sans', mono: 'mono', frame: '', axis: '', line: '', ink: '', ink2: '', halo: '', muted: '', bg: '' };
  const four = await Promise.all(['g_dense', 'g_sparse', 'g_trend', 'g_ties'].map(async (name) => ({ name, values: await gene(name) })));
  const D = G.dotsData(G.groupSummary(four, await cats('t12'), 't12', 'X'));
  for (const [w, h] of [[465, 250], [580, 410], [860, 530], [375, 760]]) {
    const L = G.dotsLayout(ctx, D, w, h, dt);
    const tag = `Dot plot 4 genes × 12 groups in ${w}×${h}`;
    ok(L.top && L.gy >= 12, `${tag}: gene names above the grid`);
    ok(L.gy + L.rows.length * L.py <= h && L.H <= h && L.W <= w, `${tag}: every row in view (rows ${L.py.toFixed(1)} px)`);
    ok(L.px >= 24 && L.px <= 120 && L.py >= 16 && L.py <= 80, `${tag}: cells ${L.px.toFixed(0)} × ${L.py.toFixed(0)} px`);
    ok(L.px === 120 || L.gx + 4 * L.px >= w - 8 - 1, `${tag}: the cells spread over the width`);
    eq(G.dotRadius(L), Math.min(18, 0.45 * Math.min(L.px, L.py)), `${tag}: the legend's full dot is the plot's`);
    const t = G.dotTarget(L, L.gx + L.px * 1.5, L.gy - 8);
    eq(t && [t.kind, t.name], ['gene', 'g_sparse'], `${tag}: a gene name above its column`);
  }
  ok(G.dotsLayout(ctx, D, 860, 530, dt).px > 22, 'Dot plot at 1000 × 600: larger than the plot tab\'s 22 px cells');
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
    ['violins', 't150', null, 't150', 't150 has 150 groups · 100 at most'],
    ['violins', 't10k', null, 't10k', 't10k has 10,000 groups · 100 at most'],
    ['violins', 't12', 't9', 't9', 't9 has 9 values · 8 at most'],
    ['violins', 't12', 't6', 't6', 't12 × t6 makes 72 groups · 60 at most'],
    ['violins', 't12', 't10k', 't10k', 't10k has 10,000 values · 8 at most'],
    ['dots', 't150', null, 't150', 't150 has 150 groups · 100 at most'],
    ['dots', 't10k', null, 't10k', 't10k has 10,000 groups · 100 at most'],
    ['violin', 't150', null, 't150', 't150 has 150 groups · 100 at most'],
    ['violin', 't12', 't9', 't9', 't9 has 9 values · 8 at most'],
    ['violin', 't12', 't6', 't6', 't12 × t6 makes 72 groups · 60 at most'],
    ['strip', 't10k', null, 't10k', 't10k has 10,000 groups · 100 at most'],
    ['strip', 't12', 't9', 't9', 't9 has 9 values · 8 at most'],
    ['strip', 't12', 't6', 't6', 't12 × t6 makes 72 groups · 60 at most'],
    ['density', 't150', null, 't150', 't150 has 150 groups · 100 at most'],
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
    const rf = G.readFailure(err, group);
    eq([rf.kind, rf.name, rf.text], ['limit', column, text], `${tag}: the band`);
    eq(rf.parts.filter((p) => p.mono).map((p) => p.t), split && column === split && !text.startsWith(split) ? [group, split] : [column], `${tag}: the column names in mono`);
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
  eq(refused(() => G.byGroup(v, t150, null, { gene: 'g_dense', groupby: 't150', layer: 'X' })), ['t150', 't150 has 150 groups · 100 at most'], 'byGroup refuses 150 text groups');
  eq(refused(() => G.byGroup(v, t12, t9, { gene: 'g_dense', groupby: 't12', split_by: 't9', layer: 'X' })), ['t9', 't9 has 9 values · 8 at most'], 'byGroup refuses 9 split values');
  eq(refused(() => G.byGroup(v, t12, t6, { gene: 'g_dense', groupby: 't12', split_by: 't6', layer: 'X' })), ['t6', 't12 × t6 makes 72 groups · 60 at most'], 'byGroup refuses 72 groups x values');
  eq(refused(() => G.groupSummary([{ name: 'g_dense', values: v }], t150, 't150', 'X')), ['t150', 't150 has 150 groups · 100 at most'], 'groupSummary refuses 150 text groups');
  // within the bounds a text column is drawn: Box, Violin and Strip split, Dot plot (sclab's numbers: the parity cases above)
  for (const plot of ['violins', 'violin', 'strip', 'dots', 'density']) {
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
    eq(refused(() => G.byGroup(vals, g, s, { gene: 'x', groupby: 'g', split_by: 's', layer: 'X' })), ['g', `g has ${K.toLocaleString('en-US')} groups · 100 at most`], `1M cells, ${K} x ${K}: refused`);
    eq(refused(() => G.byGroup(vals, { codes: g.codes.map((c) => c % 12), categories: g.categories }, s, { gene: 'x', groupby: 'g', split_by: 's', layer: 'X' })), ['s', `s has ${Math.min(K, n1 / K).toLocaleString('en-US')} values · 8 at most`], `1M cells, 12 x ${K}: refused (split values with cells)`);
    eq(refused(() => G.groupSummary([{ name: 'x', values: vals }], g, 'g', 'X')), ['g', `g has ${K.toLocaleString('en-US')} groups · 100 at most`], `1M cells, ${K} dot plot groups: refused`);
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
