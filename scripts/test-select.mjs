// Unit checks of the cell selection geometry (src/lib/plot/select.ts): box, lasso polygon and 1D range on typed
// arrays, how shapes combine, the speed on 1M cells, and the selection record (summary, "as code" or "as mask", the
// filter_rows params). Synthetic data only. Node strips the TypeScript types itself.
//
//   node scripts/test-select.mjs
import assert from 'node:assert/strict';
import { combine, countMask, inBox, inPolygon, inRange, invertMask, modeOf, summaryOf, toFilterParams } from '../src/lib/plot/select.ts';

let checks = 0;
const ok = (name, fn) => {
  fn();
  checks++;
  console.log(`ok ${name}`);
};
const on = (m) => Array.from(m).flatMap((v, i) => (v ? [i] : []));

// a 5×5 grid of cells at integer coordinates 0..4, then two NaN cells
const gx = [];
const gy = [];
for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) gx.push(i), gy.push(j);
gx.push(NaN, 2);
gy.push(2, NaN);
const X = Float32Array.from(gx);
const Y = Float32Array.from(gy);
const id = (i, j) => j * 5 + i;

ok('box: inclusive ends, either order, NaN excluded', () => {
  const m = inBox(X, Y, 1, 2, 1, 2);
  assert.deepEqual(on(m), [id(1, 1), id(2, 1), id(1, 2), id(2, 2)]);
  assert.deepEqual(on(inBox(X, Y, 2, 1, 2, 1)), on(m));
  assert.equal(m[25], 0);
  assert.equal(m[26], 0);
  assert.equal(countMask(inBox(X, Y, -1, 10, -1, 10)), 25);
});

ok('box: zero width or height, or NaN ends, takes none', () => {
  assert.equal(countMask(inBox(X, Y, 2, 2, 0, 4)), 0);
  assert.equal(countMask(inBox(X, Y, 0, 4, 3, 3)), 0);
  assert.equal(countMask(inBox(X, Y, NaN, 4, 0, 4)), 0);
});

ok('lasso: fewer than 3 vertices takes none', () => {
  assert.equal(countMask(inPolygon(X, Y, [])), 0);
  assert.equal(countMask(inPolygon(X, Y, [[0, 0]])), 0);
  assert.equal(countMask(inPolygon(X, Y, [[0, 0], [4, 4]])), 0);
  // 3 vertices of which one NaN: 2 finite
  assert.equal(countMask(inPolygon(X, Y, [[0, 0], [4, 0], [NaN, 4]])), 0);
});

ok('lasso: collinear (zero area) takes none', () => {
  assert.equal(countMask(inPolygon(X, Y, [[0, 0], [2, 2], [4, 4]])), 0);
  assert.equal(countMask(inPolygon(X, Y, [[0, 2], [2, 2], [4, 2]])), 0);
});

ok('lasso: square around the centre, closed implicitly, NaN excluded', () => {
  const m = inPolygon(X, Y, [[0.5, 0.5], [3.5, 0.5], [3.5, 3.5], [0.5, 3.5]]);
  const want = [];
  for (let j = 1; j <= 3; j++) for (let i = 1; i <= 3; i++) want.push(id(i, j));
  assert.deepEqual(on(m), want);
  assert.equal(m[25] + m[26], 0);
});

ok('lasso: concave (U shape) leaves the notch out; vertex order does not matter', () => {
  // a U: x 0.5..3.5, y 0.5..3.5, notch x 1.5..2.5 from y 1.5 up
  const U = [[0.5, 0.5], [3.5, 0.5], [3.5, 3.5], [2.5, 3.5], [2.5, 1.5], [1.5, 1.5], [1.5, 3.5], [0.5, 3.5]];
  const m = inPolygon(X, Y, U);
  assert.equal(m[id(2, 1)], 1);
  assert.equal(m[id(2, 2)], 0);
  assert.equal(m[id(2, 3)], 0);
  assert.equal(m[id(1, 3)], 1);
  assert.equal(m[id(3, 3)], 1);
  assert.deepEqual(on(inPolygon(X, Y, [...U].reverse())), on(m));
});

ok('lasso: self-intersecting (bow tie) by even-odd', () => {
  const m = inPolygon(X, Y, [[0, 0.5], [4, 3.5], [4, 0.5], [0, 3.5]]);
  // left and right lobes in, the crossing point's column at y=1 and y=3 out
  assert.equal(m[id(1, 2)], 1);
  assert.equal(m[id(3, 2)], 1);
  assert.equal(m[id(2, 1)], 0);
  assert.equal(m[id(2, 3)], 0);
});

ok('lasso agrees with a plain ray cast on random points and a random star polygon', () => {
  let s = 7;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  const n = 20000;
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) (x[i] = rnd() * 2 - 1), (y[i] = rnd() * 2 - 1);
  const poly = [];
  for (let k = 0; k < 300; k++) {
    const a = (k / 300) * 2 * Math.PI;
    const r = 0.3 + 0.6 * rnd();
    poly.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  const m = inPolygon(x, y, poly);
  let diff = 0;
  for (let i = 0; i < n; i++) {
    let inside = false;
    for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) {
      const [xk, yk] = poly[k];
      const [xj, yj] = poly[j];
      if (yk > y[i] !== yj > y[i] && x[i] < ((xj - xk) * (y[i] - yk)) / (yj - yk) + xk) inside = !inside;
    }
    if (inside !== !!m[i]) diff++;
  }
  assert.equal(diff, 0);
  assert.ok(countMask(m) > 1000);
});

ok('range: inclusive, NaN excluded', () => {
  const v = Float32Array.from([0, 1, 2, NaN, 3, 4]);
  assert.deepEqual(on(inRange(v, 1, 3)), [1, 2, 4]);
  assert.equal(countMask(inRange(v, 5, 6)), 0);
});

ok('combine: replace, add (union), subtract; invert', () => {
  const a = Uint8Array.from([1, 1, 0, 0]);
  const b = Uint8Array.from([0, 1, 1, 0]);
  assert.deepEqual(Array.from(combine(a, b, 'set')), [0, 1, 1, 0]);
  assert.deepEqual(Array.from(combine(a, b, 'add')), [1, 1, 1, 0]);
  assert.deepEqual(Array.from(combine(a, b, 'sub')), [1, 0, 0, 0]);
  assert.deepEqual(Array.from(combine(null, b, 'add')), [0, 1, 1, 0]);
  assert.deepEqual(Array.from(combine(null, b, 'sub')), [0, 0, 0, 0]);
  assert.deepEqual(Array.from(invertMask(a)), [0, 0, 1, 1]);
});

ok('1M cells: box and a 400-vertex lasso in well under a second each', () => {
  const n = 1_000_000;
  let s = 3;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) (x[i] = rnd() * 20 - 10), (y[i] = rnd() * 20 - 10);
  const poly = [];
  for (let k = 0; k < 400; k++) {
    const a = (k / 400) * 2 * Math.PI;
    const r = 6 + 2 * Math.sin(7 * a);
    poly.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  let t = performance.now();
  const mb = inBox(x, y, -5, 5, -5, 5);
  const tb = performance.now() - t;
  t = performance.now();
  const ml = inPolygon(x, y, poly);
  const tl = performance.now() - t;
  console.log(`   box ${tb.toFixed(0)} ms (${countMask(mb)} cells) · lasso ${tl.toFixed(0)} ms (${countMask(ml)} cells)`);
  assert.ok(tb < 500 && tl < 1000, `box ${tb} ms, lasso ${tl} ms`);
  // area of r = 6 + 2 sin 7a is π(36 + 2) ≈ 119.4 of 400: ~29.8%
  const frac = countMask(ml) / n;
  assert.ok(Math.abs(frac - (Math.PI * 38) / 400) < 0.01, `lasso share ${frac}`);
});

ok('record: one exact shape as code, anything else as mask; summaries', () => {
  const mask = Uint8Array.from([1, 0, 1]);
  const box = { type: 'box', basis: 'X_umap', dims: [0, 1], x: [0, 1], y: [2, 3] };
  const sel = (shapes) => ({ key: 'k', total: 3, mask, count: 2, shapes, filters: {} });
  const one = sel([{ op: 'set', shape: box, on: 'UMAP', exact: true }]);
  assert.equal(modeOf(one), 'code');
  assert.equal(summaryOf(one), 'box on UMAP');
  assert.deepEqual(toFilterParams(one), { filters: {}, shape: box });
  // log axes (not exact)
  const logd = sel([{ op: 'set', shape: { ...box, basis: undefined, dims: ['total_counts', 'n_genes'] }, on: 'total_counts × n_genes', exact: false }]);
  assert.equal(modeOf(logd), 'mask');
  assert.equal(toFilterParams(logd).mask, mask);
  // two shapes: a mask
  const lasso = { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: [[0, 0], [1, 0], [0, 1]] };
  const two = sel([{ op: 'set', shape: box, on: 'UMAP', exact: true }, { op: 'add', shape: lasso, on: 'UMAP', exact: true }]);
  assert.equal(modeOf(two), 'mask');
  assert.equal(summaryOf(two), '2 shapes on UMAP');
  const mixed = sel([{ op: 'set', shape: box, on: 'UMAP', exact: true }, { op: 'sub', shape: lasso, on: 'PCA', exact: true }]);
  assert.equal(summaryOf(mixed), '2 shapes');
  // 1D range: an obs column as a between filter, a component or gene as a mask
  const range = { type: 'range', column: 'total_counts', lo: 1200, hi: 3400, text: 'total_counts 1,200–3,400' };
  const r1 = sel([{ op: 'set', shape: range, on: 'total_counts', exact: true }]);
  assert.equal(modeOf(r1), 'code');
  assert.equal(summaryOf(r1), 'total_counts 1,200–3,400');
  assert.deepEqual(toFilterParams(r1), { filters: { total_counts: { between: [1200, 3400] } }, shape: null });
  const r2 = sel([{ op: 'set', shape: { ...range, column: null, text: 'PC1 0–2' }, on: 'PC1', exact: false }]);
  assert.equal(modeOf(r2), 'mask');
});

console.log(`${checks} checks passed`);
