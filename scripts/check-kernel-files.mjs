// Real-backend check of the Files panel's server side: the app's KernelBackend and the panel's server store
// (kernelServer, bundled for Node by scripts/kernel-files.entry.ts) against a REAL Jupyter Server (the `sclab-web`
// command of .venv-kernel with this checkout's Python on PYTHONPATH, 127.0.0.1, a random free port, a throwaway token,
// umask 077, no allow_origin). Synthetic files only, made here.
//
//   npm run check:kernel-files
//
// Covers: the root as shown ("~/…" when under home), server_files.list (the tree, hidden folders and .sclab skipped, a
// .zarr store as one entry, fingerprints), an upload in 8 MB chunks with progress (Copy to server) and its fingerprint,
// a canceled upload leaving nothing, a download in pieces with progress (Copy to this browser) byte for byte, the head
// (the genome guess), move into a folder with a free name, rename refusals, delete and restore, the tag sidecar carried
// by a move, the Genomes page's file (genomes.saved / save) and sclab.genomes on the kernel (features, load, sniff), and
// the token in no output.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

process.umask(0o077);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const venv = join(root, '.venv-kernel');
if (!existsSync(join(venv, 'bin/sclab-web'))) {
  console.error('no .venv-kernel (node scripts/kernel-env.mjs)');
  process.exit(2);
}
const APP = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const TOKEN = randomBytes(24).toString('hex');
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'check-files-'));

const printed = [];
for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
  const real = console[m].bind(console);
  console[m] = (...a) => {
    printed.push(a.map(String).join(' '));
    real(...a);
  };
}
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  console.log(`ok · ${w}`);
};
const same = (got, want, w) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  assert(ok, ok ? w : `${w}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rejects = async (p) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('FAILED: resolved');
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
const sha = (buf) => createHash('sha256').update(buf).digest('hex');

// the server's root under a fake home, so it shows as "~/sclab-data"
const home = join(tmp, 'home');
const rootDir = join(home, 'sclab-data');
mkdirSync(join(rootDir, 'tables'), { recursive: true });
mkdirSync(join(rootDir, '.hidden'), { recursive: true });
mkdirSync(join(rootDir, 'atlas.zarr', 'X'), { recursive: true });
writeFileSync(join(rootDir, 'atlas.zarr', '.zattrs'), '{}');
writeFileSync(join(rootDir, 'atlas.zarr', 'X', '0.0'), 'x');
writeFileSync(join(rootDir, '.hidden', 'secret.csv'), 'a\n');
const markers = ['gene_id,cluster', ...Array.from({ length: 30 }, (_, i) => `ENSMUSG${String(1000 + i).padStart(11, '0')},${i % 3}`)].join('\n') + '\n';
writeFileSync(join(rootDir, 'tables', 'markers.csv'), markers);
writeFileSync(join(rootDir, 'markers.csv'), 'gene\nCD3E\n');

const port = await freePort();
const base = `http://127.0.0.1:${port}/`;
const logPath = join(tmp, 'server.log');
const scrubTok = (s) => String(s).split(TOKEN).join('[redacted]');
const env = {
  ...process.env,
  HOME: home,
  JUPYTER_TOKEN: TOKEN,
  JUPYTER_CONFIG_DIR: join(tmp, 'config'),
  JUPYTER_DATA_DIR: join(tmp, 'data'),
  JUPYTER_RUNTIME_DIR: join(tmp, 'runtime'),
  IPYTHONDIR: join(tmp, 'ipython'),
  PYTHONPATH: [join(root, 'src/py'), process.env.PYTHONPATH].filter(Boolean).join(':'),
  PATH: `${join(venv, 'bin')}:${process.env.PATH}`,
};
const logFd = openSync(logPath, 'w');
const server = spawn(join(venv, 'bin/sclab-web'), ['--no-browser', '--ip', '127.0.0.1', '--port', String(port), '--ServerApp.port_retries=0', `--ServerApp.root_dir=${rootDir}`], { cwd: rootDir, env, stdio: ['ignore', logFd, logFd] });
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

let failed = null;
let b = null;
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
  console.log(`Jupyter Server up on 127.0.0.1:${port}`);

  globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
  const ls = new Map();
  globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, String(v)), removeItem: (k) => ls.delete(k) };
  const out = join(tmp, 'bundle');
  await build({ configFile: false, root, logLevel: 'warn', publicDir: false, plugins: [svelte()], resolve: { conditions: ['browser'] }, build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-files.entry.ts'), formats: ['es'], fileName: 'kf' } } });
  const K = await import(pathToFileURL(join(out, 'kf.js')).href);
  const { KernelBackend, KERNEL_FILES, kernelServer } = K;
  const pyDir = join(root, 'src/py/sclab_web');
  const files = Object.fromEntries(readdirSync(pyDir).filter((f) => KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  const prof = { baseUrl: base, auth: { kind: 'token', token: TOKEN }, sameOrigin: false };
  b = new KernelBackend(prof, { appVersion: APP, sources: async () => files, timeout: 120_000, deps: { storage, cookie: () => '', pageOrigin: 'http://localhost:5173', navigationType: () => 'navigate', backoff: [50, 50, 50] } });
  await b.boot(() => {});
  const S = kernelServer(b);
  same(S.root, '~/sclab-data', 'the root as shown');

  // ---- the listing
  let l = await S.list();
  const paths = l.files.map((f) => f.path).sort();
  same(paths, ['atlas.zarr', 'markers.csv', 'tables/markers.csv'], 'list: the tree, hidden folders skipped, a .zarr store as one entry');
  same(l.dirs.map((d) => d.path), ['tables'], 'list: folders');
  same(l.files.find((f) => f.path === 'tables/markers.csv').sha256, sha(markers), 'list: the fingerprint');
  same(l.files.find((f) => f.path === 'atlas.zarr').store, true, 'list: the store flag');
  same((await S.head('tables/markers.csv', 64)).slice(0, 15), 'gene_id,cluster', 'head: the first bytes (the genome guess)');

  // ---- Copy to server: 20 MB in 8 MB chunks with progress
  const big = Buffer.alloc(20 * 1024 * 1024);
  for (let i = 0; i < big.length; i += 4096) randomBytes(16).copy(big, i);
  const steps = [];
  await S.upload('big.bin', new Blob([big]), { onProgress: (d, t) => steps.push([d, t]) });
  same(steps.map(([d]) => d), [0, 8388608, 16777216, 20971520], 'upload: progress per 8 MB chunk');
  l = await S.list();
  same(l.files.find((f) => f.path === 'big.bin')?.sha256, sha(big), 'upload: the fingerprint matches');
  // canceled: nothing left
  const ac = new AbortController();
  const e = await rejects(S.upload('cancel.bin', new Blob([big]), { signal: ac.signal, onProgress: (d) => d > 0 && ac.abort() }));
  same(e.type ?? e.name, 'Cancelled', 'cancel: Cancelled');
  await sleep(200);
  same(existsSync(join(rootDir, 'cancel.bin')), false, 'cancel: the partial file deleted');

  // ---- Copy to this browser: in pieces, byte for byte
  const got = [];
  const blob = await S.download('big.bin', { onProgress: (d, t) => got.push([d, t]) });
  same(sha(Buffer.from(await blob.arrayBuffer())), sha(big), 'download: byte for byte');
  assert(got.length >= 3 && got.at(-1)[0] === big.length, `download: progress in ${got.length} pieces`);

  // ---- tags, move with a free name, rename, delete and restore
  await S.setTags('tables/markers.csv', ['GRCm39']);
  same(await S.tags(), { 'tables/markers.csv': ['GRCm39'] }, 'tags: the sidecar');
  const mv = await S.move('tables/markers.csv', '');
  same(mv, { path: 'markers (2).csv', name: 'markers (2).csv' }, 'move to the root: a free name');
  same(await S.tags(), { 'markers (2).csv': ['GRCm39'] }, 'move: the tags carried');
  same((await rejects(S.rename('markers (2).csv', 'markers.csv'))).message.includes('Name already used'), true, 'rename: Name already used');
  same((await S.rename('markers (2).csv', 'mouse.csv')).path, 'mouse.csv', 'rename');
  const { token } = await S.remove('mouse.csv');
  same(existsSync(join(rootDir, 'mouse.csv')), false, 'delete');
  same((await S.restore(token)).path, 'mouse.csv', 'restore (Undo)');
  same((await S.tags())['mouse.csv'], ['GRCm39'], 'restore: the tags back');

  // ---- the Genomes page's file (<root>/.sclab/genomes.json) and the feature probe
  const gpath = join(rootDir, '.sclab', 'genomes.json');
  const empty = { version: 2, organisms: [], strains: [], genomes: [], annotations: [], references: [], deleted: {} };
  same(await b.call('genomes.saved', {}), { doc: empty, path: 'sclab-data/.sclab/genomes.json' }, 'genomes: saved, empty without a file');
  same(existsSync(gpath), false, 'genomes: no file before a save');
  const me49 = { id: 'genome:ME49', name: 'ME49', organism: 'organism:tgondii', id_patterns: [{ prefix: 'TGME49_' }], modified: 1000 };
  same((await b.call('genomes.save', { doc: { version: 2, organisms: [], strains: [], genomes: [me49], annotations: [] } })).doc.genomes, [me49], 'genomes: save returns the merged document');
  same(JSON.parse(readFileSync(gpath, 'utf8')).genomes, [me49], 'genomes: the file under <root>/.sclab');
  same((await b.call('genomes.saved', {})).doc.genomes, [me49], 'genomes: saved returns it');
  same((await b.call('genomes.save', { doc: { version: 2, organisms: [], strains: [], genomes: [], annotations: [], deleted: { 'genome:ME49': 2000 } } })).doc, { ...empty, deleted: { 'genome:ME49': 2000 } }, 'genomes: a newer tombstone removes the entry');
  same((await rejects(b.call('genomes.save', { doc: { version: 3, organisms: [], genomes: [], annotations: [] } }))).message.includes('Not a genomes file'), true, 'genomes: another version refused');
  same(await b.call('genomes.features', {}), { available: true }, 'genomes: sclab.genomes on the kernel');
  const gl = await b.call('genomes.load', { doc: { version: 2, organisms: [], strains: [], genomes: [{ id: 'genome:X', name: 'X', organism: 'organism:none' }], annotations: [] } });
  same([gl.errors.map((e) => e.id), gl.registry.genomes[0].id], [['genome:X'], 'builtin:GRCh38'], 'genomes: load leaves a refused entry out');
  same((await b.call('genomes.sniff', { name: 'a.gtf', head: '#!genome-build GRCh38.p14\n' })).build, 'GRCh38.p14', 'genomes: sniff on the kernel');

  // ---- the token nowhere
  same(printed.filter((x) => x.includes(TOKEN)).length, 0, `the token in none of ${printed.length} console lines`);
  console.log('all checks passed');
} catch (e) {
  failed = e;
} finally {
  try {
    if (b?.kernelId) await b.shutdown();
  } catch {
    /* gone already */
  }
  await stopServer();
  if (failed) {
    console.error(scrubTok(failed.stack ?? failed));
    console.error('--- server log (token redacted), tail ---\n' + serverLog().split('\n').slice(-40).join('\n'));
  }
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
