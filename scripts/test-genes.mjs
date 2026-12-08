// The Genes plot tab's data on the mock backend (src/lib/backend/mockGenes.ts, mock.ts genes.by_group / genes.trend),
// in node, no Python. The numbers are held against the real sclab by scripts/check-genes.mjs; here the shapes the tab
// reads: the groups in category order with palette keys as plot.color, the violins' integrals, the box numbers over all
// cells, the buffers, a selection as filters, the miss states, n_dropped, LOESS off under 50 cells, the 2D histogram,
// determinism and the statistics helpers.
//
//   node scripts/test-genes.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'genes-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/genes.entry.ts'), formats: ['es'], fileName: 'genes' } },
});
const { MockBackend, genesByGroup, genesTrend, normInv, quantile, GENES_MIN_FIT } = await import(pathToFileURL(join(out, 'genes.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const close = (a, b, tol, what) => ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${what} (${a} ~ ${b})`);
const throws = async (fn) => fn().then(() => null, (e) => e);

// ---------------------------------------------------------------- the statistics helpers
close(normInv(0.975), 1.959963984540054, 1e-12, 'normInv(0.975)');
close(normInv(0.9), 1.2815515655446004, 1e-9, 'normInv(0.9)');
close(normInv(0.995), 2.5758293035489004, 1e-9, 'normInv(0.995)');
const q = [1, 2, 3, 4, 10];
close(quantile(q, 0.95), 8.8, 1e-12, 'quantile: numpy linear');
eq([0, 0.25, 0.5, 0.75, 1].map((p) => quantile(q, p)), [1, 2, 3, 4, 10], 'quantile: the quartiles and ends');

// ---------------------------------------------------------------- the pure functions
{
  // 3 groups; group 1 never expresses; zeros are in the box, not the violin
  const x = [0, 0, 1, 2, 3, 0, 0, 0, 0, 5, 5, 0];
  const codes = [0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2, -1];
  const r = genesByGroup({ gene: 'G', groupby: 'g', layer: 'L', layerLabel: 'L', values: x, codes, categories: ['a', 'b', 'c', 'd'], keep: null, nGrid: 32 });
  eq(r.groups.map((g) => [g.group, g.cat, g.n, g.n_expressing]), [['a', 0, 5, 3], ['b', 1, 3, 0], ['c', 2, 3, 2]], 'groups in category order with their index; the empty category left out');
  eq([r.n, r.n_cells, r.n_dropped], [11, 12, 1], 'n, n_cells and n_dropped (a cell without a group)');
  close(r.groups[0].pct_expressing, 60, 1e-12, 'pct_expressing is 0-100');
  close(r.groups[0].zero_fraction, 0.4, 1e-12, 'zero_fraction is 0-1');
  eq([r.groups[0].median, r.groups[0].q1, r.groups[0].q3], [1, 0, 2], 'box numbers over all cells, zeros included');
  const area = (gi) => {
    let a = 0;
    for (let j = 1; j < r.n_grid; j++) a += ((r.density[gi * r.n_grid + j] + r.density[gi * r.n_grid + j - 1]) / 2) * (r.grid[j] - r.grid[j - 1]);
    return a;
  };
  close(area(0), 0.6, 1e-5, 'the violin integrates to the expressing fraction (a)');
  close(area(2), 2 / 3, 1e-5, 'the violin integrates to the expressing fraction (c)');
  eq(Array.from(r.density.slice(r.n_grid, 2 * r.n_grid)).every((v) => v === 0), true, 'a group that never expresses: an all-zero density');
  const sel = genesByGroup({ gene: 'G', groupby: 'g', layer: 'L', layerLabel: 'L', values: x, codes, categories: ['a', 'b', 'c', 'd'], keep: [1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1], selection: { filters: { total: { ge: 1 } } }, nGrid: 8 });
  eq([sel.cells, sel.n, sel.n_cells, sel.n_dropped, sel.groups.length], ['selection', 5, 6, 1, 1], 'a selection: its groups, n_cells counts the chosen cells');
  ok(sel.code.includes('mask = adata.obs["total"] >= 1') && sel.code.includes('mask=mask'), 'its code reads the mask');
  eq(genesByGroup({ gene: 'G', groupby: 'g', layer: 'L', layerLabel: 'L', values: [1, 2], codes: [-1, -1], categories: ['a'], keep: null }), null, 'no cell with a group: null (No cells)');
}
{
  const x = Array.from({ length: 200 }, (_, i) => i);
  const y = x.map((v) => (v < 100 ? 0 : (v - 100) / 50));
  const t = genesTrend({ gene: 'G', xKey: 'x', layer: 'L', layerLabel: 'L', values: y, x, keep: null, bins: 10, fit: 'loess', hist: [10, 5], nPoints: 50 });
  eq([t.n, t.n_dropped, t.bins.n.length, t.bins.n.reduce((a, b) => a + b, 0)], [200, 0, 10, 200], 'trend: ten bins of 20');
  eq([t.bins.pct_expressing[0], t.bins.pct_expressing[9]], [0, 100], 'pct_expressing per bin (0-100)');
  ok(t.fit && t.fit.x.length === 100 && t.fit.lo.every((v, i) => v <= t.fit.y[i] && t.fit.y[i] <= t.fit.hi[i]), 'LOESS band around the fit');
  eq([t.hist_counts.length, Array.from(t.hist_counts).reduce((a, b) => a + b, 0), t.points.n, t.points_x.length], [50, 200, 50, 50], 'histogram counts every cell; the sample');
  const w = genesTrend({ gene: 'G', xKey: 'x', layer: 'L', layerLabel: 'L', values: y, x, keep: null, bins: 4, binning: 'width' });
  eq(w.bins.left, [0, 49.75, 99.5, 149.25], 'equal-width bins');
  const nan = x.map((v) => (v % 4 === 0 ? NaN : v === 1 ? Infinity : v));
  const d = genesTrend({ gene: 'G', xKey: 'x', layer: 'L', layerLabel: 'L', values: y, x: nan, keep: null });
  eq([d.n, d.n_dropped, d.n_cells], [149, 51, 200], 'n_dropped counts NaN and infinity');
  const few = genesTrend({ gene: 'G', xKey: 'x', layer: 'L', layerLabel: 'L', values: y, x, keep: x.map((v) => (v < 30 ? 1 : 0)), fit: 'loess' });
  eq([few.n, few.fit, few.fit_note], [30, null, `Fit needs ${GENES_MIN_FIT}+ cells`], 'under 50 cells: no fit, the note');
  const tied = genesTrend({ gene: 'G', xKey: 'x', layer: 'L', layerLabel: 'L', values: y, x: x.map((v) => (v < 100 ? 1 : 2)), keep: null, bins: 2, fit: 'loess' });
  const finite = (f) => f && ['x', 'y', 'lo', 'hi'].every((k) => f[k].length === 100 && f[k].every((v) => Number.isFinite(v)));
  ok(finite(tied.fit), 'two distinct X values: a fully finite fit, no null (sclab 0.5.0.dev60)');
  const sameX = genesTrend({ gene: 'G', xKey: 'x', layer: 'L', layerLabel: 'L', values: y, x: x.map(() => 7), keep: null, bins: 2, fit: 'loess' });
  ok(finite(sameX.fit) && sameX.fit.y.every((v) => v === sameX.fit.y[0]) && sameX.fit.lo[0] < sameX.fit.y[0], 'one distinct X value, 200 cells: a finite constant fit (the mean) with a band');
  eq(genesTrend({ gene: 'G', xKey: 'x', layer: 'L', layerLabel: 'L', values: y, x: x.map(() => NaN), keep: null }), null, 'every X NaN: null (No cells)');
  const one = genesTrend({ gene: 'G', xKey: 'x', layer: 'L', layerLabel: 'L', values: [1, 1, 1], x: [5, 5, 5], keep: null, bins: 4, fit: 'loess', hist: [4, 4] });
  eq([one.bins.n, one.bins.sd, one.hist.x_edges.length], [[3], [0], 5], 'one distinct x: one bin, a histogram around it');
  const log = genesTrend({ gene: 'G', xKey: 'x', layer: 'L', layerLabel: 'L', values: y, x: x.map((v) => v + 1), keep: null, hist: [4, 4], xLog: true });
  close(log.hist.x_edges[2] / log.hist.x_edges[1], log.hist.x_edges[1] / log.hist.x_edges[0], 1e-12, 'x_log: geometric edges');
}

// ---------------------------------------------------------------- the mock backend
const b = new MockBackend();
const call = (m, p) => b.call(m, p);
const color = await call('plot.color', { column: 'leiden' });
const g = 'CD3E';
const t0 = performance.now();
const bg = await call('genes.by_group', { gene: g, groupby: 'leiden', n_points: 2000 });
const ms = performance.now() - t0;
eq([bg.state, bg.gene, bg.groupby, bg.layer, bg.cells], ['ok', g, 'leiden', 'counts_log1p', 'all'], 'by_group: ok, the default layer');
eq(bg.categories, color.categories, 'categories as plot.color (palette slot = index)');
eq(bg.groups.every((x, i) => x.cat === bg.categories.indexOf(x.group) && (i === 0 || x.cat > bg.groups[i - 1].cat)), true, 'groups in category order');
eq([bg.grid.constructor.name, bg.density.constructor.name, bg.density.length === bg.groups.length * bg.n_grid, bg.points_group.constructor.name, bg.points_cell.constructor.name, bg.points_value.constructor.name], ['Float32Array', 'Float32Array', true, 'Uint16Array', 'Uint32Array', 'Float32Array'], 'by_group buffers and their types');
ok(bg.points.n <= 2000 && bg.points.n === bg.points_group.length, `points <= 2,000 (${bg.points.n})`);
ok(bg.groups.every((x) => x.p5 <= x.median && x.median <= x.p95 && x.whisker_low <= x.q1), 'both whiskers present');
ok(bg.code.startsWith(`# ${g} by leiden · counts_log1p`) && bg.code.includes('expression_by_group'), 'code text');
console.log(`  (${bg.groups.length} groups, ${bg.n} cells in ${ms.toFixed(0)} ms)`);
const again = await call('genes.by_group', { gene: g, groupby: 'leiden', n_points: 2000 });
eq(Array.from(again.points_cell), Array.from(bg.points_cell), 'the same call samples the same cells');
const bX = await call('genes.by_group', { gene: g, groupby: 'leiden', layer: 'X' });
eq([bX.layer, bX.layer_label], ['X', 'counts_log1p_scale'], 'layer X: its caption name');
const bs = await call('genes.by_group', { gene: g, groupby: 'is_doublet', cells: 'selection', selection: { filters: { leiden: { isin: ['0', '1', '2'] } } } });
ok(bs.cells === 'selection' && bs.n < bg.n && bs.n_cells === bs.n && bs.categories.join() === 'False,True', `a selection (filters): ${bs.n} cells`);
// the miss states: not errors
eq(await call('genes.by_group', { gene: 'NOT_A_GENE', groupby: 'leiden' }), { state: 'miss', reason: 'gene', message: 'NOT_A_GENE not in the data', why: null, gene: 'NOT_A_GENE', layer: 'counts_log1p', layer_label: 'counts_log1p', hvg_only: false, groupby: 'leiden' }, 'miss: gene');
eq((await call('genes.by_group', { gene: g, groupby: 'leiden', layer: 'nope' })).message, "layer 'nope' missing", 'miss: layer');
eq((await call('genes.by_group', { gene: g, groupby: 'nope' })).message, "column 'nope' missing", 'miss: column');
const mn = await call('genes.by_group', { gene: g, groupby: 'total_counts' });
eq([mn.reason, mn.message], ['not_categorical', "'total_counts' is not categories"], 'miss: a number as the groups');
const mc = await call('genes.trend', { gene: g, x_key: 'leiden' });
eq([mc.reason, mc.message], ['not_numeric', "'leiden' is not a number"], 'miss: a category as X');
eq((await call('genes.by_group', { gene: g, groupby: 'leiden', cells: 'selection', selection: { filters: { total_counts: { ge: 1e12 } } } })).reason, 'no_cells', 'miss: a selection of 0 cells');
const e1 = await throws(() => call('genes.by_group', { gene: g, groupby: 'leiden', cells: 'selection' }));
eq(e1?.type, 'ValueError', 'Cells = Selection without a selection: ValueError');
const e2 = await throws(() => call('genes.by_group', { gene: g, groupby: 'leiden', cells: 'selection', selection: { filters: { nope: { ge: 1 } } } }));
eq(e2?.type, 'KeyError', 'a removed column in the selection: KeyError');

const tr = await call('genes.trend', { gene: g, x_key: 'total_counts', fit: 'loess', hist: [48, 32], x_log: true });
eq([tr.state, tr.n, tr.n_dropped, tr.fit_note, tr.hist.x_log, tr.points.n], ['ok', tr.n_cells, 0, null, true, 2000], 'trend: ok, log x histogram, 2,000 points by default');
ok(tr.fit && tr.fit.y.length === 100 && tr.hist_counts.length === 48 * 32 && tr.bins.n.reduce((a, c) => a + c, 0) === tr.n, 'fit, histogram and bins');
const tq = await call('genes.trend', { gene: g, x_key: 'qc_score', binning: 'width', fit: null, hist: null, n_points: 0 });
ok(tq.n_dropped > 0 && tq.n + tq.n_dropped === tq.n_cells && tq.fit === null && tq.fit_note === null && tq.hist === null && !('points_x' in tq), `a column with NaN: ${tq.n_dropped} cells without qc_score, no fit asked, no points, no histogram`);
const tf = await call('genes.trend', { gene: g, x_key: 'total_counts', cells: 'selection', selection: { filters: { total_counts: { ge: 1e12 } } } });
eq(tf.reason, 'no_cells', 'trend: a selection of 0 cells');
let small = null;
for (const ge of [27000, 28000, 29000, 29500, 30000, 30300]) {
  small = await call('genes.trend', { gene: g, x_key: 'total_counts', cells: 'selection', fit: 'loess', selection: { filters: { total_counts: { ge } } } });
  if (small.state === 'ok' && small.n < GENES_MIN_FIT) break;
}
ok(small.state === 'ok' && small.n < GENES_MIN_FIT, `a selection of ${small.n} cells (under 50)`);
eq([small.fit, small.fit_note], [null, 'Fit needs 50+ cells'], 'under 50 cells: no fit, the note');
console.log(`\n${n} checks passed`);
