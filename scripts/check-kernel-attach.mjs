// Real-backend check of Running kernels: the app's KernelBackend (bundled for Node, scripts/kernel.entry.ts) as several
// tabs against a REAL Jupyter Server (the `sclab-web` command of .venv-kernel with this checkout's Python on PYTHONPATH,
// 127.0.0.1, a random free port, a throwaway token, culling configured as `start.sh --cull 2` does). Synthetic data only.
//
//   npm run check:kernel-attach -- <synthetic.h5ad>   (or SCLAB_SYNTHETIC=<file>)
//
// Covers: the list (This tab / another tab's / free; the probe's status: datasets with shape and unsaved, culling from
// the server's config; a plain kernel counted; the owning tab not disturbed), the offer on start (never another tab's
// kernel), two tabs attaching one free kernel at once (the first wins, the second refused and back on its own), take
// over (the other tab reads moved and can't call), take it back, shut down another tab's kernel (that tab
// reads "Kernel shut down from another tab"), a restored tab (same kernel id, back_forward: the comm closed by pagehide,
// or left open by a page that died), this tab's own shutdown, and the token in no event or error.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = process.argv[2] ?? process.env.SCLAB_SYNTHETIC;
if (!data || !existsSync(data)) {
  console.error('usage: npm run check:kernel-attach -- <synthetic.h5ad>   (or SCLAB_SYNTHETIC=<file>)');
  process.exit(2);
}
const venv = join(root, '.venv-kernel');
if (!existsSync(join(venv, 'bin/sclab-web'))) {
  console.error('no .venv-kernel (node scripts/kernel-env.mjs)');
  process.exit(2);
}
const APP = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const TOKEN = randomBytes(24).toString('hex');
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'check-attach-'));
const CULL = 7200;

const printed = [];
const real = {};
for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
  real[m] = console[m].bind(console);
  console[m] = (...a) => {
    printed.push(a.map(String).join(' '));
    real[m](...a);
  };
}
const seen = [];
const note = (x) => (seen.push(JSON.stringify(x, Object.getOwnPropertyNames(x ?? {}))), x);
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  console.log(`ok · ${w}`);
};
const same = (got, want, w) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  assert(ok, ok ? w : `${w}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, what, ms = 20000) => {
  const t = Date.now();
  while (!(await cond())) {
    if (Date.now() - t > ms) throw new Error(`FAILED: ${what} · timed out`);
    await sleep(50);
  }
  console.log(`ok · ${what}`);
};
const rejects = async (p, what) => {
  try {
    await p;
  } catch (e) {
    note(e);
    return e;
  }
  throw new Error(`FAILED: ${what} · resolved`);
};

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
const dataPath = join(rootDir, basename(data));
copyFileSync(data, dataPath);
const port = await freePort();
const base = `http://127.0.0.1:${port}/`;
const logPath = join(tmp, 'server.log');
const scrubTok = (s) => String(s).split(TOKEN).join('[redacted]');
const env = {
  ...process.env,
  JUPYTER_TOKEN: TOKEN,
  JUPYTER_CONFIG_DIR: join(tmp, 'config'),
  JUPYTER_DATA_DIR: join(tmp, 'data'),
  JUPYTER_RUNTIME_DIR: join(tmp, 'runtime'),
  IPYTHONDIR: join(tmp, 'ipython'),
  // this checkout's Python (server extension and kernel package), whatever the venv's editable install points at
  PYTHONPATH: [join(root, 'src/py'), process.env.PYTHONPATH].filter(Boolean).join(':'),
  PATH: `${join(venv, 'bin')}:${process.env.PATH}`,
};
const logFd = openSync(logPath, 'w');
const server = spawn(
  join(venv, 'bin/sclab-web'),
  [
    '--no-browser', '--ip', '127.0.0.1', '--port', String(port), '--ServerApp.port_retries=0', `--ServerApp.root_dir=${rootDir}`,
    `--MappingKernelManager.cull_idle_timeout=${CULL}`, '--MappingKernelManager.cull_interval=300', '--MappingKernelManager.cull_connected=False', '--MappingKernelManager.cull_busy=False',
  ],
  { cwd: rootDir, env, stdio: ['ignore', logFd, logFd] },
);
let serverExit = null;
server.on('exit', (code, sig) => (serverExit = { code, sig }));
const stopServer = async () => {
  if (serverExit) return;
  server.kill('SIGTERM');
  for (let i = 0; i < 100 && !serverExit; i++) await sleep(100);
  if (!serverExit) server.kill('SIGKILL');
  for (let i = 0; i < 50 && !serverExit; i++) await sleep(100);
};
const serverLog = () => scrubTok(existsSync(logPath) ? readFileSync(logPath, 'utf8') : '');
const rest = async (method, path, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: { Authorization: `token ${TOKEN}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return r.status === 204 ? null : r.json();
};

let failed = null;
const tabs = [];
try {
  for (let i = 0; ; i++) {
    if (serverExit) throw new Error(`the Jupyter server exited at start-up\n${serverLog()}`);
    try {
      if ((await fetch(`${base}api/status`, { headers: { Authorization: `token ${TOKEN}` } })).ok) break;
    } catch {
      /* not yet */
    }
    if (i > 300) throw new Error(`the Jupyter server did not start\n${serverLog()}`);
    await sleep(100);
  }
  console.log(`Jupyter Server up on 127.0.0.1:${port}, culling after ${CULL} s`);

  const out = join(tmp, 'bundle');
  await build({ configFile: false, root, logLevel: 'warn', build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel.entry.ts'), formats: ['es'], fileName: 'kernel' } } });
  const K = await import(pathToFileURL(join(out, 'kernel.js')).href);
  const { KernelBackend, KERNEL_FILES, running } = K;
  const pyDir = join(root, 'src/py/sclab_web');
  const files = Object.fromEntries(readdirSync(pyDir).filter((f) => KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
  const memStorage = () => {
    const m = new Map();
    return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  const KEY = `sclab-web:kernel:${base}`;
  const prof = { baseUrl: base, auth: { kind: 'token', token: TOKEN }, sameOrigin: false };
  /** a tab: its own sessionStorage and navigation type; `offered`: what the offer on start showed it */
  const tab = (name, storage = memStorage(), nav = 'navigate') => {
    const b = new KernelBackend(prof, { appVersion: APP, sources: async () => files, timeout: 120_000, deps: { storage, cookie: () => '', pageOrigin: 'http://localhost:5173', navigationType: () => nav, backoff: [50, 50, 50] } });
    const events = [];
    b.subscribe((e) => events.push(note(e)));
    const t = { name, b, events, storage, offered: [] };
    tabs.push(t);
    return t;
  };
  /** boot `t`; the offer on start answered by `choose` (none: a new kernel) */
  const boot = async (t, choose = () => null) => {
    const was = running.kernelOffer.choose;
    running.kernelOffer.choose = async (rows) => (t.offered.push(rows.map((r) => r.id)), choose(rows));
    try {
      return await t.b.boot((e) => note(e));
    } finally {
      running.kernelOffer.choose = was;
    }
  };
  const state = (t, s) => t.events.some((e) => e.type === 'connection' && e.state === s);

  // ---- A: a kernel, the dataset, one step (unsaved)
  const A = tab('A');
  await boot(A);
  const K1 = A.b.kernelId;
  assert(A.b.module === 'sclab_web' && A.b.cull?.idle === CULL, `A: booted, hello says culling after ${A.b.cull?.idle} s (the server extension passed it to the kernel)`);
  const s = await A.b.call('dataset.open', { staged: { path: dataPath, name: basename(dataPath) } });
  await A.b.call('step.run', { step: 'qc', params: {} });

  // ---- B starts: A's kernel isn't offered
  const B = tab('B');
  await boot(B, (rows) => rows[0].id);
  const K2 = B.b.kernelId;
  same([B.offered, K2 !== K1], [[], true], 'B: nothing offered (A has the only kernel), a kernel of its own');
  // a plain notebook kernel (no sclab_web)
  const plain = await rest('POST', 'api/kernels', { name: 'python3', path: '' });

  // ---- the list, from A
  const bAct = B.events.length;
  let list = await A.b.runningKernels();
  const r1 = list.rows.find((r) => r.id === K1);
  const r2 = list.rows.find((r) => r.id === K2);
  same([r1?.tag, r2?.tag, list.others, list.cull], ['this', 'other', 1, { idle: CULL, interval: 300 }], 'list: This tab, another tab\'s, the plain kernel counted, culling');
  const d = r1.datasets[0];
  same([r1.datasets.length, d.name, d.n_obs, d.unsaved], [1, s.name, (await A.b.call('dataset.summary', {})).n_obs, true], `A's kernel: ${d.name} · ${d.n_obs} × ${d.n_vars}, unsaved after QC`);
  assert(r1.memory > 1e7 && r2.datasets.length === 0, `probe: memory ${(r1.memory / 1e9).toFixed(2)} GB; B's kernel empty`);
  await sleep(300);
  assert(!B.events.slice(bAct).some((e) => e.type === 'activity' && e.busy), "B doesn't take A's probe for a notebook's code");
  const before = (await rest('GET', 'api/kernels')).find((k) => k.id === K2).last_activity;
  list = await A.b.runningKernels();
  same((await rest('GET', 'api/kernels')).find((k) => k.id === K2).last_activity, before, 'an unchanged kernel is not asked again (its idle clock stays)');

  // ---- two tabs attach one free kernel at once
  const F = tab('F');
  await boot(F);
  const KF = F.b.kernelId;
  F.b.detach();
  await sleep(300);
  same((await A.b.runningKernels()).rows.find((r) => r.id === KF)?.tag, 'free', 'a detached kernel reads Free');
  const C = tab('C');
  await boot(C, (rows) => (rows.some((r) => r.id === KF) ? null : null));
  const KC = C.b.kernelId;
  assert(C.offered.length === 1 && C.offered[0].includes(KF) && !C.offered[0].includes(K1) && !C.offered[0].includes(K2), 'C on start: offered the free kernel only');
  const D = tab('D');
  await boot(D);
  const KD = D.b.kernelId;
  const [rc, rd] = await Promise.allSettled([C.b.attach(KF, false), D.b.attach(KF, false)]);
  const winner = rc.status === 'fulfilled' ? C : D;
  const loser = winner === C ? D : C;
  const lost = winner === C ? rd : rc;
  same([[rc.status, rd.status].sort(), lost.reason?.type], [['fulfilled', 'rejected'], 'KernelRefused'], `two tabs at once: ${winner.name} wins, ${loser.name} refused`);
  same(loser.b.kernelId, loser === C ? KC : KD, `${loser.name} is back on its own kernel`);
  assert((await loser.b.call('env.info', {})).sclab, `${loser.name} works`);
  assert((await winner.b.call('env.info', {})).sclab, `${winner.name} works on the kernel it attached`);

  // ---- take over: B takes A's kernel; A reads moved
  await B.b.attach(K1, true);
  await waitFor(() => state(A, 'moved'), 'A: moved');
  same(A.events.findLast((e) => e.state === 'moved').message, 'This kernel moved to another tab', 'A: "This kernel moved to another tab"');
  same(A.storage.m.get(KEY), undefined, "A forgets the stored id (its reload won't take the kernel back)");
  const live = await B.b.call('dataset.live', {});
  same(live.datasets.map((x) => [x.name, x.unsaved]), [[s.name, true]], 'B sees the dataset A left, unsaved');
  same((await rejects(A.b.call('dataset.live', {}), 'A after moved')).type, 'BackendError', "A can't call any more");

  // ---- take it back
  await A.b.attach(K1, true);
  await waitFor(() => state(B, 'moved'), 'Take it back: B moved');
  same((await A.b.call('dataset.live', {})).datasets.length, 1, 'A has its kernel and dataset again');

  // ---- shut down another tab's kernel: B attaches K2 again, A shuts it down
  await B.b.attach(K2, false);
  await A.b.shutdownKernel(K2);
  await waitFor(() => state(B, 'gone'), 'B: gone');
  const g = B.events.findLast((e) => e.state === 'gone');
  same([g.message, g.reason], ['Kernel shut down from another tab', 'elsewhere'], 'B: "Kernel shut down from another tab"');
  same((await rest('GET', 'api/kernels')).some((k) => k.id === K2), false, 'K2 deleted');

  // ---- a restored tab (reopen closed tab): the same kernel id, back_forward
  A.b.detach(); // pagehide: the comm closes, the kernel stays
  await sleep(300);
  const RS = memStorage();
  RS.setItem(KEY, K1);
  const R = tab('R', RS, 'back_forward');
  await boot(R);
  same([R.b.kernelId, R.offered], [K1, []], 'restored tab: reattached to its kernel, nothing offered');
  same((await R.b.call('dataset.live', {})).datasets.map((x) => x.name), [s.name], 'restored tab: the kernel still holds the dataset (the app adopts it)');
  // the page died before pagehide: its comm stays open in the kernel, no socket
  R.b.conn.closeSocket();
  await waitFor(async () => (await rest('GET', `api/kernels/${K1}`)).connections === 0, 'the dead page left no socket');
  const RS2 = memStorage();
  RS2.setItem(KEY, K1);
  const R2 = tab('R2', RS2, 'back_forward');
  await boot(R2);
  same(R2.b.kernelId, K1, 'restored over a stale comm: taken over (nobody is connected)');
  same((await R2.b.call('dataset.live', {})).datasets.length, 1, 'restored: works, the data kept');
  // the same id while that tab is connected (a duplicated tab): refused, a kernel of its own, nothing taken
  const RS3 = memStorage();
  RS3.setItem(KEY, K1);
  const R3 = tab('R3', RS3, 'back_forward');
  await boot(R3);
  assert(R3.b.kernelId !== K1 && !state(R2, 'moved'), 'a duplicate while the first is connected: its own kernel, the first keeps K1');

  // ---- this tab's own kernel: shut down
  await R2.b.shutdownKernel(K1);
  const own = R2.events.findLast((e) => e.state === 'gone');
  same([own?.reason, (await rest('GET', 'api/kernels')).some((k) => k.id === K1)], ['self', false], 'own shutdown: gone (self), K1 deleted');

  // ---- the token nowhere
  const hay = [...printed, ...seen];
  same(hay.filter((x) => x.includes(TOKEN) || x.includes(encodeURIComponent(TOKEN))).length, 0, `the token in none of ${seen.length} events / errors and ${printed.length} console lines`);
  void plain;
  console.log('all checks passed');
} catch (e) {
  failed = e;
} finally {
  for (const t of tabs) {
    try {
      if (t.b.kernelId) await t.b.shutdown();
    } catch {
      /* gone already */
    }
  }
  await stopServer();
  if (failed) {
    console.error(scrubTok(failed.stack ?? failed));
    console.error('--- server log (token redacted), tail ---\n' + serverLog().split('\n').slice(-40).join('\n'));
  }
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
