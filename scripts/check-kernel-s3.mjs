// Real-backend end-to-end check of S3 with a Jupyter kernel (docs/contracts/kernel-backends.md "S3 with a kernel"): a REAL
// Jupyter Server (the `sclab-web` command of .venv-kernel, 127.0.0.1, a random port and token) and scripts/fake-s3.mjs's
// `private` bucket (SigV4; temporary credentials, so every presigned URL carries X-Amz-Security-Token), driven through
// the app's own modules bundled for Node (KernelBackend, kernel/s3.ts, s3conn, dataset, s3save, backendSwitch, the
// session log and the bug report). The page's fetch is a cross-origin isolated page's (scripts/browser-fetch.mjs). The
// servers are started and stopped within this command. Synthetic data only (generated here); fake keys only.
//
//   node scripts/check-kernel-s3.mjs              (SCLAB_KERNEL_VENV=<venv>)
//   node scripts/check-kernel-s3.mjs --rustfs     also against a real RustFS (scripts/rustfs.mjs's cached binary,
//                                                 throwaway keys, a fresh data dir): open, save single, save multipart
//
// 1 open from S3: the kernel downloads through a presigned URL (progress "Downloading"), the app opens it; 2 an expired
//   link: signed again once, silently; twice: "Download link expired" (Retry), nothing left on the kernel; 3 the kernel
//   can't reach the endpoint: "The kernel can't reach 127.0.0.1:N" · "Check the kernel machine's network or proxy";
//   4 a 10x mtx folder in the bucket: one presigned URL per file; 5 save, single PUT: once, re-signed once, expired twice
//   ("Upload link expired · Retry to continue"); 6 save, multipart through the app: "Writing on the kernel", "Uploading
//   from the kernel · x of y MB", the Keep this tab open line and the leave-page prompt while it uploads; batches of
//   PART_BATCH parts (s3.put_parts calls); an expired part link re-signed once, twice: Retry continues; a lost network:
//   Resume continues; Cancel mid-upload: aborted, nothing written; 7 the backend switch browser → kernel with this S3
//   source: no note, the source probed from the kernel (presigned), reopened and replayed; 8 secrets: no "X-Amz-",
//   "Signature", secret or session token in the session log, the bug report, History, the recorded source, the kernel's
//   error texts, toasts, the switch dialog, console output or the Jupyter server's log (the kernel's Python output).
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { browserFetch, reachFrom } from './browser-fetch.mjs';
import { startFakeS3, synthetic10x, FAKE_S3_KEYS as K, FAKE_S3_REGION } from './fake-s3.mjs';
import { presignUrl, signRequest } from '../src/lib/storage/sigv4.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const venv = process.env.SCLAB_KERNEL_VENV ?? join(root, '.venv-kernel');
if (!existsSync(join(venv, 'bin/sclab-web'))) {
  console.error(`no ${venv} (node scripts/kernel-env.mjs)`);
  process.exit(2);
}
const withRustfs = process.argv.includes('--rustfs');
const TOKEN = randomBytes(24).toString('hex');
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'check-kernel-s3-'));
const MiB = 2 ** 20;

// ---------------------------------------------------------------- output; secrets must not be in any of it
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
let checks = 0;
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  checks++;
  console.log(`ok · ${w}`);
};
const same = (got, want, w) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  assert(ok, ok ? w : `${w}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 300_000) => {
  const t = Date.now();
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error(`FAILED: ${what} · timed out`);
    await sleep(10);
  }
};
const rejects = async (p, what) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error(`FAILED: ${what} should have failed`);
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

// ---------------------------------------------------------------- synthetic data
// random 20-bit counts as float32: gzip can't shrink them much, so the kernel's .h5ad is big enough for 9+ parts of 5 MiB
const H5AD = join(tmp, 'synth.h5ad');
const N_OBS = 2000;
const N_VARS = 6000;
const gen = spawnSync(
  join(venv, 'bin/python'),
  [
    '-I',
    '-c',
    [
      'import sys, numpy as np, pandas as pd, anndata as ad',
      'rng = np.random.default_rng(1)',
      `n, m = ${N_OBS}, ${N_VARS}`,
      'X = rng.integers(0, 2**20, size=(n, m)).astype(np.float32)',
      'obs = pd.DataFrame(index=[f"cell{i}" for i in range(n)])',
      'var = pd.DataFrame(index=[f"GENE{j}" for j in range(m)])',
      'ad.AnnData(X=X, obs=obs, var=var).write_h5ad(sys.argv[1])',
    ].join('\n'),
    H5AD,
  ],
  { encoding: 'utf8' },
);
if (gen.status !== 0) throw new Error(`could not write the synthetic .h5ad\n${gen.stderr}`);
const h5adBytes = readFileSync(H5AD);
const mtx = synthetic10x(400, 300, 11);

// ---------------------------------------------------------------- fake S3: the private bucket with temporary credentials
const fake = await startFakeS3({});
const CREDS = K.temp;
const SECRETS = [CREDS.secretAccessKey, CREDS.sessionToken];
const LOC = { endpoint: fake.origin, bucket: 'private', style: 'path', prefix: '' };
const putDirect = async (key, body) => {
  const url = `${fake.origin}/private/${key}`;
  const headers = await signRequest({ method: 'PUT', url, headers: {}, body, region: FAKE_S3_REGION, credentials: CREDS });
  const r = await fetch(url, { method: 'PUT', headers, body });
  if (!r.ok) throw new Error(`seeding ${key}: ${r.status}`);
};
await putDirect('data/synth.h5ad', h5adBytes);
await putDirect('mtx/matrix.mtx.gz', gzipSync(mtx.matrix));
await putDirect('mtx/features.tsv.gz', gzipSync(mtx.features));
await putDirect('mtx/barcodes.tsv.gz', gzipSync(mtx.barcodes));
const objUrl = (key, loc = LOC) => `${loc.endpoint}/${loc.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
const reqMark = () => fake.requests.length;
const reqsSince = (i) => fake.requests.slice(i);

// ---------------------------------------------------------------- the real Jupyter Server
const rootDir = join(tmp, 'root');
mkdirSync(rootDir);
const port = await freePort();
const base = `http://127.0.0.1:${port}/`;
const logPath = join(tmp, 'server.log');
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
const stopProc = async (p, exited) => {
  if (exited()) return;
  p.kill('SIGTERM');
  for (let i = 0; i < 150 && !exited(); i++) await sleep(100);
  if (!exited()) p.kill('SIGKILL');
  for (let i = 0; i < 50 && !exited(); i++) await sleep(100);
};
const serverLog = () => (existsSync(logPath) ? readFileSync(logPath, 'utf8') : '').split(TOKEN).join('[token]');
const tempDir = join(rootDir, 'sclab-web-tmp');
const tempLeft = () => (existsSync(tempDir) ? readdirSync(tempDir) : []);
let rustfs = null;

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
  lap(`Jupyter Server up on 127.0.0.1:${port}; fake S3 at ${fake.origin} (${(h5adBytes.length / MiB).toFixed(1)} MiB .h5ad in private/data/)`);

  // ---------------------------------------------------------------- the app's modules, bundled for Node
  const out = join(tmp, 'bundle');
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    plugins: [svelte()],
    resolve: { conditions: ['browser'] },
    define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.9998') },
    build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-s3.entry.ts'), formats: ['es'], fileName: 'ks3' } },
  });
  globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, cookie: '' };
  // the page's beforeunload listeners (the leave-page prompt while the kernel uploads)
  const unload = new Set();
  globalThis.addEventListener = (t, f) => t === 'beforeunload' && unload.add(f);
  globalThis.removeEventListener = (t, f) => t === 'beforeunload' && unload.delete(f);
  const M = await import(pathToFileURL(join(out, 'ks3.js')).href);
  const { KernelBackend, backendFactories, backendSwitch, dataset, datasets, runtime, steps, toasts, log, s3conn, s3save, failureOf, kernelOpenError, bugReport, PART_BATCH } = M;
  const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;

  // ---------------------------------------------------------------- the kernel, through the app's backend switch
  const memStorage = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  const pydir = join(root, 'src/py/sclab_web');
  const files = Object.fromEntries(readdirSync(pydir).filter((f) => f.endsWith('.py')).map((f) => [f, readFileSync(join(pydir, f), 'utf8')]));
  const PAGE = 'http://localhost:5173';
  const page = browserFetch({ origin: PAGE });
  const profile = { baseUrl: base, auth: { kind: 'token', token: TOKEN }, sameOrigin: false };
  const kb = new KernelBackend(profile, {
    appVersion: '0.1.0-dev.9998',
    sources: async () => files,
    timeout: 600_000,
    deps: { fetch: page, reach: reachFrom(), storage: memStorage(), cookie: () => '', pageOrigin: PAGE, navigationType: () => 'navigate' },
  });
  // the kernel calls KernelBackend makes for its S3 transfers (their params hold presigned URLs: kept here, checked below)
  const kcalls = [];
  const request = kb.request.bind(kb);
  kb.request = (method, params, opts) => (kcalls.push({ method, params }), request(method, params, opts));
  backendFactories.kernel = () => kb;
  await runtime.boot();
  same(await runtime.switchBackend({ kind: 'kernel', profile }), 'switch', 'the app on the kernel');
  assert(runtime.backend === kb && kb.module !== 'sclab_web', `the kernel runs this checkout's Python (pushed as ${kb.module})`);
  // the connection: Connect to S3 with temporary credentials, kept for the session
  s3conn.connect(LOC, { keyId: CREDS.accessKeyId, region: FAKE_S3_REGION, access: 'rw', remember: false, token: true }, { secretAccessKey: CREDS.secretAccessKey, sessionToken: CREDS.sessionToken });
  same(runtime.s3Auth.map((a) => a.bucket), ['private'], 'the kernel backend has the credentials (in this browser)');
  lap('kernel ready');

  // ================================================================ 1. open from S3
  const SRC = { kind: 'url', url: objUrl('data/synth.h5ad'), name: 'synth.h5ad', s3: { ...LOC, prefix: 'data/' } };
  {
    const seen = [];
    const watch = setInterval(() => {
      const o = dataset.opening;
      if (o?.label && seen.at(-1)?.label !== o.label) seen.push({ label: o.label, total: o.total });
      if (o?.label === 'Downloading' && o.done > 0 && o.done < o.total) seen.mid = true;
    }, 2);
    const i = reqMark();
    await dataset.prepare(SRC);
    clearInterval(watch);
    assert(dataset.pending?.info?.n_obs === N_OBS, `1. staged on the kernel and inspected: ${dataset.pending?.info?.n_obs} cells`);
    same(seen.find((s) => s.label === 'Downloading'), { label: 'Downloading', total: h5adBytes.length }, '1. progress "Downloading" with the object size (the strip: "Downloading to the kernel")');
    const gets = reqsSince(i).filter((r) => r.startsWith('GET /private/data/synth.h5ad'));
    assert(gets.length >= 1 && gets.every((r) => /X-Amz-Signature=/.test(r) && /X-Amz-Security-Token=/.test(r) && /X-Amz-Expires=3600/.test(r)), `1. the kernel's GET: presigned, with the session token, valid 1 h (${gets.length} request)`);
    await M.openPending(null);
    await until(() => !dataset.pending && !steps.busy && datasets.current, 'open');
    same([dataset.summary.n_obs, dataset.summary.n_vars], [N_OBS, N_VARS], '1. opened on the kernel');
    same(dataset.source.url, SRC.url, '1. the recorded source: the plain object URL');
  }

  // ================================================================ 2. an expired link: re-signed once, silently; twice: the error
  {
    const before = tempLeft();
    fake.faults.reset();
    fake.faults.expire = 1;
    const st = await kb.call('dataset.stage', { source: { kind: 'url', url: SRC.url, name: 'synth.h5ad' } });
    same([fake.faults.expired, st.bytes], [1, h5adBytes.length], '2. a link expired: signed again once, the download goes on, no error');
    await kb.call('dataset.drop_temp', { path: st.path });
    fake.faults.expire = 2;
    await rejects(dataset.prepare(SRC), 'expired twice');
    same([dataset.error?.type, kernelOpenError(dataset.error)], ['LinkExpired', { what: 'Download link expired', todo: 'Retry to continue', cancel: false }], '2. expired again: "Download link expired" · "Retry to continue" (Retry only)');
    await until(() => tempLeft().length === before.length, 'the partial download dropped', 10_000);
    same(tempLeft(), before, '2. nothing left on the kernel');
    dataset.error = null;
    fake.faults.reset();
  }

  // ================================================================ 3. the kernel can't reach the endpoint
  {
    const closed = await freePort();
    const LOST = { endpoint: `http://127.0.0.1:${closed}`, bucket: 'private', style: 'path', prefix: '' };
    s3conn.connect(LOST, { keyId: CREDS.accessKeyId, region: FAKE_S3_REGION, access: 'rw', remember: false, token: true }, { secretAccessKey: CREDS.secretAccessKey, sessionToken: CREDS.sessionToken });
    await rejects(dataset.prepare({ kind: 'url', url: objUrl('data/synth.h5ad', LOST), name: 'synth.h5ad', s3: LOST }), 'unreachable');
    same(
      kernelOpenError(dataset.error),
      { what: `The kernel can't reach 127.0.0.1:${closed}`, todo: "Check the kernel machine's network or proxy", cancel: true },
      "3. the kernel can't reach the endpoint: what happened · what to do, Retry and Cancel",
    );
    dataset.error = null;
    s3conn.remove(LOST);
  }

  // ================================================================ 4. a 10x mtx folder in the bucket: a presigned URL per file
  {
    const i = reqMark();
    const names = ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'];
    const st = await kb.call('dataset.stage', { source: { kind: 'mtx', name: 'mtx', s3: { ...LOC, prefix: 'mtx/' }, files: names.map((n) => ({ name: n, url: objUrl(`mtx/${n}`) })) } });
    const info = await kb.call('dataset.inspect', { path: st.path });
    same([info.format, info.problem ?? null, info.missing ?? []], ['mtx', null, []], '4. mtx folder downloaded by the kernel: all three files there');
    const gets = reqsSince(i).filter((r) => r.startsWith('GET /private/mtx/'));
    assert(gets.length === 3 && gets.every((r) => /X-Amz-Signature=/.test(r)), '4. one presigned GET per file');
    await kb.call('dataset.drop_temp', { path: st.path });
  }

  // ================================================================ 5. save, single PUT (a part size above the file's)
  const target = (key) => ({ endpoint: LOC.endpoint, bucket: LOC.bucket, style: LOC.style, key });
  {
    const i = reqMark();
    const r = await kb.call('s3.save', { job: 'single-1', target: target('out/single.h5ad'), fmt: 'h5ad', replace: false, partSize: 1024 * MiB });
    const obj = fake.private.objects.get('out/single.h5ad');
    same([obj?.data.length, r.bytes, obj?.data.subarray(0, 4).toString('latin1')], [r.bytes, r.bytes, '\x89HDF'], `5. saved with one PUT from the kernel (${(r.bytes / MiB).toFixed(1)} MiB, an HDF5 file)`);
    const puts = reqsSince(i).filter((q) => q.startsWith('PUT /private/out/single.h5ad'));
    assert(puts.length === 1 && /X-Amz-Signature=/.test(puts[0]) && !reqsSince(i).some((q) => q.includes('?uploads')), '5. a single presigned PUT, no multipart');
    fake.faults.expire = 1;
    await kb.call('s3.save', { job: 'single-2', target: target('out/single2.h5ad'), fmt: 'h5ad', replace: false, partSize: 1024 * MiB });
    same([fake.faults.expired, fake.private.objects.has('out/single2.h5ad')], [1, true], '5. the PUT link expired once: signed again, saved, no error');
    fake.faults.expire = 2;
    const e = await rejects(kb.call('s3.save', { job: 'single-3', target: target('out/single3.h5ad'), fmt: 'h5ad', replace: false, partSize: 1024 * MiB }), 'PUT expired twice');
    same([e.type, e.upload?.kind, failureOf(e.upload)], ['S3Upload', 'link', { text: 'Upload link expired · Retry to continue', action: 'Retry' }], '5. expired twice: "Upload link expired · Retry to continue", Retry');
    same(fake.private.objects.has('out/single3.h5ad'), false, '5. nothing written');
    await kb.call('s3.discard', { job: 'single-3' });
    fake.faults.reset();
  }

  // ================================================================ 6. save to S3 through the app: multipart (16 MiB parts)
  const spec = (file) => ({ dsId: datasets.currentId, conn: { endpoint: LOC.endpoint, bucket: LOC.bucket, style: LOC.style }, folder: 'out/', file, fmt: 'h5ad', replace: false });
  /** the job card while a save runs: its lines, the Keep this tab open line, the leave-page prompt */
  const watchJob = () => {
    const w = { lines: [], keepOpen: false, prompt: false };
    const id = setInterval(() => {
      const l = steps.job.lastLine;
      if (steps.job.export && l && w.lines.at(-1) !== l) w.lines.push(l);
      if (s3save.keepOpen) w.keepOpen = true;
      if (unload.size) w.prompt = true;
    }, 2);
    w.stop = () => clearInterval(id);
    return w;
  };
  {
    kcalls.length = 0;
    const w = watchJob();
    await s3save.save(spec('multi.h5ad'));
    w.stop();
    const obj = fake.private.objects.get('out/multi.h5ad');
    assert(obj && /-\d+"?$/.test(obj.etag), `6. saved as a multipart upload (ETag ${obj?.etag})`);
    same(lastToast(), 'Saved to s3://private/out/multi.h5ad', '6. the done toast');
    same(w.lines[0], 'Writing on the kernel', '6. "Writing on the kernel"');
    const up = w.lines.filter((l) => l.startsWith('Uploading'));
    assert(up.length >= 2 && up.every((l) => /^Uploading from the kernel · \d+(\.\d)? of \d+(\.\d)? MB$/.test(l)), `6. "Uploading from the kernel · x of y MB" (${up.join(' | ')})`);
    assert(w.keepOpen && w.prompt, '6. while uploading: the Keep this tab open line and the leave-page prompt');
    same([s3save.keepOpen, unload.size], [null, 0], '6. both gone when it ends');
    const parts = kcalls.filter((c) => c.method === 's3.put_parts');
    assert(parts.length >= 1 && parts.every((c) => c.params.parts.length <= PART_BATCH), `6. the kernel PUT the parts (${parts.map((c) => c.params.parts.length).join(' + ')} in ${parts.length} call)`);
  }
  // batches: 5 MiB parts, more than PART_BATCH of them
  {
    kcalls.length = 0;
    const r = await kb.call('s3.save', { job: 'batch-1', target: target('out/batches.h5ad'), fmt: 'h5ad', replace: false, partSize: 5 * MiB });
    const n = Math.ceil(r.bytes / (5 * MiB));
    const parts = kcalls.filter((c) => c.method === 's3.put_parts').map((c) => c.params.parts.map((p) => p.n));
    same(parts.flat(), Array.from({ length: n }, (_, i) => i + 1), `6. ${n} parts, each once, in order`);
    assert(n > PART_BATCH && parts.length === Math.ceil(n / PART_BATCH) && parts.every((b) => b.length <= PART_BATCH), `6. presigned ${PART_BATCH} at a time: ${parts.map((b) => b.length).join(' + ')}`);
    same(fake.private.objects.get('out/batches.h5ad')?.data.length, r.bytes, '6. the object is whole');
  }
  // an expired part link: once silently; twice → Retry continues the same upload
  {
    fake.faults.reset();
    fake.faults.expire = 1;
    await s3save.save(spec('exp1.h5ad'));
    same([fake.faults.expired, fake.private.objects.has('out/exp1.h5ad'), s3save.failed], [1, true, null], '6. a part link expired once: signed again, saved');
    fake.faults.expire = 2;
    await s3save.save(spec('exp2.h5ad'));
    same([s3save.failed?.text, s3save.failed?.action, s3save.failed?.resumable], ['Upload link expired · Retry to continue', 'Retry', true], '6. expired twice: "Upload link expired · Retry to continue", Retry');
    same([fake.private.uploads.size, fake.private.objects.has('out/exp2.h5ad')], [1, false], '6. the multipart upload kept for Retry, nothing written');
    s3save.act();
    await until(() => !steps.job.export, 'retry');
    same([fake.private.objects.has('out/exp2.h5ad'), fake.private.uploads.size, s3save.failed], [true, 0, null], '6. Retry: the same upload continued and completed');
  }
  // the network lost: every retry of a part dropped → Resume
  {
    fake.faults.reset();
    fake.faults.dropPart = [1, 2, 3, 4];
    await s3save.save(spec('net.h5ad'));
    assert(/^Network lost at \d+ of \d+ MB$/.test(s3save.failed?.text ?? '') && s3save.failed?.action === 'Resume', `6. network lost: "${s3save.failed?.text}", Resume`);
    fake.faults.reset();
    fake.faults.dropPart = [];
    s3save.act();
    await until(() => !steps.job.export, 'resume');
    same([fake.private.objects.has('out/net.h5ad'), fake.private.uploads.size, s3save.failed?.text ?? null, lastToast()], [true, 0, null, 'Saved to s3://private/out/net.h5ad'], '6. Resume: completed');
  }
  // Cancel mid-upload: aborted, nothing written
  {
    fake.faults.reset();
    fake.faults.partDelayMs = 300;
    const w = watchJob();
    const p = s3save.save(spec('cancel.h5ad'));
    await until(() => steps.job.lastLine?.startsWith('Uploading from the kernel') && fake.private.uploads.size === 1, 'uploading');
    s3save.cancel();
    await p;
    w.stop();
    same(lastToast(), 'Upload canceled · nothing written', '6. Cancel mid-upload: the toast');
    await until(() => fake.private.uploads.size === 0, 'aborted', 10_000);
    same([fake.private.objects.has('out/cancel.h5ad'), fake.private.uploads.size, unload.size, s3save.keepOpen], [false, 0, 0, null], '6. Cancel: the multipart upload aborted, nothing written, the tab let go');
    fake.faults.reset();
    await until(() => !steps.busy, 'idle after cancel', 30_000);
    await kb.call('dataset.summary', {});
    assert(true, '6. the kernel answers after the interrupt');
  }

  // ================================================================ 7. the backend switch, browser → kernel, with this S3 source
  {
    // the browser's session: the dataset opened from S3 there, then QC (its History, as the kernel would replay it)
    const s0 = (await kb.call('step.run', { step: 'qc', params: {} })).summary;
    dataset.summary = s0;
    dataset.source = SRC;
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
      async call(method) {
        if (method === 'dataset.bytes') return { bytes: 2 * MiB };
        if (method === 'dataset.origin') return { source: 'synth.h5ad', max_barcodes: null };
        if (method === 'selection.masks') return { masks: {} };
        // the move fails: the fallback reopens from the source
        if (method === 'dataset.export_h5ad') throw Object.assign(new Error('forced for the check'), { name: 'MemoryError' });
        throw new Error(`browser mock: ${method}`);
      },
    };
    const v = () => backendSwitch.view;
    const i = reqMark();
    const p = backendSwitch.request(browser, kb);
    await until(() => v()?.line.includes('about'), 'confirm');
    assert(!v().notes.some((n) => /S3|credential|reach/i.test(n)), `7. the confirm: no note about the S3 source (${JSON.stringify(v().notes)})`);
    v().buttons.find((b) => b.label === 'Switch').run();
    await until(() => v()?.line.startsWith("Couldn't move") && !v().notes.includes('Checking source…'), 'fallback probe');
    const replay = v().buttons.find((b) => b.label.startsWith('Reopen from source and replay'));
    assert(replay && !replay.disabled, `7. the S3 source is reachable from the kernel: "${replay?.label}"`);
    assert(reqsSince(i).some((r) => r.startsWith('HEAD /private/data/synth.h5ad') || r.startsWith('GET /private/data/synth.h5ad')), '7. probed by the kernel');
    assert(reqsSince(i).every((r) => !r.includes('/private/') || /X-Amz-Signature=/.test(r) || r.startsWith('OPTIONS')), '7. every kernel request to the bucket presigned');
    replay.run();
    same(await p, 'switch', '7. switched by reopening from S3 and replaying');
    await backendSwitch.afterSwitch(kb);
    same([dataset.summary.n_obs, dataset.summary.history.map((h) => h.step).slice(-1)[0]], [N_OBS, s0.history.at(-1).step], '7. reopened from the bucket, History replayed');
  }

  // ================================================================ 8. secrets
  {
    const kernelErrors = [];
    for (const e of log.errors) kernelErrors.push(`${e.type}: ${e.message}\n${e.traceback ?? ''}`);
    const report = await bugReport();
    const texts = {
      'the session log (errors)': JSON.stringify(log.errors),
      'the session log (events)': JSON.stringify(log.events),
      'the session log (output)': JSON.stringify(log.output),
      'the bug report': report,
      History: JSON.stringify(dataset.summary.history),
      'the recorded source': JSON.stringify([dataset.source, await kb.call('dataset.origin', {})]),
      toasts: JSON.stringify(toasts.msgs),
      'console output': printed.join('\n'),
      "the Jupyter server's log (the kernel's Python output)": serverLog(),
      's3save failure': JSON.stringify(s3save.failed),
    };
    for (const [what, t] of Object.entries(texts)) {
      const hits = ['X-Amz-', 'Signature', ...SECRETS].filter((s) => t.includes(s));
      same(hits, [], `8. no presigned URL or secret in ${what}`);
    }
    assert(log.errors.length >= 2 && log.errors.some((e) => e.type === 'LinkExpired') && log.errors.some((e) => e.type === 'Unreachable'), `8. the failures were logged (${log.errors.map((e) => e.type).join(', ')})`);
    // the kernel's own error texts for a failure whose URL was presigned (no app redaction in between)
    const presigned = await presignUrl({ url: objUrl('nope/missing.h5ad'), region: FAKE_S3_REGION, credentials: CREDS, expiresIn: 60 });
    const e2 = await kb.request('dataset.fetch_url', { url: presigned, name: 'x.h5ad' }).catch((e) => e);
    const pyText = `${e2.type}: ${e2.message}\n${e2.traceback ?? ''}`;
    assert(/HTTP 404/.test(pyText) && !['X-Amz-', 'Signature', ...SECRETS].some((s) => pyText.includes(s)), `8. Python's own error text (traceback included) for a presigned URL: query stripped ("${e2.message.split('\n')[0]}")`);
    assert(kcalls.some((c) => JSON.stringify(c.params).includes('X-Amz-Signature')), '8. (the presigned URLs went to the kernel in call params only)');
  }

  // ================================================================ RustFS (optional): a real S3 server
  if (withRustfs) {
    const cache = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'sclab-web', 'rustfs');
    const find = (d) => {
      for (const e of existsSync(d) ? readdirSync(d, { withFileTypes: true }) : []) {
        const p = join(d, e.name);
        if (e.isDirectory()) {
          const f = find(p);
          if (f) return f;
        } else if (e.name === 'rustfs') return p;
      }
      return null;
    };
    const bin = find(cache);
    if (!bin) throw new Error('no RustFS binary (node scripts/rustfs.mjs --download-only)');
    const rport = await freePort();
    const rdata = join(tmp, 'rustfs');
    mkdirSync(rdata);
    const RK = { accessKeyId: 'rustfs-test-key', secretAccessKey: 'rustfs-test-secret-123' }; // throwaway, local only
    let rExit = null;
    const rlog = join(tmp, 'rustfs.log');
    const rfd = openSync(rlog, 'w');
    rustfs = spawn(bin, [rdata], {
      stdio: ['ignore', rfd, rfd],
      env: { ...process.env, RUSTFS_ADDRESS: `127.0.0.1:${rport}`, RUSTFS_ACCESS_KEY: RK.accessKeyId, RUSTFS_SECRET_KEY: RK.secretAccessKey, RUSTFS_VOLUMES: rdata, RUSTFS_CONSOLE_ENABLE: 'false', RUSTFS_CORS_ALLOWED_ORIGINS: PAGE },
    });
    rustfs.on('exit', (c) => (rExit = { c }));
    rustfs.exited = () => !!rExit;
    const ep = `http://127.0.0.1:${rport}`;
    const s3 = async (method, path, body) => {
      const url = ep + path;
      const h = await signRequest({ method, url, headers: {}, body, region: 'us-east-1', credentials: RK });
      return fetch(url, { method, headers: h, body });
    };
    let up = false;
    for (let i = 0; i < 120 && !up && !rExit; i++) {
      try {
        up = (await s3('GET', '/')).status < 500;
      } catch {
        /* not listening yet */
      }
      if (!up) await sleep(500);
    }
    if (!up) throw new Error(`RustFS did not come up${rExit ? ` (exit ${rExit.c})` : ''}\n${existsSync(rlog) ? readFileSync(rlog, 'utf8').slice(-2000) : ''}`);
    const made = await s3('PUT', '/kernel-s3');
    assert(made.ok || made.status === 409, 'RustFS: bucket');
    assert((await s3('PUT', '/kernel-s3/data/synth.h5ad', h5adBytes)).ok, 'RustFS: the synthetic .h5ad seeded');
    const RL = { endpoint: ep, bucket: 'kernel-s3', style: 'path', prefix: '' };
    s3conn.connect(RL, { keyId: RK.accessKeyId, region: 'us-east-1', access: 'rw', remember: false, token: false }, { secretAccessKey: RK.secretAccessKey });
    const st = await kb.call('dataset.stage', { source: { kind: 'url', url: objUrl('data/synth.h5ad', RL), name: 'synth.h5ad' } });
    same(st.bytes, h5adBytes.length, 'RustFS: the kernel downloaded through a presigned URL');
    await kb.call('dataset.drop_temp', { path: st.path });
    const tgt = (key) => ({ endpoint: ep, bucket: 'kernel-s3', style: 'path', key });
    const one = await kb.call('s3.save', { job: 'r1', target: tgt('out/single.h5ad'), fmt: 'h5ad', replace: false, partSize: 1024 * MiB });
    const multi = await kb.call('s3.save', { job: 'r2', target: tgt('out/multi.h5ad'), fmt: 'h5ad', replace: false, partSize: 5 * MiB });
    const head = async (k) => {
      const r = await s3('HEAD', `/kernel-s3/${k}`);
      return [r.status, Number(r.headers.get('content-length')), r.headers.get('etag')];
    };
    const [h1, h2] = [await head('out/single.h5ad'), await head('out/multi.h5ad')];
    same([h1[0], h1[1], h2[0], h2[1]], [200, one.bytes, 200, multi.bytes], `RustFS: single PUT and multipart (${Math.ceil(multi.bytes / (5 * MiB))} parts) from the kernel (ETags ${h1[2]}, ${h2[2]})`);
    const report = await bugReport();
    same(['X-Amz-', 'Signature', RK.secretAccessKey].filter((s) => report.includes(s) || serverLog().includes(s)), [], 'RustFS: no presigned URL or secret in the bug report or the kernel log');
    s3conn.remove(RL);
  }

  same(tempLeft().filter((f) => f.endsWith('.part')), [], 'no partial download left on the kernel');
  lap(`${checks} checks passed`);
  await kb.dispose();
} catch (e) {
  failed = e;
} finally {
  if (rustfs) await stopProc(rustfs, () => rustfs.exited());
  await stopProc(server, () => !!serverExit);
  await fake.close();
  if (failed) {
    real.error(String(failed.stack ?? failed).split(TOKEN).join('[token]'));
    real.error(serverLog().slice(-4000));
  }
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
