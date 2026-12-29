// Unit checks of the cell selection geometry (src/lib/plot/select.ts): box, lasso polygon and 1D range on typed
// arrays, how shapes combine, the speed on 1M cells, and the selection record (summary, "as code" or "as mask", the
// filter_rows params), the filter cards (masks, sclab filters, texts), the selection modifiers (keys, texts; union,
// subtract and intersect of parts as sclab filters or a mask with its reason, checked against a JS selection_mask on
// random part sequences) and the History text of the selection steps.
// Synthetic data only. Node strips the TypeScript types itself.
//
//   node scripts/test-select.mjs
import assert from 'node:assert/strict';
import {
  cardActive,
  cardFilter,
  cardMask,
  cardText,
  combine,
  countMask,
  formOf,
  fullText,
  inBox,
  inPolygon,
  inRange,
  bandRange,
  invertMask,
  isWholeRange,
  maskReason,
  modeOf,
  catPick,
  filterText,
  pickTip,
  selectionEntryText,
  summaryOf,
  toFilterParams,
} from '../src/lib/plot/select.ts';
import { BADGE, HINT_HELD, hintIdle, liveText, NO_SEL_TO_CHANGE, opOf } from '../src/lib/plot/selKeys.ts';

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
  assert.deepEqual(Array.from(combine(a, b, 'and')), [0, 1, 0, 0]);
  assert.deepEqual(Array.from(combine(null, b, 'and')), [0, 0, 0, 0]);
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
  const sel = (shapes) => ({ key: 'k', total: 3, mask, count: 2, shapes, filters: [] });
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
  assert.equal(summaryOf(mixed), 'box on UMAP − lasso on PCA');
  assert.equal(maskReason(mixed), 'subtraction');
  // 1D range: an obs column as a between filter, a component or gene as a mask
  const range = { type: 'range', column: 'total_counts', lo: 1200, hi: 3400, text: 'total_counts 1,200–3,400' };
  const r1 = sel([{ op: 'set', shape: range, on: 'total_counts', exact: true }]);
  assert.equal(modeOf(r1), 'code');
  assert.equal(summaryOf(r1), 'total_counts 1,200–3,400');
  assert.deepEqual(toFilterParams(r1), { filters: { total_counts: { between: [1200, 3400] } }, shape: null });
  const r2 = sel([{ op: 'set', shape: { ...range, column: null, text: 'PC1 0–2' }, on: 'PC1', exact: false }]);
  assert.equal(modeOf(r2), 'mask');
});

ok('filter cards: inactive until edited; masks, sclab filters, texts', () => {
  const cat = { kind: 'categorical', codes: Uint8Array.from([0, 1, 2, 3, 255, 1]), categories: ['0', '1', '2', '3'], counts: [1, 2, 1, 1], na_code: 255, n_na: 1, column: 'leiden' };
  const c0 = { column: 'leiden', t: 'cat', values: [], open: true };
  assert.equal(cardActive(c0, cat), false);
  assert.equal(cardMask(c0, cat), null);
  const c1 = { ...c0, values: ['2', '1', '0', 'gone'] };
  assert.equal(cardActive(c1, cat), true);
  assert.deepEqual(on(cardMask(c1, cat)), [0, 1, 2, 5]);
  assert.deepEqual(cardFilter(c1, cat), { isin: ['0', '1', '2'] }); // category order, values the column lost dropped
  assert.equal(cardText(c1, cat, 0), 'leiden 0–2');
  assert.equal(cardText({ ...c0, values: ['3'] }, cat, 0), 'leiden = 3');
  assert.equal(cardText({ ...c0, values: ['0', '3'] }, cat, 0), 'leiden in 0, 3');
  const bool = { kind: 'categorical', codes: Uint8Array.from([0, 1, 255]), categories: ['False', 'True'], counts: [1, 1], na_code: 255, n_na: 1, column: 'is_doublet' };
  assert.deepEqual(cardFilter({ column: 'is_doublet', t: 'bool', values: ['True'], open: true }, bool), { isin: [true] });
  const num = { kind: 'numeric', values: Float32Array.from([0, 2.5, 5, 7.5, 10, NaN]), range: [0, 10], n_nan: 1, column: 'pct' };
  const n0 = { column: 'pct', t: 'num', lo: null, hi: null, open: true };
  assert.equal(cardActive(n0, num), false);
  assert.equal(cardActive({ ...n0, lo: 0, hi: 10 }, num), false, 'at the ends: inactive');
  const n1 = { ...n0, hi: 8 };
  assert.deepEqual(on(cardMask(n1, num)), [0, 1, 2, 3]);
  assert.deepEqual(cardFilter(n1, num), { le: 8 });
  assert.equal(cardText(n1, num, 1), 'pct ≤ 8.0');
  assert.deepEqual(cardFilter({ ...n0, lo: 2 }, num), { ge: 2 });
  assert.deepEqual(cardFilter({ ...n0, lo: 2, hi: 8 }, num), { between: [2, 8] });
  assert.equal(cardText({ ...n0, lo: 2, hi: 8 }, num, 0), 'pct 2–8');
  assert.equal(cardActive(n1, undefined), false, 'no data yet: not counted');
});

ok('record with filters: as code with the filters, mask reasons, texts', () => {
  const mask = Uint8Array.from([1, 0, 1]);
  const lasso = { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: [[0, 0], [1, 0], [0, 1]] };
  const L = { op: 'set', shape: lasso, on: 'UMAP', exact: true };
  const f1 = { column: 'leiden', filter: { isin: ['0', '1', '2', '3'] }, text: 'leiden 0–3' };
  const f2 = { column: 'pct', filter: { le: 8 }, text: 'pct ≤ 8.0' };
  const sel = (o) => ({ key: 'k', total: 3, mask, count: 2, shapes: [], range: null, filters: [], ...o });
  const a = sel({ shapes: [L], filters: [f1, f2] });
  assert.equal(modeOf(a), 'code');
  assert.deepEqual(toFilterParams(a), { filters: { leiden: f1.filter, pct: f2.filter }, shape: lasso });
  assert.equal(summaryOf(a), 'leiden 0–3 + 1 filter · lasso on UMAP');
  assert.equal(fullText(a), 'leiden 0–3 + pct ≤ 8.0 + lasso on UMAP');
  assert.equal(summaryOf(sel({ filters: [f1] })), 'leiden 0–3');
  assert.deepEqual(toFilterParams(sel({ filters: [f1] })), { filters: { leiden: f1.filter }, shape: null });
  // reasons
  assert.equal(maskReason(sel({ shapes: [L, { ...L, op: 'add', shape: { ...lasso, polygon: [[0, 0], [2, 0], [0, 2]] } }], filters: [f1] })), 'union of selections');
  assert.equal(maskReason(sel({ shapes: [{ ...L, exact: false, why: 'gene on an axis' }] })), 'gene on an axis');
  assert.equal(maskReason(sel({ shapes: [{ ...L, exact: false }] })), 'log axes');
  const pc = { op: 'set', shape: { type: 'range', column: null, lo: 1, hi: 2, text: 'PC1 1.00–2.00' }, on: 'PC1', exact: false, why: 'PC range' };
  assert.equal(maskReason(sel({ range: pc, filters: [f1] })), 'PC range');
  assert.equal(summaryOf(sel({ range: pc, filters: [f1] })), 'PC1 1.00–2.00 + 1 filter');
  // a range and a card on the same number column: one between, the bounds intersected
  const tc = { op: 'set', shape: { type: 'range', column: 'pct', lo: 1, hi: 9, text: 'pct 1–9' }, on: 'pct', exact: true };
  assert.deepEqual(toFilterParams(sel({ range: tc, filters: [f2] })), { filters: { pct: { between: [1, 8] } }, shape: null });
});

// ---------------------------------------------------------------- selection modifiers (union, subtract, intersect)

const keys = (o) => ({ shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...o });

ok('modifiers: keys → op (Alt > Ctrl/⌘ > Shift; Mac: ⌘ only), hint texts, badge, live messages', () => {
  assert.equal(opOf(keys({}), false), 'set');
  assert.equal(opOf(keys({ shiftKey: true }), false), 'add');
  assert.equal(opOf(keys({ altKey: true, shiftKey: true }), false), 'sub');
  assert.equal(opOf(keys({ ctrlKey: true }), false), 'and');
  assert.equal(opOf(keys({ metaKey: true }), false), 'set', 'Windows/Linux: Meta is not intersect');
  assert.equal(opOf(keys({ ctrlKey: true }), true), 'set', 'Mac: Ctrl+click is a right click, not intersect');
  assert.equal(opOf(keys({ metaKey: true, shiftKey: true }), true), 'and');
  assert.equal(opOf(keys({ ctrlKey: true, altKey: true }), false), 'sub');
  assert.equal(hintIdle(false), 'Drag to select · Shift add · Alt subtract · Ctrl intersect');
  assert.equal(hintIdle(true), 'Drag to select · ⇧ add · ⌥ subtract · ⌘ intersect');
  assert.deepEqual(HINT_HELD, { add: 'Add to selection', sub: 'Subtract from selection', and: 'Intersect with selection' });
  assert.equal(NO_SEL_TO_CHANGE, 'No selection to change');
  assert.deepEqual(BADGE, { set: '', add: '+', sub: '−', and: '∩' });
  assert.equal(liveText('add', 2340, 2680), 'Added 340 cells · 2,680 selected');
  assert.equal(liveText('sub', 2680, 2560), 'Removed 120 cells · 2,560 selected');
  assert.equal(liveText('and', 2560, 900), 'Kept 900 cells · 900 selected');
  assert.equal(liveText('set', 0, 900), '');
});

// parts of a record, in drawing order
const UBOX = { type: 'box', basis: 'X_umap', dims: [0, 1], x: [0, 1], y: [0, 1] };
const PBOX = { type: 'box', basis: 'X_pca', dims: [0, 1], x: [0, 1], y: [0, 1] };
const ULASSO = { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: [[0, 0], [1, 0], [0, 1]] };
const shp = (op, shape, on) => ({ op, shape, on, exact: true });
const rng = (op, column, lo, hi, o = {}) => ({ op, shape: { type: 'range', column, lo, hi, text: `${column} ${lo}–${hi}`, ...o }, on: column, exact: true });
const cat = (op, column, values) => ({ op, shape: { type: 'cats', column, values, text: values.length === 1 ? `${column} = ${values[0]}` : `${column} in ${values.join(', ')}` }, on: column, exact: true });
const rec = (shapes, filters = []) => ({ key: 'k', total: 3, mask: Uint8Array.from([1, 1, 0]), count: 2, shapes, filters });
const code = (shapes, filters) => {
  const f = formOf(rec(shapes, filters));
  assert.ok('form' in f, `expected as code, got mask (${f.why})`);
  return { filters: f.form.filters, shape: f.form.shape };
};
const why = (shapes, filters) => maskReason(rec(shapes, filters));

ok('ranges on one column: union of overlapping ranges, intersect, trim stay filters; disjoint or a gap is a mask', () => {
  assert.deepEqual(code([rng('set', 'tc', 100, 300), rng('add', 'tc', 200, 500)]), { filters: { tc: { between: [100, 500] } }, shape: null });
  assert.deepEqual(code([rng('set', 'tc', 100, 300), rng('add', 'tc', 300, 500)]), { filters: { tc: { between: [100, 500] } }, shape: null }, 'touching ranges');
  assert.equal(why([rng('set', 'tc', 100, 200), rng('add', 'tc', 300, 500)]), 'separate ranges');
  assert.deepEqual(code([rng('set', 'tc', 100, 300), rng('and', 'tc', 200, 500)]), { filters: { tc: { between: [200, 300] } }, shape: null });
  // subtract the top: [100, 200) as an inclusive bound just below 200
  const top = code([rng('set', 'tc', 100, 300), rng('sub', 'tc', 200, 500)]).filters.tc.between;
  assert.equal(top[0], 100);
  assert.ok(top[1] < 200 && top[1] > 199.9999999, `upper bound ${top[1]}`);
  const bottom = code([rng('set', 'tc', 100, 300), rng('sub', 'tc', 0, 150)]).filters.tc.between;
  assert.ok(bottom[0] > 150 && bottom[0] < 150.0000001 && bottom[1] === 300);
  assert.equal(why([rng('set', 'tc', 100, 300), rng('sub', 'tc', 150, 200)]), 'range with a gap');
  assert.equal(why([rng('set', 'tc', 100, 300), rng('add', 'pct', 1, 2)]), 'OR across columns');
  assert.deepEqual(code([rng('set', 'tc', 100, 300), rng('and', 'pct', 1, 2)]), { filters: { tc: { between: [100, 300] }, pct: { between: [1, 2] } }, shape: null });
});

ok('categories (a group label on a grouped 1D plot): isin joined, intersected, subtracted (not_in)', () => {
  assert.deepEqual(code([cat('set', 'leiden', ['3'])]), { filters: { leiden: { isin: ['3'] } }, shape: null });
  assert.deepEqual(code([cat('set', 'leiden', ['3']), cat('add', 'leiden', ['5'])]).filters, { leiden: { isin: ['3', '5'] } });
  assert.deepEqual(code([cat('set', 'leiden', ['3']), cat('add', 'leiden', ['5']), cat('sub', 'leiden', ['3'])]).filters, { leiden: { isin: ['5'] } });
  assert.deepEqual(code([cat('set', 'leiden', ['3']), cat('and', 'leiden', ['5'])]).filters, { leiden: { isin: [] } });
  assert.deepEqual(code([shp('set', ULASSO, 'UMAP'), cat('sub', 'leiden', ['3'])]), { filters: { leiden: { not_in: ['3'] } }, shape: ULASSO });
  const b = { op: 'set', shape: { type: 'cats', column: 'is_doublet', values: ['True'], bool: true, text: 'is_doublet = True' }, on: 'is_doublet', exact: true };
  assert.deepEqual(code([b]).filters, { is_doublet: { isin: [true] } });
  assert.equal(summaryOf(rec([cat('set', 'leiden', ['3']), cat('add', 'leiden', ['5'])])), 'leiden = 3 + leiden = 5');
});

// the legend's NA row, and an isin that takes the missing values too (a view link's)
const miss = (op, values = []) => ({ op, shape: { type: 'cats', column: 'leiden', values, missing: true, text: values.length ? `leiden in ${values.join(', ')} or NA` : 'leiden is NA' }, on: 'leiden', exact: true });

ok('the legend NA row (missing values): isna as code, "leiden is NA"; a category named "NA" stays isin', () => {
  const sel = rec([miss('set')]);
  assert.equal(modeOf(sel), 'code');
  assert.deepEqual(toFilterParams(sel), { filters: { leiden: { isna: true } }, shape: null });
  assert.deepEqual([summaryOf(sel), fullText(sel)], ['leiden is NA', 'leiden is NA']);
  assert.deepEqual(code([cat('set', 'leiden', ['NA'])]).filters, { leiden: { isin: ['NA'] } });
  assert.deepEqual(code([cat('set', 'leiden', ['NA']), miss('add')]).filters, { leiden: { isin: ['NA'], na: true } }, 'the "NA" category and the missing values are two things');
});

ok('categories and NA: isin with na, subtracted (not_in, notna), intersected', () => {
  assert.deepEqual(code([cat('set', 'leiden', ['1']), cat('add', 'leiden', ['3']), miss('add')]).filters, { leiden: { isin: ['1', '3'], na: true } });
  assert.deepEqual(code([miss('set'), cat('add', 'leiden', ['3'])]).filters, { leiden: { isin: ['3'], na: true } });
  assert.equal(summaryOf(rec([cat('set', 'leiden', ['3']), miss('add')])), 'leiden = 3 + leiden is NA');
  assert.deepEqual(code([miss('set', ['3']), cat('sub', 'leiden', ['3'])]).filters, { leiden: { isna: true } });
  assert.deepEqual(code([miss('set', ['3']), miss('sub')]).filters, { leiden: { isin: ['3'] } });
  assert.deepEqual(code([miss('set', ['3']), miss('and')]).filters, { leiden: { isna: true } });
  assert.deepEqual(code([miss('set', ['3']), cat('and', 'leiden', ['3'])]).filters, { leiden: { isin: ['3'] } });
  // all cells but the missing ones; all but a category (they stay)
  assert.deepEqual(code([shp('set', ULASSO, 'UMAP'), miss('sub')]).filters, { leiden: { notna: true } });
  assert.deepEqual(code([miss('set'), cat('sub', 'leiden', ['3'])]).filters, { leiden: { isna: true } });
  assert.deepEqual(code([cat('set', 'leiden', ['3']), miss('sub')]).filters, { leiden: { isin: ['3'] } });
  // not this category and not missing: no op says it
  assert.equal(why([shp('set', ULASSO, 'UMAP'), cat('sub', 'leiden', ['3']), miss('sub')]), 'missing values');
  // a card never takes the missing values
  const card = { column: 'leiden', filter: { isin: ['3'] }, text: 'leiden = 3' };
  assert.deepEqual(code([miss('set', ['1', '3'])], [card]).filters, { leiden: { isin: ['3'] } });
  // a boolean column
  const b = (values) => ({ op: 'set', shape: { type: 'cats', column: 'is_doublet', values, bool: true, missing: true, text: 'x' }, on: 'is_doublet', exact: true });
  assert.deepEqual(code([b([])]).filters, { is_doublet: { isna: true } });
  assert.deepEqual(code([b(['True'])]).filters, { is_doublet: { isin: [true], na: true } });
});

ok('words: "is" for missing, "=" for a category; a category "NA" is quoted beside missing values', () => {
  const data = (n_na) => ({ kind: 'categorical', column: 'phase', codes: Uint8Array.from([0, 1, n_na ? 255 : 0]), categories: ['G1', 'NA'], counts: [1, 1], na_code: 255, n_na });
  const card = (values) => ({ column: 'phase', t: 'cat', values, open: false });
  assert.deepEqual([cardText(card(['NA']), data(1), 0), cardText(card(['G1', 'NA']), data(1), 0)], ['phase = "NA"', 'phase in G1, "NA"']);
  assert.equal(cardText(card(['NA']), data(0), 0), 'phase = NA');
  assert.deepEqual([catPick('phase', data(1), 1).shape.text, catPick('phase', data(1), -1).shape.text, catPick('phase', data(0), 1).shape.text], ['phase = "NA"', 'phase is NA', 'phase = NA']);
  assert.deepEqual([pickTip('phase', null), pickTip('phase', '"NA"'), pickTip('phase', 'G1')], ['Select phase is NA', 'Select phase = "NA"', 'Select phase = G1']);
  assert.equal(filterText('phase', { isin: ['NA'], na: true }), 'phase in "NA" or NA');
});

ok('across views: a shape ∩ a 1D range or category stays code; shape combos and a shape ∪ a filter are masks', () => {
  assert.deepEqual(code([shp('set', ULASSO, 'UMAP'), rng('and', 'tc', 100, 300)]), { filters: { tc: { between: [100, 300] } }, shape: ULASSO });
  assert.deepEqual(code([rng('set', 'tc', 100, 300), shp('and', ULASSO, 'UMAP')]), { filters: { tc: { between: [100, 300] } }, shape: ULASSO }, '1D first, then Ctrl-lasso');
  assert.equal(summaryOf(rec([shp('set', ULASSO, 'UMAP'), cat('and', 'leiden', ['3'])])), 'lasso on UMAP ∩ leiden = 3');
  assert.equal(why([rng('set', 'tc', 100, 300), shp('add', ULASSO, 'UMAP')]), 'shape combined with a filter', '1D range, then Shift-lasso');
  assert.equal(summaryOf(rec([rng('set', 'tc', 100, 300), shp('add', ULASSO, 'UMAP')])), 'range on tc + lasso on UMAP');
  assert.equal(why([shp('set', ULASSO, 'UMAP'), shp('add', UBOX, 'UMAP')]), 'union of selections');
  assert.equal(why([shp('set', ULASSO, 'UMAP'), shp('add', PBOX, 'PCA')]), 'shapes on different plots');
  assert.equal(why([shp('set', ULASSO, 'UMAP'), shp('and', UBOX, 'UMAP')]), 'overlap of two shapes');
  assert.equal(why([shp('set', ULASSO, 'UMAP'), shp('and', PBOX, 'PCA')]), 'shapes on different plots');
  assert.equal(why([shp('set', ULASSO, 'UMAP'), shp('sub', UBOX, 'UMAP')]), 'subtraction');
  // the same shape added again changes nothing: still code
  assert.deepEqual(code([shp('set', ULASSO, 'UMAP'), shp('add', ULASSO, 'UMAP')]).shape, ULASSO);
  // a non-exact part: its own reason wins
  assert.equal(why([shp('set', ULASSO, 'UMAP'), { ...rng('and', null, 1, 2), exact: false, why: 'PC range' }]), 'PC range');
});

ok("subtract a range reaching the variable's end: one bound (no missing values), a gap otherwise", () => {
  const tr = (o) => rng('sub', 'tc', 500, 900, { ext: [10, 900], ...o });
  assert.ok(code([shp('set', ULASSO, 'UMAP'), tr({})]).filters.tc.le < 500);
  assert.ok('ge' in code([shp('set', ULASSO, 'UMAP'), rng('sub', 'tc', 0, 500, { ext: [10, 900] })]).filters.tc);
  assert.equal(why([shp('set', ULASSO, 'UMAP'), tr({ nan: true })]), 'range leaves out missing values', 'missing values would leave the mask');
  assert.equal(why([shp('set', ULASSO, 'UMAP'), tr({ ext: null })]), 'range with a gap', 'ends unknown');
  // filters only, then Alt-drag: all cells minus the range, ANDed with the card
  const f = { column: 'leiden', filter: { isin: ['0'] }, text: 'leiden = 0' };
  const sub0 = [rng('sub', 'tc', 500, 900, { ext: [10, 900] })];
  assert.ok('le' in code(sub0, [f]).filters.tc);
  assert.deepEqual(code(sub0, [f]).filters.leiden, { isin: ['0'] });
  assert.equal(summaryOf(rec(sub0, [f])), 'leiden = 0 · − tc 500–900');
});

ok('summaries: drawing order with + − ∩; more than 3 parts on the chip as "4 parts · UMAP, PCA"; History lists all', () => {
  const a = rec([shp('set', ULASSO, 'UMAP'), shp('add', UBOX, 'UMAP'), rng('add', 'total_counts', 1, 2)]);
  assert.equal(summaryOf(a), '2 shapes on UMAP + range on total_counts');
  const b = rec([shp('set', ULASSO, 'UMAP'), shp('sub', PBOX, 'PCA')]);
  assert.equal(summaryOf(b), 'lasso on UMAP − box on PCA');
  const c = rec([shp('set', ULASSO, 'UMAP'), shp('sub', PBOX, 'PCA'), rng('and', 'tc', 1, 2), cat('add', 'leiden', ['3'])]);
  assert.equal(summaryOf(c), '4 parts · UMAP, PCA, tc, leiden');
  assert.equal(fullText(c), 'lasso on UMAP − box on PCA ∩ range on tc + leiden = 3');
});

ok("random part sequences: whenever the record is code, sclab's filters and shape pick exactly the drawn cells", () => {
  // synthetic cells: an embedding, a count column (no missing), a fraction with missing values, a categorical
  let seed = 11;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  const n = 3000;
  const ux = new Float32Array(n);
  const uy = new Float32Array(n);
  const tc = new Float32Array(n);
  const pct = new Float32Array(n);
  const lei = new Array(n);
  for (let i = 0; i < n; i++) {
    ux[i] = rnd() * 10;
    uy[i] = rnd() * 10;
    tc[i] = Math.round(rnd() * 1000);
    pct[i] = rnd() < 0.1 ? NaN : rnd() * 20;
    lei[i] = rnd() < 0.1 ? null : String(Math.floor(rnd() * 6));
  }
  const cols = { tc, pct, leiden: lei };
  const ext = (v) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const a of v) if (Number.isFinite(a)) (lo = Math.min(lo, a)), (hi = Math.max(hi, a));
    return [lo, hi];
  };
  // sclab's selection_mask, in JS (pandas: a missing value passes only not_in, isna and an isin with na)
  const pass = (f, v) => {
    if (v === null || (typeof v === 'number' && Number.isNaN(v))) return 'not_in' in f || 'isna' in f || f.na === true;
    if ('isna' in f) return false;
    if ('notna' in f) return true;
    if ('between' in f) return v >= f.between[0] && v <= f.between[1];
    if ('ge' in f) return v >= f.ge;
    if ('le' in f) return v <= f.le;
    if ('isin' in f) return f.isin.includes(v);
    return !f.not_in.includes(v);
  };
  const evalForm = (form) => {
    const m = form.shape ? inBox(ux, uy, form.shape.x[0], form.shape.x[1], form.shape.y[0], form.shape.y[1]) : new Uint8Array(n).fill(1);
    for (const [c, f] of Object.entries(form.filters)) for (let i = 0; i < n; i++) if (m[i] && !pass(f, cols[c][i])) m[i] = 0;
    return m;
  };
  const ops = ['add', 'sub', 'and'];
  let asCode = 0;
  let asMask = 0;
  for (let t = 0; t < 600; t++) {
    const parts = [];
    let mask = null;
    const k = 1 + Math.floor(rnd() * 4);
    for (let j = 0; j < k; j++) {
      const op = j ? ops[Math.floor(rnd() * 3)] : 'set';
      const r = rnd();
      let part;
      let cells;
      if (r < 0.3) {
        const x0 = rnd() * 8;
        const y0 = rnd() * 8;
        const sh = { type: 'box', basis: 'X_umap', dims: [0, 1], x: [x0, x0 + 1 + rnd() * 4], y: [y0, y0 + 1 + rnd() * 4] };
        part = shp(op, sh, 'UMAP');
        cells = inBox(ux, uy, sh.x[0], sh.x[1], sh.y[0], sh.y[1]);
      } else if (r < 0.7) {
        const c = rnd() < 0.5 ? 'tc' : 'pct';
        const e = ext(cols[c]);
        const a = e[0] - 1 + rnd() * (e[1] - e[0] + 2);
        const b = Math.min(e[1] + 1, a + rnd() * (e[1] - e[0]) * 0.6);
        part = rng(op, c, a, b, { ext: e, nan: c === 'pct' });
        cells = inRange(cols[c], a, b);
      } else {
        const v = [String(Math.floor(rnd() * 6))];
        const q = rnd();
        // a category, the missing values, or both
        part = q < 0.6 ? cat(op, 'leiden', v) : miss(op, q < 0.85 ? [] : v);
        const has = part.shape.values;
        const na = !!part.shape.missing;
        cells = Uint8Array.from(lei, (x) => ((x === null ? na : has.includes(x)) ? 1 : 0));
      }
      mask = combine(mask, cells, op);
      parts.push(part);
    }
    const f = formOf({ key: 'k', total: n, mask, count: countMask(mask), shapes: parts, filters: [] });
    if ('why' in f) {
      asMask++;
      continue;
    }
    asCode++;
    const got = evalForm(f.form);
    let diff = 0;
    for (let i = 0; i < n; i++) if (got[i] !== mask[i]) diff++;
    assert.equal(diff, 0, `parts ${JSON.stringify(parts.map((p) => [p.op, p.shape.type, p.shape.column ?? '', p.shape.lo ?? p.shape.values ?? '']))} → ${JSON.stringify(f.form.filters)}`);
  }
  console.log(`   ${asCode} sequences as code (same cells), ${asMask} as mask`);
  assert.ok(asCode > 150 && asMask > 50, `${asCode} code, ${asMask} mask`);
});

ok('isWholeRange: the 1D band shows only while that one range is the whole selection', () => {
  const rg = (a, b) => ({ type: 'range', column: 'total_counts', lo: a, hi: b, text: `total_counts ${a}–${b}`, ext: [0, 1000], nan: false });
  const lassoS = { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: [[0, 0], [1, 0], [1, 1]] };
  const boxS = { type: 'box', basis: 'X_umap', dims: [0, 1], x: [0, 1], y: [0, 1] };
  const part = (op, shape) => ({ op, shape, on: 'x', exact: true });
  const r1 = rg(601, 686);
  const only = { shapes: [part('set', r1)] };
  assert.equal(isWholeRange(only, r1), true, 'the range alone');
  assert.equal(isWholeRange(null, r1), false, 'no selection');
  assert.equal(isWholeRange(only, undefined), false, 'no remembered range');
  // the remembered range after the selection became "lasso − box": no band
  assert.equal(isWholeRange({ shapes: [part('set', lassoS), part('sub', boxS)] }, r1), false, 'lasso − box');
  assert.equal(isWholeRange({ shapes: [part('set', lassoS)] }, r1), false, 'a lasso alone');
  // a range Ctrl-intersected into a composite: its band stays hidden
  const r2 = rg(10, 20);
  assert.equal(isWholeRange({ shapes: [part('set', lassoS), part('and', r2)] }, r2), false, 'range ∩ a shape');
  assert.equal(isWholeRange({ shapes: [part('set', r1), part('and', r2)] }, r1), false, 'two ranges');
  // an older record keeps its range apart from the shapes: that is a part too
  assert.equal(isWholeRange({ shapes: [], range: part('set', r1) }, r1), true, 'older record: the range alone');
  assert.equal(isWholeRange({ shapes: [part('set', lassoS)], range: part('set', r1) }, r1), false, 'older record: range ∩ shape');
});

ok('History text of filter_rows / apply_label entries', () => {
  const bn = (b) => (b === 'X_umap' ? 'UMAP' : b);
  const lasso = { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: [] };
  assert.equal(selectionEntryText('filter_rows', { filters: { leiden: { isin: ['0', '1', '2', '3'] } }, shape: lasso, n: 2340 }, bn), 'keep · 2,340\u00a0cells · leiden 0–3 + lasso on UMAP');
  assert.equal(selectionEntryText('filter_rows', { mask: { id: 'sel2', n_obs: 9, bits: 'xx' }, n: 120, drop: true }, bn), 'drop · 120\u00a0cells · cell mask');
  assert.equal(selectionEntryText('apply_label', { column: 'cell_type', label: 'T cells', n: 2340 }, bn), 'cell_type = T cells · 2,340\u00a0cells');
  assert.equal(selectionEntryText('apply_label', { column: 'is_doublet', label: true, n: 3 }, bn), 'is_doublet = True · 3\u00a0cells');
  assert.equal(selectionEntryText('apply_label', { column: 'cell_type', label: '', n: 12 }, bn), 'cell_type cleared · 12\u00a0cells');
  assert.equal(selectionEntryText('filter_rows', { filters: { leiden: { isna: true } }, n: 3 }, bn), 'keep · 3\u00a0cells · leiden is NA');
  assert.equal(selectionEntryText('filter_rows', { filters: { leiden: { isin: ['1', '3'], na: true } }, n: 3 }, bn), 'keep · 3\u00a0cells · leiden in 1, 3 or NA');
  assert.equal(selectionEntryText('filter_rows', { filters: { leiden: { isin: ['3'], na: true }, phase: { notna: true } }, n: 3 }, bn), 'keep · 3\u00a0cells · leiden in 3 or NA + phase is not NA');
  assert.equal(selectionEntryText('filter_rows', { filters: { leiden: { isin: ['NA'] } }, n: 3 }, bn), 'keep · 3\u00a0cells · leiden = NA');
  assert.equal(selectionEntryText('filter_rows', { index: ['a'] }, bn), null);
  assert.equal(selectionEntryText('QC', { min_counts: 1 }, bn), null);
});

ok('bandRange: a drag along one axis of a plot of obs columns or genes', () => {
  const raw = Float32Array.from([1, 10, 100, 1000, NaN, 50]);
  // linear: the cells with the values in the ends (either drag direction), an obs column as sclab's between
  const lin = bandRange({ column: 'total_counts', name: 'total_counts', scale: 'linear', lo: 60, hi: 5, raw });
  assert.deepEqual([...lin.cells], [0, 1, 0, 0, 0, 1]);
  assert.deepEqual([lin.shape.type, lin.shape.column, lin.shape.lo, lin.shape.hi, lin.shape.ext, lin.shape.nan], ['range', 'total_counts', 5, 60, [1, 1000], true]);
  assert.deepEqual(toFilterParams({ key: 'k', total: 6, mask: lin.cells, count: 2, shapes: [{ op: 'set', shape: lin.shape, on: 'x', exact: true }], filters: [] }).filters, { total_counts: { between: [5, 60] } });
  // log axis: the ends are log10, the range goes back to values
  const log = bandRange({ column: 'total_counts', name: 'total_counts', scale: 'log', lo: 1, hi: 2, raw });
  assert.deepEqual([log.shape.lo, log.shape.hi], [10, 100]);
  assert.deepEqual([...log.cells], [0, 1, 1, 0, 0, 1]);
  // a gene on the axis: no column (a mask)
  assert.equal(bandRange({ column: null, name: 'CD3E', scale: 'linear', lo: 0, hi: 2, raw }).shape.column, null);
});

console.log(`${checks} checks passed`);
