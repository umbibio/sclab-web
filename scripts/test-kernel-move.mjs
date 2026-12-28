// Server files and the backend switch against scripts/fake-jupyter.mjs: no Python, no browser. The contents API client
// (kernel/contents.ts): listing, chunked upload (chunk numbering, progress, abort deletes the partial file, a full disk),
// delete, a wrong token (no token in the error). The download through the kernel (KernelBackend.download,
// dataset.read_file over the comm: pieces, progress, abort, a missing file; never files/, never the token in a URL), also
// as a cross-origin isolated page sees the server (scripts/browser-fetch.mjs). The Server files state (listing, the temp folder hidden, a selection as a server
// source). Then the switch (state/backendSwitch.svelte.ts) between a scripted browser backend and a kernel on the fake
// server, through a minimal stand-in for runtime.switchBackend: the move both ways (temp file uploaded or downloaded,
// opened with the origin, deleted), Cancel mid-upload, the fallback's decision tree (a full disk; a URL source probed
// reachable or not; a local file; a merge without source; a server file going to the browser; too large for the
// browser), the replay with stored selections remapped, a replay that stops at a step, Switch without it.
//
//   node scripts/test-kernel-move.mjs
import { createServer } from 'node:http';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { browserFetch, reachFrom } from './browser-fetch.mjs';
import { startFakeJupyter } from './fake-jupyter.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'kernel-move-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-move.entry.ts'), formats: ['es'], fileName: 'move' } },
});

// what the modules expect from a browser
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, cookie: '' };
const M = await import(pathToFileURL(join(out, 'move.js')).href);
const { KernelBackend, JupyterFiles, TEMP_DIR, sw, backendSwitch, serverFiles, TableBrowser, SERVER, OTHER, URL_SOURCE, SERVER_DENIED, SERVER_MISSING, rowParams, picker, datasets, dataset, runtime, steps, toasts, kernelUi, backendFactories, s3conn } = M;

const TOKEN = 'tok-77aa-SECRET-beef';
const APP = '0.1.0-dev.17';
const seen = [];
let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const rejects = async (p, what) => {
  try {
    await p;
  } catch (e) {
    seen.push(JSON.stringify(e, Object.getOwnPropertyNames(e ?? {})));
    return e;
  }
  throw new Error(`FAILED: ${what} did not reject`);
};
const until = async (cond, what, ms = 20000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · dialog ${JSON.stringify(backendSwitch.view?.line)}`);
};
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bytesOf = (n, seed = 7) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);

// ---------------------------------------------------------------- pure helpers
eq(sw.sizePair(120e6, 240e6), '120 of 240 MB', 'sizePair MB');
eq(sw.sizePair(512, 3e3), '1 of 3 KB', 'sizePair KB');
eq(sw.sizePair(1e9, 2.5e9), '1.0 of 2.5 GB', 'sizePair GB');
const params = { filters: { n_genes: { min: 1 } }, mask: 'sel2', nested: [{ mask: 'sel1' }, { mask: { id: 'sel3', n_obs: 9, bits: 'AA' } }], other: 'sel1' };
eq([...sw.maskIds(params)].sort(), ['sel1', 'sel2', 'sel3'], 'maskIds: strings and {id} under mask keys, any depth');
eq(sw.remapMasks(params, { sel1: 'sel5', sel2: 'sel6', sel3: 'sel7' }), { filters: { n_genes: { min: 1 } }, mask: 'sel6', nested: [{ mask: 'sel5' }, { mask: { id: 'sel7', n_obs: 9, bits: 'AA' } }], other: 'sel1' }, 'remapMasks: only mask keys change');
eq(params.mask, 'sel2', 'remapMasks copies');
eq(sw.replayEntries([{ step: 'a' }, { step: 'b', status: 'success' }, { step: 'c', status: 'failed' }, { step: 'd' }], 1).map((h) => h.step), ['b', 'd'], 'replay: after the file, successful only');
eq(sw.diffNames([{ step: 'QC' }, { step: 'UMAP' }, { step: 'Cluster' }, { step: 'UMAP' }]), ['UMAP', 'Leiden'], 'what can differ');
eq(runtime.backend.kind, 'mock', 'app runtime: mock');

// a URL probe from here: a tiny server (HEAD refused on one path: the 1-byte GET decides)
const probeSrv = createServer((req, res) => {
  if (req.url === '/nohead.h5ad' && req.method === 'HEAD') return res.writeHead(405).end();
  if (req.url === '/gone.h5ad') return res.writeHead(404).end();
  res.writeHead(req.headers.range ? 206 : 200, { 'Content-Length': '1' }).end(req.method === 'HEAD' ? undefined : 'x');
});
await new Promise((r) => probeSrv.listen(0, '127.0.0.1', r));
const purl = (p) => `http://127.0.0.1:${probeSrv.address().port}${p}`;
eq([await sw.probeHere(purl('/a.h5ad')), await sw.probeHere(purl('/nohead.h5ad')), await sw.probeHere(purl('/gone.h5ad')), await sw.probeHere('http://127.0.0.1:9/x.h5ad')], [true, true, false, false], 'probeHere: HEAD, GET fallback, 404, refused');

// ---------------------------------------------------------------- the fake server and a kernel on it
const pyDir = join(root, 'src/py/sclab_web');
const appFiles = Object.fromEntries(readdirSync(pyDir).filter((f) => f.endsWith('.py')).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const fake = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP });
const prof = (o = {}) => ({ baseUrl: fake.baseUrl, auth: { kind: 'token', token: TOKEN }, sameOrigin: false, ...o });
const kb = new KernelBackend(prof(), {
  appVersion: APP,
  sources: async () => appFiles,
  timeout: 5000,
  deps: { storage: memStorage(), cookie: () => '', pageOrigin: 'http://localhost:5173', backoff: [20, 20], navigationType: () => 'navigate' },
});
try {
  await kb.boot(() => {});
  const files = kb.files();
  const host = new URL(fake.baseUrl).host;
  eq(kb.host, host, 'host label');

  // ---------------------------------------------------------------- contents API
  fake.dirs.add('data');
  fake.dirs.add('data/sub');
  fake.dirs.add('data/pbmc.zarr');
  fake.dirs.add(TEMP_DIR);
  fake.files.set('data/b.h5ad', Buffer.from(bytesOf(10)));
  fake.files.set('data/a.h5', Buffer.from(bytesOf(5)));
  fake.files.set('data/notes.ipynb', Buffer.from('{}'));
  fake.files.set('readme.txt', Buffer.from('hi'));
  const ls = await files.list('data');
  eq([ls.dirs.map((d) => d.name), ls.files.map((f) => [f.name, f.size, f.type])], [['pbmc.zarr', 'sub'], [['a.h5', 5, 'file'], ['b.h5ad', 10, 'file'], ['notes.ipynb', 2, 'notebook']]], 'list: folders, then files, by name');
  eq((await files.list('')).dirs.map((d) => d.path), ['data', TEMP_DIR], 'list the root');
  eq((await rejects(files.list('nope'), 'missing folder')).type, 'NotFound', 'missing folder: NotFound');

  // chunked upload: chunk 1, 2, …, -1; progress after each; the folder made first
  const up = bytesOf(2500, 3);
  const prog = [];
  fake.chunks.length = 0;
  await files.upload('up/x.h5ad', new Blob([up]), { chunkBytes: 1000, onProgress: (d, t) => prog.push([d, t]) });
  eq(fake.chunks.map((c) => [c.chunk, c.bytes]), [[1, 1000], [2, 1000], [-1, 500]], 'upload chunks 1, 2, -1');
  eq(prog, [[0, 2500], [1000, 2500], [2000, 2500], [2500, 2500]], 'upload progress');
  ok(fake.dirs.has('up') && Buffer.compare(fake.files.get('up/x.h5ad'), Buffer.from(up)) === 0, 'upload: folder made, bytes intact');
  fake.chunks.length = 0;
  await files.upload('up/one.h5ad', new Blob([bytesOf(10)]), { chunkBytes: 1000 });
  eq(fake.chunks.map((c) => c.chunk), [-1], 'a single chunk is sent as -1');
  // abort after the first chunk: Cancelled, the partial file deleted
  const ac = new AbortController();
  const e1 = await rejects(files.upload('up/abort.h5ad', new Blob([up]), { chunkBytes: 1000, signal: ac.signal, onProgress: (d) => d >= 1000 && ac.abort() }), 'aborted upload');
  eq([e1.type, fake.files.has('up/abort.h5ad')], ['Cancelled', false], 'upload abort: Cancelled, partial file deleted');
  // a full disk: DiskFull, partial deleted
  fake.quota = [...fake.files.values()].reduce((s, b) => s + b.length, 0) + 1500;
  const e2 = await rejects(files.upload('up/full.h5ad', new Blob([up]), { chunkBytes: 1000 }), 'disk full');
  eq([e2.type, e2.message, fake.files.has('up/full.h5ad')], ['DiskFull', "the server's disk is full", false], 'upload: disk full');
  fake.quota = null;

  // download: through the kernel (dataset.read_file), in pieces with progress; no files/, no token in a URL
  const big = bytesOf(300_000, 5);
  fake.files.set('data/big.h5ad', Buffer.from(big));
  const dprog = [];
  fake.requests.length = 0;
  fake.reads.length = 0;
  const blob = await kb.download('data/big.h5ad', { chunkBytes: 128 * 1024, onProgress: (d, t) => dprog.push([d, t]) });
  eq([blob.size, Buffer.compare(Buffer.from(await blob.arrayBuffer()), Buffer.from(big))], [300_000, 0], 'download: bytes intact');
  eq(fake.reads.map((r) => [r.offset, r.n]), [[0, 131072], [131072, 131072], [262144, 37856]], 'download: pieces of chunkBytes from the kernel');
  eq(dprog, [[131072, 300_000], [262144, 300_000], [300_000, 300_000]], 'download progress after each piece, against the file size');
  eq(fake.requests.filter((r) => r.method !== 'WS'), [], 'download: no HTTP request at all (no files/)');
  // abort between pieces
  fake.readDelayMs = 30;
  const ac2 = new AbortController();
  const e3 = await rejects(kb.download('data/big.h5ad', { chunkBytes: 65536, signal: ac2.signal, onProgress: (d) => d > 0 && ac2.abort() }), 'aborted download');
  eq([e3.type, fake.reads.length], ['Cancelled', 4], 'download abort: Cancelled, no piece after it');
  fake.readDelayMs = 0;
  eq((await rejects(kb.download('data/none.h5ad'), 'missing file')).type, 'FileNotFoundError', 'download of a missing file: FileNotFoundError');
  // an empty file: nothing to read
  fake.files.set('data/empty.h5ad', Buffer.alloc(0));
  eq((await kb.download('data/empty.h5ad')).size, 0, 'download of an empty file');
  fake.files.delete('data/empty.h5ad');
  // delete (missing: fine)
  await files.remove('up/x.h5ad');
  await files.remove('up/x.h5ad');
  ok(!fake.files.has('up/x.h5ad'), 'remove');
  // a wrong token: KernelAuth, never the token in the message
  const wrong = new JupyterFiles(prof({ auth: { kind: 'token', token: 'WRONG-tok-123' } }), { fetch: (...a) => fetch(...a), cookie: () => '' });
  const e4 = await rejects(wrong.list(''), 'wrong token');
  eq(e4.type, 'KernelAuth', 'wrong token: KernelAuth');
  ok(!e4.message.includes('WRONG-tok-123'), 'the token is not in the error');

  // ---------------------------------------------------------------- as a cross-origin isolated page sees the server
  {
    const ORIGIN = 'http://localhost:5173';
    fake.allowOrigin = ORIGIN;
    const page = browserFetch({ origin: ORIGIN });
    const kp = new KernelBackend(prof(), {
      appVersion: APP,
      sources: async () => appFiles,
      timeout: 5000,
      deps: { fetch: page, reach: reachFrom(), storage: memStorage(), cookie: () => '', pageOrigin: ORIGIN, backoff: [20, 20], navigationType: () => 'navigate' },
    });
    await kp.boot(() => {});
    fake.requests.length = 0;
    eq((await kp.files().list('data')).files.map((f) => f.name).includes('big.h5ad'), true, 'the page: listing through CORS');
    await kp.files().upload('up/page.h5ad', new Blob([bytesOf(2500, 7)]), { chunkBytes: 1000 });
    ok(Buffer.compare(fake.files.get('up/page.h5ad'), Buffer.from(bytesOf(2500, 7))) === 0, 'the page: upload through CORS (preflighted PUTs)');
    const pb = await kp.download('up/page.h5ad', { chunkBytes: 1000 });
    ok(Buffer.compare(Buffer.from(await pb.arrayBuffer()), Buffer.from(bytesOf(2500, 7))) === 0, 'the page: download through the kernel');
    await kp.files().remove('up/page.h5ad');
    ok(page.log.every(([, , r]) => r === 'ok'), 'the page could read every answer');
    eq(fake.requests.filter((r) => r.tokenInUrl), [], 'the page: no request with the token in its URL (listing, upload, delete)');
    ok(fake.requests.filter((r) => r.method !== 'OPTIONS').every((r) => r.auth), 'the page: the token in the Authorization header');
    // a wrong token on the listing: unreadable 403, told apart
    const pw = new JupyterFiles(prof({ auth: { kind: 'token', token: 'WRONG-tok-123' } }), { fetch: page, reach: reachFrom(), cookie: () => '' });
    const e6 = await rejects(pw.list(''), 'the page: wrong token');
    eq([e6.type, e6.message.includes('WRONG-tok-123')], ['KernelAuth', false], 'the page, a wrong token on the listing: KernelAuth');
    await kp.shutdown();
    fake.allowOrigin = null;
  }

  // ---------------------------------------------------------------- Server files state
  // the listing runs only with a kernel connected (the runtime's backend): a stand-in swap
  const app = runtime;
  const realBackend = app.backend;
  app.backend = kb;
  app.status = 'ready';
  await serverFiles.list('');
  eq([serverFiles.status, serverFiles.rows.map((r) => r.name)], ['listed', ['data', 'up', 'readme.txt']], 'Server files: the temp folder is hidden');
  eq(serverFiles.crumbs.map((c) => c.label), [host], 'breadcrumb: the server');
  await serverFiles.list('data');
  eq(serverFiles.rows.map((r) => [r.name, r.badge, r.openable]), [['pbmc.zarr', 'Zarr · view only', true], ['sub', '', false], ['a.h5', '10x h5', true], ['b.h5ad', '.h5ad', true], ['big.h5ad', '.h5ad', true], ['notes.ipynb', '', false]], 'rows: badges and what opens');
  eq(serverFiles.crumbs.map((c) => [c.label, c.path]), [[host, ''], ['data', 'data']], 'breadcrumb down to data');
  serverFiles.q = 'h5ad';
  eq(serverFiles.rows.map((r) => r.name), ['b.h5ad', 'big.h5ad'], 'filter');
  serverFiles.select(serverFiles.rows[0]);
  picker.tab = 'server';
  eq(picker.source, { kind: 'server', path: 'data/b.h5ad', name: 'b.h5ad', where: `${host}/data/`, bytes: 10 }, 'a row is a server source');
  serverFiles.reset();
  eq([serverFiles.status, picker.server], ['idle', null], 'reset forgets the listing and the selection');
  picker.tab = 's3';

  // ---- Attach Metadata's table dialog on Server files (the same listing, table files only)
  fake.dirs.add('tables');
  fake.dirs.add('tables/old');
  fake.dirs.add('tables/empty');
  for (const [f, text] of [['tables/meta.csv', 'barcode,x\n'], ['tables/donors.tsv', 'a\tb\n'], ['tables/b.xlsx', 'x'], ['tables/c.csv.gz', 'x'], ['tables/README.md', '# hi'], ['tables/pbmc.h5ad', 'x'], ['tables/old/older.csv', 'x']]) fake.files.set(f, Buffer.from(text));
  let tb = new TableBrowser(null);
  tb.start();
  await until(() => tb.state === 'listed', 'table dialog: server root');
  eq([tb.mode, tb.bucket === SERVER, tb.options[0], tb.options.map((o) => o.value)[1], tb.options.at(-1).value, tb.crumbs.map((c) => c.label), tb.atDataset, tb.datasetLink], ['server', true, { value: SERVER, label: 'Server files', title: tb.sv.host }, URL_SOURCE, OTHER, ['Server'], false, false], 'table dialog: with a kernel and no dataset it starts at the server root, Server files first in the Source select');
  eq([tb.groups.map((g) => g.label), tb.sourceTitle === tb.sv.host && tb.sv.host !== ''], [['Server', 'Web', 'S3'], true], 'table dialog: Source groups Server, Web (URL), S3; the host is the select tooltip');
  eq(tb.table.rows.map((r) => r.name), ['data', 'tables', 'up', 'readme.txt'], 'table dialog: the root lists (the temp folder hidden), readme.txt is a table file');
  tb.go('tables');
  await until(() => tb.state === 'listed' && tb.sv.path === 'tables', 'table dialog: tables');
  eq(tb.table.rows.map((r) => [r.name, r.kind, r.live]), [['empty', 'dir', true], ['old', 'dir', true], ['b.xlsx', 'file', true], ['c.csv.gz', 'file', true], ['donors.tsv', 'file', true], ['meta.csv', 'file', true], ['pbmc.h5ad', 'file', false], ['README.md', 'file', false]], 'table dialog: table files are live (csv, tsv, gz, xlsx), the rest greyed out');
  eq(tb.crumbs, [{ label: 'Server', prefix: '' }, { label: 'tables', prefix: 'tables' }], 'table dialog: breadcrumb from "Server"');
  tb.click(tb.table.rows.find((r) => r.name === 'README.md'));
  eq([tb.sel, tb.choose('tables/README.md')], ['', null], 'table dialog: a greyed-out file is not selectable');
  tb.click(tb.table.rows.find((r) => r.name === 'meta.csv'));
  eq([tb.sel, tb.selected], ['tables/meta.csv', { name: 'meta.csv', size: 10 }], 'table dialog: a click selects, the size line');
  tb.q = 'CSV';
  eq([tb.table.rows.map((r) => r.name), tb.count], [['c.csv.gz', 'meta.csv'], '2 of 8 items'], 'table dialog: filter and count line');
  tb.q = '';
  eq(tb.choose(), { kind: 'server', path: 'tables/meta.csv', name: 'meta.csv', where: `server · ${host}/tables/` }, 'table dialog: Use table gives the contents path, the name and the source line');
  tb.go('tables/empty');
  await until(() => tb.state === 'listed' && tb.sv.path === 'tables/empty', 'table dialog: empty folder');
  eq([tb.loaded, tb.sel, tb.serverError], [0, '', null], 'table dialog: an empty folder (the dialog says "Folder is empty")');
  tb.go('tables/gone');
  await until(() => tb.state === 'error', 'table dialog: a folder that moved');
  eq([tb.serverError.title, SERVER_MISSING], [SERVER_MISSING, 'Folder not found · it may have moved'], 'table dialog: a folder that is gone');
  const realList = kb.files().list.bind(kb.files());
  kb.files().list = async (dir) => {
    if (dir === 'tables/locked') throw Object.assign(new Error('refused'), { type: 'KernelAuth' });
    return realList(dir);
  };
  tb.go('tables/locked');
  await until(() => tb.state === 'error', 'table dialog: a refused folder');
  eq(tb.serverError.title, SERVER_DENIED, 'table dialog: a folder the server refuses');
  eq(SERVER_DENIED, "Can't open this folder · permission denied on the server", 'permission wording');
  tb.go('');
  await until(() => tb.state === 'listed', 'table dialog: back to the root');
  eq(tb.serverError, null, 'table dialog: the error is gone after another folder');
  tb.pickBucket(OTHER);
  eq([tb.mode, tb.other, tb.bucket === OTHER, tb.state], ['s3', true, true, 'idle'], 'table dialog: Other bucket… leaves Server files');
  tb.pickBucket(SERVER);
  await until(() => tb.state === 'listed' && tb.mode === 'server', 'table dialog: Server files again');
  // the open dataset came from the server: starts in its folder, tagged; the link goes back there
  tb = new TableBrowser(null, 'data');
  tb.start();
  await until(() => tb.state === 'listed', 'table dialog: dataset folder');
  eq([tb.sv.path, tb.atDataset, tb.datasetLink], ['data', true, false], 'table dialog: starts in the dataset\'s folder, tagged');
  tb.go('tables');
  await until(() => tb.sv.path === 'tables' && tb.state === 'listed', 'table dialog: tables again');
  eq([tb.atDataset, tb.datasetLink], [false, true], 'table dialog: elsewhere shows the Dataset folder link');
  tb.goDataset();
  await until(() => tb.sv.path === 'data' && tb.state === 'listed', 'table dialog: back to the dataset folder');
  eq([tb.atDataset, tb.datasetLink], [true, false], 'table dialog: the link goes back');
  // no kernel connected: no Server files option, the bucket start as before
  app.backend = realBackend;
  tb = new TableBrowser(null);
  eq(tb.options.map((o) => o.value).includes(SERVER), false, 'table dialog: Server files only with a kernel');
  tb.start();
  eq([tb.mode, tb.groups.map((g) => g.label)], ['url', ['Web', 'S3']], 'table dialog: without a kernel it opens on URL, Web before S3');
  // the History row shows the table's path under the Jupyter root; the code view keeps the absolute path
  eq(rowParams('attach_metadata', { path: '/srv/root/data/pbmc/metadata.csv', on: 'barcode' }, '/srv/root'), 'path=data/pbmc/metadata.csv, on=barcode', 'History row: path relative to the Jupyter root');
  eq(rowParams('attach_metadata', { path: '/srv/root/.sclab/uploads/metadata.csv' }, '/srv/root/'), 'path=.sclab/uploads/metadata.csv', 'History row: an upload under .sclab/uploads');
  eq([rowParams('attach_metadata', { path: '/elsewhere/a.csv' }, '/srv/root'), rowParams('attach_metadata', { path: 'uploads/a.csv' }, null), rowParams('qc', { path: '/srv/root/x' }, '/srv/root')], ['path=/elsewhere/a.csv', 'path=uploads/a.csv', 'path=/srv/root/x'], 'History row: other paths and other steps stay as recorded');
  app.backend = kb;
  kb.files().list = realList;
  serverFiles.reset();
  app.backend = realBackend;

  // ---------------------------------------------------------------- the switch: app state
  await runtime.boot();
  const SRC = 'http://example.test/pbmc.h5ad';
  await dataset.prepare({ kind: 'url', url: SRC });
  await M.openPending(null);
  await until(() => !dataset.pending && !steps.busy && datasets.current, 'open pbmc');
  const NAME = datasets.current.name;
  eq(NAME, 'pbmc', 'the app has pbmc open (mock backend)');
  const fileHist = dataset.summary.history;
  const OWN = [
    { step: 'QC', params: { min_genes: 10 }, status: 'success' },
    { step: 'filter_rows', params: { mask: 'sel1', n: 3 }, status: 'success' },
    { step: 'PCA', params: {}, status: 'failed', error: 'x' },
    { step: 'Cluster', params: { resolution: 1 }, status: 'success' },
  ];
  const base = { ...dataset.summary, name: 'pbmc.h5ad', history: [...fileHist, ...OWN] };
  const reset = (src = { kind: 'url', url: SRC }) => {
    dataset.summary = base;
    dataset.source = src;
  };
  reset();

  const SMALL = { format: 'h5ad', format_label: 'AnnData .h5ad, gzip', bytes: 2e6, n_obs: 500, n_vars: 300, matrices: [{ name: 'X', nnz: 20000, dtype: 'float32', sparse: true }], obsm: [], can_cap_barcodes: false };
  const BIG = { ...SMALL, bytes: 3.1 * 2 ** 30, n_obs: 200_000, n_vars: 33_538, matrices: [{ name: 'X', nnz: 420e6, dtype: 'float32', sparse: true }] };
  const EXPORT = bytesOf(20 * 2 ** 20 + 123, 9); // three upload chunks
  const KEXPORT = bytesOf(700_000, 4);

  // the browser side: a scripted backend
  const br = { calls: [], staged: [], opened: null, replayed: [], stored: [], closed: 0, cancels: 0, info: SMALL, hist: [] };
  const browser = {
    kind: 'pyodide',
    label: 'Pyodide',
    canInterrupt: true,
    cancel: () => br.cancels++,
    cancelInstall() {},
    setS3Auth() {},
    cancelUpload() {},
    subscribe: () => () => {},
    boot: async () => ({}),
    stop: async () => ({}),
    async call(m, p) {
      br.calls.push(m);
      switch (m) {
        case 'dataset.bytes':
          return { bytes: 240 * 2 ** 20 };
        case 'dataset.origin':
          return { name: 'pbmc.h5ad', source: 'pbmc.h5ad', max_barcodes: null };
        case 'dataset.export_h5ad':
          await sleep(20); // the job card's line shows
          return { bytes: EXPORT };
        case 'selection.masks':
          return { masks: { sel1: [0, 2, 4] } };
        case 'dataset.stage': {
          const buf = Buffer.from(await p.source.file.arrayBuffer());
          br.staged.push({ name: p.source.file.name, buf });
          return { path: `/data/${p.source.file.name}`, name: p.source.file.name, bytes: buf.length };
        }
        case 'dataset.inspect':
          return br.info;
        case 'dataset.open':
          await sleep(20);
          br.opened = p;
          br.hist = p.origin ? [...base.history] : [...fileHist];
          return { ...base, history: [...br.hist] };
        case 'selection.store':
          br.stored.push(p.indices);
          return { id: `sel${10 + br.stored.length}` };
        case 'session.replay':
          await sleep(15);
          br.replayed.push(p.entries[0]);
          br.hist.push(p.entries[0]);
          return { ...base, history: [...br.hist] };
        case 'dataset.close':
          br.closed++;
          return {};
      }
      throw new Error(`browser fake: ${m}`);
    },
  };

  // the kernel side: the fake's scripted answers
  const K = { opened: null, openBytes: null, replayed: [], stored: [], dropped: [], probes: [], probe: true, info: SMALL, failAt: null, closed: 0, hist: [] };
  Object.assign(fake.handlers, {
    'dataset.bytes': () => ({ bytes: 240 * 2 ** 20 }),
    'dataset.open': (p, { files: f }) => {
      K.opened = p;
      K.openBytes = f.get(p.path) ?? null;
      K.hist = p.origin ? [...base.history] : [...fileHist];
      return { ...base, history: [...K.hist] };
    },
    'dataset.drop_temp': (p, { files: f }) => (K.dropped.push(p.path), { deleted: f.delete(p.path) }),
    'dataset.save_temp': async (p, { files: f }) => {
      await sleep(20);
      const path = `${TEMP_DIR}/k1.h5ad`;
      f.set(path, Buffer.from(KEXPORT));
      return { path, bytes: KEXPORT.length, name: 'pbmc.h5ad', source: 'pbmc.h5ad', max_barcodes: null, source_format: 'zarr', seconds: 0.1 };
    },
    'dataset.inspect': () => K.info,
    'source.probe': (p) => (K.probes.push(p.url), { ok: K.probe, status: K.probe ? 200 : 404, bytes: null, reason: K.probe ? '' : 'HTTP 404' }),
    'selection.masks': () => ({ masks: { sel1: [1, 3] } }),
    'selection.store': (p) => (K.stored.push(p.indices), { id: `sel${20 + K.stored.length}` }),
    'session.replay': async (p) => {
      await sleep(15);
      const e = p.entries[0];
      if (K.failAt === e.step) return { error: { type: 'RuntimeError', message: 'filter_rows failed' } };
      K.replayed.push(e);
      K.hist.push(e);
      return { ...base, history: [...K.hist] };
    },
    'dataset.close': () => (K.closed++, {}),
  });

  // runtime.switchBackend, as the caller wires it: ask, then swap, then afterSwitch
  let current = browser;
  const switchBackend = async (from, to) => {
    const r = await backendSwitch.request(from, to);
    if (r === 'switch') {
      current = to;
      await backendSwitch.afterSwitch(to);
    }
    return r;
  };
  const v = () => backendSwitch.view;
  const labels = () => v()?.buttons.map((b) => b.label);
  const click = (label) => {
    const b = v()?.buttons.find((x) => x.label === label);
    if (!b) throw new Error(`no button ${label}: ${JSON.stringify(labels())}`);
    if (b.disabled) throw new Error(`button ${label} is disabled`);
    b.run();
  };
  /** the job card's lines and titles while a switch runs (its own line() and the dataset job it begins) */
  let rec = null;
  const origLine = backendSwitch.line.bind(backendSwitch);
  backendSwitch.line = (t, text, p = null) => {
    if (rec && steps.datasetJobIs(t) && rec.lines.at(-1) !== text) rec.lines.push(text);
    origLine(t, text, p);
  };
  const origBegin = steps.beginDatasetJob.bind(steps);
  steps.beginDatasetJob = (d, line, onStop) => {
    if (rec) {
      rec.titles.add(d.title);
      rec.lines.push(line);
    }
    return origBegin(d, line, onStop);
  };
  const watch = () => {
    rec = { lines: [], titles: new Set() };
    const r = rec;
    return { lines: r.lines, titles: r.titles, stop: () => (rec = null) };
  };
  const tempFiles = () => [...fake.files.keys()].filter((k) => k.startsWith(`${TEMP_DIR}/`));
  const fillDisk = () => (fake.quota = [...fake.files.values()].reduce((s, b) => s + b.length, 0) + 9 * 2 ** 20);

  // ---- the confirm's Cancel: nothing happens
  {
    const p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    eq([v().title, v().line, v().notes, labels()], ['Switch to Jupyter kernel?', `${NAME} moves to the kernel · about 84\u00a0MB`, [], ['Cancel', 'Switch']], 'confirm to the kernel');
    click('Cancel');
    eq([await p, current === browser, backendSwitch.dialog], ['cancel', true, null], 'Cancel: nothing changes');
  }

  // ---- the move: browser -> kernel
  {
    fake.chunks.length = 0;
    const w = watch();
    const p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    eq(await p, 'switch', 'moved to the kernel');
    w.stop();
    eq([...w.titles], ['Moving to Jupyter kernel'], 'job title');
    ok(w.lines[0] === `Saving ${NAME}` && w.lines.includes('Uploading to the kernel · 0 of 21\u00a0MB') && w.lines.includes('Uploading to the kernel · 17 of 21\u00a0MB') && w.lines.at(-1) === 'Opening in the kernel', `job lines ${JSON.stringify(w.lines)}`);
    eq(fake.chunks.map((c) => c.chunk), [1, 2, -1], 'uploaded in 8 MB chunks');
    ok(K.opened.path.startsWith(`${TEMP_DIR}/`) && K.opened.path.endsWith('.h5ad'), 'opened from the temp folder');
    ok(K.openBytes && Buffer.compare(K.openBytes, Buffer.from(EXPORT)) === 0, 'the kernel read the exported bytes');
    eq([K.opened.name, K.opened.max_barcodes, K.opened.origin], ['pbmc.h5ad', null, { source: 'pbmc.h5ad', max_barcodes: null, source_format: null }], 'open: the name, no cap, the origin');
    eq([K.dropped.includes(K.opened.path), tempFiles()], [true, []], 'temp file deleted after opening');
    eq(lastToast(), `${NAME} moved to the kernel`, 'done toast');
    eq([dataset.summary.history.length, dataset.source], [base.history.length, { kind: 'url', url: SRC }], 'History arrived · the source link kept');
    ok(br.calls.includes('dataset.origin') && br.calls.includes('dataset.export_h5ad'), 'browser: origin and export');
  }

  // ---- the move: kernel -> browser (size check against the browser)
  {
    reset();
    const w = watch();
    const p = switchBackend(kb, browser);
    await until(() => v()?.line.includes('about'), 'confirm');
    eq([v().title, v().line, v().notes], ['Switch to the browser?', `${NAME} moves to the browser · about 84\u00a0MB`, ['Size check first · browser limit 4.3\u00a0GB']], 'confirm to the browser');
    click('Switch');
    eq(await p, 'switch', 'moved to the browser');
    w.stop();
    eq([...w.titles], ['Moving to the browser'], 'job title');
    ok(w.lines.includes('Size check') && w.lines.some((l) => l.startsWith('Downloading from the server · ')) && w.lines.at(-1) === 'Opening in the browser', `job lines ${JSON.stringify(w.lines)}`);
    eq([br.staged.length, br.staged[0].name, Buffer.compare(br.staged[0].buf, Buffer.from(KEXPORT))], [1, 'pbmc.h5ad', 0], 'the browser staged the downloaded bytes');
    eq([br.opened.staged.path, br.opened.max_barcodes, br.opened.origin], ['/data/pbmc.h5ad', null, { source: 'pbmc.h5ad', max_barcodes: null, source_format: 'zarr' }], 'browser open: staged file, origin (its format too)');
    eq([K.dropped.at(-1), tempFiles()], [`${TEMP_DIR}/k1.h5ad`, []], 'server temp deleted');
    eq(lastToast(), `${NAME} moved to the browser`, 'done toast');
  }

  // ---- Cancel mid-upload
  {
    reset();
    fake.putDelayMs = 80;
    K.opened = null;
    const p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => (steps.job.progress ?? 0) > 0 && steps.job.lastLine.startsWith('Uploading'), 'uploading');
    eq([steps.job.dataset.cancelNote, steps.job.dataset.kind], [`${NAME} stays in the browser`, 'backend'], 'Cancel note');
    steps.cancel();
    eq(await p, 'cancel', 'canceled');
    fake.putDelayMs = 0;
    await until(() => tempFiles().length === 0, 'partial upload deleted');
    eq([lastToast(), K.opened, current === browser], [`Switch canceled · ${NAME} stays in the browser`, null, true], 'cancel toast, nothing opened, no swap');
    current = browser;
  }

  // ---- the move fails (disk full): fallback, the URL probed from the kernel, replay with selections remapped
  {
    reset();
    fillDisk();
    const w = watch();
    const p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move"), 'fallback');
    eq(v().line, `Couldn't move ${NAME} · the server's disk is full`, 'fallback reason');
    await until(() => !v().notes.includes('Checking source…'), 'probe');
    eq([K.probes.at(-1), v().notes, labels()], [SRC, ['Results can differ slightly (Leiden)'], ['Cancel', 'Reopen from source and replay 3 steps']], 'reachable: replay offered');
    eq(tempFiles(), [], 'nothing left on the server');
    fake.quota = null;
    click('Reopen from source and replay 3 steps');
    eq(await p, 'switch', 'switched by replay');
    w.stop();
    ok(w.titles.has('Switching to Jupyter kernel') && w.lines.includes(`Reopening ${NAME}`) && w.lines.includes('Replaying 2/3 · filter_rows') && w.lines.includes('Replaying 3/3 · Cluster'), `replay lines ${JSON.stringify(w.lines)}`);
    eq(K.replayed.map((e) => e.step), ['QC', 'filter_rows', 'Cluster'], 'replayed the successful steps after the file');
    eq([K.stored, K.replayed[1].params], [[[0, 2, 4]], { mask: 'sel21', n: 3 }], 'stored selection carried: stored in the kernel, id remapped');
    eq([OWN[1].params.mask, K.opened.origin], ['sel1', undefined], 'History in the app untouched · a reopen, no origin');
    eq(lastToast(), 'Switched to Jupyter kernel', 'done toast');
    eq(dataset.summary.history.map((h) => h.step).slice(-3), ['QC', 'filter_rows', 'Cluster'], 'the replayed History');
    current = browser;
  }

  // ---- a replay that stops at a step: data as of the step before, the failure in History
  {
    reset();
    fillDisk();
    K.failAt = 'Cluster';
    const p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move") && !v().notes.includes('Checking source…'), 'fallback');
    fake.quota = null;
    click('Reopen from source and replay 3 steps');
    eq(await p, 'switch', 'switched (stopped replay)');
    eq(lastToast(), 'Replay stopped at Cluster · data as of filter_rows', 'stop toast');
    const a = steps.attempts.at(-1);
    eq([a.step, a.status, a.error, a.at], ['Cluster', 'failed', 'RuntimeError: filter_rows failed', dataset.summary.history.length], 'the failed step is a History attempt');
    K.failAt = null;
    current = browser;
  }

  // ---- not reachable: Export… / Switch without it
  {
    reset();
    fillDisk();
    K.probe = false;
    const p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move") && !v().notes.includes('Checking source…'), 'fallback');
    const mod = datasets.editOf(datasets.current) === 'Modified';
    eq([v().notes, labels()], [["Its source isn't reachable from the kernel", `Switch without it closes ${NAME}${mod ? ' · changes since the last export are lost' : ''}`], ['Cancel', 'Switch without it', 'Export…']], 'unreachable URL');
    eq(v().buttons[1].style, mod ? 'danger' : 'secondary', 'Switch without it: danger when modified');
    click('Cancel');
    eq(await p, 'cancel', 'cancel');
    K.probe = true;
    fake.quota = null;
  }

  // ---- S3 with credentials kept in this browser: probed from the kernel through a presigned URL (no note on the confirm);
  // its secret gone (a session-only connection after a reload): not reachable, nothing probed
  {
    const loc = { endpoint: 'http://s3.example.test', bucket: 'private', style: 'path', prefix: '' };
    const S3SRC = `${loc.endpoint}/private/data/pbmc.h5ad`;
    s3conn.connect(loc, { keyId: 'AKIDEXAMPLE', region: 'us-east-1', access: 'ro', remember: false, token: false }, { secretAccessKey: 'example-secret-for-tests' });
    kb.setS3Auth(s3conn.auths); // runtime.switchBackend hands the new backend the credentials
    reset({ kind: 'url', url: S3SRC, s3: { ...loc, prefix: 'data/' } });
    fillDisk();
    let p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    eq(v().notes, [], 'S3 with credentials: no note on the confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move") && !v().notes.includes('Checking source…'), 'fallback');
    const probed = new URL(K.probes.at(-1));
    eq(
      [probed.origin + probed.pathname, probed.searchParams.has('X-Amz-Signature'), labels()[1]],
      [S3SRC, true, 'Reopen from source and replay 3 steps'],
      'S3 with credentials: probed from the kernel, presigned; replay offered',
    );
    click('Cancel');
    eq(await p, 'cancel', 'cancel');
    fake.quota = null;
    s3conn.secrets = {}; // a reload dropped the session-only secret
    eq(s3conn.isLost(loc), true, 'credentials not kept');
    fillDisk();
    const probes = K.probes.length;
    p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move"), 'fallback');
    eq([v().notes[0], K.probes.length], ["Its source isn't reachable from the kernel", probes], 'S3 credentials not kept: not reachable, nothing probed');
    click('Cancel');
    eq(await p, 'cancel', 'cancel');
    fake.quota = null;
    s3conn.remove(loc);
    kb.setS3Auth([]);
  }

  // ---- a local file going to the kernel: not reachable, no probe
  {
    reset({ kind: 'file', file: new File([bytesOf(10)], 'pbmc.h5ad') });
    fillDisk();
    const probes = K.probes.length;
    const p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move"), 'fallback');
    eq([v().notes[0], K.probes.length], ["Its source isn't reachable from the kernel", probes], 'local file: not reachable, nothing probed');
    click('Export…');
    eq(await p, 'cancel', 'Export…: the switch is off');
    fake.quota = null;
  }

  // ---- a merge: no source
  {
    reset(null);
    fillDisk();
    const p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move"), 'fallback');
    eq(v().notes[0], 'It has no source', 'merge: no source');
    click('Cancel');
    eq(await p, 'cancel', 'cancel');
    fake.quota = null;
  }

  // ---- too large for the browser: the verdict, then the fallback; a server file is downloaded, size-checked, replayed
  {
    const srv = { kind: 'server', path: 'data/b.h5ad', name: 'b.h5ad', where: `${host}/data/`, bytes: 10 };
    reset(srv);
    K.info = BIG;
    br.staged.length = 0;
    const p = switchBackend(kb, browser);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => backendSwitch.dialog?.kind === 'size', 'size verdict');
    eq([v().title, v().line, labels(), steps.busy], ['Size check · pbmc.h5ad', 'Too large for this browser', ['Cancel'], false], 'too large: the verdict, no Open');
    click('Cancel');
    await until(() => v()?.line.startsWith("Couldn't move"), 'fallback');
    eq([v().line, v().notes, labels()], [`Couldn't move ${NAME} · too large for the browser`, ['Results can differ slightly (Leiden)', 'Downloads the source from the server · size check first'], ['Cancel', 'Reopen from source and replay 3 steps']], 'server file: download offered');
    await until(() => tempFiles().length === 0, 'temp dropped');
    // the downloaded source is too large as well: Cancel stays on the kernel
    br.info = BIG;
    click('Reopen from source and replay 3 steps');
    await until(() => backendSwitch.dialog?.kind === 'size', 'size verdict of the source');
    eq([v().title, br.staged.at(-1).name, br.staged.at(-1).buf.length], ['Size check · b.h5ad', 'b.h5ad', 10], 'source downloaded from the server, then checked');
    click('Cancel');
    eq([await p, lastToast()], ['cancel', 'Switch canceled · stays on the kernel'], 'too large: stays on the kernel');
    // it fits: replayed in the browser, selections from the kernel
    br.info = SMALL;
    const w = watch();
    const p2 = switchBackend(kb, browser);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => backendSwitch.dialog?.kind === 'size', 'size verdict');
    click('Cancel');
    await until(() => v()?.line.startsWith("Couldn't move"), 'fallback');
    click('Reopen from source and replay 3 steps');
    eq(await p2, 'switch', 'switched to the browser by replay');
    w.stop();
    ok(w.lines.includes(`Downloading ${NAME} from ${host}`) && w.lines.includes('Size check') && w.lines.includes('Replaying 3/3 · Cluster'), `lines ${JSON.stringify(w.lines)}`);
    eq([br.stored, br.replayed.map((e) => e.step), br.replayed[1].params.mask], [[[1, 3]], ['QC', 'filter_rows', 'Cluster'], 'sel11'], 'replayed in the browser, selection remapped');
    eq(lastToast(), 'Switched to the browser', 'done toast');
    K.info = SMALL;
  }

  // ---- through runtime.switchBackend itself: it asks, takes over, disposes the old backend, then afterSwitch
  {
    reset();
    K.info = SMALL;
    let disposed = 0;
    browser.dispose = async () => void disposed++;
    browser.boot = async () => ({ sclab: '0.5.0.dev60', python: '3.14', pyodide: '314.0.7', memory_limit: 4 * 2 ** 30 });
    // the app's other calls on the kernel (steps.list, workflows, results…): the mock's answers
    const mockB = runtime.backend;
    fake.fallback = (m, q) => mockB.call(m, q);
    runtime.backend = browser;
    const kernels = [];
    backendFactories.kernel = (profile) => {
      const k = new KernelBackend(profile, {
        appVersion: APP,
        sources: async () => appFiles,
        timeout: 5000,
        deps: { storage: memStorage(), cookie: () => '', pageOrigin: 'http://localhost:5173', backoff: [20, 20], navigationType: () => 'navigate' },
      });
      kernels.push(k);
      return k;
    };
    backendFactories.pyodide = () => browser;
    const n0 = toasts.msgs.length;
    const p = runtime.switchBackend({ kind: 'kernel', profile: prof() });
    await until(() => v()?.line.includes('about'), 'confirm (runtime)');
    click('Switch');
    eq(await p, 'switch', 'runtime.switchBackend: moved');
    const k2 = kernels[0];
    eq([runtime.backend === k2, disposed, runtime.conn.state], [true, 1, 'connected'], 'the kernel took over, the browser backend disposed');
    eq(toasts.msgs.slice(n0).map((m) => m.text), [`${NAME} moved to the kernel`], "one toast: the move's (none from runtime)");
    eq(dataset.summary.history.length, base.history.length, "the app's summary is the moved one");

    // the kernel restarts on its own (no data): Reopen reopens the source on the kernel (a URL it downloads) and replays
    fake.crash([...fake.kernels.keys()].at(-1)); // the runtime's kernel (the newest)
    await until(() => runtime.conn.state === 'restarted', 'kernel restarted');
    eq(lastToast(), 'Kernel restarted · no data', 'restart toast');
    K.replayed.length = 0;
    kernelUi.reopen(); // right away: the calls wait for the kernel's handshake
    await until(() => !steps.busy && runtime.conn.state === 'connected', 'reopened', 20000);
    eq([lastToast(), K.opened.path, K.replayed.map((e) => e.step)], [`Reopened ${base.name}`, `${TEMP_DIR}/u.h5ad`, ['QC', 'filter_rows', 'Cluster']], 'Reopen on the kernel: the URL fetched by the kernel, History replayed, connected again');
    // a server file: staged in place
    dataset.source = { kind: 'server', path: 'data/b.h5ad', name: 'b.h5ad', where: `${host}/data/`, bytes: 10 };
    fake.crash([...fake.kernels.keys()].at(-1));
    await until(() => runtime.conn.state === 'restarted', 'kernel restarted again');
    kernelUi.reopen();
    await until(() => !steps.busy && runtime.conn.state === 'connected', 'reopened (server file)', 20000);
    eq([lastToast(), K.opened.path], [`Reopened ${base.name}`, 'data/b.h5ad'], 'Reopen of a server file: opened in place');

    // and back to the browser through runtime
    reset();
    const p2 = runtime.switchBackend({ kind: 'pyodide' });
    await until(() => v()?.line.includes('about'), 'confirm (runtime, back)');
    click('Switch');
    eq([await p2, runtime.backend === browser], ['switch', true], 'runtime.switchBackend: moved back');
    eq(lastToast(), `${NAME} moved to the browser`, 'moved back toast');
    current = browser;
  }

  // ---- Switch without it: the dataset closes
  {
    reset({ kind: 'file', file: new File([bytesOf(10)], 'pbmc.h5ad') });
    fillDisk();
    const id = datasets.currentId;
    const p = switchBackend(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move"), 'fallback');
    click('Switch without it');
    eq(await p, 'switch', 'switched without the dataset');
    eq([datasets.currentId, dataset.summary, lastToast()], [null, null, `Switched to Jupyter kernel · ${NAME} closed`], 'closed');
    ok(datasets.rec(id)?.edit === '' || !datasets.rec(id), 'left behind (not loaded, or gone without a source)');
    fake.quota = null;
  }

  ok(!seen.join('\n').includes(TOKEN), 'no token in any error');
  console.log(`test-kernel-move: ${n} checks passed`);
} finally {
  await fake.close();
  probeSrv.close();
}
process.exit(0);
