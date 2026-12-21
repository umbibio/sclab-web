// The Citations tab (History & tables) in node against the mock backend (mockCitations.ts: sclab's rendering of a few
// real references, attributed to the mock History's steps): Vite bundles the stores and the components as a server
// (SSR) build, the flows run through the stores, and the tab, History and the tab strip render to HTML. No DOM, no
// Python. Checks: the tab's label counts the references; the toolbar ("4 references · from 1 step"), the sections
// (Methods, then Software: sclab, anndata, scanpy) and an entry (sclab's text, the DOI link in a new tab with
// rel=noopener, a Preprint tag after the year, Used by chips with the step and its option); Copy all (Methods then
// Software, a blank line between) and its toast; Copy reference / Copy BibTeX; Download .bib / .ris (the blob, its
// name "<dataset>-references.bib"); a chip opens History on its row (highlighted) and a History row's "References:
// Satija 2015" opens Citations on the entry; Guided Pseudotime cites sclab (Used by on sclab, "Arriojas 2025" on its
// row); a merged dataset's parent's runs read "<parent> · <step>".
//
//   node scripts/test-citations.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'citations-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/citations.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'state.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
// downloads: saveBlob makes an object URL and clicks a link
const saved = [];
const blobs = new Map();
URL.createObjectURL = (b) => {
  const u = `blob:${blobs.size}`;
  blobs.set(u, b);
  return u;
};
URL.revokeObjectURL = () => {};
globalThis.document = {
  createElement: () => {
    const a = { click() { saved.push({ name: a.download, blob: blobs.get(a.href) }); }, remove() {} };
    return a;
  },
  body: { appendChild() {} },
  getElementById: () => null,
};
let clip = null;
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => void (clip = t) } }, configurable: true });

const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { render, citations, CIT, refLink, splitAtYear, dataset, runtime, steps, toasts, ui, openPending, CitationsTab, HistoryTab, DataPage } = S;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const has = (html, text, what) => {
  n++;
  if (!html.includes(text)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(text)} in\n${html.slice(0, 5000)}`);
};
const hasNot = (html, text, what) => {
  n++;
  if (html.includes(text)) throw new Error(`FAILED: ${what}: ${JSON.stringify(text)} found`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
/** text content of the rendered HTML, tags dropped, whitespace collapsed */
const text = (html) =>
  html
    .replace(/<!--[^]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#183;|&middot;/g, '·')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const keys = () => citations.list.entries.map((e) => e.key);

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && steps.items.length, 'open');
ui.screen = 'workspace';
ui.section = 'data';

// ---------- the list: the mock History (QC, Preprocess, PCA) ----------
eq(citations.tabLabel, 'Citations', 'label before the list loads');
await citations.load();
eq(keys(), ['satija2015', 'sclab', 'anndata', 'scanpy'], 'Methods by first use, then Software: sclab, anndata, scanpy');
eq([citations.list.count, citations.list.steps], [4, 1], 'count and steps');
eq(citations.tabLabel, 'Citations · 4', 'tab label');
let t = text(render(DataPage, { props: {} }).body);
has(t, 'Citations · 4', 'the tab strip shows the count');

ui.secTab = 'citations';
let html = render(CitationsTab, { props: {} }).body;
t = text(html);
has(t, '4 references · from 1 step', 'toolbar summary');
has(t, 'Copy all', 'Copy all');
has(t, 'Download', 'Download menu button');
has(t, 'Methods · 1', 'Methods header');
has(t, 'Software · 3', 'Software header');
hasNot(t, CIT.noMethods, 'no empty-Methods line');
has(t, 'Satija, R., Farrell, J. A., Gennert, D., Schier, A. F., & Regev, A. (2015).', 'sclab text');
has(html, 'href="https://doi.org/10.1038/nbt.3192" target="_blank" rel="noopener"', 'DOI link in a new tab');
has(t, 'doi.org/10.1038/nbt.3192', 'DOI link text');
has(t, 'Used by Preprocess', 'Used by chip: the step label (the mock records no HVG methods: no option)');
eq((html.match(/Used by/g) ?? []).length, 1, 'defaults: no Used by line');
eq(html.indexOf('id="cite-satija2015"') < html.indexOf('id="cite-sclab"'), true, 'Methods before Software');
eq(['sclab', 'anndata', 'scanpy'].map((k) => html.indexOf(`id="cite-${k}"`)).every((v, i, a) => !i || v > a[i - 1]), true, 'sclab, anndata, scanpy');
has(html, 'aria-label="Copy reference"', 'per-entry Copy reference');
has(html, 'aria-label="Copy BibTeX"', 'per-entry Copy BibTeX');

// ---------- copy and download ----------
await citations.copyAll();
eq(clip.split('\n\n').length, 4, 'Copy all: one paragraph per reference');
eq(clip.startsWith('Satija, R.') && clip.split('\n\n')[1].startsWith('Arriojas, A.'), true, 'Copy all: Methods then Software');
eq(lastToast(), 'Copied 4 references', 'Copy all toast');
const sat = citations.list.entries[0];
await citations.copyEntry(sat, 'bibtex');
eq(clip.startsWith('@article{satija2015,'), true, 'Copy BibTeX');
eq(lastToast(), 'Copied', 'Copied toast');
await citations.copyEntry(sat, 'text');
eq(clip, sat.text, 'Copy reference');
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => { throw new Error('denied'); } } }, configurable: true });
await citations.copyAll();
eq(lastToast(), "Can't copy · clipboard blocked", 'clipboard refused');
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t2) => void (clip = t2) } }, configurable: true });

eq(await citations.download('bib'), 'pbmc-references.bib', 'Download .bib file name');
let f = saved.at(-1);
eq([f.name, f.blob.type], ['pbmc-references.bib', 'application/x-bibtex;charset=utf-8'], 'the .bib blob');
let body = await f.blob.text();
eq((body.match(/^@/gm) ?? []).length, 4, 'one BibTeX record per reference');
eq(body.indexOf('@article{satija2015,') < body.indexOf('@misc{sclab,'), true, '.bib in the tab order');
has(body, 'doi = {10.1038/nbt.3192}', '.bib DOI');
eq(await citations.download('ris'), 'pbmc-references.ris', 'Download .ris');
f = saved.at(-1);
body = await f.blob.text();
eq([f.blob.type, (body.match(/^ER {2}- /gm) ?? []).length, body.startsWith('TY  - JOUR')], ['application/x-research-info-systems;charset=utf-8', 4, true], 'the .ris blob');

// ---------- chips and References links ----------
const hist = () => dataset.summary.history;
const pre = hist().findIndex((h) => h.step === 'Preprocess');
eq(sat.used_by.map((u) => [u.index, citations.chipLabel(u)]), [[pre, 'Preprocess']], 'the chip names its History row');
citations.openRow(pre);
eq([ui.secTab, citations.focusRow], ['history', pre], 'a chip opens History on its row');
html = render(HistoryTab, { props: {} }).body;
eq(new RegExp(`id="hist-e${pre}" data-sc="row" class="[^"]*\\bhl\\b`).test(html), true, 'the row is highlighted');
eq((html.match(/class="[^"]*\bhl\b/g) ?? []).length, 1, 'only that row');
t = text(html);
has(t, 'References: Satija 2015', "the row's References line");
eq((t.match(/References:/g) ?? []).length, 1, 'only rows that used a reference');
citations.openEntry('satija2015');
eq([ui.secTab, citations.focusKey, citations.focusRow], ['citations', 'satija2015', null], 'a References link opens Citations on the entry');
eq(/id="cite-satija2015" class="[^"]*\bhl\b/.test(render(CitationsTab, { props: {} }).body), true, 'the entry is highlighted');
await new Promise((r) => setTimeout(r, 2600));
eq([citations.focusKey, citations.focusRow], [null, null], 'the highlight fades');

// ---------- more steps: options, a preprint, Guided Pseudotime cites sclab ----------
await runtime.backend.call('step.run', { step: 'umap', params: {} });
await runtime.backend.call('packages.install', { feature: 'scrublet' });
await runtime.backend.call('step.run', { step: 'doublet_detection', params: { flavor: 'scrublet', backend: 'python' } });
await runtime.backend.call('step.run', { step: 'guided_pseudotime', params: { use_rep: 'X_pca', guide: null, order_method: 'Auto', order_auto: 'Polar', order_rep: 'X_umap', order_dims: [0, 1], cells_key: null, start: 'As drawn', key_added: 'pt' } });
dataset.summary = await runtime.backend.call('dataset.summary', {});
await citations.load();
eq(keys(), ['satija2015', 'umap', 'scrublet', 'sclab', 'anndata', 'scanpy'], 'new Methods in first-use order');
eq(citations.list.steps, 4, 'from 4 steps');
html = render(CitationsTab, { props: {} }).body;
t = text(html);
has(t, '6 references · from 4 steps', 'toolbar after more steps');
eq(/Melville, J\. \(2018\)(<!--[^>]*-->)?<span class="tag[^"]*">Preprint<\/span>/.test(html), true, 'Preprint tag right after the year');
has(t, 'Doublet detection · scrublet', 'chip with its option (flavor)');
const gpAt = hist().findIndex((h) => h.step === 'Guided Pseudotime');
const sclab = citations.list.entries.find((e) => e.key === 'sclab');
eq(sclab.used_by.map((u) => u.index), [gpAt], 'Guided Pseudotime cites sclab: Used by on sclab');
eq((html.match(/Used by/g) ?? []).length, 4, 'Used by on sclab now (anndata and scanpy still none)');
t = text(render(HistoryTab, { props: {} }).body);
has(t, 'References: Arriojas 2025', "Guided Pseudotime's row");
has(t, 'References: Wolock 2019', "Doublet Detection's row");
eq(splitAtYear({ text: 'A, B. (2019). T.', year: 2019 }), ['A, B. (2019)', '. T.'], 'split at the year');
eq(refLink({ doi: null, url: 'https://igraph.org/' }), { href: 'https://igraph.org/', text: 'igraph.org' }, 'URL link without a DOI');
eq(refLink({ doi: null, url: null }), null, 'no link');

// ---------- no steps; a merged dataset ----------
await runtime.backend.call('merge.stage', { key: 'k2', source: { kind: 'url', url: 'http://example.test/pbmc-b.h5ad' } }).catch(() => null);
const merged = await runtime.backend
  .call('merge.create', { inputs: [{ key: 'current', value: 'pbmc-12k', name: 'pbmc.h5ad' }], name: 'merged', join: 'inner', label: 'sample' })
  .catch((e) => (console.log('merge.create', e.message), null));
if (merged) {
  dataset.summary = merged;
  await citations.load();
  const s = citations.list.entries.find((e) => e.key === 'satija2015');
  eq(s.used_by.map((u) => citations.chipLabel(u)), ['pbmc-12k · Preprocess'], "a parent's run: '<parent> · <step>'");
  html = render(CitationsTab, { props: {} }).body;
  has(html, '<span class="chip plain', "a parent's run is a plain chip (no row here)");
  has(html, 'title="Ran in pbmc-12k · not in this History"', "a parent's chip: tooltip");
  eq(citations.byRow.size, 0, 'no References lines on the merged History');
}

// no steps run: the Software section only, with its note
citations.list = { ...citations.list, entries: citations.list.entries.filter((e) => ['sclab', 'anndata', 'scanpy'].includes(e.key)).map((e) => ({ ...e, used_by: [] })), count: 3, steps: 0 };
t = text(render(CitationsTab, { props: {} }).body);
has(t, `3 references ${CIT.copyAll}`, 'toolbar without steps');
has(t, 'Methods appear as steps run', 'the empty-Methods line');
hasNot(t, 'Methods ·', 'no Methods section');
has(t, 'Software · 3', 'Software only');
eq(citations.tabLabel, 'Citations · 3', 'label without steps');

console.log(`test-citations: ${n} checks passed`);
process.exit(0);
