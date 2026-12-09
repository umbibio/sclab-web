// Unit checks of the plot math that runs without a DOM: the 1D distributions (src/lib/plot/dist1d.ts) and the 3D
// camera's serialization (src/lib/plot/camera3d.ts). Node strips the TypeScript types itself.
//
//   node scripts/test-plot-math.mjs
import assert from 'node:assert/strict';
import { autoBins, countIn, extent, groupStats, histogram, jitter, kde, padRange, quantile, rangeLabel, rangeText, silverman, stride, finiteSorted } from '../src/lib/plot/dist1d.ts';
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
