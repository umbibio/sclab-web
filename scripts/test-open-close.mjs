// Open dataset… (the loader and its size check), the No-dataset state and Close (datasets.svelte.ts) in node against
// the mock backend: Vite bundles the stores with the Svelte plugin (runes), then the flows the components drive run
// through the same objects. No DOM, no Python. Checks: Open dataset… with one open (loader on, Back keeps the current
// one, the size check's Cancel changes nothing, Open is the job "Opening dataset", a taken name gets " (2)", a
// modified dataset is written to browser storage first, Cancel of the job goes back); Unload of the current dataset
// (docs/contracts/dataset-switcher.md: clean at once and the next loaded one becomes current; unsaved changes ask;
// none left: the No-dataset state; a merged one leaves the list); the No-dataset state (nothing current, loader on, a
// Not loaded row loads at once, Open works); reopening a file whose entry is Not loaded (same entry and name) or In
// browser (a new " (2)"); Remove of several and of the only dataset.
//
//   node scripts/test-open-close.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'open-close-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/open-close.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {}, set download(v) {} }), body: { appendChild() {} } };
const { datasets, dataset, runtime, steps, toasts, ui, openPending, sizeText, OPEN_TITLE, copyId } = await import(pathToFileURL(join(out, 'state.js')).href);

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
  console.log('DEBUG', JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text)), JSON.stringify({ cur: datasets.current?.name, busy: steps.busy, job: steps.job.dataset }));
  throw new Error(`timed out: ${what}`);
};
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const calls = [];
const realCall = runtime.backend.call.bind(runtime.backend);
let storage = true;
runtime.backend.call = (method, params, opts) => {
  calls.push(method);
  if (method === 'snapshot.status' && !storage) return Promise.resolve({ available: false, quota_bytes: null, usage_bytes: null, reason: 'off' });
  return realCall(method, params, opts);
};
const names = () => datasets.list.map((d) => d.name);
/** history entries that changed the data (the same count the switcher's edit state uses) */
const doneHist = () => (dataset.summary?.history ?? []).filter((e) => !e.status || e.status === 'success').length;

/** the loader's way: Continue stages and checks (prepare), the size check's Open runs the job */
async function openFromLoader(url) {
  await dataset.prepare({ kind: 'url', url });
  eq(dataset.pending.phase, 'check', `${url} waits at the size check`);
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, `open ${url}`);
}

await runtime.boot();

// ---------- the first dataset opens from the full-page picker ----------
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy, 'first open');
ui.screen = 'workspace'; // what session.openPending leaves
eq([names(), datasets.none, datasets.loader], [['pbmc'], false, false], 'one dataset open, Analyze shows the workspace');

// ---------- Open dataset… with one open ----------
datasets.add();
eq([datasets.loaderOpen, datasets.loader, datasets.menu, ui.section, datasets.backLink?.name], [true, true, false, 'analyze', 'pbmc'], 'Open dataset…: the loader replaces Analyze, Back to the current dataset');
eq(datasets.current?.name, 'pbmc', 'the current dataset stays loaded');
// the size check's Cancel returns to the loader, nothing else changes
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc3k.h5ad' });
calls.length = 0;
dataset.pending = null; // SizeCheck close()
eq([datasets.loader, datasets.current?.name, steps.job.phase, calls.includes('dataset.open')], [true, 'pbmc', 'idle', false], 'size check Cancel: back to the loader, nothing opened');
// Back keeps the current dataset
datasets.back();
eq([datasets.loaderOpen, datasets.current?.name], [false, 'pbmc'], 'Back: the current dataset is shown again');

// Open: one job, "Opening dataset"; a taken name gets (2)
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
const p = datasets.openFromLoader({ view: false, maxBarcodes: null, keepHvg: false });
eq([steps.job.dataset?.title, dataset.pending?.phase, datasets.loaderOpen], [OPEN_TITLE, 'reading', false], 'Open: the job "Opening dataset", the size check steps aside, the loader closes');
await p;
await until(() => !steps.busy, 'open job');
eq([names(), datasets.current?.name, lastToast(), dataset.pending, datasets.loader], [['pbmc', 'pbmc (2)'], 'pbmc (2)', 'Opened pbmc (2)', null, false], 'opened: a taken name gets (2), toast');

// a modified dataset is written to browser storage first
datasets.current.baseHist = -1;
eq(datasets.editOf(datasets.current), 'Modified', 'pbmc (2) is modified');
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/bladder.h5ad' });
calls.length = 0;
const q = openPending(null);
await until(() => !!steps.job.dataset, 'job starts');
eq([steps.job.dataset.title, steps.job.dataset.kind, steps.job.lastLine], [OPEN_TITLE, 'switch', 'Saving pbmc (2) to browser storage'], 'the switch rule first: saving the modified dataset');
await q;
await until(() => !steps.busy, 'open after saving');
const second = datasets.list[1];
eq([names(), datasets.current?.name, second.copy != null, second.edit, calls.includes('snapshot.save')], [['pbmc', 'pbmc (2)', 'bladder'], 'bladder', true, 'Modified', true], 'pbmc (2) written to browser storage, stays Modified');

// Cancel of the job goes back to the dataset left
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/kidney.h5ad' });
const c = openPending(null);
await until(() => steps.job.dataset?.kind === 'load' && steps.job.phase === 'running', 'load job running');
eq([steps.job.dataset.title, steps.job.dataset.cancel, steps.job.dataset.back], [OPEN_TITLE, true, 'bladder'], 'Opening dataset: Cancel, back to bladder');
await new Promise((r) => setTimeout(r, 100));
steps.cancel();
await c;
await until(() => !steps.busy, 'cancel done');
eq([names(), datasets.current?.name, lastToast(), dataset.pending, datasets.loaderOpen], [['pbmc', 'pbmc (2)', 'bladder'], 'bladder', 'Opening canceled · back to bladder', null, false], 'Cancel: back to bladder, no kidney record');

// ---------- Unload of the current dataset frees it, its browser copy written when it has none (Stored); nothing
// else is read (docs/contracts/datasets-page.md) ----------
const bladder = datasets.current;
const pbmc2 = datasets.list.find((d) => d.name === 'pbmc (2)');
eq([datasets.editOf(bladder), pbmc2.copy != null], ['', true], 'bladder is clean, pbmc (2) in browser storage');
calls.length = 0;
await datasets.unload(bladder.id);
eq([datasets.dialog, datasets.currentId, bladder.copy != null, datasets.notLoaded(bladder), calls.includes('snapshot.save'), calls.includes('dataset.close')], [null, null, true, false, true, true], 'clean, no copy: no ask, its copy written (Stored), freed, no stored one is read');
eq(lastToast(), `Unloaded bladder · ${sizeText(bladder.bytes)} freed`, 'toast: freed');
datasets.pick(pbmc2.id);
await until(() => !steps.busy && datasets.currentId === pbmc2.id, 'pbmc (2) from its browser copy');

// ---------- Unload with unsaved changes asks; none left: the empty state ----------
eq(datasets.editOf(pbmc2), 'Modified', 'pbmc (2) has unsaved changes');
datasets.unload(pbmc2.id);
eq([datasets.dialog, datasets.askView], [{ kind: 'unload', ids: [pbmc2.id] }, { kind: 'unload', title: 'Unload pbmc (2)?', line: 'Unsaved changes are lost', note: '', save: pbmc2.id }], 'the ask: Cancel / Save… / Unload');
datasets.closeDialog();
eq([datasets.currentId, datasets.dialog], [pbmc2.id, null], 'Cancel: nothing changes');
datasets.unload(pbmc2.id);
calls.length = 0;
await datasets.doUnload();
eq([datasets.none, pbmc2.copy != null, pbmc2.edit, calls.includes('snapshot.delete'), calls.includes('snapshot.save')], [true, true, '', false, false], 'Unload: the last saved copy kept (Stored), nothing saved');
eq(/^Unloaded pbmc \(2\) · .+ freed$/.test(lastToast()), true, 'toast "Unloaded pbmc (2) · … freed"');

// ---------- the No-dataset state ----------
eq([datasets.none, datasets.loader, dataset.summary, dataset.pending, ui.section, ui.viewOnly, steps.list.length], [true, true, null, null, 'analyze', false, 0], 'No dataset: nothing open, the loader shows, stores reset');
eq([datasets.loaderOpen, datasets.backLink], [false, null], 'no Back link without Open dataset…');
datasets.loaderOpen = true; // a leftover flag in the No-dataset state shows no Back link either
eq(datasets.backLink, null, 'No dataset: no Back link even with loaderOpen set');
datasets.loaderOpen = false;
// a Not loaded row loads at once (the size check passes): job "Loading dataset", toast "Loaded <name>"
datasets.pick(pbmc2.id);
await until(() => !steps.busy && datasets.currentId === pbmc2.id, 'load from none');
eq([lastToast(), datasets.none, datasets.editOf(pbmc2)], ['Loaded pbmc (2)', false, ''], 'a row loads from No dataset, clean from its source');
await datasets.unload(pbmc2.id);
eq(datasets.none, true, 'No dataset again');
// Open from No dataset: the loader's size check, one job
await openFromLoader('http://example.test/liver.h5ad');
eq([datasets.current?.name, lastToast(), datasets.none], ['liver', 'Opened liver', false], 'Open from No dataset');

// Reopening the file of a Not loaded entry (no browser copy) loads into that entry: same row, same name, History from the source
const liver = datasets.current;
liver.baseHist = -1;
datasets.unload(liver.id);
await until(() => datasets.none, 'liver unloaded');
eq([datasets.dialog, liver.copy != null], [null, true], 'Unload (no copy yet, unsaved): no ask, its copy written');
// its browser copy deleted: Not loaded
datasets.askDeleteCopy({ id: copyId(liver), name: liver.name, n_obs: null, n_vars: null, bytes: liver.copy, saved_at: '' });
await datasets.deleteStored();
eq([datasets.none, liver.copy, liver.edit, liver.source != null, names().includes('liver')], [true, null, '', true, true], 'its copy deleted (sourced): Not loaded');
const namesBefore = names();
await openFromLoader('http://example.test/liver.h5ad');
const liver1 = datasets.current;
eq([liver1.id, names(), lastToast(), datasets.none], [liver.id, namesBefore, 'Opened liver', false], 'reopen after Unload: the same entry, no (2)');
eq([liver1.baseHist, liver1.copy, liver1.edit, doneHist()], [liver1.baseHist, null, '', liver1.baseHist], 'reopen: a fresh History from the source, clean');
// with a copy in the browser (Modified, left for another open) the same file gets a new entry
liver1.baseHist = -1;
await openFromLoader('http://example.test/kidney.h5ad');
eq([liver1.copy != null, liver1.edit], [true, 'Modified'], 'liver written to browser storage, Modified');
eq(datasets.reusableFor({ kind: 'url', url: 'http://example.test/liver.h5ad' }), null, 'a browser copy is never replaced');
await openFromLoader('http://example.test/liver.h5ad');
eq([datasets.current.name, liver1.copy != null, liver1.edit], ['liver (2)', true, 'Modified'], 'reopen with a browser copy: a new entry liver (2), the copy stays');
// a clean current dataset opened again stays a new entry too (it is loaded, not Not loaded)
await openFromLoader('http://example.test/liver.h5ad');
eq(datasets.current.name, 'liver (3)', 'the current dataset opened again: another entry');
// Remove (asks), several at once: they leave the list; only an open dataset becomes current (liver is stored: none)
const extra = datasets.list.filter((d) => ['liver (2)', 'liver (3)', 'kidney'].includes(d.name)).map((d) => d.id);
datasets.remove(extra);
eq(datasets.askView, { kind: 'remove', title: 'Remove 3 datasets?', line: "their History and restore points go too · the files aren't touched", note: '', save: null }, 'bulk Remove: the ask');
await datasets.doRemove();
eq([names().some((x) => /liver \(|kidney/.test(x)), datasets.current?.name, lastToast()], [false, undefined, 'Removed 3 datasets'], 'removed; nothing read from storage');
eq(toasts.msgs[toasts.msgs.length - 1].act ?? null, null, 'no Undo on the toast');
liver1.baseHist = doneHist();
await datasets.unload(liver1.id);

// ---------- Unload of a merged dataset (no source) removes it ----------
datasets.pick(pbmc2.id);
await until(() => datasets.currentId === pbmc2.id && !steps.busy, 'pbmc (2) again');
const [a] = datasets.list;
const b = datasets.current;
a.bytes = 0.2e9; // the mock's 1.1 GB per dataset would be too large to merge
datasets.openMerge();
datasets.setMerge({ sel: { [a.id]: true, [b.id]: true }, vals: { [a.id]: 'A', [b.id]: 'B' }, name: 'merged' });
await datasets.previewMerge();
await datasets.createMerge();
await until(() => !steps.busy && datasets.current?.name === 'merged', 'merge');
const merged = datasets.current;
eq([merged.source, datasets.editOf(merged)], [null, 'Modified'], 'merged: no source, Modified');
const before = names().length;
datasets.unload(merged.id);
eq(datasets.askView, { kind: 'unload', title: 'Unload merged?', line: 'Unsaved changes are lost', note: '', save: merged.id }, 'merged: the ask, Save… offered');
calls.length = 0;
await datasets.doUnload();
eq([names().length, names().includes('merged'), calls.includes('snapshot.save')], [before, true, false], 'Unload (merged): it stays in the list (a record), nothing saved');
eq([lastToast(), datasets.none], [`Unloaded merged · ${sizeText(merged.bytes)} freed`, true], 'toast "Unloaded merged · … freed"; none loaded: No dataset');

// ---------- Remove of the only dataset lands on No dataset, an empty list ----------
datasets.list = datasets.list.slice(0, 1);
datasets.pick(datasets.list[0].id);
eq(datasets.dialog, null, 'a Not loaded row loads at once, from No dataset too');
await until(() => !steps.busy && datasets.current, 'last dataset');
eq(datasets.removeBlock(datasets.current), '', 'the only dataset can go');
datasets.remove(datasets.currentId);
await datasets.doRemove();
eq([datasets.none, datasets.loader, datasets.list.length], [true, true, 0], 'removing the only dataset: No dataset, an empty list');

// ---------- with a Jupyter kernel the job's line names the phase ----------
// "Reading on the kernel · name · size" while the kernel reads (the size check's own phase title); a remote folder's
// download first shows "Downloading to the kernel · x of y"
Object.defineProperty(runtime.backend, 'kind', { value: 'kernel', configurable: true });
datasets.add();
await dataset.prepare({ kind: 'url', url: 'http://example.test/ileum.h5ad' });
const lines = [];
const sample = setInterval(() => steps.job.dataset && lines.push(steps.job.lastLine), 5);
await datasets.openFromLoader({ view: false, maxBarcodes: null, keepHvg: false });
clearInterval(sample);
delete runtime.backend.kind;
eq(lines.some((l) => /^Reading on the kernel · ileum · \d+\u00a0MB$/.test(l)), true, 'kernel: the job line is "Reading on the kernel · name · size" while it reads');

// ---------- a file with no X: the summary's open_warnings show as a warning toast ----------
{
  const warnings = () => toasts.msgs.filter((m) => m.kind === 'warning').map((m) => m.text);
  const before = warnings().length;
  datasets.add();
  await dataset.prepare({ kind: 'url', url: 'http://example.test/ileum.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, 'open a file with X');
  eq(warnings().length, before, 'a file with X: no warning');
  // the size check's Layer roles section showed: its choice replaces the toast
  datasets.add();
  await dataset.prepare({ kind: 'url', url: 'http://example.test/nox.h5ad' });
  eq(!!dataset.pending.expression, true, 'a file with no X: the size check has the Layer roles section');
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, 'open a file with no X');
  eq(warnings().length, before, 'a file with no X, roles set in the size check: no warning toast');
  eq(dataset.summary.expression?.open?.text, 'analyze with logcounts · no raw counts', 'the choice is recorded');
  // nothing inferred, nothing chosen (an app path without the section): view only, and the backend warns
  datasets.add();
  await dataset.prepare({ kind: 'url', url: 'http://example.test/unnamed.h5ad' });
  dataset.pending.expression = null;
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, 'open a file with no X, no choice');
  eq(warnings().slice(before), ['Set layer roles first'], 'nothing chosen: one warning toast');
  eq([dataset.summary.open_warnings?.length, dataset.summary.roles_pending], [1, true], 'the summary carries it; view only');
}

console.log(`ok · ${n} checks on Open dataset…, No dataset and Unload (mock backend)`);
process.exit(0);
