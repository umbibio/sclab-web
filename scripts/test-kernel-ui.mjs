// The kernel connection in the app (track A of the kernel UI): runtime.switchBackend and the kernel store
// (state/kernel.svelte.ts) in node, against scripts/fake-jupyter.mjs for the kernel and MockBackend for the browser. No
// DOM, no Python. The kernel's fetch is a cross-origin isolated page's (scripts/browser-fetch.mjs: CORS, COEP) and the
// fake sends Jupyter's headers. Checks: the install command per package manager (pure function); Test and Connect
// results and their wording (unreachable, origin not allowed, wrong token, sclab too old, kernel in use); Test switches nothing and shuts
// its kernel down; Connect with no dataset switches at once ("Switched to Jupyter kernel"), with a dataset goes through
// backendSwitch (cancel stays, switch takes over without a toast of its own); Remember on this device on and off; the
// token is never in app state, a toast, the log, the bug report or the URL; the connection's states drive the top bar,
// the toasts (disconnected + Retry, reconnected, restarted + Reopen) and the locks (Run, step actions, Keep/Drop/Label);
// the v1 limits' gating (switcher, Close note, Unload, size-check wording, boot screen causes, packages list reset).
//
//   node scripts/test-kernel-ui.mjs
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { browserFetch, reachFrom } from './browser-fetch.mjs';
import { startFakeJupyter } from './fake-jupyter.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'kernel-ui-'));
const APP = '0.1.0-dev.17';
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify(APP) },
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-ui.entry.ts'), formats: ['es'], fileName: 'state' } },
});

const ORIGIN = 'http://localhost:5173';
// what the modules expect from a browser; ?backend=mock: the page starts on MockBackend (no worker in node)
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: ORIGIN, href: `${ORIGIN}/?backend=mock` };
const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)), removeItem: (k) => local.delete(k) };
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ click() {}, remove() {} }),
  body: { appendChild() {} },
};

const TOKEN = 'tok-77aa-SECRET-c0de';
// every console line of the run: none may hold the token
const printed = [];
for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
  const orig = console[m].bind(console);
  console[m] = (...a) => {
    printed.push(a.map(String).join(' '));
    orig(...a);
  };
}

const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { backendFactories, MockBackend, KernelBackend, KERNEL_FILES, MIN_SCLAB, runtime, backendSwitch, kernelUi, installCommand, failureOf } = S;
const { readRemembered, REMEMBER_KEY, KC_NA, hostLock, backendButton, KERNEL_DISCONNECTED, REOPEN_FIRST } = S;
const { dataset, datasets, CLOSE_TEXT, steps, selectRun, packages, toasts, log, openPending, bugReport, verdict, headline, kernelCauses, stripModel } = S;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 15000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await sleep(10);
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · conn ${JSON.stringify(runtime.conn)}`);
};
const lastToast = () => toasts.msgs[toasts.msgs.length - 1];

// ---------------------------------------------------------------- the install command (pure)

eq(
  ['conda', 'pixi', 'uv', 'pip', 'none', null, undefined].map((m) => installCommand('scrublet', m)),
  ['python -m pip install scrublet', 'pixi add --pypi scrublet', 'uv pip install scrublet', 'pip install scrublet', 'pip install scrublet', 'pip install scrublet', 'pip install scrublet'],
  'install command per package manager',
);
eq(
  ['conda', 'pixi', 'uv', 'pip'].map((m) => installCommand('sclab', m, '0.5.0.dev60')),
  ['python -m pip install "sclab>=0.5.0.dev60"', 'pixi add --pypi "sclab>=0.5.0.dev60"', 'uv pip install "sclab>=0.5.0.dev60"', 'pip install "sclab>=0.5.0.dev60"'],
  'a minimum version: pinned the same way in every form, quoted for the shell',
);
eq(
  ['conda', 'pixi', 'uv', 'pip'].map((m) => installCommand('sclab', m, '0.5.0.dev60', true)),
  ['python -m pip install -U "sclab>=0.5.0.dev60"', 'pixi add --pypi "sclab>=0.5.0.dev60"', 'uv pip install -U "sclab>=0.5.0.dev60"', 'pip install -U "sclab>=0.5.0.dev60"'],
  'upgrade: -U where the tool has it',
);

// ---------------------------------------------------------------- failures as the form shows them (pure)

const err = (type, message = '') => new S.BackendError({ type, message });
eq(failureOf(err('KernelUnreachable'), 'localhost:8888', ORIGIN), { ok: false, id: 'unreachable', text: "Can't reach localhost:8888 · start Jupyter there", act: 'retry', actLabel: 'Retry' }, 'unreachable');
eq(
  failureOf(err('KernelOrigin'), 'localhost:8888', ORIGIN),
  { ok: false, id: 'origin', text: 'Origin not allowed · restart Jupyter with this option', code: `jupyter server --ServerApp.allow_origin=${ORIGIN}` },
  'it answers but not to this origin: origin not allowed, the command with this origin',
);
eq(failureOf(err('KernelAuth'), 'h', ORIGIN).text, 'Wrong token · copy it from the Jupyter start-up output', 'wrong token');
eq(failureOf(err('SclabMissing'), 'h', ORIGIN), { ok: false, id: 'nosclab', text: 'sclab not installed in this kernel', code: `pip install "sclab>=${MIN_SCLAB}"` }, 'sclab missing: the command');
eq(
  failureOf(err('SclabTooOld', 'sclab 0.4.2 in the kernel · needs 0.5.0.dev60 or newer'), 'h', ORIGIN),
  { ok: false, id: 'oldsclab', text: `sclab 0.4.2 in this kernel · needs ${MIN_SCLAB} or newer`, code: `pip install -U "sclab>=${MIN_SCLAB}"` },
  'sclab too old: its version, the upgrade command',
);
eq(failureOf(err('KernelRefused'), 'h', ORIGIN), { ok: false, id: 'tab', text: 'Kernel in use by another tab', act: 'newkernel', actLabel: 'Start new kernel' }, 'kernel in use by another tab');

// ---------------------------------------------------------------- the top bar's backend button (pure)

eq(backendButton(false, 'Pyodide', { state: 'connected' }), { icon: 'monitor', extra: '', tone: '', tip: 'Backend settings', aria: 'Backend: Pyodide' }, 'top bar: Pyodide');
const KL = 'Kernel · localhost:8888';
eq(backendButton(true, KL, { state: 'connected' }), { icon: 'check', extra: '', tone: '', tip: 'Backend settings', aria: `Backend: ${KL}, connected` }, 'top bar: connected');
eq(
  backendButton(true, KL, { state: 'reconnecting', attempt: 2, of: 5 }),
  { icon: 'spinner', extra: 'reconnecting · 2 of 5', tone: 'run', tip: 'Backend settings', aria: `Backend: ${KL}, reconnecting, 2 of 5` },
  'top bar: reconnecting · 2 of 5',
);
eq(backendButton(true, KL, { state: 'disconnected' }), { icon: 'x', extra: 'disconnected', tone: 'danger', tip: 'Kernel connection lost', aria: `Backend: ${KL}, disconnected` }, 'top bar: disconnected');
eq(
  backendButton(true, KL, { state: 'restarted' }),
  { icon: 'warning', extra: 'restarted · no data', tone: 'danger', tip: 'Kernel restarted · no data', aria: `Backend: ${KL}, restarted, no data` },
  'top bar: restarted',
);

// ---------------------------------------------------------------- backends for node

const pyDir = join(root, 'src/py/sclab_web');
const appFiles = Object.fromEntries(readdirSync(pyDir).filter((f) => KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
/** the network down: every request fails. Otherwise as a cross-origin isolated page at ORIGIN sees the server; the
 *  reach probe as the credentialless worker runs it. */
const net = { down: false };
const page = browserFetch({ origin: ORIGIN });
const fetchFn = (url, init) => (net.down ? Promise.reject(new TypeError('Failed to fetch')) : page(url, init));
const reachProbe = reachFrom();
const reach = (url) => (net.down ? Promise.resolve(false) : reachProbe(url));
const tabStorage = new Map();
const built = [];
backendFactories.pyodide = () => {
  const b = new MockBackend();
  built.push(b);
  return b;
};
backendFactories.kernel = (profile, o = {}) => {
  const b = new KernelBackend(profile, {
    appVersion: APP,
    sources: async () => appFiles,
    timeout: 3000,
    deps: {
      fetch: fetchFn,
      reach,
      WebSocket: globalThis.WebSocket,
      storage: { getItem: (k) => tabStorage.get(k) ?? null, setItem: (k, v) => tabStorage.set(k, String(v)), removeItem: (k) => tabStorage.delete(k) },
      cookie: () => '',
      pageOrigin: ORIGIN,
      backoff: [10, 10, 10, 10, 10],
      navigationType: () => 'navigate',
      ...(o.deps ?? {}),
    },
  });
  built.push(b);
  return b;
};

/** Everything of the app a person or a report can see: none may hold the token. */
async function visible() {
  return JSON.stringify([
    runtime.conn,
    runtime.env,
    runtime.memory,
    runtime.status,
    runtime.error,
    runtime.phases,
    kernelUi.result,
    kernelUi.running,
    kernelUi.seg,
    toasts.msgs,
    log.events,
    log.errors,
    log.output,
    globalThis.location,
    await bugReport(),
    printed,
  ]);
}

const fake = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP, packageManager: 'conda', allowOrigin: ORIGIN });
const host = new URL(fake.baseUrl).host;
try {
  await runtime.boot();
  eq([runtime.backend.kind, runtime.gen, runtime.conn.state], ['mock', 0, 'connected'], 'the page starts on the browser backend');
  eq(kernelUi.startAddress, 'http://localhost:8888/', 'the form starts at localhost:8888');
  eq(readRemembered(), null, 'nothing remembered yet');

  // ---- Test: connect, hello, env.info, then that kernel is shut down; nothing switches
  const t = await kernelUi.test(fake.baseUrl, TOKEN);
  eq(t, { ok: true, id: 'ok', text: 'Can connect · sclab 0.5.0.dev62 · Python 3.12.7' }, 'Test: can connect, the versions');
  eq([runtime.backend.kind, runtime.gen], ['mock', 0], 'Test switches nothing');
  await until(() => fake.kernels.size === 0, 'the test kernel is shut down');
  eq(tabStorage.size, 0, "Test keeps no kernel id for this tab");

  // a wrong token: Jupyter's 403 carries no CORS headers, so the page reads nothing; GET api tells it apart
  eq((await kernelUi.test(fake.baseUrl, 'wrong-token')).text, 'Wrong token · copy it from the Jupyter start-up output', 'Test with a wrong token: wrong token');
  eq((await kernelUi.test('http://127.0.0.1:9/', TOKEN)).text, "Can't reach 127.0.0.1:9 · start Jupyter there", 'Test against nothing: can\'t reach');
  // the server started without this origin (allow_origin not set, or another one): the allow_origin command
  for (const other of [null, 'http://127.0.0.1:5173']) {
    fake.allowOrigin = other;
    const r = await kernelUi.test(fake.baseUrl, TOKEN);
    eq([r.id, r.text, r.code], ['origin', 'Origin not allowed · restart Jupyter with this option', `jupyter server --ServerApp.allow_origin=${ORIGIN}`], `Test, allow_origin ${other ?? 'not set'}: origin not allowed, the command`);
  }
  fake.allowOrigin = ORIGIN;
  eq(fake.kernels.size, 0, 'the failed Tests left no kernel behind (another origin allowed: stopped before POST api/kernels)');
  ok(page.log.some(([m, p, r]) => m === 'POST' && p === '/api/kernels' && r === 'cors'), 'the failures above were unreadable to the page');
  eq(kernelUi.profile('http://', ''), null, 'not an address: no profile');

  // ---- Connect with no dataset: at once, the toast, the state of the new backend; Remember off: nothing stored
  let asked = 0;
  // the move itself is test-kernel-move's: here a stand-in that always switches (the dataset left as it is)
  const stubRequest = async () => 'switch';
  backendSwitch.request = async (from, to) => (asked++, stubRequest(from, to));
  await until(() => !!packages.info, 'packages read from the browser backend');
  const infoBefore = packages.info;
  const mockBefore = runtime.backend;
  let mockDisposed = false;
  const disp = mockBefore.dispose?.bind(mockBefore);
  mockBefore.dispose = async () => ((mockDisposed = true), disp?.());
  const c = await kernelUi.connect(fake.baseUrl, TOKEN, false);
  eq(c, { ok: true, id: 'ok', text: `Connected · ${host}` }, 'Connect: connected');
  eq([runtime.backend.kind, runtime.backend.label, runtime.kernelHost, runtime.gen, runtime.status], ['kernel', `Kernel · ${host}`, host, 1, 'ready'], 'the kernel is the backend (gen 1, ready)');
  eq([asked, lastToast().text, mockDisposed], [0, 'Switched to Jupyter kernel', true], 'no dataset: no backendSwitch, the toast, the old backend disposed');
  eq([runtime.env.sclab, runtime.memory?.source, runtime.memory?.limit], ['0.5.0.dev62', 'cgroup', 16 * 2 ** 30], "env and the kernel's first memory report (cgroup limit)");
  eq([local.has(REMEMBER_KEY), kernelUi.result], [false, null], 'Remember off: nothing stored, no result line left');
  ok(runtime.secrets().includes(TOKEN), 'the token is redacted from bug reports');
  eq(runtime.backend.packageManager?.kind, 'conda', "hello: the kernel's package manager");

  // ---- the packages list follows the backend (read again from the kernel)
  ok(packages.info !== infoBefore, 'the packages list of the browser is gone after the switch (read again from the kernel)');

  // ---- the v1 limits with no dataset
  eq([datasets.noStore, datasets.unloadBlock({ id: 'x', copy: 1, source: { kind: 'url', url: 'u' }, live: null })], [true, 'Not in kernel memory'], 'switcher: no storage, Unload of a dataset not in kernel memory disabled with the reason');
  const v = verdict({ format: 'h5ad', bytes: 1e9, n_obs: 100000, n_vars: 30000, matrices: [{ name: 'X', nnz: 5e7 }] }, null, null, false, { used: 3.1e9 });
  eq([v.head, v.items.find((i) => i.name === 'Full pipeline')?.text.includes('kernel uses 3.1'), v.memValue.endsWith('of 17.2\u00a0GB')], ['Fits this kernel', true, true], 'size check: against the kernel');
  eq(verdict({ format: 'h5ad', bytes: 1e9, n_obs: 100000, n_vars: 30000, matrices: [{ name: 'X', nnz: 5e7 }] }, null).head, 'Fits this browser', 'size check without a kernel host: the browser wording');
  eq(headline().title, 'Using a Jupyter kernel', 'boot screen: using a Jupyter kernel');
  eq(kernelCauses().map((x) => x.name), [`Can't reach ${host}`, 'Wrong token', 'Origin not allowed'], 'boot screen: the kernel causes');
  eq([stripModel().title, stripModel().detail], ['Skipped', 'Not needed with a Jupyter kernel'], 'browser runtime: skipped');

  // ---- connection states with no dataset: no locks; a restart holds nothing, so no toast
  eq(hostLock(), '', 'no dataset: nothing locked');
  const [k] = [...fake.kernels.values()];
  fake.crash(k.id);
  await until(() => log.events.some((e) => e.text.startsWith('Kernel · restarted')), 'restarted event');
  eq([runtime.conn.state, lastToast().text], ['connected', 'Switched to Jupyter kernel'], 'restarted with no dataset: usable as it is, no toast');
  await until(() => k.registered === 'sclab_web' && k.comm, 'registered again after the crash');

  // ---- connection states with a dataset open (its summary): top bar, toasts and locks
  dataset.summary = { name: 'pbmc', n_obs: 100, n_vars: 50, history: [] };
  ok(steps.canRunBasic === false || steps.canRunBasic === true, 'steps read');
  net.down = true;
  fake.dropSockets();
  await until(() => runtime.conn.state === 'reconnecting', 'reconnecting');
  eq([hostLock(), selectRun.reason('keep'), selectRun.reason('label'), steps.canRunBasic], [KERNEL_DISCONNECTED, KERNEL_DISCONNECTED, KERNEL_DISCONNECTED, false], 'reconnecting: Run, Keep/Drop/Label locked "Kernel disconnected"');
  eq(backendButton(true, runtime.backend.label, runtime.conn).icon, 'spinner', 'top bar: spinner while reconnecting');
  await until(() => runtime.conn.state === 'disconnected', 'gave up');
  const gaveUp = lastToast();
  eq([gaveUp.text, gaveUp.kind, gaveUp.act?.label], [`Kernel disconnected · ${host}`, 'error', 'Retry'], 'gave up: "Kernel disconnected · host" + Retry');
  eq(hostLock(), KERNEL_DISCONNECTED, 'disconnected: locked');
  net.down = false;
  gaveUp.act.run();
  await until(() => runtime.conn.state === 'connected', 'Retry reconnects');
  eq([lastToast().text, hostLock()], [`Reconnected to ${host}`, ''], 'Retry: "Reconnected to host", unlocked');
  eq((await runtime.backend.call('debug.sleep', { seconds: 0.01 })).slept, 0.01, 'calls work after Retry (the same comm)');

  fake.crash(k.id);
  await until(() => runtime.conn.state === 'restarted', 'restarted with a dataset');
  const re = lastToast();
  eq([re.text, re.act?.label, hostLock(), selectRun.reason('drop')], ['Kernel restarted · no data', 'Reopen', REOPEN_FIRST, REOPEN_FIRST], 'restarted: toast + Reopen, locked "Reopen the dataset first"');
  eq(backendButton(true, runtime.backend.label, runtime.conn).extra, 'restarted · no data', 'top bar: restarted · no data');
  await until(() => k.registered === 'sclab_web' && k.comm, 'registered again after the second crash');
  fake.dropSockets();
  await until(() => runtime.conn.state === 'reconnecting', 'reconnecting after the restart');
  await until(() => runtime.conn.state !== 'reconnecting', 'back after the restart');
  eq([runtime.conn.state, hostLock()], ['restarted', REOPEN_FIRST], 'a reconnect brings no data back: still restarted, still locked');
  dataset.summary = null;
  eq(hostLock(), '', 'no dataset (closed): nothing to reopen, nothing locked');
  runtime.dataBack();
  eq(runtime.conn.state, 'connected', 'dataBack: connected');

  // ---- Close of a modified dataset with a kernel: the no-storage note
  eq(CLOSE_TEXT.noKernelStorage, 'No dataset storage with a Jupyter kernel', 'Close note with a kernel');

  // ---- Disconnect: back to the browser (no dataset: at once)
  await until(() => !steps.busy, 'idle');
  await kernelUi.disconnect();
  eq([runtime.backend.kind, runtime.gen, lastToast().text, runtime.kernelHost], ['mock', 2, 'Switched to the browser', ''], 'Disconnect: the browser again, its toast');
  await until(() => fake.kernels.size === 0, 'the kernel is shut down on Disconnect');
  ok(runtime.secrets().includes(TOKEN), 'the old kernel token stays redacted after the switch');

  // ---- Remember on: {url, token} under its key; off again: forgotten
  const r2 = await kernelUi.connect(fake.baseUrl, TOKEN, true);
  eq(r2.ok, true, 'Connect with Remember on');
  eq([JSON.parse(local.get(REMEMBER_KEY)), readRemembered()], [{ url: fake.baseUrl, token: TOKEN }, { url: fake.baseUrl, token: TOKEN }], 'Remember on: url and token stored under its key');
  eq([...local.keys()].filter((key) => local.get(key).includes(TOKEN)), [REMEMBER_KEY], 'the token is in no other localStorage key');
  await kernelUi.disconnect();
  await kernelUi.connect(fake.baseUrl, TOKEN, false);
  eq([local.has(REMEMBER_KEY), readRemembered()], [false, null], 'Remember off at the next Connect: forgotten');
  await kernelUi.disconnect();
  await until(() => fake.kernels.size === 0, 'kernels shut down');

  // ---- a dataset open: the switch asks backendSwitch first (the stand-in: switch); cancel stays
  dataset.summary = { name: 'pbmc', n_obs: 100, n_vars: 50, history: [] };
  asked = 0;
  backendSwitch.request = async (from, to) => {
    asked++;
    eq([from === runtime.backend, to !== runtime.backend, to.kind, from.kind], [true, true, 'kernel', 'mock'], 'request(from, to): from in use, to booted not in use');
    return 'cancel';
  };
  const genBefore = runtime.gen;
  const toastsBefore = toasts.msgs.length;
  eq(await kernelUi.connect(fake.baseUrl, TOKEN, false), null, 'canceled: Connect resolves null');
  eq([asked, runtime.backend.kind, runtime.gen, toasts.msgs.length], [1, 'mock', genBefore, toastsBefore], 'cancel: stays on the browser, no toast');
  await until(() => fake.kernels.size === 0, 'the canceled kernel is disposed');
  backendSwitch.request = stubRequest;
  const sw = await kernelUi.connect(fake.baseUrl, TOKEN, false);
  eq([sw.ok, runtime.backend.kind, runtime.gen, toasts.msgs.length], [true, 'kernel', genBefore + 1, toastsBefore], "the stand-in's switch: the kernel takes over, no toast of runtime's own");
  dataset.summary = null;
  await kernelUi.disconnect();

  // ---- the token: never in app state, a toast, the log, the bug report, a console line or the URL
  ok(!(await visible()).includes(TOKEN), 'the token is in no state, toast, log line, bug report, console line or URL');
  ok(!(await visible()).includes('SECRET'), 'not even a part of it');
} finally {
  for (const b of built) await b.dispose?.().catch(() => {});
  await fake.close();
}

// ---------------------------------------------------------------- a page served by a JupyterHub server (setup 4)
{
  // the page profile the extension injects under jupyterhub-singleuser (no token: never)
  const tag = JSON.stringify({ baseUrl: '/user/alice/', sameOrigin: true, hub: { user: 'alice', server_name: '', hub_prefix: '/hub/', control_panel: '/hub/home', login: '/hub/login' } });
  const plain = globalThis.document.getElementById;
  const savedLocation = globalThis.location;
  const went = [];
  globalThis.document.getElementById = (id) => (id === 'sclab-kernel' ? { textContent: tag } : null);
  globalThis.location = { protocol: 'http:', search: '', origin: ORIGIN, href: `${ORIGIN}/user/alice/sclab/?x=1`, assign: (u) => went.push(u) };
  try {
    eq([kernelUi.local, kernelUi.hub?.user, kernelUi.hub?.controlPanel], [true, 'alice', '/hub/home'], 'hub page: local, the hub facts');
    // signed out: toast + Sign in (the Hub login, back to this page)
    kernelUi.onConnection({ state: 'disconnected', message: 'Signed out of JupyterHub', cause: 'signedOut' }, { state: 'connected' });
    eq([lastToast().text, lastToast().act?.label], ['Signed out of JupyterHub', 'Sign in'], 'signed out: toast with Sign in');
    lastToast().act.run();
    eq(went.at(-1), '/hub/login?next=' + encodeURIComponent('/user/alice/sclab/?x=1'), 'Sign in: the Hub login with next back to the app');
    // the server stopped: toast + Start server (the Hub's spawn page, back here)
    kernelUi.onConnection({ state: 'disconnected', message: 'JupyterHub server stopped', cause: 'stopped' }, { state: 'reconnecting', attempt: 1, of: 5 });
    eq([lastToast().text, lastToast().act?.label], ['JupyterHub server stopped', 'Start server'], 'the server stopped: toast with Start server');
    lastToast().act.run();
    eq(went.at(-1), '/hub/spawn/alice?next=' + encodeURIComponent('/user/alice/sclab/'), 'Start server: the spawn page, next back to the app');
    // the same lapse again (a Retry that failed the same way): no second toast
    const count = toasts.msgs.length;
    kernelUi.onConnection({ state: 'disconnected', cause: 'stopped' }, { state: 'disconnected', cause: 'stopped' });
    eq(toasts.msgs.length, count, 'the same lapse again: no new toast');
    // top bar tooltip names the lapse
    eq(backendButton(true, 'Kernel · h', { state: 'disconnected', cause: 'signedOut' }).tip, 'Signed out of JupyterHub', 'top bar: signed out');
    eq(backendButton(true, 'Kernel · h', { state: 'disconnected', cause: 'stopped' }).tip, 'JupyterHub server stopped', 'top bar: the server stopped');
    // boot screen: the Hub's causes, not a token's or an origin's
    eq(kernelCauses().map((x) => x.name), ['Signed out of JupyterHub', 'JupyterHub server stopped', `Can't reach ${runtime.kernelHost}`], 'boot screen: the Hub causes');
    eq(went.every((u) => !u.includes('token')), true, 'no token in any URL the app goes to');
  } finally {
    globalThis.document.getElementById = plain;
    globalThis.location = savedLocation;
  }
}

console.log(`test-kernel-ui: ${n} checks passed`);
process.exit(0);
