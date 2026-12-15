// Real-backend check of JupyterLab next to the app and a notebook on the app's kernel: the `sclab-web` command of a venv
// with JupyterLab (the `lab` extra; NOT .venv-kernel: `node scripts/kernel-env.mjs --lab --venv $TMPDIR/lab-venv`), on
// 127.0.0.1, a random free port, a throwaway token (a file made under umask 077 in $TMPDIR, passed by environment),
// root_dir a temp dir with a synthetic dataset in data/. The app's state (state/lab.svelte.ts with the actual
// KernelBackend, bundled for Node) drives it; a second kernel socket of another session stands in for JupyterLab's
// notebook. The server is started and stopped within this command. Synthetic data only.
//
//   npm run build:kernel                                       once (/sclab/ serves the build)
//   npm run check:kernel-lab -- --venv $TMPDIR/lab-venv        (or SCLAB_LAB_VENV)
//
// Checks: /lab answers (JupyterLab), /sclab/'s profile says lab "/lab"; Open in JupyterLab's URL; Open a notebook on
// this kernel writes data/<dataset>-live.ipynb and a session binds it to the app's kernel id; the notebook's session
// runs its first cell (live.adata()) and changes the data: the app sees "Kernel busy · notebook running", an app call
// waits ("Waiting for the notebook") and runs after; the change comes back as the outside event, the summary refreshed
// with History's row "Changed outside the app" (what changed, the notebook's name), the generated code's comment line;
// Cancel both while the notebook's cell sleeps: the app call canceled unsent, the cell interrupted (KeyboardInterrupt);
// a restart from the notebook's side: "The notebook restarted the kernel", then "Kernel data lost · Reopen the
// dataset"; the token in no URL the app opened, no toast, no console line.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({ options: { venv: { type: 'string', default: process.env.SCLAB_LAB_VENV ?? '' } } });
const venv = args.venv && resolve(args.venv);
if (!venv || !existsSync(join(venv, 'bin/sclab-web'))) {
  console.error('usage: npm run check:kernel-lab -- --venv <venv with sclab-web[lab]>   (node scripts/kernel-env.mjs --lab --venv $TMPDIR/lab-venv)');
  process.exit(2);
}
if (spawnSync(join(venv, 'bin/python'), ['-c', 'import jupyterlab'], { stdio: 'ignore' }).status !== 0) {
  console.error(`no JupyterLab in ${venv} (the lab extra)`);
  process.exit(2);
}
const APP = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;

// the throwaway token: a file only this user can read (umask 077), in a private temp dir
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'check-kernel-lab-'));
const oldMask = process.umask(0o077);
const tokenFile = join(tmp, 'token');
writeFileSync(tokenFile, randomBytes(24).toString('hex'), { mode: 0o600 });
process.umask(oldMask);
const TOKEN = readFileSync(tokenFile, 'utf8').trim();

const printed = [];
const real = {};
for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
  real[m] = console[m].bind(console);
  console[m] = (...a) => {
    printed.push(a.map(String).join(' '));
    real[m](...a);
  };
}
const scrubTok = (s) => String(s).split(TOKEN).join('[redacted]');
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  console.log(`ok · ${w}`);
};
const same = (got, want, w) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  assert(ok, ok ? w : `${w}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, what, ms = 30000) => {
  const t = Date.now();
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error(`FAILED: ${what} · timed out`);
    await sleep(20);
  }
  console.log(`ok · ${what}`);
};

// ---------------------------------------------------------------- synthetic data, the server
const rootDir = join(tmp, 'root');
mkdirSync(join(rootDir, 'data'), { recursive: true });
const gen = spawnSync(
  join(venv, 'bin/python'),
  [
    '-c',
    [
      'import sys, numpy as np, pandas as pd, scipy.sparse as sp, anndata as ad',
      'rng = np.random.default_rng(7)',
      'X = sp.csr_matrix(rng.poisson(1.0, size=(300, 80)).astype(np.float32))',
      'obs = pd.DataFrame({"group": pd.Categorical(["a", "b", "c"] * 100)}, index=[f"c{i}" for i in range(300)])',
      'ad.AnnData(X, obs=obs, var=pd.DataFrame(index=[f"g{i}" for i in range(80)])).write_h5ad(sys.argv[1])',
    ].join('\n'),
    join(rootDir, 'data', 'pbmc-12k.h5ad'),
  ],
  { encoding: 'utf8' },
);
if (gen.status !== 0) throw new Error(`synthetic data: ${gen.stderr}`);

const port = await new Promise((res, rej) => {
  const s = createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => res(port));
  });
});
const base = `http://127.0.0.1:${port}/`;
const logPath = join(tmp, 'server.log');
const env = {
  ...process.env,
  JUPYTER_TOKEN: TOKEN,
  JUPYTER_CONFIG_DIR: join(tmp, 'config'),
  JUPYTER_DATA_DIR: join(tmp, 'jdata'),
  JUPYTER_RUNTIME_DIR: join(tmp, 'runtime'),
  IPYTHONDIR: join(tmp, 'ipython'),
  PATH: `${join(venv, 'bin')}:${process.env.PATH}`,
};
const logFd = openSync(logPath, 'w');
const server = spawn(join(venv, 'bin/sclab-web'), ['--no-browser', '--ip', '127.0.0.1', '--port', String(port), '--ServerApp.port_retries=0', `--ServerApp.root_dir=${rootDir}`], {
  cwd: rootDir,
  env,
  stdio: ['ignore', logFd, logFd],
});
let serverExit = null;
server.on('exit', (code, sig) => (serverExit = { code, sig }));
const stopServer = async () => {
  if (serverExit) return;
  server.kill('SIGTERM');
  for (let i = 0; i < 100 && !serverExit; i++) await sleep(100);
  if (!serverExit) server.kill('SIGKILL');
};
const serverLog = () => scrubTok(existsSync(logPath) ? readFileSync(logPath, 'utf8') : '');
const H = { Authorization: `token ${TOKEN}` };
const api = async (method, path, body) => {
  const r = await fetch(base + path, { method, headers: { ...H, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await r.text();
  return { status: r.status, body: t ? (r.headers.get('content-type')?.includes('json') ? JSON.parse(t) : t) : null };
};

/** Another client of the kernel, as JupyterLab's notebook: its own session id; runs code, reads its replies. */
function labClient(kernelId) {
  const session = randomUUID();
  // a Node test client: Jupyter's own ?token= on the socket (never printed)
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/kernels/${kernelId}/channels?session_id=${session}&token=${TOKEN}`);
  const replies = new Map();
  ws.onmessage = (ev) => {
    if (typeof ev.data !== 'string') return;
    const m = JSON.parse(ev.data);
    if (m.channel === 'shell' && m.header.msg_type === 'execute_reply') replies.set(m.parent_header.msg_id, m.content);
  };
  const opened = new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  return {
    opened,
    execute(code) {
      const id = randomUUID();
      ws.send(
        JSON.stringify({
          header: { msg_id: id, msg_type: 'execute_request', session, username: '', date: new Date().toISOString(), version: '5.3' },
          parent_header: {},
          metadata: {},
          content: { code, silent: false, store_history: true, user_expressions: {}, allow_stdin: false, stop_on_error: true },
          channel: 'shell',
          buffers: [],
        }),
      );
      return { id, reply: async (ms = 60000) => (await waitFor(() => replies.has(id), `the notebook's cell answered`, ms), replies.get(id)) };
    },
    close: () => ws.close(),
  };
}

let failed = null;
let k = null;
let labRef = null;
try {
  for (let i = 0; ; i++) {
    if (serverExit) throw new Error(`the server exited at start-up\n${serverLog()}`);
    try {
      if ((await fetch(`${base}api/status`, { headers: H })).ok) break;
    } catch {
      /* not up yet */
    }
    if (i > 300) throw new Error(`the server did not start\n${serverLog()}`);
    await sleep(100);
  }
  console.log(`Jupyter Server with JupyterLab up on 127.0.0.1:${port} (the sclab-web command)`);

  // ---------------------------------------------------------------- /lab, and the profile's flag
  const labPage = await fetch(`${base}lab`, { headers: H });
  const labHtml = await labPage.text();
  assert(labPage.status === 200 && labHtml.includes('JupyterLab'), '/lab answers: JupyterLab next to the app');
  const appPage = await fetch(`${base}sclab/`, { headers: H });
  const html = await appPage.text();
  assert(appPage.status === 200, '/sclab/ answers (the kernel build)');
  const tag = /<script id="sclab-kernel" type="application\/json">(.*?)<\/script>/.exec(html)?.[1];
  const prof = JSON.parse(tag ?? '{}');
  same(prof.lab, '/lab', "the page's profile says Lab is at /lab");
  assert(!html.includes(TOKEN), 'no token in the page');

  // ---------------------------------------------------------------- the app's state, bundled for Node
  const out = join(tmp, 'bundle');
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    plugins: [svelte()],
    define: { __APP_VERSION__: JSON.stringify(APP) },
    resolve: { conditions: ['browser'] },
    build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-lab.entry.ts'), formats: ['es'], fileName: 'state' } },
  });
  globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: `http://127.0.0.1:${port}`, href: `${base}sclab/?backend=mock` };
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
  const S = await import(pathToFileURL(join(out, 'state.js')).href);
  const { backendFactories, MockBackend, KernelBackend, KERNEL_FILES, profileFromPage, runtime, lab, LAB, OUTSIDE_STEP, dataset, toasts, DATA_LOST, backendButton } = S;
  labRef = lab;
  const page = profileFromPage({ getElementById: () => ({ textContent: tag }) }, `http://127.0.0.1:${port}`);
  same(page.lab, '/lab', 'the app reads lab from the profile');
  const pyDir = join(root, 'src/py/sclab_web');
  const files = Object.fromEntries(readdirSync(pyDir).filter((f) => KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
  backendFactories.pyodide = () => new MockBackend();
  backendFactories.kernel = (p) =>
    new KernelBackend(p, {
      appVersion: APP,
      sources: async () => files,
      timeout: 120_000,
      deps: { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket, storage: null, cookie: () => '', pageOrigin: `http://127.0.0.1:${port}`, navigationType: () => 'navigate' },
    });
  await runtime.boot().catch(() => {});
  // the page's profile (same origin, Lab); in Node the token header stands in for the browser's cookie login
  same(await runtime.switchBackend({ kind: 'kernel', profile: { ...page, auth: { kind: 'token', token: TOKEN } } }), 'switch', 'the app on the kernel');
  k = runtime.backend;
  const kid = k.kernelId;
  const texts = () => toasts.msgs.map((m) => m.text);
  const source = { kind: 'server', path: 'data/pbmc-12k.h5ad' };
  dataset.summary = await k.call('dataset.open', { source, name: 'pbmc-12k' });
  dataset.source = source;
  same([dataset.summary.n_obs, dataset.summary.n_vars], [300, 80], 'the synthetic dataset is open in the kernel');

  const tabs = [];
  lab.openTab = (url) => {
    const t = { location: { href: url }, opener: null, close() {} };
    tabs.push(t);
    return t;
  };
  same(lab.items.map((i) => [i.label, i.disabled]), [['Open in JupyterLab', ''], ['Open a notebook on this kernel', '']], 'the kernel menu offers both');
  lab.openLab();
  same(tabs.at(-1).location.href, '/lab/tree/data', 'Open in JupyterLab: /lab/tree/<dataset folder>');
  const tree = await fetch(new URL(tabs.at(-1).location.href, base), { headers: H });
  assert(tree.status === 200, 'that page answers');

  // ---------------------------------------------------------------- a notebook on this kernel
  const nbPath = await lab.openNotebook();
  same(nbPath, 'data/pbmc-12k-live.ipynb', 'the notebook next to the dataset');
  same(tabs.at(-1).location.href, '/lab/tree/data/pbmc-12k-live.ipynb', 'opened in the tab');
  same(texts().at(-1), 'Opened pbmc-12k-live.ipynb in JupyterLab', 'the toast');
  const sessions = (await api('GET', 'api/sessions')).body;
  const mine = sessions.filter((s) => s.path === nbPath);
  same(mine.map((s) => [s.type, s.kernel.id]), [['notebook', kid]], "the session binds the notebook to the app's kernel id");
  const nbModel = (await api('GET', `api/contents/${nbPath}`)).body;
  same(nbModel.content.cells[0].source, 'from sclab_web import live\nadata = live.adata()', "the notebook's first cell");
  same(lab.attached, 'pbmc-12k-live.ipynb', 'Notebook attached');
  assert(tabs.every((t) => !t.location.href.includes('token') && !t.location.href.includes(TOKEN)), 'no token in the URLs the app opened');

  // the notebook's session runs its first cell and changes the data, slowly: busy, an app call waits
  const nbc = labClient(kid);
  await nbc.opened;
  const cell = nbc.execute(
    'from sclab_web import live\nadata = live.adata()\nimport time, numpy as np\ntime.sleep(2)\nadata.obs["score"] = 1.0\nadata.obsm["X_new"] = np.zeros((adata.n_obs, 2))',
  );
  await waitFor(() => runtime.activity.busy, 'the app sees the notebook running');
  same(backendButton(true, k.label, runtime.conn, runtime.activity.busy).extra, 'Kernel busy · notebook running', 'the kernel status reads busy');
  const t0 = Date.now();
  const waiting = k.call('dataset.live', {});
  await waitFor(() => runtime.activity.waiting, `an app call waits ("${LAB.waiting}")`);
  const live = await waiting;
  assert(Array.isArray(live.datasets) && Date.now() - t0 > 500, 'it runs once the notebook is done');
  same((await cell.reply()).status, 'ok', "the notebook's cell ran on the app's data");
  // the toast names the dataset as the app does (here the file's name: no dataset list in this check)
  const changedToast = LAB.changed(dataset.summary.name);
  await waitFor(() => texts().includes(changedToast), `the app noticed the change and refreshed ("${changedToast}")`);
  const last = dataset.summary.history.at(-1);
  same([last.step, last.params.changes, last.params.notebook], [OUTSIDE_STEP, 'obs +1 column (score) · obsm +X_new · X unchanged', 'pbmc-12k-live.ipynb'], 'History: Changed outside the app, what changed');
  assert(dataset.summary.obs.some((c) => c.name === 'score') && dataset.summary.obsm.some((o) => o.key === 'X_new'), 'the summary has the new column and embedding');
  const code = (await k.call('session.code', {})).code;
  assert(code.includes('# Changed outside the app (pbmc-12k-live.ipynb) · not recorded'), 'the generated code flags it');
  same((await k.call('live.check', {})).found, [], 'nothing more to report');

  // Cancel both while the notebook's cell sleeps
  const slow = nbc.execute('import time\ntime.sleep(30)');
  await waitFor(() => runtime.activity.busy, 'the notebook runs again');
  const held = k.call('dataset.live', {}).then(() => 'resolved', (e) => e.type);
  await waitFor(() => runtime.activity.waiting, 'an app call waits');
  lab.cancel('UMAP', () => k.cancel());
  same(lab.ask?.title, 'Cancel UMAP?', 'Cancel asks first');
  lab.cancelBoth();
  same(await held, 'Cancelled', 'Cancel both: the app call is canceled');
  const r = await slow.reply(20000);
  same([r.status, r.ename], ['error', 'KeyboardInterrupt'], "the notebook's cell is interrupted");
  await waitFor(() => !runtime.activity.busy, 'the kernel is free');
  assert(Array.isArray((await k.call('dataset.live', {})).datasets), 'the app calls again');

  // the notebook restarts the kernel (JupyterLab's Restart: POST .../restart)
  same((await api('POST', `api/kernels/${kid}/restart`)).status, 200, "the notebook's side restarts the kernel");
  await waitFor(() => runtime.conn.state === 'restarted' && runtime.conn.elsewhere, 'the app knows it was restarted elsewhere');
  await waitFor(() => texts().includes('The notebook restarted the kernel'), 'toast: The notebook restarted the kernel');
  await waitFor(() => texts().at(-1) === DATA_LOST, 'then Kernel data lost · Reopen the dataset');
  nbc.close();

  const seen = JSON.stringify([texts(), tabs.map((t) => t.location.href), runtime.conn, dataset.summary]);
  assert(!seen.includes(TOKEN), 'no token in the toasts, URLs, connection state or summary');
} catch (e) {
  failed = e;
} finally {
  labRef?.stop();
  await k?.shutdown?.().catch(() => {});
  await stopServer();
}
const leaked = printed.some((l) => l.includes(TOKEN)) || (existsSync(logPath) && readFileSync(logPath, 'utf8').includes(TOKEN));
if (failed) {
  real.error(scrubTok(failed.stack ?? failed));
  real.error(serverLog().split('\n').slice(-40).join('\n'));
  process.exit(1);
}
if (leaked) {
  real.error('FAILED: the token was printed');
  process.exit(1);
}
console.log('check-kernel-lab: all checks passed');
process.exit(0);
