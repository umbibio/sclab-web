// Unit checks of the step queue's model (src/lib/state/queueModel.ts), pure: order, what each step needs first,
// reorder validity, the cascade on failure or Stop, promises.
//
//   node scripts/test-queue-model.mjs
import assert from 'node:assert/strict';
import {
  anyPromise,
  dependents,
  moved,
  moveRefusal,
  needsOf,
  ordinal,
  outputNames,
  promised,
  QUEUE_TEXT,
  sourceSlot,
  widthParam,
} from '../src/lib/state/queueModel.ts';

let checks = 0;
const ok = (name, fn) => {
  fn();
  checks++;
  console.log(`ok ${name}`);
};

const step = (key, o = {}) => ({ key, label: o.label ?? key.toUpperCase(), names: o.names ?? [o.label ?? key.toUpperCase()], outputs: o.outputs ?? [], refs: o.refs ?? [], inputs: o.inputs ?? [], reason: o.reason ?? null });
const PRE = step('preprocess', { label: 'Preprocess', inputs: [{ location: { layers: ['counts'] } }], outputs: [{ location: { X: 'X', var: ['highly_variable'], uns: ['log1p', 'hvg'] } }] }); // no kind: a write that is not a result
const PCA = step('pca', { label: 'PCA', inputs: [{ location: { X: 'X' } }], outputs: [{ kind: 'embedding', location: { obsm: 'X_pca', varm: 'PCs', uns: 'pca' } }] });
const NB = step('neighbors', { label: 'Neighbors', inputs: [{ location: { obsm: 'X_pca' } }], outputs: [{ kind: 'graph', location: { obsp: ['connectivities', 'distances'], uns: 'neighbors' } }] });
const GRAPH = [{ location: { obsp: ['connectivities'], uns: 'neighbors' } }];
const UMAP = step('umap', { label: 'UMAP', inputs: GRAPH, outputs: [{ kind: 'embedding', location: { obsm: 'X_2Dumap' } }] });
const LEIDEN = step('cluster', { label: 'Cluster', inputs: GRAPH, outputs: [{ kind: 'obs_columns', location: { obs: ['leiden'] } }] });
const QC = step('qc', { label: 'QC', outputs: [{ kind: 'obs_columns', location: { obs: ['total_counts'] } }] });
const PLUGIN = step('celltypist', { label: 'CellTypist' }); // declares no outputs
const chain = [PCA, NB, UMAP, LEIDEN];

ok('outputNames flattens names and lists', () => {
  assert.deepEqual(outputNames(NB.outputs), [
    { slot: 'obsp', name: 'connectivities' },
    { slot: 'obsp', name: 'distances' },
    { slot: 'uns', name: 'neighbors' },
  ]);
});

ok('needs: a param choosing a promised name, an implicit read, the nearest writer', () => {
  assert.deepEqual(needsOf(chain, 0), []);
  assert.deepEqual(needsOf(chain, 1), [0]); // Neighbors on X_pca: PCA
  assert.deepEqual(needsOf(chain, 2), [1]); // UMAP reads the graph: Neighbors
  assert.deepEqual(needsOf(chain, 3), [1]); // Cluster too
  // two Neighbors: UMAP needs the nearer one
  const two = [PCA, NB, { ...NB, key: 'neighbors_2', label: 'Neighbors · 2' }, UMAP];
  assert.deepEqual(needsOf(two, 3), [2]);
});

ok('needs from declared inputs: PCA reads X (Preprocess replaces it), Neighbors reads obsm X_pca, UMAP and Cluster the graph', () => {
  const q = [PRE, PCA, NB, UMAP, LEIDEN];
  assert.deepEqual(needsOf(q, 0), []); // counts layer: nothing queued writes it
  assert.deepEqual(needsOf(q, 1), [0]); // X: a write without a kind counts
  assert.deepEqual(needsOf(q, 2), [1]); // obsm X_pca, without a param ref
  assert.deepEqual(needsOf(q, 3), [2]); // obsp connectivities and uns neighbors: one step
  assert.deepEqual(needsOf(q, 4), [2]);
  assert.deepEqual(dependents(q, 0), [1, 2, 3, 4]); // Preprocess failed: everything after it
  assert.equal(moveRefusal(q, 1, 0), 'PCA needs Preprocess first');
  // nothing queued ahead writes X: PCA alone needs nothing
  assert.deepEqual(needsOf([QC, PCA], 1), []);
});

ok('needs: unknown inputs ([]) have no dependency, nor does a plugin that declares none', () => {
  const unknown = step('plugin2', { label: 'Plugin', inputs: [] });
  assert.deepEqual(needsOf([PRE, PCA, unknown], 2), []);
  assert.deepEqual(needsOf([PLUGIN, PRE, PCA, NB], 0), []);
  assert.deepEqual(dependents([PRE, unknown], 0), []);
});

ok('needs: the step a blocked reason names (a default that resolves once it ran)', () => {
  const nb = step('neighbors', { label: 'Neighbors', reason: "Choose a 'Use representation' (run PCA first)" });
  assert.deepEqual(needsOf([PCA, QC, nb], 2), [0]);
  // a name inside another word doesn't count
  const x = step('x', { reason: 'Run PCAX first' });
  assert.deepEqual(needsOf([PCA, x], 1), []);
});

ok('independent steps need nothing', () => {
  assert.deepEqual(needsOf([PCA, QC], 1), []);
  assert.deepEqual(needsOf([PCA, PLUGIN], 1), []);
});

ok('a step that declares no outputs promises nothing', () => {
  const after = step('after', { refs: [{ slot: 'obs', name: 'celltypist_label' }] });
  assert.deepEqual(needsOf([PLUGIN, after], 1), []);
  assert.equal(anyPromise([PLUGIN]), false);
  assert.equal(promised([PLUGIN]).size, 0);
});

ok('cascade: transitive dependents only, independent steps go on', () => {
  const q = [PCA, NB, QC, UMAP, LEIDEN];
  assert.deepEqual(dependents(q, 0), [1, 3, 4]); // PCA failed: Neighbors, then UMAP and Cluster through it; not QC
  assert.deepEqual(dependents(q, 1), [3, 4]);
  assert.deepEqual(dependents(q, 2), []);
  assert.deepEqual(dependents(q, 4), []);
});

ok('order: moved', () => {
  assert.deepEqual(moved(['a', 'b', 'c', 'd'], 3, 1), ['a', 'd', 'b', 'c']);
  assert.deepEqual(moved(['a', 'b', 'c', 'd'], 0, 3), ['b', 'c', 'd', 'a']);
  assert.deepEqual(moved(['a', 'b'], 0, 9), ['b', 'a']);
});

ok('reorder: refused before what it needs, with the reason', () => {
  assert.equal(moveRefusal(chain, 2, 1), 'UMAP needs Neighbors first'); // UMAP before Neighbors
  assert.equal(moveRefusal(chain, 1, 3), 'UMAP needs Neighbors first'); // Neighbors after UMAP
  assert.equal(moveRefusal(chain, 1, 0), 'Neighbors needs PCA first');
  assert.equal(moveRefusal(chain, 3, 2), null); // Cluster before UMAP: both need Neighbors only
  assert.equal(moveRefusal([PCA, QC, NB], 1, 0), null); // QC anywhere
  assert.equal(moveRefusal([PCA, QC, NB], 2, 1), null);
  assert.equal(moveRefusal(chain, 2, 2), null);
});

ok('promises: names by slot, labelled by the nearest writer ahead', () => {
  const p = promised(chain);
  assert.equal(p.get('obsm').get('X_pca'), 'PCA');
  assert.equal(p.get('obsm').get('X_2Dumap'), 'UMAP');
  assert.equal(p.get('obs').get('leiden'), 'Cluster');
  // a queued step sees only what comes before it
  const at1 = promised(chain, 1);
  assert.deepEqual([...at1.keys()].sort(), ['obsm', 'uns', 'varm']);
  assert.equal(at1.get('obsm').has('X_2Dumap'), false);
  // PCA again later: the later writer's label
  const again = [PCA, NB, { ...PCA, key: 'pca_2', label: 'PCA · 2' }];
  assert.equal(promised(again).get('obsm').get('X_pca'), 'PCA · 2');
  assert.equal(anyPromise(chain, 0), false);
  assert.equal(anyPromise(chain, 1), true);
});

ok('ordinals', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
});

ok('schema sources', () => {
  assert.equal(sourceSlot({ source: 'ObsmKeys(prefer=None)' }), 'obsm');
  assert.equal(sourceSlot({ source: 'Layers(exclude_log1p=False)' }), 'layers');
  assert.equal(sourceSlot({ source: 'ObsColumns(include=None)' }), 'obs');
  assert.equal(sourceSlot({ source: "VarColumns('bool')" }), 'var');
  assert.equal(sourceSlot({ source: 'BatchValues' }), '');
  assert.equal(sourceSlot(['a', 'b']), '');
  assert.equal(widthParam({ source: "ObsmWidth('use_rep')" }), 'use_rep');
  assert.equal(widthParam(30), '');
});

ok('wording', () => {
  assert.equal(QUEUE_TEXT.status(2, 'PCA'), 'Queued · 2nd · after PCA');
  assert.equal(QUEUE_TEXT.chipTip(2), 'Queued · 2nd');
  assert.equal(QUEUE_TEXT.trayBusy('PCA', 2), 'PCA · 2 queued');
  assert.equal(QUEUE_TEXT.card(2, 'UMAP'), '2 · UMAP');
  assert.equal(QUEUE_TEXT.removed('PCA', 2), 'Removed PCA · 2 queued steps use its output');
  assert.equal(QUEUE_TEXT.removed('PCA', 1), 'Removed PCA · 1 queued step uses its output');
  assert.equal(QUEUE_TEXT.notRun(QUEUE_TEXT.failed('PCA')), 'Not run · PCA failed');
  assert.equal(QUEUE_TEXT.notRun(QUEUE_TEXT.stopped('PCA')), 'Not run · PCA was stopped');
  assert.equal(QUEUE_TEXT.notRun(QUEUE_TEXT.missing('X_pca')), 'Not run · X_pca missing');
  assert.equal(QUEUE_TEXT.notRun(QUEUE_TEXT.tooWide('X_pca', 30, 50)), 'Not run · X_pca has 30 PCs · 50 asked');
  assert.equal(QUEUE_TEXT.tooWide('X_harmony', 20, 30), 'X_harmony has 20 dimensions · 30 asked');
  assert.equal(QUEUE_TEXT.dropped(3, false), '3 queued steps were dropped');
  assert.equal(QUEUE_TEXT.dropped(3, true), '3 queued steps were dropped · their settings are kept');
  assert.equal(QUEUE_TEXT.runsAfter('PCA'), 'Runs after PCA');
});

console.log(`${checks} checks passed`);
