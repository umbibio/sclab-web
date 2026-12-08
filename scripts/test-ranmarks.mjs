// Unit checks of the earlier-step marks after Keep / Drop (src/lib/state/ranmarks.ts), pure from the history.
//
//   node scripts/test-ranmarks.mjs
import assert from 'node:assert/strict';
import { keptToast, ranLine, ranMarks, ranOnText, ranTip, runKey } from '../src/lib/state/ranmarks.ts';

let checks = 0;
const ok = (name, fn) => {
  fn();
  checks++;
  console.log(`ok ${name}`);
};

const run = (step, before, after, extra = {}) => ({ step, params: {}, status: 'success', shape_before: [before, 100], shape_after: [after, 100], ...extra });
const keep = (before, after, extra = {}) => run('filter_rows', before, after, extra);
const entries = (h, n) => [...ranMarks(h, n)];

ok('no filter: nothing marked', () => {
  assert.deepEqual(entries([run('QC', 100, 100), run('PCA', 100, 100)], 100), []);
});
ok('marks only steps that ran before a successful filter_rows', () => {
  const h = [run('QC', 11834, 11834), run('PCA', 11834, 11834), keep(11834, 2340), run('UMAP', 2340, 2340)];
  assert.deepEqual(entries(h, 2340), [['QC', 11834], ['PCA', 11834]]);
});
ok('rerun clears the mark', () => {
  const h = [run('QC', 11834, 11834), run('PCA', 11834, 11834), keep(11834, 2340), run('PCA', 2340, 2340)];
  assert.deepEqual(entries(h, 2340), [['QC', 11834]]);
});
ok('a second Keep keeps the older count', () => {
  const h = [run('PCA', 11834, 11834), keep(11834, 2340), run('UMAP', 2340, 2340), keep(2340, 900)];
  assert.deepEqual(entries(h, 900), [['PCA', 11834], ['UMAP', 2340]]);
});
ok('a step rerun between two Keeps is marked with the newer count', () => {
  const h = [run('PCA', 11834, 11834), keep(11834, 2340), run('PCA', 2340, 2340), keep(2340, 900)];
  assert.deepEqual(entries(h, 900), [['PCA', 2340]]);
});
ok('slots: a non-first slot has its own key', () => {
  assert.equal(runKey({ step: 'PCA' }), 'PCA');
  assert.equal(runKey({ step: 'PCA', slot: 'pca_2' }), 'PCA|pca_2');
  const h = [run('PCA', 100, 100), run('PCA', 100, 100, { slot: 'pca_2' }), keep(100, 40), run('PCA', 40, 40, { slot: 'pca_2' })];
  assert.deepEqual(entries(h, 40), [['PCA', 100]]);
});
ok('failed and cancelled entries are ignored', () => {
  const h = [run('PCA', 100, 100), keep(100, 40, { status: 'failed' }), run('UMAP', 100, 100, { status: 'cancelled' })];
  assert.deepEqual(entries(h, 100), []);
  const h2 = [run('PCA', 100, 100), keep(100, 40), run('PCA', 40, 40, { status: 'failed' })];
  assert.deepEqual(entries(h2, 40), [['PCA', 100]]);
});
ok('apply_label and filter_rows are never marked', () => {
  const h = [run('apply_label', 100, 100), keep(100, 40), run('apply_label', 40, 40), keep(40, 10)];
  assert.deepEqual(entries(h, 10), []);
});
ok('apply_label alone does not mark', () => {
  assert.deepEqual(entries([run('PCA', 100, 100), run('apply_label', 100, 100)], 100), []);
});
ok('a step whose count equals the current one is not marked', () => {
  assert.deepEqual(entries([run('PCA', 100, 100), keep(100, 100)], 100), []);
});
ok('entries without a shape are skipped', () => {
  const h = [{ step: 'PCA', params: {} }, keep(100, 40)];
  assert.deepEqual(entries(h, 40), []);
});
ok('wording', () => {
  assert.equal(ranOnText(11834), 'Ran on 11,834\u00a0cells');
  assert.equal(ranTip(11834), 'Ran on 11,834\u00a0cells · rerun to update');
  assert.equal(ranLine(11834, 2340), 'Ran on 11,834\u00a0cells · now 2,340 · rerun to update');
  assert.equal(keptToast(false, 2340, 7, 11834), 'Kept 2,340\u00a0cells · 7\u00a0earlier steps ran on 11,834\u00a0cells');
});

console.log(`${checks} checks passed`);
