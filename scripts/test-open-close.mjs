// Open dataset… (the loader and its size check), the No-dataset state and Close (datasets.svelte.ts) in node against
// the mock backend: Vite bundles the stores with the Svelte plugin (runes), then the flows the components drive run
// through the same objects. No DOM, no Python. Checks: Open dataset… with one open (loader on, Back keeps the current
// one, the size check's Cancel changes nothing, Open is the job "Opening dataset", a taken name gets " (2)", a
// modified dataset is written to browser storage first, Cancel of the job goes back); the No-dataset state (nothing
// current, loader on, a row loads, Open works); Close (clean at once; modified asks: Cancel, Keep in browser, Discard
// changes for a sourced and a merged dataset; no browser storage); reopening a file whose entry is Not loaded (same entry and name) or In browser (a new " (2)").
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
const { datasets, dataset, runtime, steps, toasts, ui, openPending, CLOSE_TEXT, OPEN_TITLE } = await import(pathToFileURL(join(out, 'state.js')).href);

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

// ---------- Close: a clean dataset closes at once ----------
const bladder = datasets.current;
eq(datasets.editOf(bladder), '', 'bladder is clean');
calls.length = 0;
await datasets.close(bladder.id);
eq([datasets.dialog, steps.job.phase, datasets.currentId, calls.includes('snapshot.save'), calls.includes('dataset.close'), lastToast()], [null, 'idle', null, false, true, 'Closed bladder'], 'clean close: at once, no dialog, no job, Python freed');

// ---------- the No-dataset state ----------
eq([datasets.none, datasets.loader, dataset.summary, dataset.pending, ui.section, ui.viewOnly, steps.list.length], [true, true, null, null, 'analyze', false, 0], 'No dataset: nothing open, the loader shows, stores reset');
eq([datasets.loaderOpen, datasets.backLink], [false, null], 'no Back link without Open dataset…');
datasets.loaderOpen = true; // a leftover flag in the No-dataset state shows no Back link either
eq(datasets.backLink, null, 'No dataset: no Back link even with loaderOpen set');
datasets.loaderOpen = false;
// a row loads it: job "Loading dataset", toast "Loaded <name>"
const pbmc2 = datasets.list.find((d) => d.name === 'pbmc (2)');
datasets.pick(pbmc2.id);
await until(() => !steps.busy && datasets.currentId === pbmc2.id, 'load from none');
eq([lastToast(), datasets.none], ['Loaded pbmc (2)', false], 'a row loads from No dataset');
pbmc2.baseHist = doneHist();
eq(datasets.editOf(pbmc2), '', 'pbmc (2) is clean now');
await datasets.close(pbmc2.id);
eq(datasets.none, true, 'No dataset again');
// Open from No dataset: the loader's size check, one job
await openFromLoader('http://example.test/liver.h5ad');
eq([datasets.current?.name, lastToast(), datasets.none], ['liver', 'Opened liver', false], 'Open from No dataset');

// ---------- Close: a modified dataset asks ----------
const liver = datasets.current;
liver.baseHist = -1;
await datasets.close(liver.id);
eq(datasets.dialog, { kind: 'close', id: liver.id, storage: true }, 'modified: the dialog, browser storage available');
eq(CLOSE_TEXT.title('liver'), 'Close liver?', 'dialog title');
datasets.closeDialog();
eq([datasets.currentId === liver.id, datasets.none], [true, false], 'Cancel: nothing changes');
// Keep in browser: the job "Closing dataset", then none; the row is In browser and stays Modified
calls.length = 0;
await datasets.close(liver.id);
const k = datasets.keepClosed(liver.id);
eq([steps.job.dataset?.title, steps.job.lastLine], [CLOSE_TEXT.job, 'Saving liver to browser storage'], 'Keep in browser: the job Closing dataset');
await k;
eq([datasets.none, liver.copy != null, liver.edit, lastToast(), steps.job.phase, calls.includes('snapshot.save')], [true, true, 'Modified', 'Closed liver', 'idle', true], 'Keep in browser: written, closed, In browser · Modified');
// reload it from its copy, modify, Discard changes: no job, the older copy is cleared too, the row turns Not loaded
datasets.pick(liver.id);
await until(() => datasets.currentId === liver.id && !steps.busy, 'liver from its copy');
liver.baseHist = -1;
calls.length = 0;
await datasets.close(liver.id);
await datasets.discard(liver.id);
eq([datasets.none, liver.copy, liver.edit, liver.source != null, names().includes('liver'), lastToast()], [true, null, '', true, true, 'Closed liver · changes discarded'], 'Discard (sourced): Not loaded, copy cleared, toast');
eq([calls.includes('snapshot.save'), calls.includes('snapshot.delete'), steps.job.phase], [false, true, 'idle'], 'Discard: no save, no job, the copy deleted');

// Reopening the file of a Not loaded entry (no browser copy) loads into that entry: same row, same name, History from the source
const namesBefore = names();
await openFromLoader('http://example.test/liver.h5ad');
const liver1 = datasets.current;
eq([liver1.id, names(), lastToast(), datasets.none], [liver.id, namesBefore, 'Opened liver', false], 'reopen after Discard: the same entry, no (2)');
eq([liver1.baseHist, liver1.copy, liver1.edit, doneHist()], [liver1.baseHist, null, '', liver1.baseHist], 'reopen: a fresh History from the source, clean');
// with a copy in the browser (kept, Modified) the same file gets a new entry
liver1.baseHist = -1;
await datasets.close(liver1.id);
await datasets.keepClosed(liver1.id);
eq([liver1.copy != null, liver1.edit], [true, 'Modified'], 'liver kept in browser, Modified');
eq(datasets.reusableFor({ kind: 'url', url: 'http://example.test/liver.h5ad' }), null, 'a browser copy is never replaced');
await openFromLoader('http://example.test/liver.h5ad');
eq([datasets.current.name, names(), liver1.copy != null, liver1.edit], ['liver (2)', [...namesBefore, 'liver (2)'], true, 'Modified'], 'reopen with a browser copy: a new entry liver (2), the copy stays');
// a clean current dataset opened again stays a new entry too (it is loaded, not Not loaded)
await openFromLoader('http://example.test/liver.h5ad');
eq([datasets.current.name, names().length], ['liver (3)', namesBefore.length + 2], 'the current dataset opened again: another entry');
await datasets.close(datasets.currentId);
const l3 = datasets.list.find((d) => d.name === 'liver (3)');
const l2 = datasets.list.find((d) => d.name === 'liver (2)');
datasets.list = datasets.list.filter((d) => d !== l3 && d !== l2);

// ---------- Discard of a merged dataset removes it ----------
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
await datasets.close(merged.id);
eq(datasets.dialog?.kind, 'close', 'merged: the dialog (the no-source line shows for a record without a source)');
calls.length = 0;
await datasets.discard(merged.id);
eq([names().length, names().includes('merged'), datasets.none, lastToast(), calls.includes('snapshot.save')], [before - 1, false, true, 'Closed merged · changes discarded', false], 'Discard (merged): removed from the list, no Undo, nothing saved');
eq(toasts.msgs[toasts.msgs.length - 1].act ?? null, null, 'no Undo on the toast');

// ---------- No browser storage ----------
datasets.pick(pbmc2.id);
await until(() => datasets.currentId === pbmc2.id && !steps.busy, 'pbmc (2) once more');
datasets.current.baseHist = -1;
storage = false;
await datasets.close(pbmc2.id);
eq(datasets.dialog, { kind: 'close', id: pbmc2.id, storage: false }, 'no browser storage: the dialog says so (Export… replaces Keep in browser)');
await datasets.keepClosed(pbmc2.id); // not offered, but must not lose the dataset
eq([datasets.currentId === pbmc2.id, steps.job.phase, toasts.msgs[toasts.msgs.length - 1].kind], [true, 'idle', 'error'], 'saving without storage fails: still open');
await datasets.discard(pbmc2.id);
eq(datasets.none, true, 'Discard works without storage');
storage = true;

// ---------- Close of the only dataset lands on No dataset ----------
datasets.list = datasets.list.slice(0, 1);
datasets.pick(datasets.list[0].id);
eq(datasets.dialog?.kind, 'load', 'a Not loaded row asks first, from No dataset too');
datasets.confirmLoad();
await until(() => !steps.busy && datasets.current, 'last dataset');
eq(datasets.removeBlock(), 'Only dataset', 'one dataset left');
await datasets.close(datasets.currentId);
eq([datasets.none, datasets.loader, datasets.list.length], [true, true, 1], 'closing the only dataset: No dataset, the record stays');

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
  // the size check's Expression data section showed: its choice replaces the toast
  datasets.add();
  await dataset.prepare({ kind: 'url', url: 'http://example.test/nox.h5ad' });
  eq(!!dataset.pending.expression, true, 'a file with no X: the size check has the Expression data section');
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, 'open a file with no X');
  eq(warnings().length, before, 'a file with no X, chosen in the size check: no warning toast');
  eq(dataset.summary.expression?.open?.text, 'X ← logcounts · counts rebuilt (6,505 exact)', 'the choice is recorded');
  // no choice sent (an app without the section): the backend picks and warns
  datasets.add();
  await dataset.prepare({ kind: 'url', url: 'http://example.test/nox2.h5ad' });
  dataset.pending.expression = null;
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, 'open a file with no X, no choice');
  eq(warnings().slice(before), ['No X in the file · using layer logcounts as X · steps that need counts may be off'], 'no choice sent: one warning toast');
  eq([dataset.summary.open_warnings?.length, dataset.summary.expression?.auto], [1, true], 'the summary carries it');
}

console.log(`ok · ${n} checks on Open dataset…, No dataset and Close (mock backend)`);
process.exit(0);
