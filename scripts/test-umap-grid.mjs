// The debug UMAP explorer (state/umapGrid.svelte.ts, ui/debug/UmapExplorer.svelte, state/debugFlags.svelte.ts) in node on
// the mock backend: an SSR build, so the components render to HTML with the same stores. No DOM, no Python (the real
// grid: tests/py/test_umap_grid.py and scripts/smoke-umap-grid.mjs). Checks:
//   - ?debug=umap: read once, the address cleaned (the rest of the query and the fragment kept), kept for the tab's
//     session (sessionStorage), ?debug=off clears it, unknown names ignored; a new tab without it: off;
//   - hidden without the flag: no top-bar button, the explorer never shows; no entry in the step list either way;
//   - the form: lists parsed (commas, spaces), errors per field, the combination count and its cap;
//   - Run grid: one debug.umap_grid call per n_neighbors (one graph at a time), progress over the whole grid, the panels
//     in order (n_neighbors, then min_dist × spread across), the color subset to a cell cap, nothing recorded;
//   - the explorer: a panel per combination with its values and time, one shared legend, "Use these" off with the reason
//     unless the panel has the UMAP step's own values;
//   - Cancel: the call interrupted, the finished panels kept, "Canceled · i of n";
//   - Use these: the real Neighbors (the panel's n_neighbors and the grid's graph values) then UMAP, recorded in History;
//   - Export grid: the JSON (params, timings) and the PNG figure's size.
//
//   node scripts/test-umap-grid.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'umap-grid-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/umap-grid.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const goTo = (rel) => {
  const u = new URL(rel, ORIGIN);
  Object.assign(location, { pathname: u.pathname, search: u.search, hash: u.hash, href: u.href });
};
const replaced = [];
globalThis.history = {
  state: null,
  replaceState(_s, _t, url) {
    replaced.push(url);
    goTo(url);
  },
};
const mkStore = () => {
  const m = new Map();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
globalThis.localStorage = mkStore();
const session = mkStore();
globalThis.sessionStorage = session;
const saved = [];
globalThis.document = {
  baseURI: `${ORIGIN}/`,
  getElementById: () => null,
  createElement: () => ({ click() {}, remove() {} }),
  body: { appendChild() {} },
  documentElement: {},
  addEventListener() {},
  removeEventListener() {},
};
// saveText goes through a Blob URL: record what was saved
globalThis.URL.createObjectURL = (blob) => {
  saved.push(blob);
  return 'blob:x';
};
globalThis.URL.revokeObjectURL = () => {};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, runtime, steps, ui, openPending, debugFlags, parseFlags, UG, figureSize, encode, TopBar, Workspace, UmapExplorer } = U;
const G = UG.umapGrid;
const T = UG.GRID_TEXT;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const has = (html, s, what) => {
  n++;
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 3000)}`);
};
const hasnt = (html, s, what) => {
  n++;
  if (html.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found`);
};
const count = (html, s) => html.split(s).length - 1;
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what}`);
};
const section = (s) => console.log(`ok ${s}`);
const html = (C, props) => render(C, props ? { props } : undefined).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');

// ================================================================ ?debug=umap
{
  eq([parseFlags('umap'), parseFlags(' UMAP ,umap,nope'), parseFlags(''), parseFlags(null), parseFlags('off')], [['umap'], ['umap'], [], [], []], 'flags: known names, once each');
  debugFlags.start(location, session);
  eq([debugFlags.flags, replaced.length, session.m.size], [[], 0, 0], 'no ?debug: off, the address untouched, nothing stored');
  goTo('/app/?backend=mock&debug=umap&x=1#v=1&view=abc');
  debugFlags.start(location, session);
  eq(debugFlags.has('umap'), true, '?debug=umap: on');
  eq(replaced.at(-1), '/app/?backend=mock&x=1#v=1&view=abc', 'the address cleaned of it, the rest of the query and the fragment kept');
  eq(session.m.get('sclab-web.debug'), 'umap', "remembered for the tab's session");
  debugFlags.flags = [];
  debugFlags.start(location, session);
  eq(debugFlags.has('umap'), true, 'a reload (no ?debug): back from the session');
  goTo('/?debug=off');
  debugFlags.start(location, session);
  eq([debugFlags.has('umap'), session.m.has('sclab-web.debug'), location.search], [false, false, ''], '?debug=off: off, forgotten, the address cleaned');
  debugFlags.start(location, mkStore());
  eq(debugFlags.has('umap'), false, 'a new tab without it: off');
  goTo('/?backend=mock');
  section('?debug=umap');
}

// ================================================================ the form
{
  const P = UG.parseList;
  eq(P('0.05, 0.1 0.3;0.5'), { values: [0.05, 0.1, 0.3, 0.5], error: null }, 'commas, spaces or semicolons');
  eq(P('10, 10, 15').values, [10, 15], 'each value once');
  eq(P('').error, 'Give at least one value', 'empty');
  eq(P('0.1, x').error, 'x is not a number', 'not a number');
  eq(P('2.5', { int: true }).error, '2.5 is not a whole number', 'whole numbers');
  eq(P('0', { min: 0, strict: true }).error, '0 · above 0', 'spread above 0');
  eq(P('1', { int: true, min: 2 }).error, '1 · at least 2', 'n_neighbors at least 2');
  const f = { ...UG.DEFAULT_FORM };
  let g = UG.gridParams(f, 'X_pca');
  eq(g.total, 48, 'the default grid: 4 × 3 × 4');
  eq(g.params, { use_rep: 'X_pca', n_neighbors: [10, 15, 30, 50], min_dist: [0.05, 0.1, 0.3, 0.5], spread: [0.5, 1, 2], init: 'spectral', n_epochs: null, seed: 0, max_cells: null }, 'its params: epochs auto, no cap');
  g = UG.gridParams({ ...f, nEpochs: '200', seed: '7', capOn: true, cap: '5000', init: 'pca' }, 'X_harmony');
  eq([g.params.n_epochs, g.params.seed, g.params.max_cells, g.params.init, g.params.use_rep], [200, 7, 5000, 'pca', 'X_harmony'], 'epochs, seed, cap, init, representation');
  g = UG.gridParams({ ...f, nNeighbors: '5,10,15,20,25,30', minDist: '0.1,0.2,0.3,0.4', spread: '1,2,3' }, 'X_pca');
  eq([g.params, g.errors.grid], [null, '72 combinations · at most 64'], 'more than 64: refused');
  g = UG.gridParams({ ...f, spread: '0', nEpochs: 'x', capOn: true, cap: '5' }, 'X_pca');
  eq(g.errors, { spread: '0 · above 0', nEpochs: 'x is not a whole number', cap: '5 · at least 10' }, 'errors by field');
  g = UG.gridParams({ ...f, capOn: false, cap: 'x' }, 'X_pca');
  eq([g.params.max_cells, g.errors.cap], [null, undefined], 'cap off: its field is ignored');
  eq(UG.panelLabel({ n_neighbors: 15, min_dist: 0.1, spread: 1 }), 'k 15 · min_dist 0.1 · spread 1', 'a panel label');
  const step = { min_dist: 0.5, spread: 1, init: 'spectral', n_epochs: null, seed: 0 };
  const meta = { umap_step: step, init: 'spectral', n_epochs_auto: true, seed: 0 };
  eq(UG.useReason(meta, { min_dist: 0.5, spread: 1 }), null, "Use these: the step's own values");
  eq(UG.useReason(meta, { min_dist: 0.1, spread: 1 }), 'UMAP step runs min_dist 0.5 · spread 1 · spectral · auto epochs · seed 0', 'another min_dist: the reason');
  eq([UG.useReason({ ...meta, seed: 3 }, { min_dist: 0.5, spread: 1 }) !== null, UG.useReason({ ...meta, init: 'pca' }, { min_dist: 0.5, spread: 1 }) !== null, UG.useReason({ ...meta, n_epochs_auto: false }, { min_dist: 0.5, spread: 1 }) !== null], [true, true, true], 'another seed, init or epochs: off');
  section('the form');
}

// ================================================================ hidden without the flag
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary && steps.items.length, 'open');
ui.screen = 'workspace';
{
  debugFlags.flags = [];
  hasnt(html(TopBar), 'data-debug-umap', 'no flag: no top-bar button');
  G.open = true;
  hasnt(html(Workspace), 'data-umap-explorer', 'no flag: the explorer never shows, even if asked');
  G.open = false;
  debugFlags.flags = ['umap'];
  has(html(TopBar), `data-debug-umap`, 'the flag: the top-bar button');
  has(html(TopBar), `>${T.button}</button>`, `it reads "${T.button}"`);
  hasnt(html(Workspace), 'data-umap-explorer', 'closed: the analysis area as usual');
  G.open = true;
  const w = html(Workspace);
  has(w, 'data-umap-explorer', 'open: the explorer');
  hasnt(w, 'data-inspector', 'in place of the analysis area');
  G.open = false;
  ok(steps.items.every((i) => !/grid|explorer|debug/i.test(`${i.step.name} ${i.step.label}`)), 'no entry in the step list');
  section('hidden without the flag');
}

// ================================================================ Run grid on the mock
const realCall = runtime.backend.call.bind(runtime.backend);
const calls = [];
runtime.backend.call = (m, p, o) => {
  calls.push({ m, p });
  return realCall(m, p, o);
};
{
  G.sync();
  eq(G.reps, ['X_pca'], 'representations: X_pca (not the UMAP)');
  eq(G.columns.includes('leiden'), true, 'color columns: the obs columns');
  Object.assign(G.form, { minDist: '0.1, 0.5', spread: '0.5, 1', nNeighbors: '10, 30', color: 'leiden' });
  const h0 = dataset.summary.history.length;
  let h = html(UmapExplorer);
  has(h, 'data-grid-count="">8 combinations<', 'the count before running');
  has(h, 'Set the values · Run grid', 'no panels yet');
  const seen = [];
  const watch = setInterval(() => G.progress && seen.push(G.progress.done), 5);
  calls.length = 0;
  const p = G.run();
  eq(G.running, true, 'running');
  h = html(UmapExplorer);
  has(h, 'data-grid-cancel', 'Cancel while it runs');
  hasnt(h, 'data-grid-run', 'Run grid goes meanwhile');
  eq(await p, true, 'the grid ran');
  clearInterval(watch);
  const grid = calls.filter((c) => c.m === 'debug.umap_grid');
  eq(grid.map((c) => c.p.n_neighbors), [[10], [30]], 'one call per n_neighbors: one graph at a time');
  eq(grid[0].p, { use_rep: 'X_pca', n_neighbors: [10], min_dist: [0.1, 0.5], spread: [0.5, 1], init: 'spectral', n_epochs: null, seed: 0, max_cells: null }, 'the rest of the grid in each');
  ok(seen.length && seen.every((d, i) => i === 0 || d >= seen[i - 1]) && Math.max(...seen) >= 4, `progress over the whole grid (${[...new Set(seen)].join(',')})`);
  eq(calls.filter((c) => c.m === 'step.run').length, 0, 'no step ran');
  eq(dataset.summary.history.length, h0, 'nothing recorded');
  eq(G.panels.map((q) => UG.panelLabel(q)), ['k 10 · min_dist 0.1 · spread 0.5', 'k 10 · min_dist 0.1 · spread 1', 'k 10 · min_dist 0.5 · spread 0.5', 'k 10 · min_dist 0.5 · spread 1', 'k 30 · min_dist 0.1 · spread 0.5', 'k 30 · min_dist 0.1 · spread 1', 'k 30 · min_dist 0.5 · spread 0.5', 'k 30 · min_dist 0.5 · spread 1'], 'the panels in order');
  ok(G.panels.every((q) => q.x.length === G.meta.n && q.y.length === G.meta.n && q.xr && q.yr), 'x and y per panel, with their ranges');
  eq([G.colorOf, G.color.kind, G.color.codes.length], ['leiden', 'categorical', G.meta.n], 'colored by leiden, all cells');
  eq(G.note, `8 layouts · ${G.seconds < 10 ? G.seconds.toFixed(1) : Math.round(G.seconds)}\u00a0s`, 'the outcome line');
  h = html(UmapExplorer);
  eq(count(h, 'data-grid-panel='), 8, 'a panel per combination');
  has(h, 'data-grid-panel="k 10 · min_dist 0.1 · spread 0.5"', 'labelled with its values');
  has(h, 'grid-template-columns:repeat(4, 200px)', 'min_dist × spread across, one row per n_neighbors');
  ok(/<span class="mono cap">0\.0\u00a0s · graph 0\.0\u00a0s<\/span>/.test(h), 'and its time');
  eq(count(h, 'data-grid-legend'), 1, 'one shared legend');
  has(h, '<li class="lt mono">leiden</li>', 'titled by the column');
  has(h, 'X_pca · dims 1–10 · euclidean · spectral · 200 epochs (auto) · seed 0 · 18,518 cells<', 'what ran');
  const uses = [...h.matchAll(/<button[^>]*data-grid-use[^>]*>/g)].map((m) => m[0]);
  eq(uses.map((b) => b.includes('aria-disabled="true"')), [true, true, true, false, true, true, true, false], "Use these: only the UMAP step's own values (min_dist 0.5, spread 1)");
  has(uses[0], 'title="UMAP step runs min_dist 0.5 · spread 1 · spectral · auto epochs · seed 0"', 'the others say why');
  hasnt(h, 'data-grid-export="" disabled', 'Export grid on with panels');
  // another color: fetched for the same cells
  G.setColor('n_genes');
  await until(() => G.colorOf === 'n_genes', 'recolor');
  eq([G.color.kind, G.color.values.length], ['numeric', G.meta.n], 'a numeric column');
  h = html(UmapExplorer);
  ok(/data-grid-legend=""><span class="lt mono">n_genes<\/span>/.test(h), 'a continuous legend');
  section('Run grid');
}

// ================================================================ a cell cap
{
  Object.assign(G.form, { nNeighbors: '15', minDist: '0.3', spread: '1', capOn: true, cap: '500', color: 'leiden', seed: '2' });
  eq(await G.run(), true, 'capped grid ran');
  eq([G.meta.n, G.meta.cells.length, G.meta.n_obs > 500], [500, 500, true], '500 cells of all');
  eq([G.color.codes.length, G.panels[0].x.length], [500, 500], 'the color for those cells');
  const all = await realCall('plot.color', { column: 'leiden' });
  eq(Array.from(G.color.codes.slice(0, 20)), Array.from(G.meta.cells.slice(0, 20), (i) => all.codes[i]), 'the codes of the subsampled cells');
  eq(G.color.counts.reduce((a, b) => a + b, 0) + G.color.n_na, 500, 'counts of the subsample');
  has(html(UmapExplorer), `500 of ${G.meta.n_obs.toLocaleString('en-US')} cells`, 'the line says so');
  G.form.capOn = false;
  section('a cell cap');
}

// ================================================================ Cancel
{
  goTo('/?backend=mock&gridms=60');
  Object.assign(G.form, { nNeighbors: '10, 20, 30', minDist: '0.1, 0.5', spread: '1', seed: '0' });
  const p = G.run();
  await until(() => G.panels.length >= 2, 'the first graph');
  G.cancel();
  eq(G.cancelling, true, 'canceling');
  has(html(UmapExplorer), `>${T.canceling}</button>`, 'the button says so');
  eq(await p, false, 'the grid stopped');
  ok(G.panels.length >= 2 && G.panels.length < 6, `the finished panels stay (${G.panels.length})`);
  eq(G.note, `Canceled · ${G.panels.length} of 6`, 'the outcome line');
  eq([G.running, G.cancelling, G.progress, G.error], [false, false, null, null], 'idle again, no error');
  goTo('/?backend=mock');
  section('Cancel');
}

// ================================================================ Use these
{
  Object.assign(G.form, { nNeighbors: '25', minDist: '0.1, 0.5', spread: '1', seed: '0' });
  await G.run();
  eq(G.useBlocked(0) !== null && G.useBlocked(1) === null, true, 'panel 2 has the step values');
  eq(await G.use(0), false, 'a panel the step cannot record: nothing runs');
  calls.length = 0;
  const h0 = dataset.summary.history.length;
  G.open = true;
  eq(await G.use(1), true, 'Use these ran');
  eq(G.open, false, 'the explorer closes so the runs show as usual');
  const runs = calls.filter((c) => c.m === 'step.run');
  eq(runs.map((c) => c.p.step), ['neighbors', 'umap'], 'the real Neighbors, then UMAP');
  eq([runs[0].p.params.n_neighbors, runs[0].p.params.use_rep, runs[0].p.params.dims, runs[0].p.params.metric], [25, 'X_pca', [1, 10], 'euclidean'], "Neighbors with the panel's graph values");
  eq(dataset.summary.history.slice(h0).map((e) => e.step), ['Neighbors', 'UMAP'], 'recorded in History');
  section('Use these');
}

// ================================================================ Export grid
{
  const j = G.exportJson();
  eq(Object.keys(j), ['sclab_web', 'dataset', 'backend', 'cells', 'n_obs', 'subsampled', 'use_rep', 'neighbors', 'umap', 'color', 'seconds', 'panels'], 'the JSON: what ran');
  eq([j.backend, j.use_rep, j.subsampled, j.umap.init, j.umap.n_epochs_auto, j.neighbors.function], ['mock', 'X_pca', false, 'spectral', true, 'sclab.preprocess.neighbors'], 'its values');
  eq(j.panels.map((q) => [q.n_neighbors, q.min_dist, q.spread, typeof q.seconds, typeof q.graph_seconds]), [[25, 0.1, 1, 'number', 'number'], [25, 0.5, 1, 'number', 'number']], 'params and timings per panel');
  saved.length = 0;
  eq(G.saveJson(), true, 'saved');
  eq(JSON.parse(await saved[0].text()).panels.length, 2, 'the saved file');
  eq(G.fileBase(), `${dataset.summary.name.replace(/\.(h5ad|h5|zarr)$/i, '')}_umap_grid`, 'named after the dataset');
  const enc = encode(100, null, { highlight: [], colorscale: 'viridis', emphasize: false, gene: false });
  eq(figureSize({ panels: new Array(8).fill({}), cols: 4, enc }), { w: 16 * 2 + 4 * 200 + 3 * 16, h: 56 + 2 * (200 + 34 + 16) + 16 }, 'the PNG: 4 across, 2 rows, no legend without a color');
  section('Export grid');
}

console.log(`\n${n} checks passed`);
process.exit(0);
