// Several datasets live in a Jupyter kernel's memory (docs/contracts/kernel-backends.md "Several datasets in the
// kernel"): the app's state (datasets.svelte.ts, runtime, backendSwitch) in node, with the real KernelBackend against
// scripts/fake-jupyter.mjs, whose comm answers come from MockBackend in its live mode (a kernel's registry of datasets).
// No DOM, no Python. Checks: opens add (both live, "In kernel · 1.1 GB"), a live row switches at once (dataset.activate,
// no stage, no open, toast "Switched to …"), each dataset keeps its History, Unload (clean at once with its toast;
// Modified asks "Unload …?"), a Not loaded row loads again from its source, "Not enough kernel memory" before an open
// (the checklist, the primary's label, Unload and open), the size check counting the live datasets, the merge of live
// datasets (checked by default, nothing staged, the inputs stay live), the switch to the browser (the confirm's notes and
// Export… link, the kernel kept and detached, the rows In kernel and disabled), back to the kernel (reattached, the rows
// live again, a dataset no record knows unloaded), a kernel restart (every row lost: Not loaded, the tooltip).
//
//   node scripts/test-kernel-live.mjs
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { browserFetch, reachFrom } from './browser-fetch.mjs';
import { startFakeJupyter } from './fake-jupyter.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'kernel-live-'));
const APP = '0.1.0-dev.17';
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify(APP) },
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-live.entry.ts'), formats: ['es'], fileName: 'state' } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: ORIGIN, href: `${ORIGIN}/?backend=mock` };
const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)), removeItem: (k) => local.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };

const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { backendFactories, MockBackend, KernelBackend, KERNEL_FILES, runtime, backendSwitch, kernelUi, dataset, datasets, LIVE_TEXT, steps, toasts, log, ui, openPending, verdict, ROOM_HEAD } = S;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 20000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await sleep(10);
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · cur ${datasets.current?.name} · busy ${steps.busy}`);
};
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const GB = 1e9;

// ---------------------------------------------------------------- backends: the browser (mock), the kernel (fake + mock in live mode)

const pyDir = join(root, 'src/py/sclab_web');
const appFiles = Object.fromEntries(readdirSync(pyDir).filter((f) => KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
const page = browserFetch({ origin: ORIGIN });
const tabStorage = new Map();
const built = [];
backendFactories.pyodide = () => {
  const b = new MockBackend();
  built.push(b);
  return b;
};
backendFactories.kernel = (profile) => {
  const b = new KernelBackend(profile, {
    appVersion: APP,
    sources: async () => appFiles,
    timeout: 5000,
    deps: {
      fetch: page,
      reach: reachFrom(),
      WebSocket: globalThis.WebSocket,
      storage: { getItem: (k) => tabStorage.get(k) ?? null, setItem: (k, v) => tabStorage.set(k, String(v)), removeItem: (k) => tabStorage.delete(k) },
      cookie: () => '',
      pageOrigin: ORIGIN,
      backoff: [10, 10, 10, 10, 10],
      navigationType: () => 'navigate',
    },
  });
  built.push(b);
  return b;
};

const TOKEN = 'tok-live-1234';
const fake = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP, allowOrigin: ORIGIN });
/** the kernel's Python: the mock in live mode (a new one after a restart: the kernel is empty again) */
let py = new MockBackend();
py.liveMode = true;
/** every comm method the kernel got */
const kcalls = [];
const viaPy = (method, p) => (kcalls.push(method), py.call(method, p));
fake.fallback = viaPy;
// the wire params of a read (path, name) as the mock takes them (a staged file)
for (const m of ['dataset.open', 'dataset.view'])
  fake.handlers[m] = (p) => viaPy(m, { staged: { path: p.path, name: p.name, bytes: 1 }, max_barcodes: p.max_barcodes ?? null, workflow: p.workflow ?? null, replace: !!p.replace, ...(p.activate === false ? { activate: false } : {}) });
const live = async () => (await py.call('dataset.live', {})).datasets.map((d) => d.name.replace(/\.h5ad$/, ''));

async function openServer(file) {
  await dataset.prepare({ kind: 'server', path: `data/${file}`, name: file, where: '/srv/' });
  await until(() => dataset.pending?.phase === 'check', `size check of ${file}`);
  await openPending(null);
}

try {
  await runtime.boot();
  const c = await kernelUi.connect(fake.baseUrl, TOKEN, false);
  eq([c.ok, runtime.backend.kind], [true, 'kernel'], 'connected to the kernel');
  await until(() => runtime.memory?.limit, 'the kernel memory report');
  const [k] = [...fake.kernels.values()];

  // ---- two opens: both stay live
  await openServer('pbmc.h5ad');
  await until(() => datasets.current?.name === 'pbmc' && !steps.busy, 'pbmc open');
  const A = datasets.current;
  ok(A.live && dataset.summary.live_id === A.live, 'pbmc: its live id from the kernel');
  // a step on it: Modified
  const run = await runtime.backend.call('step.run', { step: 'qc', params: {} });
  dataset.summary = run.summary;
  const aHist = dataset.summary.history.length;
  eq(datasets.editOf(A), 'Modified', 'pbmc changed: Modified');

  await openServer('bladder.h5ad');
  await until(() => datasets.current?.name === 'bladder' && !steps.busy, 'bladder open');
  const B = datasets.current;
  eq(await live(), ['pbmc', 'bladder'], 'the kernel holds both');
  eq([datasets.isLive(A), datasets.isLive(B), A.edit], [true, true, 'Modified'], 'both live; pbmc kept its edit state');
  eq(datasets.liveRecs.map((d) => [d.name, LIVE_TEXT.tag(d.bytes)]), [['pbmc', 'In kernel · 1.1 GB'], ['bladder', 'In kernel · 1.1 GB']], 'rows: In kernel · 1.1 GB, the current one too');
  ok(dataset.summary.history.length < aHist, "bladder's History is its own");

  // ---- a live row switches at once: activate, nothing staged or read
  kcalls.length = 0;
  datasets.pick(A.id);
  await until(() => lastToast() === 'Switched to pbmc', 'switched to pbmc');
  eq(lastToast(), 'Switched to pbmc', 'toast: Switched to pbmc');
  ok(kcalls.includes('dataset.activate') && !kcalls.some((m) => ['dataset.open', 'dataset.server_file', 'dataset.inspect', 'snapshot.save'].includes(m)), 'activate only: no stage, no read, no save');
  eq(dataset.summary.history.length, aHist, "pbmc's History as left (QC included)");
  eq([datasets.editOf(A), datasets.editOf(B)], ['Modified', ''], 'edit states kept per dataset');

  // ---- Duplicate (docs/contracts/datasets-files-pages.md §1): a deep copy in the kernel, a new live row, pbmc stays current
  kcalls.length = 0;
  const D = await datasets.duplicate(A.id);
  ok(D && D.name === 'pbmc copy' && D.live && D.live !== A.live, 'Duplicate: "pbmc copy", live under its own id');
  ok(kcalls.includes('dataset.duplicate') && !kcalls.some((m) => ['dataset.open', 'snapshot.save', 'dataset.activate'].includes(m)), 'dataset.duplicate only: nothing read, written or switched');
  eq(lastToast(), 'Duplicated as pbmc copy', 'toast: Duplicated as pbmc copy');
  eq([datasets.currentId, datasets.list.indexOf(D)], [A.id, datasets.list.indexOf(A) + 1], 'pbmc stays current; the copy right after it');
  eq((await live()).sort(), ['bladder', 'pbmc', 'pbmc copy'], 'the kernel holds the copy too');
  datasets.pick(D.id);
  await until(() => datasets.currentId === D.id && !steps.busy, 'switched to the copy');
  eq(dataset.summary.history.length, aHist, "the copy has pbmc's History");
  datasets.pick(A.id);
  await until(() => datasets.currentId === A.id && !steps.busy && lastToast() === 'Switched to pbmc', 'back to pbmc');
  D.edit = '';
  datasets.remove(D.id);
  await until(() => !datasets.list.includes(D), 'the copy removed');
  await sleep(50);
  eq((await live()).sort(), ['bladder', 'pbmc'], 'the kernel freed the copy');

  // ---- Unload: the current one can't; a clean one at once; a Modified one asks
  eq(datasets.unloadBlock(A), 'Current dataset', 'Unload: not the current one');
  datasets.unload(B.id);
  await until(() => !datasets.isLive(B), 'bladder unloaded');
  eq(lastToast(), 'Unloaded bladder · 1.1 GB freed', 'toast: Unloaded bladder · 1.1 GB freed');
  eq(await live(), ['pbmc'], 'the kernel freed it');
  eq(datasets.unloadBlock(B), LIVE_TEXT.notLive, 'Unload of a row not in memory: disabled');

  // bladder again: Not loaded, the load ask, from its source
  datasets.pick(B.id);
  eq(datasets.dialog, { kind: 'load', id: B.id }, 'Not loaded: the load ask');
  datasets.confirmLoad();
  await until(() => datasets.currentId === B.id && !steps.busy, 'bladder loaded again');
  ok(datasets.isLive(B) && datasets.isLive(A), 'both live again');
  datasets.unload(A.id);
  eq(datasets.dialog, { kind: 'unload', id: A.id }, 'Unload of Modified pbmc: asks first');
  datasets.closeDialog();
  ok(datasets.isLive(A), 'Cancel: pbmc stays');

  // ---- Remove on a live row: a Modified one asks (Cancel / Export… / Remove), a clean one goes at once and Undo reloads it
  datasets.remove(A.id);
  eq(datasets.dialog, { kind: 'removeLive', id: A.id }, 'Remove of Modified live pbmc: asks first');
  datasets.closeDialog();
  ok(datasets.list.includes(A) && datasets.isLive(A), 'Cancel: pbmc stays, live');
  kcalls.length = 0;
  datasets.remove(B.id); // bladder: current, clean
  await until(() => datasets.currentId === A.id && !steps.busy, 'bladder removed, pbmc current');
  eq([datasets.dialog, datasets.list.includes(B), lastToast()], [null, false, 'Removed bladder'], 'Remove of a clean live row: at once, toast with Undo');
  await until(() => kcalls.includes('dataset.unload'), 'the kernel was told to free bladder');
  eq(await live(), ['pbmc'], 'the kernel freed bladder');
  kcalls.length = 0;
  const undoMsg = toasts.msgs.at(-1);
  eq(undoMsg.act?.label, 'Undo', 'Removed bladder: Undo');
  toasts.act(undoMsg.id);
  await until(() => datasets.currentId === B.id && datasets.isLive(B) && !steps.busy, 'Undo: bladder reloaded from its source');
  ok(datasets.list.includes(B) && kcalls.includes('dataset.open'), 'Undo: back in the list, loaded again from the source (live, not Not loaded)');
  eq((await live()).sort(), ['bladder', 'pbmc'], 'the kernel holds both again');

  // ---- not enough kernel memory before an open
  await openServer('cells.h5ad');
  await until(() => datasets.current?.name === 'cells' && !steps.busy, 'cells open');
  const C = datasets.current;
  datasets.pick(B.id);
  await until(() => datasets.currentId === B.id && !steps.busy && lastToast() === 'Switched to bladder', 'back to bladder');

  // ---- Undo of a Remove on a live row that is not current: restored in the kernel, still not current
  {
    const was = JSON.stringify(dataset.summary);
    const stepsWas = JSON.stringify(steps.list);
    kcalls.length = 0;
    datasets.remove(C.id);
    await until(() => !datasets.list.includes(C) && kcalls.includes('dataset.unload'), 'cells removed, the kernel told to free it');
    eq(await live(), ['pbmc', 'bladder'], 'the kernel freed cells');
    eq([datasets.currentId, datasets.liveRecs.map((d) => d.name)], [B.id, ['pbmc', 'bladder']], 'Remove of a non-current live row: bladder stays current');
    const undo2 = toasts.msgs.at(-1);
    eq([undo2.text, undo2.act?.label], ['Removed cells', 'Undo'], 'Removed cells: Undo');
    kcalls.length = 0;
    // a slow read: longer than a toast's 4 s, which must stay
    const openIt = fake.handlers['dataset.open'];
    fake.handlers['dataset.open'] = async (p) => (await sleep(4300), openIt(p));
    toasts.act(undo2.id);
    const restoring = toasts.msgs.at(-1);
    eq([restoring.text, toasts.shown.includes(restoring.id)], ['Restoring cells', true], 'toast while it reloads: Restoring cells');
    ok(datasets.list.includes(C) && !datasets.isLive(C), 'back in the list, Not loaded until it is read');
    await sleep(4200);
    eq(toasts.shown.includes(restoring.id), true, 'still shown after 4 s: it stays while loading');
    await until(() => datasets.isLive(C), 'cells live again');
    fake.handlers['dataset.open'] = openIt;
    eq(toasts.shown.includes(restoring.id), false, 'the toast closes once it is live');
    eq([datasets.currentId, JSON.stringify(dataset.summary), JSON.stringify(steps.list)], [B.id, was, stepsWas], 'the current dataset, its summary and steps did not change');
    ok(kcalls.includes('dataset.open') && !kcalls.includes('dataset.activate'), 'the read added a slot, no activate');
    eq([(await py.call('dataset.live', {})).active, dataset.summary.live_id], [B.live, B.live], "the kernel's active dataset is still bladder");
    eq([(await live()).sort(), LIVE_TEXT.tag(C.bytes), toasts.msgs.at(-1).text], [['bladder', 'cells', 'pbmc'], LIVE_TEXT.tag(1.1 * GB), 'Restoring cells'], 'the row tag is In kernel again; no other toast');
    // switching to it later: its own summary and History
    datasets.pick(C.id);
    await until(() => datasets.currentId === C.id && !steps.busy && lastToast() === 'Switched to cells', 'switched to restored cells');
    eq([dataset.summary.name, dataset.summary.history.length, datasets.editOf(C)], ['cells', 3, ''], 'the restored dataset: its own summary and History (a fresh read: 3 base steps, none of the current dataset)');
    datasets.pick(B.id);
    await until(() => datasets.currentId === B.id && !steps.busy && lastToast() === 'Switched to bladder', 'back to bladder again');
    // a read that fails: the load error toast, the row stays Not loaded, the current dataset untouched
    kcalls.length = 0;
    datasets.remove(C.id);
    await until(() => !datasets.list.includes(C) && kcalls.includes('dataset.unload'), 'cells removed again');
    fake.handlers['dataset.open'] = () => ({ error: { type: 'OSError', message: 'disk gone' } });
    toasts.act(toasts.msgs.at(-1).id);
    await until(() => toasts.msgs.at(-1).kind === 'error', 'restore failed');
    eq([toasts.msgs.at(-1).text, datasets.isLive(C), datasets.currentId, toasts.shown.some((id) => toasts.msgs.find((m) => m.id === id)?.text === 'Restoring cells')], ["Can't load cells · disk gone", false, B.id, false], 'a failed restore: the load error toast, Not loaded, bladder current, no stuck toast');
    fake.handlers['dataset.open'] = openIt;
    datasets.pick(C.id);
    datasets.confirmLoad();
    await until(() => datasets.currentId === C.id && !steps.busy, 'cells loaded again');
    datasets.pick(B.id);
    await until(() => datasets.currentId === B.id && !steps.busy, 'bladder current once more');
  }
  A.bytes = 9 * GB;
  C.bytes = 6 * GB;
  py.liveBytes.set(C.live, 6 * GB);
  const limit = runtime.memory.limit;
  const free = datasets.kernelFree();
  ok(Math.abs(free - (limit - 224 * 2 ** 20 - 16.1 * GB)) < 1e6, 'free: the limit minus the baseline and the live datasets');
  await dataset.prepare({ kind: 'server', path: 'data/big.h5ad', name: 'big.h5ad', where: '/srv/' });
  await until(() => dataset.pending?.phase === 'check', 'size check of big');
  const v = verdict(dataset.pending.info, null, null, false, { used: 3 * GB, live: 16.1 * GB, n: 3 });
  eq([v.head, v.openOk, v.items[0]], [ROOM_HEAD, true, { name: 'In kernel', text: '3\u00a0datasets · 16.1 GB' }], 'size check: room only once others go · Open asks');
  await openPending(null);
  const ask = datasets.memAsk;
  ok(ask && ask.name === 'big' && ask.verb === 'open', 'Not enough kernel memory: asked for big');
  eq(LIVE_TEXT.memLine(ask.name, ask.need, ask.free).startsWith('big needs about 5.'), true, 'body: big needs about … · … free');
  eq(datasets.memRows().map((d) => d.name), ['pbmc', 'cells'], 'the checklist: the other live datasets (not the current one)');
  eq([datasets.memPlan.enough, datasets.memPlan.label], [false, 'Unload and open'], 'nothing checked: Unload and open, disabled');
  ask.sel = { [A.id]: true };
  eq([datasets.memPlan.enough, datasets.memPlan.label, datasets.editOf(A)], [true, 'Unload 1 and open · frees 9.0 GB', 'Modified'], 'pbmc checked: enough, its changes would be lost');
  ask.sel = { [C.id]: true };
  eq(datasets.memPlan.label, 'Unload 1 and open · frees 6.0 GB', 'cells checked instead');
  await datasets.confirmMemory();
  await until(() => datasets.current?.name === 'big' && !steps.busy, 'big open after the unload');
  ok(toasts.msgs.some((m) => m.text === 'Unloaded cells · 6.0 GB freed'), 'toast: Unloaded cells · 6.0 GB freed');
  eq(await live(), ['pbmc', 'bladder', 'big'], 'cells left the kernel, big came in');
  eq([datasets.isLive(C), datasets.memAsk], [false, null], 'cells Not loaded, the ask gone');

  // ---- merge live datasets: checked by default, read where they are
  A.bytes = 1.1 * GB;
  datasets.openMerge();
  eq(Object.keys(datasets.merge.sel).map((id) => datasets.rec(id).name).sort(), ['big', 'bladder', 'pbmc'], 'merge: the live datasets checked');
  datasets.setMerge({ sel: { [A.id]: true, [B.id]: true }, vals: { [A.id]: 'A', [B.id]: 'B' }, name: 'merged' });
  kcalls.length = 0;
  await datasets.previewMerge();
  eq([datasets.merge.error, !!datasets.mergeShown?.preview], ['', true], 'preview shown');
  ok(!kcalls.includes('merge.stage') && !kcalls.includes('merge.add_input'), 'nothing staged: live inputs read in place');
  const mem = datasets.mergeShown.mem;
  ok(Math.abs(mem.need - (2.2 * GB * 1.8 - 2.2 * GB)) < 1e6 && Math.abs(mem.free - datasets.kernelFree()) < 1, 'memory line: the inputs already in memory, the kernel\'s free memory');
  await datasets.createMerge();
  await until(() => datasets.current?.name === 'merged' && !steps.busy, 'merged');
  const M = datasets.current;
  ok(M.live && datasets.isLive(A) && datasets.isLive(B), 'the merge is live, its inputs stay live');
  eq(await live(), ['pbmc', 'bladder', 'big', 'merged'], 'the kernel holds the four');

  // ---- leaving the kernel: the confirm's notes, then the others stay in the kernel
  const browser = new MockBackend();
  const asked = backendSwitch.request(runtime.backend, browser);
  await until(() => backendSwitch.view?.notes.length > 1, 'the confirm');
  const view = backendSwitch.view;
  eq(view.notes.slice(1), ['3\u00a0other datasets stay in the kernel · 3.3 GB', "pbmc has unsaved changes · they're lost if the kernel stops"], 'confirm: the datasets staying, the Modified one');
  eq(view.links?.["pbmc has unsaved changes · they're lost if the kernel stops"]?.label, 'Export…', 'its Export… link');
  backendSwitch.cancelDialog();
  eq(await asked, 'cancel', 'Cancel: nothing changes');
  const realRequest = backendSwitch.request;
  backendSwitch.request = async () => 'switch'; // the move itself is test-kernel-move's
  await kernelUi.disconnect();
  eq(runtime.backend.kind, 'mock', 'the browser is the backend');
  eq([fake.kernels.size, log.events.some((e) => e.text === 'Backend · kernel kept with its datasets')], [1, true], 'the kernel is kept (detached, not shut down)');
  eq(await live(), ['pbmc', 'bladder', 'big'], 'the dataset that moved was closed in the kernel; the others stay');
  eq([A, B].map((d) => [datasets.isParked(d), datasets.isLive(d)]), [[true, false], [true, false]], 'in the browser: In kernel, not openable');
  datasets.pick(A.id);
  await sleep(50);
  eq(datasets.currentId, M.id, 'a row in the kernel: nothing happens');

  // ---- back to the kernel: reattached, live again; a dataset no record knows is adopted (listed as it is there)
  await py.call('dataset.open', { staged: { path: 'x', name: 'orphan.h5ad', bytes: 1 } });
  kcalls.length = 0;
  eq((await live()).at(-1), 'orphan', 'a dataset the app has no record of (a reload)');
  await kernelUi.connect(fake.baseUrl, TOKEN, false);
  eq([runtime.backend.kind, fake.kernels.size], ['kernel', 1], 'the same kernel again');
  await until(() => datasets.list.some((d) => d.name === 'orphan'), 'the sync after the reattach');
  await sleep(50);
  ok(datasets.isLive(A) && datasets.isLive(B), 'the rows kept there are live again');
  const orphan = datasets.list.find((d) => d.name === 'orphan');
  ok(datasets.isLive(orphan) && orphan.id !== datasets.currentId && !kcalls.includes('dataset.unload'), 'the orphan is adopted: a live row, not current, nothing unloaded');
  await py.call('dataset.unload', { ids: [orphan.live] });
  datasets.list = datasets.list.filter((d) => d !== orphan);
  eq(await live(), ['pbmc', 'bladder', 'big'], 'the kernel as before (orphan removed by the test)');
  backendSwitch.request = realRequest;

  // ---- Restart kernel's confirm names the other live datasets (they are lost too; replay covers the current one)
  S.kernelRestart.ask();
  eq(S.kernelRestart.view?.body.split('\n').at(-1), 'Also lost: 3 other datasets · 3.3\u00a0GB', 'Restart kernel: the others lost, with their size');
  S.kernelRestart.cancel();

  // ---- the kernel restarts: every dataset it held is lost
  py = new MockBackend();
  py.liveMode = true;
  fake.crash(k.id);
  await until(() => runtime.conn.state === 'restarted', 'restarted');
  eq([A, B].map((d) => [d.live, d.lost, datasets.isLive(d)]), [[null, true, false], [null, true, false]], 'lost: Not loaded');
  eq(LIVE_TEXT.lostTip, 'Kernel data lost · Reopen the dataset', 'their tooltip');
  ok(log.events.some((e) => e.text === 'Kernel data lost · pbmc'), 'logged per dataset');
  eq(datasets.liveRecs.length, 0, 'nothing live');
} finally {
  for (const b of built) await b.dispose?.().catch(() => {});
  await fake.close();
}

console.log(`test-kernel-live: ${n} checks passed`);
process.exit(0);
