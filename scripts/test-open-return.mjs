// Where the open-dataset loader returns to (docs/contracts/dataset-switcher.md), mock backend, rendered to HTML (SSR):
// opened from the Datasets page (Open…) it shows over that page and Back, a canceled or failed open and a successful
// one all stay on it (the new row selected, its details shown); opened from the top bar (Open dataset…) it replaces
// Analyze and a successful open goes there (unchanged); a Not loaded row's size check (Load and open) from the
// Datasets page keeps the page too.
//
//   node scripts/test-open-return.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'open-return-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/open-return.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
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
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, runtime, steps, toasts, ui, openPending, datasetsPage: dp, Workspace, DatasetMenu } = U;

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
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/<!--[\s\S]*?-->/g, '');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
/** what the workspace shows: the loader ("Open data"), the Datasets page (data-datasets), or neither (Analyze) */
const view = () => {
  const h = html(Workspace);
  return { loader: h.includes('Open data'), page: h.includes('data-datasets'), back: /Back to ([^<]*)</.exec(h.replace(/<!--[\s\S]*?-->/g, ''))?.[1]?.trim() ?? null, details: h.includes('data-ds-open') };
};
const open = async (url) => {
  await dataset.prepare({ kind: 'url', url });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, `open ${url}`);
};

await runtime.boot();
await open('http://example.test/pbmc.h5ad');
ui.screen = 'workspace';
ui.goto('datasets');
eq([view().page, view().loader], [true, false], 'the Datasets page shows');

// ---------- Datasets page → Open… → Back: on the Datasets page ----------
dp.openLoader();
eq([ui.section, datasets.loaderOpen, datasets.loaderFrom], ['datasets', true, 'datasets'], 'Open…: still on Datasets, the loader open from it');
let v = view();
eq([v.loader, v.page, v.back], [true, false, 'Datasets'], 'the loader shows over the Datasets page, Back to Datasets');
datasets.back();
eq([ui.section, datasets.loaderOpen], ['datasets', false], 'Back: the Datasets page');
v = view();
eq([v.loader, v.page], [false, true], 'the Datasets page shows again');

// ---------- the size check's Cancel stays in the loader; Back then returns ----------
dp.openLoader();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc3k.h5ad' });
dataset.pending = null; // SizeCheck Cancel
eq([view().loader, ui.section], [true, 'datasets'], 'size check Cancel: the loader, over the Datasets page');
datasets.back();
eq([view().page, ui.section, datasets.current?.name], [true, 'datasets', 'pbmc'], 'Back: the Datasets page, pbmc still current');

// ---------- a canceled open returns to the Datasets page ----------
dp.openLoader();
await dataset.prepare({ kind: 'url', url: 'http://example.test/kidney.h5ad' });
const c = openPending(null);
await until(() => steps.job.dataset?.kind === 'load' && steps.job.phase === 'running', 'load job running');
eq([ui.section, view().page], ['datasets', true], 'while it opens: the Datasets page');
await new Promise((r) => setTimeout(r, 100));
steps.cancel();
await c;
await until(() => !steps.busy, 'cancel done');
eq([ui.section, view().page, view().loader, datasets.current?.name, toasts.msgs.at(-1)?.text], ['datasets', true, false, 'pbmc', 'Opening canceled · back to pbmc'], 'canceled open: the Datasets page, pbmc current');

// ---------- a successful open stays on the Datasets page, the new row selected, its details shown ----------
dp.openLoader();
await open('http://example.test/bladder.h5ad');
eq([ui.section, datasets.current?.name, dp.sel, dp.selected?.name, view().page, view().loader], ['datasets', 'bladder', datasets.currentId, 'bladder', true, false], 'opened from the Datasets page: it stays, bladder selected');
eq(text(html(Workspace)).includes('bladder'), true, 'its details show');

// ---------- the top bar's Open dataset… replaces Analyze, success goes there (unchanged) ----------
ui.goto('datasets');
datasets.add();
eq([ui.section, datasets.loaderFrom, view().loader, view().back], ['analyze', 'analyze', true, 'bladder'], 'top bar: the loader replaces Analyze, Back to bladder');
datasets.back();
eq([ui.section, datasets.loaderOpen], ['analyze', false], 'top bar Back: Analyze');
ui.goto('datasets');
datasets.add();
await open('http://example.test/liver.h5ad');
eq([ui.section, datasets.current?.name, view().loader, view().page], ['analyze', 'liver', false, false], 'top bar open: Analyze');

// ---------- the top bar's Open dataset… while viewing Datasets is still an Analyze loader ----------
ui.goto('datasets');
dp.openLoader();
datasets.back();
datasets.add();
eq([ui.section, datasets.loaderFrom], ['analyze', 'analyze'], 'a later top bar open is not the Datasets one');
datasets.back();

// ---------- a Not loaded row's size check (Load and open) from the Datasets page keeps the page ----------
const nl = datasets.list.find((d) => d.name === 'pbmc');
await datasets.unload(nl.id);
ui.goto('datasets');
datasets.sizeLevel = () => 'warn'; // its size check asks first
dp.open(nl.id);
await until(() => datasets.loaderOpen, 'the size check loader');
eq([ui.section, datasets.loaderFrom, view().loader], ['datasets', 'datasets', true], 'Load and open with a size warning: the loader over the Datasets page');
datasets.back();
eq([ui.section, view().page], ['datasets', true], 'Back: the Datasets page');
delete datasets.sizeLevel;
void DatasetMenu;
void runtime;

console.log(`${n} checks passed`);
process.exit(0);
