// Drop embeddings (HANDOFF "Drop embeddings") in node on the mock backend: an SSR build, so the Columns panel and its
// confirm render to HTML with the same stores. Synthetic data only. Checks: the Embeddings section (rows, "Written
// by"), the one Drop button's count of both kinds, the confirm (titles, usage lines, the amber line for an embedding
// steps were built on), the job, the toast and the plot's switch, History, columns and embeddings together (two entries,
// in order), UMAP's Kept copies' ×, the lock, a refused key, "No embeddings yet", a sclab without the step, a reopen.
//
//   node scripts/test-drop-embeddings-ui.mjs
import { harness } from './umap-presets-ui.harness.mjs';

const H = await harness('drop-embeddings-ui');
const { eq, ok, has, hasnt, until, html, text, settled, hist, last, rows, run, toastTexts, steps, dataset, plots, columns, umapPanel, ui, ColumnsPanel, ColumnDropDialog } = H;

const panel = () => html(ColumnsPanel, { frame: 'obs' });
const dialog = () => html(ColumnDropDialog);
const button = (h) => /<button[^>]*data-drop[^>]*>([^<]*)<\/button>/.exec(h)?.[1] ?? null;
const keys = () => dataset.summary.obsm.map((o) => o.key);
const confirm = async () => {
  ok(await columns.confirmDrop(), 'the drop runs');
  await until(() => !steps.busy, 'dropped');
};
/** `columns.list` again after the data changed */
const refresh = async () => {
  columns.lists = { obs: null, var: null };
  await columns.ensure('obs');
  await until(() => columns.list('obs'), 'the list');
};

// a graph and UMAP built on PCA, then two alt copies: 4 embeddings
await run('neighbors');
steps.pick('umap');
await settled('umap');
umapPanel.setKeep('umap', true);
await settled('umap');
umapPanel.pick('umap', 'tight');
umapPanel.pick('umap', 'loose');
await run('umap');
eq(keys(), ['X_pca', 'X_umap', 'X_2Dumap_tight', 'X_2Dumap_loose'], 'the embeddings');

// ---------- the section (shot 1) ----------
columns.toggle('obs');
await refresh();
let h = panel();
has(text(h), 'Embeddings', 'the section');
eq(columns.embeddingRows().map((r) => [r.name, r.key, r.dims, r.by]), [
  ['PCA', 'X_pca', 30, 'PCA'], ['UMAP', 'X_umap', 2, null], ['UMAP · tight', 'X_2Dumap_tight', 2, 'UMAP'], ['UMAP · loose', 'X_2Dumap_loose', 2, 'UMAP'],
], 'a row per obsm key, named as plots name it (X_umap came with the file)');
has(text(h), 'X_2Dumap_tight · 2D', 'the key on the second line');
has(text(h), 'Written by UMAP', 'the step that wrote it');
has(h, 'name="emb-select-X_2Dumap_tight"', 'a checkbox each');
ok(h.indexOf('Embeddings</h4>') > h.indexOf('col-select-is_doublet'), 'under the obs columns');
ok(/\d+ columns · 4 embeddings/.test(text(h)) && h.search(/\d+ columns · 4 embeddings/) > h.indexOf('emb-select-X_2Dumap_loose'), 'the footer counts both, under the two lists');
eq([['Neighbors'], ['Neighbors', 'UMAP'], ['Neighbors', 'UMAP', 'Cluster']].map(H.EMB_TEXT.builtOn), [
  'Neighbors was built on it · it stays as it is', 'Neighbors and UMAP were built on it · they stay as they are', 'Neighbors, UMAP and Cluster were built on it · they stay as they are',
], 'one step, two, more');
eq(button(h), 'Drop', 'nothing selected');
hasnt(text(html(ColumnsPanel, { frame: 'var' })), 'Embeddings', 'Cells only');

// ---------- the button counts both kinds (shot 2) ----------
columns.selectEmbedding('X_2Dumap_tight', true);
eq(button(panel()), 'Drop 1 embedding', 'one');
columns.selectEmbedding('X_2Dumap_loose', true);
eq(button(panel()), 'Drop 2 embeddings', 'two');
columns.select('obs', 'qc_score', true);
columns.select('obs', 'is_doublet', true);
columns.selectEmbedding('X_2Dumap_loose', false);
eq(button(panel()), 'Drop 2 columns · 1 embedding', 'both kinds');
columns.select('obs', 'is_doublet', false);
eq(button(panel()), 'Drop 1 column · 1 embedding', 'one of each');

// ---------- the confirm (shot 3) ----------
await columns.askDrop('obs');
eq(columns.askTitle(columns.ask), 'Drop 1\u00a0column and 1\u00a0embedding?', 'both kinds in the title');
columns.closeAsk();
columns.select('obs', 'qc_score', false);
columns.selectEmbedding('X_2Dumap_tight', false);
columns.selectEmbedding('X_pca', true);
await columns.askDrop('obs');
h = dialog();
has(text(h), 'Drop 1 embedding?', 'the title');
has(text(h), 'Neighbors and UMAP were built on it · they stay as they are', 'the warning');
has(h, 'class="use amber"', 'in amber');
has(text(h), 'Recorded in History', 'recorded');
has(h, 'btn-danger', 'Drop is the danger button');
ok(!columns.lock, 'it warns and never blocks');
const n0 = hist().length;
columns.closeAsk();
eq([hist().length, keys().length], [n0, 4], 'Cancel changes nothing');
columns.selectEmbedding('X_pca', false);
columns.selectEmbedding('X_2Dumap_tight', true);
await columns.askDrop('obs');
h = dialog();
has(text(h), 'UMAP output', 'a muted usage line');
hasnt(h, 'amber', 'nothing built on a copy');

// ---------- the drop, the toast, the plot's switch (shot 4), History (shot 6) ----------
columns.closeAsk();
columns.selectEmbedding('X_2Dumap_loose', true);
plots.update({ data_key: 'X_2Dumap_tight' });
await columns.askDrop('obs');
eq(columns.askTitle(columns.ask), 'Drop 2\u00a0embeddings?', 'two');
has(text(dialog()), 'shown in the plot', 'the plot shows one of them');
await confirm();
eq(keys(), ['X_pca', 'X_umap'], 'gone');
eq([last().step, last().params], ['drop_embeddings', { keys: ['X_2Dumap_tight', 'X_2Dumap_loose'] }], 'one History entry');
eq(toastTexts().at(-1), 'Dropped 2\u00a0embeddings · plot now shows UMAP', 'the toast');
eq(plots.mainControls.data_key, 'X_umap', 'the plot on the main UMAP');
const row = rows().at(-1);
eq([row.step, row.params], ['Drop embeddings', 'UMAP · tight, UMAP · loose'], 'History: "Drop embeddings · UMAP · tight, UMAP · loose"');
eq(last().names, { X_2Dumap_tight: 'UMAP · tight', X_2Dumap_loose: 'UMAP · loose' }, 'the names recorded at drop time, beside the params');
eq(H.writesOf(last()), ['obsm:X_2Dumap_tight', 'obsm:X_2Dumap_loose'], 'what pinned views read');
eq(columns.panel('obs').emb, [], 'the selection cleared');
eq(steps.lastRunTip('drop_embeddings'), '', 'not a run of a step');

// one the plot doesn't show: no switch; a second entry after the columns', in order
await refresh();
columns.select('obs', 'qc_score', true);
columns.selectEmbedding('X_umap', true);
plots.update({ data_key: 'X_pca' });
await columns.askDrop('obs');
const before = hist().length;
await confirm();
eq(hist().slice(before).map((e) => e.step), ['drop_columns', 'drop_embeddings'], 'columns and embeddings: two entries, in the order run');
eq(toastTexts().slice(-2), ['Dropped qc_score', 'Dropped UMAP'], 'a toast each; the plot stays');
eq(plots.mainControls.data_key, 'X_pca', 'on PCA');

// ---------- UMAP's Kept copies (shot 5): the same confirm for one ----------
steps.pick('umap');
await run('umap');
await settled('umap');
let s = html(H.StepPanel);
has(text(s), 'Kept copies', 'the list');
has(s, '>UMAP · tight<', 'its row');
has(s, 'aria-label="Drop UMAP · tight"', 'its ×');
plots.update({ data_key: 'X_2Dumap_tight' });
await columns.askDropEmbedding('X_2Dumap_tight');
eq([columns.askTitle(columns.ask), columns.ask.embeddings.map((e) => e.name), columns.ask.names], ['Drop 1\u00a0embedding?', ['UMAP · tight'], []], 'the same dialog, that one alone');
await confirm();
eq(toastTexts().at(-1), 'Dropped UMAP · tight · plot now shows UMAP', 'the main UMAP (the run wrote X_2Dumap)');
eq(plots.mainControls.data_key, 'X_2Dumap', 'the plot there');
await columns.askDropEmbedding('X_2Dumap_loose');
await confirm();
await settled('umap');
hasnt(text(html(H.StepPanel)), 'Kept copies', 'no copies: no list');
plots.update({ data_key: 'X_2Dumap' });
await refresh();
columns.selectEmbedding('X_2Dumap', true);
await columns.askDrop('obs');
await confirm();
eq(toastTexts().at(-1), 'Dropped UMAP · plot now shows PCA', 'no UMAP left: PCA');
eq(plots.mainControls.data_key, 'X_pca', 'the plot on PCA');

// ---------- History keeps the names of drop time ----------
{
  const embLine = () => rows().filter((r) => r.step === 'Drop embeddings').at(-1).params;
  const call = async (params) => (dataset.summary = (await H.runtime.backend.call('step.run', params)).summary);
  const umap = (n_components) => call({ step: 'umap', params: { n_components, preset: ['default', 'tight'], keep_alt_presets: true } });
  const drop = (...ks) => call({ step: 'drop_embeddings', params: { keys: ks } });
  await umap(3);
  await umap(2);
  await drop('X_2Dumap_tight', 'X_3Dumap_tight');
  await refresh();
  eq(embLine(), 'UMAP 2D · tight, UMAP 3D · tight', 'beside a 3D UMAP: "2D"');
  // no 3D UMAP left: the line stays
  await drop('X_3Dumap');
  await refresh();
  eq(rows().filter((r) => r.step === 'Drop embeddings').at(-2).params, 'UMAP 2D · tight, UMAP 3D · tight', 'unchanged once the 3D UMAP is gone');
  // and one dropped without a 3D UMAP stays "UMAP · tight" after one is made
  await umap(2);
  await drop('X_2Dumap_tight');
  await umap(3);
  await refresh();
  eq(embLine(), 'UMAP · tight', 'unchanged by a later 3D UMAP');
  // an entry without recorded names (an older file): as the data reads now
  eq(H.rowParams('drop_embeddings', { keys: ['X_2Dumap_tight'] }), 'UMAP 2D · tight', 'no names: derived from the data');
  await drop(...keys().filter((k) => k !== 'X_pca'));
}

// ---------- a key that isn't there: refused before anything changes ----------
const n1 = hist().length;
const err = await H.runtime.backend.call('step.run', { step: 'drop_embeddings', params: { keys: ['X_pca', 'X_nope'] } }).then(() => null, (e) => e);
eq([err?.type, /unknown embeddings: \['X_nope'\]/.test(err?.message ?? ''), hist().length, keys().includes('X_pca')], ['ValueError', true, n1, true], 'unknown keys');

// ---------- locked in view only, as the columns are ----------
ui.viewOnly = true;
await refresh();
ok(columns.lock, 'locked');
h = panel();
ok(/name="emb-select-X_pca"[^>]*disabled/.test(h) || /disabled[^>]*name="emb-select-X_pca"/.test(h), 'the checkboxes off');
ui.viewOnly = false;

// ---------- no embeddings ----------
await refresh();
columns.selectEmbedding('X_pca', true);
await columns.askDrop('obs');
await confirm();
eq(keys(), [], 'all gone');
eq([plots.mainControls.data_key, toastTexts().at(-1)], ['metadata', 'Dropped PCA · plot now shows Metadata'], 'the plot on the metadata');
await refresh();
has(text(panel()), 'No embeddings yet', 'the muted line');
ok(/\d+ columns/.test(text(panel())) && !/· 0 embeddings/.test(text(panel())), 'the footer: columns alone');

// ---------- a sclab without the step ----------
H.runtime.backend.columns.supported.drop_embeddings = false;
await refresh();
hasnt(text(panel()), 'Embeddings', 'no section');
H.runtime.backend.columns.supported.drop_embeddings = true;

// ---------- the next open has the file's again ----------
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await H.openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open again');
eq(keys(), ['X_pca', 'X_umap'], 'restored');

console.log(`test-drop-embeddings-ui: ${H.checks()} checks passed`);
process.exit(0);
