// Real install check of the local server configurator (docs/contracts/server-setup.md): the generated unix install and
// start commands (src/lib/serverSetup, bundled for Node by Vite) run in bash in a fresh temp home folder, for two
// option sets, then the app's KernelBackend (as check-kernel.mjs) connects to that server, opens the synthetic dataset
// and runs QC; then the server stops and everything is deleted. Synthetic data only.
//
//   npm run check:server-setup -- <synthetic.h5ad>   (or SCLAB_SYNTHETIC=<file>)
//   CHECK_SERVER_SETUP_ONLY=1|2   one combination
//
// Network: astral.sh (uv's installer), github.com (uv itself, uv's Python builds), pypi.org, files.pythonhosted.org,
// git.mathbiolab.org (sclab at the pinned commit). Run outside the sandbox.
//   1 no extras, no JupyterLab: uv not on PATH (the command installs it)
//   2 sclab[doublets] + JupyterLab: uv on PATH; the install run twice (the second is an update: nothing changes)
// Both: the constraints file served by a local static server (the app's own base URL, as the pages build serves it);
// the server on 127.0.0.1 and a free port (1: the token Jupyter makes and prints, read as a user copies it; 2: a
// throwaway token made under umask 077, given through JUPYTER_TOKEN), a
// data folder whose name needs quoting; it lets in the given origin only; installed versions = the constraints' pins.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { accessSync, constants, copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = process.argv[2] ?? process.env.SCLAB_SYNTHETIC;
if (!data || !existsSync(data)) {
  console.error('usage: npm run check:server-setup -- <synthetic.h5ad>   (or SCLAB_SYNTHETIC=<file>)');
  process.exit(2);
}
const ONLY = process.env.CHECK_SERVER_SETUP_ONLY;
const APP = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
process.umask(0o077);
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'check-server-setup-'));

const t0 = performance.now();
const stamp = () => `[${((performance.now() - t0) / 1000).toFixed(1).padStart(6)} s]`;
const lap = (w) => console.log(`${stamp()} ${w}`);
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  console.log(`ok · ${w}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });

// ---------------------------------------------------------------- the app's modules, bundled for Node
const out = join(tmp, 'bundle');
for (const [entry, name] of [['scripts/server-setup.entry.ts', 'setup'], ['scripts/kernel.entry.ts', 'kernel']]) {
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    publicDir: false,
    build: { outDir: join(out, name), emptyOutDir: true, minify: false, lib: { entry: join(root, entry), formats: ['es'], fileName: name } },
  });
}
const S = await import(pathToFileURL(join(out, 'setup', 'setup.js')).href);
const K = await import(pathToFileURL(join(out, 'kernel', 'kernel.js')).href);
const pyDir = join(root, 'src/py/sclab_web');
const files = Object.fromEntries(readdirSync(pyDir).filter((f) => K.KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));

// ---------------------------------------------------------------- the app's base URL: public/ on a local static server
const TYPES = { '.txt': 'text/plain; charset=utf-8', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const statics = createHttpServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = resolve(root, 'public', `.${path}`);
  if (!file.startsWith(join(root, 'public') + sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
const staticPort = await freePort();
await new Promise((r) => statics.listen(staticPort, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${staticPort}`;
const BASE = `${ORIGIN}/`;
lap(`the app's base URL: ${BASE} (public/)`);

/** pins of the constraints file: name -> [version, marker] */
const constraints = new Map(
  readFileSync(join(root, 'public', S.CONSTRAINTS_FILE), 'utf8')
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const [req, marker = ''] = l.split(' ; ');
      const [name, version] = req.split('==');
      return [name.toLowerCase().replace(/[-_.]+/g, '-'), [version, marker]];
    }),
);

/** PATH without any folder that has a uv, so the install command installs it */
const pathWithoutUv = (process.env.PATH ?? '')
  .split(delimiter)
  .filter((d) => {
    try {
      accessSync(join(d, 'uv'), constants.X_OK);
      return false;
    } catch {
      return true;
    }
  })
  .join(delimiter);
const uvDir = (process.env.PATH ?? '').split(delimiter).find((d) => existsSync(join(d, 'uv'))) ?? (existsSync(join(homedir(), '.local/bin/uv')) ? join(homedir(), '.local/bin') : null);

/** a clean environment for the user's shell: a fresh home, nothing of this machine's Python, uv or Jupyter setup */
function userEnv(home, path, extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(UV_|VIRTUAL_ENV|CONDA|PYTHON|PIP_|JUPYTER|IPYTHON|XDG_|npm_)/.test(k)) continue;
    env[k] = v;
  }
  return { ...env, HOME: home, PATH: path, ...extra };
}

const runShell = (script, env, label) =>
  new Promise((res, rej) => {
    const t = performance.now();
    const p = spawn('bash', ['-c', script], { env, cwd: env.HOME, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    p.stdout.on('data', (d) => (text += d));
    p.stderr.on('data', (d) => (text += d));
    p.on('exit', (code) => {
      lap(`${label}: exit ${code} in ${((performance.now() - t) / 1000).toFixed(1)} s`);
      if (code === 0) res(text);
      else rej(new Error(`FAILED: ${label} exited ${code}\n${text.slice(-4000)}`));
    });
  });

const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

async function combination(n, { extras, lab, uvOnPath, ownToken }) {
  console.log(`\n================ ${n}. extras [${extras.join(', ')}]${lab ? ' + JupyterLab' : ''} · uv ${uvOnPath ? 'on PATH' : 'installed by the command'}`);
  const home = join(tmp, `home-${n}`);
  mkdirSync(home);
  const port = await freePort();
  const opts = { os: 'unix', extras, lab, plugins: [], dataDir: "~/sclab data ü's $x", port, origin: ORIGIN, base: BASE };
  const { install, start } = S.serverCommands(opts);
  console.log(`--- install\n${install}\n--- start\n${start}\n---`);
  assert(install.includes(S.constraintsUrl(opts)) && S.constraintsUrl(opts).startsWith(BASE), 'the install takes the constraints from the app\'s base URL');

  const path = uvOnPath ? `${uvDir}${delimiter}${pathWithoutUv}` : pathWithoutUv;
  const env = userEnv(home, path, {
    // one download cache for both combinations (each home is fresh otherwise)
    UV_CACHE_DIR: join(tmp, 'uv-cache'),
  });
  if (!uvOnPath) assert(spawnSync('bash', ['-c', 'command -v uv'], { env }).status !== 0, 'uv is not on the shell\'s PATH');
  const log1 = await runShell(install, env, 'install');
  if (!uvOnPath) assert(existsSync(join(home, '.local/bin/uv')), 'the command installed uv into ~/.local/bin');
  const venv = join(home, 'sclab-server');
  const vpy = join(venv, 'bin/python');
  assert(existsSync(vpy), `the venv is ~/sclab-server (${spawnSync(vpy, ['--version'], { encoding: 'utf8' }).stdout.trim()})`);
  assert(/^Python 3\.12\./.test(spawnSync(vpy, ['--version'], { encoding: 'utf8' }).stdout), `its Python is ${S.PYTHON}`);
  assert(/\/\.local\/share\/uv\/python\//.test(spawnSync(vpy, ['-c', 'import sys; print(sys.base_prefix)'], { encoding: 'utf8' }).stdout), "uv's own Python (downloaded into the fresh home)");

  // installed = the tested versions; sclab at the pinned commit; the extras' packages there or not
  const uvExe = uvOnPath ? join(uvDir, 'uv') : join(home, '.local/bin/uv');
  const frozen = spawnSync(uvExe, ['pip', 'freeze', '--python', vpy], { encoding: 'utf8', env }).stdout.split('\n').filter(Boolean);
  const sclabLine = frozen.find((l) => /^sclab\b/.test(l)) ?? '';
  assert(sclabLine.includes(S.SCLAB_SHA) && sclabLine.includes('git.mathbiolab.org'), `sclab from the pinned commit (${sclabLine})`);
  let compared = 0;
  const off = [];
  for (const l of frozen) {
    const [name, version] = l.split('==');
    if (!version) continue;
    const pin = constraints.get(name.toLowerCase().replace(/[-_.]+/g, '-'));
    if (!pin) continue;
    compared++;
    if (pin[0] !== version && !pin[1]) off.push(`${name} ${version} (pinned ${pin[0]})`);
  }
  assert(off.length === 0 && compared > 50, `installed versions = the constraints' pins (${compared} packages compared${off.length ? `; off: ${off.join(', ')}` : ''})`);
  const has = (dist) => frozen.some((l) => l.toLowerCase().startsWith(`${dist}==`));
  assert(has('scrublet') === extras.includes('doublets') && has('doubletdetection') === extras.includes('doubletdetection'), `the doublets extra's package (scrublet ${has('scrublet') ? 'installed' : 'not installed'}; doubletdetection, its own extra, ${has('doubletdetection') ? 'installed' : 'not installed'})`);
  assert(has('jupyterlab') === lab, `JupyterLab ${lab ? 'installed' : 'not installed'}`);
  assert(!has('sclab-web'), 'no sclab-web package: the app sends its own Python');

  if (n === 2) {
    const log2 = await runShell(install, env, 'install again (update)');
    const again = spawnSync(uvExe, ['pip', 'freeze', '--python', vpy], { encoding: 'utf8', env }).stdout.split('\n').filter(Boolean);
    assert(JSON.stringify(again) === JSON.stringify(frozen) && !/Installed \d+ package/.test(log2), 'the install runs again as an update: nothing changes');
  }
  void log1;

  // ---------------------------------------------------------------- the start command
  // ownToken: a throwaway token of ours (made under umask 077) through JUPYTER_TOKEN, which Jupyter then prints as
  // "?token=..."; else Jupyter makes one and prints it whole, and the check reads it there, as a user copies it
  let TOKEN = null;
  if (ownToken) {
    const tokenFile = join(tmp, `token-${n}`);
    writeFileSync(tokenFile, randomBytes(24).toString('hex'));
    assert((statSync(tokenFile).mode & 0o077) === 0, 'the throwaway token file is private (umask 077)');
    TOKEN = readFileSync(tokenFile, 'utf8');
  }
  const logPath = join(tmp, `server-${n}.log`);
  const logFd = openSync(logPath, 'w');
  const server = spawn('bash', ['-c', start], { env: ownToken ? { ...env, JUPYTER_TOKEN: TOKEN } : env, cwd: home, stdio: ['ignore', logFd, logFd], detached: true });
  let exited = null;
  server.on('exit', (code, sig) => (exited = { code, sig }));
  const rawLog = () => (existsSync(logPath) ? readFileSync(logPath, 'utf8') : '');
  const serverLog = () => (TOKEN ? rawLog().split(TOKEN).join('[token]') : rawLog());
  const stop = async () => {
    if (exited) return;
    try {
      process.kill(-server.pid, 'SIGINT');
    } catch {
      /* gone */
    }
    for (let i = 0; i < 100 && !exited; i++) await sleep(100);
    if (!exited) process.kill(-server.pid, 'SIGKILL');
    for (let i = 0; i < 50 && !exited; i++) await sleep(100);
  };
  const base = `http://127.0.0.1:${port}/`;
  const ADDRESS = /http:\/\/127\.0\.0\.1:(\d+)\/(lab)?\?token=(\S+)/;
  try {
    for (let i = 0; !ADDRESS.test(rawLog()); i++) {
      if (exited) throw new Error(`FAILED: the server exited at start-up\n${serverLog()}`);
      if (i > 1200) throw new Error(`FAILED: the server did not start\n${serverLog()}`);
      await sleep(100);
    }
    const printed = rawLog().match(ADDRESS);
    if (!ownToken) {
      // what a user pastes into Connect: the whole start-up output
      const pasted = S.parseServerLine(rawLog());
      assert(pasted.ok && pasted.baseUrl === `http://127.0.0.1:${port}/` && pasted.token === printed[3], 'the start-up output pasted into Connect gives the address and the token');
      TOKEN = pasted.token;
    } else assert(S.parseServerLine(rawLog()).ok === false, 'a masked token ("...") is no token for Connect');
    assert(Number(printed[1]) === port && (lab ? printed[2] === 'lab' : !printed[2]) && (ownToken ? printed[3] === '...' : /^[0-9a-f]{48}$/.test(printed[3])), `the server prints its address (${serverLog().match(ADDRESS)[0]})`);
    assert((await fetch(`${base}api/status`, { headers: { Authorization: `token ${TOKEN}` } })).ok, `server up on 127.0.0.1:${port}, the ${ownToken ? 'throwaway' : 'printed'} token works`);
    const dataDir = join(home, "sclab data ü's $x");
    assert(existsSync(dataDir), 'the start command made the data folder (its name quoted right)');
    assert(!start.includes(TOKEN) && !install.includes(TOKEN), 'the token is in neither command');

    // the page's origin is let in, another isn't; nothing listens beyond 127.0.0.1
    const cors = async (origin) => (await fetch(`${base}api`, { headers: { Origin: origin } })).headers.get('access-control-allow-origin');
    assert((await cors(ORIGIN)) === ORIGIN, `the server lets in the page's origin (${ORIGIN})`);
    assert((await cors('https://other.example')) == null, 'another origin gets no CORS answer');
    const contents = await (await fetch(`${base}api/contents`, { headers: { Authorization: `token ${TOKEN}` } })).json();
    assert(contents.path === '' && Array.isArray(contents.content), 'the root is the data folder (contents API)');
    if (lab) {
      const r = await fetch(`${base}lab`, { headers: { Authorization: `token ${TOKEN}` } });
      assert(r.ok && /JupyterLab/i.test(await r.text()), 'JupyterLab answers at /lab');
    }

    // ---------------------------------------------------------------- the app's KernelBackend, as the page connects
    const dataPath = join(dataDir, basename(data));
    copyFileSync(data, dataPath);
    const b = new K.KernelBackend(
      { baseUrl: base, auth: { kind: 'token', token: TOKEN }, sameOrigin: false },
      {
        appVersion: APP,
        sources: async () => files,
        timeout: 300_000,
        deps: { storage: memStorage(), cookie: () => '', pageOrigin: ORIGIN, navigationType: () => 'navigate' },
      },
    );
    const phases = [];
    const envInfo = await b.boot((e) => phases.push(`${e.phase}:${e.status}`));
    assert(JSON.stringify(phases) === JSON.stringify(['isolation:skipped', 'download:skipped', 'start:running', 'start:ok', 'ready:ok']), `boot phases ${phases.join(', ')}`);
    assert(b.module !== 'sclab_web' && envInfo.sclab === S.SCLAB_VERSION, `booted through the pushed sources (${b.module}), sclab ${envInfo.sclab}, Python ${envInfo.python}`);
    const s = await b.call('dataset.open', { staged: { path: dataPath, name: basename(dataPath) } });
    assert(s.n_obs > 0, `dataset.open (${s.n_obs} x ${s.n_vars})`);
    const q = await b.call('step.run', { step: 'qc', params: {} });
    assert(q.entry.status === 'success' && q.summary.obs.some((c) => c.name === 'total_counts'), 'QC runs (total_counts in the dataset)');
    const pk = await b.call('packages.list', {});
    const feat = (f) => pk.features?.find((x) => x.feature === f)?.installed;
    assert(feat('scrublet') === extras.includes('doublets') && feat('doubletdetection') === extras.includes('doubletdetection'), `the kernel sees scrublet ${extras.includes('doublets') ? 'installed' : 'missing'}, doubletdetection ${extras.includes('doubletdetection') ? 'installed' : 'missing'}`);
    if (extras.includes('doublets')) {
      const d = await b.call('step.run', { step: 'doublet_detection', params: { flavor: 'scrublet' } });
      assert(d.entry.status === 'success' && d.summary.obs.some((c) => c.name === 'doublet_label'), 'Doublet detection (scrublet) runs: the extra works');
    }
    await b.shutdown();
  } finally {
    await stop();
    lap(`server stopped (${JSON.stringify(exited)})`);
  }
  rmSync(home, { recursive: true, force: true });
}

let failed = null;
try {
  if (!ONLY || ONLY === '1') await combination(1, { extras: [], lab: false, uvOnPath: false, ownToken: false });
  if (!ONLY || ONLY === '2') {
    if (!uvDir) throw new Error('combination 2 needs uv on PATH or in ~/.local/bin');
    await combination(2, { extras: ['doublets'], lab: true, uvOnPath: true, ownToken: true });
  }
} catch (e) {
  failed = e;
} finally {
  statics.close();
  rmSync(tmp, { recursive: true, force: true });
}
if (failed) {
  console.error(failed.message ?? failed);
  process.exit(1);
}
console.log(`\ncheck:server-setup passed in ${((performance.now() - t0) / 1000).toFixed(0)} s`);
