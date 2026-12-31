// The Open page's This computer tab (spec open-folders.md; state/localFolders.svelte.ts, ui/picker/FoldersSource.svelte)
// in node: the app's state on the mock backend, the components rendered on the server (svelte/server), and an in-memory
// File System Access stand-in (src/lib/dev/fakeFolders.ts: synthetic names and bytes only; nothing here touches the real
// file system). Each page load is a fresh import of the bundle (the same localStorage, the same folder store).
// Checks:
//   - tabs: the browser "This computer · Single dataset · URL · S3", a kernel "Server files · This computer · Single
//     dataset · URL · S3"; first visit with a folder picker: This computer, its empty state; the tab kept per backend;
//   - Add folder…, × (Remove from list) with its Undo toast, Not connected → Allow access (asked only then), declined,
//     Folder not found → Choose folder…;
//   - browsing: breadcrumbs, a path gone (the nearest parent and the amber line), Name / Size / Modified sort, Datasets
//     only, greyed rows (parts of a set, other files, .gz with its tip), Zarr and 10x mtx rows, the 50,000 cap;
//   - the storage folder: adding it (or a folder in it) refused; inside an added folder its row is off, tagged;
//   - a row click selects into Selected data, a row's Open opens at once; a 10x mtx set that needs roles: Selected data;
//   - a kernel: a file's Open goes up as Single dataset's file; Zarr and 10x mtx rows listed, off;
//   - Firefox / Safari (no folder picker): the tab off with its two lines; Single dataset first;
//   - the local reference: kept on the entry and the session (never exported), after a reload Open source again reads
//     it again (asking for access in that click when needed), Start over is on, a removed folder falls back;
//   - folder content is untrusted: "..", "/" and over-long names skipped, control and direction characters not shown,
//     references and kept views checked when read back.
//
//   node scripts/test-open-folders.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'open-folders-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/open-folders.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

// ---------------------------------------------------------------- what the modules expect from a browser
const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: ORIGIN, href: `${ORIGIN}/?backend=mock` };
const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
globalThis.sessionStorage = (() => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
})();
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};
// this origin's storage (OPFS) for browser copies: in memory
const nf = () => Object.assign(new Error('A requested file or directory could not be found'), { name: 'NotFoundError' });
const opfsDir = (name) => {
  const m = new Map();
  return {
    kind: 'directory',
    name,
    async getDirectoryHandle(n, o = {}) {
      if (!m.has(n)) {
        if (!o.create) throw nf();
        m.set(n, opfsDir(n));
      }
      return m.get(n);
    },
    async getFileHandle(n, o = {}) {
      if (!m.has(n)) {
        if (!o.create) throw nf();
        m.set(n, { kind: 'file', name: n, data: new Uint8Array(), async getFile() { return new File([this.data], n); } });
      }
      return m.get(n);
    },
    async removeEntry(n) {
      if (!m.delete(n)) throw nf();
    },
    async *entries() {
      yield* m.entries();
    },
  };
};
const opfs = opfsDir('');
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true, storage: { getDirectory: async () => opfs, persisted: async () => true, persist: async () => true, estimate: async () => ({}) } }, configurable: true });

// the folder picker (showDirectoryPicker's stand-in): the trees queued here, in turn; none: the user closed it
const picks = [];
const usePicker = (on) => {
  if (on) globalThis.__sclabPickFolder = async () => (picks.length ? picks.shift() : Promise.reject(Object.assign(new Error('closed'), { name: 'AbortError' })));
  else delete globalThis.__sclabPickFolder;
};

let loads = 0;
const page = () => import(`${pathToFileURL(join(out, 'ui.js')).href}?load=${++loads}`);

// ---------------------------------------------------------------- checks
let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const has = (h, s, what) => ok(h.includes(s), `${what} (has ${JSON.stringify(s)})`);
const hasNot = (h, s, what) => ok(!h.includes(s), `${what} (no ${JSON.stringify(s)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (P, cond, what, ms = 20000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await sleep(10);
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(P.toasts.msgs.slice(-3).map((m) => m.text))} · err ${P.dataset.error?.message ?? ''}`);
};
const section = (s) => console.log(`ok ${s}`);
const html = (P, C, props = {}) => P.render(C, { props }).body;
const text = (h) => h.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const tabsOf = (h) => [...h.matchAll(/<button[^>]*role="tab"[^>]*id="tab-(\w+)"[^>]*aria-selected="(\w+)"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => [m[1], m[2] === 'true', text(m[3])]);
const lastToast = (P) => P.toasts.msgs[P.toasts.msgs.length - 1];
const h5 = (size) => {
  const b = new Uint8Array(size);
  b.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]);
  return b;
};
const ZARR = { 'zarr.json': '{"zarr_format":3,"node_type":"group","consolidated_metadata":{"metadata":{},"kind":"inline"}}', X: { 'zarr.json': '{}', c: { 0: 64 } } };

/** lab-data: every kind of row (synthetic) */
function lab(P, rootPerm) {
  const d = P.fakeTree(
    'lab-data',
    {
      'pbmc-3k.h5ad': h5(4_000),
      'pbmc-10k.h5ad': h5(9_000),
      'filtered_feature_bc_matrix.h5': h5(6_000),
      'atlas.zarr': ZARR,
      'lung-store': ZARR,
      'sample-a': { 'matrix.mtx.gz': 900, 'features.tsv.gz': 120, 'barcodes.tsv.gz': 80 },
      'sample-b': { 'counts.mtx': 900, 'barcodes.tsv': 80 },
      geo: { 'GSM1_matrix.mtx.gz': 900, 'GSM1_features.tsv.gz': 120, 'GSM1_barcodes.tsv.gz': 80, 'GSM2_matrix.mtx.gz': 700, 'GSM2_features.tsv.gz': 110, 'GSM2_barcodes.tsv.gz': 70 },
      runs: { 'run-10.h5ad': h5(300), 'run-2.h5ad': h5(200), 'run-1.h5ad': h5(100), deep: { 'x.h5ad': h5(50) } },
      sclab: { 'sclab-storage.json': '{"v":1}', datasets: { 'ds-a.h5ad': h5(10) } },
      'pbmc.h5ad.gz': 300,
      'README.txt': 'synthetic',
      'matrix.mtx.gz': 500,
      'features.tsv.gz': 50,
      'barcodes.tsv.gz': 40,
      '.hidden': 'x',
      'Thumbs.db': 'x',
    },
    rootPerm,
  );
  // dates for the Modified sort: newest pbmc-3k
  d.kids.get('pbmc-3k.h5ad').mtime = Date.UTC(2026, 11, 20);
  d.kids.get('pbmc-10k.h5ad').mtime = Date.UTC(2026, 10, 1);
  d.kids.get('filtered_feature_bc_matrix.h5').mtime = Date.UTC(2026, 11, 5);
  return d;
}
const byName = (rows) => Object.fromEntries(rows.map((r) => [r.name, r]));

// ================================================================ 1. the browser, first visit: This computer, empty
usePicker(true);
const store = { map: new Map() };
const folderStore = {
  all: async () => [...store.map.values()],
  put: async (f) => void store.map.set(f.id, { ...f }),
  del: async (id) => void store.map.delete(id),
};
let A = await page();
{
  const P = A;
  P.localFolders.store = folderStore;
  await P.runtime.boot();
  await P.localFolders.init();
  eq([P.browserTab(), P.picker.tab], ['folders', 'folders'], 'first visit with a folder picker: This computer');
  const h = html(P, P.Picker);
  eq(tabsOf(h), [['folders', true, 'This computer'], ['local', false, 'Single dataset'], ['url', false, 'URL'], ['s3', false, 'S3']], 'browser tabs: This computer · Single dataset · URL · S3');
  hasNot(h, 'Local file', 'the old tab name is gone');
  const t = text(h);
  has(t, 'No folders yet', 'empty state');
  has(t, 'Add a folder to browse its datasets · not uploaded', 'empty state line');
  has(t, 'Add folder…', 'empty state: Add folder…');
  section('tabs · browser · first visit: This computer, empty');

  // ================================================================ 2. Add folder…, the listing
  const L = P.localFolders;
  const tree = lab(P);
  picks.push(tree);
  ok(await L.add(), 'Add folder…: added');
  eq([L.list.length, L.list[0].name, L.list[0].access, L.view?.name, L.status], [1, 'lab-data', 'granted', 'lab-data', 'listed'], 'the folder listed at once');
  ok(P.folderLib.isFolderId(L.list[0].id) && store.map.has(L.list[0].id), 'kept (IndexedDB stand-in) under a folder id');
  const names = L.entries.map((e) => e.name).sort();
  ok(!names.includes('.hidden') && !names.includes('Thumbs.db'), 'hidden names not listed');
  await L.readMeta(L.all);
  let rows = byName(L.all);
  const kind = (r) => [r.type, r.badge, r.greyed, r.opens, r.browse, r.enters];
  eq(kind(rows['pbmc-3k.h5ad']), ['h5ad', '.h5ad', false, true, false, false], 'an .h5ad: opens');
  eq(kind(rows['filtered_feature_bc_matrix.h5']), ['h5', '10x h5', false, true, false, false], 'a 10x .h5: opens');
  eq(kind(rows['atlas.zarr']), ['zarr', 'Zarr · view only', false, true, true, false], 'a .zarr folder: Zarr, Open and Browse');
  eq(kind(rows['lung-store']), ['zarr', 'Zarr · view only', false, true, true, false], 'a Zarr store by its marker');
  eq(kind(rows['sample-a']), ['mtx', '10x mtx', false, true, true, false], 'a 10x mtx folder');
  eq(kind(rows['sample-b']), ['mtx', 'Maybe 10x mtx', false, true, true, false], 'a folder missing a role: Maybe 10x mtx');
  eq(kind(rows.geo), ['sets', '10x mtx · 2 sets', false, false, true, true], 'a folder of two prefixed sets: entered, and Browse');
  eq(kind(rows.runs).slice(4), [false, true], 'a plain folder: the row click only (no Browse)');
  eq(kind(rows.runs), ['dir', '', false, false, false, true], 'a plain folder: entered');
  eq(kind(rows['matrix.mtx.gz']), ['matrix', '10x mtx', false, true, false, false], "a set's matrix file: its row");
  eq([rows['features.tsv.gz'].greyed, rows['barcodes.tsv.gz'].greyed], [true, true], "a set's other files: greyed");
  eq([rows['pbmc.h5ad.gz'].greyed, rows['pbmc.h5ad.gz'].tip], [true, 'Gzip files not supported'], '.h5ad.gz: greyed, its tip');
  eq(rows['README.txt'].greyed, true, 'other files: greyed');
  eq(rows['matrix.mtx.gz'].size, 590, "a matrix row's size: its set's files");
  eq(rows['sample-a'].size, 1100, "a 10x mtx folder's size");

  let f = html(P, P.FoldersSource);
  const ft = text(f);
  has(ft, 'Folders', 'the caption');
  has(f, 'title="Remove from list"', '× tooltip');
  has(f, 'aria-label="Remove lab-data from list"', '× name');
  has(ft, 'Files on this computer', 'the bar');
  has(ft, 'Datasets only', 'Datasets only');
  has(f, 'role="grid"', 'one grid');
  has(f, 'tabindex="0"', 'one tab stop');
  has(f, 'aria-activedescendant="frow-0"', 'the row focus');
  has(f, 'aria-label="Open pbmc-3k.h5ad"', 'a row: Open');
  has(f, 'aria-label="Browse atlas.zarr"', 'Zarr: Browse');
  has(f, 'aria-label="Browse geo"', 'a folder of sets: Browse (enter it, pick a set)');
  hasNot(f, 'aria-label="Browse runs"', 'a plain folder: no Browse');
  // the headers: the 16 px column gap (as the rows), Size right-aligned over its numbers
  ok(/<span role="columnheader"[^>]*class="r[ "][^>]*>\s*<button[^>]*class="sortbtn[^"]*"[^>]*>\s*Size/.test(f) || /<span role="columnheader"[^>]*class="[^"]*\br\b[^"]*"[^>]*>(?:(?!<\/span>)[\s\S])*Size/.test(f), 'the Size header: right-aligned');
  has(ft, 'Loaded into browser memory', 'the notice under the table');
  eq([...f.matchAll(/aria-sort="(\w+)"/g)].map((m) => m[1]), ['ascending', 'none', 'none'], 'Name, Size, Modified headers; Name ascending');
  section('Add folder… · listing · row kinds');

  // ---- breadcrumbs, path gone
  await L.go(['runs']);
  eq(L.crumbs.map((c) => c.label), ['lab-data', 'runs'], 'crumbs: folder › runs');
  eq(L.rows.map((r) => r.name), ['deep', 'run-1.h5ad', 'run-2.h5ad', 'run-10.h5ad'], 'folders first, natural order');
  await L.go(['runs', 'deep']);
  eq([L.crumbs.map((c) => c.label), L.where], [['lab-data', 'runs', 'deep'], 'lab-data/runs/deep/'], 'a level deeper');
  await L.up();
  eq(L.path, ['runs'], 'Backspace: up one');
  await L.go(['runs', 'deep']);
  tree.kids.get('runs').kids.delete('deep');
  await L.refresh();
  eq([L.path, L.pathNote], [['runs'], "runs/deep isn't found · showing runs"], 'a path gone: its nearest parent, the amber line');
  await L.go([]);
  eq(L.pathNote, '', 'the line goes with the next move');
  section('breadcrumbs · up · path gone');

  // ---- sort
  const files = () => L.rows.filter((r) => r.kind === 'file' && r.type === 'h5ad').map((r) => r.name);
  await L.sortBy('size');
  eq([L.sort, files()], [{ key: 'size', dir: 'asc' }, ['pbmc-3k.h5ad', 'pbmc-10k.h5ad']], 'Size ascending');
  await L.sortBy('size');
  eq([L.sort.dir, files()], ['desc', ['pbmc-10k.h5ad', 'pbmc-3k.h5ad']], 'Size again: descending');
  await L.sortBy('modified', 'desc');
  eq(L.rows.filter((r) => r.type === 'h5ad' || r.type === 'h5').map((r) => r.name), ['pbmc-3k.h5ad', 'filtered_feature_bc_matrix.h5', 'pbmc-10k.h5ad'], 'Modified, newest first');
  eq(L.rows[0].kind, 'dir', 'folders stay first');
  f = html(P, P.FoldersSource);
  eq([...f.matchAll(/aria-sort="(\w+)"/g)].map((m) => m[1]), ['none', 'none', 'descending'], 'aria-sort on Modified');
  await L.sortBy('name', 'asc');
  section('sort · Name · Size · Modified');

  // ---- Datasets only, filter
  L.setOnly(true);
  rows = L.rows;
  ok(rows.every((r) => !r.greyed), 'Datasets only: no greyed row');
  ok(rows.some((r) => r.name === 'runs') && rows.some((r) => r.name === 'pbmc-3k.h5ad') && !rows.some((r) => r.name === 'README.txt'), 'folders and datasets kept');
  has(L.count, `of ${L.loaded} items`, 'the count: shown of all');
  L.setOnly(false);
  L.q = 'pbmc';
  eq(L.rows.map((r) => r.name), ['pbmc-3k.h5ad', 'pbmc-10k.h5ad', 'pbmc.h5ad.gz'], 'the filter');
  L.q = 'zzz';
  has(text(html(P, P.FoldersSource)), 'No matches in this folder', 'no match');
  L.q = '';
  section('Datasets only · filter');

  // ---- the storage folder: refused, its row off and tagged
  const sclab = tree.kids.get('sclab');
  P.storagePlace.saved = { picked: tree, dir: sclab, name: 'lab-data', key: 'k1', active: 'folder' };
  picks.push(sclab);
  eq(await L.add(), false, 'adding the storage folder: refused');
  eq(lastToast(P).text, 'sclab is the storage folder · its datasets are on the Datasets page', 'refused: its toast');
  picks.push(sclab.kids.get('datasets'));
  eq(await L.add(), false, 'a folder in the storage folder: refused');
  eq(L.list.length, 1, 'not in the list');
  await L.go([]);
  await L.readMeta(L.all);
  const st = byName(L.all).sclab;
  eq([st.type, st.tag, st.greyed, st.opens, st.enters, st.tip], ['storage', 'Storage folder', true, false, false, 'Stored datasets are on the Datasets page'], 'inside an added folder: off, tagged Storage folder');
  has(text(html(P, P.FoldersSource)), 'Storage folder', 'its tag shown');
  L.setOnly(true);
  ok(!L.rows.some((r) => r.name === 'sclab'), 'Datasets only drops it');
  L.setOnly(false);
  picks.push(tree);
  eq(await L.add(), true, 'the same folder again: opened');
  eq([L.list.length, lastToast(P).text], [1, 'lab-data is already in the list'], 'already in the list');
  P.storagePlace.saved = null;
  section('storage folder · refused · tagged');

  // ---- a row click selects, a row's Open opens
  await L.readMeta(L.all);
  rows = byName(L.all);
  await L.click(rows['pbmc-3k.h5ad']);
  eq([P.picker.folderSel?.kind, P.picker.folderSel?.name, P.picker.folderSel?.where, P.picker.source?.kind], ['file', 'pbmc-3k.h5ad', 'lab-data/', 'file'], 'row click: selected into Selected data');
  eq(P.picker.source.local, { folder: L.list[0].id, path: ['pbmc-3k.h5ad'], where: 'lab-data/' }, 'its local reference');
  eq([P.dataset.pending, P.dataset.opening], [null, null], 'a click opens nothing');
  ok(L.isSelected(rows['pbmc-3k.h5ad']), 'the row selected');
  has(html(P, P.FoldersSource), 'aria-selected="true"', 'aria-selected on it');
  await L.click(rows['sample-b']);
  eq([P.picker.folderMtx?.det.status, P.picker.folderSel], ['maybe', null], 'a Maybe 10x mtx folder: selected (its roles in Selected data)');
  await L.openRow(rows['sample-b'], P.openSelected);
  eq([P.dataset.pending, P.dataset.opening], [null, null], 'Open on a set that needs roles: Selected data, nothing opens');
  await L.click(rows['atlas.zarr']);
  eq([P.picker.folderSel?.kind, P.picker.source], ['zarr', null], 'a Zarr store: selected (read on Open)');
  await L.go(['geo']);
  const geo = L.all.filter((r) => r.type === 'matrix');
  eq(geo.map((r) => [r.name, r.badge]), [['GSM1_matrix.mtx.gz', '10x mtx'], ['GSM2_matrix.mtx.gz', '10x mtx']], 'two prefixed sets: a row each');
  ok(L.all.filter((r) => r.type === 'part').length === 4, 'their other files greyed');
  await L.click(geo[1]);
  eq([P.picker.folderMtx.name, P.picker.folderMtx.picks, P.picker.source.local], ['GSM2', { matrix: 'GSM2_matrix.mtx.gz', features: 'GSM2_features.tsv.gz', barcodes: 'GSM2_barcodes.tsv.gz' }, { folder: L.list[0].id, path: ['geo'], where: 'lab-data/geo/', roles: { matrix: 'GSM2_matrix.mtx.gz', features: 'GSM2_features.tsv.gz', barcodes: 'GSM2_barcodes.tsv.gz' } }], 'a matrix row: its set by prefix, the roles in its reference');
  await L.go([]);
  await L.readMeta(L.all);
  rows = byName(L.all);
  await L.openRow(rows['pbmc-10k.h5ad'], P.openSelected);
  await until(P, () => P.dataset.pending?.phase === 'check' || P.dataset.error, 'Open: the size check at once');
  eq([P.dataset.pending.staged.name, P.dataset.pending.source?.local?.path], ['pbmc-10k.h5ad', ['pbmc-10k.h5ad']], "a row's Open: that file, at once");
  has(text(html(P, P.SizeCheck)), 'Source lab-data/', "the size check's Source: the folder path (spec §4)");
  f = html(P, P.FoldersSource);
  has(f, 'title="Loading pbmc-10k.h5ad"', 'one load at a time: Open off meanwhile');
  P.dataset.pending = null;
  P.dataset.source = null;
  section('row click selects · Open opens · mtx roles');

  // ---- Remove from list, Undo (a second folder in the list: the view moves to it, Undo brings lab-data back)
  const id = L.list[0].id;
  picks.push(P.fakeTree('run-2', { 'heart.h5ad': h5(64) }));
  await L.add();
  const run2 = L.list[0].id;
  await L.open(id);
  L.remove(id);
  eq([L.list.map((x) => x.name), store.map.has(id), L.view?.name, P.picker.folderSel, P.picker.folderMtx], [['run-2'], false, 'run-2', null, null], 'Remove: gone from the list and the store, its selection too; the next folder in view');
  const tt = lastToast(P);
  eq([tt.text, tt.act?.label], ['Removed lab-data from the list', 'Undo'], 'toast: Removed … · Undo');
  tt.act.run();
  await until(P, () => L.list.length === 2 && store.map.has(id) && L.view?.id === id && L.status === 'listed', 'Undo');
  eq([L.list.map((x) => x.id), L.view?.name, L.focusFolder], [[run2, id], 'lab-data', id], 'Undo: back in its place with its id, in view again, its row to take the focus');
  has(html(P, P.FoldersSource), `data-folder="${id}"`, 'its row is there to focus');
  L.remove(run2);
  await until(P, () => L.list.length === 1, 'run-2 removed');
  section('Remove from list · Undo · focus and view back');
  await L.open(id);
}

// ================================================================ 3. a kernel: the same list, Zarr and 10x off
{
  const P = A;
  const L = P.localFolders;
  const mock = P.runtime.backend;
  P.runtime.backend = new Proxy(mock, { get: (t, k) => (k === 'kind' ? 'kernel' : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
  const h = html(P, P.Picker);
  eq(tabsOf(h).map(([i, , l]) => [i, l]), [['server', 'Server files'], ['folders', 'This computer'], ['local', 'Single dataset'], ['url', 'URL'], ['s3', 'S3']], 'kernel tabs: Server files · This computer · Single dataset · URL · S3');
  P.picker.useTab('folders');
  await L.go([]);
  await L.readMeta(L.all);
  const rows = byName(L.all);
  for (const nm of ['atlas.zarr', 'sample-a', 'matrix.mtx.gz']) eq([rows[nm].off, rows[nm].tip], [true, "Folders from this computer don't open on a kernel · use Server files"], `kernel: ${nm} listed, off`);
  eq(rows['pbmc-3k.h5ad'].off, false, 'kernel: a file opens (uploaded)');
  const f = html(P, P.FoldersSource);
  has(f, 'Uploaded to the kernel · size check first, against kernel memory', 'kernel notice');
  ok(/<button[^>]*aria-label="Open atlas.zarr"[^>]*disabled/.test(f) || /<button[^>]*disabled[^>]*aria-label="Open atlas.zarr"/.test(f), 'Zarr: Open disabled');
  await L.openRow(rows['sample-a'], P.openSelected);
  eq(P.picker.folderMtx, null, 'kernel: a 10x mtx row does nothing');
  await L.click(rows['pbmc-3k.h5ad']);
  const src = P.picker.source;
  eq([src.kind, src.file.name, src.local.path], ['file', 'pbmc-3k.h5ad', ['pbmc-3k.h5ad']], "kernel: a file is Single dataset's file source (the upload path)");
  ok(P.recordsLib.restageLocal({ kind: 'file', label: 'x.h5ad', local: { folder: L.list[0].id, path: ['x.h5ad'] } }, { kernelHost: 'k' }), 'kernel: a file reference reads again (uploaded)');
  eq(P.recordsLib.restageLocal({ kind: 'dir', label: 'a.zarr', local: { folder: L.list[0].id, path: ['a.zarr'] } }, { kernelHost: 'k' }), null, 'kernel: a Zarr reference does not');
  P.picker.setFolderPick(null);
  L.list = [];
  has(text(html(P, P.FoldersSource)), 'Add a folder to browse its datasets · files upload to the kernel on Open', 'kernel empty state');
  await L.init();
  P.runtime.backend = mock;
  P.picker.tab = 'folders';
  section('kernel · tabs · Zarr and 10x off · a file uploads');
}

// ================================================================ 4. the local reference: kept, never exported; Start over
let entryId;
let zarrId;
{
  const P = A;
  const L = P.localFolders;
  await L.open(L.list[0].id);
  await L.readMeta(L.all);
  const r = byName(L.all)['pbmc-3k.h5ad'];
  await L.openRow(r, P.openSelected);
  await until(P, () => P.dataset.pending?.phase === 'check', 'size check');
  await P.openPending(null);
  await until(P, () => !P.dataset.pending && !P.steps.busy && P.datasets.current?.name === 'pbmc-3k', 'pbmc-3k open');
  await P.records.idle();
  const e = P.records.list.find((x) => x.name === 'pbmc-3k');
  entryId = e.id;
  eq(e.source, { kind: 'file', label: 'pbmc-3k.h5ad', bytes: 4000, local: { folder: L.list[0].id, path: ['pbmc-3k.h5ad'] } }, 'the entry keeps its folder id and path');
  eq(P.startOver.block, '', 'Start over on');
  const exported = P.recordsLib.exportRecords(P.records.list);
  hasNot(exported, L.list[0].id, 'export: no folder id');
  hasNot(exported, '"local"', 'export: no local reference');
  // a step, then its stored copy (as a session's idle copy writes it)
  const run = await P.runtime.backend.call('step.run', { step: 'qc', params: {} });
  P.dataset.summary = run.summary;
  await P.datasets.saveCopy(P.datasets.current, true);
  await P.records.idle();
  // a Zarr store: read through its folder on Open, view only (no copy)
  await L.openRow(byName(L.all)['atlas.zarr'], P.openSelected);
  await until(P, () => P.datasets.current?.name === 'atlas' && !P.steps.busy && !P.dataset.pending, 'atlas.zarr open in view');
  await P.records.idle();
  const z = P.records.list.find((x) => x.name === 'atlas');
  zarrId = z.id;
  eq([z.source.kind, z.source.local, z.copy], ['dir', { folder: L.list[0].id, path: ['atlas.zarr'] }, null], 'a Zarr store: its reference, no copy');
  section('the local reference: kept on the entry, not exported');
}

// ================================================================ 5. reload: Open source again, Start over, permission
{
  const kept = A.runtime.backend;
  const B = await page();
  const P = B;
  for (const k of ['dsSnaps', 'dsLin', 'dsRecords']) P.runtime.backend[k] = kept[k];
  P.localFolders.store = folderStore;
  await P.runtime.boot();
  await P.localFolders.init();
  const L = P.localFolders;
  eq([P.picker.tab, L.list.length, L.view?.name, L.status], ['folders', 1, 'lab-data', 'listed'], 'after a reload: the tab, the folder and its view kept');
  const e = P.records.get(entryId);
  eq(e.source.local, { folder: L.list[0].id, path: ['pbmc-3k.h5ad'] }, 'the reference read back');
  ok(P.datasetsPage.localRef(e), 'its folder is known');
  // Open source again: read from the folder, no dialog
  let row = P.datasetsPage.row(entryId);
  await P.datasetsPage.openSourceAgain(row);
  await until(P, () => P.dataset.pending?.phase === 'check' || P.dataset.error, 'Open source again: the size check');
  eq([P.dataset.pending.staged.name, P.dataset.pending.source.local.path], ['pbmc-3k.h5ad', ['pbmc-3k.h5ad']], 'Open source again: read from the added folder');
  has(text(html(P, P.SizeCheck)), 'Source lab-data/', "Open source again: the size check's Source is the folder path");
  await P.openPending(null);
  await until(P, () => !P.dataset.pending && !P.steps.busy && !!P.datasets.current, 'opened again');
  eq(P.startOver.block, '', 'Start over on after a reload');
  await P.records.idle();
  section('reload · Open source again from the folder · Start over on');

  // a Zarr store after the reload: nothing of it here; Open source again reads it from its folder, view only
  const zr = P.datasetsPage.row(zarrId);
  eq(P.datasetsPage.action(zr).label, 'Open source again', 'a Zarr: Open source again (no dialog)');
  await P.datasetsPage.action(zr).run();
  await until(P, () => P.datasets.current?.name === 'atlas' && !P.steps.busy && !P.dataset.pending, 'atlas reopened in view');
  eq(P.dataset.source.local.path, ['atlas.zarr'], 'reopened from its folder');
  section('reload · a Zarr store reopens from its folder');

  // not connected: Open source again asks in that click (granted, then declined)
  const tree = L.list[0].handle;
  tree.root.perm = 'prompt';
  tree.root.answer = 'granted';
  tree.root.requests = 0;
  P.datasets.list = [];
  P.datasets.currentId = null;
  P.dataset.summary = null;
  await L.init();
  eq(L.list[0].access, 'prompt', 'after a browser restart: Not connected');
  eq(tree.root.requests, 0, 'never asked at start');
  let fh = html(P, P.FoldersSource);
  has(text(fh), 'Not connected', 'the row says Not connected');
  eq((text(fh).match(/Allow access/g) ?? []).length, 1, 'Allow access once: the panel only (the row keeps Not connected)');
  eq(L.panel?.icon, 'lock', 'the panel: the lock icon');
  eq(L.panel?.title, P.PLACE_TEXT.needsPermission('lab-data'), 'the panel: needs permission');
  row = P.datasetsPage.row(entryId);
  await P.datasetsPage.openSourceAgain(row);
  await until(P, () => P.dataset.pending?.phase === 'check' || P.dataset.error, 'asked, then read');
  eq([tree.root.requests, L.list[0].access], [1, 'granted'], 'asked once, inside the click');
  P.dataset.pending = null;
  tree.root.perm = 'prompt';
  tree.root.answer = 'denied';
  await L.init();
  await P.datasetsPage.openSourceAgain(P.datasetsPage.row(entryId));
  const t = lastToast(P);
  eq([t.text, t.act?.label], ["Can't load pbmc-3k · lab-data isn't allowed", 'Allow access'], 'declined: the toast with Allow access');
  eq(L.panel?.title, P.PLACE_TEXT.denied('lab-data'), 'the panel: denied');
  tree.root.perm = 'granted';
  tree.root.answer = 'granted';
  await L.init();
  section('Not connected → Allow access · declined');

  // a fresh load with folders kept but no view kept: the first folder in view, listed; not connected or gone: its panel
  ls.delete('sclab-folders-view');
  L.reset();
  await L.init();
  eq([L.view?.name, L.status, L.path], ['lab-data', 'listed', []], 'no view kept: the first folder listed');
  has(text(html(P, P.FoldersSource)), 'Files on this computer', 'its table shown');
  for (const [perm, gone, title] of [
    ['prompt', false, P.PLACE_TEXT.needsPermission('lab-data')],
    ['denied', false, P.PLACE_TEXT.denied('lab-data')],
    ['granted', true, P.PLACE_TEXT.notFound('lab-data')],
  ]) {
    tree.root.perm = perm;
    tree.gone = gone;
    tree.root.requests = 0;
    ls.delete('sclab-folders-view');
    L.reset();
    await L.init();
    eq([L.view?.name, L.panel?.title, tree.root.requests], ['lab-data', title, 0], `no view kept, ${perm}${gone ? ' · gone' : ''}: its panel without a click, nothing asked`);
    has(text(html(P, P.FoldersSource)), title, 'the panel shown');
  }
  tree.root.perm = 'granted';
  tree.gone = false;
  L.reset();
  await L.init();
  section('fresh load: the first folder in view');

  // the file gone (an entry with nothing of it here: no copy): Source file not found
  const copy = P.records.get(entryId).copy;
  P.records.update(entryId, { copy: undefined });
  tree.kids.delete('pbmc-3k.h5ad');
  await P.datasetsPage.probeLocal();
  eq(P.records.get(entryId).sourceMissing, true, 'its file gone: Source file not found');
  tree.file('pbmc-3k.h5ad', h5(4_000));
  await P.datasetsPage.probeLocal();
  eq(P.records.get(entryId).sourceMissing, undefined, 'back: found again');
  eq(P.datasetsPage.action(P.datasetsPage.row(entryId)).label, 'Open source again', 'no copy: Open source again (no dialog)');
  P.records.update(entryId, { copy });

  // the folder gone: Folder not found → Choose folder… keeps the id
  tree.gone = true;
  await L.init();
  eq([L.list[0].access, L.panel?.title, L.panel?.actions], ['not-found', P.PLACE_TEXT.notFound('lab-data'), ['choose', 'remove']], 'the folder gone: Folder not found · Choose folder… · Remove');
  await P.datasetsPage.openSourceAgain(P.datasetsPage.row(entryId));
  eq(lastToast(P).text, "Can't load pbmc-3k · lab-data isn't found · moved or deleted", 'Open source again: the folder not found');
  const id = L.list[0].id;
  const moved = lab(P);
  picks.push(moved);
  ok(await L.choose(id), 'Choose folder…');
  eq([L.list[0].id, L.list[0].access, L.list[0].handle === moved], [id, 'granted', true], 'the folder chosen keeps the id');
  section('file gone · folder gone · Choose folder…');

  // removed from the list: Open source again falls back to Open… (no reference to read)
  L.list = [];
  eq(P.datasetsPage.localRef(P.records.get(entryId)), null, 'a removed folder: the reference no longer reads');
  await L.init();

  section('removed folder · fallback');

  // a session keeps the reference in its local part (this computer only, never synced); read back checked
  const at = '2026-12-30T00:00:00.000Z';
  const raw = { v: 1, id: 's-0000000000000000000a', name: 'x', created: at, updated: at, datasets: [entryId], front: entryId, local: { places: {}, folder: null, sources: { [entryId]: { folder: id, path: ['pbmc-3k.h5ad'] }, other: { folder: id, path: ['x'] } } } };
  const back = P.readSession(raw);
  eq(back.record.local.sources, { [entryId]: { folder: id, path: ['pbmc-3k.h5ad'] } }, 'a session: its datasets\' references kept');
  eq(P.readSession(P.writeSession(back.record)).record.local.sources, back.record.local.sources, 'written and read again');
  eq(P.readSession({ ...raw, local: { places: {}, folder: null, sources: { [entryId]: { folder: id, path: ['..'] } } } }).record.local.sources, undefined, 'a tampered session reference: dropped');
  eq(P.SESSION_TEXT.thisComputer, 'This computer only', 'the local tag: This computer only');
  section('session local part');
}

// ================================================================ 6. Firefox / Safari: no folder picker
{
  usePicker(false);
  ls.delete('sclab-picker-tab');
  const C = await page();
  const P = C;
  P.localFolders.store = folderStore;
  await P.runtime.boot();
  await P.localFolders.init();
  eq([P.localFolders.supported, P.picker.tab], [false, 'local'], 'no folder picker: Single dataset first');
  let h = html(P, P.Picker);
  eq(tabsOf(h).map(([i, s, l]) => [i, s, l]), [['folders', false, 'This computer'], ['local', true, 'Single dataset'], ['url', false, 'URL'], ['s3', false, 'S3']], 'the tab shown');
  ok(/id="tab-folders"[^>]*aria-disabled="true"/.test(h) || /aria-disabled="true"[^>]*id="tab-folders"/.test(h), 'This computer: off');
  has(h, 'title="Browsing folders needs Chrome or Edge on a computer"', 'its tooltip');
  P.picker.useTab('folders');
  eq(P.picker.tab, 'local', 'a click on the off tab: the selection stays');
  ls.set('sclab-picker-tab', JSON.stringify({ pyodide: 'folders' }));
  eq(P.browserTab(), 'local', 'a kept This computer tab without a folder picker: Single dataset');
  h = html(P, P.Picker);
  has(h, '>Selected data</h2>', 'Selected data stays');
  hasNot(text(h), 'Use Single dataset for one file or folder', 'no off panel');
  eq(P.localFolders.list.length, 0, 'no folders read');
  usePicker(true);
  section('Firefox / Safari · the tab off with its text');
}

// ================================================================ 7. folder content is untrusted
{
  const P = A;
  const F = P.folderLib;
  const long = 'a'.repeat(256);
  const evil = P.fakeTree('evil', { 'ok.h5ad': h5(64), 'bell\u0007name.h5ad': h5(64), '\u202Egnp.h5ad': h5(64), [`${'é'.repeat(128)}.h5ad`]: h5(64) });
  // names a real file system never gives, as a hostile or broken one could
  evil.kids.set('..', evil.kids.get('ok.h5ad'));
  evil.kids.set('.', evil.kids.get('ok.h5ad'));
  evil.kids.set('a/b.h5ad', evil.kids.get('ok.h5ad'));
  evil.kids.set('c\\d.h5ad', evil.kids.get('ok.h5ad'));
  evil.kids.set('nul\u0000.h5ad', evil.kids.get('ok.h5ad'));
  evil.kids.set(long, evil.kids.get('ok.h5ad'));
  const res = await F.listDir(evil);
  eq([res.entries.map((e) => e.name).sort(), res.skipped], [['bell\u0007name.h5ad', 'ok.h5ad', '\u202Egnp.h5ad'], 7], "'..', '.', '/', '\\', NUL and names over 255 bytes skipped");
  eq([F.shownName('bell\u0007name.h5ad'), F.shownName('\u202Egnp.h5ad'), F.shownName('\u0007')], ['bellname.h5ad', 'gnp.h5ad', '_'], 'control and direction characters not shown');
  for (const bad of [['..'], ['.'], ['a/b'], [long], ['x\u0000'], Array(33).fill('d'), []]) eq(F.checkRef({ folder: 'lf-00000000000000000000', path: bad }), null, `a reference with path ${JSON.stringify(bad).slice(0, 40)}: dropped`);
  eq(F.checkRef({ folder: '../x', path: ['a'] }), null, 'a bad folder id: dropped');
  eq(F.checkRef({ folder: 'lf-00000000000000000000', path: ['a'], roles: { matrix: '..', features: 'f', barcodes: 'b' } }), null, 'bad roles: dropped');
  await F.resolvePath(evil, ['..']).then(
    () => ok(false, 'resolvePath ..'),
    (e) => eq(e.name, 'NotFoundError', 'resolvePath refuses ..'),
  );
  // a stored entry whose reference was tampered with: read back without it
  const base = JSON.parse(JSON.stringify(P.records.list[0]));
  const read = P.recordsLib.readEntry({ ...base, source: { kind: 'file', label: 'x.h5ad', local: { folder: 'lf-00000000000000000000', path: ['..', 'etc'] } } });
  eq(read?.source, { kind: 'file', label: 'x.h5ad' }, 'a tampered stored reference: dropped');
  eq(P.recordsLib.readEntry({ ...base, source: { kind: 'file', label: 'x.h5ad', local: { folder: 'lf-00000000000000000000', path: ['d', 'x.h5ad'] } } })?.source.local, { folder: 'lf-00000000000000000000', path: ['d', 'x.h5ad'] }, 'a sound one: kept');
  // the kept view: a tampered path is dropped
  ls.set('sclab-folders-view', JSON.stringify({ id: 'lf-00000000000000000000', path: ['..'], sort: { key: 'evil' }, only: 'yes' }));
  const L = P.localFolders;
  await L.init();
  eq([L.sort, L.only], [{ key: 'name', dir: 'asc' }, false], 'a tampered kept view: defaults');
  // an evil folder listed: names shown safely, the skipped ones in the log
  picks.push(evil);
  await L.add();
  const shown = L.all.map((r) => r.shown).sort();
  eq(shown, ['bellname.h5ad', 'gnp.h5ad', 'ok.h5ad'], 'listed: shown names only');
  ok(P.log.events.some((x) => x.text === 'evil · 7 names skipped · not plain names'), 'the log says names were skipped');
  const f = html(P, P.FoldersSource);
  hasNot(f, '\u202E', 'no direction override in the page');
  hasNot(f, '\u0007', 'no control character in the page');
  // a session's local part: references checked when read back
  section('untrusted names · references checked');
}

// ================================================================ 9. focus rings inside their scroll boxes
{
  // the list and the table scroll (overflow): a ring drawn outside (the global :focus-visible offset) is clipped
  const css = readFileSync(join(root, 'src/lib/ui/picker/FoldersSource.svelte'), 'utf8').split('<style>')[1];
  const rule = (sel) => css.match(new RegExp(`\\n  ${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? '';
  has(rule('.folders ul :focus-visible'), 'outline-offset: calc(-1 * var(--sc-s-half))', 'the Folders list: focus rings inset');
  has(rule('.gridbox:focus-visible'), 'outline-offset: calc(-1 * var(--sc-s-half))', 'the table: its focus ring inset');
  has(rule('.gridbox:focus-visible::after'), 'inset: 0', 'the table: its ring above the rows, inside the box');
  ok(/\n  \.folders ul \{[^}]*overflow-y: auto/.test(css), 'the list is the scroll box the ring stays inside');
  has(rule('.grid'), 'gap: var(--sc-s-4)', 'columns 16 px apart (headers and rows)');
  has(rule('.r .sortbtn'), 'justify-content: flex-end', 'the Size header right-aligned');
  section('focus rings inset');
}

// ================================================================ 8. 50,000 cap
{
  const P = A;
  const spec = {};
  for (let i = 0; i < 50_010; i++) spec[`c${i}.csv`] = 1;
  const big = P.fakeTree('big', spec);
  const L = P.localFolders;
  picks.push(big);
  await L.add();
  eq([L.loaded, L.more], [50_000, true], 'at most 50,000 items');
  has(text(html(P, P.FoldersSource)), 'First 50,000 items shown · this folder holds more', 'the capped line');
  const f = html(P, P.FoldersSource);
  ok((f.match(/role="row"[^>]*aria-rowindex/g) ?? []).length < 60, 'a virtual list: only the rows in view rendered');
  section('50,000 cap · virtual list');
}

console.log(`test-open-folders: ${n} checks passed`);
process.exit(0);
