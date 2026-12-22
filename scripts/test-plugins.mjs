// A plugin's step in the app, in node against the mock backend (which lists the example CellTypist plugin's step and
// a plugin that failed, as rpc does): Vite bundles the stores and the components as a server (SSR) build, the flows
// run through the stores, and the step panel and Settings · Packages render to HTML with the same stores. No DOM, no
// Python. Checks: the step is in All steps under its own category (Annotation), its generic panel renders its params
// (Choice, Bool, Text; Clusters disabled until Majority voting), Run records it in History with its resolved params
// and adds colorable obs columns; Settings lists the plugins (Loaded, Failed · error, No plugins installed). The plugin
// marker (a puzzle piece with the tooltip "Plugin · <package> <version>") sits on the step's chip and its All steps row,
// and the panel has the muted line; a sclab step has neither. The reasons that end in link words (see Layer roles,
// install it in Settings → Packages) render as buttons; a missing package lists its command under the plugin.
//
//   node scripts/test-plugins.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'plugins-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  // the report dialog in the step catalog (Help) reads the app version
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.9998') },
  plugins: [svelte()],
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/plugins.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'state.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { render, dataset, packages, runtime, steps, ui, openPending, StepPanel, StepChip, StepCatalog, NeedsLoad, PackagesSection, reasonLink, LAYER_ROLES_STEP, MOCK_STEPS } = await import(pathToFileURL(join(out, 'state.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const assert = (cond, what) => {
  n++;
  if (!cond) throw new Error(`FAILED: ${what}`);
};
const has = (html, text, what) => {
  n++;
  if (!html.includes(text)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(text)} in\n${html.slice(0, 4000)}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
/** text content of the rendered HTML, tags dropped, whitespace collapsed */
const text = (html) => html.replace(/<!--[^]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#183;|&middot;/g, '·').replace(/\s+/g, ' ');

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && steps.items.length, 'open');
ui.screen = 'workspace';

// ---------- All steps: the plugin's category ----------
const group = steps.catalog.find((g) => g.id === 'annotation');
eq([group?.label, group?.rows.map((r) => r.item.step.name)], ['Annotation', ['celltypist']], 'All steps: the plugin step under its own category');
eq(steps.catalog.at(-1).id, 'annotation', 'after sclab’s categories');

// ---------- the plugin marker: the chip, All steps, the panel ----------
const TIP = 'Plugin · sclab-celltypist 0.1.0';
const mark = (h) => (h.match(/class="[^"]*plug[^"]*"[^>]*title="([^"]*)"/g) ?? []).length;
const ct = steps.items.find((i) => i.step.name === 'celltypist');
const qc = steps.items.find((i) => i.step.name === 'qc');
let h = render(StepChip, { props: { item: ct } }).body;
has(h, `title="${TIP}"`, 'the chip: the marker tooltip');
has(h, 'width:12px;height:12px', 'the chip: the marker is 12 px');
eq(mark(h), 1, 'the chip: one marker');
h = render(StepChip, { props: { item: qc } }).body;
eq([mark(h), h.includes('Plugin ·')], [0, false], 'a sclab step: no marker');
h = render(StepCatalog, { props: { focusOnMount: false, onenter() {}, onleave() {}, onpin() {} } }).body;
eq(mark(h), 1, 'All steps: the marker on the plugin step only');
has(h, `title="${TIP}"`, 'All steps: the marker tooltip');

// ---------- the generic panel ----------
steps.pick('celltypist');
await steps.refreshPanel('celltypist');
await until(() => steps.panels.celltypist?.params?.model, 'panel');
const panel = steps.panels.celltypist;
eq([panel.params.model.value, panel.params.layer.value, panel.params.over_clustering.enabled, panel.reason, panel.tool],
  ['Immune_All_Low.pkl', 'counts', false, null, 'Python · celltypist.annotate'], 'panel state');
let html = render(StepPanel, { props: {} }).body;
let t = text(html);
for (const label of ['CellTypist', 'Model', 'Layer', 'Majority voting', 'Clusters', 'Column prefix', 'Python · celltypist.annotate']) has(t, label, `panel shows ${label}`);
has(t, 'Immune_All_High.pkl · downloads on first run', 'a model not downloaded says so');
has(t, 'counts · normalized for this step', 'the layer option');
has(t, 'Plugin · sclab-celltypist 0.1.0', 'the panel: the plugin line under the title');
assert(!text(html).includes('Input'), 'no Input param');
has(html, 'value="celltypist"', 'the prefix field');
eq((html.match(/<select[^>]*disabled/g) ?? []).length, 1, 'Clusters disabled without majority voting');

steps.setValue('celltypist', 'majority_voting', true);
await steps.refreshPanel('celltypist');
eq(steps.panels.celltypist.params.over_clustering.enabled, true, 'Clusters enabled with majority voting');
html = render(StepPanel, { props: {} }).body;
eq((html.match(/<select[^>]*disabled/g) ?? []).length, 0, 'no disabled select');
has(text(html), 'Auto', 'Clusters offers Auto');

// ---------- Run: History and colorable columns ----------
steps.setValue('celltypist', 'over_clustering', 'leiden');
await steps.refreshPanel('celltypist');
eq(steps.canRun('celltypist'), true, 'can run');
eq(await steps.run('celltypist'), true, 'ran');
const entry = dataset.summary.history.at(-1);
eq([entry.step, entry.params.model, entry.params.majority_voting, entry.params.over_clustering, entry.params.normalize],
  ['CellTypist', 'Immune_All_Low.pkl', true, 'leiden', true], 'History: its resolved params');
const obs = Object.fromEntries(dataset.summary.obs.map((o) => [o.name, o.kind]));
eq([obs.celltypist_label, obs.celltypist_conf, obs.celltypist_majority], ['categorical', 'numeric', 'categorical'], 'obs columns to color by');

// ---------- Settings · Packages · Plugins ----------
await packages.refresh();
eq(packages.info.plugins.map((p) => [p.package, p.error === null]), [['sclab-celltypist', true], ['sclab-scvi', false]], 'packages.list carries the plugins');
t = text(render(PackagesSection, { props: {} }).body);
has(t, 'Plugins', 'the section');
has(t, 'sclab-celltypist CellTypist 0.1.0 Loaded', 'a loaded plugin: name, steps, version, status');
has(t, "sclab-scvi — 0.0.3 Failed · ModuleNotFoundError: No module named 'scvi'", 'a failed plugin and why');
assert(!t.includes('Needs celltypist'), 'nothing to install while celltypist is there');
const none = runtime.env.plugins;
runtime.env.plugins = [];
packages.info = { ...packages.info, plugins: [] };
has(text(render(PackagesSection, { props: {} }).body), 'No plugins installed', 'Settings: no plugins');
assert(!text(render(PackagesSection, { props: {} }).body).includes('None installed'), 'the old text is gone');
runtime.env.plugins = none;
await packages.refresh();

// ---------- reasons with link words ----------
/** `words` rendered as the link button */
const isLink = (h, words) => h.includes(`>${words}</button>`) && /<button[^>]*class="load[^"]*"[^>]*>[^<]*<\/button>/.test(h);
const linkIn = (msg) => render(NeedsLoad, { props: { message: msg } }).body;
const roles = 'Needs raw counts or log-normalized data · see Layer roles';
h = linkIn(roles);
assert(isLink(h, 'Layer roles') && isLink(h, 'Transform layer'), 'see Layer roles: Layer roles and Transform layer are links');
has(text(h), roles, 'the reason reads whole');
const why = 'Needs celltypist · install it in Settings → Packages';
h = linkIn(why);
assert(isLink(h, 'install it in Settings → Packages'), 'install it in Settings → Packages is a link');
has(text(h), why, 'the missing-package reason reads whole');
eq(linkIn('Needs PCA').includes('<button'), false, 'another reason: plain text');

// the panel under Run (a reason of the step) and the missing package, through the mock
const split = [
  ["raw_log1p isn't log1p of 10,000 counts per cell · choose raw counts instead", false],
  ['hvg_log1p has only some genes · CellTypist needs all genes', false],
  ['Column prefix required', false],
  ['No model downloaded · connect to the internet to get one', false],
  [roles, true],
];
for (const [reason, link] of split) {
  runtime.backend.pluginState = { reason };
  await steps.refreshPanel('celltypist');
  const p = text(render(StepPanel, { props: {} }).body);
  has(p, reason, `the panel shows "${reason}"`);
  eq(isLink(render(StepPanel, { props: {} }).body, 'Layer roles'), link, `link on "${reason}"`);
  eq(steps.canRun('celltypist'), false, `blocked by "${reason}"`);
}
runtime.backend.pluginState = { missing: true };
await steps.refreshPanel('celltypist');
html = render(StepPanel, { props: {} }).body;
assert(isLink(html, 'install it in Settings → Packages'), 'the panel: the missing package links to Settings');
has(text(html), 'Needs celltypist · install it in Settings → Packages', 'the panel: the missing package');
eq(steps.canRun('celltypist'), false, 'a missing package blocks Run');
await packages.refresh();
t = text(render(PackagesSection, { props: {} }).body);
has(t, 'Needs celltypist', 'Settings: what the plugin misses');
runtime.backend.pluginState = {};
await steps.refreshPanel('celltypist');
await packages.refresh();
eq(steps.canRun('celltypist'), true, 'runnable again');
// where the words go (clicking needs a DOM: the targets are checked)
eq(reasonLink(why)?.target, { settings: 'packages' }, 'install it in Settings → Packages opens Settings at Packages');
eq(reasonLink(roles)?.target, { step: LAYER_ROLES_STEP }, 'see Layer roles opens the Layer roles step');
eq(reasonLink(roles)?.head, 'Needs raw counts or log-normalized data · see ', 'the words before the link');
eq(reasonLink(roles)?.also, [{ text: 'Transform layer', target: { step: 'transform_layer' } }], 'then Transform layer');
eq(reasonLink('Set layer roles first')?.target, { step: LAYER_ROLES_STEP }, 'Set layer roles first opens Layer roles');
eq(reasonLink('see Layer roles'), null, 'the link words alone are no reason');

// ---------- a plugin step with a File param (sclab dev74 schema.File, e.g. scBAMqc's Attach BAM QC table) ----------
// nothing in the app names it: StepPanel gives any File param the Files picker, its suffixes from the param
const ct0 = MOCK_STEPS.find((st) => st.name === 'celltypist');
MOCK_STEPS.push({
  ...ct0,
  name: 'fake_table',
  description: 'Fake Table',
  label: 'Fake table',
  short_label: 'Fake',
  params: [
    { type: 'File', name: 'table_path', label: 'Table', help: '', visible: true, enabled: true, omit_hidden: false, default: null, accept: ['.csv', '.csv.gz'], kind: 'table', record_as: 'fake', what: 'Fake table' },
    { type: 'Text', name: 'note', label: 'Note', help: '', visible: true, enabled: true, omit_hidden: false, default: '' },
  ],
});
await steps.load();
steps.pick('fake_table');
await steps.refreshPanel('fake_table');
await until(() => steps.panels.fake_table?.params?.table_path, 'File param panel');
eq(steps.panels.fake_table.params.table_path.value, null, 'File param: empty is null');
html = render(StepPanel, { props: {} }).body;
has(html, '<label for="p-fake_table-table_path" class="lbl', 'File param: the field\'s label');
has(html, 'id="p-fake_table-table_path"', 'File param: the picker button');
has(text(html), 'Table Choose a file', 'File param: "Choose a file" while null');
has(html, 'name="p-fake_table-table_path-upload" accept=".csv,.csv.gz,.gz"', 'File param: Upload… takes its suffixes');
has(html, 'value=""', 'the Text param beside it: a plain field');
eq((html.match(/type="file"/g) ?? []).length, 1, 'one file input');
assert(!/<input[^>]*name="p-fake_table-table_path"[^>]*type="text"/.test(html) && !html.includes('placeholder="file path"'), 'no text field for the File param');
MOCK_STEPS.pop();
await steps.load();

console.log(`test-plugins: ${n} checks ok`);
process.exit(0);
