// The UI of sclab dev76's features over the mock backend (docs/contracts/sclab-dev76-ui.md §1, 2, 4, 5), in node: Vite
// bundles the stores and the components as a server (SSR) build; the flows run through the stores and the components
// render to HTML with them. No DOM, no Python. Checks:
//   1. R methods: the Settings › Backend switch (a kernel with R only; its note; on/off kept per server address), the
//      off-state reason's link, the replay stop's card ("Turn on R methods" next to Cancel; Cancel; turning on goes on
//      with the replay) and the browser / no-R variant (a toast, no button);
//   2. the counts caveat: the step panel's amber line (the layer in monospace, " · <reason>", the Layer roles link; Run
//      not blocked; sclab's other warnings stay apart), the Layer roles row (Detected amber, Keep), the header's "Check
//      counts" tag (opens Layer roles; gone after Keep or with another Raw counts layer);
//   3. built-in resources: the picker's "Built-in" section first (name, description, size, license, citation tooltip),
//      the field's download line and thin bar, the error with Retry, the "Built-in" tag, "Downloaded" and instant later
//      picks, History's "path = <name> (built-in)" and the citation in the Citations tab after a run;
//   4. plot presets: the "Presets" button at the top of the plot controls (hidden when none applies), the menu (labels,
//      plugin names muted), "Applied <label>" with Undo, the button's label following "matches", Ctrl/⌘-click opening a
//      new tab, nothing saved as a View.
//
//   node scripts/test-dev76-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'dev76-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/dev76-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, rMethods, R_TEXT, runtime, dataset, steps, detMethods, toasts, ui, openPending } = U;
const { BackendSection, Toasts, NeedsLoad, StepPanel, TopBar, countsCheck, COUNTS_TEXT, ROLES_STEP } = U;
const { FilePicker, FileFieldState, resources, citations, rowParamSegments, F } = U;
const { PlotControls, plotPresets, PRESETS_TEXT, plots, MAIN, results, views } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const text = (h) =>
  h
    .replace(/<!--[^>]*-->/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
const html = (C, props = {}) => render(C, { props }).body;

await runtime.boot();
const mock = runtime.backend;
const d76 = mock.dev76;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');

// ================================================================ 1. R methods
// the browser (the mock as one): no switch
await rMethods.connected();
ok(!text(html(BackendSection)).includes(R_TEXT.label), 'R: no switch in the browser');
// a kernel without R: no switch
Object.defineProperty(mock, 'kind', { value: 'kernel', configurable: true });
mock.baseUrl = 'http://server-a.test/';
await rMethods.connected();
ok(!text(html(BackendSection)).includes(R_TEXT.label), 'R: no switch on a kernel without R');
// a kernel with R: the switch, off by default, with its note
d76.rAvailable = true;
await rMethods.connected();
let h = html(BackendSection);
ok(text(h).includes(R_TEXT.label) && text(h).includes(R_TEXT.note), 'R: "Use R methods" and its note on a kernel with R');
eq([R_TEXT.label, R_TEXT.note], ['Use R methods', 'Adds methods that run in R, like scDblFinder and edgeR'], 'R: the switch\'s words');
ok(/role="switch"[^>]*aria-checked="false"/.test(h), 'R: the switch is off by default');
eq(await rMethods.set(true), true, 'R: turned on');
ok(/role="switch"[^>]*aria-checked="true"/.test(html(BackendSection)), 'R: the switch shows on');
eq(JSON.parse(store.get('sclab.useR')), { 'http://server-a.test/': true }, 'R: kept for this server address');
// a restart starts R off; on ready the kept choice comes back
d76.useR = false;
await rMethods.connected();
ok(/role="switch"[^>]*aria-checked="true"/.test(html(BackendSection)) && d76.useR, 'R: applied again on connect');
// another server: its own (off)
mock.baseUrl = 'http://server-b.test/';
d76.useR = false;
await rMethods.connected();
ok(/role="switch"[^>]*aria-checked="false"/.test(html(BackendSection)), 'R: another server keeps its own choice (off)');

// the off-state reason: "Settings › Backend" is a link to Settings at Backend
h = html(NeedsLoad, { message: R_TEXT.reason });
eq(text(h), 'Uses R · turn on R methods in Settings › Backend', 'R: the off-state reason');
ok(/<button[^>]*>Settings › Backend<\/button>/.test(h.replace(/<!--[^>]*-->/g, '')), 'R: its last part is a link');
// the step panel shows it under Run while the backend asks for R
const ddKey = steps.items.find((i) => i.step.name === 'doublet_detection')?.key;
ok(ddKey, 'R: Doublet detection in the row');
steps.pick(ddKey);
await until(() => !!steps.panels[ddKey], 'doublet panel');
// (Doublet detection shows the panel of its first checked method: scDblFinder asked for R)
await steps.loadMethods(ddKey);
steps.setDetChecked(ddKey, ['scDblFinder']);
const rPanel = await mock.call('step.panel_state', { step: 'doublet_detection', params: { flavor: 'scDblFinder', backend: 'r' } });
detMethods.cur = { ...detMethods.cur, [ddKey]: { ...detMethods.cur[ddKey], scDblFinder: rPanel } };
h = html(StepPanel);
ok(text(h).includes(R_TEXT.reason) && h.includes('>Settings › Backend</button>'), 'R: the step panel\'s reason with its link');
detMethods.reset();

// a replay stopped by an R entry on a kernel with R: the card with "Turn on R methods" next to Cancel, no toast
const toastsBefore = toasts.items.length;
let resumed = 0;
rMethods.replayStopped('Doublet detection', async () => void resumed++);
h = html(Toasts);
eq(text(h), 'Replay stopped at Doublet detection · uses R Turn on R methods Cancel', 'R: the stop\'s card: its line, then Turn on R methods next to Cancel');
eq(toasts.items.length, toastsBefore, 'R: no toast beside the card');
rMethods.dismiss();
ok(!html(Toasts).includes('data-r-stop'), 'R: Cancel closes the card');
rMethods.replayStopped('Doublet detection', async () => void resumed++);
eq(await rMethods.enableAndContinue(), true, 'R: Turn on R methods');
eq([resumed, rMethods.useR, rMethods.stop, JSON.parse(store.get('sclab.useR'))['http://server-b.test/']], [1, true, null, true], 'R: on, kept, the replay went on, the card gone');
ok(!html(Toasts).includes('data-r-stop'), 'R: no card after it went on');

// the browser (or a kernel without R): a toast, no button
Object.defineProperty(mock, 'kind', { value: 'mock', configurable: true });
delete mock.baseUrl;
d76.rAvailable = false;
d76.useR = false;
await rMethods.connected();
rMethods.replayStopped('Doublet detection', async () => void resumed++);
h = html(Toasts);
ok(!h.includes('data-r-stop'), 'R: no card in the browser');
eq([toasts.items.at(-1).text, toasts.items.at(-1).act], ['Replay stopped at Doublet detection · uses R · needs a Jupyter kernel with R', null], 'R: the browser\'s toast, no button');
ok(!text(h).includes(R_TEXT.turnOn), 'R: no "Turn on R methods" in the browser');
rMethods.dismiss();
toasts.clear?.();

// ================================================================ 2. counts caveat
const keyOf = (step) => steps.items.find((i) => i.step.name === step)?.key;
const showPanel = async (key, params = {}) => {
  steps.pick(key);
  await until(() => !!steps.panels[key] && !steps.busy, `${key} panel`);
  steps.panels[key] = await mock.call('step.panel_state', { step: steps.item(key).step.name, params });
};
ok(!html(TopBar).includes('data-counts-tag'), 'counts: no tag with integer counts');
d76.floatCounts = true;
dataset.summary = await mock.call('dataset.summary', {});
h = html(TopBar);
ok(h.includes('data-counts-tag') && text(h).includes(COUNTS_TEXT.tag), 'counts: the header\'s "Check counts" tag');
eq(COUNTS_TEXT.tag, 'Check counts', 'counts: the tag\'s words');
// the step panel (QC): the amber line, the layer in monospace, the reason after " · ", the Layer roles link
const qcKey = keyOf('qc');
await showPanel(qcKey);
h = html(StepPanel);
const line = h.replace(/<!--[^>]*-->/g, '').match(/<p class="warn[^"]*" data-counts-warning[^>]*>([\s\S]*?)<\/p>/);
ok(line, 'counts: QC\'s amber line');
eq(text(line[1]), "Layer counts doesn't look like raw counts · not whole numbers · Layer roles", 'counts: "Layer counts doesn\'t look like raw counts · not whole numbers · Layer roles"');
ok(/<code class="mono[^"]*">counts<\/code>/.test(line[1]), 'counts: the layer name in monospace');
ok(/<button[^>]*>Layer roles<\/button>/.test(line[1]), 'counts: "Layer roles" is a link');
ok(!text(h).includes('Warning: Layer counts'), 'counts: not repeated as a "Warning:" line');
eq(steps.canRun(qcKey), true, 'counts: Run is not blocked');
// sclab's own warning beside it stays on its line
steps.panels[qcKey] = { ...steps.panels[qcKey], warning: `Few cells; ${steps.panels[qcKey].counts_warning.text}` };
h = html(StepPanel);
ok(text(h).includes('Warning: Few cells') && !text(h).includes('Warning: Few cells; Layer'), 'counts: another warning keeps its own line');
// Preprocess and Doublet detection carry it too; another step doesn't
for (const st of ['preprocess', 'doublet_detection']) {
  await showPanel(keyOf(st));
  if (st === 'doublet_detection') await steps.loadMethods(keyOf(st)); // its panels per method, asked again with the data as it is now
  ok(html(StepPanel).includes('data-counts-warning'), `counts: ${st} shows the line`);
}
await showPanel(keyOf('pca') ?? keyOf('neighbors'));
ok(!html(StepPanel).includes('data-counts-warning'), 'counts: a step that doesn\'t read counts has no line');
// the link and the tag open Layer roles
ui.goto('data');
eq(countsCheck.openRoles(), true, 'counts: Layer roles opens');
eq([ui.section, ui.itab, steps.item(steps.sel)?.step.name], ['analyze', 'step', ROLES_STEP], 'counts: Analyze, the Step tab, Layer roles');
// Layer roles: the counts row's Detected cell amber with the reason, and Keep
const rolesKey = keyOf(ROLES_STEP);
await showPanel(rolesKey);
h = html(StepPanel).replace(/<!--[^>]*-->/g, '');
const cell = h.match(/<td class="amber-cell[^"]*" data-counts-cell[^>]*>([^<]*)<\/td>/);
ok(cell && cell[1].endsWith(' · not whole numbers'), `counts: the counts row's Detected cell amber with the reason (${cell?.[1]})`);
const row = h.match(/<tr[^>]*>(?:(?!<\/tr>)[\s\S])*data-counts-cell(?:(?!<\/tr>)[\s\S])*<\/tr>/)?.[0] ?? '';
ok(/<td class="mono[^"]*">counts<\/td>/.test(row) && /<button[^>]*>Keep<\/button>/.test(row), 'counts: "Keep" in the counts row');
ok(!h.includes('data-counts-warning'), 'counts: Layer roles itself has no link line');
countsCheck.keep();
ok(!html(TopBar).includes('data-counts-tag'), 'counts: Keep: the tag goes');
h = html(StepPanel);
ok(h.includes('data-counts-cell') && !/>Keep<\/button>/.test(h), 'counts: Keep: the cell stays amber, the button goes');
// another Raw counts layer (the caveat gone, or naming another layer): no tag
d76.floatCounts = false;
dataset.summary = await mock.call('dataset.summary', {});
ok(!html(TopBar).includes('data-counts-tag'), 'counts: another Raw counts layer: no tag');
dataset.summary = { ...dataset.summary, counts_warning: { layer: 'raw2', reason: 'negative values', text: "Layer raw2 doesn't look like raw counts · negative values" } };
ok(html(TopBar).includes('data-counts-tag'), 'counts: a caveat on another layer shows the tag again');
d76.floatCounts = false;
dataset.summary = await mock.call('dataset.summary', {});

// ================================================================ 3. built-in resources
const amKey = keyOf('attach_metadata');
await showPanel(amKey);
const choices = steps.panels[amKey].params.path.resources;
eq(choices.map((r) => [r.name, r.cached]), [['example_metadata', false]], 'resources: Attach metadata\'s Table offers one, not downloaded');
let chosen = null;
const st = new FileFieldState('table', (f) => (chosen = f.path));
st.onResource = (p) => (chosen = p);
const picker = () => html(FilePicker, { st, id: 'am', resources: choices }).replace(/<!--[^>]*-->/g, '');
st.open = true;
h = picker();
ok(h.indexOf('>Built-in</div>') >= 0 && h.indexOf('>Built-in</div>') < h.indexOf('Upload'), 'resources: the "Built-in" section first');
const resRow = h.match(/<li role="option"[^>]*>\s*<button[^>]*class="opt res[^"]*"[\s\S]*?<\/li>/)?.[0] ?? '';
eq(text(resRow), 'example_metadata 3.4 MB Example cell metadata License: CC BY 4.0', 'resources: the row: name, size, muted description, license');
ok(resRow.includes('3.4\u00a0MB') && /title="sclab"/.test(resRow), 'resources: "3.4 MB" (no-break space), the citation as the row\'s tooltip');
ok(!resRow.includes(F.FILES_TEXT.downloaded), 'resources: not "Downloaded" yet');
// a failed download: the progress line and thin bar, then the error with Retry
d76.resFail = true;
resources.reset();
let sawLine = null;
let sawBar = false;
let p = st.useResource('example_metadata');
eq(st.open, false, 'resources: choosing one closes the picker');
while (resources.state('example_metadata').status !== 'error') {
  const hh = picker();
  const m = text(hh).match(/Downloading example_metadata · [\d.]+ of 3\.4 MB/);
  if (m && resources.state('example_metadata').done > 0) sawLine = m[0];
  if (/class="dlbar[^"]*"[\s\S]*?class="dlfill[^"]*" style="width:\s*[\d.]+%/.test(hh)) sawBar = true;
  await new Promise((r) => setTimeout(r, 5));
}
eq(await p, false, 'resources: the download failed');
ok(sawLine, `resources: the field reads "Downloading example_metadata · 1.4 of 3.4 MB" (${sawLine})`);
ok(sawBar, 'resources: with a thin bar');
h = picker();
eq(text(h.match(/<div class="rerr[^"]*">[\s\S]*?<\/div>/)?.[0] ?? ''), "Can't download example_metadata · GET https://example.org/sclab/example_metadata.csv: HTTP 503 Retry", 'resources: "Can\'t download <name> · <detail>" with Retry');
eq(chosen, null, 'resources: nothing set after a failure');
// Retry: downloaded, the field shows the name with the "Built-in" tag
d76.resFail = false;
eq(await st.retryResource(), true, 'resources: Retry');
ok(chosen?.endsWith('/example_metadata.csv'), 'resources: the param gets the cached file');
await st.resolve(chosen);
h = picker();
eq([st.label, /class="bitag[^"]*" data-builtin-tag[^>]*>Built-in</.test(h), h.includes('class="rerr')], ['example_metadata', true, false], 'resources: the field shows the name with the "Built-in" tag, no error');
st.open = true;
h = picker();
ok(/aria-selected="true"[^>]*>\s*<button[^>]*class="opt res/.test(h), 'resources: its row selected');
ok(text(h).includes(`License: CC BY 4.0 · ${F.FILES_TEXT.downloaded}`), 'resources: the row shows "Downloaded"');
// later picks are instant: no download, no progress line
const t0 = Date.now();
eq(await st.useResource('example_metadata'), true, 'resources: picked again');
ok(Date.now() - t0 < 200 && !st.download, 'resources: instant once cached');
// a library file chosen instead: the resource's line goes
st.choose({ path: 'lib://cells.csv', name: 'cells.csv', sha256: 'b'.repeat(64), size: 10, kind: 'table', added: 0 });
eq([st.resource, chosen], [null, 'lib://cells.csv'], 'resources: a library file replaces it');
// a run on it: History "path = example_metadata (built-in)", its citation in the Citations tab
const resPath = resources.state('example_metadata').path;
steps.setValue(amKey, 'path', resPath);
await until(() => steps.panels[amKey]?.params.path?.value === resPath && !steps.refreshing[amKey] && !steps.busy, 'attach panel on the resource');
eq(steps.panels[amKey].reason, null, `resources: Attach metadata can run on it (${steps.panels[amKey].reason})`);
const hist0 = dataset.summary.history.length;
eq(await steps.run(amKey), true, 'resources: Attach metadata ran on it');
const entry = dataset.summary.history[hist0];
eq(entry.params.path_resource, 'example_metadata', 'resources: the run recorded it');
eq(F.segmentsText(rowParamSegments(entry.step, entry.params)).split(', ')[0], 'path = example_metadata (built-in)', 'resources: History "path = example_metadata (built-in)"');
const cl = await citations.load();
const cite = cl.entries.find((e) => e.key === 'sclab');
ok(cite.used_by.some((u) => u.index === hist0 && u.step === entry.step), 'resources: its citation lists the run (Citations tab)');

// ================================================================ 4. plot presets
plots.reset();
plots.focus(MAIN);
await results.reload();
const pc = () => html(PlotControls).replace(/<!--[^>]*-->/g, '');
const presetsBtn = (hh) => text(hh.match(/<div class="pm[^"]*" data-presets[^>]*>\s*<button[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? '');
h = pc();
ok(h.includes('data-presets') && h.indexOf('data-presets') < h.indexOf('>Axes</legend>'), 'presets: the button at the top of the plot controls');
eq(presetsBtn(h), 'Presets', 'presets: it reads "Presets"');
ok(!/role="menu"[^>]*aria-label="Presets"/.test(h), 'presets: the menu closed');
plotPresets.menu = true;
h = pc();
const items = [...h.matchAll(/<button[^>]*role="menuitem"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1]);
eq(items.map((x) => text(x)), ['UMAP by cluster mockplug', 'QC metrics mockplug'], 'presets: the menu lists each label with its plugin');
ok(items.every((x) => /<span class="mp[^"]*">mockplug<\/span>/.test(x)), 'presets: the plugin name muted on the right');
const views0 = JSON.stringify(views.items);
const before = JSON.stringify(plots.mainControls);
const tabs0 = plots.tabs.length;
eq(plotPresets.pick('qc_metrics', {}), true, 'presets: QC metrics chosen');
eq([plotPresets.menu, plots.tabs.length, plots.mainControls.data_key, plots.mainControls.selected_axes_1], [false, tabs0, 'metadata', 'total_counts'], 'presets: the menu closes; the plot tab\'s settings replaced');
const applied = toasts.items.at(-1);
eq([applied.text, applied.act?.label], ['Applied QC metrics', 'Undo'], 'presets: the toast "Applied QC metrics" with Undo');
eq(presetsBtn(pc()), 'QC metrics', 'presets: the button shows the preset\'s label while it matches');
plots.update({ selected_axes_1: 'n_genes' });
eq(presetsBtn(pc()), 'Presets', 'presets: back to "Presets" after an edit');
plots.update({ selected_axes_1: 'total_counts' });
applied.act.run();
eq([JSON.stringify(plots.mainControls) === before, presetsBtn(pc())], [true, 'Presets'], 'presets: Undo puts the plot back');
// Mod+click (Ctrl here, ⌘ on a Mac): a new tab, the plot in view unchanged, no toast
const toasts0 = toasts.items.length;
eq(plotPresets.pick('umap_clusters', { ctrlKey: true }), true, 'presets: Ctrl-click');
eq([plots.tabs.length, plots.current !== MAIN, plots.shownControls.color, JSON.stringify(plots.mainControls) === before], [tabs0 + 1, true, 'leiden', true], 'presets: Ctrl-click opens it in a new tab');
// Mod is ⌘ on a Mac (one Mod+click rule; a Mac never takes Ctrl+click)
const nav0 = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'MacIntel', userAgent: 'node' }, configurable: true });
eq(plotPresets.pick('qc_metrics', { metaKey: true }), true, 'presets: ⌘-click on a Mac');
if (nav0) Object.defineProperty(globalThis, 'navigator', nav0);
eq(plots.tabs.length, tabs0 + 2, 'presets: ⌘-click on a Mac opens a new tab too');
eq(toasts.items.length, toasts0, 'presets: no "Applied" toast for a new tab');
eq(presetsBtn(pc()), 'QC metrics', 'presets: the new tab matches its preset');
eq(JSON.stringify(views.items), views0, 'presets: nothing saved as a View');
// none applies: hidden
d76.noPresets = true;
await results.reload();
ok(!pc().includes('data-presets'), 'presets: hidden when none applies');
d76.noPresets = false;
await results.reload();
ok(pc().includes('data-presets'), 'presets: back when they apply');

console.log(`dev76 UI: ${n} checks passed`);
process.exit(0);
