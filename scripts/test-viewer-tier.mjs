// The viewer tier (sclab-web-mockups/embed-viewer/SPEC.md §3.1, §3.3, §3.4, §3.10) in node: an SSR build with viewer
// mode set first (viewer.json `by_address`), the embed's reader on the synthetic Zarr fixtures (scripts/gen-zarr-fixtures.py,
// read from SCLAB_FIXTURES as https://data.example.org/<name>), and a stand-in for Python counted at the worker factory
// (backendFactories.pyodide): no Pyodide, no DOM. Effects and actions don't run in SSR: what they call is called here.
// Checks:
//   - #src: checked before any request (blocked host, unsupported type, https only); a Zarr opens in JavaScript with no
//     Python: summary, plots, colors, gene values, columns, gene labels answered by the reader; the layout at once
//     (top bar "Data from <host>", About with name and address and "Waiting for Python", the inspector's tabs with
//     Results and Analyze, the plot area's loading line until the first plot draws);
//   - no worker before a hint: reads and passive Python calls (results, dataset info) don't start it; each hint does
//     (hint(), a control's 300 ms rest or focus, a need); the start after the first plot happens only after it drew;
//   - when Python arrives: the store opened in Python as the app's Zarr (stage with format "zarr", inspect, view), its
//     summary merged with no new data id (nothing read again), the same layout (tabs, regions);
//   - Analyze: Run before Python is ready is queued ("Starting Python…"), a second click cancels it, a queued run runs
//     once Python is ready; a gene list score adds a temporary column the reader colors by;
//   - failure: "Python didn't start" with Retry, a queued run dropped ("Needs Python · it didn't start"), the JS views
//     still answer; Retry starts it;
//   - Close and restart during a run: Python discarded and started again, the store reopened, "Stopped · <name>";
//   - .h5ad: "Open this dataset?" first (no Python), over 1 GB refused, Open boots Python (today's flow);
//   - the app's path is unchanged without by_address (no LazyBackend, no Analyze tab);
//   - security fixes (review 2026-12-28): a store over the reader's cell cap is staged for Python as a Zarr (format
//     "zarr", its .zarr name, read in place: never downloaded); the worker's fetch guard (no redirect, even to a
//     private host; no cookies or referrer; a byte cap per response that a lying HEAD can't lift); the memory estimate
//     that turns Analyze off;
//   - signed addresses (SPEC §3.12): opened, never linked (Copy link off), About without the query and "signed",
//     Python's load source and the bug report without the signature; a query of the address's own kept as written;
//   - refusals on a plain page (no Boot screen), the Results tab's empty state, the failure lines;
//   - the viewer's first slice (viewer-first-slice.md): the Layers picks and their row, pseudobulk in Analyze (Samples,
//     counting, Run off, a package that fails to load, what is sent), Open in sclab, the temporary result's header.
// Also prints the reader's time to the first plot's data on the fixtures (no network, no rendering).
//
//   node scripts/test-viewer-tier.mjs
import { existsSync, mkdtempSync, openSync, readFileSync, readSync, closeSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { FINAL, redirectFetch } from './redirect-fetch.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = resolve(process.env.SCLAB_FIXTURES ?? '/tmp/claude-1001/zarr-fixtures');
if (!existsSync(join(FIX, 'small-csc.zarr'))) {
  console.error(`No fixtures in ${FIX} · run scripts/gen-zarr-fixtures.py first`);
  process.exit(1);
}
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'viewer-tier-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/viewer-tier.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'tier.js' } } },
});

// ---------------------------------------------------------------- the page

const ORIGIN = 'https://view.example.org';
const HOST = 'https://data.example.org/';
const SRC = `${HOST}small-csc.zarr`;
globalThis.location = { protocol: 'https:', origin: ORIGIN, host: 'view.example.org', pathname: '/', search: '', hash: `#src=${SRC}`, href: `${ORIGIN}/#src=${SRC}`, assign() {} };
globalThis.history = { state: null, replaceState: (_s, _t, url) => Object.assign(location, { hash: new URL(url, ORIGIN).hash, href: new URL(url, ORIGIN).href }) };
const store = new Map();
const store_ = () => store.values();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { baseURI: `${ORIGIN}/`, referrer: '', getElementById: () => null, createElement: (tag) => (tag === 'canvas' ? { getContext: (k) => (k === 'webgl2' ? { getExtension: () => null } : null) } : { click() {}, remove() {} }), body: { appendChild() {} }, documentElement: {}, addEventListener() {}, removeEventListener() {}, querySelector: () => null };
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => {} }, userAgent: 'node' }, configurable: true });

// the data host: https://data.example.org/<path> from the fixtures (Range as a data host serves it); sizes for HEAD
const requests = [];
const heads = new Map(); // url -> Content-Length for an .h5ad's HEAD
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (!url.startsWith(HOST)) {
    requests.push(url);
    if (url.endsWith('/demo/demo.json')) return new Response('[]', { status: 200 });
    return realFetch(url, init);
  }
  requests.push(url);
  // a store over the reader's cell cap, at an address without .zarr: small-csc with its obs claiming 2,000,000 cells
  if (url.startsWith(`${HOST}stores/huge/`)) {
    const rest = url.slice(`${HOST}stores/huge/`.length);
    if (rest === 'zarr.json') {
      const meta = JSON.parse(readFileSync(join(FIX, 'small-csc.zarr/zarr.json'), 'utf8'));
      for (const [k, v] of Object.entries(meta.consolidated_metadata.metadata)) if (k.startsWith('obs/') && v.shape?.[0] === 2000) v.shape[0] = 2_000_000;
      return new Response(JSON.stringify(meta), { status: 200 });
    }
    return globalThis.fetch(`${HOST}small-csc.zarr/${rest}`, init);
  }
  if (heads.has(url)) return new Response(null, { status: 200, headers: { 'Content-Length': String(heads.get(url)) } });
  const rel = normalize(decodeURIComponent(new URL(url).pathname.slice(1)));
  const file = join(FIX, rel);
  if (rel.startsWith('..') || !existsSync(file) || !statSync(file).isFile()) return new Response('', { status: 404 });
  const size = statSync(file).size;
  const range = /^bytes=(\d+)-(\d*)$/.exec(String(new Headers(init.headers).get('range') ?? ''));
  if (range) {
    const a = +range[1];
    const b = range[2] ? Math.min(+range[2], size - 1) : size - 1;
    const buf = Buffer.alloc(b - a + 1);
    const fd = openSync(file, 'r');
    readSync(fd, buf, 0, buf.length, a);
    closeSync(fd);
    return new Response(buf, { status: 206, headers: { 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': String(buf.length) } });
  }
  return new Response(readFileSync(file), { status: 200, headers: { 'Content-Length': String(size) } });
};

// viewer.json of a by_address deployment (synthetic): the tier, no listed datasets
globalThis.__SCLAB_TIER__ = { datasets: [], by_address: true, blocked_hosts: ['blocked.example.org'], embed_allow: [], sclab_site_url: 'https://sclab.example.org' };
const U = await import(pathToFileURL(join(out, 'tier.js')).href);
const { render, dataset, runtime, ui, toasts, results, plotData, backendFactories, createBackend, viewerMode, viewer, VIEWER_TEXT: T } = U;
const { python, needsPython, START_AFTER_FIRST_PLOT, HINT_REST_MS, analyze, parseGenes, LazyBackend, JsReader, chooseSrc, plotDrawn, ViewerApp, openDataset, Renderer3D, Scatter3D } = U;
const { signedAddr, fetchGuard, memoryNeed, ANALYZE_MAX_BYTES, pySource, headSize, logParts, log, AboutColumn, AnalyzePanel, Inspector, viewLinks, srcOf, signedSearchSrc, phaseRows, bootCauses, headline } = U;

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 10000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await sleep(10);
  }
  throw new Error(`timed out: ${what}`);
};
const section = (s) => console.log(`ok ${s}`);
const html = (C, props) => render(C, props ? { props } : undefined).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;

// ---------------------------------------------------------------- Python's stand-in, counted at the worker factory

/** how the next Python boots: ok, fail, or hold (until gate.release()) */
const gate = { mode: 'ok', release: null };
/** a run held until released (temp_de / temp_score) */
const runGate = { hold: false, release: null };
/** the layer kinds Python says ({}: none) and whether a method's package loads */
const layersStub = { facts: {}, loadFail: false };
const made = [];
const PY_SUMMARY = (s) => ({ ...s, x_name: 'log1p', uns_keys: ['sclab'], layers: [...s.layers, 'scaled'], var_columns: [...s.var_columns, 'gene_ids'], history: [], lazy: true });

class StubPy {
  kind = 'pyodide';
  label = 'Pyodide';
  canInterrupt = false;
  calls = [];
  listeners = new Set();
  pending = new Set();
  disposed = false;
  boot(onEvent) {
    onEvent({ type: 'boot', phase: 'download', status: 'running', done: 1, total: 2 });
    if (gate.mode === 'fail') return Promise.reject(Object.assign(new Error('Engine host down\nmore'), { type: 'BootError' }));
    const env = { sclab: '0.5.0', python: '3.13', pyodide: '0.29', genes_split: true };
    if (gate.mode === 'hold') return new Promise((r) => (gate.release = () => r(env)));
    return Promise.resolve(env);
  }
  async call(method, params) {
    this.calls.push([method, params]);
    if (this.disposed) throw Object.assign(new Error('Stopped'), { type: 'Stopped' });
    switch (method) {
      case 'dataset.stage':
        // as the worker: a Zarr read at its address, anything else downloaded into /data
        if (params.source.format === 'zarr' || /\.zarr\/?$/.test(params.source.url)) return { path: params.source.url, name: params.source.name, bytes: 0, format: 'zarr' };
        return { path: `/data/${params.source.name}`, name: params.source.name, bytes: 1000, format: null };
      case 'dataset.inspect':
        return { format: params.format === 'zarr' ? 'zarr' : 'h5ad', format_label: '', bytes: 1000, n_obs: 2000, n_vars: 300, matrices: [], obsm: ['X_umap'], can_cap_barcodes: false, load_bytes: 0 };
      case 'dataset.view':
        return PY_SUMMARY(viewer.lazy()?.js?.datasetSummary ?? dataset.summary);
      case 'dataset.open':
        return { name: 'synthetic_3k', n_obs: 3000, n_vars: 500, x_dtype: 'float32', x_sparse: true, x_name: null, obs: [], var_columns: [], layers: [], obsm: [], obsp: [], uns_keys: [], history: [] };
      case 'results.list':
        return [];
      case 'dataset.bytes':
        return { bytes: 1000 };
      case 'viewer.layers':
        return layersStub.facts;
      case 'viewer.load_method':
        if (layersStub.loadFail) throw Object.assign(new Error('No wheel\nmore'), { type: 'InstallFailed' });
        return {};
      case 'viewer.temp_de':
      case 'viewer.temp_score': {
        if (runGate.hold) {
          await new Promise((r, j) => {
            const p = { r, j };
            this.pending.add(p);
            runGate.release = () => (this.pending.delete(p), r());
          });
        }
        if (method === 'viewer.temp_de') return { key: 'temporary:1', name: params.name, n_cells: 2000, samples: {}, not_tested: params.not_tested ?? [] };
        const values = new Float32Array(2000).map((_, i) => i / 2000);
        return { name: params.name, found: params.genes, missing: [], n: 2000, values };
      }
    }
    return {};
  }
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  cancel() {}
  cancelInstall() {}
  setS3Auth() {}
  cancelUpload() {}
  async stop() {
    return this.boot(() => {});
  }
  async dispose() {
    this.disposed = true;
    for (const p of this.pending) p.j(Object.assign(new Error('Stopped'), { type: 'Stopped' }));
    this.pending.clear();
  }
}
backendFactories.pyodide = () => {
  const b = new StubPy();
  made.push(b);
  return b;
};
const pyCalls = () => made.flatMap((b) => b.calls.map(([m]) => m));

// ---------------------------------------------------------------- #src checks (before any request)

{
  eq(chooseSrc(undefined).kind, 'none', 'no src: the configuration');
  eq(chooseSrc(`${HOST}x.h5`).kind === 'refused' && chooseSrc(`${HOST}x.h5`).text, T.unsupported, 'neither Zarr nor .h5ad (told from the address)');
  eq(chooseSrc('https://blocked.example.org/a.zarr', ['blocked.example.org']).text, T.blockedHost('blocked.example.org'), 'a blocked host');
  eq(chooseSrc('https://localhost/a.zarr').kind, 'refused', 'a local host');
  eq(chooseSrc('http://data.example.org/a.zarr').kind, 'refused', 'https only');
  eq(chooseSrc(`${HOST}a.h5ad`).kind, 'h5ad', 'an .h5ad');
  eq(chooseSrc(SRC).kind, 'zarr', 'a Zarr store');
  eq(requests.length, 0, 'no request for the checks');
  ok(runtime.backend instanceof LazyBackend, 'the tier makes the lazy backend');
  eq(made.length, 0, 'no worker at load');
  section('#src checks');
}

// ---------------------------------------------------------------- first paint: JavaScript only

{
  const t0 = performance.now();
  await viewer.start(location);
  eq(viewer.phase, 'ready', 'opened');
  eq(made.length, 0, 'no worker at first paint');
  eq([dataset.summary.n_obs, dataset.summary.n_vars], [2000, 300], 'the reader’s shape');
  const s = dataset.summary;
  const emb = s.obsm[0].key;
  const cat = s.obs.find((c) => c.kind === 'categorical').name;
  const [coords, color] = await Promise.all([
    runtime.backend.call('plot.coords', { data_key: emb, x: 0, y: 1 }),
    runtime.backend.call('plot.color', { column: cat }),
  ]);
  const firstMs = performance.now() - t0;
  eq([coords.n, coords.x.length], [2000, 2000], 'coords from the reader');
  eq(color.kind, 'categorical', 'a column color from the reader');
  const gene = (await runtime.backend.call('var.table', { columns: null, query: null, offset: 0, limit: 5 })).rows[0][0];
  const gc = await runtime.backend.call('plot.color', { gene, layer: null });
  eq(gc.kind === 'numeric' && gc.values.length, 2000, 'a gene from the reader');
  const lab = await runtime.backend.call('var.label_info', {});
  eq(lab.n, 300, 'gene labels from the reader until Python');
  const cats = await runtime.backend.call('columns.categories', { axis: 'obs', column: cat });
  ok(cats.categories.length > 1, 'categories from the reader');
  // a passive Python call waits, without starting it
  let listed = null;
  void runtime.backend.call('results.list', {}).then((r) => (listed = r));
  await sleep(50);
  eq([made.length, listed], [0, null], 'results wait for Python, no worker');
  // the layout from the first paint
  const page = html(ViewerApp, { start: false });
  has(page, T.dataFrom('data.example.org'), 'Data from <host>');
  has(page, 'data-about-address', 'About: the address');
  has(page, T.waitingPy, 'About: Waiting for Python');
  has(page, T.loading('data.example.org'), 'the loading line until the first plot draws');
  eq(ui.tabs.map(([, l]) => l), ['Plot', 'Select', 'Views', 'Results', 'Analyze'], 'the inspector’s tabs from the first paint');
  ok(ui.inspCollapsed || page.includes('data-tabs="insp"'), 'the inspector');
  hasnt(page, T.startingPct(0).split(' · ')[0] + ' ·', 'no Python status before it starts');
  hasnt(page, 'BootScreen', 'no Boot screen');
  // the app's dimensions here too: an embedding with 3 components or more opens in 3D, its z read by the reader
  eq([U.plots.mainControls.data_key, U.plots.mainControls.n_dimensions], ['X_umap', '2D'], '2 components: 2D');
  U.plots.update({ data_key: 'X_pca' });
  eq([U.plots.mainControls.n_dimensions, U.plots.mainControls.selected_axes_3], ['3D', 'X_PCA 3'], 'PCA opens in 3D');
  const c3 = await runtime.backend.call('plot.coords', { data_key: 'X_pca', x: 0, y: 1, z: 2 });
  eq([c3.z?.length, made.length], [2000, 0], 'the third component from the reader, no Python');
  U.plots.reset();
  // the start after the first plot: not before the plot drew
  ok(START_AFTER_FIRST_PLOT, 'the background start is on');
  await sleep(300);
  eq(made.length, 0, 'not started before the first plot drew');
  eq(python.why, [], 'no start asked');
  // view links: the dataset's address beside the unchanged payload; the address stays after the link is read
  const built = U.viewLinks.build({ kind: 'plot', controls: { data_key: emb, selected_axes_1: `${emb} 1`, selected_axes_2: `${emb} 2`, color: cat } }, true, '');
  ok(built && new URL(built.url).hash.startsWith(`#src=${SRC}&name=small-csc&v=1&view=`), `Copy link: #src=…&name=…&v=1&view=… (${built?.url})`);
  eq(U.decodeFragment(new URL(built.url).hash)?.ok, true, 'the payload reads with src beside it');
  ok(location.hash.startsWith(`#src=${SRC}`), 'the address keeps #src');
  console.log(`  first plot data (small-csc, 2,000 × 300, no Python): ${firstMs.toFixed(0)} ms`);
  section('first paint without Python');

  // the first plot draws: Python starts in the background (after the paint, in idle time)
  gate.mode = 'hold';
  const id0 = plotData.dataId();
  const layout = (h) => [...h.matchAll(/data-(viewer[a-z-]*|py-wait|run-strip)/g)].map((m) => m[1]).filter((x) => x !== 'py-wait');
  plotDrawn.mark();
  ok(viewer.drawn, 'the loading line goes');
  const before = layout(html(ViewerApp, { start: false }));
  hasnt(before.join(), 'viewer-loading', 'no loading line once drawn');
  await until(() => made.length === 1, 'started after the first plot');
  eq(python.why, ['background'], 'the background start');
  await until(() => python.starting, 'starting');
  has(html(ViewerApp, { start: false }), 'data-py-status="starting"', 'top bar: Starting Python · n%');
  has(html(ViewerApp, { start: false }), T.startingPct(python.pct), 'the percentage');
  gate.release();
  await until(() => python.ready, 'Python ready');
  await until(() => listed !== null, 'the waiting results call answered');
  const py = made[0];
  const stage = py.calls.find(([m]) => m === 'dataset.stage')[1];
  eq([stage.source.url, stage.source.format], [SRC, 'zarr'], 'Python opens the same store as Zarr');
  eq(py.calls.map(([m]) => m).slice(0, 3), ['dataset.stage', 'dataset.inspect', 'dataset.view'], 'stage, inspect, view');
  eq(py.calls.find(([m]) => m === 'dataset.view')[1].dense_genes, true, 'a gene of a dense matrix is read too');
  eq(dataset.summary.x_name, 'log1p', 'Python’s summary merged');
  eq(plotData.dataId(), id0, 'the same data id: nothing read again');
  eq(dataset.summary.obs.map((c) => c.name), s.obs.map((c) => c.name), 'the same columns');
  eq(dataset.summary.obsm, s.obsm, 'the same embeddings');
  const after = html(ViewerApp, { start: false });
  eq(layout(after), before, 'the same layout regions when Python arrives');
  hasnt(after, 'data-py-status', 'no status once ready');
  // plots stay the reader's
  const n0 = pyCalls().length;
  await runtime.backend.call('plot.coords', { data_key: emb, x: 0, y: 1 });
  await runtime.backend.call('plot.color', { column: cat });
  eq(pyCalls().length, n0, 'plots still read in JavaScript');
  await runtime.backend.call('var.label_info', {});
  eq(pyCalls().at(-1), 'var.label_info', 'gene labels from Python once ready');
  section('Python after the first plot · no layout change');
}

// ---------------------------------------------------------------- Analyze: the queue

{
  const b = runtime.backend;
  // Python not running: restart and hold its boot
  gate.mode = 'hold';
  void b.restartPython();
  await until(() => python.starting, 'restarting');
  analyze.form = 'score';
  analyze.genesText = 'g1, g2';
  eq(parseGenes(' a,b\nb\tc '), ['a', 'b', 'c'], 'genes split');
  analyze.run(0, ['g1']);
  ok(analyze.queued, 'Run queued while Python starts');
  analyze.run(0, ['g1']);
  ok(!analyze.queued, 'a second click cancels it');
  gate.release();
  await until(() => python.ready, 'ready');
  await sleep(30);
  ok(!pyCalls().includes('viewer.temp_score'), 'the canceled run never runs');

  gate.mode = 'hold';
  void b.restartPython();
  await until(() => python.starting, 'restarting again');
  analyze.run(0, ['g1']);
  ok(analyze.queued, 'queued');
  gate.release();
  await until(() => !analyze.running && pyCalls().includes('viewer.temp_score') && lastToast() === T.scoreAdded('Score 1'), 'the queued run ran once Python was ready');
  eq(pyCalls().filter((m) => m === 'viewer.temp_score').length, 1, 'once');
  ok(dataset.summary.obs.some((c) => c.name === 'Score 1'), 'a temporary column');
  const n0 = pyCalls().length;
  const c = await runtime.backend.call('plot.color', { column: 'Score 1' });
  eq([c.kind, pyCalls().length], ['numeric', n0], 'colored by the reader');
  ui.itab = 'results';
  ui.inspCollapsed = false;
  const insp = html(Inspector);
  ok(!insp.includes(T.noStoredResults) && insp.includes('Score 1') && insp.includes(T.scoreRow(analyze.scores[0].found, analyze.scores[0].asked)), 'Results: the score listed (Temporary · Gene list score · n of n genes)');
  section('Analyze queue');
}

// ---------------------------------------------------------------- failure, Retry

{
  const b = runtime.backend;
  gate.mode = 'fail';
  analyze.form = 'de';
  analyze.compare = 'groups';
  analyze.groupBy = dataset.summary.obs.find((c) => c.kind === 'categorical').name;
  analyze.group = '\u0000all';
  void b.restartPython().catch(() => {});
  await until(() => python.failed, 'failed');
  eq(python.error, 'Engine host down', 'the first line of the error');
  const page = html(ViewerApp, { start: false });
  has(page, T.pyFailed, "Python didn't start");
  has(page, 'data-py-retry', 'Retry');
  // the failure everywhere Python was waited for (no "Waiting for Python" left), Run off with its reason
  const about = html(AboutColumn);
  ok(about.includes(T.pyFailed) && !about.includes(T.waitingPy), 'About: the failure line, not Waiting for Python');
  const az = html(AnalyzePanel);
  hasnt(az, T.pyFirst.trim(), 'the estimate drops "Python starts first"');
  ok(/data-az-run="run"[^>]*aria-disabled="true"/.test(az) || /aria-disabled="true"[^>]*data-az-run="run"/.test(az), 'Run is off');
  ok(az.includes('Needs Python · it didn'), 'Run’s tooltip: Needs Python · it didn’t start');
  analyze.run(12);
  await until(() => analyze.dropped, 'the queued run dropped');
  ok(!pyCalls().includes('viewer.temp_de'), 'nothing ran');
  const coords = await runtime.backend.call('plot.coords', { data_key: dataset.summary.obsm[0].key, x: 0, y: 1 });
  eq(coords.n, 2000, 'the JS views keep working');
  gate.mode = 'ok';
  analyze.retry();
  await until(() => python.ready, 'Retry starts Python');
  ok(!analyze.dropped, 'the line goes');
  section('failure and Retry');
}

// ---------------------------------------------------------------- Close and restart during a run

{
  runGate.hold = true;
  const count = made.length;
  analyze.run(12);
  await until(() => analyze.running && pyCalls().includes('viewer.temp_de'), 'running');
  ok(analyze.running.name.startsWith('DE · '), 'the DE name');
  has(html(ViewerApp, { start: false }), 'data-job-chip', 'the job chip in the top bar');
  runGate.hold = false;
  await analyze.closeAndRestart();
  await until(() => !analyze.running, 'closed');
  eq(lastToast(), T.stopped(analyze.deName(12)), 'Stopped · <name>');
  eq(made.length, count + 1, 'a new Python');
  await until(() => python.ready && made.at(-1).calls.some(([m]) => m === 'dataset.view'), 'the store reopened');
  ok(viewer.phase === 'ready' && dataset.summary.n_obs === 2000, 'the views stay');
  section('Close and restart');
}

// ---------------------------------------------------------------- Layers, pseudobulk and Open in sclab on the page

{
  const { viewerLayers, LayersRow, ResultHeader } = U;
  viewerLayers.reset();
  layersStub.facts = {
    layers: [{ name: 'X', kind: 'lognorm' }, { name: 'counts', kind: 'counts' }],
    has_x: true, x_ref: null, roles: {}, suggested: { counts: 'counts' }, unscaled: 'X', no_matrix: null,
  };
  await viewerLayers.load();
  eq([viewerLayers.plot.layer, viewerLayers.counts.layer], ['X', 'counts'], 'the picks');
  const row = html(LayersRow);
  has(row, 'data-layers-button', 'the Layers row');
  has(row, 'title="Plot and test with X · raw counts: counts"', 'its tooltip');

  analyze.reset();
  analyze.compare = 'groups';
  analyze.groupBy = 'cell_type';
  analyze.group = '\u0000all';
  analyze.method = 'limma';
  await analyze.readColumns();
  eq([analyze.suggested, analyze.sample], [['sample'], 'sample'], 'the one sample-like column, preselected');
  eq(analyze.offReason(dataset.summary, 0), '', 'Run is on');
  const az = html(AnalyzePanel);
  has(az, 'data-az-suggested', 'the Suggested tag');
  ok(az.indexOf('data-az-suggested') > az.indexOf('</select>', az.indexOf('name="az-samples"')), 'the tag after the Samples select');
  const facts = viewerLayers.facts;
  viewerLayers.facts = null;
  hasnt(html(AnalyzePanel), 'data-az-reads', 'kinds not known yet: no "Reads" line (never one without its kind)');
  viewerLayers.facts = facts;
  has(az, 'Reads counts · raw counts', 'the layer read');
  ok(/\d+ contrasts · \d+( to \d+)? samples per side/.test(az), 'the count line');
  hasnt(az, 'name="az-layer"', 'no Layer select of its own');

  analyze.chooseSample('');
  eq(analyze.offReason(dataset.summary, 0), T.chooseSamples, 'Samples is required');
  analyze.chooseSample('sample');
  viewerLayers.userCounts = null;
  eq(analyze.offReason(dataset.summary, 0), T.needsRaw, 'Raw counts None');
  viewerLayers.userCounts = undefined;
  analyze.method = 'wilcoxon';
  viewerLayers.userPlot = 'counts';
  eq(analyze.offReason(dataset.summary, 0), T.needsLog, 'a cell-level test on raw counts');
  viewerLayers.userPlot = null;
  analyze.method = 'limma';

  const calls = () => made.flatMap((b) => b.calls);
  const runs = () => calls().filter(([m]) => m === 'viewer.temp_de');
  const before = runs().length;
  layersStub.loadFail = true;
  analyze.run(12);
  await until(() => analyze.loadFailed, 'the package fails to load');
  ok(!analyze.queued, 'the queued run dropped');
  has(html(AnalyzePanel), 'load pylimma · No wheel', 'said in place of Run');
  const { packageDetail } = U;
  eq(
    [packageDetail('The following error occurred while loading pylimma:; Failed to fetch'), packageDetail('The following error occurred while loading pylimma:\nTypeError: Failed to fetch.'), packageDetail('Could not install pylimma'), packageDetail('The following error occurred while loading pylimma:')],
    ['Failed to fetch', 'Failed to fetch', 'Could not install pylimma', ''],
    'a package error is one fragment',
  );
  eq([T.cantLoad('pylimma', 'Failed to fetch'), T.cantLoad('pylimma', '')], ["Can't load pylimma · Failed to fetch", "Can't load pylimma"], 'its line');
  layersStub.loadFail = false;
  analyze.retry();
  await until(() => analyze.hasPackage('limma'), 'Retry loads it');
  analyze.run(12);
  await until(() => !analyze.running && runs().length > before, 'ran');
  const sent = runs().at(-1)[1];
  eq([sent.method, sent.layer, sent.sample_key, sent.group_key, sent.reference_group, Array.isArray(sent.condition_group)], ['limma', 'counts', 'sample', 'cell_type', 'rest', true], 'the run: the Raw counts pick, the Samples column, the contrasts that can run');

  eq(viewer.appHref(), '', 'no app address in the build: no link');
  viewer.appUrl = 'https://app.example.org';
  viewer.everDrawn = true;
  const href = viewer.appHref();
  ok(href.startsWith(`https://app.example.org/?open=${SRC}&roles=X:lognorm,counts:counts#v=1&name=small-csc&view=`), `the dataset, the picks and the view: ${href}`);
  has(html(ViewerApp, { start: false }), 'data-open-app="top"', 'the button in the top bar');
  viewerMode.signed = true;
  eq(viewer.appHref(), '', 'a signed address is passed nowhere');
  has(html(ViewerApp, { start: false }), 't open in sclab · signed address', 'the button off with its reason');
  viewerMode.signed = false;
  viewer.appUrl = '';
  hasnt(html(ViewerApp, { start: false }), 'data-open-app', 'unset: no button');

  const header = html(ResultHeader, {
    size: 'compact',
    info: { key: 'temporary:1', kind: 'de', name: 'DE · cell_type', temporary: true, n_rows: 10, groups: ['a_vs_rest', 'b_vs_rest'], identities: [], columns: [], time: null, params: { group_key: 'cell_type', method: 'pseudobulk_limma', layer: 'counts', sample_key: 'sample' }, samples: { a_vs_rest: [4, 20] }, skipped: [{ group: 'b_vs_rest', reason: 'samples' }] },
  });
  has(header, 'sample · 4 vs 20 samples', 'samples per side');
  has(header, 'Under 2 samples per side · not tested: b', 'what was not tested');
  has(header, 'aria-label="Export"', 'Export in the viewer');
  // the settings line: the method as the form names it, wrapped, never cut
  const line = (method) => {
    const h = html(ResultHeader, {
      size: 'compact',
      info: { key: 'temporary:2', kind: 'de', name: 'DE · cell_type', temporary: true, n_rows: 10, groups: ['a_vs_rest'], identities: [], columns: [], time: null, params: { group_key: 'cell_type', method, layer: 'counts_of_a_long_layer_name', sample_key: 'donor' }, samples: { a_vs_rest: [4, 13] }, skipped: [] },
    });
    const m = /<p class="([^"]*)"[^>]*data-result-settings[^>]*>([\s\S]*?)<\/p>/.exec(h);
    return [m?.[2].trim(), /\bwhole\b/.test(m?.[1] ?? ''), h.includes('donor · 4 vs 13 samples')];
  };
  eq(line('pseudobulk_limma'), ['cell_type · vs rest · limma · counts_of_a_long_layer_name', true, true], 'limma, on a wrapping line, the samples on their own');
  eq([line('pseudobulk_edger')[0].split(' · ')[2], line('pseudobulk_deseq2')[0].split(' · ')[2], line('wilcoxon')[0].split(' · ')[2]], ['edgeR', 'DESeq2', 'wilcoxon'], 'the other methods');

  // before Python, a pick the reader can't read (a dense X) is waited for, not refused
  {
    const { LayerBlock } = U;
    const keep = [dataset.summary, viewerLayers.store, viewerLayers.facts, python.phase, viewerLayers.loaded];
    viewerLayers.loaded = false; // view only: no analysis has read the matrices
    dataset.summary = { ...keep[0], lazy: true, x_dtype: 'float32', layers: ['counts_log1p', 'spliced'] };
    viewerLayers.store = { readable: ['counts_log1p'], noMatrix: '' };
    viewerLayers.facts = null;
    python.phase = 'starting';
    const waiting = { title: T.waitingPy, why: 'Gene plots from X need Python · about 20\u00a0s', button: false };
    eq([viewerLayers.plot.layer, viewerLayers.block(null)], ['X', waiting], 'Waiting for Python, no button');
    const shown = html(LayerBlock, { block: waiting });
    has(shown, 'Waiting for Python', 'the heading');
    hasnt(shown, '<button', 'no button');
    python.phase = 'ready';
    eq(viewerLayers.block(null), waiting, 'Python ready, the layers not read yet: still waiting');
    const said = {
      layers: [{ name: 'X', kind: 'other', negative: true }, { name: 'counts_log1p', kind: 'lognorm' }, { name: 'spliced', kind: 'counts' }],
      has_x: true, x_ref: null, roles: {}, suggested: {}, unscaled: 'X', no_matrix: null, by_gene: ['X', 'counts_log1p'],
    };
    viewerLayers.facts = said;
    eq([viewerLayers.plot.layer, viewerLayers.block(null)], ['counts_log1p', null], 'X never picked: the pick moves to counts_log1p');
    viewerLayers.userPlot = 'X';
    eq([viewerLayers.plot.layer, viewerLayers.block(null)], ['X', null], 'X picked by the user: kept, and drawn from X (Python reads it)');
    viewerLayers.facts = { ...said, by_gene: ['counts_log1p'] };
    eq(viewerLayers.block(null), { title: T.noCopyTitle, why: T.noCopyWhy('X'), button: true }, 'Python can’t read it either: the dead end');
    eq(viewerLayers.block('spliced')?.title, T.noCopyTitle, 'and for a layer by cell only');
    viewerLayers.userPlot = null;
    viewerLayers.facts = null;
    python.phase = 'failed';
    eq(viewerLayers.block(null), { title: T.needsPy, why: '', button: true }, 'Python didn’t start: said so, with Layers');
    [dataset.summary, viewerLayers.store, viewerLayers.facts, python.phase, viewerLayers.loaded] = keep;
  }
  analyze.reset();
  viewerLayers.reset();
  layersStub.facts = {};
  section('Layers, pseudobulk, Open in sclab');
}

// ---------------------------------------------------------------- hints, on a backend of their own

{
  const js = viewer.lazy().js;
  python.reset();
  const fresh = () => {
    const lb = new LazyBackend(() => backendFactories.pyodide());
    lb.useZarr(js);
    python.reset();
    python.attach(lb);
    return lb;
  };
  gate.mode = 'ok';
  let lb = fresh();
  await sleep(50);
  eq(lb.created, 0, 'attached: nothing started');
  python.hint();
  await until(() => lb.created === 1, 'hint() starts it');
  eq(python.why, ['hint'], 'why');

  const node = () => {
    const ls = {};
    return { addEventListener: (k, f) => (ls[k] = f), removeEventListener: (k) => delete ls[k], fire: (k) => ls[k]?.() };
  };
  lb = fresh();
  let el = node();
  needsPython(el);
  el.fire('pointerenter');
  await sleep(HINT_REST_MS - 150);
  el.fire('pointerleave');
  await sleep(250);
  eq(lb.created, 0, 'a pass under 300 ms is no hint');
  el.fire('pointerenter');
  await sleep(HINT_REST_MS + 50);
  eq(lb.created, 1, 'resting 300 ms on a control that needs Python starts it');

  lb = fresh();
  el = node();
  needsPython(el);
  el.fire('focusin');
  await sleep(20);
  eq(lb.created, 1, 'the focus reaching it starts it');

  lb = fresh();
  await python.need();
  eq(lb.created, 1, 'a need starts it');

  // what the reader can't answer (a layer without a gene-major copy) is a need: Python starts, a passive call doesn't
  lb = fresh();
  void lb.call('results.list', {});
  await sleep(50);
  eq(lb.created, 0, 'a passive Python call starts nothing');
  const gene = (await js.varNames())[0];
  await lb.call('plot.color', { gene, layer: 'not-a-layer' });
  eq(lb.created, 1, 'a call the reader passes starts Python');

  // no start after the first plot until it drew, on its own backend too
  lb = fresh();
  await sleep(200);
  eq(lb.created, 0, 'not before a plot drew');
  plotDrawn.mark();
  await until(() => lb.created === 1, 'after the first plot');
  section('hints and the start after the first plot');

  // a first plot in 3D: the renderer reports its first frame with points (a stand-in WebGL2 context, no DOM)
  globalThis.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 0);
  globalThis.cancelAnimationFrame = (t) => clearTimeout(t);
  let points = 0;
  const context = (fixed) => new Proxy(fixed, { get: (o, k) => (k in o ? o[k] : /^[A-Z0-9_]+$/.test(k) ? k : () => ({})) });
  const gl = context({ drawingBufferWidth: 400, drawingBufferHeight: 300, getExtension: () => null, getShaderParameter: () => true, getProgramParameter: () => true, getParameter: (k) => (k === 'ALIASED_POINT_SIZE_RANGE' ? [1, 64] : 4), drawArrays: (_mode, _first, count) => (points += count) });
  const canvas = (ctx) => ({ width: 0, height: 0, getContext: () => ctx, addEventListener() {}, removeEventListener() {} });
  lb = fresh();
  let marks = 0;
  const offMark = plotDrawn.on(() => marks++);
  const g = new Renderer3D({ canvas: canvas(gl), overlay: canvas(context({})) });
  g.resize(400, 300, 1);
  await sleep(100);
  eq([marks, lb.created], [0, 0], '3D: a frame without points is no plot');
  g.setPoints(Float32Array.of(0, 1, 2), Float32Array.of(0, 1, 0), Float32Array.of(2, 0, 1));
  await until(() => marks > 0, '3D: the first frame with points');
  eq(points, 3, 'the points drawn');
  await until(() => lb.created === 1, '3D: Python starts after the first plot');
  eq(python.why, ['background'], '3D: the background start');
  g.destroy();
  offMark();
  delete globalThis.requestAnimationFrame;
  delete globalThis.cancelAnimationFrame;

  // no WebGL2: the 3D plot says so, the loading line goes and Python starts all the same
  lb = fresh();
  let fails = 0;
  const offFail = plotDrawn.onFail(() => fails++);
  const createElement = document.createElement;
  document.createElement = () => ({ getContext: () => null });
  const none = html(Scatter3D, { x: new Float32Array(1), y: new Float32Array(1), z: new Float32Array(1), enc: { n: 1 }, viewKey: 'k', label: 'PCA 3D' });
  document.createElement = createElement;
  has(none, '3D needs WebGL2', 'no WebGL2: the line');
  await until(() => fails === 1, 'no WebGL2: the plot reports it can’t draw');
  await until(() => lb.created === 1, 'no WebGL2: Python starts');
  offFail();
  section('a 3D first plot');
}

// ---------------------------------------------------------------- .h5ad: today's flow

{
  const H5 = `${HOST}synthetic_3k.h5ad`;
  heads.set(H5, 250_000_000);
  const lb = new LazyBackend(() => backendFactories.pyodide());
  runtime.backend = lb;
  python.reset();
  viewer.src = null;
  viewer.firstPaint = false;
  viewer.phase = 'boot';
  const count = made.length;
  await viewer.start({ hash: `#src=${H5}`, search: '' });
  ok(viewer.ask && !viewer.ask.refused, 'asked first');
  eq(made.length, count, 'no Python before Open');
  const page = html(ViewerApp, { start: false });
  has(page, 'Open this dataset?', 'the app’s dialog title');
  has(page, 'synthetic_3k.h5ad', 'its name');
  hasnt(page, 'data-viewer="full"', 'no layout: the Boot screen behind it');
  const opening = viewer.answer(true);
  await until(() => made.length === count + 1, 'Open boots Python');
  eq(lb.mode, 'python', 'everything Python’s');
  await opening;
  const calls = made.at(-1).calls.map(([m]) => m);
  ok(calls.includes('dataset.stage') && calls.includes('dataset.open'), `staged and opened in Python (${calls.join(', ')})`);

  heads.set(`${HOST}big.h5ad`, 2_300_000_000);
  viewer.src = null;
  await viewer.start({ hash: `#src=${HOST}big.h5ad`, search: '' });
  ok(viewer.ask?.refused.startsWith('Too large for the viewer · '), `over 1 GB refused (${viewer.ask?.refused})`);
  section('.h5ad');
}

// ---------------------------------------------------------------- a store over the reader's cell cap: Python reads it in place

{
  const lb = new LazyBackend(() => backendFactories.pyodide());
  runtime.backend = lb;
  python.reset();
  Object.assign(viewer, { src: null, firstPaint: false, phase: 'boot', ask: null });
  const count = made.length;
  const before = requests.length;
  await viewer.start({ hash: `#src=${HOST}stores/huge`, search: '' });
  eq(viewer.phase, 'ready', `opened in Python (${viewer.error ?? ''})`);
  eq(made.length, count + 1, 'Python started for it');
  eq(lb.mode, 'python', 'everything Python’s');
  const calls = made.at(-1).calls;
  const stage = calls.find(([m]) => m === 'dataset.stage')?.[1].source;
  eq([stage?.kind, stage?.url, stage?.format, stage?.name], ['url', `${HOST}stores/huge`, 'zarr', 'huge.zarr'], 'staged as a Zarr: format "zarr" and its .zarr name');
  ok(stage?.viewer && stage.viewer.query === '', 'staged guarded (the worker’s fetch guard)');
  ok(stage?.viewer?.meta?.format === 3 && JSON.parse(stage.viewer.meta.root).consolidated_metadata, 'Python is shown the metadata the reader validated');
  eq(fetchGuard.stageGuard(stage.url, true, stage.viewer).base, `${HOST}stores/huge`, 'the worker’s guard takes it');
  ok(calls.some(([m]) => m === 'dataset.view') && !calls.some(([m]) => m === 'dataset.open'), 'opened lazily (dataset.view), never read whole');
  eq(requests.slice(before).filter((u) => u.startsWith(`${HOST}stores/huge`) && !u.startsWith(`${HOST}stores/huge/`)).length, 0, 'never downloaded from its address');
  // the same for an .h5ad: its download is capped in the worker
  const h = pySource(chooseSrc(`${HOST}a.h5ad`));
  eq([h.url, h.format, h.viewer?.maxBytes], [`${HOST}a.h5ad`, undefined, 1e9], 'an .h5ad: a guarded download under the 1 GB cap');
  section('too large for the reader: Python reads the store in place');
}

// ---------------------------------------------------------------- the worker's fetch guard (no redirect, byte caps)

{
  const { guardedFetch, guardOf, capBody, TooLargeError, RefusedError, GUARD_INIT, stageGuard, chunkProblem, captureMeta } = fetchGuard;
  const seen = [];
  const fake = async (input, init) => (seen.push([String(input instanceof Request ? input.url : input), init]), new Response('x'));
  // the store's root metadata as the reader read it (v3, consolidated)
  const META = {
    format: 3,
    root: JSON.stringify({
      zarr_format: 3,
      node_type: 'group',
      attributes: { 'encoding-type': 'anndata' },
      consolidated_metadata: { kind: 'inline', must_understand: false, metadata: { X: { zarr_format: 3, node_type: 'array', shape: [10, 5], data_type: 'float32', chunk_grid: { name: 'regular', configuration: { chunk_shape: [10, 5] } }, codecs: [{ name: 'bytes' }] }, obs: { zarr_format: 3, node_type: 'group', attributes: {} } } },
    }),
  };
  const guards = [guardOf(`${HOST}s.zarr`, { maxBytes: 1000, query: 'sv=1&sig=abcd1234', meta: META })];
  const f = guardedFetch(fake, () => guards);
  await f('https://cdn.example.org/pyodide.js', { cache: 'no-cache' });
  eq(seen.at(-1), ['https://cdn.example.org/pyodide.js', { cache: 'no-cache' }], 'another host passes as it is');
  await f(new Request(`${HOST}s.zarr/X/c/0/0`), { headers: { Range: 'bytes=0-9' } });
  const [u, init] = seen.at(-1);
  eq(u, `${HOST}s.zarr/X/c/0/0?sv=1&sig=abcd1234`, 'a key under the store: its query added (pyfetch’s Request too)');
  eq([init.redirect, init.credentials, init.referrerPolicy], [GUARD_INIT.redirect, 'omit', 'no-referrer'], 'no redirect, no cookies, no referrer');
  eq(new Headers(init.headers).get('range'), 'bytes=0-9', 'its headers kept');
  // M1: the host is guarded, not only the address's path
  const refused = async (url) => {
    const n = seen.length;
    const e = await f(url).then(() => null, (x) => x);
    return e instanceof RefusedError && seen.length === n && !e.message.includes('abcd1234');
  };
  ok(await refused(`${HOST}s.zarr/?list-type=2&prefix=X/&delimiter=/`), 'a listing under the store: refused, nothing asked');
  ok(await refused(`${HOST}?list-type=2&prefix=s.zarr/`), 'a listing of its bucket (FetchStore’s list_objects): refused, nothing asked');
  ok(await refused(`${HOST}other/thing`), 'another path on its host: refused');
  ok(await refused(`${HOST}s.zarr/../other`), 'a path out of the store: refused');
  ok(await refused(`${HOST}s.zarrx/X`), 'a sibling with the same prefix: refused');
  for (const k of ['%2e%2e/%2e%2e/x/c/0', '.%2E/x', '%2E./x', 'X\\..\\..\\x', 'X/%2E'])
    ok(await refused(`${HOST}s.zarr/${k}`), `an encoded dot segment or a backslash: refused (${k})`);
  const enc = [guardOf('https://h.com/a/s.zarr', { meta: META })];
  ok(await guardedFetch(fake, () => enc)('https://h.com/a/s.zarr/%2e%2e/%2e%2e/x/c/0').then(() => false, (e) => e instanceof RefusedError), 'https://h.com/a/s.zarr/%2e%2e/%2e%2e/x/c/0: refused');
  // the metadata: the reader's copy, never the host's again
  let n = seen.length;
  const root = await f(`${HOST}s.zarr/zarr.json`);
  eq([root.status, await root.text(), seen.length], [200, META.root, n], 'the root zarr.json: the copy the reader validated, nothing asked');
  const x = await f(`${HOST}s.zarr/X/zarr.json`);
  eq([x.status, JSON.parse(await x.text()).shape], [200, [10, 5]], 'an array’s zarr.json: from the consolidated metadata');
  eq([(await f(`${HOST}s.zarr/X/.zarray`)).status, (await f(`${HOST}s.zarr/var/zarr.json`)).status, seen.length], [404, 404, n], 'metadata it doesn’t list: 404, nothing asked');
  // the worker's own host (the dev server's fixtures, Pyodide's): only the address's path; still no listing
  const own = [guardOf('https://app.example.org/@fixtures/s.zarr', { meta: META, selfOrigin: 'https://app.example.org' })];
  const fo = guardedFetch(fake, () => own);
  await fo('https://app.example.org/pyodide/pyodide.asm.wasm');
  eq(seen.at(-1)[1], undefined, 'the worker’s own host: its files pass as they are');
  ok(await fo('https://app.example.org/@fixtures/?list-type=2').then(() => false, (e) => e instanceof RefusedError), 'the worker’s own host: a listing refused');
  // an .h5ad: its one address
  const h = [guardOf(`${HOST}a.h5ad?X-Amz-Signature=abcd1234`, { zarr: false, maxBytes: 1000 })];
  const fh = guardedFetch(fake, () => h);
  await fh(`${HOST}a.h5ad?X-Amz-Signature=abcd1234`);
  eq(seen.at(-1)[0], `${HOST}a.h5ad?X-Amz-Signature=abcd1234`, 'an .h5ad: its address as given');
  ok(await fh(`${HOST}b.h5ad`).then(() => false, (e) => e instanceof RefusedError), 'an .h5ad: anything else on its host refused');
  // staging: consolidated metadata the reader validated, chunks within the reader's cap
  let why = '';
  try {
    stageGuard(`${HOST}s.zarr`, true, { query: '' });
  } catch (e) {
    why = e.message;
  }
  ok(/No consolidated metadata/.test(why), `a store without the reader’s metadata: refused (${why})`);
  const big = JSON.parse(META.root);
  big.consolidated_metadata.metadata.X.chunk_grid.configuration.chunk_shape = [100000, 1000];
  const bigMeta = { format: 3, root: JSON.stringify(big) };
  ok(/X: chunks of 400 MB decoded · limit 64 MB/.test(chunkProblem(bigMeta)), `Low 2: a chunk over the reader’s decoded cap (${chunkProblem(bigMeta)})`);
  why = '';
  try {
    stageGuard(`${HOST}s.zarr`, true, { meta: bigMeta });
  } catch (e) {
    why = e.message;
  }
  ok(/Can't read in the browser · X: chunks/.test(why), 'Low 2: refused before Python opens it');
  const v2 = { format: 2, root: JSON.stringify({ zarr_consolidated_format: 1, metadata: { '.zgroup': { zarr_format: 2 }, 'X/.zarray': { chunks: [5000, 5000], dtype: '<f8', shape: [5000, 5000] } } }) };
  ok(/X: chunks of 200 MB/.test(chunkProblem(v2)), 'Low 2: a v2 chunk (its dtype’s size)');
  eq(chunkProblem(META), '', 'chunks within the cap: no problem');
  const typed = (data_type, chunk_shape) => {
    const d = JSON.parse(META.root);
    Object.assign(d.consolidated_metadata.metadata.X, { data_type, chunk_grid: { name: 'regular', configuration: { chunk_shape } } });
    return { format: 3, root: JSON.stringify(d) };
  };
  ok(/X: chunks of 1600 MB/.test(chunkProblem(typed({ name: 'fixed_length_utf32', configuration: { length_bytes: 400_000_000 } }, [4]))), 'fixed_length_utf32 with length_bytes 400000000, chunk [4]: refused');
  ok(/X: a data type the viewer doesn't size/.test(chunkProblem(typed({ name: 'mystery' }, [4]))), 'a v3 data type not known: refused');
  eq(chunkProblem(typed('string', [1000])), '', 'a v3 string: 8 bytes an element');
  const v2t = (dtype, chunks) => ({ format: 2, root: JSON.stringify({ zarr_consolidated_format: 1, metadata: { '.zgroup': { zarr_format: 2 }, 'X/.zarray': { chunks, dtype, shape: chunks } } }) });
  ok(/X: chunks of 75 MB/.test(chunkProblem(v2t([['a', '<f8'], ['b', '|S12', [4]], ['c', [['d', '<i4']]]], [1_250_000]))), 'a v2 structured dtype: its fields summed (8 + 4×12 + 4 = 60 bytes × 1.25M)');
  ok(/doesn't size/.test(chunkProblem(v2t('<x7', [4]))) && /doesn't size/.test(chunkProblem(v2t('|V', [4]))), 'a v2 dtype not known: refused');
  eq([chunkProblem(v2t('<M8[ns]', [1000])), chunkProblem(v2t('|O', [1000])), chunkProblem(v2t('<U12', [1000]))], ['', '', ''], 'v2 datetimes, objects, fixed unicode: sized');
  // the reader's copy: kept as the reader reads it
  const kept = captureMeta(async (u) => (u === `${HOST}k.zarr/zarr.json` ? new Response(META.root) : new Response(null, { status: 404 })), `${HOST}k.zarr`);
  const body = await (await kept.fetch(`${HOST}k.zarr/zarr.json`, {})).text();
  eq([body, kept.meta()], [META.root, META], 'captureMeta: the reader reads it as sent, the copy is the same bytes');
  let said = null;
  try {
    capBody(new Response('y'.repeat(10), { headers: { 'Content-Length': '5000' } }), 1000, `${HOST}a.h5ad?X-Amz-Signature=abcd1234`);
  } catch (e) {
    said = e;
  }
  ok(said instanceof TooLargeError && !said.message.includes('abcd1234'), 'a Content-Length over the cap: refused at once, the message without the signature');
  // a real server on this machine: a redirect to a private host, a lying HEAD, a listing that redirects
  const { createServer } = await import('node:http');
  let listed = 0;
  const srv = createServer((req, res) => {
    if (req.url === '/private') return res.end('secret');
    if (req.url === '/redir/zarr.json' || req.url.startsWith('/redir?') || req.url.startsWith('/?list-type')) {
      if (req.url.includes('list-type')) listed++;
      return res.writeHead(302, { Location: `http://127.0.0.1:${srv.address().port}/private` }).end();
    }
    if (req.url === '/big.h5ad') {
      if (req.method === 'HEAD') return res.writeHead(200, { 'Content-Length': '100' }).end();
      res.writeHead(200);
      for (let i = 0; i < 6; i++) res.write(Buffer.alloc(1000, 1));
      return res.end();
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const live = guardedFetch(realFetch, () => [guardOf(`${base}/redir`), guardOf(`${base}/big.h5ad`, { zarr: false, maxBytes: 1000 })]);
  eq((await realFetch(`${base}/redir/zarr.json`)).status, 200, 'unguarded, the redirect is followed (the check’s premise)');
  let redirected = null;
  await live(`${base}/redir/zarr.json`).catch((e) => (redirected = e));
  ok(redirected, `guarded: a redirect to a private host is refused (${redirected?.cause?.message ?? redirected?.message})`);
  listed = 0;
  let lst = null;
  await live(`${base}/?list-type=2&prefix=redir/`).catch((e) => (lst = e));
  ok(lst instanceof RefusedError && listed === 0, 'M1: the listing that redirects is refused before it is asked');
  const hs = await headSize(`${base}/big.h5ad`, realFetch);
  eq(hs.ok && hs.bytes, 100, 'the HEAD says 100 bytes');
  let lied = null;
  await live(`${base}/big.h5ad`).then((r) => r.arrayBuffer()).catch((e) => (lied = e));
  ok(lied instanceof TooLargeError || lied?.cause instanceof TooLargeError || /Too large/.test(String(lied?.message)), `a lying HEAD: the download stops at the cap (${lied?.message})`);
  srv.close();
  section('the worker’s fetch guard');
}

// ---------------------------------------------------------------- Analyze's memory estimate

{
  const big = { n_obs: 1_000_000, n_vars: 30_000, lazy: true, load_bytes: 2e9, x_sparse: true };
  ok(memoryNeed('de', big) > ANALYZE_MAX_BYTES, 'a store whose matrices take 2 GB: over the cap');
  ok(memoryNeed('de', { n_obs: 20_000, n_vars: 2000, lazy: true, load_bytes: 2e8, x_sparse: true }) < ANALYZE_MAX_BYTES, '20,000 cells: under it');
  eq(memoryNeed('score', { n_obs: 500_000, n_vars: 2000, lazy: true, load_bytes: 0, x_sparse: false }), 500_000 * 2000 * 4 + 500_000 * 1000 * 4, 'before Python: a dense X counted at float32');
  analyze.form = 'de';
  eq(analyze.offReason(big, 0), T.tooLargeAnalyze, 'Run off: Too large to analyze in the browser');
  const keep = dataset.summary;
  dataset.summary = { ...keep, ...big };
  const panel = html(AnalyzePanel);
  dataset.summary = keep;
  const est = /data-az-estimate[^>]*>([^<]*)</.exec(panel)?.[1];
  const off = /data-az-off[^>]*>([\s\S]*?)<\/span>/.exec(panel)?.[1].replace(/<!--.*?-->/g, '').trim();
  eq([est, off, panel.includes('Open in sclab')], [T.tooLargeAnalyze, T.tooLargeAnalyze, false], 'the refusal on the estimate line and beside Run; no app address, no link');
  viewer.appUrl = 'https://app.example.org';
  viewer.everDrawn = true;
  dataset.summary = { ...keep, ...big };
  const linked = html(AnalyzePanel).replace(/<!--.*?-->/g, '');
  dataset.summary = keep;
  viewer.appUrl = '';
  eq(linked.split(`${T.tooLargeAnalyze} · <a `).length - 1, 2, 'with the app’s address: " · Open in sclab" after both, spaced on each side');
  section('Analyze’s memory estimate');
}

// ---------------------------------------------------------------- signed addresses (SPEC §3.12)

{
  const S = signedAddr;
  for (const q of ['X-Amz-Signature=abcd', 'X-Amz-Credential=a', 'X-Amz-Security-Token=t', 'X-Goog-Signature=abcd', 'sv=2024&sig=abcd', 'se=2027-01-01', 'sp=r', 'Expires=1&Signature=abcd&Key-Pair-Id=K', 'token=abcd'])
    ok(S.isSigned(`${HOST}a.h5ad?${q}`), `signed: ${q}`);
  ok(!S.isSigned(`${HOST}a.h5ad?download=1`) && !S.isSigned(`${HOST}a.h5ad`), '?download=1 is no signature');
  eq(S.redactSigned(`GET ${HOST}a.h5ad?X-Amz-Signature=abcd1234: HTTP 403`), `GET ${HOST}a.h5ad?…: HTTP 403`, 'redacted in text');
  const SECRET = 'deadbeefsecret0123';
  const raw = `${HOST}synthetic_3k.h5ad?X-Amz-Credential=AKIA%2F20261228&X-Amz-Signature=${SECRET}&download=1`;
  eq(srcOf(`#src=${raw}&plot=embedding`, ''), raw, 'an address written as is keeps its query (up to the viewer’s own names)');
  const c = chooseSrc(raw);
  eq([c.kind, c.url, c.signed, c.shown], ['h5ad', raw, true, `${HOST}synthetic_3k.h5ad`], 'a signed .h5ad: read at its address, shown without the query');
  const z = chooseSrc(`${HOST}s.zarr?sv=1&sig=${SECRET}`);
  eq([z.kind, z.url, z.query, z.signed], ['zarr', `${HOST}s.zarr`, `sv=1&sig=${SECRET}`, true], 'a signed Zarr: the store’s address, its query apart');
  const d = chooseSrc(`${HOST}d.h5ad?download=1`);
  eq([d.signed, d.shown], [false, `${HOST}d.h5ad?download=1`], 'other parameters pass through');

  // opened: asked, Python fetches it, nothing else carries the signature
  heads.set(raw, 250_000_000);
  const lb = new LazyBackend(() => backendFactories.pyodide());
  runtime.backend = lb;
  python.reset();
  Object.assign(viewer, { src: null, firstPaint: false, phase: 'boot', ask: null });
  globalThis.location.hash = `#src=${raw}`;
  await viewer.start({ hash: `#src=${raw}`, search: '' });
  ok(viewer.ask && !viewer.ask.refused, 'asked first');
  ok(!html(ViewerApp, { start: false }).includes(SECRET), 'the dialog: no signature');
  await viewer.answer(true);
  eq(viewer.phase, 'ready', `opened (${viewer.error ?? ''})`);
  const calls = made.at(-1).calls;
  const stage = calls.find(([m]) => m === 'dataset.stage')[1].source;
  eq([stage.url, stage.viewer?.maxBytes], [raw, 1e9], 'Python’s worker downloads it at its address, capped');
  const others = JSON.stringify(calls.filter(([m]) => m !== 'dataset.stage'));
  ok(!others.includes(SECRET) && others.includes(`${HOST}synthetic_3k.h5ad`), 'the load line’s source (History, Code): the address without its query');
  eq(viewLinks.off, T.cantLinkSigned, "Copy link off: Can't link · signed address");
  eq(viewLinks.build({ kind: 'plot', controls: {} }, true, ''), null, 'no link is built');
  const about = html(AboutColumn);
  ok(about.includes(`${HOST}synthetic_3k.h5ad`) && about.includes('data-signed') && !about.includes(SECRET), 'About: the address without its query, and "signed"');
  has(about, T.shape({ cells: 3000, genes: 500 }), 'About: cells × genes of the .h5ad');
  log.error('dataset.open', { type: 'HTTPError', message: `Could not download ${raw}: HTTP 403` });
  log.event(`opened ${raw}`);
  const parts = JSON.stringify(await logParts());
  ok(!parts.includes(SECRET) && !parts.includes('AKIA%2F20261228'), 'the bug report: no signature');
  eq(viewerMode.srcFragment(), `src=${raw}`, 'the page’s own address bar keeps it as pasted');
  // a Zarr with a query (signed, ?download=1): opened in JavaScript, its stage at the address registered for it (the
  // dev server's mapping too: both are pyAddress of the store's address)
  for (const q of [`sv=1&sig=${SECRET}`, 'download=1']) {
    const addr = `${HOST}small-csc.zarr?${q}`;
    runtime.backend = new LazyBackend(() => backendFactories.pyodide());
    python.reset();
    Object.assign(viewer, { src: null, firstPaint: false, phase: 'boot', ask: null });
    globalThis.location.hash = `#src=${addr}`;
    const before = requests.length;
    await viewer.start({ hash: `#src=${addr}`, search: '' });
    eq(viewer.phase, 'ready', `a Zarr with ?${q.split('=')[0]}=…: opened (${viewer.error ?? ''})`);
    ok(requests.slice(before).every((u) => !u.startsWith(`${HOST}small-csc.zarr/`) || u.endsWith(`?${q}`)), 'its query on each of the reader’s requests');
    const src = pySource(viewer.src);
    ok(viewerMode.allows('dataset.stage', { source: src }) && !src.url.includes('?'), 'its stage: the registered address, without the query');
  }
  // Low 3: a signed address in the query moves to the fragment (never sent again), and no link carries it
  const qs = `?src=${HOST}s.zarr?sv=1&sig=${SECRET}&plot=embedding`;
  eq(signedSearchSrc('', qs), { search: '?plot=embedding', hash: `#src=${HOST}s.zarr?sv=1&sig=${SECRET}` }, '?src= signed: into the fragment, the query without it');
  eq(signedSearchSrc('#v=1', `?src=${encodeURIComponent(`${HOST}a.h5ad?X-Amz-Signature=${SECRET}`)}`), { search: '', hash: `#src=${HOST}a.h5ad?X-Amz-Signature=${SECRET}&v=1` }, '?src= encoded: the same');
  eq([signedSearchSrc('', `?src=${HOST}d.zarr?download=1`), signedSearchSrc(`#src=${HOST}s.zarr`, qs)], [null, null], 'not signed, or a fragment src: nothing moves');
  Object.assign(location, { search: qs, hash: '', href: `${ORIGIN}/${qs}`, pathname: '/' });
  const replaced = [];
  const rs = history.replaceState;
  history.replaceState = (st, t, url) => (replaced.push(url), Object.assign(location, { search: new URL(url, ORIGIN).search, hash: new URL(url, ORIGIN).hash, href: new URL(url, ORIGIN).href }));
  runtime.backend = new LazyBackend(() => backendFactories.pyodide());
  python.reset();
  Object.assign(viewer, { src: null, firstPaint: false, phase: 'boot', ask: null });
  await viewer.start(location);
  history.replaceState = rs;
  eq([replaced.length, location.search, viewer.src?.signed], [1, '?plot=embedding', true], 'the page: the query form replaced before the read, opened signed');
  ok(!viewerMode.fullLink(`${ORIGIN}/?src=${HOST}s.zarr?sv=1&sig=${SECRET}&embed=1#src=x`).includes(SECRET), 'fullLink: no query-form signed address');
  Object.assign(location, { search: '', hash: `#src=${SRC}`, href: `${ORIGIN}/#src=${SRC}` });
  viewerMode.signed = false;
  section('signed addresses');
}

// ---------------------------------------------------------------- refusals: a plain page, no Boot screen

{
  for (const [src, text] of [
    ['https://localhost/a.zarr', T.blockedHost('localhost')],
    [`${HOST}x.h5`, T.unsupported],
  ]) {
    Object.assign(viewer, { src: null, firstPaint: false, phase: 'boot', ask: null, error: null });
    await viewer.start({ hash: `#src=${src}`, search: '' });
    const page = html(ViewerApp, { start: false });
    ok(page.includes('data-viewer-message') && page.includes(text.split(' · ')[0]), `${src}: the refusal (${text})`);
    ok(!page.includes('First-time setup') && !page.includes('Choose data while Python starts') && !page.includes('Phase 1'), `${src}: no Boot screen`);
    hasnt(page, '>Retry<', `${src}: nothing to retry`);
  }
  heads.set(`${HOST}synthetic_3k.h5ad`, 250_000_000);
  Object.assign(viewer, { src: null, firstPaint: false, phase: 'boot', ask: null, error: null });
  await viewer.start({ hash: `#src=${HOST}synthetic_3k.h5ad`, search: '' });
  ok(!html(ViewerApp, { start: false }).includes('First-time setup'), '.h5ad: asked on a plain page');
  await viewer.answer(false);
  const page = html(ViewerApp, { start: false });
  ok(page.includes('data-viewer-message') && page.includes(T.notOpened) && !page.includes('First-time setup'), 'Cancel: Not opened, no Boot screen');
  // the Results tab with nothing stored; the + menu and DE vs rest open Analyze
  python.reset();
  analyze.reset(); // a new page: no scores
  ui.itab = 'results';
  ui.inspCollapsed = false;
  const insp = html(Inspector);
  ok(insp.includes(T.noStoredResults) && insp.includes(T.analyzeRuns), 'Results: No stored results · Analyze runs a temporary DE or gene list score');
  analyze.openFor('score');
  eq([ui.itab, analyze.form], ['analyze', 'score'], 'the + menu’s Gene list score opens Analyze');
  analyze.openFor('de', 'selection');
  eq([analyze.form, analyze.compare], ['de', 'selection'], 'DE vs rest: Selection vs rest');
  // the Boot screen (.h5ad): no service worker in the tier, so no isolation phase
  const rows = phaseRows();
  eq(rows.map((r) => [r.num, r.phase]), [['Phase 1', 'download'], ['Phase 2', 'start'], ['Phase 3', 'ready']], 'Boot screen: three phases, no service worker');
  ok(!JSON.stringify([rows, bootCauses(), headline()]).match(/service worker/i), 'Boot screen: no service worker wording (phases, causes, headline)');
  section('refusals and empty states');
}

// ---------------------------------------------------------------- redirects (url-args.md Redirects)

{
  const HF = 'https://huggingface.co/datasets/u/r/resolve/main/';
  const R = U.URL_ARGS_TEXT;
  const base = globalThis.fetch;
  // the data host behind huggingface.co's addresses
  const via = (o = {}) => redirectFetch({ inner: base, from: HF, at: HOST, ...o });

  // the worker's guard (Python's reads, the .h5ad download)
  const { guardedFetch, stageGuard, RefusedError } = fetchGuard;
  const META = { format: 3, root: readFileSync(join(FIX, 'small-csc.zarr/zarr.json'), 'utf8') };
  const chunk = `${HF}small-csc.zarr/obs/pseudotime/c/0`;
  {
    const f = via();
    const guards = [stageGuard(`${HF}small-csc.zarr`, true, { meta: META, query: 'download=1', blocked: ['blocked.example.org'] })];
    const g = guardedFetch(f, () => guards);
    const res = await g(chunk, { redirect: 'error' });
    ok(res.status === 200 && (await res.arrayBuffer()).byteLength > 0, 'guard: a listed host’s chunk, followed');
    eq(f.calls.map((c) => [c.url, c.redirect]), [[`${chunk}?download=1`, 'follow']], 'guard: its query added, followed');
    ok(!FINAL.test(res.url), 'guard: the answer is not at the final address');
  }
  for (const to of ['https://10.0.0.1', 'http://cdn.example.net', 'https://blocked.example.org']) {
    const f = via({ to: () => to });
    const guards = [stageGuard(`${HF}small-csc.zarr`, true, { meta: META, blocked: ['blocked.example.org'] })];
    const e = await guardedFetch(f, () => guards)(chunk).then(() => null, (x) => x);
    eq([e?.name, e?.message], ['LinkRedirectError', R.redirectBlocked], `guard: redirected to ${to}: refused, in the words`);
    ok(f.bodies.length === 1 && f.bodies[0].read === 0 && f.bodies[0].canceled, 'guard: the body canceled, no bytes used');
  }
  {
    const h5 = `${HF}a.h5ad?X-Amz-Signature=linksecret`;
    const f = via({ inner: async () => new Response('hdf5'), to: () => 'https://cdn.example.net' });
    const g = guardedFetch(f, () => [stageGuard(h5, false, {})]);
    eq(await (await g(h5)).text(), 'hdf5', 'guard: an .h5ad on a listed host, followed');
    eq(f.calls.map((c) => [c.url, c.redirect]), [[h5, 'follow']], 'guard: at its address');
    ok((await g(`${HF}b.h5ad`).then(() => null, (e) => e)) instanceof RefusedError, 'guard: nothing else on the host');
  }
  for (const from of ['https://data.example.org/u/', 'https://evilhuggingface.co/u/', 'https://zenodo.org.evil.net/u/']) {
    const f = redirectFetch({ inner: async () => new Response('x'), from });
    const e = await guardedFetch(f, () => [stageGuard(`${from}a.h5ad`, false, {})])(`${from}a.h5ad`).then(() => null, (x) => x);
    eq([e?.message, f.calls.map((c) => c.redirect)], [R.redirects, ['error', 'manual']], `guard: ${new URL(from).host} redirects: refused`);
    ok(f.bodies.length === 0, 'guard: nothing followed');
  }
  ok(/if \(e instanceof LinkRedirectError && !o\.link\) throw linkDownloadError\(url, undefined, e\.message\)/.test(readFileSync(join(root, 'src/lib/backend/pyodide/worker.ts'), 'utf8')), 'the worker’s download says a refused redirect as a link’s');

  // the .h5ad's size check
  // the range's answer as a cross-origin page reads it: its Content-Length (1), Content-Range only when exposed
  const sized = (status = 200, exposed = false) => async (url, init) => {
    if (init.method === 'HEAD') return new Response(null, { status, headers: { 'Content-Length': '1234' } });
    return new Response('x', { status: 206, headers: { 'Content-Length': '1', ...(exposed ? { 'Content-Range': 'bytes 0-0/4321' } : {}) } });
  };
  const one = `${HF}a.h5ad`;
  const host = (o) => redirectFetch({ from: HF, at: HOST, inner: sized(), ...o });
  eq(await headSize(one, host()), { ok: true, bytes: 1234 }, 'size: HEAD followed');
  eq(await headSize(one, host({ inner: sized(403, true) })), { ok: true, bytes: 4321 }, 'size: a signed CDN address that refuses HEAD: the one-byte range, its Content-Range');
  eq(await headSize(one, host({ inner: sized(403) })), { ok: true, bytes: 0 }, 'size: a 206 without a readable Content-Range: unknown, never the range’s length');
  for (const to of ['https://192.168.0.1', 'http://cdn.example.net']) {
    const f = host({ to: () => to });
    eq(await headSize(one, f), { ok: false, detail: R.redirectBlocked, final: true }, `size: redirected to ${to}: refused`);
    ok(f.calls.length === 1, 'size: not asked again');
  }
  eq(await headSize(one, host({ to: () => 'https://blocked.example.org' }), ['blocked.example.org']), { ok: false, detail: R.redirectBlocked, final: true }, 'size: the deploy’s blocked hosts too');
  for (const from of ['https://data.example.org/u/', 'https://figshare.com.evil.net/u/']) {
    eq(await headSize(`${from}a.h5ad`, redirectFetch({ inner: sized(), from })), { ok: false, detail: R.redirects, final: true }, `size: ${new URL(from).host} redirects: refused`);
  }

  // the viewer itself: a listed host's store, its chunks on a CDN; the link is all the app shows, records or hands on
  const store = `${HF}small-csc.zarr`;
  const fresh = async (src) => {
    runtime.backend = new LazyBackend(() => backendFactories.pyodide());
    python.reset();
    Object.assign(viewer, { src: null, firstPaint: false, phase: 'boot', ask: null, error: null, final: false });
    Object.assign(location, { search: '', hash: `#src=${src}`, href: `${ORIGIN}/#src=${src}` });
    await viewer.start(location);
  };
  viewerMode.signed = false;
  const f = via({ when: (k) => !k.endsWith('zarr.json') });
  globalThis.fetch = f;
  await fresh(store);
  eq(viewer.phase, 'ready', `a listed host’s store opened (${viewer.error ?? ''})`);
  const cat = dataset.summary.obs.find((c) => c.kind === 'categorical').name;
  const color = await runtime.backend.call('plot.color', { column: cat });
  eq([color.kind, f.bodies.length > 0], ['categorical', true], 'its chunks read through the redirect');
  await python.need();
  const calls = made.at(-1).calls;
  const stage = calls.find(([m]) => m === 'dataset.stage')[1].source;
  eq([stage.url, stage.viewer.blocked], [store, ['blocked.example.org']], 'Python is given the link; the guard the deploy’s blocked hosts');
  const link = U.viewLinks.build({ kind: 'plot', controls: {} }, true, '');
  ok(link.url.includes(`#src=${store}`), 'Copy link: the link');
  const said = JSON.stringify([calls, dataset.summary, link, await logParts(), html(AboutColumn), html(ViewerApp, { start: false }), viewerMode.srcFragment(), location.href, [...store_()], toasts.msgs, viewer.error]);
  ok(said.includes('huggingface.co') && !FINAL.test(said), `nothing shown or recorded has the final address (${said.match(FINAL)?.[0]})`);

  // every file redirected, the root metadata too: opened, and Python is shown the copy the reader read
  globalThis.fetch = via();
  await fresh(store);
  await python.need();
  const all = made.at(-1).calls.find(([m]) => m === 'dataset.stage')[1].source;
  eq([viewer.phase, all.url, JSON.parse(all.viewer.meta?.root ?? '{}').zarr_format], ['ready', store, 3], `every file redirected: opened, the metadata kept (${viewer.error ?? ''})`);

  // refused: the plain page's words, nothing to retry
  for (const [src, o, detail] of [
    [store, { to: () => 'https://10.0.0.1' }, R.redirectBlocked],
    [store, { to: () => 'https://blocked.example.org' }, R.redirectBlocked],
  ]) {
    globalThis.fetch = via(o);
    await fresh(src);
    eq([viewer.phase, viewer.error, viewer.final], ['failed', R.cantReach('huggingface.co', detail), true], `refused: ${detail}`);
    hasnt(html(ViewerApp, { start: false }), '>Retry<', 'nothing to retry');
  }
  {
    const from = 'https://data.example.org/moved/';
    globalThis.fetch = redirectFetch({ inner: base, from, at: HOST });
    await fresh(`${from}small-csc.zarr`);
    eq([viewer.phase, viewer.error], ['failed', R.cantReach('data.example.org', R.redirects)], 'an unlisted host’s store that redirects');
  }
  // an .h5ad: asked with the link, or refused
  globalThis.fetch = host({});
  await fresh(one);
  eq([viewer.ask?.url, viewer.ask?.refused], [one, ''], 'an .h5ad on a listed host: asked, the link');
  globalThis.fetch = host({ to: () => 'http://cdn.example.net' });
  await fresh(one);
  eq([viewer.ask, viewer.error, viewer.final], [null, R.cantReach('huggingface.co', R.redirectBlocked), true], 'an .h5ad redirected to http: refused');
  // the worker's download refused after "Open": its words as they are, not "Can't open …"
  globalThis.fetch = host({});
  await fresh(one);
  const call = StubPy.prototype.call;
  StubPy.prototype.call = function (method, params) {
    if (method === 'dataset.stage') return Promise.reject(Object.assign(new Error(R.cantReach('huggingface.co', R.redirectBlocked)), { name: 'LinkUnreachable' }));
    return call.call(this, method, params);
  };
  await viewer.answer(true);
  StubPy.prototype.call = call;
  eq([viewer.phase, viewer.error], ['failed', R.cantReach('huggingface.co', R.redirectBlocked)], 'a download redirected to a blocked address');
  globalThis.fetch = base;
  Object.assign(location, { search: '', hash: `#src=${SRC}`, href: `${ORIGIN}/#src=${SRC}` });
  section('redirects');
}

// ---------------------------------------------------------------- title=: the displayed name only

{
  const { titleOf, datasets, viewerPins, encodeFragment, decodeFragment } = U;
  const enc = encodeURIComponent;
  const H5 = `${HOST}synthetic_3k.h5ad`;
  // the address: title= is one of the viewer's own names after src, also after an address written as is
  eq([srcOf(`#src=${SRC}&title=A&name=B&v=1&view=x`, ''), titleOf(`#src=${SRC}&title=A%20b`, '')], [SRC, 'A b'], 'src and title apart');
  eq([srcOf(`#src=${H5}?k=1&title=My%20atlas`, ''), titleOf(`#src=${H5}?k=1&title=My%20atlas`, '')], [`${H5}?k=1`, 'My atlas'], 'an address with a query of its own');
  eq([srcOf(`#src=${H5}?k=1&name=n&sig=s`, ''), srcOf(`#src=${H5}?k=1&name=n&v=1&view=x`, '')], [`${H5}?k=1&name=n&sig=s`, `${H5}?k=1`], 'name= is the address’s own, unless a view link’s');
  eq(titleOf('', `?src=${SRC}&title=Q`), 'Q', 'the query as a fallback');
  eq([chooseSrc(SRC, [], 'A\nB').title, chooseSrc(SRC, [], 'A\nB').name, 'title' in chooseSrc(SRC, [], '  '), 'title' in chooseSrc(SRC)], ['A B', 'small-csc', false, false], 'chooseSrc: plain text; the name stays the file’s');

  const fresh = async (hash) => {
    runtime.backend = new LazyBackend(() => backendFactories.pyodide());
    python.reset();
    Object.assign(viewer, { src: null, ds: null, firstPaint: false, phase: 'boot', ask: null, error: null, final: false });
    Object.assign(location, { search: '', hash, href: `${ORIGIN}/${hash}` });
    await viewer.start({ hash, search: '' });
  };
  viewerMode.signed = false;
  const state = { kind: 'plot', controls: { color: 'cell_type' } };
  const hashOf = () => new URL(viewLinks.build(state, false, '').url).hash;

  await fresh(`#src=${SRC}`);
  eq([viewer.ds.title, viewerMode.srcFragment()], ['small-csc', `src=${SRC}`], 'no title=: the file name, none written');
  ok(hashOf().startsWith(`#src=${SRC}&name=small-csc&v=1&view=`), 'Copy link: src, name, v, view');
  /** the record's name (each open here adds a record to the one page: " (2)" aside) */
  const recName = () => datasets.current.name.replace(/ \(\d+\)$/, '');
  const before = [viewer.ds.id, recName(), viewer.fp, viewerPins.key()];

  const TITLE = 'PBMC 3k <img src=x onerror=alert(1)>';
  await fresh(`#src=${SRC}&title=${enc(TITLE)}`);
  eq([viewer.phase, viewer.ds.title], ['ready', TITLE], 'title=: the displayed name');
  eq([viewer.ds.id, recName(), viewer.fp, viewerPins.key()], before, 'the id, the record’s name, the fingerprint and the storage key unchanged');
  const page = html(ViewerApp, { start: false });
  has(page, 'PBMC 3k &lt;img src=x onerror=alert(1)>', 'shown as text');
  hasnt(page, '<img src=x', 'never markup');
  const link = hashOf();
  ok(link.startsWith(`#src=${SRC}&title=${enc(TITLE)}&name=${enc(TITLE)}&v=1&view=`), `Copy link carries the title (${link.slice(0, 120)})`);
  eq(decodeFragment(link).link.name, 'small-csc', 'the payload keeps the app’s name: old and new links match the same dataset');
  await fresh(link);
  eq([viewer.ds.title, viewLinks.banner], [TITLE, null], 'the copied link opens under its title, no banner (the payload’s name is the file’s)');
  await viewLinks.maybeApply(); // the effect’s call (effects don’t run here)
  eq(viewLinks.pending, null, 'and applies');

  await fresh(`#src=${SRC}&title=small-csc.zarr`);
  eq(viewerMode.srcFragment(), `src=${SRC}`, 'a title that is the file name: not written');

  // the link's title wins over one the data records (Python reads the dataset info); without title= nothing changes
  const call = StubPy.prototype.call;
  StubPy.prototype.call = function (method, params) {
    if (method === 'dataset_info.get') {
      this.calls.push([method, params]);
      return Promise.resolve({ info: { title: '  Recorded\n atlas ' } });
    }
    return call.call(this, method, params);
  };
  await fresh(`#src=${SRC}&title=Linked`);
  await python.need();
  await sleep(20);
  eq([viewer.ds.title, viewerMode.srcFragment(), recName()], ['Linked', `src=${SRC}&title=Linked`, 'small-csc'], 'the link’s title shown and written; the record’s name unchanged');
  ok(hashOf().startsWith(`#src=${SRC}&title=Linked&name=Linked&v=1&view=`), 'Copy link: title= and name= are the link’s');
  viewer.appUrl = 'https://app.example.org';
  eq(new URL(viewer.appHref().split('#')[0]).searchParams.get('title'), 'Linked', 'Open in sclab passes the link’s title on');
  viewer.appUrl = '';
  await fresh(`#src=${SRC}`);
  await python.need();
  await sleep(20);
  eq(viewer.ds.title, 'small-csc', 'no title=: the file name as before');
  StubPy.prototype.call = call;

  // viewer.json's title over the link's, for a listed dataset asked for by its address
  viewerMode.config.datasets.push({ id: 'atlas', title: 'Configured atlas', description_md: '', cells: 1, genes: 1, url: SRC, citation: { short: '', full: '', doi: '' }, data_links: [], figures: [] });
  await fresh(`#src=${SRC}&title=Linked`);
  eq([viewer.ds.title, viewer.ds.id], ['Configured atlas', 'src'], 'viewer.json’s title wins');
  viewerMode.config.datasets.pop();

  // an .h5ad: "Open this dataset?" names it by the title, the file name under it
  await fresh(`#src=${H5}&title=${enc('My <b>cells</b>')}`);
  eq([viewer.ask.title, viewer.ask.name], ['My <b>cells</b>', 'synthetic_3k.h5ad'], 'the question carries both');
  const ask = html(ViewerApp, { start: false });
  has(ask, 'My &lt;b>cells&lt;/b>', 'the title as text');
  /** the name lines (ui/common/LinkName.svelte): the title, then the file name · its host */
  const lines = (h) => [h.match(/data-link-title[^\n]*?">(.*?)<\/span>/)?.[1], h.match(/<span class="start[^>]*>([^<]*)<\/span><span class="end[^>]*>([^<]*)<\/span>/)?.slice(1).join(''), h.match(/data-link-host[^>]*>([^<]*)</)?.[1]];
  eq(lines(ask), ['My &lt;b>cells&lt;/b>', 'synthetic_3k.h5ad', ` · ${new URL(H5).host}`], 'the title, the file name · its host under it');
  await viewer.answer(false);
  // a title that reads like a host and path: the address's own file and host are still under it
  await fresh(`#src=${H5}&title=${enc('other.example.org/pbmc.zarr')}`);
  eq(lines(html(ViewerApp, { start: false })), ['other.example.org/pbmc.zarr', 'synthetic_3k.h5ad', ` · ${new URL(H5).host}`], 'the real file and host');
  await viewer.answer(false);
  Object.assign(location, { search: '', hash: `#src=${SRC}`, href: `${ORIGIN}/#src=${SRC}` });
  section('title=');
}

// ---------------------------------------------------------------- a view link opened on a new page: src= (and title=) stay

{
  const H5 = `${HOST}synthetic_3k.h5ad`;
  /** a new page at `hash`: nothing of the last one (no dataset, no src yet) */
  const newPage = async (hash) => {
    viewLinks.dismiss();
    viewerMode.src = '';
    viewerMode.dataset = null;
    runtime.backend = new LazyBackend(() => backendFactories.pyodide());
    python.reset();
    Object.assign(viewer, { src: null, ds: null, firstPaint: false, phase: 'boot', ask: null, error: null, final: false });
    Object.assign(location, { search: '', hash, href: `${ORIGIN}/${hash}` });
    await viewer.start(location);
  };
  viewerMode.signed = false;
  const view = `v=1&name=x&view=${new URLSearchParams(U.encodeFragment({ kind: 'plot', name: 'small-csc', fp: '', plot: { color: 'cell_type' } })).get('view')}`;
  for (const [src, kept] of [
    [`#src=${SRC}`, `#src=${SRC}`],
    [`#src=${SRC}&title=My%20atlas`, `#src=${SRC}&title=My%20atlas`],
    [`#src=${H5}&title=My%20cells`, `#src=${H5}&title=My%20cells`],
  ]) {
    await newPage(`${src}&${view}`);
    eq([location.hash, !!viewLinks.pending], [kept, true], `${src}&view=…: the view read, src and title kept in the address`);
    // the reload: the same dataset under the same name
    await newPage(location.hash);
    eq([location.hash, viewer.src?.shown, viewer.ds?.title], [kept, src.includes('synthetic') ? H5 : SRC, src.includes('title=') ? decodeURIComponent(src.split('title=')[1]) : 'small-csc'], `${kept}: reloaded`);
    if (viewer.ask) await viewer.answer(false);
  }
  // with the Layers roles too: kept in the address, and Copy link writes src, title, roles, name, v, view
  const all = `#src=${SRC}&title=My%20atlas&roles=X:lognorm`;
  await newPage(`${all}&${view}`);
  eq([location.hash, !!viewLinks.pending], [all, true], 'a view link: src, title and roles kept in the address');
  await newPage(location.hash);
  const link = new URL(viewLinks.build({ kind: 'plot', controls: { color: 'cell_type' } }, false, '').url).hash;
  ok(link.startsWith(`${all}&name=My%20atlas&v=1&view=`), `Copy link: src, title, roles, name, v, view (${link.slice(0, 120)})`);
  // Open in sclab passes the title on, as text (none without title=: the page checks above)
  viewer.appUrl = 'https://app.example.org';
  const opened = () => viewer.appHref().split('#')[0];
  eq(opened(), `https://app.example.org/?open=${SRC}&title=My%20atlas&roles=X:lognorm`, 'Open in sclab carries the #src title');
  await newPage(`#src=${SRC}&title=${encodeURIComponent('<b>A & B</b> ' + 'x'.repeat(200))}`);
  const passed = new URL(opened()).searchParams.get('title');
  ok(passed === viewer.ds.title && passed.startsWith('<b>A & B</b> x') && passed.length === 120 && passed.endsWith('…'), `the title as shown: plain text, capped (${passed})`);
  viewer.appUrl = '';
  viewLinks.dismiss();
  viewerMode.roles = '';
  Object.assign(location, { search: '', hash: `#src=${SRC}`, href: `${ORIGIN}/#src=${SRC}` });
  section('reload after a view link');
}

// ---------------------------------------------------------------- the app's path without by_address

{
  viewerMode.clear();
  const count = made.length;
  const b = createBackend('');
  ok(!(b instanceof LazyBackend), 'the full app: the worker as before');
  eq(made.length, count + 1, 'made at once, as before');
  ui.setViewOnly(false);
  ok(!ui.tabs.some(([t]) => t === 'analyze'), 'no Analyze tab');
  ui.itab = 'analyze';
  eq(ui.tab, 'plot', 'Analyze never shows');
  viewerMode.set({ ...globalThis.__SCLAB_TIER__, by_address: false, datasets: [] }, [], false);
  ok(!(createBackend('') instanceof LazyBackend), 'a listed viewer without by_address: as before');
  viewerMode.clear();
  section("the app's path");
}

// ---------------------------------------------------------------- Layers (viewer-first-slice.md §1): the picks

{
  const { picks } = U;
  const ctx = (o) => ({ names: ['X'], facts: null, failed: false, link: [], userPlot: null, userCounts: undefined, used: null, readable: null, ...o });
  const facts = (layers, o = {}) => ({ layers, has_x: layers.some((l) => l.name === 'X'), x_ref: null, roles: {}, suggested: {}, unscaled: 'X', no_matrix: null, ...o });
  const L = (name, kind, o = {}) => ({ name, kind, ...o });
  const both = (c) => [picks.pickPlot(c).layer, picks.pickPlot(c).source, picks.pickCounts(c).layer];
  const plotSays = (c) => picks.plotCaption(c, picks.pickPlot(c)).text;
  const countsSays = (c) => picks.countsCaption(c, picks.pickCounts(c)).text;
  eq(both(ctx({})), ['X', null, null], 'before Python: X, no raw counts');
  eq(plotSays(ctx({ names: [] })), T.waitingPy, 'no X, no roles: waits for Python');
  eq(countsSays(ctx({ failed: true })), T.kindsFailed, "Python didn't start");
  eq(both(ctx({ facts: facts([L('X', 'lognorm')]) })), ['X', 'suggested', null], 'only X log-normalized: Raw counts None');
  eq(both(ctx({ facts: facts([L('X', 'counts')], { suggested: { X: 'counts' } }) })), ['X', 'suggested', 'X'], 'only X raw counts: both');
  const scaled = facts([L('X', 'other', { negative: true }), L('counts_log1p', 'lognorm'), L('counts', 'counts'), L('spliced', 'counts')], { unscaled: 'counts_log1p', suggested: { counts: 'counts' } });
  eq(both(ctx({ names: ['X', 'counts_log1p', 'counts', 'spliced'], facts: scaled })), ['counts_log1p', 'suggested', 'counts'], 'X scaled with an unscaled layer');
  const two = ctx({ facts: facts([L('X', 'lognorm'), L('a', 'counts'), L('b', 'counts')]) });
  eq([picks.pickCounts(two).layer, countsSays(two)], [null, T.pseudobulkNeedCounts], 'two whole-number layers, none named: None');
  eq(countsSays(ctx({ facts: facts([L('X', 'lognorm')]) })), T.noRawCounts, 'no raw counts');
  const link = [['counts_log1p', 'lognorm'], ['counts', 'counts']];
  const before = ctx({ names: ['counts_log1p', 'counts'], link });
  eq([both(before), plotSays(before)], [['counts_log1p', 'link', 'counts'], T.fromLink], 'the link’s roles, before Python');
  const wrong = ctx({ names: ['X', 'counts'], link: [['X', 'counts']], facts: facts([L('X', 'lognorm'), L('counts', 'counts')]) });
  eq([picks.pickCounts(wrong).layer, picks.pickCounts(wrong).misfit], ['X', "counts doesn't fit X · not whole numbers"], 'a link role the content contradicts: kept, said');
  eq(both(ctx({ names: ['X', 'counts'], link, userPlot: 'X', userCounts: null, facts: facts([L('X', 'lognorm'), L('counts', 'counts')]) })), ['X', 'user', null], 'the user’s picks first');
  ok(picks.testsOnly(ctx({ readable: ['X'] }), 'spliced') && !picks.testsOnly(ctx({ readable: null }), 'spliced'), 'tests only: view only');
  eq(U.rolesOf('#src=https://x/a.zarr&roles=X:lognorm,counts:counts', '').pairs, [['X', 'lognorm'], ['counts', 'counts']], 'roles= in the fragment');
  const r = [U.rolesOf('#src=https://x/a.zarr', '?roles=counts:counts').fragment, U.rolesOf('#roles=nope:x', '').bad, U.rolesOf('', '').pairs];
  eq(r, ['', true, null], 'the query as a fallback; not valid; none');
  section('Layers picks');
}

// ---------------------------------------------------------------- pseudobulk counting and Open in sclab (pure)

{
  const { pb, openInApp: app } = U;
  for (const s of ['sample', 'donor_id', 'Patient.ID', 'orig.ident', 'batch', 'mouse-1']) ok(pb.isSampleName(s), `sample-like: ${s}`);
  for (const s of ['cell_type', 'leiden', 'sampled_by_x', 'condition']) ok(!pb.isSampleName(s), `not sample-like: ${s}`);
  // groups T (40 + 40), B (60, one donor), Mast (20); 5 cells without a sample
  const g = [];
  const s = [];
  const add = (group, donor, k) => {
    for (let i = 0; i < k; i++) (g.push(group), s.push(donor));
  };
  add(0, 0, 40);
  add(0, 1, 40);
  add(1, 0, 60);
  add(2, 0, 10);
  add(2, 1, 10);
  add(0, -1, 5);
  const groups = { codes: g, names: ['T', 'B', 'Mast'] };
  const donors = { codes: s, names: ['d0', 'd1'] };
  const counted = pb.countContrasts(groups, donors, [0, 1, 2], null);
  eq(counted.contrasts.map((c) => [c.group, c.samples, c.refSamples, c.why]), [['T', 2, 1, 'samples'], ['B', 1, 2, 'samples'], ['Mast', 2, 3, 'cells']], 'vs rest: (sample, group) pairs, small groups left out of the rest');
  eq(counted.withoutSample, 5, 'cells without a sample');
  eq(pb.countContrasts(groups, donors, [0], 1).contrasts[0].why, 'samples', 'vs a group');
  const bundle = { pylimma: { bytes: 8.6e6, files: { statsmodels: 8e6, pylimma: 6e5 } }, edgepython: { bytes: 8.3e6, files: { statsmodels: 8e6, edgepython: 3e5 } }, old: { bytes: 7 } };
  const loads = [pb.bytesToLoad(bundle, 'edgepython', []), pb.bytesToLoad(bundle, 'edgepython', ['pylimma']), pb.bytesToLoad(bundle, 'pylimma', ['pylimma']), pb.bytesToLoad(bundle, 'old', ['pylimma'])];
  eq(loads, [8.3e6, 3e5, 0, 7], 'a shared file counts once; without file sizes, all of it');
  const shape = { cells: 2000, genes: 2000, sparse: true, groups: 2, samples: 4, contrasts: 1 };
  eq(pb.pseudobulkNeed('deseq2', shape).secs, 40, 'DESeq2: 40 s at least');
  ok(pb.pseudobulkNeed('limma', shape).secs < 5 && pb.pseudobulkNeed('limma', { ...shape, cells: 1e6, genes: 30000 }).bytes > ANALYZE_MAX_BYTES, 'limma: small is quick; a large one over the cap');
  const lines = U.notTestedLines([{ group: 'B', reason: 'samples' }, { group: 'Mast', reason: 'cells' }, { group: 'NK', reason: null }]);
  eq(lines.map((l) => l.text), ['Under 2 samples per side · not tested: B', 'Under 30 cells · not tested: Mast', 'Not tested: NK'], 'one line per reason');
  const own = U.notTestedLines([
    { group: 'NK', reason: 'model fit failed: singular matrix' },
    { group: 'T', reason: 'test failed: no residual degrees of freedom' },
    { group: 'pDC', reason: 'model fit failed: SVD did not converge' },
  ]);
  eq(own.map((l) => l.text), ['Model fit failed · not tested: NK, pDC', 'Test failed · not tested: T'], "a fit or a test that failed: a line each, sclab's reason not in it");
  eq(own.map((l) => l.title), ['NK · model fit failed: singular matrix\npDC · model fit failed: SVD did not converge', 'T · test failed: no residual degrees of freedom'], "sclab's reasons in the tooltip, a row per group");
  const odd = U.notTestedLines([{ group: 'NK', reason: 'something new' }, { group: 'T', reason: null }]);
  eq(odd.map((l) => [l.text, l.title]), [['Not tested: NK, T', 'NK · something new\nT']], 'words that are neither: Not tested, the words in the tooltip');
  const many = U.notTestedLines([...Array(7)].map((_, i) => ({ group: `g${i}`, reason: 'test failed: no' })))[0];
  ok(many.text.endsWith('g4 and 2 more') && many.title.split('\n').length === 7, 'the tooltip has every group');
  const seven = U.notTestedLines([...Array(7)].map((_, i) => ({ group: i ? `g${i}` : 'x'.repeat(60), reason: 'samples' })))[0];
  ok(seven.text.endsWith(' and 2 more') && seven.text.includes(`${'x'.repeat(39)}…`) && seven.title.includes('x'.repeat(60)), 'five names, each cut; the tooltip has all');
  const info = (params) => ({ params });
  eq(U.temporaryCsvName('example atlas', info({ group_key: 'cell_type', method: 'pseudobulk_limma' }), 'T cell_vs_rest'), 'example-atlas-de-cell_type-T-cell-vs-rest-limma-temporary.csv', 'a temporary table’s name');
  eq(U.temporaryCsvName('d', info({ group_key: 'Selection', method: 'pseudobulk_edger' }), 'Selection_vs_rest'), 'd-de-selection-vs-rest-edgeR-temporary.csv', 'a selection’s');
  const addresses = ['https://app.example.org/sclab/', '', undefined, 'javascript:alert(1)', 'https://a.example.org/?x=1'].map((a) => app.appAddress(a));
  eq(addresses, ['https://app.example.org/sclab', '', '', '', ''], 'the app’s address from the build');
  eq(app.rolesValue([{ layer: 'X', fits: true, role: 'lognorm' }, { layer: 'c', fits: false, role: 'counts' }], [['c', 'ignore']]), 'X:lognorm', 'the picks whose kind fits');
  eq(app.rolesValue([{ layer: null, fits: false, role: 'lognorm' }], [['c', 'ignore'], ['a,b', 'counts']]), 'c:ignore', 'else the link’s own');
  const base = { app: 'https://app.example.org', open: 'https://data.example.org/a b.zarr', title: 'A & B', roles: 'X:lognorm' };
  eq(app.appLink({ ...base, views: ['v=1&view=abc'] }), 'https://app.example.org/?open=https://data.example.org/a%20b.zarr&title=A%20%26%20B&roles=X:lognorm#v=1&view=abc', 'the link');
  eq(app.appLink({ ...base, views: [`v=1&view=${'x'.repeat(8000)}`, 'v=1&view=short'] }).split('#')[1], 'v=1&view=short', 'over 8000: the selection goes first');
  ok(!app.appLink({ ...base, views: [`v=1&view=${'x'.repeat(8000)}`, null] }).includes('#'), 'then the view');
  const ran = { kind: 'de', temporary: true, key: 'temporary:1', params: { group_key: 'cell_type', condition_group: ['T'], reference_group: 'rest', method: 'pseudobulk_limma', layer: 'counts', sample_key: 'donor' } };
  const code = U.resultKind({ ...ran, kind: 'de' }).code(ran, 'T_vs_rest', null);
  has(code, 'differential_expression(adata, "cell_type", method="pseudobulk_limma", layer="counts", sample_key="donor", condition_group=["T"], reference_group=None, key_added="de")', 'Code writes the call');
  const fromRaw = { ...ran, params: { ...ran.params, layer: 'raw', from_raw: true } };
  has(U.resultKind(fromRaw).code(fromRaw, 'T_vs_rest', null), 'adata.layers["raw"] = adata.raw[:, adata.var_names].X', 'adata.raw read: the Code makes the layer');
  section('pseudobulk counting and the Open in sclab link');
}

// ---------------------------------------------------------------- each layer by its own layout, the retired words, numbers

{
  // no X: a CSC layer "lognorm" and a CSR one "counts" (scripts/gen-zarr-fixtures.py)
  const o = await openDataset(`${HOST}small-layers.zarr`, 'data.example.org', { blocked: [] });
  ok(o.ok, 'a store with no X opens');
  const js = new JsReader(o.ds, `${HOST}small-layers.zarr`, 'small-layers');
  eq([o.ds.summary.genes, o.ds.summary.layers, o.ds.summary.layerNames.sort()], ['none', ['lognorm'], ['counts', 'lognorm']], 'no gene of X; one layer held by gene');
  eq([js.readLayer('lognorm'), js.readLayer('counts'), js.readLayer('X'), js.readLayer(null)], ['lognorm', null, null, null], 'readable as listed, whatever X is');
  const want = JSON.parse(readFileSync(join(FIX, 'small-layers.expected.json'), 'utf8'));
  const color = await js.call('plot.color', { gene: want.gene, layer: want.layer });
  eq([color.kind, color.layer], ['numeric', 'lognorm'], 'a gene of the layer draws in JavaScript');
  ok(Math.abs(color.range[1] - Math.max(...want.values)) < 1e-5, `its values (${color.range[1]})`);
  ok((await js.call('plot.color', { gene: want.gene, layer: 'counts' })) === U.PASS, 'the CSR layer: Python’s');
  const by = await js.call('genes.by_group', { gene: want.gene, layer: 'lognorm', groupby: 'cell_type', n_points: 0 });
  eq([by.state, by.layer], ['ok', 'lognorm'], 'and the Genes tab’s violins');

  // Python's "Set layer roles first" names a step the viewer doesn't have
  const lb = new LazyBackend(() => ({
    boot: async () => ({}),
    subscribe: () => () => {},
    setS3Auth() {},
    async call(method) {
      if (method === 'dataset.open') return { open_warnings: ['Set layer roles first', 'another warning'] };
      throw Object.assign(new Error('Set layer roles first'), { type: 'LookupError' });
    },
  }));
  lb.usePython();
  eq((await lb.call('dataset.open', {})).open_warnings, ['another warning'], 'no toast for it at the opening');
  const said = await lb.call('plot.color', { gene: 'g' }).then(() => '', (e) => [e.message, e.type]);
  eq(said, [T.setLayersFirst, 'LookupError'], 'an error says it in the viewer’s words');

  eq(T.tooLargeFile('2.0\u00a0GB', '1.0\u00a0GB'), 'Too large for the viewer · 2\u00a0GB · limit 1\u00a0GB', 'no trailing .0 in the size limit');
  has(T.tooLargeFile('1.4\u00a0GB', '1.0\u00a0GB'), '1.4\u00a0GB', 'other decimals stay');
  const { fmtNarrow } = U;
  eq(
    [fmtNarrow(126.3456, 'num'), fmtNarrow(-108.5001, 'num'), fmtNarrow(89.16, 'num'), fmtNarrow(1234.5, 'num'), fmtNarrow(1.6e-23, 'p')],
    ['126', '-109', '89.16', '1,235', '1.6e-23'],
    'a narrow number column: whole from 100',
  );
  section('layers by their own layout; the viewer’s words and numbers');
}

// ---------------------------------------------------------------- the reader's time to the first plot

{
  console.log('  time to the first plot’s data in JavaScript (node, local files: no network, no drawing; Python not started):');
  for (const name of ['small-csc', 'size-20000-csc', 'size-100000-csc', 'size-500000-csc', 'size-1000000-3d']) {
    if (!existsSync(join(FIX, `${name}.zarr`))) continue;
    const t0 = performance.now();
    const o = await openDataset(`${HOST}${name}.zarr`, 'data.example.org', { blocked: [] });
    if (!o.ok) {
      console.log(`    ${name}: ${o.fail.code}`);
      continue;
    }
    const js = new JsReader(o.ds, `${HOST}${name}.zarr`, name);
    const s = js.datasetSummary;
    const t1 = performance.now();
    const cat = s.obs.find((c) => c.kind === 'categorical');
    const got = await Promise.all([js.call('plot.coords', { data_key: (s.obsm.find((e) => /umap/i.test(e.key)) ?? s.obsm[0]).key, x: 0, y: 1 }), cat ? js.call('plot.color', { column: cat.name }) : null]);
    const t2 = performance.now();
    const passed = got.some((r) => r === U.PASS) ? ' · over the reader’s view budget: Python reads it' : '';
    console.log(`    ${name} (${s.n_obs.toLocaleString('en-US')} × ${s.n_vars}): open ${(t1 - t0).toFixed(0)} ms · coords + color ${(t2 - t1).toFixed(0)} ms · total ${(t2 - t0).toFixed(0)} ms${passed}`);
  }
}

console.log(`viewer tier: ${n} checks passed`);
process.exit(0);
