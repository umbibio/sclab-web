// JupyterLab next to the app and a notebook on the app's kernel, in node: the app's state (state/lab.svelte.ts, the
// kernel connection's toasts, the top bar's backend button, History's rows) with the actual KernelBackend against
// scripts/fake-jupyter.mjs (no Python), and MockBackend for the browser. Checks: the kernel menu's items (none in the
// browser or for a cross-origin kernel, disabled without Lab, the notebook item without a dataset); the profile's `lab`
// (a path on the page's origin only); "Open in JupyterLab" opens /lab/tree/<dataset folder>; "Open a notebook on this
// kernel" writes <dataset>-live.ipynb next to the dataset (-2 when taken), its first cell reads live.adata(), a session
// binds it to the app's kernel, the tab opens it, the toast, the attached tag, live.notebook told; no token in any URL;
// another client's code: "Kernel busy · notebook running", an app call held (not sent) with "Waiting for the
// notebook", sent once the kernel is idle (and found idle through GET api/kernels when the idle message is missed),
// live.check then; Cancel while it runs asks first ("Cancel UMAP?"), Keep running keeps the call, Cancel both rejects it
// unsent and interrupts; the kernel's outside event refreshes the summary with a toast; History's row "Changed outside
// the app" (its params, the flag); a restart by the notebook: its toast, then "Kernel data lost · Reopen the dataset".
//
//   node scripts/test-kernel-lab.mjs
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { startFakeJupyter } from './fake-jupyter.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'kernel-lab-'));
const APP = '0.1.0-dev.17';
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify(APP) },
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-lab.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://127.0.0.1', href: 'http://127.0.0.1/sclab/?backend=mock' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };

const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { backendFactories, MockBackend, KernelBackend, KERNEL_FILES, profileFromPage, baseName, folderOf, labTreeUrl, liveNotebook, LIVE_CELL } = S;
const { runtime, kernelUi, lab, labMenu, LAB, OUTSIDE_STEP, backendButton, DATA_LOST, dataset, toasts, historyRows, outsideText } = S;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 8000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await sleep(10);
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))}`);
};
const texts = () => toasts.msgs.map((m) => m.text);

// ---------------------------------------------------------------- pure parts
eq(labMenu({ kernel: false, sameOrigin: false, lab: null, dataset: true }), [], 'the browser: no Lab items');
eq(labMenu({ kernel: true, sameOrigin: false, lab: '/lab', dataset: true }), [], 'a cross-origin kernel: no Lab items (its URLs would need the token)');
eq(
  labMenu({ kernel: true, sameOrigin: true, lab: null, dataset: true }).map((i) => [i.label, i.disabled]),
  [
    ['Open in JupyterLab', "JupyterLab isn't installed on the server"],
    ['Open a notebook on this kernel', "JupyterLab isn't installed on the server"],
  ],
  'no Lab on the server: both disabled with the reason',
);
eq(labMenu({ kernel: true, sameOrigin: true, lab: '/lab', dataset: true }).map((i) => i.disabled), ['', ''], 'Lab: both enabled');
eq(labMenu({ kernel: true, sameOrigin: true, lab: '/lab', dataset: false }).map((i) => i.disabled), ['', 'No dataset'], 'no dataset: no notebook');
const pageWith = (json) => ({ getElementById: () => ({ textContent: JSON.stringify(json) }) });
eq(profileFromPage(pageWith({ baseUrl: '/', lab: '/lab' }), 'http://127.0.0.1:8888').lab, '/lab', 'the profile carries lab');
for (const bad of ['http://evil.example/lab', '//evil.example/lab', 'lab', '/lab?token=x', 42])
  eq(profileFromPage(pageWith({ baseUrl: '/', lab: bad }), 'http://127.0.0.1:8888').lab, undefined, `a lab that isn't a path here is dropped: ${bad}`);
eq(labTreeUrl('/lab', 'data/My file'), '/lab/tree/data/My%20file', 'Lab tree URL, encoded');
eq(labTreeUrl('/user/al/lab/', ''), '/user/al/lab/tree', 'the root');
eq([baseName('pbmc-12k.h5ad'), baseName('pbmc.zarr/'), baseName('pbmc-12k')], ['pbmc-12k', 'pbmc', 'pbmc-12k'], 'base names');
eq([folderOf('data/pbmc.h5ad'), folderOf('pbmc.h5ad')], ['data', ''], 'folders');
eq(liveNotebook('python3', 'x').cells[0].source, 'from sclab_web import live\nadata = live.adata()', 'the first cell');
eq(LIVE_CELL.split('\n').length, 2, 'two lines');
ok(KERNEL_FILES.includes('live.py'), 'live.py goes into the kernel with the app sources');
const bb = backendButton(true, 'Kernel · 127.0.0.1', { state: 'connected' }, true);
eq([bb.icon, bb.extra, bb.tone], ['spinner', 'Kernel busy · notebook running', 'run'], 'the busy kernel status');
eq(backendButton(true, 'K', { state: 'connected' }, false).extra, '', 'idle: as before');
eq(backendButton(true, 'K', { state: 'restarted' }, true).extra, 'restarted · no data', 'restarted wins over busy');
const outsideEntry = { step: OUTSIDE_STEP, params: { changes: 'obs +2 columns (cluster2, score) · obsm +X_new · X unchanged', notebook: 'pbmc-12k-live.ipynb' }, status: 'success' };
const rows = historyRows({ entries: [{ step: 'qc', params: { min_genes: 5 }, status: 'success' }, outsideEntry], attempts: [], load: null, label: (s) => s, duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null });
eq([rows[1].step, rows[1].params, rows[1].outside, rows[0].outside], ['Changed outside the app', 'obs +2 columns (cluster2, score) · obsm +X_new · X unchanged', true, undefined], 'History: the outside row');
eq(outsideText(OUTSIDE_STEP, { changes: 'X changed', note: 'by hand' }), 'by hand · X changed', 'a note first');
eq([LAB.notReproducible, LAB.cancelTitle('UMAP'), LAB.opened('a-live.ipynb'), LAB.changed('pbmc-12k'), LAB.replayStops], ["Not reproducible · the notebook's code isn't recorded", 'Cancel UMAP?', 'Opened a-live.ipynb in JupyterLab', 'pbmc-12k changed in the notebook · refreshed', "Replay stops at 'Changed outside the app'"], 'the designer strings');

// ---------------------------------------------------------------- against the fake server
const fake = await startFakeJupyter({ token: '', scenario: 'installed', appVersion: APP });
const pyDir = join(root, 'src/py/sclab_web');
const appFiles = Object.fromEntries(readdirSync(pyDir).filter((f) => KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
backendFactories.pyodide = () => new MockBackend();
backendFactories.kernel = (profile) =>
  new KernelBackend(profile, {
    appVersion: APP,
    sources: async () => appFiles,
    timeout: 4000,
    deps: { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket, storage: null, cookie: () => '', pageOrigin: 'http://127.0.0.1', backoff: [10, 10], navigationType: () => 'navigate' },
  });
// the local app's profile: same origin, the cookie login, Lab at /lab
const profile = { baseUrl: fake.baseUrl, auth: { kind: 'cookie' }, sameOrigin: true, lab: '/lab' };
await runtime.boot().catch(() => {});
eq(lab.items, [], 'MockBackend (the browser): no kernel menu');
eq(await runtime.switchBackend({ kind: 'kernel', profile }), 'switch', 'the kernel is the backend');
const k = runtime.backend;
const kid = k.kernelId;
ok(kid && fake.kernels.has(kid), 'its kernel');
eq(lab.items.map((i) => i.disabled), ['', 'No dataset'], 'kernel, Lab, no dataset yet');

const calls = [];
const log = (m) => (p) => (calls.push([m, p]), {});
fake.handlers['live.notebook'] = log('live.notebook');
fake.handlers['live.check'] = (p) => (calls.push(['live.check', p]), { found: [] });
fake.handlers['work.step'] = log('work.step');
let summaryN = 0;
const summaryOf = (history) => ({ name: 'pbmc-12k', n_obs: 10, n_vars: 5, x_dtype: 'float32', x_sparse: true, obs: [], var_columns: [], layers: [], obsm: [], obsp: [], uns_keys: [], history, lazy: false, live_id: 'ab-1' });
fake.handlers['dataset.summary'] = () => (summaryN++, summaryOf([outsideEntry]));
fake.fallback = () => ({ error: { type: 'NotImplementedError', message: 'not in this fake' } });

dataset.source = { kind: 'server', path: 'data/pbmc-12k.h5ad' };
dataset.summary = summaryOf([]);
eq(lab.items.map((i) => i.disabled), ['', ''], 'a dataset: both enabled');

// Open in JupyterLab
const tabs = [];
lab.openTab = (url) => {
  const t = { location: { href: url }, opener: 'page', closed: false, close() { this.closed = true; } };
  tabs.push(t);
  return t;
};
lab.openLab();
eq(tabs.at(-1).location.href, '/lab/tree/data', 'Open in JupyterLab: the dataset folder');

// Open a notebook on this kernel: -live.ipynb is taken, so -live-2
fake.dirs.add('data');
fake.files.set('data/pbmc-12k-live.ipynb', Buffer.from('{}'));
const path = await lab.openNotebook();
eq(path, 'data/pbmc-12k-live-2.ipynb', 'a free name next to the dataset');
eq(fake.files.get('data/pbmc-12k-live.ipynb').toString(), '{}', 'the taken one is left as it was');
const nb = JSON.parse(fake.files.get(path).toString());
eq([nb.cells[0].source, nb.metadata.kernelspec.name, nb.nbformat], [LIVE_CELL, 'python3', 4], 'the notebook: its first cell and kernelspec');
eq(fake.nbSessions.map((s) => [s.path, s.type, s.kernel.id]), [[path, 'notebook', kid]], "a session binds it to the app's kernel");
eq(tabs.at(-1).location.href, '/lab/tree/data/pbmc-12k-live-2.ipynb', 'the tab opened first goes to the notebook');
eq(texts().at(-1), 'Opened pbmc-12k-live-2.ipynb in JupyterLab', 'the toast');
eq(lab.attached, 'pbmc-12k-live-2.ipynb', 'Notebook attached');
eq(LAB.attachedTip(lab.attached), 'pbmc-12k-live-2.ipynb shares this kernel', 'its tooltip');
await until(() => calls.some(([m, p]) => m === 'live.notebook' && p.name === 'pbmc-12k-live-2.ipynb'), 'the kernel knows the notebook');
lab.attached = null;
await lab.refreshAttached();
eq(lab.attached, 'pbmc-12k-live-2.ipynb', 'found again through the sessions API');
ok(fake.requests.every((r) => !r.tokenInUrl), 'no token in any URL');

// the notebook's code runs: busy, an app call held, sent once idle, then live.check
fake.foreign(kid, 'busy');
await until(() => runtime.activity.busy, 'busy');
eq(backendButton(true, k.label, runtime.conn, runtime.activity.busy).extra, LAB.busy, 'Kernel busy · notebook running');
calls.length = 0;
const p1 = k.call('work.step', { a: 1 });
await until(() => runtime.activity.waiting, 'the call waits');
await sleep(150);
eq(calls.filter(([m]) => m === 'work.step').length, 0, 'held: not sent while the notebook runs');
fake.foreign(kid, 'idle');
await p1;
eq(calls.filter(([m]) => m === 'work.step').length, 1, 'sent once the kernel is idle');
await until(() => calls.some(([m]) => m === 'live.check'), 'checked for outside changes once idle');
eq([runtime.activity.busy, runtime.activity.waiting], [false, false], 'idle again');

// the idle message missed: GET api/kernels/<id> says idle, the held call goes
fake.foreign(kid, 'busy');
await until(() => runtime.activity.busy, 'busy again');
calls.length = 0;
const p2 = k.call('work.step', { a: 2 });
await sleep(100);
fake.foreign(kid, 'idle', true);
await p2;
eq(calls.filter(([m]) => m === 'work.step').length, 1, 'released by the poll');

// Cancel while the notebook runs: asks first; Keep running keeps the call; Cancel both rejects it unsent, interrupts
fake.foreign(kid, 'busy');
await until(() => runtime.activity.busy, 'busy (cancel)');
calls.length = 0;
const p3 = k.call('work.step', { a: 3 });
const p3r = p3.then(() => 'resolved', (e) => e.type);
let cancels = 0;
lab.cancel('UMAP', () => (cancels++, k.cancel()));
eq(lab.ask?.title, 'Cancel UMAP?', 'the confirm');
lab.keep();
eq([lab.ask, cancels], [null, 0], 'Keep running');
lab.cancel('UMAP', () => (cancels++, k.cancel()));
const interrupts = () => fake.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/interrupt')).length;
const before = interrupts();
lab.cancelBoth();
eq(await p3r, 'Cancelled', 'Cancel both: the held call is canceled');
await until(() => interrupts() === before + 1, "the notebook's cell is interrupted");
fake.foreign(kid, 'idle');
await sleep(100);
eq(calls.filter(([m]) => m === 'work.step').length, 0, 'never sent');
let direct = 0;
lab.cancel('UMAP', () => direct++);
eq([direct, lab.ask], [1, null], 'nothing of the notebook runs: Cancel as before');

// the kernel's outside event: the summary read again, a toast
summaryN = 0;
fake.outside(kid, { id: 'ab-1', name: 'pbmc-12k', changes: outsideEntry.params.changes });
await until(() => summaryN > 0 && dataset.summary.history.length === 1, 'the summary read again');
await until(() => texts().includes('pbmc-12k changed in the notebook · refreshed'), 'the toast');
eq(dataset.summary.history[0].step, 'Changed outside the app', 'History has the row');

// the notebook restarts the kernel: its toast, then the data-lost path
fake.restartElsewhere(kid);
await until(() => runtime.conn.state === 'restarted', 'restarted');
ok(runtime.conn.elsewhere, 'by another client');
await until(() => texts().includes(LAB.restarted), 'The notebook restarted the kernel');
await until(() => texts().at(-1) === DATA_LOST && toasts.msgs.at(-1).act?.label === 'Reopen', 'then Kernel data lost · Reopen the dataset');
ok(!texts().includes('Kernel restarted · no data'), 'not the restart-on-its-own toast');
eq(LAB.restartedElsewhere, 'The kernel was restarted outside the app', 'no notebook attached: the other toast');

lab.stop();
await k.dispose?.().catch(() => {});
await fake.close();
console.log(`test-kernel-lab: ${n} checks passed`);
process.exit(0);
