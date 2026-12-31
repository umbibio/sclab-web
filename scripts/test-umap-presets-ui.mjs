// UMAP's presets and Keep alt-preset UMAPs (HANDOFF "UMAP step: presets and Keep alt-preset UMAPs") in node on the mock
// backend: an SSR build, so the step panel renders to HTML with the same stores. Synthetic data only. Checks: the
// Layout control and its tooltips, the neighbors hint, the toggle and its help line, More options; picking a preset,
// Custom after an edit; several presets (multi-select, Min. distance and Spread off with their note, "Run 3 presets",
// "Choose a preset"), the job card's line per preset, the obsm keys and their names and order in the pickers, Kept
// copies, the History lines, what a run writes for the plot and pinned views, 2D with 3D.
//
//   node scripts/test-umap-presets-ui.mjs
import { harness } from './umap-presets-ui.harness.mjs';

const H = await harness('umap-presets-ui');
const { eq, ok, has, hasnt, until, html, text, settled, last, rows, run, steps, dataset, plots, umapPanel, UP, StepPanel, MOCK_SUMMARY } = H;

// ---------- the rules ----------
eq(UP.UMAP_PRESETS.map((p) => UP.UMAP_TEXT.values(p)), [
  'Min. distance 0.05 · spread 1.0', 'Min. distance 0.2 · spread 1.0', 'Min. distance 0.5 · spread 1.0', 'Min. distance 0.8 · spread 1.0', 'Min. distance 1.0 · spread 1.0',
], 'each preset\'s tooltip');
eq([UP.presetKey(2, 'tight', false), UP.presetKey(2, 'default', true), UP.presetKey(2, 'tight', true), UP.presetKey(3, 'loose', true)], ['X_2Dumap', 'X_2Dumap', 'X_2Dumap_tight', 'X_3Dumap_loose'], 'keys');
eq(['X_2Dumap_tight', 'X_3Dumap_tight', 'X_2Dumap', 'X_umap'].map(H.basisName), ['UMAP · tight', 'UMAP 3D · tight', 'UMAP', 'UMAP'], 'names as plots show them');
// the 2D UMAP, its copies, the 3D UMAP, its copies: the picker, Kept copies and the Columns panel all list this order
const ordered = (...keys) => H.embeddings({ obsm: keys.map((key) => ({ key, width: 2 })) }).map((e) => e.key);
for (const two of ['X_umap', 'X_2Dumap']) {
  eq(ordered('X_pca', two, 'X_3Dumap', 'X_3Dumap_loose', 'X_2Dumap_loose', 'X_3Dumap_tight', 'X_2Dumap_tight'), ['X_pca', two, 'X_2Dumap_tight', 'X_2Dumap_loose', 'X_3Dumap', 'X_3Dumap_tight', 'X_3Dumap_loose'], `${two}: 2D with its copies, then 3D`);
  eq(ordered('X_3Dumap', 'X_pca', two, 'X_2Dumap_tight'), [two, 'X_2Dumap_tight', 'X_3Dumap', 'X_pca'], `${two}: written after a 3D UMAP`);
}
eq(ordered('X_umap', 'X_pca', 'X_2Dumap', 'X_2Dumap_tight'), ['X_umap', 'X_pca', 'X_2Dumap', 'X_2Dumap_tight'], 'a file\'s X_umap beside X_2Dumap stays put');
eq(ordered('X_umap', 'X_pca', 'X_3Dumap_tight'), ['X_umap', 'X_3Dumap_tight', 'X_pca'], '3D copies alone follow the 2D UMAP');
eq([H.componentName('X_2Dumap_loose', 1), H.axisLabel('X_2Dumap_loose', 0), H.stepOf('X_2Dumap_loose')], ['UMAP 2 · loose', 'UMAP 1 · loose', 'UMAP'], 'axis names, the step that makes it');
eq(UP.orderEmbeddings(['X_pca', 'X_2Dumap_loosest', 'X_2Dumap', 'X_2Dumap_tight', 'X_tsne', 'X_2Dumap_loose', 'X_2Dumap_tightest', 'X_3Dumap_tight'].map((key) => ({ key }))).map((e) => e.key),
  ['X_pca', 'X_2Dumap', 'X_2Dumap_tightest', 'X_2Dumap_tight', 'X_2Dumap_loose', 'X_2Dumap_loosest', 'X_3Dumap_tight', 'X_tsne'], 'copies after the main UMAP, Tightest to Loosest');
eq(H.stepEmbedding('umap', { n_components: 2, presets: [{ name: 'default', key: 'X_2Dumap' }, { name: 'tight', key: 'X_2Dumap_tight' }] }, [], ['X_pca', 'X_2Dumap', 'X_2Dumap_tight']), 'X_2Dumap', 'the plot after a run: the main UMAP');
eq(H.stepEmbedding('umap', { n_components: 2, presets: [{ name: 'tight', key: 'X_2Dumap_tight' }, { name: 'loose', key: 'X_2Dumap_loose' }] }, [], ['X_pca', 'X_2Dumap', 'X_2Dumap_tight', 'X_2Dumap_loose']), 'X_2Dumap_loose', 'without Default: the last preset\'s');

// ---------- the panel as it opens (shot 1) ----------
steps.pick('umap');
await settled('umap');
const panel = () => html(StepPanel);
/** the segments as [preset, shown selected, title] */
const segs = (h) => [...h.matchAll(/<button[^>]*data-preset="(\w+)"[^>]*>/g)].map((m) => [m[1], /(aria-checked|aria-pressed)="true"/.test(m[0]), /title="([^"]*)"/.exec(m[0])?.[1] ?? '']);
let h = panel();
// More options' selects (folded, so ParamField alone) show their value: a pair option (label, value) is one option,
// the null one ("Auto") included
for (const [name, want] of [['init', 'Spectral'], ['n_epochs', 'Auto']]) {
  const p = steps.schema('umap').params.find((q) => q.name === name);
  const field = html(H.ParamField, { step: 'umap', p, ps: steps.panels.umap.params[name], value: steps.values.umap[name], locked: false, onchange() {} });
  eq([...field.matchAll(/<option[^>]*\sselected[^>]*>([^<]*)<\/option>/g)].map((m) => m[1].trim()), [want], `${name} shows its default`);
}
has(text(h), 'Layout', 'the control\'s label');
eq(segs(h).map(([p, on]) => [p, on]), [['tightest', false], ['tight', false], ['default', true], ['loose', false], ['loosest', false]], 'five segments, Default selected');
eq(segs(h)[1][2], 'Min. distance 0.2 · spread 1.0', 'a segment\'s tooltip');
has(h, 'role="radiogroup"', 'one choice with the toggle off');
has(text(h), 'Built on 15 neighbors · fewer: finer local detail · more: broader layout · set in Neighbors', 'the neighbors hint');
has(h, '>Neighbors</button>', '"Neighbors" is a link');
has(text(h), 'Keep alt-preset UMAPs', 'the toggle');
has(text(h), 'Default writes UMAP · other presets write their own (UMAP · tight) · a rerun replaces its own', 'its help line');
has(h, 'aria-expanded="false"', 'More options folded');
has(text(h), 'More options', 'More options');
hasnt(h, 'p-umap-min_dist', 'Min. distance folded away');
hasnt(text(h), 'Kept copies', 'no copies: no list');
eq(umapPanel.neighborsItem('umap'), 'neighbors', 'the link opens Neighbors');
MOCK_SUMMARY.obsp = [];
steps.setValue('umap', 'random_state', 0);
await settled('umap');
hasnt(text(panel()), 'Built on', 'no graph: no hint');
MOCK_SUMMARY.obsp = ['connectivities', 'distances'];
steps.unsetValue('umap', 'random_state');
await settled('umap');

// ---------- a preset, then Custom after an edit (shot 2) ----------
umapPanel.pick('umap', 'tight');
await settled('umap');
eq([steps.values.umap.preset, steps.values.umap.min_dist, steps.values.umap.spread], [['tight'], 0.2, 1], 'Tight sets its values');
eq(segs(panel()).filter(([, on]) => on).map(([p]) => p), ['tight'], 'Tight selected');
umapPanel.setDistance('umap', 'min_dist', 0.3);
await settled('umap');
h = panel();
eq(segs(h).map(([p, on]) => [p, on]), [['tightest', false], ['tight', false], ['default', false], ['loose', false], ['loosest', false], ['custom', true]], 'an edit: Custom, at the end');
has(h, 'aria-disabled="true"', 'Custom is a state, not a choice');
eq([steps.values.umap.preset, steps.values.umap.min_dist, steps.values.umap.spread], [['custom'], 0.3, 1], 'both values sent');
await run('umap');
eq([last().params.preset, last().params.keep_alt_presets, last().params.min_dist, 'presets' in last().params], ['custom', false, 0.3, false], 'Custom\'s History entry');
let row = H.rowParams(last().step, last().params);
has(row, 'min_dist=0.3', 'a Custom run: as any step\'s');
hasnt(row, 'preset', 'no preset record in it');
umapPanel.pick('umap', 'loose');
await settled('umap');
eq([segs(panel()).filter(([, on]) => on).map(([p]) => p), steps.values.umap.min_dist], [['loose'], 0.8], 'picking a preset again sets its values');

// ---------- one preset in History ----------
umapPanel.pick('umap', 'tight');
await run('umap');
eq([last().params.preset, last().params.min_dist, last().params.spread, last().params.keep_alt_presets], ['tight', 0.2, 1, false], 'the entry');
eq(H.rowParams(last().step, last().params), 'tight · min. distance 0.2', 'History: "UMAP · tight · min. distance 0.2"');
eq(rows().at(-1).step, 'UMAP', 'the row\'s step');
umapPanel.pick('umap', 'default');
await run('umap');
hasnt(H.rowParams(last().step, last().params), 'preset', 'Default: as before the presets');
has(H.rowParams(last().step, last().params), 'min_dist=0.5', 'its values');

// ---------- the toggle: several presets (shots 3 and 4) ----------
umapPanel.pick('umap', 'tight');
await settled('umap');
umapPanel.setKeep('umap', true);
await settled('umap');
h = panel();
eq(segs(h).filter(([, on]) => on).map(([p]) => p), ['tight'], 'on: the current preset stays');
has(h, 'aria-pressed="true"', 'multi-select');
hasnt(h, 'role="radiogroup" aria-labelledby="p-umap-layout"', 'no radiogroup then');
ok(/data-run-btn[^>]*>[^<]*Run</.test(h.replace(/<!--.*?-->/g, '')), 'one preset: Run');
umapPanel.pick('umap', 'default');
umapPanel.pick('umap', 'loose');
await settled('umap');
h = panel();
eq(segs(h).filter(([, on]) => on).map(([p]) => p), ['tight', 'default', 'loose'], 'three selected');
has(text(h), 'Run 3 presets', 'Run says how many');
// More options open: Min. distance and Spread off, with their note
umapPanel.setDistance('umap', 'min_dist', 0.3);
eq(steps.values.umap.preset, ['tight', 'default', 'loose'], 'no Custom with the toggle on');
umapPanel.pick('umap', 'default');
umapPanel.pick('umap', 'tight');
umapPanel.pick('umap', 'loose');
await settled('umap');
eq([steps.values.umap.preset, steps.reason('umap'), steps.canRun('umap')], [[], 'Choose a preset', false], 'none selected: Run off');
ok(/data-run-btn[^>]*title="Choose a preset"/.test(panel()) || /title="Choose a preset"[^>]*data-run-btn/.test(panel()), 'with the reason as its tooltip');
for (const p of ['loose', 'default', 'tight']) umapPanel.pick('umap', p);
await settled('umap');
eq(steps.values.umap.preset, ['tight', 'default', 'loose'], 'in the control\'s order');

// ---------- the job card, the outputs (shot 5) ----------
H.runtime.backend.runMs = 900;
const lines = [];
const running = steps.run('umap');
await until(() => {
  const l = steps.job.lastLine;
  if (/^UMAP · \w+ · \d of 3$/.test(l) && lines.at(-1) !== l) lines.push(l);
  return lines.length === 3;
}, 'the job card\'s lines');
eq(lines, ['UMAP · tight · 1 of 3', 'UMAP · loose · 2 of 3', 'UMAP · default · 3 of 3'], 'a line per preset, the main one last');
ok(await running, 'the run');
H.runtime.backend.runMs = 200;
await until(() => !steps.busy, 'done');
eq(dataset.summary.obsm.map((o) => o.key), ['X_pca', 'X_umap', 'X_2Dumap_tight', 'X_2Dumap_loose'], 'its copies beside the main UMAP');
// the Data picker (shot 6)
eq(H.embeddings(dataset.summary).map((e) => H.basisName(e.key)), ['PCA', 'UMAP', 'UMAP · tight', 'UMAP · loose'], 'the Data picker: after the main UMAP, in preset order');
eq(H.writesOf(last()), ['obsm:X_2Dumap_tight', 'obsm:X_2Dumap', 'obsm:X_2Dumap_loose'], 'what pinned views read');
// History (shot 7)
eq(H.rowParams(last().step, last().params), '3 presets · default, tight, loose, default · min. distance 0.5, tight · min. distance 0.2, loose · min. distance 0.8', 'History: the head, then a line per preset');
eq(rows().at(-1).parts.filter((s) => s.br).length, 3, 'as detail lines');
H.plots.update({ data_key: 'X_2Dumap_tight' });
eq(H.plots.mainControls.data_key, 'X_2Dumap_tight', 'a copy plots');
const coords = (data_key) => H.runtime.backend.call('plot.coords', { data_key, x: 0, y: 1 });
const [tight, loose] = [await coords('X_2Dumap_tight'), await coords('X_2Dumap_loose')];
ok(tight.n > 0 && tight.x.length === tight.n && loose.x[1] !== tight.x[1], 'each with its own coordinates');

// ---------- Kept copies ----------
await settled('umap');
h = panel();
has(text(h), 'Kept copies', 'the list under the toggle');
has(h, '>UMAP · tight<', 'a row per copy, no 3D beside it');
has(h, 'aria-label="Drop UMAP · tight"', 'its × button');
hasnt(h, 'aria-label="Drop UMAP"', 'the main UMAP is not listed');

// ---------- off again ----------
umapPanel.setKeep('umap', false);
await settled('umap');
h = panel();
eq([steps.values.umap.preset, segs(h).filter(([, on]) => on).map(([p]) => p)], [['default'], ['default']], 'off: one preset');
hasnt(text(h), 'Kept copies', 'the list goes');
eq(dataset.summary.obsm.length, 4, 'the copies stay');

// ---------- 2D and 3D ----------
umapPanel.pick('umap', 'tight');
steps.setDims('umap', ['2D', '3D']);
await run('umap');
eq(rows().slice(-2).map((r) => r.params), ['tight · min. distance 0.2', 'tight · min. distance 0.2 · 3D'], '2D and 3D: an entry each, the 3D one marked');
ok(dataset.summary.obsm.some((o) => o.key === 'X_3Dumap'), 'X_3Dumap written');

// ---------- 2D and 3D with several presets: one counter on the job card; 3D copies "UMAP 3D · tight" ----------
umapPanel.setKeep('umap', true);
eq(steps.values.umap.preset, ['tight'], 'on again: Tight stays');
umapPanel.pick('umap', 'default');
await settled('umap');
/** the job card's lines of a run, and the "UMAP 2D · 1 of 2" parts shown with them */
const cardLines = async (n) => {
  H.runtime.backend.runMs = 900;
  const seen = [], parts = [];
  const running = steps.run('umap');
  await until(() => {
    const l = steps.job.lastLine;
    if (/^UMAP( [23]D)? · \w+ · \d of \d$/.test(l) && seen.at(-1) !== l) seen.push(l), parts.push(steps.job.part);
    return seen.length === n;
  }, 'the job card\'s lines');
  ok(await running, 'the run');
  H.runtime.backend.runMs = 200;
  await until(() => !steps.busy, 'done');
  return [seen, parts];
};
eq(await cardLines(4), [['UMAP 2D · tight · 1 of 4', 'UMAP 2D · default · 2 of 4', 'UMAP 3D · tight · 3 of 4', 'UMAP 3D · default · 4 of 4'], ['', '', '', '']], 'one counter over dimensions and presets');
await settled('umap');
h = panel();
has(h, '>UMAP 2D · tight<', 'a 2D copy, with 3D beside it');
has(h, 'aria-label="Drop UMAP 2D · tight"', 'its × button too');
eq(H.columns.embeddingRows().map((r) => r.name), ['PCA', 'UMAP', 'UMAP 2D · tight', 'UMAP 2D · loose', 'UMAP 3D', 'UMAP 3D · tight'], 'the Columns panel: 2D and its copies, then 3D');
eq([...h.matchAll(/<span>(UMAP[^<]*)<\/span>/g)].map((m) => m[1]), ['UMAP 2D · tight', 'UMAP 2D · loose', 'UMAP 3D · tight'], 'Kept copies in that order');
has(h, '>UMAP 3D · tight<', 'a 3D copy, as plots name it');
has(h, 'aria-label="Drop UMAP 3D · tight"', 'its × button');
ok(H.embeddings(dataset.summary).map((e) => H.basisName(e.key)).includes('UMAP 3D · tight'), 'the Data picker reads the same');
steps.setDims('umap', ['3D']);
eq((await cardLines(2))[0], ['UMAP 3D · tight · 1 of 2', 'UMAP 3D · default · 2 of 2'], '3D alone');

// Custom, then the toggle on: Default
steps.setDims('umap', ['2D']);
umapPanel.setKeep('umap', false);
umapPanel.setDistance('umap', 'min_dist', 0.3);
await settled('umap');
umapPanel.setKeep('umap', true);
await settled('umap');
eq([steps.values.umap.preset, steps.values.umap.min_dist], [['default'], 0.5], 'Custom resets to Default');
umapPanel.setKeep('umap', false);
await settled('umap');

// the UMAP values of a session saved before the presets: Custom, not Default's
steps.setDims('umap', ['2D']);
steps.unsetValue('umap', 'preset');
await settled('umap');
steps.setValue('umap', 'min_dist', 0.11);
await settled('umap');
eq([steps.values.umap.preset, steps.values.umap.min_dist], [['custom'], 0.11], 'a distance without a preset is Custom\'s');

console.log(`test-umap-presets-ui: ${H.checks()} checks passed`);
process.exit(0);
