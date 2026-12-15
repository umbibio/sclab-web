// A plugin's step in the app, in node against the mock backend (which lists the example CellTypist plugin's step and
// a plugin that failed, as rpc does): Vite bundles the stores and the components as a server (SSR) build, the flows
// run through the stores, and the step panel and Settings · Packages render to HTML with the same stores. No DOM, no
// Python. Checks: the step is in All steps under its own category (Annotation), its generic panel renders its params
// (Choice, Bool, Text; Clusters disabled until Majority voting), Run records it in History with its resolved params
// and adds colorable obs columns; Settings lists the plugins (Loaded, Failed · error).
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
  plugins: [svelte()],
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/plugins.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'state.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { render, dataset, packages, runtime, steps, ui, openPending, StepPanel, PackagesSection } = await import(pathToFileURL(join(out, 'state.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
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

// ---------- the generic panel ----------
steps.pick('celltypist');
await steps.refreshPanel('celltypist');
await until(() => steps.panels.celltypist?.params?.model, 'panel');
const panel = steps.panels.celltypist;
eq([panel.params.model.value, panel.params.layer.value, panel.params.over_clustering.enabled, panel.reason, panel.tool],
  ['Immune_All_Low.pkl', 'counts', false, null, 'Python · celltypist.annotate'], 'panel state');
let html = render(StepPanel, { props: {} }).body;
let t = text(html);
for (const label of ['CellTypist', 'Model', 'Input', 'Majority voting', 'Clusters', 'Column prefix', 'Python · celltypist.annotate']) has(t, label, `panel shows ${label}`);
has(t, 'Immune_All_High.pkl · download', 'a model not downloaded says so');
has(t, 'counts · normalized here', 'the input option');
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

console.log(`test-plugins: ${n} checks ok`);
process.exit(0);
