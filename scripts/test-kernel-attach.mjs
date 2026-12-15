// Running kernels against scripts/fake-jupyter.mjs (no Python, no DOM): the app's state (runtime, datasets, kernels) is
// tab A; tabs B, C, D are bare KernelBackends with their own sessionStorage. Each fake kernel's Python is a MockBackend
// in live mode. Checks: the list (This tab / In another tab / Free, names, "+1", tooltip, idle and memory, the header with
// culling, the amber countdown, other kernels counted; probes silent with their own session and PROBE_USER, the owning
// tab not taking them for a notebook's code, an unchanged kernel not asked again), Take over (confirm, the other tab
// moved, A adopts the kernel's datasets and the last one used becomes current, toast "Attached · …"), Attach (confirm
// when this tab's kernel holds datasets, back to the first kernel), two tabs attaching one free kernel at once (first
// wins, the second refused and back on its own kernel), A taken over (moved: banner, lock, top bar; Take it back),
// Shut down (another tab's: that tab reads "Kernel shut down from another tab"; an empty one at once; this tab's own:
// the no-kernel state, Start new kernel), "Attach to a running kernel?" on start (free kernels only, never another tab's),
// a restored tab (the same kernel id, navigation back_forward: the old comm closed, or left open by a page that died),
// and a culled kernel ("Kernel shut down after 1 min idle").
//
//   node scripts/test-kernel-attach.mjs
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { browserFetch, reachFrom } from './browser-fetch.mjs';
import { startFakeJupyter } from './fake-jupyter.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'kernel-attach-'));
const APP = '0.1.0-dev.17';
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify(APP) },
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-attach.entry.ts'), formats: ['es'], fileName: 'state' } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: ORIGIN, href: `${ORIGIN}/?backend=mock` };
const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)), removeItem: (k) => local.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const clip = [];
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => clip.push(t) } }, configurable: true });

const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { backendFactories, MockBackend, KernelBackend, kernelOffer, PROBE_USER, KERNEL_FILES, runtime, kernelUi, kernels, KERNELS_TEXT: T, hostLock, backendButton, dataset, datasets, steps, toasts, ui, openPending } = S;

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
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · conn ${runtime.conn.state}`);
};
const rejects = async (p, what) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error(`FAILED: ${what} · resolved`);
};
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const NB = ' ';

// ---------------------------------------------------------------- the fake server; one mock Python per kernel

const pyDir = join(root, 'src/py/sclab_web');
const appFiles = Object.fromEntries(readdirSync(pyDir).filter((f) => KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
const page = browserFetch({ origin: ORIGIN });
const TOKEN = 'tok-attach-5678';
const fake = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP, allowOrigin: ORIGIN });
const pys = new Map();
const pyOf = (k) => {
  if (!pys.has(k.id)) {
    const p = new MockBackend();
    p.liveMode = true;
    pys.set(k.id, p);
  }
  return pys.get(k.id);
};
fake.fallback = (method, p, ctx) => pyOf(ctx.kernel).call(method, p);
for (const m of ['dataset.open', 'dataset.view'])
  fake.handlers[m] = (p, ctx) => pyOf(ctx.kernel).call(m, { staged: { path: p.path, name: p.name, bytes: 1 }, max_barcodes: null, workflow: p.workflow ?? null, replace: !!p.replace });
/** unsaved flags the kernel reports, by dataset name */
const unsaved = new Set();
/** what each kernel's status says: its mock Python's live datasets (a change is work in that kernel: its idle clock
 *  moves, so the list asks again) */
const touch = (id) => (fake.kernels.get(id).lastActivity = new Date().toISOString());
async function syncStatus() {
  for (const k of fake.kernels.values()) {
    if (!pys.has(k.id)) continue;
    const r = await pyOf(k).call('dataset.live', {});
    k.active = r.active;
    k.datasets = r.datasets.map((d) => ({ id: d.id, name: d.name.replace(/\.h5ad$/, ''), n_obs: d.n_obs ?? 0, n_vars: d.n_vars ?? 0, bytes: d.bytes, done: 0, base_hist: 0, saved_hist: null, unsaved: unsaved.has(d.name.replace(/\.h5ad$/, '')) }));
  }
}
const kernelOf = (b) => fake.kernels.get(b.kernelId);

const memStorage = () => {
  const m = new Map();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const KEY = `sclab-web:kernel:${fake.baseUrl}`;
const deps = (storage, nav = 'navigate') => ({
  fetch: page,
  reach: reachFrom(),
  WebSocket: globalThis.WebSocket,
  storage,
  cookie: () => '',
  pageOrigin: ORIGIN,
  backoff: [10, 10, 10, 10, 10],
  navigationType: () => nav,
});
const profile = { baseUrl: fake.baseUrl, auth: { kind: 'token', token: TOKEN }, sameOrigin: false };
/** another tab: a bare KernelBackend; `choose`: its answer to the offer (none: never asked) */
function tab(storage = memStorage(), nav = 'navigate') {
  const b = new KernelBackend(profile, { appVersion: APP, sources: async () => appFiles, timeout: 5000, deps: deps(storage, nav) });
  const events = [];
  b.subscribe((e) => events.push(e));
  return { b, events, storage };
}
async function bootTab(t, choose = null) {
  const app = kernelOf.choose;
  const asked = [];
  const was = kernelOffer.choose;
  kernelOffer.choose = choose
    ? async (rows) => (asked.push(rows.map((r) => r.id)), choose(rows))
    : async (rows) => (asked.push(rows.map((r) => r.id)), null);
  try {
    await t.b.boot(() => {});
  } finally {
    kernelOffer.choose = was;
  }
  void app;
  return asked;
}

// tab A (the app's state) uses this storage
const tabA = memStorage();
backendFactories.pyodide = () => new MockBackend();
backendFactories.kernel = (p) => new KernelBackend(p, { appVersion: APP, sources: async () => appFiles, timeout: 5000, deps: deps(tabA) });

async function openServer(file) {
  await dataset.prepare({ kind: 'server', path: `data/${file}`, name: file, where: '/srv/' });
  await until(() => dataset.pending?.phase === 'check', `size check of ${file}`);
  await openPending(null);
  await until(() => datasets.current?.name === file.replace(/\.h5ad$/, '') && !steps.busy, `${file} open`);
}
const refresh = async () => {
  await syncStatus();
  await kernels.refresh();
};
const row = (id) => kernels.rows.find((r) => r.id === id);

try {
  await runtime.boot();
  const c = await kernelUi.connect(fake.baseUrl, TOKEN, false);
  eq([c.ok, runtime.backend.kind], [true, 'kernel'], 'A: connected');
  const K1 = runtime.backend.kernelId;
  await openServer('pbmc.h5ad');

  // ---- B starts: A has the only kernel, so no offer; B gets its own
  const B = tab();
  eq(await bootTab(B), [], 'B: no free kernel, nothing offered (never another tab\'s)');
  const K2 = B.b.kernelId;
  ok(K2 && K2 !== K1, 'B: a kernel of its own');
  await B.b.call('dataset.open', { staged: { path: 'data/bladder.h5ad', name: 'bladder.h5ad' } });
  await B.b.call('dataset.open', { staged: { path: 'data/kidney.h5ad', name: 'kidney.h5ad' } });
  await B.b.call('dataset.open', { staged: { path: 'data/lung.h5ad', name: 'lung.h5ad' } });
  // a plain notebook kernel (no sclab_web): counted, not listed
  const plain = await (await page(`${fake.baseUrl}api/kernels`, { method: 'POST', headers: { Authorization: `token ${TOKEN}` }, body: '{}' })).json();

  // ---- the list
  fake.cull = { idle: 7200, interval: 300 };
  const bEvents = B.events.length;
  await refresh();
  eq(kernels.header, `2 running · idle kernels shut down after 2${NB}h`, 'header: 2 running · culling');
  eq(kernels.rows.map((r) => [r.tag, r.tagText, r.act]), [['this', 'This tab', null], ['other', 'In another tab', 'takeover']], 'rows: This tab, In another tab (Take over)');
  eq([row(K1).names, row(K1).more], [['pbmc'], 0], 'This tab: its dataset');
  eq([row(K2).names, row(K2).more, row(K2).tip.split('\n').length], [['lung', 'bladder'], 1, 3], "B's kernel: the last one used first, two names, +1, tooltip one line each");
  ok(/^lung · [\d,]+ × [\d,]+$/.test(row(K2).tip.split('\n')[0]), `tooltip line: name · n_obs × n_vars (${row(K2).tip.split('\n')[0]})`);
  eq(row(K2).line, `Idle 0${NB}min · 3.1${NB}GB`, 'line 2: Idle · memory');
  eq(kernels.list.others, 1, 'the plain kernel: counted');
  eq(T.others(1), '1 other kernel on this server', 'its line');
  const k2 = fake.kernels.get(K2);
  ok(k2.probes.length === 1 && k2.probes[0].username === PROBE_USER && k2.probes[0].silent && !k2.probes[0].store_history, 'probe: silent, no History, PROBE_USER');
  ok(!k2.probes.some((p) => [...k2.sessions.keys()].length < 2), 'probe: a session of its own');
  ok(!B.events.slice(bEvents).some((e) => e.type === 'activity' && e.busy), "B doesn't take the probe for a notebook's code");
  ok(!fake.kernels.get(plain.id).registered, 'the plain kernel was asked, never registered');
  await refresh();
  eq(k2.probes.length, 1, 'an unchanged kernel is not asked again');
  // the amber countdown: a free kernel near culling
  const K3 = (await (async () => {
    const D = tab();
    await bootTab(D);
    const id = D.b.kernelId;
    D.b.detach();
    return id;
  })());
  await sleep(30);
  fake.kernels.get(K3).lastActivity = new Date(Date.now() - (7200 - 600) * 1000).toISOString();
  await refresh();
  eq([row(K3).tag, row(K3).act, row(K3).amber, row(K3).line, row(K3).names], ['free', 'attach', true, `Shuts down in 10${NB}min`, []], 'Free, near culling: amber "Shuts down in 10 min", no datasets');
  eq(T.noDatasets, 'No datasets', 'an empty kernel reads No datasets');

  // ---- Take over B's kernel: confirm, B moved, A adopts its datasets
  kernels.takeOver(K2);
  eq([kernels.confirm.kind, kernels.confirm.title, kernels.confirm.line, kernels.confirm.go], ['takeover', 'Take over this kernel?', 'The other tab disconnects · the work stays in the kernel', 'Take over'], 'Take over: the confirm');
  const pending = B.b.call('debug.sleep', { seconds: 5 });
  pending.catch(() => {}); // rejects before it is awaited below
  kernels.go();
  await until(() => runtime.backend.kernelId === K2 && !runtime.switching && lastToast()?.startsWith('Attached'), 'A attached to K2');
  eq(lastToast(), 'Attached · bladder, kidney, lung', 'toast: Attached · names');
  eq((await rejects(pending, 'B moved')).type, 'KernelMoved', "B's pending call: KernelMoved");
  ok(B.events.some((e) => e.type === 'connection' && e.state === 'moved' && e.message === 'This kernel moved to another tab'), 'B: moved');
  eq(B.storage.m.get(KEY), undefined, "B forgets the kernel id (its reload won't take it back)");
  eq(datasets.list.map((d) => d.name).sort(), ['bladder', 'kidney', 'lung'], "A: K2's datasets; pbmc stays in K1");
  eq([datasets.current?.name, dataset.summary?.name?.replace(/\.h5ad$/, ''), ui.screen], ['lung', 'lung', 'workspace'], 'the last one used is current');
  eq(tabA.m.get(KEY), K2, "A's tab remembers K2");
  await refresh();
  eq([row(K1).tag, row(K2).tag], ['free', 'this'], 'K1 Free now, K2 This tab');

  // ---- Attach K1 back: this tab's kernel holds datasets, so it asks
  kernels.attach(K1);
  eq([kernels.confirm.kind, kernels.confirm.title, kernels.confirm.line, kernels.confirm.go], ['attach', 'Attach to this kernel?', "This tab's kernel keeps running · it stays in this list", 'Attach'], 'Attach: the confirm');
  kernels.cancel();
  eq([kernels.confirm, runtime.backend.kernelId], [null, K2], 'Cancel: nothing');
  kernels.attach(K1);
  kernels.go();
  await until(() => runtime.backend.kernelId === K1 && !runtime.switching && lastToast() === 'Attached · pbmc', 'A back on K1');
  eq([datasets.list.map((d) => d.name), datasets.current?.name], [['pbmc'], 'pbmc'], 'pbmc again');

  // ---- two tabs attach the same free kernel at once: the first wins, the second is refused and keeps its own
  const C = tab();
  await bootTab(C, () => null);
  const KC = C.b.kernelId;
  const D = tab();
  await bootTab(D, () => null);
  const KD = D.b.kernelId;
  const [rc, rd] = await Promise.allSettled([C.b.attach(K2, false), D.b.attach(K2, false)]);
  eq([rc.status, rd.status], ['fulfilled', 'rejected'], 'one wins');
  eq([rd.reason.type, rd.reason.message], ['KernelRefused', 'Another tab is using this kernel'], 'the other: KernelRefused');
  eq([C.b.kernelId, D.b.kernelId], [K2, KD], 'the refused tab is back on its own kernel');
  eq((await D.b.call('debug.sleep', { seconds: 0.01 })).slept, 0.01, 'and it works');
  eq(T.attachRefused, "Can't attach · another tab attached first", 'the app says so');
  void KC;

  // ---- A taken over: moved, the banner, the lock, the top bar; Take it back
  await C.b.attach(K1, true);
  await until(() => runtime.conn.state === 'moved', 'A moved');
  eq(kernels.banner, { title: 'This kernel moved to another tab', line: '', takeBack: true }, 'banner: This kernel moved to another tab · Take it back');
  eq(hostLock(), 'Moved to another tab', 'the work is locked');
  eq(backendButton(true, 'Kernel', runtime.conn).extra, 'Moved to another tab', 'top bar: Moved to another tab');
  kernels.takeBack();
  eq([kernels.confirm.kind, kernels.confirm.title, kernels.confirm.id], ['takeover', 'Take over this kernel?', K1], 'Take it back: the same confirm');
  kernels.go();
  await until(() => runtime.conn.state === 'connected' && !runtime.switching && runtime.backend.kernelId === K1, 'A has K1 again');
  ok(C.events.some((e) => e.type === 'connection' && e.state === 'moved'), 'C moved');
  eq([datasets.current?.name, hostLock()], ['pbmc', ''], 'pbmc current, unlocked');

  // ---- Shut down another tab's kernel: with datasets it asks (saved / unsaved), the owner reads it
  await D.b.attach(K2, true); // D owns K2 (bladder, kidney, lung)
  await refresh();
  kernels.shutDown(K2);
  eq([kernels.confirm.title, kernels.confirm.line, kernels.confirm.danger, kernels.confirm.exportId], ['Shut down this kernel?', '3 datasets close · all are saved', false, null], 'Shut down, all saved');
  kernels.cancel();
  unsaved.add('kidney');
  touch(K2);
  await refresh();
  kernels.shutDown(K2);
  eq([kernels.confirm.line, kernels.confirm.danger, kernels.confirm.exportId], ["kidney has unsaved changes · they're lost", true, null], "unsaved: they're lost, danger; no Export… for another tab's");
  unsaved.add('lung');
  touch(K2);
  await refresh();
  kernels.shutDown(K2);
  eq(kernels.confirm.line, "2 datasets have unsaved changes · they're lost", 'several unsaved');
  kernels.go();
  await until(() => !fake.kernels.has(K2), 'K2 deleted');
  await until(() => D.events.some((e) => e.type === 'connection' && e.state === 'gone'), 'D told');
  const gone = D.events.find((e) => e.type === 'connection' && e.state === 'gone');
  eq([gone.message, gone.reason], ['Kernel shut down from another tab', 'elsewhere'], 'D: Kernel shut down from another tab');
  eq(lastToast(), 'Kernel shut down', 'toast: Kernel shut down');
  // an empty kernel: at once
  await refresh();
  kernels.shutDown(K3);
  eq(kernels.confirm, null, 'an empty kernel: no confirm');
  await until(() => !fake.kernels.has(K3), 'K3 deleted');
  kernels.copyId(K1);
  eq([clip.at(-1), lastToast()], [K1, 'Kernel ID copied'], 'Copy kernel ID');

  // ---- "Attach to a running kernel?" on start: free kernels only
  C.b.detach(); // KC... C held K1 until A took it back; its own first kernel KC is free
  await sleep(30);
  const E = tab();
  const asked = await bootTab(E, (rows) => rows[0].id);
  ok(asked.length === 1 && asked[0].includes(KC) && !asked[0].includes(K1), 'offered: the free kernel, not A\'s');
  eq([E.b.kernelId, fake.kernels.size], [KC, [...fake.kernels.keys()].length], 'E attached it, no new kernel');
  // the app's own offer: kernels.offer, answered by a pick
  const p = kernelOffer.choose([{ id: 'x', tag: 'free', busy: false, datasets: [{ id: 'd', name: 'pbmc-12k' }], active: null, memory: 3.1e9, lastActivity: Date.now() - 12 * 60_000, connections: 0 }]);
  eq([T.offerTitle, T.offerCount(1), kernels.offerRows()[0].names, kernels.offerRows()[0].line], ['Attach to a running kernel?', '1 running kernel · Attach or start new', 'pbmc-12k', `Idle 12${NB}min · 3.1${NB}GB`], 'the offer: compact rows');
  kernels.pick(null);
  eq(await p, null, 'Start new kernel: null');

  // ---- a restored tab (reopen closed tab): the same kernel id, navigation back_forward
  E.b.detach(); // closed: pagehide closed its comm
  await sleep(30);
  const R = tab(memStorage(), 'back_forward');
  R.storage.setItem(KEY, KC);
  eq(await bootTab(R), [], 'restored: nothing offered');
  eq([R.b.kernelId, fake.kernels.get(KC).commOpens.at(-1).data], [KC, { takeover: true }], 'restored, no socket on it: reattached, taking the comm');
  eq((await R.b.call('debug.sleep', { seconds: 0.01 })).slept, 0.01, 'restored: works');
  // the old page died before its comm closed: the comm is left, no socket open
  R.b.conn.closeSocket();
  await sleep(30);
  ok(fake.kernels.get(KC).comm, 'a stale comm left in the kernel');
  const R2 = tab(memStorage(), 'back_forward');
  R2.storage.setItem(KEY, KC);
  await bootTab(R2);
  eq([R2.b.kernelId, fake.kernels.get(KC).commOpens.at(-1).data], [KC, { takeover: true }], 'restored over a stale comm: taken over');
  // the original still connected (a duplicated tab): refused, a kernel of its own
  const R3 = tab(memStorage(), 'back_forward');
  R3.storage.setItem(KEY, KC);
  await bootTab(R3);
  ok(R3.b.kernelId !== KC && fake.kernels.get(KC).commOpens.at(-1).data && !fake.kernels.get(KC).commOpens.at(-1).data.takeover, 'restored while another tab is connected: not taken, its own kernel');

  // ---- this tab's own kernel: Shut down, then Start new kernel
  await refresh();
  kernels.shutDown(K1);
  eq([kernels.confirm.line, kernels.confirm.danger], ["pbmc closes · it's saved", false], 'own kernel, pbmc clean');
  kernels.go();
  await until(() => runtime.conn.state === 'gone', 'A: gone');
  eq([runtime.conn.reason, kernels.banner.title, kernels.banner.takeBack, hostLock()], ['self', 'Kernel shut down', false, 'Kernel shut down'], 'the no-kernel state');
  ok(!fake.kernels.has(K1), 'K1 deleted');
  await kernels.startNew();
  ok(runtime.backend.kernelId && runtime.backend.kernelId !== K1 && runtime.status === 'ready', 'Start new kernel: a new kernel, ready');
  eq([datasets.current?.name, runtime.conn.state, hostLock()], ['pbmc', 'restarted', 'Reopen the dataset first'], 'pbmc open: Kernel data lost · Reopen the dataset');

  // ---- culled while the socket was down: "Kernel shut down after 1 min idle"
  fake.cull = { idle: 1, interval: 1 };
  await kernels.startNew(); // the hello now says culling is on (1 s)
  await sleep(1100);
  const KA = runtime.backend.kernelId;
  fake.dropSockets();
  fake.remove(KA);
  await until(() => runtime.conn.state === 'gone', 'A: culled');
  eq([runtime.conn.reason, kernels.banner.title], ['culled', `Kernel shut down after 1${NB}min idle`], 'culled: Kernel shut down after 1 min idle');

  console.log(`test-kernel-attach: ${n} checks passed`);
} finally {
  await fake.close();
}
process.exit(0);
