// The stores for sclab dev76's features over the mock backend (src/lib/backend/mockDev76.ts mirrors the rpc in
// src/py/sclab_web/rpc.py; tests/py/test_dev76.py checks the rpc against sclab), in node, no DOM:
//   1. R methods (rMethods): settings.r, the choice kept per server address and applied when a kernel is ready, a
//      replay stopped by an R entry ("Replay stopped at … · uses R") and "Turn on R methods" going on with it;
//   2. the counts caveat (countsCheck): the summary's, the panel's line, "Keep" clearing the header tag;
//   3. results viewers (resultViews): entries by History entry, sections, the row-count line, Download all / CSV;
//   4. resources: progress, cached, an error and Retry, History's "<prefix> = <name> (built-in)";
//   5. plot presets (plotPresets): the list, apply with Undo, "matches", the button's label, a new tab.
//
//   node scripts/test-dev76-state.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'dev76-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/dev76-state.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const saved = [];
globalThis.URL.createObjectURL = () => 'blob:x';
globalThis.URL.revokeObjectURL = () => {};
globalThis.document = {
  createElement: () => ({
    click() {},
    remove() {},
    set download(v) {
      saved.push(v);
    },
    set href(v) {},
  }),
  body: { appendChild() {} },
};
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { rMethods, R_TEXT, replayRest, isUsesR, countsCheck, COUNTS_TEXT, resultViews, VIEWS_TEXT, sections, tableCsv, csvName, resources, plotPresets, PRESETS_TEXT, plots, MAIN, dataset, runtime, steps, results, toasts, historyFiles, rowParamSegments, F, openPending, reasonLink } = S;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const lastToast = () => toasts.list[0];

await runtime.boot();
const mock = runtime.backend;
const d76 = mock.dev76;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');

// ================================================================ 1. R methods
// the mock answers settings.r (a browser never asks: it has no R)
await rMethods.connected();
eq([rMethods.loaded, rMethods.useR, rMethods.available], [true, false, false], 'R: off, not available (the mock as a browser)');
eq(await rMethods.set(true), false, 'R: turning it on without R is refused');
eq(lastToast().text, R_TEXT.cantTurnOn('Uses R · needs a Jupyter kernel with R'), 'R: the refusal as a toast');
eq(rMethods.useR, false, 'R: still off');

// a kernel with R: the choice is kept per server address, applied on connect
d76.rAvailable = true;
Object.defineProperty(mock, 'kind', { value: 'kernel', configurable: true });
mock.baseUrl = 'http://server-a.test/';
await rMethods.connected();
eq([rMethods.available, rMethods.useR, rMethods.kept], [true, false, false], 'R: a kernel with R, off, nothing kept');
let reloaded = 0;
rMethods.onChange(() => void reloaded++);
eq(await rMethods.set(true), true, 'R: turned on');
eq([rMethods.useR, d76.useR, rMethods.kept, reloaded > 0], [true, true, true, true], 'R: on in the backend, kept for this address, the steps reloaded');
eq(JSON.parse(store.get('sclab.useR')), { 'http://server-a.test/': true }, 'R: kept in browser storage by server address');
// a restart: the Python starts with R off; on ready the kept choice comes back
d76.useR = false;
await rMethods.connected();
eq([rMethods.useR, d76.useR], [true, true], 'R: the kept choice applied when the kernel is ready');
// another server: its own choice (none: off)
mock.baseUrl = 'http://server-b.test/';
d76.useR = false;
await rMethods.connected();
eq([rMethods.useR, rMethods.kept], [false, false], 'R: another server address keeps its own choice');

// the panel's reason while R is off
const ddKey = steps.items.find((i) => i.step.name === 'doublet_detection')?.key;
const ps = await mock.call('step.panel_state', { step: 'doublet_detection', params: { backend: 'r' } });
eq([ps.reason, ps.r_off], [R_TEXT.reason, true], 'R: a panel asking for R says how to turn it on (rpc R_OFF)');
eq(R_TEXT.reason.endsWith(R_TEXT.reasonLink), true, 'R: the reason ends with the link text');
eq([reasonLink(R_TEXT.reason)?.head, reasonLink(R_TEXT.reason)?.target], ['Uses R · turn on R methods in ', { settings: 'backend' }], 'R: "Settings › Backend" links Settings at Backend');
void ddKey;

// a replay stopped by an R entry, then "Turn on R methods" goes on with it
const rEntry = { step: 'Doublet detection', params: { backend: 'r', flavor: 'scdblfinder' } };
let err = null;
try {
  await mock.call('session.replay', { entries: [rEntry] });
} catch (e) {
  err = e;
}
eq(isUsesR(err), true, 'R: the mock refuses an R entry while R is off (UsesR)');
let resumed = 0;
const resume = async () => {
  await replayRest(mock, [rEntry], { label: () => 'Doublet detection' });
  resumed++;
};
rMethods.replayStopped('Doublet detection', resume);
eq([rMethods.stop?.text, rMethods.stop?.canEnable], [R_TEXT.replayStopped('Doublet detection'), true], 'R: "Replay stopped at Doublet detection · uses R"');
eq(toasts.items.some((t) => t.key === 'replay:uses-r'), false, 'R: no toast: the stop\'s card offers "Turn on R methods" (RStopCard)');
eq(await rMethods.enableAndContinue(), true, 'R: turned on and the replay went on');
eq([resumed, rMethods.useR, rMethods.stop, rMethods.kept], [1, true, null, true], 'R: the rest replayed, R on and kept, the stop cleared');

// the browser (or a kernel without R): no button
Object.defineProperty(mock, 'kind', { value: 'mock', configurable: true });
d76.rAvailable = false;
d76.useR = false;
await rMethods.connected();
rMethods.replayStopped('Doublet detection', resume);
eq([rMethods.stop?.text, rMethods.stop?.canEnable, rMethods.stop?.resume, lastToast().act], [R_TEXT.replayNoR('Doublet detection'), false, null, null], 'R: no R here: "… · needs a Jupyter kernel with R", no button');
rMethods.dismiss();
delete mock.baseUrl;

// ================================================================ 2. counts caveat
eq([countsCheck.warning, countsCheck.tag], [null, false], 'counts: integer counts, no caveat');
d76.floatCounts = true;
dataset.summary = await mock.call('dataset.summary', {});
eq(countsCheck.warning, { layer: 'counts', reason: 'not whole numbers', text: "Layer counts doesn't look like raw counts · not whole numbers" }, 'counts: the summary carries the caveat');
eq([countsCheck.tag, COUNTS_TEXT.tag, COUNTS_TEXT.keep], [true, 'Check counts', 'Keep'], 'counts: the header tag');
const qcPanel = await mock.call('step.panel_state', { step: 'qc', params: {} });
eq([qcPanel.counts_warning?.reason, qcPanel.warning.includes(COUNTS_TEXT.line(countsCheck.warning))], ['not whole numbers', true], "counts: a step reading counts carries it in its panel's warning");
countsCheck.keep();
eq([countsCheck.tag, !!countsCheck.warning], [false, true], 'counts: Keep clears the tag (the caveat stays)');
d76.floatCounts = false;
dataset.summary = await mock.call('dataset.summary', {});
eq(countsCheck.tag, false, 'counts: gone with an integer layer');

// ================================================================ 3. results viewers
await results.reload();
const entries = resultViews.entries;
eq(entries.map((e) => [e.entry, e.views.map((v) => [v.viewer, v.label, v.plugin])]), [[0, [['qc_metrics', 'QC metrics', 'mockplug']]]], 'views: one Results entry, keyed by its History entry');
eq([resultViews.has(0), resultViews.has(1), resultViews.forEntry(0).length], [true, false, 1], 'views: by History entry (its "Results" link)');
const qcv = entries[0].views[0];
const secs = sections(qcv.view);
eq(secs.map((s) => [s.title, s.level, s.view?.type ?? null, s.path]), [['Per-cell metrics', 1, 'table', [0]], ['Counts per cell', 1, 'figure', [1]], [null, 1, 'markdown', [2]]], 'views: a group as sections');
const nested = { type: 'group', title: 'top', views: [{ type: 'group', title: 'A', views: [{ type: 'group', title: 'deep', views: [{ type: 'markdown', text: 'x' }] }] }] };
eq(sections(nested).map((s) => [s.title, s.level, s.path]), [['A', 1, [0]], ['deep', 2, [0, 0]], [null, 2, [0, 0, 0]]], 'views: deeper than 2 levels flattened at level 2');
const tab = qcv.view.views[0];
eq([tab.rows.length, VIEWS_TEXT.rows(tab)], [1000, '1,000 of 1,500 rows'], 'views: "1,000 of 1,500 rows" (cut at max_rows)');
eq([resultViews.cut(qcv, [0]), resultViews.cut(qcv, [1])], [true, false], 'views: the table is cut off; a figure is not a table');
saved.length = 0;
eq(await resultViews.download(qcv, [0]), true, 'views: Download all');
eq(saved, ['qc_metrics.csv'], 'views: the full table under its download name');
const small = { type: 'table', title: 'Top genes', columns: ['gene', 'score'], rows: [['A,1', 1.5], ['B"x', null]], total_rows: 2, download_name: null };
eq([VIEWS_TEXT.rows(small), tableCsv(small), csvName(small)], ['2 rows', 'gene,score\n"A,1",1.5\n"B""x",\n', 'Top genes.csv'], 'views: a complete table: its rows as CSV');
// a run adds an entry; results.reload brings its views
const qcKey = steps.items.find((i) => i.step.name === 'qc').key;
steps.pick(qcKey);
await until(() => !!steps.panels[qcKey], 'qc panel');
eq(await steps.run(qcKey), true, 'views: QC ran');
await until(() => resultViews.entries.length === 2, 'views after the run');
eq(resultViews.entries.map((e) => e.entry), [0, dataset.summary.history.length - 1], 'views: the run\'s entry joined after the run');

// ================================================================ 4. resources
const st0 = resources.state('example_metadata', { cached: false, size: 3_400_000 });
eq([st0.status, st0.total], ['idle', 3_400_000], 'resources: not fetched yet');
d76.resFail = true;
eq(await resources.get('example_metadata'), null, 'resources: a failed download');
const se = resources.state('example_metadata');
eq([se.status, se.error], ['error', 'GET https://example.org/sclab/example_metadata.csv: HTTP 503'], 'resources: the error');
eq(resources.line('example_metadata', 'Example metadata'), "Can't download Example metadata · GET https://example.org/sclab/example_metadata.csv: HTTP 503", 'resources: "Can\'t download … · <detail>"');
d76.resFail = false;
const seen = [];
const p = resources.retry('example_metadata');
eq(resources.get('example_metadata'), p, 'resources: a second get waits for the same download');
const poll = setInterval(() => {
  const l = resources.line('example_metadata', 'Example metadata');
  if (l && !seen.includes(l)) seen.push(l);
}, 5);
const path = await p;
clearInterval(poll);
eq(seen.length > 0 && seen.every((l) => /^Downloading Example metadata · [\d.]+ of 3\.4\u00a0MB$/.test(l)), true, `resources: progress "Downloading … · x of y MB" (${seen[0]})`);
eq([resources.state('example_metadata').status, path.endsWith('/example_metadata.csv'), resources.line('example_metadata')], ['cached', true, null], 'resources: cached, its path');
eq(F.FILES_TEXT.downloading('ScTypeDB full', 1_200_000, 3_400_000), 'Downloading ScTypeDB full · 1.2 of 3.4\u00a0MB', 'resources: the spec\'s line');
eq(F.FILES_TEXT.license('CC BY 4.0'), 'License: CC BY 4.0', 'resources: License');
const schema = (await mock.call('steps.list', {})).find((s) => s.name === 'attach_metadata').params.find((x) => x.name === 'path');
eq(schema.resources.map((r) => [r.name, r.cached]), [['example_metadata', true]], 'resources: the File param offers it, cached');
// a run on it records path_resource; History shows "path = example_metadata (built-in)"
let chosen = null;
eq(await resources.use('example_metadata', (x) => (chosen = x)), true, 'resources: chosen for a param');
eq(chosen, path, 'resources: the param gets the cached path');
const rec = d76.recorded('attach_metadata', { path, on: 'barcode' });
eq(Object.keys(rec), ['path', 'on', 'path_file', 'path_sha256', 'path_size', 'path_resource'], 'resources: the run records path_resource');
const hf = historyFiles(rec);
eq([Object.keys(hf), hf.path instanceof F.HistoryResource], [['path', 'on'], true], 'resources: historyFiles drops the record, the param a HistoryResource');
eq(F.segmentsText(rowParamSegments('Attach metadata', rec)), 'path = example_metadata (built-in), on=barcode', 'resources: History "<prefix> = <name> (built-in)"');

// ================================================================ 5. plot presets
eq(plotPresets.list.map((x) => [x.name, x.label, x.plugin]), [['umap_clusters', 'UMAP by cluster', 'mockplug'], ['qc_metrics', 'QC metrics', 'mockplug']], 'presets: listed with the results');
plots.reset();
plots.focus(MAIN);
const before = JSON.stringify(plots.mainControls);
eq([plotPresets.label, plotPresets.matches('qc_metrics')], [PRESETS_TEXT.button, false], 'presets: the button says "Presets"; QC metrics does not match');
eq(plotPresets.apply('qc_metrics'), true, 'presets: applied');
const c = plots.mainControls;
eq([c.data_key, c.selected_axes_1, c.selected_axes_2], ['metadata', 'total_counts', 'n_genes'], 'presets: the plot shows its data and axes');
eq([plotPresets.matches('qc_metrics'), plotPresets.label], [true, 'QC metrics'], 'presets: it matches; the button shows its label');
eq([lastToast().text, lastToast().act?.label], ['Applied QC metrics', 'Undo'], 'presets: "Applied QC metrics" with Undo');
lastToast().act.run();
eq([JSON.stringify(plots.mainControls) === before, plotPresets.label], [true, 'Presets'], 'presets: Undo puts the plot back');
const tabs0 = plots.tabs.length;
eq(plotPresets.apply('umap_clusters', { newTab: true }), true, 'presets: Cmd/Ctrl opens it in a new tab');
eq([plots.tabs.length, plots.current !== MAIN, plots.shownControls.color, JSON.stringify(plots.mainControls) === before], [tabs0 + 1, true, 'leiden', true], 'presets: the new tab colored by leiden, the main plot as it was');
eq(plotPresets.label, 'UMAP by cluster', 'presets: the label follows the tab in view');
// one Mod+click rule (keyboard shortcuts 2026-12-20): Ctrl elsewhere, ⌘ on a Mac, never Ctrl+click on a Mac
const setPlatform = (platform) => Object.defineProperty(globalThis, 'navigator', { value: { platform, userAgent: 'node' }, configurable: true });
const nav0 = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const pickTabs = (e) => {
  plots.reset();
  plots.focus(MAIN);
  const t0 = plots.tabs.length;
  plotPresets.pick('umap_clusters', e);
  return plots.tabs.length - t0;
};
plots.focus(MAIN);
setPlatform('Linux x86_64');
eq([pickTabs({ ctrlKey: true }), pickTabs({ metaKey: true }), pickTabs({})], [1, 0, 0], 'presets elsewhere: Ctrl+click a new tab; ⌘ (the Windows key) or a plain click apply in place');
plots.focus(MAIN);
setPlatform('MacIntel');
eq([pickTabs({ metaKey: true }), pickTabs({ ctrlKey: true }), pickTabs({})], [1, 0, 0], 'presets on a Mac: ⌘+click a new tab; Ctrl+click (a right click there) does not');
if (nav0) Object.defineProperty(globalThis, 'navigator', nav0);
d76.noPresets = true;
await results.reload();
eq([plotPresets.list.length, plotPresets.label], [0, 'Presets'], 'presets: none apply: the list empty');
d76.noPresets = false;

console.log(`dev76 state: ${n} checks passed`);
process.exit(0);
