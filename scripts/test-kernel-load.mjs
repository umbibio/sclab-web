// Loading a listed dataset while a Jupyter kernel is the backend (state/datasets.svelte.ts pick, against
// scripts/fake-jupyter.mjs; no Python, no browser): the app's state on the mock backend, then a KernelBackend on the
// fake server takes over, as after a switch or a reload with a kernel connected.
//   1. a stored browser copy (listed from storage: no source in this page): read from this browser's storage (a fake
//      OPFS), uploaded to the kernel's temp folder in chunks (job line "Uploading to the kernel · …"), opened there with
//      its origin (name, what the generated code reads), the temp file deleted; then it is the current dataset;
//   2. a picked file (no copy): uploaded the same way, opened under its own name, the temp file deleted;
//   3. a picked file whose size isn't known: the size check stages it on the kernel (uploaded) and inspects it;
//   4. a stored copy that isn't in storage any more: "Can't load … · no stored copy" with its way out, which
//      reads the picked file instead;
//   5. a local folder (no copy): it can't open on a kernel, said so with the way that works (Python in this browser), nothing
//      uploaded;
//   6. the Datasets page: a row whose data isn't here (a picked file after a reload) offers Locate file… (the file
//      chosen is uploaded for the size check), a local folder the browser; never the Open page alone;
//   7. the Open page on a kernel: Single dataset takes a file (uploaded), not a folder;
//   8. This computer on a kernel: a file's Open in an added folder (a synthetic in-memory folder) uploads it, its Zarr
//      and 10x mtx rows are listed, off.
// Throughout: the token is never in an error, a toast or a console line.
//
//   node scripts/test-kernel-load.mjs
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { startFakeJupyter } from './fake-jupyter.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'kernel-load-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-load.entry.ts'), formats: ['es'], fileName: 'load' } },
});

// what the modules expect from a browser
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, cookie: '' };

// this origin's storage (OPFS): sclab-datasets/<id>.h5ad, as the Pyodide worker writes a dataset's browser copy
const notFound = () => Object.assign(new Error('A requested file or directory could not be found'), { name: 'NotFoundError' });
const fileEntry = (name, data) => ({ kind: 'file', name, data, async getFile() { return new File([this.data], name); } });
const dirEntry = (name) => {
  const m = new Map();
  return {
    kind: 'directory',
    name,
    m,
    async getDirectoryHandle(n, o = {}) {
      if (!m.has(n)) {
        if (!o.create) throw notFound();
        m.set(n, dirEntry(n));
      }
      return m.get(n);
    },
    async getFileHandle(n, o = {}) {
      if (!m.has(n)) {
        if (!o.create) throw notFound();
        m.set(n, fileEntry(n, new Uint8Array()));
      }
      return m.get(n);
    },
    async removeEntry(n) {
      if (!m.delete(n)) throw notFound();
    },
    async *entries() {
      yield* m.entries();
    },
  };
};
const opfs = dirEntry('');
Object.defineProperty(globalThis.navigator, 'storage', { value: { getDirectory: async () => opfs, persisted: async () => true, persist: async () => true, estimate: async () => ({}) }, configurable: true });

const M = await import(pathToFileURL(join(out, 'load.js')).href);
const { KernelBackend, TEMP_DIR, datasets, dataset, runtime, steps, toasts, datasetsPage: dp, picker, localFolders, memoryFolderStore, fakeTree } = M;

const TOKEN = 'tok-5e5e-SECRET-cafe';
const APP = '0.1.0-dev.17';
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
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · row ${JSON.stringify(datasets.rowError)}`);
};
const lastToast = () => toasts.msgs[toasts.msgs.length - 1];
const bytesOf = (len, seed = 7) => Uint8Array.from({ length: len }, (_, i) => (i * 31 + seed) & 255);
const printed = [];
for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
  const orig = console[m].bind(console);
  console[m] = (...a) => {
    printed.push(a.map(String).join(' '));
    orig(...a);
  };
}

// ---------------------------------------------------------------- the app on the mock backend: a summary to answer with
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await datasets.openFromLoader({ view: false, maxBarcodes: null, keepHvg: false }).catch(() => {});
await until(() => !steps.busy && dataset.summary, 'mock dataset open');
const base = JSON.parse(JSON.stringify(dataset.summary));
const mockB = runtime.backend;
// nothing open in the app (as after a reload): the list holds what is tested
datasets.list = [];
datasets.currentId = null;
dataset.summary = null;

// ---------------------------------------------------------------- a kernel on the fake server takes over
const pyDir = join(root, 'src/py/sclab_web');
const appFiles = Object.fromEntries(readdirSync(pyDir).filter((f) => f.endsWith('.py')).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const fake = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP });
const kb = new KernelBackend({ baseUrl: fake.baseUrl, auth: { kind: 'token', token: TOKEN }, sameOrigin: false }, {
  appVersion: APP,
  sources: async () => appFiles,
  timeout: 5000,
  deps: { storage: memStorage(), cookie: () => '', pageOrigin: 'http://localhost:5173', backoff: [20, 20], navigationType: () => 'navigate' },
});
try {
  await kb.boot(() => {});
  // the app's other calls (steps, views, results…): the mock's answers
  fake.fallback = (m, q) => mockB.call(m, q);
  runtime.backend = kb;
  eq([runtime.backend.kind, runtime.status, datasets.block], ['kernel', 'ready', ''], 'a kernel is the backend, ready');

  const K = { opened: [], openBytes: [], dropped: [], inspected: [], live: 0 };
  Object.assign(fake.handlers, {
    'dataset.open': (p, { files }) => {
      K.opened.push(p);
      K.openBytes.push(files.get(p.path) ?? null);
      return { ...base, name: p.name ?? p.path.split('/').pop(), live_id: `k${++K.live}`, bytes: 1000 };
    },
    'dataset.inspect': (p, { files }) => (K.inspected.push([p.path, files.get(p.path)?.length ?? null]), { format: 'h5ad', format_label: 'AnnData .h5ad', bytes: 10, n_obs: 5, n_vars: 3, matrices: [{ name: 'X', nnz: 9, dtype: 'float32', sparse: true }], obsm: [], can_cap_barcodes: false }),
    'dataset.drop_temp': (p, { files }) => (K.dropped.push(p.path), { deleted: files.delete(p.path) }),
    'dataset.live': () => ({ datasets: [], active: null }),
  });
  const temps = () => [...fake.files.keys()].filter((f) => f.startsWith(`${TEMP_DIR}/`));
  const rec = (o) => ({
    id: `t${Math.random().toString(36).slice(2, 8)}`,
    name: 'x',
    source: null,
    info: null,
    maxBarcodes: null,
    lazy: false,
    shape: [5, 3],
    bytes: 1000,
    openSecs: null,
    openShape: null,
    openHistLen: 0,
    copy: null,
    copyHist: 0,
    baseHist: 0,
    savedHist: null,
    edit: '',
    parents: null,
    plot: null,
    live: null,
    openedAt: 1,
    savedAt: null,
    ...o,
  });
  /** the job card's lines while a load runs */
  const lines = [];
  let watching = true;
  void (async () => {
    while (watching) {
      const l = steps.job.dataset ? steps.job.lastLine : '';
      if (l && lines.at(-1) !== l) lines.push(l);
      await new Promise((r) => setTimeout(r, 1));
    }
  })();

  // ---- 1. a stored browser copy, listed from storage (after a reload: no source in this page)
  const COPY = bytesOf(20 * 2 ** 20 + 77, 3); // three upload chunks
  const copies = await opfs.getDirectoryHandle('sclab-datasets', { create: true });
  copies.m.set('c1.h5ad', fileEntry('c1.h5ad', COPY));
  const r1 = datasets.listStored({ id: 'c1', name: 'pbmc', n_obs: 5, n_vars: 3, bytes: COPY.length, saved_at: '2026-12-29T10:00:00Z', source: { kind: 'file', label: 'pbmc.h5ad' } }, 'e1');
  eq([r1.source, r1.copy, datasets.isLoaded(r1)], [null, COPY.length, false], 'a stored copy: no source here, not in the kernel');
  fake.chunks.length = 0;
  await datasets.pick(r1.id, 'datasets', true);
  await until(() => !steps.job.dataset, 'stored copy loaded');
  eq([datasets.dialog, datasets.rowError], [null, null], 'no "original file isn\'t available" ask, no error on the row');
  eq([datasets.currentId, lastToast()?.text], [r1.id, 'Loaded pbmc'], 'the stored copy loads on the kernel: current');
  eq(K.opened.length, 1, 'one dataset.open on the kernel');
  const o1 = K.opened[0];
  ok(new RegExp(`^${TEMP_DIR}/[0-9a-f-]+\\.h5ad$`).test(o1.path), `opened from a temp file of the temp folder (${o1.path})`);
  eq([o1.name, o1.origin, o1.max_barcodes ?? null], ['pbmc', { source: 'pbmc.h5ad', max_barcodes: null, source_format: null }, null], "opened under its name, the generated code reads the copy's source (no cap again)");
  ok(K.openBytes[0] && Buffer.compare(K.openBytes[0], Buffer.from(COPY)) === 0, 'the kernel received the copy byte for byte');
  eq(fake.chunks.map((c) => c.chunk), [1, 2, -1], 'uploaded in three chunks (contents API)');
  eq([K.dropped, temps()], [[o1.path], []], 'the temp file is deleted once open');
  ok(lines.some((l) => /^Uploading to the kernel · \d/.test(l)), `the job card says "Uploading to the kernel" (${JSON.stringify(lines)})`);
  ok(lines.includes('Reading pbmc on the kernel'), `then "Reading pbmc on the kernel" (${JSON.stringify(lines)})`);
  eq([r1.live, datasets.isLive(r1)], ['k1', true], 'live in the kernel now');

  // ---- 2. a picked file, no copy
  const FILE = bytesOf(5000, 9);
  const r2 = rec({ name: 'lung', source: { kind: 'file', file: new File([FILE], 'lung.h5ad') } });
  datasets.list = [...datasets.list, r2];
  lines.length = 0;
  await datasets.pick(r2.id, 'datasets');
  await until(() => !steps.job.dataset, 'picked file loaded');
  eq([datasets.currentId, lastToast()?.text], [r2.id, 'Switched to lung'], 'a picked file loads on the kernel');
  const o2 = K.opened[1];
  ok(o2 && new RegExp(`^${TEMP_DIR}/[0-9a-f-]+\\.h5ad$`).test(o2.path), 'uploaded into the temp folder');
  eq([o2.name, o2.origin ?? null], ['lung.h5ad', null], 'opened under the file name (what the generated code reads)');
  ok(K.openBytes[1] && Buffer.compare(K.openBytes[1], Buffer.from(FILE)) === 0, 'the kernel received the file byte for byte');
  eq([K.dropped.at(-1), temps()], [o2.path, []], 'its temp file deleted once open');
  ok(lines.some((l) => l.startsWith('Uploading to the kernel')), `uploading said (${JSON.stringify(lines)})`);

  // ---- 3. a picked file whose size isn't known: the size check stages it on the kernel
  const r3 = rec({ name: 'gut', bytes: 0, source: { kind: 'file', file: new File([bytesOf(300)], 'gut.h5ad') } });
  datasets.list = [...datasets.list, r3];
  await datasets.pick(r3.id, 'datasets');
  await until(() => dataset.pending || dataset.error, 'size check');
  eq(dataset.error, null, 'no error staging a picked file on the kernel');
  ok(dataset.pending.staged.path.startsWith(`${TEMP_DIR}/`), 'the size check reads the uploaded file');
  eq(K.inspected.at(-1), [dataset.pending.staged.path, 300], 'inspected on the kernel');
  dataset.pending = null;
  datasets.loaderOpen = false;

  // ---- 4. a stored copy that is gone: said so, its way out reads the picked file
  const FILE4 = bytesOf(700, 5);
  const r4 = rec({ name: 'skin', copy: 700, copyKey: 'gone1', copyAt: 'browser', source: { kind: 'file', file: new File([FILE4], 'skin.h5ad') } });
  datasets.list = [...datasets.list, r4];
  const opens = K.opened.length;
  await datasets.pick(r4.id, 'datasets');
  await until(() => lastToast()?.text?.startsWith("Can't load skin"), 'copy gone said');
  eq([lastToast().text, lastToast().act?.label, K.opened.length], ["Can't load skin · no stored copy", 'Open source again', opens], 'a lost copy: said so, its way out offered, nothing opened');
  lastToast().act.run();
  await until(() => datasets.currentId === r4.id && !steps.job.dataset, 'source read instead');
  ok(K.openBytes.at(-1) && Buffer.compare(K.openBytes.at(-1), Buffer.from(FILE4)) === 0, 'Open source again: the picked file uploaded and opened');

  // ---- 5. a local folder (no copy): can't open on a kernel; said, with the way that works
  const r5 = rec({ name: 'heart', lazy: true, source: { kind: 'dir', name: 'heart.zarr', files: [{ path: 'zarr.json', file: new File(['{}'], 'zarr.json') }] } });
  datasets.list = [...datasets.list, r5];
  const opens5 = K.opened.length;
  const chunks5 = fake.chunks.length;
  await datasets.pick(r5.id, 'datasets');
  await until(() => lastToast()?.text?.startsWith("Can't load heart"), 'folder refused');
  eq([lastToast().text, lastToast().act?.label], ["Can't load heart · folders from this computer don't open on a kernel", 'Use Python in this browser'], 'a local folder: why, and the way that works');
  eq([K.opened.length, fake.chunks.length, datasets.currentId], [opens5, chunks5, r4.id], 'nothing uploaded or opened, the current dataset stays');

  // ---- 6. the Datasets page: a row with no data here (no copy, its picked file not in this page after a reload)
  const entry = (source) => ({ id: 'e9', name: 'colon', source, copy: null, pending: [] });
  const act = (source) => dp.action({ id: 'e9', e: entry(source), r: undefined, status: 'record', name: 'colon' });
  eq(act({ kind: 'file', label: 'colon.h5ad', bytes: 300 }).label, 'Locate file…', 'a picked file: Locate file… (chosen again, uploaded to the kernel), not the Open page');
  eq(act({ kind: 'dir', label: 'colon.zarr' }).short, 'Use Python in this browser', 'a local folder: Python in this browser, the way that works');
  eq(act(null).label, 'Open…', 'nothing known of its source: Open… as before');
  // a page the Jupyter server serves (no Python in the browser): no such way; the folder's toast has no action
  const toBrowser = datasets.toBrowser;
  datasets.toBrowser = () => null;
  eq(act({ kind: 'dir', label: 'colon.zarr' }).label, 'Open…', 'served by Jupyter: no Use Python in this browser on the row');
  await datasets.pick(r5.id, 'datasets');
  await until(() => lastToast()?.text?.startsWith("Can't load heart") && !lastToast().act, 'folder refused without action');
  datasets.toBrowser = toBrowser;
  eq(dp.action({ id: 'e9', e: { ...entry({ kind: 'file', label: 'colon.h5ad' }), copy: { id: 'cx' }, copyLost: true }, r: undefined, status: 'copy-lost', name: 'colon' }).label, 'Locate file…', 'a lost copy of a picked file: Locate file…');
  // Locate file…: the file chosen goes up to the kernel for the size check
  const chosen = new File([bytesOf(400, 2)], 'colon.h5ad');
  datasets.pickFile = async () => chosen;
  dataset.pending = null;
  dataset.error = null;
  await act({ kind: 'file', label: 'colon.h5ad', bytes: 400 }).run();
  await until(() => dataset.pending || dataset.error, 'located file staged');
  eq([dataset.error, dataset.pending.staged.name, K.inspected.at(-1)[1]], [null, 'colon.h5ad', 400], 'Locate file… on a kernel: the chosen file uploaded and size-checked');
  dataset.pending = null;
  datasets.loaderOpen = false;

  // ---- 7. the Open page on a kernel: Single dataset opens files (uploaded), no folders
  picker.tab = 'local';
  picker.setFile(new File([bytesOf(10)], 'a.h5ad'));
  eq(picker.source?.kind, 'file', 'Single dataset: a file is a source on a kernel');
  picker.setDir({ name: 'b.zarr', bytes: 10, files: [{ path: 'zarr.json', file: new File(['{}'], 'zarr.json') }] });
  eq(picker.source, null, 'Single dataset: a folder is no source on a kernel');
  picker.setFile(null);

  // ---- 8. This computer on a kernel: a file in an added folder uploads on Open; Zarr and 10x mtx rows off
  const tree = fakeTree('lab', { 'heart.h5ad': bytesOf(300, 5), 'atlas.zarr': { 'zarr.json': '{}' }, 'sample-a': { 'matrix.mtx.gz': 9, 'features.tsv.gz': 3, 'barcodes.tsv.gz': 2 } });
  globalThis.__sclabPickFolder = async () => tree;
  localFolders.store = memoryFolderStore();
  await localFolders.init();
  ok(await localFolders.add(), 'This computer on a kernel: a folder added');
  await localFolders.readMeta(localFolders.all);
  const rowsK = Object.fromEntries(localFolders.all.map((r) => [r.name, r]));
  eq([rowsK['atlas.zarr'].off, rowsK['sample-a'].off, rowsK['heart.h5ad'].off], [true, true, false], 'kernel: Zarr and 10x mtx listed, off; a file opens');
  picker.tab = 'folders';
  dataset.pending = null;
  dataset.error = null;
  const before = K.inspected.length;
  // Selected data's Open (ui/picker/SelectedData.svelte openSelected): the file read again, then the size check
  const openSelected = () => (void localFolders.openSelected((src) => dataset.prepare(src)), true);
  await localFolders.openRow(rowsK['heart.h5ad'], openSelected);
  await until(() => dataset.pending || dataset.error, 'folder file staged on the kernel');
  eq([dataset.error, dataset.pending.staged.name, K.inspected.length - before, K.inspected.at(-1)[1]], [null, 'heart.h5ad', 1, 300], "a file's Open: uploaded to the kernel and size-checked");
  await localFolders.openRow(rowsK['sample-a'], openSelected);
  eq(picker.folderMtx, null, 'a 10x mtx row: nothing on a kernel');
  dataset.pending = null;
  delete globalThis.__sclabPickFolder;

  watching = false;
  const all = JSON.stringify([toasts.msgs.map((m) => m.text), datasets.rowError, printed]);
  ok(!all.includes(TOKEN), 'no token in a toast, an error or a console line');
  console.log(`test-kernel-load: ${n} checks passed`);
} finally {
  await fake.close();
}
process.exit(0);
