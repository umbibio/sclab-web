// The start page reaches stored data (docs/contracts/start-page.md; Mockups HANDOFF "Start page reaches stored data"),
// with the mock backend, rendered to HTML (SSR) between store calls:
//   1. the stored list: Stored entries only, most recently opened first, at most 5, the footer's text, the row's facts;
//   2. the rail with no dataset: the start page in the workspace's frame (the start header, the rail; History & tables
//      off with "Open a dataset first"; Analyze the start page; Datasets, Files, Genomes, Workflows, Settings work); no
//      browser copy: no section;
//   3. Load from the start page: the Datasets page's Load (datasetsPage.load → datasets.pick, a row's load), the
//      progress on the row ("Loading · 40 of 120 MB", no job card, no dim; no Load on that row), one load at a time:
//      the other Loads, Example datasets' Open and Selected data's Open off with "Loading <name>" and refusing (the
//      Datasets page's Load the same tooltip), then Analyze in the workspace; Example datasets in the main column
//      under the source card (the start page, the embedded loader);
//   4. Unload of the last dataset: back to the start page, the rail on, the dataset Stored again;
//   5. a failed load: "Can't load <name> · <detail>" on the row with Retry (no error toast); Retry loads it;
//   6. the Datasets page with nothing open: "No datasets open" + Open…, the row's progress, its error and Retry;
//   7. without a dataset: Make gene table offers Save table only; Use in Attach Metadata / Attach gene info are off,
//      "Open a dataset first".
//
//   node scripts/test-start-page-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'start-page-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/start-page-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const mem = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {}, set download(v) {}, set href(v) {} }), body: { appendChild() {} } };
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true, storage: { persisted: async () => true, persist: async () => true } }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, datasetsPage: dp, records, runtime, steps, toasts, ui, files, filesPage: pg, geneInfoUi, geneTable, pageKey, examples, picker, openSelected } = U;
const { START_TEXT: T, STORED_MAX, storedList, storedFacts, dayText, Workspace, Rail, Picker, DatasetsPage, FilesPage, MakeGeneTableDialog } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · screen ${ui.screen}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/<!--[\s\S]*?-->/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/ class="svelte-[a-z0-9]+"/g, '');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const section = (name) => console.log(`ok ${name}`);
const NB = '\u00a0';
/** the start page's rows, in order: their names */
const storedNames = (h) => [...h.matchAll(/data-stored-row="[^"]+"[\s\S]*?class="name"[^>]*>([^<]*)</g)].map((m) => m[1]);
const storedRows = () => storedList(dp.rows).rows;
const rowNamed = (name) => dp.rows.find((r) => r.name === name);
/** a rail button's attributes */
const navTag = (h, id) => new RegExp(`<button[^>]*data-nav="${id}"[^>]*>`).exec(h)?.[0] ?? '';
const idle = () => !steps.busy && !dataset.pending && !records.busy && !steps.job.dataset;
const mock = runtime.backend;
/** a synthetic example (Example datasets shows with one) */
const EX = { id: 'pbmc3k', name: 'PBMC 3k', file: 'pbmc3k.h5ad', cells: 2700, genes: 32738, bytes: 5e6, sha256: '0'.repeat(64), source: '10x Genomics', source_url: 'https://example.org', license: 'CC BY 4.0', license_url: 'https://example.org', citation: '' };

// ================================================================ 1. the stored list (its rule)
{
  const mk = (id, status, opened, name = id) => ({ id, status, opened, name });
  let L = storedList([mk('a', 'stored', 1), mk('b', 'notStored', 9), mk('c', 'stored', 5), mk('d', 'open', 7), mk('e', 'copy-lost', 8)]);
  eq([L.rows.map((r) => r.id), L.total, L.footer], [['c', 'a'], 2, 'Datasets →'], 'Stored only, most recently opened first; 5 or fewer: "Datasets →"');
  const many = Array.from({ length: 7 }, (_, i) => mk(`s${i}`, 'stored', 100 - i));
  L = storedList(many);
  eq([L.rows.length, L.rows.map((r) => r.id), L.total, L.footer], [STORED_MAX, ['s0', 's1', 's2', 's3', 's4'], 7, 'All 7 datasets →'], 'at most 5, the newest; "All 7 datasets →"');
  eq(storedList(many.slice(0, 5)).footer, 'Datasets →', 'exactly 5: "Datasets →"');
  eq(storedList(Array.from({ length: 12 }, (_, i) => mk(`t${i}`, 'stored', i))).footer, 'All 12 datasets →', '"All 12 datasets →"');
  eq(storedList([mk('z', 'stored', 3, 'zeta'), mk('y', 'stored', 3, 'alpha')]).rows.map((r) => r.name), ['alpha', 'zeta'], 'the same day: by name');
  eq(storedList([]).rows, [], 'none: no rows (no section)');
  eq(storedFacts([18518, 8799], 120e6), `18,518 × 8,799 · 120${NB}MB`, 'line 1: "18,518 × 8,799 · 120 MB"');
  eq(storedFacts(null, 1.5e9), `1.5${NB}GB`, 'no shape: the size alone');
  eq([T.loading(40e6, 120e6), T.loading(null, 120e6), T.loading(null, null)], [`Loading · 40 of 120${NB}MB`, `Loading · 120${NB}MB`, 'Loading'], 'the row\'s progress');
  eq(T.cantLoad('pbmc-12k', 'browser copy unreadable'), "Can't load pbmc-12k · browser copy unreadable", 'the row\'s error');
  section('1. the stored list');
}

await runtime.boot();

// ================================================================ 2. the rail with no dataset; nothing stored
{
  eq([ui.screen, ui.section, datasets.none], ['picker', 'analyze', true], 'the app starts on the start page');
  let h = html(Workspace);
  has(h, 'data-start="true"', 'the start page in the workspace frame');
  has(h, 'data-rail', 'the rail is on');
  has(h, 'data-start-page', 'Analyze shows the start page');
  const header = /<header[^>]*>[\s\S]*?<\/header>/.exec(h)?.[0] ?? '';
  ok(header.includes('Startup details') && header.includes('Third-party notices'), 'the start header: its links');
  ok(!text(header).includes('Open data') && !/class="label"/.test(header), 'no page name in the header');
  ok(/<h1[^>]*>Open data<\/h1>/.test(h), 'the page title below');
  has(text(h), 'Backend', 'the start page keeps its Backend card');
  has(text(h), 'Browser runtime', 'and its Browser runtime card');
  hasnt(h, 'data-stored', 'no browser copy: no Stored in this browser');
  hasnt(text(h), T.stored, 'no section title, no hint line');
  ok(/aria-current="page"[^>]*data-nav="analyze"|data-nav="analyze"[^>]*aria-current="page"/.test(navTag(h, 'analyze')), 'Analyze is current');
  const data = navTag(html(Rail), 'data');
  ok(data.includes('aria-disabled="true"') && data.includes(`title="${T.openFirst}"`), `History & tables off, "Open a dataset first" (${data})`);
  for (const id of ['analyze', 'workflows', 'datasets', 'files', 'genomes', 'settings']) {
    const b = navTag(html(Rail), id);
    ok(b.includes('aria-disabled="false"') && !b.includes(T.openFirst), `${id} works without a dataset`);
  }
  // the pages, in the start page's frame
  const pages = { datasets: 'data-datasets-page', files: 'data-files-page', genomes: 'data-genomes-page', workflows: 'Workflows', settings: 'Packages' };
  for (const [id, mark] of Object.entries(pages)) {
    ui.goto(id);
    h = html(Workspace);
    ok(h.includes('data-start="true"') && h.includes('data-rail') && h.includes(mark) && !h.includes('data-start-page'), `${id}: its page, the rail, the start header`);
    eq(pageKey(), `workspace:${id}`, `${id}: its tips`);
  }
  ui.goto('data');
  h = html(Workspace);
  has(h, 'data-start-page', 'History & tables with no dataset: Analyze (the start page)');
  ui.goto('analyze');
  eq(pageKey(), 'picker', 'Analyze: the picker\'s tips');
  section('2. the rail with no dataset; nothing stored');
}

// ================================================================ 3 stored, then 7
{
  mock.seedCopies(3);
  await dp.refresh();
  let h = html(Picker, { header: false });
  has(h, 'data-stored', 'Stored in this browser shows');
  const side = h.indexOf('class="side"');
  ok(side > 0 && h.indexOf('aria-label="Selected data"', side) > side && h.indexOf('data-stored', side) > h.indexOf('aria-label="Selected data"', side), 'the right column, under Selected data');
  eq(storedNames(h), ['pbmc-12k', 'lung-fibroblasts', 'bladder-atlas'], '3 rows, most recently opened first');
  has(h, '>Datasets →<', 'footer: "Datasets →"');
  const first = rowNamed('pbmc-12k');
  const li0 = h.slice(h.indexOf(`data-stored-row="${first.id}"`), h.indexOf('</li>', h.indexOf(`data-stored-row="${first.id}"`)));
  ok(/<div class="l1">\s*<span class="name"[^>]*>pbmc-12k<\/span>\s*<button[^>]*data-stored-act="load"/.test(li0), 'line 1: the name, Load on the right');
  has(li0, `<span class="sc-num">${storedFacts(first.shape, first.e.copy.bytes)}</span> · <span class="sc-num" title="`, 'line 2: the muted facts, then the day (sc-num)');
  eq(storedFacts(first.shape, first.e.copy.bytes), `18,518 × 8,799 · 120${NB}MB`, 'the facts: "18,518 × 8,799 · 120 MB"');
  ok(/class="name"[^>]*>pbmc-12k</.test(h) && !/class="name[^"]*sc-num/.test(h), 'the name: no tabular figures');
  ok(/<span class="l2" data-stored-facts/.test(li0) && /data-stored-when/.test(li0), 'line 2, muted, with the day');
  ok(/title="[A-Z][a-z]{2} \d{1,2}, \d\d:\d\d"[^>]*data-stored-when/.test(li0), 'the day\'s tooltip: the full time');
  has(text(h), dayText(first.opened), `as "Dec 24" (${dayText(first.opened)})`);
  ok(/^[A-Z][a-z]{2} \d{1,2}$/.test(dayText(first.opened)), 'month and day only');
  eq((h.match(/data-stored-act="load"/g) ?? []).length, 3, 'a Load each');
  // a Not stored record stays on the Datasets page
  const e0 = records.get(first.id);
  records.import([{ ...e0, id: 'urn:uuid:00000000-0000-4000-8000-0000000000aa', name: 'record-only', copy: null, source: null, openedAt: Date.now(), lineage: { ...e0.lineage, id: 'urn:uuid:00000000-0000-4000-8000-0000000000aa' } }], 'skip');
  ok(rowNamed('record-only') && rowNamed('record-only').section === 'notStored', 'a record only: Not stored');
  eq(storedNames(html(Picker, { header: false })).includes('record-only'), false, 'not listed on the start page');

  mock.seedCopies(7);
  await dp.refresh();
  h = html(Picker, { header: false });
  eq(storedNames(h), ['pbmc-12k', 'lung-fibroblasts', 'bladder-atlas', 'retina-dev', 'gut-organoid'], '7 stored: the 5 most recent');
  has(h, '>All 7 datasets →<', 'footer: "All 7 datasets →"');
  // Example datasets: in the main column under the source card, not under both columns (a tall Stored list doesn't push it down)
  examples.list = [EX];
  for (const [what, hx] of [['the start page', html(Picker, { header: false })], ['the embedded loader', html(Picker, { embedded: true })]]) {
    const main = hx.indexOf('data-start-main');
    const src = hx.indexOf('aria-label="Data source"', main);
    const exAt = hx.indexOf('data-examples');
    const sideAt = hx.indexOf('class="side"');
    ok(main > 0 && src > main && exAt > src && exAt < sideAt, `${what}: Example datasets in the main column, under the source card`);
  }
  examples.list = [];
  // the footer opens the Datasets page
  ok(/data-stored-act="all"/.test(h), 'the footer link');
  ui.goto('datasets');
  eq(ui.section, 'datasets', 'the Datasets page');
  ui.goto('analyze');
  // the embedded loader (Open dataset… with a dataset open) has no section
  hasnt(html(Picker, { embedded: true }), 'data-stored', 'not in the embedded loader');
  section('3. 3 stored, then 7');
}

// ================================================================ 4. Load from the start page
{
  const calls = [];
  const pick = datasets.pick.bind(datasets);
  datasets.pick = (...a) => {
    calls.push(a);
    return pick(...a);
  };
  const row = storedRows()[0];
  eq(row.name, 'pbmc-12k', 'the first row');
  void dp.load(row);
  await until(() => datasets.rowLoad?.done != null && datasets.rowLoad.done > 0, 'progress on the row');
  const id = datasets.rowLoad.id;
  eq([calls.length, calls[0][1], calls[0][2]], [1, 'datasets', true], "the Datasets page's Load, as a row's load");
  eq(datasets.rec(id).entry, row.id, 'for its entry');
  // one load at a time: an example and a chosen file are there to open
  examples.list = [EX];
  picker.tab = 'local';
  picker.file = new File([new Uint8Array(8)], 'synthetic.h5ad');
  const h = html(Workspace);
  ok(/Loading · \d+ of 120 MB/.test(text(h)), `"Loading · 40 of 120 MB" on the row (${/Loading[^<]*/.exec(text(h))?.[0]})`);
  // the loading row: no button (line 2 says it); the other rows' Load off, the reason the load, not a step
  const wait = 'Loading pbmc-12k';
  eq(datasets.loadingNow, wait, `the reason: "${wait}" (the chip's text)`);
  const at = h.indexOf(`data-stored-row="${row.id}"`);
  hasnt(h.slice(at, h.indexOf('</li>', at)), 'data-stored-act', 'the loading row: no Load');
  const loads = [...h.matchAll(/<button[^>]*data-stored-act="load"[^>]*>/g)].map((m) => m[0]);
  eq(loads.length, 4, 'the other 4 rows: Load');
  ok(loads.every((b) => / disabled/.test(b) && b.includes(`title="${wait}"`)), 'every other Load: disabled, that tooltip');
  hasnt(h, 'Unavailable while a step runs', 'not the step reason');
  // Example datasets' Open and Selected data's Open: off with the same tooltip, and a click starts nothing
  const exOpen = /<button[^>]*data-example-act="open"[^>]*>/.exec(h)?.[0] ?? '';
  ok(/ disabled/.test(exOpen) && exOpen.includes(`title="${wait}"`), "Example datasets' Open: disabled, that tooltip");
  const selOpen = /<button[^>]*data-sc="btn-primary"[^>]*>\s*Open\s*</.exec(h)?.[0] ?? '';
  ok(/ disabled/.test(selOpen) && selOpen.includes(`title="${wait}"`), `Selected data's Open: disabled, that tooltip (${selOpen})`);
  const exTry = examples.open(EX); // an open that starts sets these at once
  eq([examples.opening, dataset.opening], [null, null], 'an example: no second load started');
  eq(await exTry, false, 'an example: not opened');
  eq(openSelected(), false, 'the chosen file: not opened');
  eq([examples.opening, dataset.opening, dataset.pending], [null, null, null], 'no second load started');
  picker.file = null;
  examples.list = [];
  ui.goto('datasets');
  const dh = html(DatasetsPage);
  const dLoads = [...dh.matchAll(/<button[^>]*data-dsp-act[^>]*>Load</g)].map((m) => m[0]);
  ok(dLoads.length && dLoads.every((b) => b.includes(`title="${wait}"`)), 'the Datasets page: its Load buttons, the same reason');
  ui.goto('analyze');
  has(h, 'data-stored-loading', 'in the row');
  ok(!/class="scrim[ "]/.test(h), 'no job card over the page');
  ok(!/class="main soft/.test(h), 'no dim');
  eq(ui.screen, 'picker', 'still the start page while it loads');
  await until(() => idle() && datasets.current, 'loaded');
  eq([ui.screen, ui.section, datasets.current.name, datasets.rowLoad], ['workspace', 'analyze', 'pbmc-12k', null], 'then Analyze, in the workspace');
  eq(toasts.msgs.at(-1)?.text, 'Loaded pbmc-12k', 'the toast');
  eq(datasets.toStartPage(), false, 'a dataset open: no start page');
  hasnt(html(Workspace), 'data-start=', 'the workspace');
  datasets.pick = pick;
  section('4. Load from the start page');
}

// ================================================================ 5. Unload of the last dataset: the start page, rail on
{
  const cur = datasets.current;
  await datasets.doUnload([cur.id]);
  await until(() => idle(), 'unloaded');
  eq(datasets.none, true, 'nothing open');
  eq(datasets.toStartPage(), true, 'the root moves to the start page');
  eq([ui.screen, ui.section], ['picker', 'analyze'], 'the start page');
  const h = html(Workspace);
  ok(h.includes('data-start="true"') && h.includes('data-rail') && h.includes('data-start-page'), 'with the rail on');
  ok(navTag(h, 'data').includes(`title="${T.openFirst}"`), 'History & tables off again');
  eq(storedNames(h)[0], 'pbmc-12k', 'the dataset unloaded: Stored, first');
  // unloaded from the Datasets page: that page stays, in the start page's frame
  void dp.load(storedRows()[0]);
  await until(() => idle() && datasets.current, 'loaded again');
  ui.goto('datasets');
  await datasets.doUnload([datasets.current.id]);
  await until(() => idle(), 'unloaded');
  datasets.toStartPage();
  eq([ui.screen, ui.section], ['picker', 'datasets'], 'from the Datasets page: the page stays, the rail on');
  // History & tables with nothing left: Analyze
  ui.section = 'analyze';
  section('5. Unload of the last dataset: the start page, rail on');
}

// ================================================================ 5b. Load keeps the row in place until it succeeds
{
  const order = () => storedRows().map((r) => [r.name, r.opened]);
  const before = order();
  const third = storedRows()[2];
  eq(third.name, 'bladder-atlas', 'the third row');
  // in progress: the same order, the same day
  void dp.load(third);
  await until(() => datasets.rowLoad?.done > 0, 'loading');
  eq(order(), before, 'while it loads: the order and the days unchanged');
  eq(storedNames(html(Picker, { header: false })), before.map(([n]) => n), 'rendered: the row where it was');
  ui.goto('datasets');
  const storedIds = () => dp.sections.find((g) => g.id === 'stored').rows.map((r) => [r.name, r.opened]);
  const dsBefore = storedIds();
  eq(dsBefore.map(([n]) => n).slice(0, 3), before.slice(0, 3).map(([n]) => n), 'the Datasets page: the same order');
  ui.goto('analyze');
  await until(() => idle() && datasets.current, 'loaded');
  eq([datasets.current.name, storedRows()[0]?.name === 'bladder-atlas'], ['bladder-atlas', false], 'open now: not a Stored row');
  ok(dp.rowOf(records.get(third.id)).opened > before[0][1], 'opened: today, after the load');
  await datasets.doUnload([datasets.current.id]);
  await until(() => idle(), 'unloaded');
  datasets.toStartPage();
  eq(storedRows()[0].name, 'bladder-atlas', 'after a successful open: first');
  // failed: nothing moves
  const failBefore = order();
  const dsFailBefore = storedIds();
  const fourth = storedRows()[3];
  mock.restoreFails = 1;
  void dp.load(fourth);
  await until(() => datasets.rowLoad?.done > 0 || datasets.rowError, 'loading');
  eq(order(), failBefore, 'a failing load: nothing moves while it loads');
  await until(() => datasets.rowError && idle(), 'failed');
  eq(order(), failBefore, 'failed: the order and the days unchanged');
  ui.goto('datasets');
  eq(storedIds(), dsFailBefore, 'the Datasets page: the Stored section sorted the same, the same days');
  ok(dp.rowOf(records.get(fourth.id)).opened === fourth.opened, 'the Datasets page: its Last opened unchanged');
  ui.goto('analyze');
  datasets.rowError = null;
  section('5b. Load keeps the row in place until it succeeds');
}

// ================================================================ 6. a failed load: the error on the row, Retry
{
  const row = rowNamed('lung-fibroblasts');
  const before = toasts.msgs.length;
  mock.restoreFails = 1;
  void dp.load(row);
  await until(() => datasets.rowError && idle(), 'the error');
  eq(datasets.rowError.text, "Can't load lung-fibroblasts · browser copy unreadable", "Can't load <name> · <detail>");
  eq(toasts.msgs.slice(before).filter((m) => m.kind === 'error').length, 0, 'no error toast: it shows on the row');
  eq([ui.screen, datasets.none, datasets.rowLoad], ['picker', true, null], 'still the start page');
  let h = html(Picker, { header: false });
  const at = h.indexOf(`data-stored-row="${row.id}"`);
  const li = h.slice(at, h.indexOf('</li>', at));
  has(text(li), "Can't load lung-fibroblasts · browser copy unreadable", 'on the row');
  has(li, 'role="alert"', 'as an alert');
  ok(/<div class="l1">\s*<span class="name"[^>]*>lung-fibroblasts<\/span>\s*<button[^>]*data-stored-act="retry"[^>]*>Retry<\/button>\s*<\/div>/.test(li), "Retry in Load's place, line 1");
  hasnt(li, 'data-stored-act="load"', 'no Load');
  ok(/<span class="l2 err" role="alert"[^>]*>Can't load lung-fibroblasts/.test(li.replace(/&#39;/g, "'")), 'the error on line 2');
  hasnt(li, 'data-stored-facts', 'in place of the facts');
  void dp.load(rowNamed('lung-fibroblasts'));
  eq(datasets.rowError, null, 'Retry: the error goes');
  await until(() => idle() && datasets.current, 'Retry loads it');
  eq([ui.screen, ui.section, datasets.current.name], ['workspace', 'analyze', 'lung-fibroblasts'], 'Retry: Analyze');
  await datasets.doUnload([datasets.current.id]);
  await until(() => idle(), 'unloaded');
  datasets.toStartPage();
  section('6. a failed load: the error on the row, Retry');
}

// ================================================================ 7. the Datasets page with nothing open
{
  ui.goto('datasets');
  let h = html(DatasetsPage);
  const open = h.slice(h.indexOf('data-dsp-section="open"'), h.indexOf('data-dsp-section="stored"'));
  has(text(open), 'No datasets open', 'the Open section: "No datasets open"');
  has(open, 'data-dsp-open-empty', 'with Open…');
  has(text(open), 'Open…', 'Open…');
  // Load: progress in the row's Status cell, then Analyze
  const row = rowNamed('retina-dev');
  void dp.load(row);
  await until(() => datasets.rowLoad?.done > 0, 'progress');
  h = html(DatasetsPage);
  const at = h.indexOf(`data-dsp-row="${row.id}"`);
  const tr = h.slice(at, h.indexOf('data-dsp-row=', at + 20));
  has(tr, 'data-dsp-loading', 'the Status cell shows the load');
  ok([...h.matchAll(/<button[^>]*data-dsp-act[^>]*>Load</g)].every((m) => m[0].includes('title="Loading retina-dev"')), 'the other Load buttons: "Loading retina-dev"');
  ok(/Loading · \d+ of \d+ MB/.test(text(tr)), 'Loading · 40 of 120 MB');
  ok(!/class="scrim[ "]/.test(html(Workspace)), 'no job card over the page');
  await until(() => idle() && datasets.current, 'loaded');
  eq([ui.screen, ui.section, datasets.current.name], ['workspace', 'analyze', 'retina-dev'], 'then Analyze');
  await datasets.doUnload([datasets.current.id]);
  await until(() => idle(), 'unloaded');
  datasets.toStartPage();
  // an error: under its name, Retry as its action
  ui.goto('datasets');
  mock.restoreFails = 1;
  void dp.load(rowNamed('gut-organoid'));
  await until(() => datasets.rowError && idle(), 'the error');
  h = html(DatasetsPage);
  const g = rowNamed('gut-organoid');
  const b = h.indexOf(`data-dsp-row="${g.id}"`);
  const tr2 = h.slice(b, h.indexOf('data-dsp-row=', b + 20));
  has(text(tr2), "Can't load gut-organoid · browser copy unreadable", 'the error under its name');
  ok(/data-dsp-act[^>]*>Retry</.test(tr2), 'Retry as its action');
  void dp.load(rowNamed('gut-organoid'));
  await until(() => idle() && datasets.current, 'Retry');
  eq(datasets.current.name, 'gut-organoid', 'loaded');
  await datasets.doUnload([datasets.current.id]);
  await until(() => idle(), 'unloaded');
  datasets.toStartPage();
  section('7. the Datasets page with nothing open');
}

// ================================================================ 8. Files and Make gene table without a dataset
{
  eq(datasets.none, true, 'nothing open');
  const add = async (name, body, kind) => (await files.call('files.add', { file: new Blob([body]), name, kind })).file;
  await add('meta.csv', 'barcode,leiden\nAAACCTGAGAAACCAT-1,0\n', 'table');
  await add('genes.tsv', 'ID\tName\nXYZ_000001\tabcA\n', 'gene_table');
  await add('toy.gff3', '##gff-version 3\nchrA\ttoy\tgene\t100\t900\t.\t+\t.\tID=XYZ_000001;Name=abcA\n', 'other');
  await pg.refresh();
  const pitem = (name) => pg.items.find((p) => p.it.name === name);
  ui.goto('files');
  for (const [name, label] of [
    ['meta.csv', 'Use in Attach Metadata'],
    ['genes.tsv', 'Use in Attach gene info'],
  ]) {
    eq(pg.useBlock(pitem(name)), T.openFirst, `${label}: off`);
    pg.open(pitem(name).it.key);
    const h = html(Workspace);
    ok(new RegExp(`<button[^>]*disabled[^>]*title="${T.openFirst}"[^>]*>${label}<`).test(h), `${label}: disabled, "Open a dataset first"`);
  }
  ok(pg.canMakeTable(pitem('toy.gff3')), 'Make gene table works');
  pg.makeTable(pitem('toy.gff3'));
  await until(() => geneInfoUi.make, 'the dialog');
  const d = geneTable.of(geneInfoUi.make);
  await until(() => !d.busy, 'read');
  eq(d.canAttach, false, 'Save and attach needs a dataset');
  const h = html(MakeGeneTableDialog, { source: geneInfoUi.make.source, fromAttach: false });
  has(h, 'data-gt-save', 'Save table');
  has(text(h), 'Save table', 'its label');
  hasnt(h, 'data-gt-attach', 'no Save and attach');
  d.close?.();
  ui.goto('analyze');
  section('8. Files and Make gene table without a dataset');
}

console.log(`start page ui: ${n} checks passed`);
process.exit(0);
