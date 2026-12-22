// Unit checks of the Next step button's rules (src/lib/state/nextStep.ts), pure.
//
//   node scripts/test-next-step.mjs
import assert from 'node:assert/strict';
import { keyAction, NAV_TEXT, navButtons, nextItem, nextName, nextPrimary, nextTip, prevItem, thenButton } from '../src/lib/state/nextStep.ts';
import { clockAt, lastRun, lastRunTip } from '../src/lib/state/lastRun.ts';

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
// Run is always primary (StepPanel: data-sc="btn-primary" on the Run button); only Next switches with nextPrimary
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

// ---- last run: the item of the latest successful History entry that ran a step (state/lastRun.ts)
// A model of steps.keyOf: the active workflow's slots (pca twice: "pca" is the first slot, "pca_2" the duplicate); steps
// outside the workflow resolve to their own name; load / merge are not steps (undefined); a slot the workflow lacks: null.
const STEPS = new Set(['qc', 'pca', 'neighbors', 'umap', 'cluster', 'de', 'doublets', 'Combine Doublet Calls', 'filter_rows', 'apply_label']);
const SLOTS = new Set(['pca_2']);
const keyOf = (e) => (!STEPS.has(e.step) ? undefined : !e.slot ? e.step : SLOTS.has(e.slot) ? e.slot : null);
const at = (h, m) => new Date(2026, 11, 7, h, m, 30).toISOString();
const E = (step, extra = {}) => ({ step, params: {}, status: 'success', ...extra });
const last = (hist) => lastRun(hist, keyOf, 'doublets');

ok('last run: after a run, the step just run', () => {
  assert.deepEqual(last([E('load'), E('qc', { time: at(14, 1) }), E('neighbors', { time: at(14, 3) })]), { key: 'neighbors', at: '14:03' });
});
ok('last run: a step outside the workflow counts (it moves on every run)', () => {
  assert.deepEqual(last([E('neighbors', { time: at(14, 3) }), E('de', { time: at(14, 6) })]), { key: 'de', at: '14:06' });
});
ok('last run: a failed or canceled run leaves it', () => {
  const hist = [E('qc'), E('neighbors', { time: at(14, 3) }), E('umap', { status: 'failed', error: 'x' }), E('cluster', { status: 'cancelled' })];
  assert.deepEqual(last(hist), { key: 'neighbors', at: '14:03' });
});
ok('last run: Keep / Drop and Label (data actions) leave it', () => {
  const hist = [E('neighbors', { time: at(14, 3) }), E('filter_rows', { time: at(14, 4) }), E('apply_label', { time: at(14, 5) })];
  assert.deepEqual(last(hist), { key: 'neighbors', at: '14:03' });
});
ok('last run: the hidden Combine call of Doublet Detection leaves it on the step that ran it', () => {
  const hist = [E('qc'), E('doublets', { time: at(14, 7) }), E('Combine Doublet Calls', { time: at(14, 7) })];
  assert.deepEqual(last(hist), { key: 'doublets', at: '14:07' });
});
ok('last run: the user\'s own Combine and Drop doublets mark Doublet Detection, at their time', () => {
  const run = [E('qc'), E('doublets', { time: at(14, 7) }), E('Combine Doublet Calls', { time: at(14, 7) }), E('umap', { time: at(14, 9) })];
  assert.deepEqual(last([...run, E('Combine Doublet Calls', { time: at(14, 12) })]), { key: 'doublets', at: '14:12' });
  const drop = E('filter_rows', { params: { filters: { doublet_label: { isin: ['doublet'] } }, n: 5, drop: true }, time: at(14, 13) });
  assert.deepEqual(last([...run, drop]), { key: 'doublets', at: '14:13' });
  // a Keep / Drop on other columns still leaves it
  const keep = E('filter_rows', { params: { filters: { leiden: { isin: ['1'] } }, n: 5, drop: false }, time: at(14, 14) });
  assert.deepEqual(last([...run, keep]), { key: 'umap', at: '14:09' });
  // a Combine right after the detection run is sclab's own; a failed Combine leaves it
  assert.deepEqual(last([...run.slice(0, 3), E('Combine Doublet Calls', { status: 'failed', time: at(14, 15) })]), { key: 'doublets', at: '14:07' });
  // no detection run in History (calls from an opened file): nothing to mark
  assert.deepEqual(last([E('qc', { time: at(9, 1) }), E('Combine Doublet Calls', { time: at(9, 2) })]), { key: 'qc', at: '09:01' });
});
ok('last run: load and merge do not count', () => {
  assert.equal(last([E('load')]), null);
  assert.deepEqual(last([E('qc', { time: at(9, 5) }), E('load'), E('merge')]), { key: 'qc', at: '09:05' });
});
ok('last run: after a restore or open, History is shorter and the marker moves back', () => {
  const hist = [E('qc', { time: at(14, 1) }), E('pca', { time: at(14, 2) }), E('neighbors', { time: at(14, 3) })];
  assert.equal(last(hist)?.key, 'neighbors');
  assert.equal(last(hist.slice(0, 2))?.key, 'pca'); // Stop's restore / Undo
  assert.equal(last([]), null); // a dataset with no runs
  assert.equal(last(hist.slice(0, 1))?.key, 'qc'); // an opened dataset: from its saved History
});
ok('last run: a duplicate slot marks its own chip, not the step\'s first slot', () => {
  assert.equal(last([E('pca', { time: at(14, 2) }), E('pca', { slot: 'pca_2', time: at(14, 8) })])?.key, 'pca_2');
  assert.equal(last([E('pca', { slot: 'pca_2', time: at(14, 2) }), E('pca', { time: at(14, 8) })])?.key, 'pca');
});
ok('last run: a slot the active workflow lacks gives no marker (not an older step)', () => {
  assert.equal(last([E('qc', { time: at(14, 1) }), E('pca', { slot: 'gone', time: at(14, 2) })]), null);
});
ok('last run: an entry without a time still marks, with no time', () => {
  assert.deepEqual(last([E('qc')]), { key: 'qc', at: '' });
  assert.equal(clockAt(undefined), '');
  assert.equal(clockAt('not a date'), '');
});
ok('last run: tooltip text', () => {
  assert.equal(lastRunTip('14:03'), 'Last run · 14:03');
  assert.equal(lastRunTip(''), 'Last run');
});


// ---- Previous / Next in the header, the button beside Run, keys (designer spec 2026-12-17)
ok('previous: the slot before; none first or outside the row', () => {
  assert.equal(prevItem(row, 'pca')?.key, 'qc');
  assert.equal(prevItem(row, 'qc'), null);
  assert.equal(prevItem(row, 'de'), null);
});
ok('header chevrons: tooltips name the target and the key; ends disabled with their tooltip; none outside the row', () => {
  const qcNav = navButtons(row, 'qc');
  assert.deepEqual([qcNav.prev.item, qcNav.prev.tip, qcNav.next.item.key, qcNav.next.tip], [null, 'First step', 'pca', 'Next: pca · ]']);
  const last = navButtons(row, 'cluster');
  assert.deepEqual([last.prev.tip, last.next.item, last.next.tip], ['Previous: umap · [', null, 'Last step']);
  assert.equal(navButtons(row, 'de'), null);
});
ok('beside Run: "Run, then X" idle, "Queue, then X" busy, plain "Next · X" when done and unchanged, none last', () => {
  const nx = { key: 'pca', label: 'PCA' };
  assert.deepEqual(thenButton(nx, { done: false, changed: false, queue: false, mac: false }), { label: 'Run, then PCA', tip: 'Runs this step and opens PCA · Ctrl+Shift+Enter', run: true });
  assert.deepEqual(thenButton(nx, { done: true, changed: true, queue: true, mac: true }), { label: 'Queue, then PCA', tip: 'Queues this step and opens PCA · ⇧⌘↵', run: true });
  assert.deepEqual(thenButton(nx, { done: true, changed: false, queue: true, mac: false }), { label: 'Next · PCA', tip: 'Opens PCA · Ctrl+Shift+Enter runs this step again first', run: false });
  assert.equal(thenButton(null, { done: false, changed: false, queue: false, mac: false }), null);
});
ok('keys: Ctrl/⌘+Enter, Ctrl/⌘+Shift+Enter, [ and ] outside fields, no plain Shift+Enter', () => {
  const k = (key, o = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });
  assert.equal(keyAction(k('Enter', { ctrlKey: true }), true, false), 'primary');
  assert.equal(keyAction(k('Enter', { metaKey: true, shiftKey: true }), false, true), 'then');
  // Mod is ⌘ on a Mac (Ctrl does nothing there), Ctrl elsewhere
  assert.equal(keyAction(k('Enter', { ctrlKey: true }), false, true), null);
  assert.equal(keyAction(k('Enter', { metaKey: true }), false, false), null);
  assert.equal(keyAction(k('Enter', { shiftKey: true }), false), null);
  assert.equal(keyAction(k(']'), false), 'next');
  assert.equal(keyAction(k('['), true), null);
  assert.deepEqual([NAV_TEXT.runKeys(true), NAV_TEXT.runKeys(false), NAV_TEXT.thenKeys(true), NAV_TEXT.thenKeys(false)], ['⌘↵', 'Ctrl+Enter', '⇧⌘↵', 'Ctrl+Shift+Enter']);
});

console.log(`${checks} checks passed`);
