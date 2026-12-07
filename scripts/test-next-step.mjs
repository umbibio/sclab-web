// Unit checks of the Next step button's rules (src/lib/state/nextStep.ts), pure.
//
//   node scripts/test-next-step.mjs
import assert from 'node:assert/strict';
import { nextItem, nextName, nextPrimary, nextTip } from '../src/lib/state/nextStep.ts';

let checks = 0;
const ok = (name, fn) => {
  fn();
  checks++;
  console.log(`ok ${name}`);
};

// the row as steps.row gives it: the slots whose `when` holds, so a failing slot is not in it
const row = ['qc', 'pca', 'neighbors', 'umap', 'cluster'].map((key) => ({ key, label: key }));
const rowSkipping = row.filter((i) => i.key !== 'neighbors'); // "neighbors" has a failing `when`

ok('next is the slot after the open one', () => {
  assert.equal(nextItem(row, 'qc', false)?.key, 'pca');
  assert.equal(nextItem(row, 'umap', false)?.key, 'cluster');
});
ok('next skips a slot whose when fails', () => {
  assert.equal(nextItem(rowSkipping, 'pca', false)?.key, 'umap');
});
ok('last step in the row: none', () => {
  assert.equal(nextItem(row, 'cluster', false), null);
  assert.equal(nextItem(rowSkipping, 'cluster', false), null);
});
ok('a step outside the row: none (All steps, or its when fails)', () => {
  assert.equal(nextItem(row, 'de', false), null);
  assert.equal(nextItem(rowSkipping, 'neighbors', false), null);
  assert.equal(nextItem([], 'qc', false), null);
  assert.equal(nextItem(row, '', false), null);
});
ok('view only: none', () => {
  assert.equal(nextItem(row, 'qc', true), null);
});
ok('emphasis: Next is primary only after a current success', () => {
  assert.equal(nextPrimary('ok', 0), true);
});
ok('emphasis: Run is primary when never run, failed, cancelled or unavailable', () => {
  for (const st of ['ready', 'failed', 'cancelled', 'unavailable', 'running']) assert.equal(nextPrimary(st, 0), false, st);
});
ok('emphasis: a ran-on mark (out of date after Keep / Drop) keeps Run primary', () => {
  assert.equal(nextPrimary('ok', 11834), false);
});
ok('emphasis: Run primary while this step runs', () => {
  assert.equal(nextPrimary('ok', 0, true), false);
});
ok('name: up to 24 characters stays whole, no tooltip', () => {
  const s = 'a'.repeat(24);
  assert.equal(nextName(s), s);
  assert.equal(nextTip(s), '');
  assert.equal(nextName('Neighbors · integrated'), 'Neighbors · integrated');
});
ok('name: past 24 characters is cut with an ellipsis, full name in the tooltip', () => {
  assert.equal(nextName('a'.repeat(25)), `${'a'.repeat(24)}…`);
  const s = 'Differential expression · pseudobulk';
  assert.equal(nextName(s), 'Differential expression…');
  assert.equal(nextTip(s), s);
});

console.log(`${checks} checks passed`);
