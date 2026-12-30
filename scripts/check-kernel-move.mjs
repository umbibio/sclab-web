// Real-backend end-to-end check of the backend switch (state/backendSwitch.svelte.ts): Python in the browser (Pyodide in
// Node on the self-hosted bundle public/pyodide/, the worker's dataset paths mirrored: export through MEMFS, staging a
// File, dataset.open of a staged file with its origin) and a REAL Jupyter Server (the `sclab-web` command of
// .venv-kernel, 127.0.0.1, a random port and token, root_dir a temp dir holding a copy of the dataset), driven through
// the app's own modules bundled for Node (backendSwitch, the contents API client, KernelBackend; the app's other state
// on the mock backend). The kernel's fetch is a cross-origin isolated page's (scripts/browser-fetch.mjs: CORS and COEP
// applied to the real server's answers; the server allows http://localhost:5173). The kernel runs this checkout's Python (the app's version is forced to differ: sources pushed).
// The server is started and stopped within this command. Synthetic data only.
//
//   node scripts/check-kernel-move.mjs <synthetic.h5ad>   (or SCLAB_SYNTHETIC=<file>; SCLAB_KERNEL_VENV=<venv>)
//
// 1 the browser opens the file, runs QC, Preprocess, PCA, Neighbors, Cluster, stores two selections and keeps one;
// 2 the move to the kernel (export, chunked upload to sclab-web-tmp/, open with the origin, temp deleted): summary,
//   History, stored selections and the origin identical; 3 the move back (save_temp, size check, download through the
//   comm (dataset.read_file), open in the browser): identical again; 4 the fallback to the kernel (the move made to fail): reopen
//   the server file and replay, the stored selection remapped, the same cells kept; 5 the fallback to the browser:
//   download the server file, size check, replay; 6 no temp file left; the token in no console line, error or REST
//   URL; 7 a replay that stops (a refusal forced on the kernel): the app on the kernel's data as it is; 8 failures as the
//   page sees the real server: a wrong token, an origin not allowed, nothing there.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { browserFetch, reachFrom } from './browser-fetch.mjs';
import { rpcReply } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = process.argv[2] ?? process.env.SCLAB_SYNTHETIC;
if (!data || !existsSync(data)) {
  console.error('usage: node scripts/check-kernel-move.mjs <synthetic.h5ad>   (or SCLAB_SYNTHETIC=<file>)');
  process.exit(2);
}
const venv = process.env.SCLAB_KERNEL_VENV ?? join(root, '.venv-kernel');
if (!existsSync(join(venv, 'bin/sclab-web'))) {
  console.error(`no ${venv} (node scripts/kernel-env.mjs)`);
  process.exit(2);
}
const TOKEN = randomBytes(24).toString('hex');
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'check-move-'));

// ---------------------------------------------------------------- output; the token must not be in any of it
const printed = [];
const real = {};
for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
  real[m] = console[m].bind(console);
  console[m] = (...a) => {
    printed.push(a.map(String).join(' '));
    real[m](...a);
  };
}
const t0 = performance.now();
const lap = (w) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1).padStart(5)} s] ${w}`);
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  console.log(`ok · ${w}`);
};
const same = (got, want, w) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  assert(ok, ok ? w : `${w}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};
/** a filter_rows mask param: a stored id, or sclab's embedded record {id, n_obs, bits} */
const maskId = (m) => (typeof m === 'string' ? m : m?.id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 600_000) => {
  const t = Date.now();
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error(`FAILED: ${what} · timed out`);
    await sleep(20);
  }
};

// ---------------------------------------------------------------- the real Jupyter Server
const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });
const rootDir = join(tmp, 'root');
mkdirSync(rootDir);
const FILE = basename(data);
copyFileSync(data, join(rootDir, FILE));
const port = await freePort();
const base = `http://127.0.0.1:${port}/`;
const logPath = join(tmp, 'server.log');
const scrubTok = (s) => String(s).split(TOKEN).join('[redacted]');
const logFd = openSync(logPath, 'w');
const server = spawn(
  join(venv, 'bin/sclab-web'),
  ['--no-browser', '--ip', '127.0.0.1', '--port', String(port), '--ServerApp.port_retries=0', `--ServerApp.root_dir=${rootDir}`, '--ServerApp.allow_origin=http://localhost:5173'],
  {
    cwd: tmp,
    env: {
      ...process.env,
      JUPYTER_TOKEN: TOKEN,
      JUPYTER_CONFIG_DIR: join(tmp, 'config'),
      JUPYTER_DATA_DIR: join(tmp, 'data'),
      JUPYTER_RUNTIME_DIR: join(tmp, 'runtime'),
      IPYTHONDIR: join(tmp, 'ipython'),
      PATH: `${join(venv, 'bin')}:${process.env.PATH}`,
    },
    stdio: ['ignore', logFd, logFd],
  },
);
let serverExit = null;
server.on('exit', (code, sig) => (serverExit = { code, sig }));
const stopServer = async () => {
  if (serverExit) return;
  server.kill('SIGTERM');
  for (let i = 0; i < 150 && !serverExit; i++) await sleep(100);
  if (!serverExit) server.kill('SIGKILL');
  for (let i = 0; i < 50 && !serverExit; i++) await sleep(100);
};
const serverLog = () => scrubTok(existsSync(logPath) ? readFileSync(logPath, 'utf8') : '');
const tempDir = join(rootDir, 'sclab-web-tmp');
const tempLeft = () => (existsSync(tempDir) ? readdirSync(tempDir) : []);

let failed = null;
try {
  for (let i = 0; ; i++) {
    if (serverExit) throw new Error(`the Jupyter server exited at start-up\n${serverLog()}`);
    try {
      const r = await fetch(`${base}api/status`, { headers: { Authorization: `token ${TOKEN}` } });
      if (r.ok) break;
    } catch {
      /* not listening yet */
    }
    if (i > 300) throw new Error(`the Jupyter server did not start\n${serverLog()}`);
    await sleep(100);
  }
  lap(`Jupyter Server up on 127.0.0.1:${port}, root_dir holds ${FILE}`);

  // ---------------------------------------------------------------- the app's modules, bundled for Node
  const out = join(tmp, 'bundle');
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    plugins: [svelte()],
    resolve: { conditions: ['browser'] },
    build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-move.entry.ts'), formats: ['es'], fileName: 'move' } },
  });
  globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, cookie: '' };
  const M = await import(pathToFileURL(join(out, 'move.js')).href);
  const { KernelBackend, backendSwitch, dataset, runtime, steps, toasts, log } = M;
  const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;

  // ---------------------------------------------------------------- Python in the browser: Pyodide, the worker's paths
  const pyBase = join(root, 'public/pyodide') + '/';
  const manifest = JSON.parse(readFileSync(pyBase + 'manifest.json', 'utf8'));
  const { loadPyodide } = await import(pathToFileURL(pyBase + 'pyodide.mjs').href);
  const py = await loadPyodide({ indexURL: pyBase, lockFileURL: pyBase + 'sclab-lock.json', packageBaseUrl: pyBase });
  await py.loadPackage(manifest.packages, { messageCallback: () => {} });
  py.FS.mkdirTree('/home/pyodide/sclab_web');
  const pydir = join(root, 'src/py/sclab_web');
  for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`/home/pyodide/sclab_web/${f}`, readFileSync(join(pydir, f), 'utf8'));
  await py.runPythonAsync('import sclab, sclab_web');
  const rpc = async (method, params = {}) => {
    const res = JSON.parse(await rpcReply(py, method, params));
    if (!res.ok) throw Object.assign(new Error(res.error.message), { name: res.error.type });
    return res.result;
  };
  await rpc('packages.offer', { optional: manifest.optional ?? {} });
  lap('Pyodide ready');
  const hooks = { failExport: false };
  /** The PyodideBackend as the switch uses it: worker.ts's route for these methods, the rest straight to rpc. */
  const browser = {
    kind: 'pyodide',
    label: 'Pyodide',
    canInterrupt: false,
    cancel() {},
    cancelInstall() {},
    setS3Auth() {},
    cancelUpload() {},
    subscribe: () => () => {},
    boot: async () => ({}),
    stop: async () => ({}),
    async call(method, params = {}) {
      if (method === 'dataset.export_h5ad') {
        if (hooks.failExport) throw Object.assign(new Error('forced for the check'), { name: 'MemoryError' });
        const path = '/export/dataset.h5ad';
        py.FS.mkdirTree('/export');
        try {
          await rpc('dataset.export_h5ad', { path });
          return { bytes: py.FS.readFile(path) };
        } finally {
          try {
            py.FS.unlink(path);
          } catch {
            /* never written */
          }
        }
      }
      if (method === 'dataset.stage') {
        const f = params.source.file;
        const bytes = new Uint8Array(await f.arrayBuffer());
        py.FS.mkdirTree('/data');
        for (const n of py.FS.readdir('/data')) if (n !== '.' && n !== '..') py.FS.unlink(`/data/${n}`);
        const path = `/data/${f.name.replace(/[/\\]/g, '_')}`;
        py.FS.writeFile(path, bytes);
        return { path, name: f.name, bytes: bytes.byteLength };
      }
      if (method === 'dataset.open' && params.staged)
        return rpc('dataset.open', { path: params.staged.path, name: params.staged.name, max_barcodes: params.max_barcodes ?? null, workflow: params.workflow ?? null, ...(params.origin ? { origin: params.origin } : {}) });
      return rpc(method, params);
    },
  };

  // ---------------------------------------------------------------- the kernel (this checkout's Python, pushed)
  const memStorage = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  const files = Object.fromEntries(readdirSync(pydir).filter((f) => f.endsWith('.py')).map((f) => [f, readFileSync(join(pydir, f), 'utf8')]));
  // the page at the allowed origin; every URL it requests is kept (none may hold the token: the socket's is not a fetch)
  const PAGE = 'http://localhost:5173';
  const urls = [];
  const pageFetch = (origin) => {
    const f = browserFetch({ origin });
    const g = (u, i) => (urls.push(String(u)), f(u, i));
    g.log = f.log;
    return g;
  };
  const page = pageFetch(PAGE);
  const kb = new KernelBackend(
    { baseUrl: base, auth: { kind: 'token', token: TOKEN }, sameOrigin: false },
    { appVersion: '0.1.0-dev.9998', sources: async () => files, timeout: 600_000, deps: { fetch: page, reach: reachFrom(), storage: memStorage(), cookie: () => '', pageOrigin: PAGE, navigationType: () => 'navigate' } },
  );
  await kb.boot(() => {});
  assert(kb.module !== 'sclab_web', `the kernel runs this checkout's Python (pushed as ${kb.module})`);
  const kcall = kb.call.bind(kb);
  // failSave: dataset.save_temp fails; replay: rewrites the entries of a session.replay (part 7 forces a refusal)
  const khooks = { failSave: false, replay: null };
  kb.call = (m, p, o) => {
    if (m === 'dataset.save_temp' && khooks.failSave) return Promise.reject(Object.assign(new Error('forced for the check'), { name: 'OSError' }));
    if (m === 'session.replay' && khooks.replay) return kcall(m, { ...p, entries: p.entries.map(khooks.replay) }, o);
    return kcall(m, p, o);
  };
  lap('kernel ready');

  // ================================================================ 1. the browser's session
  const sf = new File([readFileSync(data)], FILE);
  const staged = await browser.call('dataset.stage', { source: { kind: 'file', file: sf } });
  let s = await browser.call('dataset.open', { staged, max_barcodes: null, workflow: 'standard' });
  // Preprocess with the HVG method seurat here (part 7 replays the default, seurat_v3_paper)
  const PARAMS = { preprocess: { hvg_methods: ['seurat'] } };
  for (const step of ['qc', 'preprocess', 'pca', 'neighbors', 'cluster']) s = (await rpc('step.run', { step, params: PARAMS[step] ?? {} })).summary;
  const keep = Array.from({ length: s.n_obs }, (_, i) => i).filter((i) => i % 3 !== 0);
  const { id: sel } = await rpc('selection.store', { indices: keep });
  s = (await rpc('step.run', { step: 'filter_rows', params: { mask: sel, n: keep.length } })).summary;
  const { id: sel2 } = await rpc('selection.store', { indices: [0, 1, 2, 5, 8] });
  const core = (x) => ({ name: x.name, n_obs: x.n_obs, n_vars: x.n_vars, obs: x.obs.map((c) => c.name), obsm: x.obsm, history: x.history });
  const B0 = core(s);
  const masks0 = (await rpc('selection.masks')).masks;
  assert(s.n_obs === keep.length && B0.history.length === 6 && Object.keys(masks0).length === 2, `1. browser: ${s.n_obs} × ${s.n_vars} · ${B0.history.map((h) => h.step).join(', ')} · selections ${Object.keys(masks0).join(', ')} (${sel}, ${sel2})`);
  const origin0 = await rpc('dataset.origin');

  // the app: the dataset is open in the browser, from a file on the Jupyter server (the fallbacks reopen it)
  await runtime.boot();
  const src = { kind: 'server', path: FILE, name: FILE, where: `127.0.0.1:${port}/`, bytes: statSync(data).size };
  dataset.adopt({ source: src, info: null, maxBarcodes: null, summary: s, openHistLen: 0, openSecs: null, openShape: null });
  const v = () => backendSwitch.view;
  const click = (label) => {
    const b = v()?.buttons.find((x) => x.label === label);
    if (!b || b.disabled) throw new Error(`no button ${label}: ${JSON.stringify(v()?.buttons.map((x) => x.label))}`);
    b.run();
  };
  const lines = [];
  const origLine = backendSwitch.line.bind(backendSwitch);
  backendSwitch.line = (t, text, p = null) => {
    if (lines.at(-1) !== text) lines.push(text);
    origLine(t, text, p);
  };
  const switchBackend = async (from, to, then) => {
    lines.length = 0;
    const p = backendSwitch.request(from, to);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    if (then) await then();
    const r = await p;
    if (r === 'switch') await backendSwitch.afterSwitch(to);
    return r;
  };

  // ================================================================ 2. the move to the kernel
  {
    const t = performance.now();
    same(await switchBackend(browser, kb), 'switch', '2. moved to the kernel');
    lap(`move to the kernel: ${((performance.now() - t) / 1000).toFixed(1)} s · ${lines.filter((l) => !/ \d+ of /.test(l) || / 0 of /.test(l)).join(' → ')}`);
    const k = await kb.call('dataset.summary', {});
    same(core(k), B0, '2. kernel: summary and History identical');
    same((await kb.call('selection.masks', {})).masks, masks0, '2. kernel: stored selections identical');
    same(await kb.call('dataset.origin', {}), origin0, '2. kernel: the origin is the original file');
    same(core(dataset.summary), B0, "2. the app's summary is the kernel's");
    same(tempLeft(), [], '2. temp file deleted after opening');
    same(lastToast(), `${FILE} moved to the kernel`, '2. done toast');
  }

  // ================================================================ 3. the move back to the browser
  {
    const t = performance.now();
    same(await switchBackend(kb, browser), 'switch', '3. moved to the browser');
    lap(`move to the browser: ${((performance.now() - t) / 1000).toFixed(1)} s · ${lines.filter((l) => !/ \d+ of /.test(l) || / 0 of /.test(l)).join(' → ')}`);
    assert(lines.includes('Size check'), '3. size check before the download');
    same(core(await rpc('dataset.summary')), B0, '3. browser: summary and History identical');
    same((await rpc('selection.masks')).masks, masks0, '3. browser: stored selections identical');
    same(await rpc('dataset.origin'), origin0, '3. browser: the origin is the original file');
    same(tempLeft(), [], '3. server temp file deleted');
  }

  // ================================================================ 4. the fallback to the kernel: reopen the server file, replay
  {
    hooks.failExport = true;
    lines.length = 0;
    const p = backendSwitch.request(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move"), 'fallback');
    same([v().line, v().notes], [`Couldn't move ${FILE} · forced for the check`, ['Results can differ slightly (Leiden)']], '4. fallback: reason, what can differ');
    click('Reopen from source and replay 6 steps');
    same(await p, 'switch', '4. switched by replay');
    const err4 = log.errors.at(-1);
    if (lastToast() !== 'Switched to Jupyter kernel') console.log(`toast: ${lastToast()}\n${err4?.where}: ${err4?.type}: ${err4?.message}\n${err4?.traceback ?? ''}`);
    await backendSwitch.afterSwitch(kb);
    hooks.failExport = false;
    const k = await kb.call('dataset.summary', {});
    same([k.n_obs, k.n_vars, k.history.map((h) => [h.step, h.status])], [B0.n_obs, B0.n_vars, B0.history.map((h) => [h.step, h.status])], '4. kernel: the same shape and History after the replay');
    const km = (await kb.call('selection.masks', {})).masks;
    const fr = k.history.find((h) => h.step === 'filter_rows');
    const mid = maskId(fr.params.mask);
    assert(JSON.stringify(km[mid]) === JSON.stringify(keep), `4. the stored selection travelled: ${sel} → ${mid} in the kernel, the same ${keep.length} cells`);
    same(lastToast(), 'Switched to Jupyter kernel', '4. done toast');
    assert(lines.includes('Replaying 6/6 · filter_rows') || lines.some((l) => l.startsWith('Replaying 6/6')), `4. replay lines: ${lines.join(' → ')}`);
  }

  // ================================================================ 5. the fallback to the browser: download the server file, size check, replay
  {
    khooks.failSave = true;
    lines.length = 0;
    const p = backendSwitch.request(kb, browser);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move"), 'fallback');
    same(v().notes, ['Results can differ slightly (Leiden)', 'Downloads the source from the server · size check first'], '5. fallback to the browser: download offered');
    click('Reopen from source and replay 6 steps');
    same(await p, 'switch', '5. switched by replay');
    await backendSwitch.afterSwitch(browser);
    khooks.failSave = false;
    const b = await rpc('dataset.summary');
    same([b.n_obs, b.n_vars, b.history.map((h) => [h.step, h.status])], [B0.n_obs, B0.n_vars, B0.history.map((h) => [h.step, h.status])], '5. browser: the same shape and History after the replay');
    const bm = (await rpc('selection.masks')).masks;
    const bid = maskId(b.history.find((h) => h.step === 'filter_rows').params.mask);
    assert(JSON.stringify(bm[bid]) === JSON.stringify(keep), `5. the stored selection travelled: ${bid} in the browser, the same ${keep.length} cells`);
    assert(lines.includes(`Downloading ${FILE} from 127.0.0.1:${port}`) && lines.includes('Size check'), `5. lines: ${lines.filter((l) => !/ \d+ of /.test(l)).join(' → ')}`);
  }

  // ================================================================ 8. failures as the page sees the real server
  {
    const bootErr = async (profile, origin) => {
      const b = new KernelBackend(profile, { appVersion: '0.1.0-dev.9998', sources: async () => files, timeout: 30_000, deps: { fetch: pageFetch(origin), reach: reachFrom(), storage: null, cookie: () => '', pageOrigin: origin, backoff: [10], navigationType: () => 'navigate' } });
      try {
        await b.boot(() => {});
      } catch (e) {
        b.detach?.();
        return e;
      }
      throw new Error('FAILED: 8. the boot should have failed');
    };
    const kernelsBefore = (await (await fetch(`${base}api/kernels`, { headers: { Authorization: `token ${TOKEN}` } })).json()).length;
    let e = await bootErr({ baseUrl: base, auth: { kind: 'token', token: 'not-the-token' }, sameOrigin: false }, PAGE);
    same([e.type, e.message], ['KernelAuth', `The Jupyter server at 127.0.0.1:${port} refused the token`], '8. a wrong token (its 403 unreadable to the page): KernelAuth');
    e = await bootErr({ baseUrl: base, auth: { kind: 'token', token: TOKEN }, sameOrigin: false }, 'http://localhost:9999');
    same([e.type, e.message], ['KernelOrigin', `The Jupyter server at 127.0.0.1:${port} doesn't allow this page · --ServerApp.allow_origin=http://localhost:9999`], '8. another page origin: KernelOrigin');
    const closed = await freePort();
    e = await bootErr({ baseUrl: `http://127.0.0.1:${closed}/`, auth: { kind: 'token', token: TOKEN }, sameOrigin: false }, PAGE);
    same([e.type, e.message], ['KernelUnreachable', `Can't reach the Jupyter server at 127.0.0.1:${closed}`], "8. nothing there: KernelUnreachable");
    const kernelsAfter = (await (await fetch(`${base}api/kernels`, { headers: { Authorization: `token ${TOKEN}` } })).json()).length;
    same(kernelsAfter, kernelsBefore, '8. the failed boots started no kernel');
    const nc = pageFetch(PAGE);
    let blocked = false;
    await nc(`${base}api`, { mode: 'no-cors' }).catch(() => (blocked = true));
    same([blocked, nc.log], [true, [['GET', '/api', 'coep']]], "8. the page's own no-cors probe: blocked by COEP (the server sends no CORP)");
    // the moves above (1-5), as the page made them
    same(urls.filter((u) => u.includes(TOKEN) || u.includes('token=')), [], '8. no REST URL of the moves holds the token');
    assert(urls.some((u) => u.includes('/api/contents/')) && !urls.some((u) => u.includes('/files/')), '8. uploads through the contents API, downloads through the comm (no files/)');
    same(page.log.filter(([, , r]) => r !== 'ok'), [], '8. the page could read every answer of the moves');
  }

  // ================================================================ 7. a replay that stops: the data as it is
  // The browser's default Preprocess (seurat_v3_paper) replays on the kernel (scikit-misc there; sclab 0.5.0.dev61 would
  // refuse it up front where it is not: tests/py/test_kernel_move.py). The stop is forced: the PCA entry the kernel gets
  // names a step its dashboard lacks, so sclab refuses it before applying anything, and the app lands on the kernel's data
  // as it is (QC, Preprocess), the refused step a failed attempt.
  {
    const st2 = await browser.call('dataset.stage', { source: { kind: 'file', file: sf } });
    let s2 = await browser.call('dataset.open', { staged: st2, max_barcodes: null, workflow: 'standard' });
    for (const step of ['qc', 'preprocess', 'pca']) s2 = (await rpc('step.run', { step, params: {} })).summary;
    dataset.adopt({ source: src, info: null, maxBarcodes: null, summary: s2, openHistLen: 0, openSecs: null, openShape: null });
    const pcaStep = s2.history[2].step;
    hooks.failExport = true;
    khooks.replay = (e) => (e.step === pcaStep ? { ...e, step: `${pcaStep} not here` } : e);
    const p = backendSwitch.request(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    click('Switch');
    await until(() => v()?.line.startsWith("Couldn't move"), 'fallback');
    click('Reopen from source and replay 3\u00a0steps');
    same(await p, 'switch', '7. switched (the replay stops)');
    await backendSwitch.afterSwitch(kb);
    hooks.failExport = false;
    khooks.replay = null;
    const err = log.errors.at(-1);
    assert(/nothing was applied/.test(err?.message ?? '') && /not a step of this dashboard/.test(err?.message ?? ''), `7. sclab refused the replay up front: ${err?.message?.replace(/\n/g, ' · ')}`);
    const label = steps.historyLabel(pcaStep);
    same(lastToast(), `Replay stopped at ${label} · not a step of this dashboard`, '7. stop toast: sclab\'s reason');
    const k = await kb.call('dataset.summary', {});
    same(core(dataset.summary), core(k), "7. the app's summary is the kernel's data as it is");
    same(k.history.map((h) => [h.step, h.status]), [['QC', 'success'], ['Preprocess', 'success']], '7. kernel: QC and Preprocess applied, nothing of the refused step');
    same(k.history[1].params.hvg_methods, s2.history[1].params.hvg_methods, `7. the browser's default Preprocess replayed as recorded (${JSON.stringify(s2.history[1].params.hvg_methods)})`);
    const a = steps.attempts.at(-1);
    same([a?.step, a?.status, a?.at], [pcaStep, 'failed', k.history.length], '7. the refused step is a failed History attempt after Preprocess');
  }

  // ================================================================ 6. cleanup, the token
  same(tempLeft(), [], '6. no temp file on the server');
  assert(!steps.busy, '6. no job left running');
  await kb.shutdown?.();
  assert(!JSON.stringify(printed).includes(TOKEN), '6. the token in no console line');
  lap('all checks passed');
} catch (e) {
  failed = e;
} finally {
  await stopServer();
  if (failed) {
    console.error(scrubTok(failed.stack ?? failed));
    console.error('--- server log (token redacted), tail ---\n' + serverLog().split('\n').slice(-40).join('\n'));
  }
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
