// The dataset switcher, the Datasets page and Unload / Remove (docs/contracts/dataset-switcher.md) with the mock backend
// and synthetic names only, rendered to HTML (SSR) between store calls:
//   1. the switcher: two-line rows (the current one with a check and accent text; "8,057 × 18,210 · Saved", amber
//      "Unsaved changes", "Not loaded"), the location icon, no row menu, the footer (Open dataset…, Merge datasets…, a
//      divider, Manage datasets… to the Datasets page), the arrow keys;
//   2. (the Datasets page: test-datasets-page-ui.mjs);
//   3. Unload: a stored one is already unloaded; unsaved (Cancel / Save… / Unload), saved (no ask); the last saved
//      browser copy stays (Stored), the dataset stays in the list, a merged one too; saved somewhere it can be read
//      again: its source;
//   4. Remove: always asks, unsaved adds its clause and Save…, several, no Undo;
//   5. a Not loaded row clicked: the size check passes (loads at once, chip "Loading pbmc-12k"), warns (the size check
//      dialog, loading into the same row), a picked file gone ("Can't load gone · source file not found", Locate file…),
//      the source-gone ask (Remove, Open…).
//
//   node scripts/test-dataset-switcher-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'ds-switcher-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.52') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/dataset-switcher-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {}, set download(v) {}, set href(v) {} }), body: { appendChild() {} } };
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, runtime, steps, toasts, ui, openPending, datasetsPage: dp, memoryPage, s3save, DS_TEXT, DS_ACT_TEXT, menuStep } = U;
const { DatasetMenu, DatasetDialog, DatasetsPage } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 20000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · cur ${datasets.current?.name} · busy ${steps.busy}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/class="svelte-[a-z0-9]+ /g, 'class="').replace(/<!--[\s\S]*?-->/g, '');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const lastToast = () => toasts.msgs.at(-1)?.text.replace(/\u00a0/g, ' ');
const section = (name) => console.log(`ok ${name}`);
const order = (t, words, what) => {
  let at = -1;
  for (const w of words) {
    const i = t.indexOf(w, at + 1);
    ok(i > at, `${what}: "${w}" after the one before`);
    at = i;
  }
};
const rec = (name) => datasets.list.find((d) => d.name === name);
const idle = () => !steps.busy && !dataset.pending;
async function open(name) {
  await dataset.prepare({ kind: 'url', url: `http://example.test/${name}.h5ad` });
  await openPending(null);
  await until(() => idle() && datasets.current?.name === name, `open ${name}`);
}
/** a stand-in record (its fields as given) next to the real ones: for the asks only, never switched to */
function stand(name, over) {
  const base = JSON.parse(JSON.stringify({ ...datasets.list[0], source: null }));
  datasets.list = [...datasets.list, { ...base, id: `s-${name}`, name, parents: null, plot: null, live: null, ...over }];
  return datasets.rec(`s-${name}`);
}
const unsave = (r) => (r.id === datasets.currentId ? (r.baseHist = -1) : (r.edit = 'Modified'));

await runtime.boot();

// pbmc-12k Not loaded (left clean), bladder in browser storage with unsaved changes, kidney current and clean
await open('pbmc-12k');
await open('bladder');
unsave(rec('bladder'));
await open('kidney');
const P = rec('pbmc-12k');
const B = rec('bladder');
const K = rec('kidney');
eq([datasets.notLoaded(P), B.copy != null, datasets.editOf(B), datasets.currentId, datasets.editOf(K)], [true, true, 'Modified', K.id, ''], 'set up: pbmc-12k Not loaded, bladder stored with unsaved changes, kidney current');

// ================================================================ 1. the switcher
{
  datasets.toggleMenu();
  const h = html(DatasetMenu);
  const t = text(h);
  eq((h.match(/role="menuitemradio"/g) ?? []).length, 3, 'three rows');
  ok(/aria-checked="true" aria-disabled="false" title="http:\/\/example.test\/kidney.h5ad"/.test(h), 'the current row is checked, its source the tooltip');
  has(h, '<span class="name cur">kidney</span>', 'the current name in accent text');
  eq((h.match(/class="name cur"/g) ?? []).length, 1, 'only the current one');
  const [kn, kg] = datasets.shapeOf(K);
  const fmt = (x) => x.toLocaleString('en-US');
  has(t, `kidney ${fmt(kn)} × ${fmt(kg)} · Saved`, 'line 2: "8,057 × 18,210 · Saved"');
  has(h, '<span class="amber">Unsaved changes</span>', 'line 2: amber "Unsaved changes"');
  has(t, 'pbmc-12k Not loaded', 'line 2: "Not loaded"');
  eq(datasets.rowLine(P), { shape: '', status: 'Not loaded', amber: false }, 'Not loaded: just that (never "History kept")');
  eq((h.match(/data-loc="browser"/g) ?? []).length, 3, 'a location icon on each row: this browser');
  has(h, `title="${DS_TEXT.inBrowser}"`, 'its tooltip');
  hasnt(h, 'Actions for', 'no row menu');
  hasnt(h, 'aria-haspopup', 'no ⋯');
  order(t, ['kidney', 'Open dataset…', 'Merge datasets…', 'Manage datasets…'], 'the footer');
  eq((h.match(/role="separator"/g) ?? []).length, 2, 'a divider before the footer and one before Manage datasets…');
  eq((h.match(/data-ds-item/g) ?? []).length, 6, 'the arrow keys go through the rows and the footer');
  // ↑↓ around the ends, Home, End; nothing focused yet: ↓ the first, ↑ the last; other keys are not the menu's
  eq([menuStep(0, 6, 'ArrowDown'), menuStep(5, 6, 'ArrowDown'), menuStep(0, 6, 'ArrowUp'), menuStep(3, 6, 'ArrowUp')], [1, 0, 5, 2], '↓ and ↑, around the ends');
  eq([menuStep(-1, 6, 'ArrowDown'), menuStep(-1, 6, 'ArrowUp'), menuStep(3, 6, 'Home'), menuStep(3, 6, 'End')], [0, 5, 0, 5], 'from nothing; Home and End');
  eq([menuStep(2, 6, 'Enter'), menuStep(2, 6, 'a'), menuStep(0, 0, 'ArrowDown')], [null, null, null], 'Enter is the button\'s own; an empty menu');
  // Manage datasets…: the Datasets page, the menu closes
  datasets.manage();
  eq([ui.section, datasets.menu], ['datasets', false], 'Manage datasets…: the Datasets page');
  // a click on the current row closes the menu
  datasets.toggleMenu();
  datasets.pick(K.id);
  eq(datasets.menu, false, 'the current row: closes');
  section('switcher');
}

// ================================================================ 3. Unload (docs/contracts/datasets-page.md: the copy stays)
{
  // a stored dataset is already unloaded
  eq([datasets.unloadBlock(B), datasets.unload(B.id)], ['Already unloaded', null], 'stored: nothing to unload');
  // unsaved: Cancel / Save… / Unload
  datasets.pick(B.id);
  await until(() => idle() && datasets.currentId === B.id, 'bladder from its copy');
  unsave(B);
  datasets.unload(B.id);
  eq(datasets.askView, { kind: 'unload', title: 'Unload bladder?', line: 'Unsaved changes are lost', note: '', save: B.id }, 'unsaved: the ask');
  let h = html(DatasetDialog);
  has(text(h), 'Unload bladder? Unsaved changes are lost', 'its words');
  order(text(h), ['Cancel', 'Save…', 'Unload'], 'Cancel / Save… / Unload');
  has(h, 'data-sc="btn-danger">Unload<', 'Unload in danger');
  await datasets.saveFromAsk(B.id);
  eq([datasets.dialog, s3save.form?.id], [null, B.id], 'Save…: the Save dialog on it, the ask closes');
  s3save.close();
  datasets.unload(B.id);
  datasets.closeDialog();
  eq([datasets.dialog, datasets.currentId], [null, B.id], 'Cancel: nothing changes');
  datasets.unload(B.id);
  await datasets.doUnload();
  eq([B.copy != null, datasets.editOf(B), datasets.currentId, datasets.none], [true, '', null, true], 'unloaded: the last saved copy kept (Stored), nothing current');
  ok(/^Unloaded bladder · [\d.]+ (GB|MB) freed$/.test(lastToast()), `toast "Unloaded bladder · 0.4 GB freed" · ${lastToast()}`);
  ok(datasets.list.includes(B), 'it stays in the list');

  // saved: no ask
  await open('lung');
  const G = rec('lung');
  eq(datasets.unload(G.id) instanceof Promise, true, 'saved: no ask');
  await until(() => idle() && datasets.currentId == null, 'lung unloaded');
  ok(/^Unloaded lung · [\d.]+ (GB|MB) freed$/.test(lastToast()), `no "switched to" with nothing else open · ${lastToast()}`);
  eq([G.copy != null, datasets.notLoaded(G), datasets.list.includes(G)], [true, false, true], 'lung: its browser copy written (Stored), in the list');

  // a merged dataset (no source): it stays in the list as a record
  datasets.pick(P.id);
  await until(() => idle() && datasets.currentId === P.id, 'pbmc-12k loaded');
  P.bytes = 0.2e9;
  K.bytes = 0.2e9;
  datasets.openMerge([P.id, K.id]);
  datasets.setMerge({ vals: { [P.id]: 'A', [K.id]: 'B' }, name: 'merged-1' });
  await datasets.previewMerge();
  await datasets.createMerge();
  await until(() => idle() && datasets.current?.name === 'merged-1', 'merged-1');
  const M = datasets.current;
  datasets.unload(M.id);
  eq(datasets.askView, { kind: 'unload', title: 'Unload merged-1?', line: 'Unsaved changes are lost', note: '', save: M.id }, 'no source: the same ask, Save… offered');
  await datasets.doUnload();
  ok(datasets.list.includes(M), 'merged-1 stays in the list');
  ok(/^Unloaded merged-1 · [\d.]+ (GB|MB) freed$/.test(lastToast()), `its toast · ${lastToast()}`);
  section('Unload');
}

// ================================================================ 3b. saved where it reads again: the file is its source
{
  datasets.pick(P.id);
  await until(() => idle() && datasets.currentId === P.id, 'pbmc-12k loaded');
  P.bytes = 0.2e9;
  datasets.openMerge([P.id, K.id]);
  datasets.setMerge({ vals: { [P.id]: 'A', [K.id]: 'B' }, name: 'merged-2' });
  await datasets.previewMerge();
  await datasets.createMerge();
  await until(() => idle() && datasets.current?.name === 'merged-2', 'merged-2');
  const M = datasets.current;
  // the S3 save's success path: Saved (the export hooks), then the saved file is its source
  for (const hk of steps.exportedHooks) hk();
  const src = { kind: 'url', url: 'http://s3.test/bucket/out/merged-2.h5ad', name: 'merged-2.h5ad' };
  datasets.savedAs(M.id, src);
  eq([M.source?.url, dataset.source?.url, datasets.editOf(M)], [src.url, src.url, 'Saved'], 'Save sets the source (the record and the open dataset), Saved');
  datasets.savedAs(M.id, { kind: 'url', url: 'http://s3.test/other.h5ad' });
  eq(M.source.url, src.url, 'a dataset with a source keeps its own');
  eq(datasets.unload(M.id) instanceof Promise, true, 'saved, a source: no ask');
  await until(() => idle() && !datasets.isOpen(M), 'merged-2 unloaded');
  eq([datasets.list.includes(M), M.source?.url], [true, src.url], 'it stays listed, with its source');
  section('Save sets the source');
}

// ================================================================ 4. Remove
{
  datasets.pick(P.id);
  await until(() => idle() && datasets.currentId === P.id, 'pbmc-12k current');
  await open('spleen');
  unsave(rec('spleen')); // stored when left: loaded
  await open('thymus');
  const S = rec('spleen');
  const T = rec('thymus');
  // clean: Cancel / Remove
  S.edit = '';
  datasets.remove(S.id);
  eq(datasets.askView, { kind: 'remove', title: 'Remove spleen?', line: "its History and restore points go too · the file itself isn't touched", note: '', save: null }, 'Remove: always asks');
  let h = html(DatasetDialog);
  order(text(h), ['Cancel', 'Remove'], 'Cancel / Remove');
  hasnt(text(h), 'Save…', 'no Save… without unsaved changes');
  has(h, 'data-sc="btn-danger">Remove<', 'Remove in danger');
  datasets.closeDialog();
  eq(datasets.list.includes(S), true, 'Cancel: still listed');
  // unsaved: its clause and Save…
  unsave(T);
  datasets.remove(T.id);
  eq(datasets.askView.line, "its History and restore points go too · the file itself isn't touched · unsaved changes are lost", 'unsaved: " · unsaved changes are lost"');
  order(text(html(DatasetDialog)), ['Cancel', 'Save…', 'Remove'], 'Cancel / Save… / Remove');
  // the current one: only an open dataset becomes current (spleen is stored: none)
  await datasets.doRemove();
  await until(() => idle() && !datasets.list.includes(T), 'thymus removed');
  eq([datasets.current?.name, lastToast(), toasts.msgs.at(-1).act ?? null], [undefined, 'Removed thymus', null], 'nothing read from storage; no Undo');
  // several
  const ids = ['spleen', 'lung', 'bladder'].map((x) => rec(x).id);
  datasets.remove(ids);
  eq(datasets.askView, { kind: 'remove', title: 'Remove 3 datasets?', line: "their History and restore points go too · the files aren't touched", note: '', save: null }, 'several: the ask');
  await datasets.doRemove();
  await until(() => idle() && !datasets.list.some((d) => ids.includes(d.id)), 'three removed');
  ok(/^Removed 3 datasets( · switched to .+)?$/.test(lastToast()), `toast "Removed 3 datasets" · ${lastToast()}`);
  section('Remove');
}

// ================================================================ 5. a Not loaded row clicked
{
  // passes: loads at once, chip "Loading pbmc-12k"
  await open('marrow');
  eq([datasets.notLoaded(P), datasets.sizeLevel(P)], [true, 'ok'], 'pbmc-12k Not loaded, its size check passes');
  const chips = [];
  const tick = setInterval(() => steps.job.dataset?.chip && chips.push(steps.job.dataset.chip), 2);
  datasets.pick(P.id);
  eq(datasets.dialog, null, 'no ask');
  await until(() => idle() && datasets.currentId === P.id, 'pbmc-12k loaded');
  clearInterval(tick);
  eq([chips.includes('Loading pbmc-12k'), lastToast()], [true, 'Switched to pbmc-12k'], 'chip "Loading pbmc-12k", then switched');

  // warns: the size check dialog as on first open, then it loads into the same row
  await open('near');
  const N = rec('near');
  await open('marrow2');
  eq([datasets.notLoaded(N), datasets.sizeLevel(N)], [true, 'warn'], 'near: Not loaded, its size check warns');
  datasets.pick(N.id);
  await until(() => dataset.pending?.phase === 'check', 'the size check');
  eq([datasets.loaderOpen, dataset.pending.source.url, datasets.currentId === N.id], [true, 'http://example.test/near.h5ad', false], 'the size check dialog over the loader, nothing loaded yet');
  await openPending(null);
  await until(() => idle() && datasets.current?.name === 'near', 'near opened');
  eq([datasets.currentId, datasets.list.filter((d) => d.name.startsWith('near')).length], [N.id, 1], 'loaded into the same row');

  // a picked file gone: "Can't load gone · source file not found" with "Locate file…"
  const gone = { name: 'gone.h5ad', size: 10, lastModified: 0, slice: () => ({ arrayBuffer: () => Promise.reject(new Error('NotFoundError')) }) };
  const Z = stand('gone', { source: { kind: 'file', file: gone }, copy: null, edit: '', info: null, bytes: 1e8 });
  datasets.toggleMenu();
  datasets.pick(Z.id);
  await until(() => toasts.msgs.at(-1)?.act?.label === 'Locate file…', 'the source-gone error');
  eq([lastToast(), datasets.dialog, datasets.menu, datasets.stateOf(Z)], ["Can't load gone · source file not found", null, false, 'source-missing'], 'the error names the dataset; its row is marked');
  // a URL whose load finds nothing keeps the ask: the original file isn't available, Remove and Open…
  const Y = stand('away', { source: { kind: 'url', url: 'http://example.test/away.h5ad' }, copy: null, edit: '', info: null, bytes: 1e8 });
  datasets.dialog = { kind: 'gone', id: Y.id };
  eq([datasets.askView.title, datasets.askView.line], ["Can't load away", "the original file isn't available · Remove also drops its History"], 'the source-gone ask');
  order(text(html(DatasetDialog)), ["Can't load away", "the original file isn't available · Remove also drops its History", 'Cancel', 'Remove', 'Open…'], 'Cancel, Remove and Open…');
  datasets.goneOpen();
  eq([datasets.dialog, datasets.loaderOpen], [null, true], 'Open…: the loader');
  datasets.loaderOpen = false;
  datasets.dialog = { kind: 'gone', id: Y.id };
  await datasets.doRemove();
  eq([datasets.list.includes(Y), lastToast()], [false, 'Removed away'], 'Remove: it leaves the list');
  section('Not loaded clicked');
}

void memoryPage;
console.log(`\n${n} checks passed`);
process.exit(0);
