// Real-backend end-to-end check of the Jupyter kernel backend: the app's actual KernelBackend (src/lib/backend/kernel,
// bundled for Node by Vite, scripts/kernel.entry.ts) against a REAL Jupyter Server (the `sclab-web` command of
// .venv-kernel, 127.0.0.1, a random free port, a random token, root_dir = a temp dir that holds a copy of the dataset).
// The server is started and stopped within this command. Synthetic data only.
//
//   npm run build:kernel                      once (the same-origin check serves src/py/sclab_web/static)
//   npm run check:kernel -- <synthetic.h5ad>  (or SCLAB_SYNTHETIC=<file>)
//
// Covers: 1 boot through the installed package, and through the pushed sources (the app version forced to differ);
// 2 dataset.open + QC -> Preprocess -> PCA -> Neighbors -> UMAP -> Cluster (Leiden) through step.run: summary changes,
// progress / log / memory events; 3 plot.coords / plot.color as typed arrays from binary buffers; 4 Cancel -> Cancelled,
// the kernel answers after; 5 Stop -> Stopped, restart, re-bootstrap, the dataset gone, reopen; 6 a dropped socket
// (idle, and during a call); 2b Attach Metadata from the server's files (table.server_file, a path outside the root refused,
// a browser file uploaded to .sclab/uploads); 2c saving with a kernel (Export · Server files: dataset.save_server as .h5ad
// and .zarr, reopened; Replace; a path outside the root refused; Download: dataset.export_h5ad through the kernel's temp
// file, and a server file downloaded via dataset.read_file byte for byte; Excel's temp file); 7 the token in no error,
// event, console line or Python-visible place; 8 the same-origin
// profile: /sclab/ with the token carries the profile tag and its assets load; a request without login is redirected.
// 9 several datasets live: a second open keeps the first, dataset.live / activate (History per dataset), merge of two
// live datasets read in place (the inputs stay), dataset.unload, Close frees only the active; memory.report (RSS, limit,
// the datasets) and memory.clear_caches.
// 10 package installs (when uv is on PATH): a kernel on a throwaway uv venv under the temp dir (.venv-kernel's packages
// through a .pth, a kernelspec of its own) installs a local wheel (no network) through packages.install: the plan, the
// manager's output as log events, the result; a PEP 508 refusal; then the package imports in that environment.
// 1c resources (sclab dev76): a plugin on the kernel's PYTHONPATH offers a table served on 127.0.0.1; resources.get
// downloads it into sclab's cache (SCLAB_CACHE_DIR, outside the root) with progress, the path guard lets exactly that
// file through (table.preview, Attach Metadata, which records path_resource) and nothing else in the cache; `staged`
// (the Pyodide worker's) is refused on a kernel. 1d a plugin's dataset type (sclab dev77 register_reader, the same plugin):
// env.info names it, a server file and a gzipped URL open in full through the app's open flow.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer as httpServerFor } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = process.argv[2] ?? process.env.SCLAB_SYNTHETIC;
if (!data || !existsSync(data)) {
  console.error('usage: npm run check:kernel -- <synthetic.h5ad>   (or SCLAB_SYNTHETIC=<file>)');
  process.exit(2);
}
const venv = join(root, '.venv-kernel');
if (!existsSync(join(venv, 'bin/sclab-web'))) {
  console.error('no .venv-kernel (node scripts/kernel-env.mjs)');
  process.exit(2);
}
const APP = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const TOKEN = randomBytes(24).toString('hex');
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'check-kernel-'));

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
/** every error, event, traceback seen: serialized, none may hold the token */
const seen = [];
const note = (x) => (seen.push(JSON.stringify(x, Object.getOwnPropertyNames(x ?? {}))), x);
const t0 = performance.now();
const stamp = () => `[${((performance.now() - t0) / 1000).toFixed(1).padStart(5)} s]`;
const lap = (w) => console.log(`${stamp()} ${w}`);
const timings = [];
const timed = async (label, fn) => {
  const t = performance.now();
  const r = await fn();
  const s = (performance.now() - t) / 1000;
  timings.push([label, s]);
  lap(`${label}: ${s.toFixed(2)} s`);
  return r;
};
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  console.log(`ok · ${w}`);
};
const same = (got, want, w) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  assert(ok, ok ? w : `${w}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, what, ms = 15000) => {
  const t = Date.now();
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error(`FAILED: ${what} · timed out`);
    await sleep(20);
  }
  console.log(`ok · ${what}`);
};
/** the error of a promise that must reject */
const rejects = async (p, what) => {
  try {
    await p;
  } catch (e) {
    note(e);
    return e;
  }
  throw new Error(`FAILED: ${what} · resolved`);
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
const dataPath = join(rootDir, basename(data));
copyFileSync(data, dataPath);
const port = await freePort();
const base = `http://127.0.0.1:${port}/`;
const logPath = join(tmp, 'server.log');
const scrubTok = (s) => String(s).split(TOKEN).join('[redacted]');
// 1c: a resource served here, offered by a plugin on the kernel's path (an entry point in a dist-info, as pip leaves it)
const resCells = spawnSync(join(venv, 'bin/python'), ['-I', '-c', 'import sys, anndata as ad; print("\\n".join(ad.read_h5ad(sys.argv[1], backed="r").obs_names))', dataPath], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
const resCsv = `barcode,res_group\n${resCells.map((c, i) => `${c},g${i % 4}`).join('\n')}\n`;
const resSha = createHash('sha256').update(resCsv).digest('hex');
// 1d: a plugin's dataset type (sclab dev77 register_reader): a CSV of counts, as a server file and gzipped at a URL
const fakeCsv = `cell,${Array.from({ length: 8 }, (_, j) => `g${j}`).join(',')}\n${Array.from({ length: 40 }, (_, i) => `c${i},${Array.from({ length: 8 }, (_, j) => (i * j) % 5).join(',')}`).join('\n')}\n`;
const fakeGz = gzipSync(fakeCsv);
const resWeb = httpServerFor((req, res) =>
  req.url === '/res_meta.csv'
    ? res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Length': Buffer.byteLength(resCsv) }).end(resCsv)
    : req.url === '/cells.fakecsv.gz'
      ? res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': fakeGz.length }).end(fakeGz)
      : res.writeHead(404).end(),
);
await new Promise((r) => resWeb.listen(0, '127.0.0.1', r));
const resUrl = `http://127.0.0.1:${resWeb.address().port}/res_meta.csv`;
const plugDir = join(tmp, 'plugpath');
mkdirSync(join(plugDir, 'chkres-0.1.dist-info'), { recursive: true });
writeFileSync(
  join(plugDir, 'chkres.py'),
  `from sclab import resources\nresources.register("chk_meta", ${JSON.stringify(resUrl)}, ${JSON.stringify(resSha)}, kind="table", license="CC BY 4.0", description="Check metadata", size=${Buffer.byteLength(resCsv)}, plugin="chkres")\n` +
    `from sclab.io import register_reader\n\n\ndef read_fakecsv(path):\n    import anndata as ad, numpy as np, pandas as pd\n\n    df = pd.read_csv(path, index_col=0)  # a .fakecsv.gz: gzip by its suffix\n` +
    `    return ad.AnnData(df.to_numpy(np.float32), obs=pd.DataFrame(index=df.index.astype(str)), var=pd.DataFrame(index=df.columns.astype(str)))\n\n\n` +
    `register_reader((".fakecsv", ".fakecsv.gz"), read_fakecsv, label="Fake CSV")\n`,
);
writeFileSync(join(plugDir, 'chkres-0.1.dist-info', 'METADATA'), 'Metadata-Version: 2.1\nName: chkres\nVersion: 0.1\n');
writeFileSync(join(plugDir, 'chkres-0.1.dist-info', 'entry_points.txt'), '[sclab_web.plugins]\nchkres = chkres\n');
writeFileSync(join(plugDir, 'chkres-0.1.dist-info', 'RECORD'), 'chkres.py,,\n');
const resCache = join(tmp, 'sclab-cache');
const env = {
  ...process.env,
  PYTHONPATH: [plugDir, process.env.PYTHONPATH].filter(Boolean).join(':'),
  SCLAB_CACHE_DIR: resCache,
  JUPYTER_TOKEN: TOKEN,
  JUPYTER_CONFIG_DIR: join(tmp, 'config'),
  JUPYTER_DATA_DIR: join(tmp, 'data'),
  JUPYTER_RUNTIME_DIR: join(tmp, 'runtime'),
  IPYTHONDIR: join(tmp, 'ipython'),
  PATH: `${join(venv, 'bin')}:${process.env.PATH}`,
};
// 10: a throwaway uv venv for a kernel that may install into its own environment (.venv-kernel stays as it is)
const uvBin = spawnSync('uv', ['--version']).status === 0 ? 'uv' : null;
const instEnv = join(tmp, 'envs', 'inst');
const wheelPath = join(tmp, 'wheels', 'sclabchk-1.0-py3-none-any.whl');
if (uvBin) {
  const made = spawnSync(uvBin, ['venv', '--offline', '--quiet', '--python', join(venv, 'bin/python'), instEnv], { env: { ...process.env, VIRTUAL_ENV: '' } });
  if (made.status !== 0) throw new Error(`uv venv failed: ${made.stderr}`);
  const purelib = (py) => spawnSync(py, ['-c', 'import sysconfig; print(sysconfig.get_paths()["purelib"])'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(join(purelib(join(instEnv, 'bin/python')), 'zz_sclab_kernel_env.pth'), `import site; site.addsitedir(${JSON.stringify(purelib(join(venv, 'bin/python')))})\n`);
  mkdirSync(join(tmp, 'data', 'kernels', 'sclab-install-check'), { recursive: true });
  writeFileSync(
    join(tmp, 'data', 'kernels', 'sclab-install-check', 'kernel.json'),
    JSON.stringify({ argv: [join(instEnv, 'bin/python'), '-m', 'ipykernel_launcher', '-f', '{connection_file}'], display_name: 'sclab install check', language: 'python' }),
  );
  // a minimal wheel: module sclabchk, version 1.0
  mkdirSync(dirname(wheelPath), { recursive: true });
  const mk = [
    'import sys, zipfile',
    'info = "sclabchk-1.0.dist-info"',
    'files = {"sclabchk/__init__.py": "__version__ = \'1.0\'\\n", info + "/METADATA": "Metadata-Version: 2.1\\nName: sclabchk\\nVersion: 1.0\\n",',
    '         info + "/WHEEL": "Wheel-Version: 1.0\\nGenerator: check\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n", info + "/top_level.txt": "sclabchk\\n"}',
    'with zipfile.ZipFile(sys.argv[1], "w") as z:',
    '    for k, v in files.items(): z.writestr(k, v)',
    '    z.writestr(info + "/RECORD", "".join(k + ",,\\n" for k in files) + info + "/RECORD,,\\n")',
  ].join('\n');
  const w = spawnSync(join(venv, 'bin/python'), ['-c', mk, wheelPath], { encoding: 'utf8' });
  if (w.status !== 0) throw new Error(`wheel: ${w.stderr}`);
}
const { openSync } = await import('node:fs');
const logFd = openSync(logPath, 'w');
const server = spawn(
  join(venv, 'bin/sclab-web'),
  ['--no-browser', '--ip', '127.0.0.1', '--port', String(port), '--ServerApp.port_retries=0', `--ServerApp.root_dir=${rootDir}`, '--ServerApp.allow_origin=http://localhost:5173'],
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

let K;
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
  lap(`Jupyter Server up on 127.0.0.1:${port} (the sclab-web command), root_dir holds ${basename(data)}`);

  // ---------------------------------------------------------------- the app's KernelBackend, bundled for Node
  const out = join(tmp, 'bundle');
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel.entry.ts'), formats: ['es'], fileName: 'kernel' } },
  });
  K = await import(pathToFileURL(join(out, 'kernel.js')).href);
  const { KernelBackend, profile: P, bootstrap: B, KERNEL_FILES } = K;
  const pyDir = join(root, 'src/py/sclab_web');
  const files = Object.fromEntries(readdirSync(pyDir).filter((f) => KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));

  const memStorage = () => {
    const m = new Map();
    return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  /** the app's backend over Node's own fetch and WebSocket; every socket it opens is kept (to drop them) */
  const sockets = [];
  class TrackedSocket extends WebSocket {
    constructor(url, protocols) {
      super(url, protocols);
      sockets.push(this);
    }
  }
  const prof = { baseUrl: base, auth: { kind: 'token', token: TOKEN }, sameOrigin: false };
  const make = (appVersion) => {
    const b = new KernelBackend(prof, {
      appVersion,
      sources: async () => files,
      timeout: Number(process.env.CHECK_KERNEL_TIMEOUT ?? 120_000),
      deps: { storage: memStorage(), cookie: () => '', pageOrigin: 'http://localhost:5173', WebSocket: TrackedSocket, navigationType: () => 'navigate' },
    });
    const events = [];
    b.subscribe((e) => events.push(note(e)));
    if (process.env.CHECK_KERNEL_TRACE) {
      const orig = b.conn.onMessage;
      b.conn.onMessage = (m) => (real.log(`${stamp()} <- ${m.channel} ${m.header.msg_type} ${m.content?.execution_state ?? m.content?.status ?? ''} parent=${(m.parent_header?.msg_id ?? '').slice(0, 6)}`), orig(m));
    }
    return { b, events };
  };
  const boot = async (b, label) => {
    const log = [];
    const env = await timed(label, () => b.boot((e) => log.push(note(e))));
    same(log.map((e) => `${e.phase}:${e.status}`), ['isolation:skipped', 'download:skipped', 'start:running', 'start:ok', 'ready:ok'], `${label}: boot phases`);
    return env;
  };
  const pyVersion = async (b) => (await b.call('hello', {})).sclab_web;

  // ================================================================ 1. boot: the installed package, then the pushed sources
  {
    const { b } = make(APP);
    const env = await boot(b, 'boot (installed package)');
    assert(b.module === 'sclab_web', `1. the installed sclab_web is used (module ${b.module})`);
    assert(typeof env.sclab === 'string' && env.pyodide === null && /^3\./.test(env.python), `1. env.info: sclab ${env.sclab}, python ${env.python}, pyodide null`);
    const hello = await b.call('hello', {});
    assert(B && K.version.compatible(hello, APP) && hello.protocol === 1 && K.version.sameVersion(hello.sclab_web, APP), `1. hello matches the app: ${JSON.stringify({ protocol: hello.protocol, sclab_web: hello.sclab_web, sclab: hello.sclab })}`);
    assert(hello.package_manager && typeof hello.package_manager.kind === 'string', `1. hello reports the package manager (${hello.package_manager?.kind})`);
    await b.shutdown();
  }
  {
    // the app's version differs from the installed package's: the app sends its own sources into a private package
    const { b } = make('0.1.0-dev.9999');
    const env = await boot(b, 'boot (pushed sources)');
    const priv = B.privateName(files);
    assert(b.module === priv, `1. a version mismatch pushes the app's Python: module ${b.module}`);
    assert(typeof env.sclab === 'string', `1. env.info through the pushed package (sclab ${env.sclab})`);
    assert((await pyVersion(b)) != null, '1. the pushed package answers hello');
    // cheap work through the pushed package too: open and one step
    const s = await b.call('dataset.open', { staged: { path: dataPath, name: basename(dataPath) } });
    assert(s.n_obs > 0, `1. pushed package: dataset.open (${s.n_obs} x ${s.n_vars})`);
    const q = await b.call('step.run', { step: 'qc', params: {} });
    assert(q.entry.status === 'success', '1. pushed package: qc runs');
    // 1b. the Files library (files.py, under <root>/.sclab/files), through the pushed sources (this checkout's Python;
    // the installed package may be another checkout's): a browser file goes up and is moved in, a server file is copied
    // in; Attach Metadata reads the library path (the browser's path of the same fingerprint too); the code reads the
    // plain name; the bytes come back through the comm (a move, Download)
    const cells = spawnSync(join(venv, 'bin/python'), ['-I', '-c', 'import sys, anndata as ad; print("\\n".join(ad.read_h5ad(sys.argv[1], backed="r").obs_names))', dataPath], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
    const csv = `barcode,site\n${cells.map((c, i) => `${c},site${i % 3}`).join('\n')}\n`;
    mkdirSync(join(rootDir, 'libsrc'), { recursive: true });
    writeFileSync(join(rootDir, 'libsrc', 'meta.csv'), csv);
    const fin = { n_obs: s.n_obs };
    const fevs = [];
    const fa = await b.call('files.add', { file: new Blob([csv]), name: 'lib_meta.csv', kind: 'table' }, { onEvent: (e) => fevs.push(e) });
    const sha = fa.file.sha256;
    assert(!fa.existing && fa.file.path === `${b.root}/.sclab/files/${sha}/lib_meta.csv` && readFileSync(fa.file.path, 'utf8') === csv, `1b. files.add (upload): kept as .sclab/files/<sha256>/lib_meta.csv`);
    assert(fevs.some((e) => e.type === 'progress' && e.label === 'Uploading'), '1b. files.add reports Uploading progress');
    const fs2 = await b.call('files.add', { server: 'libsrc/meta.csv', kind: 'table' });
    assert(fs2.existing && fs2.file.sha256 === sha, '1b. files.add (server file): the same fingerprint is already in Files');
    const fl = await b.call('files.list', {});
    assert(fl.files.length === 1 && fl.dir.endsWith('/.sclab/files') && fl.bytes === csv.length, `1b. files.list (${fl.dir})`);
    // the same name with other contents: never replaced silently (a free name), unless replace
    mkdirSync(join(rootDir, 'libsrc', 'v2'), { recursive: true });
    writeFileSync(join(rootDir, 'libsrc', 'v2', 'lib_meta.csv'), 'barcode,site\nx,1\n');
    const fd = await b.call('files.add', { server: 'libsrc/v2/lib_meta.csv', kind: 'table' });
    assert(!fd.existing && !fd.replaced && fd.file.name === 'lib_meta (2).csv' && (await b.call('files.resolve', { name: 'lib_meta.csv', sha256: sha })).status === 'ok', `1b. files.add of a taken name: a free name (${fd.file.name}), the old one kept`);
    await b.call('files.remove', { sha256: fd.file.sha256 });
    const outside = await rejects(b.call('files.add', { server: '../outside.csv', kind: 'table' }), 'files.add outside the root');
    assert(outside.type === 'ValueError', `1b. files.add refuses a server file outside the root (${outside.type}: ${outside.message})`);
    assert((await b.call('table.preview', { path: `/files/${sha}/meta.csv` })).matched === fin.n_obs, "1b. the browser's library path reads this kernel's copy");
    const frun = await b.call('step.run', { step: 'attach_metadata', params: { path: fa.file.path, on: 'barcode', overwrite: true } });
    assert(frun.entry.status === 'success' && frun.entry.params.path === fa.file.path, '1b. step.run attach_metadata by library path');
    await b.call('files.rename', { sha256: sha, name: 'cells.csv' });
    const fcode = (await b.call('session.code', {})).code;
    assert(new RegExp(`["']cells\\.csv["'].*# sha256 ${sha}`).test(fcode) && !fcode.includes('.sclab/files'), '1b. the code reads the library file by its plain (current) name, its sha256 in a comment');
    assert((await b.call('files.resolve', { name: 'lib_meta.csv', sha256: sha })).status === 'ok', '1b. files.resolve by fingerprint after a rename');
    const fr = await b.call('files.read', { sha256: sha });
    assert(new TextDecoder().decode(fr.bytes) === csv && fr.file.name === 'cells.csv', '1b. files.read: the bytes through the comm');
    assert(!existsSync(join(rootDir, 'sclab-web-tmp')) || readdirSync(join(rootDir, 'sclab-web-tmp')).length === 0, '1b. files.add leaves no temp file');

    // 1c. resources (sclab dev76), through the pushed sources
    const rl = await b.call('resources.list', { kind: 'table' });
    const rinfo = rl.find((r) => r.name === 'chk_meta');
    assert(rinfo && rinfo.cached === false && rinfo.plugin === 'chkres' && rinfo.license === 'CC BY 4.0', `1c. resources.list: the plugin's resource, not cached (${rl.map((r) => r.name)})`);
    const amSchema = (await b.call('steps.list', {})).find((x) => x.name === 'attach_metadata').params.find((x) => x.name === 'path');
    assert(amSchema.resources?.some((r) => r.name === 'chk_meta' && r.cached === false), "1c. Attach Metadata's Table offers it");
    const rev = [];
    const rg = await b.call('resources.get', { name: 'chk_meta' }, { onEvent: (e) => rev.push(e) });
    assert(rg.downloaded && rg.path.startsWith(resCache + '/') && !rg.path.startsWith(b.root) && readFileSync(rg.path, 'utf8') === resCsv, `1c. resources.get: downloaded into sclab's cache, outside the root (${rg.path.replace(tmp, '<tmp>')})`);
    assert(rev.some((e) => e.type === 'progress' && e.label === 'Downloading chk_meta' && e.done === Buffer.byteLength(resCsv)), '1c. resources.get reports "Downloading chk_meta" progress');
    assert((await b.call('resources.get', { name: 'chk_meta' })).downloaded === false, '1c. then cached');
    const staged = await rejects(b.call('resources.get', { name: 'chk_meta', staged: join(rootDir, 'libsrc', 'meta.csv') }), 'resources.get staged on a kernel');
    assert(staged.type === 'ValueError' && existsSync(join(rootDir, 'libsrc', 'meta.csv')), `1c. resources.get with staged is refused on a kernel, the file untouched (${staged.message})`);
    assert((await b.call('table.preview', { path: rg.path })).matched === fin.n_obs, '1c. the guard lets the resource file through (table.preview)');
    const rrun = await b.call('step.run', { step: 'attach_metadata', params: { path: rg.path, on: 'barcode', overwrite: true } });
    assert(rrun.entry.status === 'success' && rrun.entry.params.path_resource === 'chk_meta' && rrun.entry.params.path_sha256 === resSha, '1c. Attach Metadata on it records path_resource');
    const near = join(dirname(rg.path), 'other.csv');
    writeFileSync(near, 'barcode,secret\nx,1\n');
    for (const bad of [near, join(resCache, 'resources')]) {
      const e = await rejects(b.call('table.preview', { path: bad }), `table.preview ${bad}`);
      assert(e.type === 'ValueError' && !String(e.message).includes('secret'), `1c. anything else in the cache is refused (${bad.replace(tmp, '<tmp>')})`);
    }

    // 1d. a plugin's dataset type (sclab dev77): listed with its name, a server file read in place and a URL downloaded
    // by the kernel (the whole suffix kept: the reader is picked by it), each through the app's open flow, read in full
    assert(env.readers?.adata.includes('.fakecsv.gz') && env.readers.labels?.['.fakecsv'] === 'Fake CSV .fakecsv · chkres', `1d. env.info readers: the plugin's dataset type, named (${JSON.stringify(env.readers?.labels)})`);
    writeFileSync(join(rootDir, 'cells.fakecsv'), fakeCsv);
    const fsrc = { kind: 'server', path: 'cells.fakecsv', name: 'cells.fakecsv', where: 'localhost/', bytes: Buffer.byteLength(fakeCsv) };
    const fst = await b.call('dataset.stage', { source: fsrc });
    const finfo = await b.call('dataset.inspect', { path: fst.path });
    assert(finfo.format === 'plugin' && finfo.format_label === 'Fake CSV .fakecsv · chkres' && finfo.n_obs === null, `1d. dataset.inspect: the plugin's type (${finfo.format_label})`);
    const fpo1 = await b.call('dataset.open', { staged: fst, workflow: 'standard' });
    assert(fpo1.n_obs === 40 && fpo1.n_vars === 8 && fpo1.lazy === false, `1d. a server file opened in full (${fpo1.n_obs} x ${fpo1.n_vars})`);
    const fpo2 = await b.call('dataset.open', { source: { kind: 'url', url: resUrl.replace('res_meta.csv', 'cells.fakecsv.gz'), name: 'cells.fakecsv.gz' }, workflow: 'standard' });
    assert(fpo2.n_obs === 40 && fpo2.n_vars === 8 && fpo2.lazy === false && fpo2.name === 'cells.fakecsv.gz', `1d. a URL downloaded by the kernel and opened in full (${fpo2.name})`);
    assert((await b.call('step.run', { step: 'qc', params: { min_counts: 0, min_genes: 0 } })).entry.status === 'success', '1d. a step runs on it (QC with loose filters: 40 small cells)');
    await b.shutdown();
  }

  // ================================================================ 2. the workflow, 3. plots
  const { b, events } = make(APP);
  const bootEnv = await boot(b, 'boot');
  const memEvents = () => events.filter((e) => e.type === 'memory');
  assert(memEvents().length > 0 && memEvents().every((e) => e.used > 0 && e.limit > e.used), `2. memory events reach subscribers (${memEvents().length})`);
  assert(bootEnv.memory_limit === memEvents()[0].limit && bootEnv.memory_limit > 2 ** 28, `2. env.memory_limit = the kernel's memory limit (${(bootEnv.memory_limit / 2 ** 30).toFixed(1)} GB)`);

  const progress = [];
  const logs = [];
  const evOf = (step) => (e) => {
    if (e.type === 'progress') progress.push([step, e.label]);
    else if (e.type === 'log') logs.push([step, e.stream, e.text]);
  };
  const s0 = await timed('dataset.open', () => b.call('dataset.open', { staged: { path: dataPath, name: basename(dataPath) } }, { onEvent: evOf('open') }));
  assert(s0.n_obs > 0 && s0.history.length === 0 && s0.obsm.length === 0, `2. dataset.open: ${s0.n_obs} x ${s0.n_vars}, no history, no obsm`);
  // the lineage record sclab's read_adata made (docs/contracts/datasets-page.md): the file's sha256 and the name sent
  const lin0 = (await b.call('lineage.read', {})).record;
  const sha0 = createHash('sha256').update(readFileSync(dataPath)).digest('hex');
  assert(lin0?.activity?.type === 'load' && lin0.sources[0]?.file_sha256 === sha0 && lin0.sources[0]?.file_name === basename(dataPath) && /^cs1:[0-9a-f]{64}$/.test(lin0.content_signature), `2. lineage.read: the record of the file (${lin0?.id})`);
  let prev = s0;
  let hist = 0;
  for (const step of ['qc', 'preprocess', 'pca', 'neighbors', 'umap', 'cluster']) {
    const r = await timed(`step.run ${step}`, () => b.call('step.run', { step, params: {} }, { onEvent: evOf(step) }));
    assert(r.entry.status === 'success', `2. ${step}: success`);
    assert(r.summary.history.length === ++hist, `2. ${step}: one History entry (${hist})`);
    const changed = JSON.stringify([r.summary.obs.map((c) => c.name), r.summary.obsm, r.summary.obsp, r.summary.layers, r.summary.n_obs, r.summary.n_vars, r.summary.x_name]) !== JSON.stringify([prev.obs.map((c) => c.name), prev.obsm, prev.obsp, prev.layers, prev.n_obs, prev.n_vars, prev.x_name]);
    assert(changed, `2. ${step}: the summary changed (${r.summary.n_obs} x ${r.summary.n_vars}, obsm ${r.summary.obsm.map((m) => m.key).join(',')}, obs +${r.summary.obs.length - prev.obs.length})`);
    prev = r.summary;
  }
  const fin = await b.call('dataset.summary', {});
  assert(fin.obsm.some((m) => /pca/i.test(m.key)) && fin.obsm.some((m) => /umap/i.test(m.key)) && fin.obs.some((c) => c.name === 'leiden'), `2. PCA, UMAP and leiden are in the dataset (${fin.obsm.map((m) => m.key).join(', ')})`);
  assert(fin.obsp.length > 0, `2. neighbors graph in obsp (${fin.obsp.join(', ')})`);
  assert(logs.length > 0, `2. log events arrived (${logs.length}, e.g. ${JSON.stringify(logs[0]?.[2]?.trim().slice(0, 60))})`);
  assert(logs.every(([, st, text]) => (st === 'stdout' || st === 'stderr') && typeof text === 'string'), '2. log events are stdout / stderr text');
  assert(!logs.some(([, , text]) => text.includes(K.bootstrap.MARK.trim())), '2. no bootstrap marker leaks into the logs');
  const memAfter = memEvents();
  assert(memAfter.length > 8, `2. a memory event after every call (${memAfter.length})`);

  // ---- 3. plots as typed arrays
  const N = fin.n_obs;
  const umapKey = fin.obsm.map((m) => m.key).find((k) => /umap/i.test(k));
  const pcaKey = fin.obsm.map((m) => m.key).find((k) => /pca/i.test(k));
  const c = await timed('plot.coords umap', () => b.call('plot.coords', { data_key: umapKey, x: 0, y: 1 }));
  assert(c.x instanceof Float32Array && c.y instanceof Float32Array && c.x.length === N && c.y.length === N && c.n === N, `3. plot.coords: Float32Array x, y of ${N} values`);
  assert(c.x_range && c.x.every(Number.isFinite) && Math.min(...c.x) === c.x_range[0] && Math.max(...c.x) === c.x_range[1], '3. plot.coords: values finite, x_range is their min and max');
  const c3 = await b.call('plot.coords', { data_key: pcaKey, x: 0, y: 1, z: 2 });
  assert(c3.z instanceof Float32Array && c3.z.length === N && c3.z_range, '3. plot.coords with z: a third Float32Array');
  const cat = await b.call('plot.color', { column: 'leiden' });
  assert(cat.kind === 'categorical' && (cat.codes instanceof Uint8Array || cat.codes instanceof Uint16Array) && cat.codes.length === N, `3. plot.color leiden: ${cat.codes.constructor.name} of ${N} codes, ${cat.categories.length} categories`);
  assert(cat.counts.reduce((x, y) => x + y, 0) + cat.n_na === N, '3. plot.color leiden: counts + n_na = n_obs');
  const numCol = fin.obs.find((o) => o.name === 'total_counts') ?? fin.obs.find((o) => /count/.test(o.name));
  const num = await b.call('plot.color', { column: numCol.name });
  assert(num.kind === 'numeric' && num.values instanceof Float32Array && num.values.length === N, `3. plot.color ${numCol.name}: Float32Array of ${N}`);
  // the Genes tab's summaries: JSON plus binary buffers of other dtypes (uint16, uint32, float32)
  {
    const gene = (await b.call('var.table', { offset: 0, limit: 1 })).rows[0][0];
    const bg = await timed('genes.by_group leiden (2,000 points)', () => b.call('genes.by_group', { gene, groupby: 'leiden', n_points: 2000 }));
    assert(bg.state === 'ok' && JSON.stringify(bg.categories) === JSON.stringify(cat.categories) && bg.grid instanceof Float32Array && bg.density instanceof Float32Array && bg.density.length === bg.groups.length * bg.n_grid, `3. genes.by_group: state ok, categories as plot.color, grid ${bg.grid.length} and density ${bg.density.length} as Float32Array`);
    assert(bg.points_group instanceof Uint16Array && bg.points_cell instanceof Uint32Array && bg.points_value instanceof Float32Array && bg.points_group.length === bg.points.n && bg.points.n <= 2000, `3. genes.by_group: points as Uint16Array / Uint32Array / Float32Array (${bg.points.n})`);
    const tr = await timed('genes.trend total_counts (loess, hist, points)', () => b.call('genes.trend', { gene, x_key: 'total_counts', fit: 'loess', hist: [64, 40], n_points: 2000 }));
    assert(tr.state === 'ok' && tr.n === N && tr.fit.y.length === 100 && tr.hist_counts instanceof Uint32Array && tr.hist_counts.length === 64 * 40 && tr.hist_counts.reduce((x, y) => x + y, 0) === tr.n && tr.points_x instanceof Float32Array && tr.points_x.length === 2000, '3. genes.trend: bins, fit, hist_counts as Uint32Array (sums to n), 2,000 points as Float32Array');
    const miss = await b.call('genes.by_group', { gene: 'NOT_A_GENE', groupby: 'leiden' });
    assert(miss.state === 'miss' && miss.reason === 'gene' && !('density' in miss), `3. genes.by_group: a gene that is not there is a miss result ("${miss.message}"), no buffers`);
    const sel = await timed('genes.by_group on a filters selection', () => b.call('genes.by_group', { gene, groupby: 'leiden', cells: 'selection', selection: { filters: { total_counts: { ge: 0 } } } }));
    assert(sel.cells === 'selection' && sel.n === N, '3. genes.by_group: Cells = Selection (filters)');
    const err = await rejects(b.call('genes.by_group', { gene, groupby: 'leiden', cells: 'selection', selection: { mask: 'sel999' } }), '3. a stale mask id');
    assert(err.type === 'KeyError', `3. genes.by_group: a stale mask id rejects with ${err.type}`);
  }
  // progress events: the default steps report none (as under Pyodide); Guided pseudotime's Principal curve Open fit
  // reports one per initialisation
  {
    const params = { use_rep: pcaKey, guide: null, start: 'As drawn', cells_key: null, order_method: 'Auto', order_auto: 'Principal curve', order_shape: 'Open', order_rep: pcaKey, order_dims: null, order_fit_key: null, key_added: 'pt_open' };
    const gp = await timed('step.run guided_pseudotime (principal curve, open)', () => b.call('step.run', { step: 'guided_pseudotime', params }, { onEvent: evOf('guided_pseudotime') }));
    assert(gp.entry.status === 'success', '2. guided_pseudotime: success');
    const prog = progress.filter(([s]) => s === 'guided_pseudotime');
    assert(prog.length > 0, `2. progress events arrived (${prog.length}, ${[...new Set(prog.map(([, l]) => l))].join(' | ')})`);
  }
  // citations: each reference names the History rows that recorded it (sclab_web.citations). The kernel runs the
  // installed sclab_web here: an editable install of another checkout may predate them (skipped)
  {
    const hist = (await b.call('dataset.summary', {})).history;
    const cites = await b.call('citations.list', {}).catch((e) => {
      if (!String(e.message).startsWith('Unknown method')) throw e;
      return null;
    });
    if (!cites) console.log('skip · 2. citations: the installed sclab_web has no citations.list');
    else {
      const at = (k) => cites.entries.find((e) => e.key === k)?.used_by.map((u) => hist[u.index]?.step) ?? [];
      assert(at('leiden')[0] === 'Cluster' && at('scikit-learn')[0] === 'PCA', `2. citations.list: leiden ← ${at('leiden')}, scikit-learn ← ${at('scikit-learn')}`);
      assert(at('sclab').includes('Guided Pseudotime'), `2. citations.list: Guided Pseudotime cites sclab (${at('sclab')})`);
      const bib = await b.call('citations.export', { format: 'bibtex' });
      assert((bib.match(/^@/gm) ?? []).length === cites.count, `2. citations.export: ${cites.count} BibTeX records`);
    }
  }
  const first = (await b.call('dataset.summary', {})).var_columns;
  assert(Array.isArray(first), '3. a call after the buffer calls still works (no stale buffers)');

  // ================================================================ 2b. Attach Metadata from the server's files
  {
    const cells = spawnSync(join(venv, 'bin/python'), ['-I', '-c', 'import sys, anndata as ad; print("\\n".join(ad.read_h5ad(sys.argv[1], backed="r").obs_names))', dataPath], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
    assert(cells.length === fin.n_obs, `2b. the dataset's ${cells.length} barcodes read for a synthetic metadata table`);
    const csv = `barcode,site,batch_x\n${cells.map((c, i) => `${c},site${i % 3},B${i % 2}`).join('\n')}\n`;
    mkdirSync(join(rootDir, 'tables'));
    writeFileSync(join(rootDir, 'tables', 'meta.csv'), csv);
    writeFileSync(join(tmp, 'outside.csv'), 'barcode,secret\nx,1\n');
    symlinkSync(join(tmp, 'outside.csv'), join(rootDir, 'tables', 'link.csv'));
    const listed = await b.files().list('tables');
    assert(listed.files.some((f) => f.name === 'meta.csv'), '2b. the server files list the table');
    const st = await b.call('table.server_file', { path: 'tables/meta.csv' });
    assert(st.rel === 'tables/meta.csv' && st.name === 'meta.csv' && st.bytes === csv.length && st.path.startsWith('/') && st.path.endsWith('/tables/meta.csv'), `2b. table.server_file: the absolute path comes back (${st.path})`);
    assert(b.root && st.path === `${b.root}/tables/meta.csv`, '2b. hello names the root the path is under');
    const pv = await b.call('table.preview', { path: st.path });
    assert(pv.on === 'barcode' && pv.matched === fin.n_obs && pv.n_rows === fin.n_obs, `2b. table.preview of the server path: ${pv.matched} of ${pv.total} cells matched`);
    // nothing outside the root is read: .., a symlink out, an absolute path elsewhere, and the step's own path
    for (const bad of ['../outside.csv', 'tables/link.csv', join(tmp, 'outside.csv')]) {
      const e = await rejects(b.call('table.preview', { path: bad }), `table.preview ${bad}`);
      assert(e.type === 'ValueError' && !String(e.message).includes('secret'), `2b. table.preview refuses ${bad.replace(tmp, '<tmp>')} (${e.type}: ${e.message})`);
      const e2 = await rejects(b.call('step.run', { step: 'attach_metadata', params: { path: bad, on: 'barcode' } }), `step.run ${bad}`);
      assert(e2.type === 'ValueError', `2b. the step refuses ${bad.replace(tmp, '<tmp>')}`);
    }
    const before = (await b.call('dataset.summary', {})).obs.map((c) => c.name);
    const run = await b.call('step.run', { step: 'attach_metadata', params: { path: st.path, on: 'barcode' } });
    const after = run.summary.obs.map((c) => c.name);
    assert(run.entry.status === 'success' && run.entry.params.path === st.path && ['site', 'batch_x'].every((c) => after.includes(c) && !before.includes(c)), `2b. step.run attach_metadata by server path: obs columns site, batch_x appear (${after.length - before.length} new)`);
    const code = (await b.call('session.code', {})).code;
    assert(code.includes(st.path), '2b. the code view reads the table by the absolute path the kernel opened');
    // Make categorical (sclab dev86 to_categorical, docs/contracts/make-categorical.md): a table with a whole-number column
    // and a float one; the step result names the first as looking like categories; columns.list flags it; the step turns it
    // into an unordered categorical in numeric order ("9" before "10"); missing stays missing; the code view says how
    {
      writeFileSync(join(rootDir, 'tables', 'groups.csv'), `barcode,cluster,ratio\n${cells.map((c, i) => `${c},${i % 5 === 0 ? '' : i % 12},${(i * 0.37).toFixed(3)}`).join('\n')}\n`);
      const gp = await b.call('table.server_file', { path: 'tables/groups.csv' });
      const att = await b.call('step.run', { step: 'attach_metadata', params: { path: gp.path, on: 'barcode' } });
      assert(att.entry.status === 'success' && JSON.stringify(att.looks_categorical) === '["cluster"]', `2b. step.run attach_metadata: looks_categorical ${JSON.stringify(att.looks_categorical)} (the whole numbers, not the ratio)`);
      const lst = await b.call('columns.list', { axis: 'obs' });
      const cl = lst.columns.find((c) => c.name === 'cluster');
      assert(lst.support.to_categorical === true && cl.looks_categorical === true && cl.n_distinct === 12 && lst.columns.find((c) => c.name === 'ratio').looks_categorical === false, `2b. columns.list: support.to_categorical, cluster ${cl.dtype} with ${cl.n_distinct} distinct values looks categorical, ratio does not`);
      const mk = await b.call('step.run', { step: 'to_categorical', params: { axis: 'obs', column: 'cluster' } });
      assert(mk.entry.status === 'success' && mk.entry.step === 'to_categorical' && mk.entry.params.column === 'cluster' && mk.summary.history.at(-1).step === 'to_categorical', '2b. step.run to_categorical: one History entry');
      const cc = await b.call('columns.categories', { axis: 'obs', column: 'cluster' });
      assert(JSON.stringify(cc.categories.map((x) => x.name)) === JSON.stringify(Array.from({ length: 12 }, (_, i) => String(i))) && cc.ordered === false && cc.n_missing === Math.ceil(fin.n_obs / 5), `2b. cluster: categories ${cc.categories.map((x) => x.name).join(',')} in numeric order, unordered, ${cc.n_missing} missing stay missing`);
      assert((await b.call('columns.list', { axis: 'obs' })).columns.find((c) => c.name === 'cluster').dtype === 'category', '2b. columns.list: cluster is category now');
      const bad = await rejects(b.call('step.run', { step: 'to_categorical', params: { axis: 'obs', column: 'cluster' } }), 'to_categorical of a categorical');
      assert(bad.type === 'ValueError' && /not numeric/.test(bad.message), `2b. to_categorical of a categorical: ${bad.type}: ${bad.message}`);
      assert((await b.call('session.code', {})).code.includes('adata.obs["cluster"] = sclab.utils.numeric_to_categorical(adata.obs["cluster"])'), '2b. the code view has numeric_to_categorical');
    }
    // Choose file with a kernel: uploaded in chunks, kept under .sclab/uploads, "(2)" when the name is taken
    const evs = [];
    const up1 = await b.call('table.upload', { file: new Blob([csv]), name: 'meta.csv' }, { onEvent: (e) => evs.push(e) });
    const up2 = await b.call('table.upload', { file: new Blob([csv]), name: 'meta.csv' });
    assert(up1.rel === '.sclab/uploads/meta.csv' && up2.rel === '.sclab/uploads/meta (2).csv', `2b. table.upload keeps the file under .sclab/uploads (${up1.rel}, ${up2.rel})`);
    assert(readFileSync(up1.path, 'utf8') === csv && up1.path === `${b.root}/.sclab/uploads/meta.csv`, '2b. the uploaded file is on the server, its path absolute');
    assert(evs.some((e) => e.type === 'progress' && e.label === 'Uploading' && e.done === csv.length), '2b. table.upload reports Uploading progress');
    assert(!existsSync(join(rootDir, 'sclab-web-tmp')) || readdirSync(join(rootDir, 'sclab-web-tmp')).length === 0, '2b. no temp file is left behind');
    assert((await b.call('table.preview', { path: up2.path })).matched === fin.n_obs, '2b. the uploaded table previews');
    // a pasted URL: the kernel fetches it (progress), then keeps it under .sclab/uploads like a browser file
    const { createServer: httpServer } = await import('node:http');
    const web = httpServer((_, res) => res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Length': Buffer.byteLength(csv) }).end(csv));
    await new Promise((r) => web.listen(0, '127.0.0.1', r));
    try {
      const upu = await b.call('table.upload', { url: `http://127.0.0.1:${web.address().port}/from_url.csv` }, { onEvent: (e) => evs.push(e) });
      assert(upu.rel === '.sclab/uploads/from_url.csv' && readFileSync(upu.path, 'utf8') === csv, `2b. table.upload of a URL: fetched by the kernel, kept as ${upu.rel}`);
      assert((await b.call('table.preview', { path: upu.path })).matched === fin.n_obs, '2b. the table from a URL previews');
    } finally {
      web.close();
    }
  }

  // ================================================================ 2c. saving with a kernel
  {
    const before = await b.call('dataset.summary', {});
    const tempLeft = () => existsSync(join(rootDir, 'sclab-web-tmp')) && readdirSync(join(rootDir, 'sclab-web-tmp')).length > 0;
    // Export · Server files: the kernel writes in place, the folder made
    const sv = await timed('dataset.save_server (.h5ad)', () => b.call('dataset.save_server', { path: 'saved/out.h5ad', fmt: 'h5ad' }));
    const onDisk = readFileSync(join(rootDir, 'saved/out.h5ad'));
    assert(sv.path === 'saved/out.h5ad' && sv.bytes === onDisk.length && onDisk.subarray(0, 8).equals(Buffer.from([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a])), `2c. save_server wrote saved/out.h5ad (${sv.bytes} bytes, HDF5)`);
    assert(readdirSync(join(rootDir, 'saved')).every((n) => !n.startsWith('.')), '2c. no part file left');
    const exists = await rejects(b.call('dataset.save_server', { path: 'saved/out.h5ad', fmt: 'h5ad' }), 'save over a taken name');
    assert(exists.type === 'FileExistsError', `2c. a taken name without replace: ${exists.type}`);
    await b.call('dataset.save_server', { path: 'saved/out.h5ad', fmt: 'h5ad', replace: true });
    assert(existsSync(join(rootDir, 'saved/out.h5ad')) && readdirSync(join(rootDir, 'saved')).every((n) => !n.startsWith('.')), '2c. Replace: written again, nothing left over');
    for (const bad of ['../outside.h5ad', join(tmp, 'outside.h5ad'), 'saved/../../outside.h5ad']) {
      const e = await rejects(b.call('dataset.save_server', { path: bad, fmt: 'h5ad' }), `save outside the root ${bad}`);
      assert(e.type === 'ValueError' && !existsSync(join(tmp, 'outside.h5ad')), `2c. outside the root refused (${bad.replace(tmp, '<tmp>')}: ${e.message})`);
    }
    const zs = await timed('dataset.save_server (.zarr)', () => b.call('dataset.save_server', { path: 'saved/out.zarr', fmt: 'zarr' }));
    assert(zs.path === 'saved/out.zarr' && existsSync(join(rootDir, 'saved/out.zarr/zarr.json')), `2c. save_server wrote the .zarr folder (${zs.bytes} bytes)`);
    // the saved files reopen from the server: same cells, same History
    for (const path of ['saved/out.h5ad', 'saved/out.zarr']) {
      const s = await timed(`reopen ${path}`, () => b.call('dataset.open', { staged: { path, name: basename(path), bytes: 0 }, max_barcodes: null, workflow: null }));
      same([s.n_obs, s.n_vars, s.history.map((h) => h.step)], [before.n_obs, before.n_vars, before.history.map((h) => h.step)], `2c. ${path} reopens with the same shape and History`);
    }
    // Download: a server file through the comm (dataset.read_file in pieces), byte for byte
    const dl = await b.download('saved/out.h5ad', { chunkBytes: 64 * 1024 });
    assert(Buffer.from(await dl.arrayBuffer()).equals(readFileSync(join(rootDir, 'saved/out.h5ad'))), `2c. download via read_file: ${dl.size} bytes, identical`);
    // Download (Export): the kernel's temp .h5ad, downloaded and dropped
    const evs2 = [];
    const ex = await timed('dataset.export_h5ad (kernel temp + download)', () => b.call('dataset.export_h5ad', {}, { onEvent: (e) => evs2.push(e) }));
    const exb = Buffer.from(await ex.blob.arrayBuffer());
    const dls = evs2.filter((e) => e.type === 'progress' && e.label === 'Downloading');
    assert(exb.subarray(0, 4).equals(Buffer.from([0x89, 0x48, 0x44, 0x46])) && evs2[0]?.label === 'Writing' && dls.at(-1)?.done === exb.length && dls.at(-1)?.total === exb.length, `2c. export_h5ad: Writing, then Downloading to ${exb.length} bytes (HDF5)`);
    assert(!tempLeft(), '2c. export_h5ad: the temp file dropped');
    const reread = spawnSync(join(venv, 'bin/python'), ['-I', '-c', 'import sys, anndata as ad; a = ad.read_h5ad(sys.argv[1]); print(a.n_obs, a.n_vars)', join(rootDir, 'saved/out.h5ad')], { encoding: 'utf8' }).stdout.trim();
    same(reread, `${before.n_obs} ${before.n_vars}`, '2c. anndata reads the saved file');
    // Excel: a missing result fails, no temp left
    const xe = await rejects(b.call('result.xlsx', { key: 'no_such_result' }), 'result.xlsx of a missing key');
    assert(xe.type === 'KeyError' && !tempLeft(), `2c. result.xlsx of a missing result: ${xe.type}, no temp left`);
  }

  // ---- 2d. Gene Set Scores, then Enrichment (ORA of a gene list) with its collection staged once (gene_sets.stage)
  {
    const set = (name, kind, genes) => ({ id: `gene_set:${name}`, name, kind, component: null, genes: genes.map((i) => `gene${i}`), source: { kind: 'custom' } });
    const sc = await b.call('step.run', { step: 'gene_set_scores', params: { sets: [set('Smoke', 'qc', [1, 2, 3])] } });
    assert(sc.entry.status === 'success' && sc.done === 'Gene sets · 1 column added', `2d. gene_set_scores: ${sc.done}`);
    assert(sc.summary.obs.some((o) => o.name === 'pct_counts_gene_set_Smoke') && sc.summary.gene_set_columns?.pct_counts_gene_set_Smoke === 'gene_set:Smoke', '2d. the score column is in obs and in gene_set_columns');
    const collection = { id: 'collection:smoke', name: 'Smoke sets', component: null, source: { kind: 'custom' }, sets: [set('A', 'enrichment', [1, 2, 3, 4, 5]), set('B', 'enrichment', [10, 11, 12, 13, 14]), set('C', 'enrichment', [20, 21, 22, 23, 24])] };
    await b.call('gene_sets.stage', { key: 'smoke@1', item: collection });
    const params = { collections: [{ $staged: 'smoke@1' }], gene_lists: { smoke: ['gene1', 'gene2', 'gene3', 'gene4', 'gene10'] } };
    const panel = await b.call('step.panel_state', { step: 'enrichment', params });
    same(panel.params.collections.value, params.collections, '2d. panel_state answers the stubs as sent');
    const en = await b.call('step.run', { step: 'enrichment', params });
    assert(en.entry.status === 'success' && /^Enrichment · .*significant term/.test(en.done), `2d. enrichment: ${en.done}`);
    const res = (await b.call('results.list', {})).find((r) => r.kind === 'enrichment');
    assert(res?.name === 'Enrichment · ORA · Smoke sets' && res.enrichment.n_tests === 3, `2d. results.list: ${res?.name}, ${res?.enrichment.n_tests} tests`);
    const view = await b.call('enrichment.view', { key: res.key });
    assert(view.total === 3 && view.rows[0].set_id === 'gene_set:A' && view.rows[0].k === 4 && view.dots.cells.length === 3, `2d. enrichment.view: ${view.total} rows, best ${view.rows[0].set_name} (${view.rows[0].k} of ${view.rows[0].K} genes)`);
  }

  // ================================================================ 4. Cancel
  {
    const t = performance.now();
    const p = b.call('debug.sleep', { seconds: 120 });
    const settled = p.then(() => null, (e) => e);
    await sleep(1200);
    b.cancel();
    const e = await Promise.race([settled, sleep(15000).then(() => 'timeout')]);
    const dt = (performance.now() - t) / 1000;
    timings.push(['cancel -> Cancelled (incl. 1.2 s head start)', dt]);
    assert(e && e !== 'timeout' && e.type === 'Cancelled', `4. a cancelled call rejects with type Cancelled (${e?.type}) after ${dt.toFixed(1)} s`);
    assert(dt < 6, '4. within a few seconds');
    note(e);
    const info = await b.call('env.info', {});
    assert(info.pyodide === null, '4. the kernel still answers after the cancel');
    assert((await b.call('dataset.summary', {})).n_obs === N, '4. the dataset survived the cancel');
    // cancel with nothing running: no effect
    b.cancel();
    assert((await b.call('env.info', {})).pyodide === null, '4. cancel with nothing pending does nothing');
  }

  // ================================================================ 6. socket drop and reconnect
  {
    const conn = [];
    const off = b.subscribe((e) => e.type === 'connection' && conn.push(e.state));
    const live = () => sockets.filter((s) => s.readyState === 1);
    assert(live().length === 1, `6. one open kernel socket`);
    live()[0].close(4000, 'test'); // dropped while idle
    await waitFor(() => conn.includes('connected'), '6. reconnected after an idle drop');
    assert(conn[0] === 'reconnecting', `6. state events: ${conn.join(' > ')}`);
    assert((await b.call('dataset.summary', {})).n_obs === N, '6. a call after the reconnect completes, the dataset is still there');
    // dropped during a call: the kernel finishes it, the server holds its reply, the reconnect delivers it
    conn.length = 0;
    const p = b.call('debug.sleep', { seconds: 4 });
    const done = p.then((v) => v, (e) => e);
    await sleep(1000);
    live()[0].close(4000, 'test');
    const res = await Promise.race([done, sleep(30000).then(() => 'timeout')]);
    assert(res && res.slept >= 3, `6. a call running while the socket dropped completes after the reconnect (${JSON.stringify(res instanceof Error ? { type: res.type, message: res.message } : res)}; ${conn.join(' > ')})`);
    // a call sent while the socket is down is held and sent when it is back
    conn.length = 0;
    live()[0].close(4000, 'test');
    const q = await b.call('dataset.summary', {});
    assert(q.n_obs === N, `6. a call sent right after a drop completes (${conn.join(' > ')})`);
    off();
  }

  // ================================================================ 5. Stop
  {
    const pending = b.call('debug.sleep', { seconds: 120 });
    const settled = pending.then(() => null, (e) => e);
    await sleep(800);
    const kid = [...(await (await fetch(`${base}api/kernels`, { headers: { Authorization: `token ${TOKEN}` } })).json())].map((k) => k.id);
    const stopLog = [];
    const env2 = await timed('stop (restart + re-bootstrap + env.info)', () => b.stop((e) => stopLog.push(note(e))));
    const e = await settled;
    assert(e && e.type === 'Stopped', `5. the pending call rejects with Stopped (${e?.type})`);
    same(stopLog.map((x) => `${x.phase}:${x.status}`), ['isolation:skipped', 'download:skipped', 'start:running', 'start:ok', 'ready:ok'], '5. stop re-runs the boot phases');
    assert(env2.pyodide === null && typeof env2.sclab === 'string', '5. env.info works after the restart');
    const kids2 = [...(await (await fetch(`${base}api/kernels`, { headers: { Authorization: `token ${TOKEN}` } })).json())].map((k) => k.id);
    same(kids2, kid, '5. the same kernel id (restarted, not replaced), one kernel');
    assert(b.module === 'sclab_web', '5. the package is registered again');
    const gone = await rejects(b.call('dataset.summary', {}), '5. the dataset is gone');
    assert(gone, `5. dataset.summary fails on the empty kernel (${gone.type}: ${gone.message.slice(0, 60)})`);
    const again = await timed('dataset.open after stop', () => b.call('dataset.open', { staged: { path: dataPath, name: basename(dataPath) } }));
    assert(again.n_obs === N && again.history.length === 0, `5. reopen works (${again.n_obs} cells, fresh history)`);
  }

  // ================================================================ 9. several datasets live in the kernel
  {
    const first = await b.call('dataset.summary', {});
    const idA = first.live_id;
    assert(typeof idA === 'string' && idA.length > 0, `9. the open dataset has a live id (${idA})`);
    const qc = await b.call('step.run', { step: 'qc', params: {} });
    assert(qc.summary.history.length === 1 && qc.summary.live_id === idA, '9. a step on A: one History entry');
    const sB = await timed('dataset.open B (a second one, A stays)', () => b.call('dataset.open', { staged: { path: dataPath, name: 'second.h5ad' } }));
    const idB = sB.live_id;
    assert(idB && idB !== idA && sB.history.length === 0, `9. B opened with its own id (${idB}), no history`);
    const linB = (await b.call('lineage.read', {})).record;
    let lv = await b.call('dataset.live', {});
    same([lv.active, lv.datasets.map((d) => d.id)], [idB, [idA, idB]], '9. dataset.live: both in memory, B active');
    assert(lv.datasets.every((d) => d.bytes > 0 && d.lazy === false), `9. sizes reported (${lv.datasets.map((d) => d.bytes).join(', ')} bytes)`);
    const t0 = Date.now();
    const back = await b.call('dataset.activate', { id: idA });
    const ms = Date.now() - t0;
    assert(back.live_id === idA && JSON.stringify(back.history.map((h) => h.step)) === JSON.stringify(qc.summary.history.map((h) => h.step)), `9. activate A: its History as left (${back.history.map((h) => h.step).join(', ')}), ${ms} ms`);
    const linA = (await b.call('lineage.read', { refresh: true })).record;
    assert(linA?.id && linB?.id && linA.id !== linB.id && linB.sources[0]?.file_name === 'second.h5ad', '9. each dataset in memory keeps its own lineage record');
    const col = await b.call('plot.color', { column: 'total_counts' });
    assert(col.kind === 'numeric' && col.values.length === N, '9. plot.color on A after the switch');
    const toB = await b.call('dataset.activate', { id: idB });
    assert(toB.live_id === idB && toB.history.length === 0, '9. activate B: no QC there');
    const miss = await rejects(b.call('dataset.activate', { id: 'nope' }), '9. activate an unknown id');
    assert(miss.type === 'LookupError', `9. activate an unknown id: ${miss.type}`);
    // an open that doesn't activate (Undo of a Remove on a row that isn't current): B stays active and untouched
    const sC = await timed('dataset.open C with activate: false', () => b.call('dataset.open', { staged: { path: dataPath, name: 'third.h5ad' }, activate: false }));
    const idC = sC.live_id;
    assert(idC && idC !== idA && idC !== idB && sC.history.length === 0 && sC.bytes > 0, `9. activate: false: C added with its own id (${idC}) and size (${sC.bytes} bytes)`);
    lv = await b.call('dataset.live', {});
    same([lv.active, lv.datasets.map((d) => d.id)], [idB, [idA, idB, idC]], '9. B is still active, C listed by dataset.live');
    assert(lv.datasets.find((d) => d.id === idC).bytes === sC.bytes, '9. dataset.live reports the size the open returned');
    // Settings › Memory: the kernel's RSS against its limit, the three datasets with their sizes, B open
    const mr = await b.call('memory.report', {});
    assert(mr.environment === 'kernel' && mr.estimate === false && mr.used > 0 && mr.limit > mr.used && (mr.source === 'cgroup' || mr.source === 'host'), `9. memory.report: ${mr.used} of ${mr.limit} bytes (${mr.source})`);
    same(mr.datasets.map((d) => [d.id, d.active, d.bytes]), lv.datasets.map((d) => [d.id, d.id === idB, d.bytes]), '9. memory.report: the datasets as dataset.live, B active');
    same([mr.restore.count, typeof mr.caches.bytes], [0, 'number'], '9. memory.report: no restore points in a kernel, caches measured');
    assert((await b.call('memory.clear_caches', {})).freed >= 0, '9. memory.clear_caches');
    const cur = await b.call('dataset.summary', {});
    assert(cur.live_id === idB && cur.n_obs === N && cur.history.length === 0, '9. the active dataset is unchanged');
    const toC = await b.call('dataset.activate', { id: idC });
    assert(toC.live_id === idC && toC.name === 'third.h5ad' && toC.n_obs === N && toC.history.length === 0, '9. activate C: its own summary and History');
    await b.call('dataset.activate', { id: idB });
    assert((await b.call('dataset.unload', { ids: [idC] })).unloaded[0] === idC, '9. C unloaded');
    // merge the two where they are: nothing staged
    const inputs =[{ key: idA, value: 'A', name: 'A' }, { key: idB, value: 'B', name: 'B' }];
    const pv = await timed('merge.preview of two live datasets', () => b.call('merge.preview', { inputs, join: 'inner', label: 'batch', equalize_depth: false }));
    assert(pv.datasets.length === 2 && pv.errors.length === 0 && pv.datasets.every((r) => r.n_obs === N), `9. merge.preview: two inputs of ${N} cells`);
    // sclab dev97 lineage_ids: the app's records' entries (an id A's data doesn't carry), by value
    const entryA = 'urn:uuid:00000000-0000-4000-8000-0000000000a9';
    const m = await timed('merge.create of two live datasets', () => b.call('merge.create', { inputs, name: 'merged', join: 'inner', label: 'batch', equalize_depth: false, lineage_ids: { A: { id: entryA, name: 'first (QC)' } } }));
    assert(m.n_obs === 2 * N && m.history.length === 1 && m.history[0].step === 'merge' && m.live_id && m.live_id !== idA && m.live_id !== idB, `9. merge.create: ${m.n_obs} cells, one merge entry, its own id`);
    const linM = (await b.call('lineage.read', {})).record;
    // B not in lineage_ids: its own record's id (each part carries its parent's record, rpc._merge_part)
    same(linM.derived_from.map((p) => [p.id, p.name, p.relation, p.cells?.value]), [[entryA, 'first (QC)', 'merge_input', 'A'], [linB.id, 'B', 'merge_input', 'B']], "9. the merge's record: A as lineage_ids names it, B by its own id");
    // (A and B are the same file: one source)
    const shaD = createHash('sha256').update(readFileSync(dataPath)).digest('hex');
    assert(linM.sources.length >= 1 && linM.sources.every((s) => s.file_sha256 === shaD), `9. the merge's sources: its inputs' file (${linM.sources.length})`);
    lv = await b.call('dataset.live', {});
    same([lv.active, lv.datasets.map((d) => d.id)], [m.live_id, [idA, idB, m.live_id]], '9. the inputs stay live, the merge is active');
    const un = await b.call('dataset.unload', { ids: [idA, idB] });
    assert(JSON.stringify(un.unloaded) === JSON.stringify([idA, idB]) && un.bytes > 0, `9. dataset.unload A and B: ${un.bytes} bytes freed`);
    same((await b.call('dataset.live', {})).datasets.map((d) => d.id), [m.live_id], '9. only the merge left');
    await b.call('dataset.close', {});
    same((await b.call('dataset.live', {})).datasets.length, 0, '9. Close frees the active one');
  }

  // Unsupported methods and options of this backend
  {
    const e = await rejects(b.call('dataset.stage', {}), 'dataset.stage');
    assert(e.type === 'Unsupported', `Unsupported methods are refused (${e.type})`);
    assert((await b.call('snapshot.status', {})).available === false, 'no browser storage in kernel mode');
  }
  await b.shutdown();
  assert((await (await fetch(`${base}api/kernels`, { headers: { Authorization: `token ${TOKEN}` } })).json()).length === 0, 'shutdown leaves no kernel on the server');

  // ================================================================ 8. same-origin profile
  {
    const noLogin = await fetch(`${base}sclab/`, { redirect: 'manual' });
    assert([301, 302, 303, 307].includes(noLogin.status) || noLogin.status === 403, `8. /sclab/ without login is not served (HTTP ${noLogin.status})`);
    const bare = await fetch(`${base}sclab`, { redirect: 'manual', headers: { Authorization: `token ${TOKEN}` } });
    assert(bare.status >= 300 && bare.status < 400 && /\/sclab\/$/.test(bare.headers.get('location') ?? ''), `8. /sclab redirects to /sclab/ (${bare.status})`);
    const res = await fetch(`${base}sclab/`, { headers: { Authorization: `token ${TOKEN}` } });
    assert(res.status === 200 && /text\/html/.test(res.headers.get('content-type') ?? ''), '8. GET /sclab/ with the token: 200 text/html');
    const html = await res.text();
    const tag = html.match(/<script id="sclab-kernel" type="application\/json">([^<]*)<\/script>/);
    assert(tag, '8. the profile tag #sclab-kernel is in index.html');
    assert(!html.includes(TOKEN) && !tag[1].includes('token'), '8. no token in the page');
    const prof2 = P.profileFromPage({ getElementById: (id) => (id === 'sclab-kernel' ? { textContent: tag[1] } : null) }, `http://127.0.0.1:${port}`);
    same([prof2.baseUrl, prof2.auth, prof2.sameOrigin], [base, { kind: 'cookie' }, true], '8. the app reads it as a same-origin cookie profile');
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^(https?:)?\/\//.test(u) && !u.startsWith('data:'));
    assert(refs.some((u) => /\.js(\?|$)/.test(u)) && refs.length >= 2, `8. index.html references ${refs.length} local assets (${refs.slice(0, 3).join(', ')} ...)`);
    for (const u of refs) {
      const r = await fetch(new URL(u, `${base}sclab/`), { headers: { Authorization: `token ${TOKEN}` } });
      assert(r.status === 200 && (await r.arrayBuffer()).byteLength > 0, `8. ${u}: 200`);
    }
    // the build's files are public, as Jupyter's /static/ (a JupyterHub server can't authenticate a module script by
    // cookie: scripts/check-hub.mjs); the page is not
    const unauth = await fetch(new URL(refs.find((u) => /\.js/.test(u)), `${base}sclab/`), { redirect: 'manual' });
    assert(unauth.status === 200, `8. assets need no login (HTTP ${unauth.status})`);
    const page = await fetch(`${base}sclab/`, { redirect: 'manual' });
    assert(page.status === 302, `8. the page needs the login (HTTP ${page.status})`);
  }

  // ---- the same-origin app's own mode: cookie login + XSRF header, as the page does (setup 3)
  {
    const jar = new Map();
    const keep = (res) => {
      for (const c of res.headers.getSetCookie?.() ?? []) {
        const [kv] = c.split(';');
        const i = kv.indexOf('=');
        jar.set(kv.slice(0, i).trim(), kv.slice(i + 1));
      }
    };
    const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    // the login: the token once, in the URL, as the `sclab-web` command's browser tab does; afterwards the cookie
    keep(await fetch(`${base}sclab/?token=${TOKEN}`, { redirect: 'manual' }));
    const page = await fetch(`${base}sclab/`, { headers: { Cookie: cookieHeader() }, redirect: 'manual' });
    keep(page);
    assert(page.status === 200 && jar.size > 0, `8. the token login sets a cookie (${[...jar.keys()].map((k) => k.replace(/-[0-9a-f-]{8,}.*$/, '-…')).join(', ')}); /sclab/ with it: 200`);
    assert(![...jar.values()].some((v) => v.includes(TOKEN)), '8. the cookie does not hold the token');
    class CookieSocket extends WebSocket {
      constructor(url) {
        super(url, { headers: { Cookie: cookieHeader() } });
        sockets.push(this);
      }
    }
    const cprof = P.profileFromPage({ getElementById: () => ({ textContent: JSON.stringify({ baseUrl: '/' }) }) }, `http://127.0.0.1:${port}`);
    const cb = new KernelBackend(cprof, {
      appVersion: APP,
      sources: async () => files,
      timeout: 120_000,
      deps: {
        storage: memStorage(),
        cookie: () => [...jar].filter(([k]) => k === '_xsrf').map(([k, v]) => `${k}=${v}`).join('; '),
        pageOrigin: `http://127.0.0.1:${port}`,
        WebSocket: CookieSocket,
        fetch: async (url, init) => {
          const h = { ...init.headers, Cookie: cookieHeader() };
          const res = await fetch(url, { ...init, headers: h });
          keep(res);
          return res;
        },
        navigationType: () => 'navigate',
      },
    });
        const ce = await timed('boot (same-origin cookie profile)', () => cb.boot((e) => note(e)));
    assert(ce.pyodide === null && typeof ce.sclab === 'string', `8. cookie mode: boot and env.info`);
    assert((await cb.call('hello', {})).protocol === 1, '8. cookie mode: a call works');
    assert((await cb.call('dataset.open', { staged: { path: dataPath, name: basename(dataPath) } })).n_obs > 0, '8. cookie mode: dataset.open');
    // a POST with the XSRF header: interrupt
    const long = cb.call('debug.sleep', { seconds: 60 }).then(() => null, (e) => e);
    await sleep(600);
    cb.cancel();
    const ce2 = await Promise.race([long, sleep(15000).then(() => 'timeout')]);
    assert(ce2?.type === 'Cancelled', `8. cookie mode: Cancel (an XSRF-checked POST) -> ${ce2?.type}`);
    await cb.shutdown();
  }

  // ================================================================ 10. package installs into the kernel's environment
  if (!uvBin) console.log('skip · 10. no uv on PATH: no throwaway venv for the install check');
  else {
    // the app's own Python (pushed sources: the installed sclab_web may be an older one without installs)
    const ib = new KernelBackend({ ...prof, kernelName: 'sclab-install-check' }, {
      appVersion: '0.1.0-dev.9999',
      sources: async () => files,
      timeout: 120_000,
      deps: { storage: memStorage(), cookie: () => '', pageOrigin: 'http://localhost:5173', WebSocket: TrackedSocket, navigationType: () => 'navigate' },
    });
    await timed('boot (install-check kernel)', () => ib.boot((e) => note(e)));
    same(ib.packageManager?.kind, 'uv', '10. the throwaway venv: package manager uv');
    const plan = note(await ib.call('packages.plan', { feature: 'scrublet' }));
    assert(plan.ok && plan.route === 'uv' && plan.command.startsWith('uv pip install --python ') && plan.target.how === 'uv', `10. packages.plan: ${plan.command} · Into ${plan.target.path} (${plan.target.how})`);
    const bad = await rejects(ib.call('packages.install', { packages: ['--index-url=https://example.org/simple'] }), '10. an option as a requirement');
    same(bad.type, 'BadRequirement', '10. a requirement that is an option: BadRequirement, nothing runs');
    const lines = [];
    const res = note(
      await timed('install a local wheel', () =>
        ib.call('packages.install', { packages: [`sclabchk @ ${pathToFileURL(wheelPath).href}`] }, { onEvent: (e) => e.type === 'log' && lines.push(e.text) }),
      ),
    );
    same([res.installed, res.route, res.changed, res.restart], [true, 'uv', { sclabchk: '1.0' }, []], '10. packages.install: installed by uv, changed, no restart needed');
    assert(lines.join('').includes('sclabchk'), `10. the manager's output came as log events (${lines.length}): ${lines.join('').trim().split('\n').pop()}`);
    const imp = spawnSync(join(instEnv, 'bin/python'), ['-c', 'import sclabchk; print(sclabchk.__version__)'], { encoding: 'utf8' });
    same(imp.stdout.trim(), '1.0', '10. the package is in the kernel environment');
    const list = await ib.call('packages.list', {});
    assert(Array.isArray(list.features) && list.features.some((f) => f.feature === 'scrublet'), '10. packages.list answers after the install');
    await ib.shutdown();
  }

  // ================================================================ 7. the token nowhere
  {
    const hay = [...printed, ...seen];
    const bad = hay.filter((s) => s.includes(TOKEN) || s.includes(encodeURIComponent(TOKEN)));
    assert(bad.length === 0, `7. the token is in none of ${seen.length} errors / events / boot lines and ${printed.length} console lines`);
    // a wrong token: refused, with a message that has neither token
    const wrong = new KernelBackend({ ...prof, auth: { kind: 'token', token: 'wrong-' + TOKEN.slice(0, 6) } }, { appVersion: APP, sources: async () => files, timeout: 10_000, deps: { storage: memStorage(), cookie: () => '', pageOrigin: 'http://localhost:5173', WebSocket: TrackedSocket, navigationType: () => 'navigate' } });
    const e = await rejects(wrong.boot(() => {}), '7. a wrong token');
    assert(e.type === 'KernelAuth' && !e.message.includes(TOKEN), `7. a wrong token: ${e.type} · ${e.message}`);
    // nothing in the server's environment the kernel could have read
    assert(!JSON.stringify(printed).includes(TOKEN), '7. still nothing in the console');
  }

  lap('all checks passed');
  console.log('\ntimings');
  for (const [l, s] of timings) console.log(`  ${l.padEnd(48)} ${s.toFixed(2)} s`);
} catch (e) {
  failed = e;
} finally {
  resWeb.close();
  await stopServer();
  const log = serverLog();
  if (failed) {
    console.error(scrubTok(failed.stack ?? failed));
    console.error('--- server log (token redacted), tail ---\n' + log.split('\n').slice(-40).join('\n'));
  } else if (log.includes(TOKEN)) {
    console.error('NOTE: the server log itself holds the token (not the app)');
  }
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
