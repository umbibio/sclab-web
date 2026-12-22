// The Datasets page's "In this browser" section and the datasets whose data is gone (docs/contracts/browser-storage.md;
// designer's strings), with the mock backend, rendered to HTML (SSR) between store calls:
//   1. empty, a read error with Retry; rows (name, shape, size, saved, "In this session"), unnamed copies; the usage line
//      with "Keep them" (granted, refused) and "kept by the browser", in Settings → Storage too;
//   2. Delete (the ask, a session dataset losing its copy) and Download .h5ad, Open of a copy no session dataset uses;
//   3. a lost browser copy: detected on the page's check and on Open and Load; the tag, the status line, "Open source
//      again" / "Open…";
//   4. a picked file gone: the tag, "Locate file…" (the same contents linked, another one asks "Use it");
//   5. Merge: a gone copy or file stops it before anything is read, with the same way out.
//
//   node scripts/test-browser-copies-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'browser-copies-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.59') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/browser-copies-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {}, set download(v) {}, set href(v) {} }), body: { appendChild() {} } };
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};
let persisted = false;
let grant = false;
Object.defineProperty(globalThis.navigator, 'storage', { value: { persisted: async () => persisted, persist: async () => (persisted = grant) }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, copyId, datasetsPage: dp, browserCopies: bc, savedText, runtime, steps, toasts, openPending } = U;
const { DatasetDialog, MergeDialog, DatasetsPage, BrowserCopies, StorageSection, sizeText } = U;
/** the mock's sizes: a copy is 0.4 GiB, the quota 8 GiB */
const size = (copies) => sizeText(copies * 0.4 * 2 ** 30).replace(/\u00a0/g, ' ');
const usage = () => `2 datasets · ${size(2)} of ${size(20)}`;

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
const order = (t, words, what) => {
  let at = -1;
  for (const w of words) {
    const i = t.indexOf(w, at + 1);
    ok(i > at, `${what}: "${w}" after the one before`);
    at = i;
  }
};
const msg = () => toasts.msgs.at(-1);
const lastToast = () => msg()?.text.replace(/\u00a0/g, ' ');
const section = (name) => console.log(`ok ${name}`);
const rec = (name) => datasets.list.find((d) => d.name === name);
const idle = () => !steps.busy && !dataset.pending;
const calls = [];
async function opened(source, name) {
  await dataset.prepare(source);
  await openPending(null);
  await until(() => idle() && datasets.current?.name === name, `open ${name}`);
}
const open = (name) => opened({ kind: 'url', url: `http://example.test/${name}.h5ad` }, name);
const unsave = (r) => (r.id === datasets.currentId ? (r.baseHist = -1) : (r.edit = 'Modified'));
const copyGone = (r) => runtime.backend.dsSnaps.delete(copyId(r));
/** a picked file, readable until `gone` */
function picked(name, body) {
  const f = new File([body], name, { lastModified: 1 });
  f.gone = false;
  f.slice = (...a) => (f.gone ? { arrayBuffer: () => Promise.reject(Object.assign(new Error('unreadable'), { name: 'NotReadableError' })) } : Blob.prototype.slice.apply(f, a));
  return f;
}
const rowOf = (h, id) => h.slice(h.indexOf(`data-bc-row="${id}"`), h.indexOf('</tr>', h.indexOf(`data-bc-row="${id}"`)));
const sessionRow = (h, id) => h.slice(h.indexOf(`data-ds-row="${id}"`), h.indexOf('</tr>', h.indexOf(`data-ds-row="${id}"`)));
const panel = (h) => h.slice(h.indexOf('data-ds-details'), h.indexOf('data-ds-info'));

await runtime.boot();
const realCall = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = (method, params, opts) => (calls.push([method, params]), realCall(method, params, opts));
const called = (m) => calls.filter(([x]) => x === m).map(([, p]) => p);

// ================================================================ 1. the section
{
  await bc.refresh();
  let t = text(html(BrowserCopies));
  has(t, 'In this browser', 'the heading');
  has(t, 'No datasets stored in this browser', 'empty');
  has(t, '0 datasets · ', 'the usage line');
  has(text(html(DatasetsPage)), 'No datasets stored in this browser', 'with no session dataset the section still shows');

  const read = bc.read;
  bc.read = () => Promise.reject(new Error('boom'));
  await bc.refresh();
  t = text(html(BrowserCopies));
  has(t, "Can't read browser storage · boom", 'the read error');
  has(t, 'Retry', 'Retry');
  bc.read = read;

  // a copy an earlier page left, without a record
  await open('pbmc');
  await runtime.backend.call('snapshot.save', { id: 'ds-old', dir: 'datasets' });
  unsave(rec('pbmc'));
  await open('bladder');
  eq(called('snapshot.delete'), [], 'opening a dataset deletes no stored copy');
  const P = rec('pbmc');
  ok(/^ds-[a-z0-9]+-d\d+$/.test(copyId(P)), `a page's copy ids are its own: ${copyId(P)}`);
  eq(called('snapshot.save').at(-1).meta, { name: 'pbmc', n_obs: datasets.shapeOf(P)[0], n_vars: datasets.shapeOf(P)[1], source: { kind: 'url', label: 'pbmc.h5ad' } }, "the copy's record");
  eq(store.get('sclab.persistAskedOnSave'), '1', 'persistent storage asked after the first save');

  await bc.refresh();
  let h = html(BrowserCopies);
  order(text(h), ['In this browser', usage(), 'the browser may clear these when space runs low', 'Keep them', 'Name', 'Cells × genes', 'Size', 'Saved', 'Status'], 'heading, usage, columns');
  const row = text(rowOf(h, copyId(P)));
  order(row, ['pbmc', ' × ', size(1), 'In this session', 'Open'], 'a recorded copy, used by a session dataset');
  ok(/[A-Z][a-z]{2} \d{1,2}, \d\d:\d\d/.test(row), `saved "Dec 20, 14:02": ${row}`);
  eq(savedText('2026-12-20T14:02:00'), 'Dec 20, 14:02', 'the saved format');
  const old = text(rowOf(h, 'ds-old'));
  order(old, ['Unnamed dataset', '—', size(1), 'Open'], 'a copy without a record');
  hasnt(old, 'In this session', 'no session dataset uses it');

  await bc.keep();
  eq(lastToast(), "The browser didn't allow it · download the copies you need", 'refused');
  grant = true;
  await bc.keep();
  eq(lastToast(), 'The browser will keep these', 'granted');
  h = html(BrowserCopies);
  has(text(h), ' · kept by the browser', 'persistent');
  has(h, `title="The browser won't clear these on its own"`, 'its tooltip');
  hasnt(text(h), 'Keep them', 'no link then');
  has(text(html(StorageSection)), `${usage()} · kept by the browser`, 'the same line in Settings → Storage');
  section('the section');
}

// ================================================================ 2. Open, Download, Delete
{
  // the session dataset's row: Open switches to it
  const P = rec('pbmc');
  bc.openCopy(bc.copies.find((c) => c.id === copyId(P)));
  await until(() => idle() && datasets.currentId === P.id, 'switched to pbmc');

  calls.length = 0;
  const before = datasets.list.length;
  bc.openCopy(bc.copies.find((c) => c.id === 'ds-old'));
  await until(() => idle() && lastToast()?.startsWith('Opened dataset'), 'the unknown copy opened');
  const O = datasets.current;
  eq([lastToast(), datasets.list.length, O.source, copyId(O)], ['Opened dataset from this browser', before + 1, null, 'ds-old'], 'a new session dataset on that copy');
  eq(called('snapshot.restore').map((p) => p.id), ['ds-old'], 'read from the copy');
  eq(called('snapshot.annotate').at(-1).meta.name, 'dataset', 'the copy gets its name');
  await bc.refresh();
  has(text(rowOf(html(BrowserCopies), 'ds-old')), 'dataset', 'named now');
  has(text(rowOf(html(BrowserCopies), 'ds-old')), 'In this session', 'in this session');

  calls.length = 0;
  await bc.download(bc.copies.find((c) => c.id === copyId(P)));
  eq(called('snapshot.export').map((p) => p.id), [copyId(P)], 'Download .h5ad: the stored copy');
  eq(lastToast(), 'Export ready: pbmc.h5ad', 'exported');

  // Delete: a session dataset uses it
  const c = bc.copies.find((x) => x.id === copyId(P));
  bc.askDelete(c);
  eq([datasets.askView.title, datasets.askView.line.replace(/\u00a0/g, ' ')], ['Delete the browser copy of pbmc?', `${size(1)} freed · pbmc in this session loses its copy`], 'the ask');
  order(text(html(DatasetDialog)), ['Delete the browser copy of pbmc?', 'Cancel', 'Delete'], 'Cancel / Delete');
  datasets.closeDialog();
  eq(runtime.backend.dsSnaps.has(c.id), true, 'Cancel keeps it');
  bc.askDelete(c);
  await datasets.deleteStored();
  eq([lastToast(), runtime.backend.dsSnaps.has(c.id), datasets.stateOf(P)], [`Deleted browser copy · ${size(1)} freed`, false, 'copy-lost'], 'deleted; the session dataset lost it');
  section('Open, Download, Delete');
}

// ================================================================ 3. a lost copy
{
  const P = rec('pbmc');
  let h = html(DatasetsPage);
  has(sessionRow(h, P.id), 'data-ds-gone="">Browser copy lost<', 'the amber tag in the Saved column');
  dp.select(P.id);
  h = html(DatasetsPage);
  has(text(panel(h)), 'Browser copy lost · open the source again', 'the status line');
  has(panel(h), 'data-ds-primary="">Open source again<', 'the action');
  calls.length = 0;
  dp.act(P, 'Load and open'); // the row's Open / Load does the same
  await until(() => idle() && datasets.currentId === P.id, 'loaded from its source');
  eq([called('dataset.stage').length, called('snapshot.restore').length, datasets.stateOf(P)], [1, 0, 'ok'], 'from the source, not the copy');

  // not noticed yet: Open checks first, nothing is switched
  unsave(P);
  await open('kidney');
  copyGone(P);
  const K = datasets.current;
  calls.length = 0;
  datasets.pick(P.id);
  await until(() => msg()?.text.startsWith("Can't load pbmc"), 'the load error');
  eq([lastToast(), msg().act.label, datasets.currentId, called('snapshot.restore').length], ["Can't load pbmc · its browser copy is gone", 'Open source again', K.id, 0], 'typed, with its way out');
  msg().act.run();
  await until(() => idle() && datasets.currentId === P.id, 'Open source again');

  // Load that reads the copy and fails (switchTo): the same error, back to the dataset left
  unsave(P);
  await datasets.switchTo(K.id, true);
  copyGone(P);
  await datasets.switchTo(P.id, false);
  eq([lastToast(), msg().act.label, datasets.currentId], ["Can't load pbmc · its browser copy is gone", 'Open source again', K.id], 'a failed load: typed, back on kidney');

  // the page's check; a dataset without a source: "Open…"
  const O = rec('dataset');
  unsave(rec('bladder'));
  await datasets.switchTo(rec('bladder').id, false);
  copyGone(O);
  await datasets.checkBacking();
  eq(datasets.stateOf(O), 'copy-lost', 'the check finds it');
  dp.select(O.id);
  h = html(DatasetsPage);
  has(panel(h), 'data-ds-primary="">Open…<', 'no source: Open…');
  has(text(panel(h)), 'Browser copy lost · open the source again', 'the same status line');
  await datasets.doRemove([O.id]);
  section('a lost copy');
}

// ================================================================ 4. a picked file gone
const file = picked('local.h5ad', 'synthetic contents');
let L;
{
  await opened({ kind: 'file', file }, 'local');
  L = datasets.current;
  await until(() => L.fp, 'its fingerprint, taken while readable');
  await datasets.switchTo(rec('bladder').id, true);
  file.gone = true;
  await datasets.checkBacking();
  let h = html(DatasetsPage);
  has(sessionRow(h, L.id), 'data-ds-gone="">Source file not found<', 'the tag');
  dp.select(L.id);
  h = html(DatasetsPage);
  has(text(panel(h)), 'Source file not found · locate it', 'the status line');
  has(panel(h), 'data-ds-primary="">Locate file…<', 'the action');
  datasets.pick(L.id);
  await until(() => msg()?.text.startsWith("Can't load local"), 'Open: the load error');
  eq([lastToast(), msg().act.label], ["Can't load local · source file not found", 'Locate file…'], 'typed, with Locate file…');

  // the same contents: linked
  const same = picked('moved.h5ad', 'synthetic contents');
  datasets.pickFile = async () => same;
  await datasets.locate(L.id);
  eq([lastToast(), datasets.dialog, datasets.stateOf(L), L.source.file.name], ['Linked moved.h5ad', null, 'ok', 'moved.h5ad'], 'relinked');
  await until(() => L.fp, 'fingerprinted again');

  // other contents: asks
  same.gone = true;
  await datasets.checkBacking();
  const other = picked('other.h5ad', 'other contents!');
  datasets.pickFile = async () => other;
  await datasets.locate(L.id);
  eq([datasets.askView.title, datasets.askView.line], ['This file differs from the original', 'use it anyway?'], 'the ask');
  order(text(html(DatasetDialog)), ['Cancel', 'Use it'], 'Cancel / Use it');
  datasets.closeDialog();
  eq([datasets.stateOf(L), L.source.file.name], ['source-missing', 'moved.h5ad'], 'Cancel changes nothing');
  await datasets.locate(L.id);
  datasets.useDiffering();
  eq([lastToast(), datasets.stateOf(L), L.source.file.name], ['Linked other.h5ad', 'ok', 'other.h5ad'], 'Use it');
  section('a picked file gone');
}

// ================================================================ 5. Merge
{
  const P = rec('pbmc');
  const K = rec('kidney');
  const B = datasets.current;
  await datasets.switchTo(P.id, true);
  unsave(P);
  await datasets.switchTo(B.id, false);
  P.bytes = K.bytes = L.bytes = B.bytes = 0.1e9;
  runtime.backend.dsSnaps.get(copyId(P)) || eq(false, true, 'pbmc stored');
  copyGone(P);
  datasets.openMerge([K.id, P.id]);
  calls.length = 0;
  await datasets.previewMerge();
  eq([datasets.merge.error, datasets.mergeFix.label], ["Can't merge · pbmc's browser copy is gone", 'Open source again'], 'the merge error and its way out');
  eq([called('merge.stage').length, called('merge.preview').length, datasets.canCreate], [0, 0, false], 'the merge does not start: nothing read');
  has(text(html(MergeDialog)), 'Open source again', 'the button in the dialog');
  eq([Object.keys(datasets.merge.sel).sort(), datasets.currentId], [[K.id, P.id].sort(), B.id], 'the inputs and the current dataset as they were');
  datasets.mergeFix.run();
  await until(() => datasets.mergeShown?.preview && !datasets.merge.busy, 'previewed from the source');
  eq(called('merge.stage').map((p) => !!p.source), [true, true], 'both read from their sources');
  datasets.closeMerge();

  L.source.file.gone = true;
  datasets.openMerge([L.id, K.id]);
  calls.length = 0;
  await datasets.previewMerge();
  eq([datasets.merge.error, datasets.mergeFix.label, called('merge.stage').length], ["Can't merge · local's source file isn't found", 'Locate file…', 0], 'a missing file');
  const again = picked('other.h5ad', 'other contents!');
  datasets.pickFile = async () => again;
  datasets.mergeFix.run();
  await until(() => datasets.mergeShown?.preview && !datasets.merge.busy, 'located, previewed');
  eq(lastToast(), 'Linked other.h5ad', 'linked first');
  datasets.closeMerge();
  section('Merge');
}

console.log(`\n${n} checks passed`);
process.exit(0);
