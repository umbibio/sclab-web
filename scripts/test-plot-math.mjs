// Unit checks of the plot math that runs without a DOM: the 1D distributions (src/lib/plot/dist1d.ts), Split by's
// layout (src/lib/plot/split.ts: split halves, dodge positions, small sub-groups) and the 3D camera's serialization
// (src/lib/plot/camera3d.ts). Node strips the TypeScript types itself.
//
//   node scripts/test-plot-math.mjs
import assert from 'node:assert/strict';
import { autoBins, countIn, drawRank, stripOrder, extent, groupSelection, groupStats, groupTip, histogram, jitter, kde, padRange, quantile, rangeLabel, rangeText, silverman, stride, finiteSorted } from '../src/lib/plot/dist1d.ts';
import { splitCodes, splitLevelAt, splitPlace, splitRows, SPLIT_SMALL_N } from '../src/lib/plot/split.ts';
import { cameraFromJSON, cameraToJSON, DIST_MAX, homeCamera, orbit, sameCamera } from '../src/lib/plot/camera3d.ts';

let checks = 0;
const ok = (name, fn) => {
  fn();
  checks++;
  console.log(`ok ${name}`);
};
const near = (a, b, tol, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} vs ${b} (±${tol})`);

// a fixed standard normal sample (Box–Muller on a small LCG)
function normals(n, seed = 1) {
  let s = seed >>> 0;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  return out;
}

ok('quantile interpolates and ignores NaN via finiteSorted', () => {
  const s = finiteSorted(Float32Array.from([3, NaN, 1, 2, Infinity, 4]));
  assert.deepEqual(Array.from(s), [1, 2, 3, 4]);
  assert.equal(quantile(s, 0.5), 2.5);
  assert.equal(quantile(s, 0), 1);
  assert.equal(quantile(s, 1), 4);
  assert.ok(Number.isNaN(quantile([], 0.5)));
});

ok('extent and padRange', () => {
  assert.deepEqual(extent(Float32Array.from([NaN, 2, -1, 5])), [-1, 5]);
  assert.equal(extent(Float32Array.from([NaN])), null);
  const [lo, hi] = padRange([0, 10]);
  near(lo, -0.2, 1e-12);
  near(hi, 10.2, 1e-12);
  assert.deepEqual(padRange([3, 3]).map((v) => Math.round(v * 100) / 100), [2.48, 3.52]);
});

ok('histogram counts every finite value once, selection per bin', () => {
  const v = Float32Array.from([0, 0.5, 1, 1.5, 2, NaN, 9.99, 10]);
  const h = histogram(v, 0, 10, 10, [0, 1.6]);
  assert.equal(h.counts.reduce((a, b) => a + b, 0), 7);
  assert.equal(h.counts[0], 2);
  assert.equal(h.counts[1], 2);
  assert.equal(h.counts[9], 2); // 10 goes into the last bin
  assert.equal(h.sel.reduce((a, b) => a + b, 0), 4);
  assert.equal(histogram(v, 0, 10, 5).sel, null);
  // any selection's cells (a lasso from 2D, several ranges): the selected ones per bin
  const cells = Uint8Array.from([1, 0, 0, 1, 0, 1, 1, 0]);
  const hc = histogram(v, 0, 10, 10, null, cells);
  assert.deepEqual([hc.sel[0], hc.sel[1], hc.sel[9]], [1, 1, 1]);
  assert.equal(hc.sel.reduce((a, b) => a + b, 0), 3, 'the NaN cell is selected but not drawn');
});

ok('autoBins: Freedman–Diaconis within 10–80', () => {
  const v = normals(10000);
  const nb = autoBins(v);
  assert.ok(nb >= 10 && nb <= 80, `bins ${nb}`);
  // span ~7.5 sd, FD width 2·1.35/cbrt(1e4) ≈ 0.125 → ~60 bins
  assert.ok(nb > 40, `bins ${nb}`);
  assert.equal(autoBins(new Float32Array(50).fill(1)), 10);
  assert.equal(autoBins(Float32Array.from([NaN])), 10);
});

ok('silverman bandwidth of a standard normal', () => {
  const v = normals(20000, 7);
  near(silverman(v), 1.06 * Math.pow(20000, -0.2), 0.02, 'bw');
  assert.equal(silverman(Float32Array.from([1])), 0);
});

ok('kde integrates to ~1 and peaks near 0.399 for N(0,1)', () => {
  const v = normals(50000, 3);
  const d = kde(v, -6, 6, 241);
  const dx = 12 / 240;
  let area = 0;
  let peak = 0;
  for (const y of d.y) {
    area += y * dx;
    peak = Math.max(peak, y);
  }
  near(area, 1, 0.01, 'area');
  near(peak, 1 / Math.sqrt(2 * Math.PI), 0.02, 'peak');
  assert.equal(d.n, 50000);
});

ok('kde of a subset scaled to the whole stays under it', () => {
  const v = normals(5000, 11);
  const all = kde(v, -5, 5, 101);
  const idx = Uint32Array.from({ length: 2500 }, (_, i) => i * 2);
  const half = kde(v, -5, 5, 101, all.bw, idx, 5000);
  let area = 0;
  for (const y of half.y) area += y * 0.1;
  near(area, 0.5, 0.02, 'share');
});

ok('groupStats: counts, quartiles and violin peak per category', () => {
  const v = new Float32Array(300);
  const codes = new Uint8Array(300);
  for (let i = 0; i < 300; i++) {
    codes[i] = i % 3 === 2 ? 255 : i % 3; // code 2 never used, 255 = NA
    v[i] = codes[i] === 1 ? 100 + i : i;
  }
  v[3] = NaN; // dropped
  const g = groupStats(v, codes, 3);
  assert.equal(g.length, 2);
  assert.equal(g[0].code, 0);
  assert.equal(g[0].n, 99);
  assert.equal(g[1].n, 100);
  assert.equal(g[1].min, 101);
  assert.equal(g[1].max, 398);
  near(g[1].q50, 249.5, 1e-9);
  assert.ok(g[0].q25 < g[0].q50 && g[0].q50 < g[0].q75);
  assert.equal(Math.max(...g[0].shape), 1);
  assert.ok(g[0].idx.every((i) => codes[i] === 0));
  // a constant group: a flat violin
  const c = groupStats(new Float32Array(4).fill(2), new Uint8Array(4), 1);
  assert.ok(c[0].shape.every((x) => x === 1));
});


ok('groupSelection: the selected cells\' violin on the group\'s own scale (width = selected share)', () => {
  const n = 6000;
  const v = normals(n, 7);
  const codes = new Uint8Array(n);
  for (let i = 0; i < n; i++) codes[i] = i % 3;
  const gs = groupStats(v, codes, 3);
  const g = gs[1];
  // all of the group selected: the same shape
  const all = new Uint8Array(n);
  for (let i = 0; i < n; i++) all[i] = codes[i] === 1 ? 1 : 0;
  const sa = groupSelection(v, g, all);
  assert.equal(sa.n, g.n);
  for (let k = 0; k < sa.shape.length; k++) near(sa.shape[k], g.shape[k], 1e-9, `all selected k=${k}`);
  // every 10th cell of the group (spread over the values): about a tenth of the width everywhere the group has cells
  const tenth = new Uint8Array(n);
  let m = 0;
  for (let j = 0; j < g.idx.length; j++) if (j % 10 === 0) (tenth[g.idx[j]] = 1), m++;
  const st = groupSelection(v, g, tenth);
  assert.equal(st.n, m);
  for (let k = 14; k < 35; k++) near(st.shape[k] / g.shape[k], m / g.n, 0.03, `a tenth selected k=${k}`);
  // the share is a share of the group: a selection covering the upper half of the values has the outer width there
  // and none below the median (a smoothing tail aside)
  const upper = new Uint8Array(n);
  for (let j = 0; j < g.idx.length; j++) if (v[g.idx[j]] > g.q50) upper[g.idx[j]] = 1;
  const su = groupSelection(v, g, upper);
  const top = Math.round(((g.q95 - g.min) / (g.max - g.min)) * (g.shape.length - 1));
  const bot = Math.round(((g.q05 - g.min) / (g.max - g.min)) * (g.shape.length - 1));
  near(su.shape[top] / g.shape[top], 1, 0.1, 'upper half selected: full width at the top');
  assert.ok(su.shape[bot] / g.shape[bot] < 0.05, 'upper half selected: none at the bottom');
  // another group's cells only: nothing; a flat (constant) group: the share as a flat width
  const none = groupSelection(v, g, all.map((a, i) => (codes[i] === 0 ? 1 : 0)));
  assert.equal(none.n, 0);
  assert.ok(none.shape.every((a) => a === 0));
  const cv = new Float32Array(10).fill(2);
  const cg = groupStats(cv, new Uint8Array(10), 1)[0];
  const half = new Uint8Array(10);
  half.fill(1, 0, 4);
  const sc = groupSelection(cv, cg, half);
  assert.ok(sc.shape.every((a) => Math.abs(a - 0.4) < 1e-12));
  // missing values are not in the group: the share is over its finite cells
  const w = Float32Array.from([1, 2, 3, NaN, 4, 5]);
  const wg = groupStats(w, new Uint8Array(6), 1)[0];
  assert.equal(groupSelection(w, wg, Uint8Array.from([1, 1, 0, 1, 0, 0])).n, 2);
});

ok('groupTip: the group label tooltip with the selected count', () => {
  assert.equal(groupTip('Select leiden = 3', null), 'Select leiden = 3');
  assert.equal(groupTip('Select leiden = 3', { n: 0, of: 1180 }), 'Select leiden = 3');
  assert.equal(groupTip('Select leiden = 3', { n: 412, of: 1180 }), 'Select leiden = 3 · 412 of 1,180 selected');
  assert.equal(groupTip('Select leiden = 3', { n: 12345, of: 123456 }), 'Select leiden = 3 · 12,345 of 123,456 selected');
});

ok('stride and jitter', () => {
  const idx = Uint32Array.from({ length: 1000 }, (_, i) => i);
  const s = stride(idx, 100);
  assert.equal(s.length, 100);
  assert.equal(s[1], 10);
  assert.equal(stride(idx, 5000), idx);
  for (let i = 0; i < 1000; i++) {
    const j = jitter(i);
    assert.ok(j >= -0.5 && j < 0.5);
    assert.equal(j, jitter(i));
  }
});

ok('range text and label', () => {
  assert.equal(countIn(Float32Array.from([1, 2, 3, NaN]), 1.5, 3), 2);
  assert.equal(rangeText(Math.log10(1671), true), '1,671');
  assert.equal(rangeText(-3.2949, false), '−3.29');
  assert.equal(rangeText(1234.4, false), '1,234');
  assert.equal(rangeLabel('total_counts', Math.log10(1671), Math.log10(4649), true), 'total_counts 1,671–4,649');
  assert.equal(rangeLabel('PC1', -3.294, 7.41, false), 'PC1 −3.29 to 7.41');
});

ok('strip draw order: the rank of a draw order, points sorted by it (deterministic), strided to the cap', () => {
  const order = Uint32Array.from([3, 0, 4, 1, 2]);
  assert.deepEqual(Array.from(drawRank(order)), [1, 3, 4, 0, 2]);
  const idx = Uint32Array.from([0, 1, 2, 3, 4]);
  assert.deepEqual(Array.from(stripOrder(idx, 10, drawRank(order))), [3, 0, 4, 1, 2]);
  // no rank: index order; the group's indices are not changed
  assert.deepEqual(Array.from(stripOrder(idx, 10, null)), [0, 1, 2, 3, 4]);
  assert.deepEqual(Array.from(idx), [0, 1, 2, 3, 4]);
  // capped: the strided subset (as stride), then ordered
  const big = Uint32Array.from({ length: 5000 }, (_, i) => i * 2);
  const rank = drawRank(Uint32Array.from({ length: 10000 }, (_, i) => 9999 - i));
  const a = stripOrder(big, 700, rank);
  const b = stripOrder(big, 700, rank);
  assert.equal(a.length, 700);
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.deepEqual(new Set(a), new Set(stride(big, 700)));
  for (let j = 1; j < a.length; j++) assert.ok(rank[a[j - 1]] < rank[a[j]]);
});

ok('Split by: two levels split halves on one center line, the first left', () => {
  const a = splitPlace(0, 2, 100);
  const b = splitPlace(1, 2, 100);
  assert.deepEqual([a.dx, a.side, b.dx, b.side], [0, -1, 0, 1]);
  assert.equal(a.hw, b.hw);
  assert.deepEqual([splitLevelAt(-10, 2, 100), splitLevelAt(10, 2, 100), splitLevelAt(60, 2, 100)], [0, 1, -1]);
  // one level (no split): the whole violin
  assert.deepEqual(splitPlace(0, 1, 100), { dx: 0, side: 0, hw: 42 });
});

ok('Split by: 3–8 levels dodged in category order inside the slot', () => {
  for (const n of [3, 5, 8]) {
    const p = Array.from({ length: n }, (_, l) => splitPlace(l, n, 120));
    assert.ok(p.every((q) => q.side === 0));
    for (let l = 1; l < n; l++) near(p[l].dx - p[l - 1].dx, (120 * 0.9) / n, 1e-9, 'even steps');
    near(p[0].dx + p[n - 1].dx, 0, 1e-9, 'centered');
    assert.ok(p.every((q) => Math.abs(q.dx) + q.hw <= 60), 'inside the slot');
    // the level under each center is that level
    p.forEach((q, l) => assert.equal(splitLevelAt(q.dx, n, 120), l));
  }
  assert.equal(splitLevelAt(59, 4, 120), -1, 'outside the levels');
});

ok('Split by: combined codes, gaps, small sub-groups', () => {
  const g = Uint8Array.from([0, 0, 0, 1, 1, 255, 1]);
  const s = Uint8Array.from([0, 1, 1, 1, 1, 0, 255]);
  const c = splitCodes(g, 2, s, 2);
  assert.deepEqual(Array.from(c), [0, 1, 1, 3, 3, 4, 4]);
  const v = Float32Array.from([1, 2, 3, 4, 5, 6, 7]);
  const units = groupStats(v, c, 4);
  // group 1 × level 0 has no cells: a gap (no unit)
  assert.deepEqual(units.map((u) => [u.code, u.n]), [[0, 1], [1, 2], [3, 2]]);
  assert.ok(units.every((u) => u.n < SPLIT_SMALL_N), 'under 3 cells: drawn as a median tick');
  assert.equal(units[1].q50, 2.5);
});

ok('Split by: the hover rows', () => {
  assert.deepEqual(splitRows({ name: 'leiden', value: '3' }, { name: 'condition', value: 'treated', code: 1 }, 1180, '2.41'), [
    { label: 'leiden', value: '3' },
    { label: 'condition', value: 'treated', swatch: 'var(--sc-cat-2)' },
    { label: 'n', value: '1,180' },
    { label: 'median', value: '2.41' },
  ]);
  assert.equal(splitRows({ name: 'g', value: 'a' }, { name: 's', value: 'x', code: 21 }, 1, '0')[1].swatch, 'var(--sc-cat-2)', 'the palette wraps at 20');
});

ok('camera JSON round trip', () => {
  const c = orbit(homeCamera(0.87, 1.5), 900, -40);
  const j = cameraToJSON(c);
  assert.ok(Math.abs(j.yaw) <= Math.PI + 1e-9);
  const back = cameraFromJSON(JSON.parse(JSON.stringify(j)));
  assert.ok(back && sameCamera(back, c, 1e-4), 'round trip');
  // wrapped yaw compares equal to the unwrapped one
  assert.ok(sameCamera({ ...c, yaw: c.yaw + 2 * Math.PI }, c));
});

ok('camera JSON rejects junk and clamps', () => {
  assert.equal(cameraFromJSON(null), null);
  assert.equal(cameraFromJSON({ yaw: 1, pitch: 0, dist: 2 }), null);
  assert.equal(cameraFromJSON({ yaw: 1, pitch: 0, dist: 'x', target: [0, 0, 0] }), null);
  assert.equal(cameraFromJSON({ yaw: 1, pitch: 0, dist: 2, target: [0, NaN, 0] }), null);
  const c = cameraFromJSON({ yaw: 0, pitch: 9, dist: 1e9, target: [0, 0, 0] });
  assert.ok(c.pitch < Math.PI / 2 && c.dist === DIST_MAX);
});

console.log(`plot math: ${checks} checks ok`);
