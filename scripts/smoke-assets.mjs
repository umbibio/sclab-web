// Smoke of a build whose Pyodide engine and package files come from another address (docs/contracts/runtime-assets.md):
// the app is built with VITE_SCLAB_ENGINE_URL and VITE_SCLAB_PACKAGES_URL naming one local server, and served by
// another (two origins). The asset server holds what scripts/engine-files.mjs lists, with CORS headers. Then the built
// worker chunk runs as in the browser (scripts/smoke-assets-worker.mjs): boot (download progress counted, runtime
// cache filled), open a synthetic dataset, run QC, install scrublet. Needs the bundle (npm run build:pyodide).
//
//   node scripts/smoke-assets.mjs [data.h5ad]   (default $TMPDIR/synthetic_3k.h5ad, scripts/gen-synthetic.py)
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { engineFiles } from './engine-files.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bundle = join(root, 'public/pyodide');
const data = process.argv[2] ?? join(process.env.TMPDIR ?? tmpdir(), 'synthetic_3k.h5ad');
if (!existsSync(data)) throw new Error(`no ${data}: run scripts/gen-synthetic.py`);
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);
let bad = 0;
const expect = (what, ok, detail = '') => {
  if (!ok) bad++;
  console.log(`${ok ? 'ok' : 'FAILED'} · ${what}${detail ? ` · ${detail}` : ''}`);
};

// ---------------------------------------------------------------- the two servers
const TYPES = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.zip': 'application/zip', '.whl': 'application/zip', '.html': 'text/html', '.css': 'text/css' };
/** Serve what `find(path)` names; returns { url, log: [paths served] }. */
async function serve(find, headers = {}) {
  const log = [];
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = find(path);
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      log.push(`404 ${path}`);
      return void res.writeHead(404, headers).end();
    }
    log.push(path);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Content-Length': statSync(file).size, ...headers });
    createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/`, log, server };
}

const list = engineFiles(bundle);
const version = list.pyodide;
const held = new Map(list.files.map((f) => [f.group === 'core' ? `/pyodide/${version}/${f.name}` : `/packages/${f.name}`, f]));
const assets = await serve((path) => (held.has(path) ? join(bundle, held.get(path).name) : null), {
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
});
const engine = `${assets.url}pyodide/${version}/`;
const packages = `${assets.url}packages/`;

// ---------------------------------------------------------------- the build
const dist = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'smoke-assets-'));
execFileSync('npx', ['vite', 'build', '--base', './', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, VITE_SCLAB_ENGINE_URL: engine, VITE_SCLAB_PACKAGES_URL: packages },
});
const left = readdirSync(join(dist, 'pyodide')).sort();
expect('the build keeps only the JSON files under pyodide/', left.join() === 'manifest.json,sclab-lock.json', left.join(', '));
lap('built');

const app = await serve((path) => {
  const file = join(dist, path);
  return file.startsWith(dist + sep) ? file : null;
});

// ---------------------------------------------------------------- the worker
const chunks = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'));
const workerUrl = `${app.url}assets/${chunks.find((f) => /^worker-/.test(f))}`;
// the modules the worker may import, fetched as a browser would: the build's chunks and the engine's two .mjs (CORS)
const modules = {};
for (const url of [...chunks.map((f) => `${app.url}assets/${f}`), `${engine}pyodide.mjs`, `${engine}pyodide.asm.mjs`]) {
  const res = await fetch(url);
  if (url.startsWith(assets.url) && res.headers.get('access-control-allow-origin') !== '*') throw new Error(`no CORS header: ${url}`);
  modules[url] = await res.text();
}
assets.log.length = 0;
app.log.length = 0;

const worker = new Worker(new URL('./smoke-assets-worker.mjs', import.meta.url), { workerData: { workerUrl, modules } });
const events = [];
const imported = [];
const waiting = [];
worker.on('message', (m) => {
  if (m.shim === 'import') return void imported.push(m.url);
  if (m.kind === 'event') return void events.push(m.event);
  for (const w of [...waiting]) {
    if (!w.match(m)) continue;
    waiting.splice(waiting.indexOf(w), 1);
    w.resolve(m);
  }
});
const next = (match) => new Promise((resolve, reject) => waiting.push({ match, resolve, reject }));
worker.on('error', (e) => waiting.splice(0).forEach((w) => w.reject(e)));
worker.on('exit', (code) => waiting.splice(0).forEach((w) => w.reject(new Error(`worker exited (${code})`))));
let id = 0;
const call = async (method, params = {}) => {
  const mine = ++id;
  const reply = next((m) => m.kind === 'response' && m.id === mine);
  worker.postMessage({ kind: 'request', id: mine, method, params });
  const r = await reply;
  if (!r.ok) throw new Error(`${method}: ${r.error.type}: ${r.error.message}\n${r.error.traceback ?? ''}`);
  return r.result;
};

await next((m) => m.shim === 'ready');
const booting = next((m) => m.kind === 'booted' || m.kind === 'boot-failed');
worker.postMessage({ kind: 'boot', base: `${app.url}pyodide/` });
const booted = await booting;
if (booted.kind !== 'booted') throw new Error(`boot failed: ${booted.error.message}`);
lap(`booted · sclab ${booted.env.sclab ?? list.sclab}`);

const sizes = (paths) => paths.reduce((s, p) => s + (held.get(p)?.bytes ?? 0), 0);
const served = [...assets.log];
expect('engine imported from the engine address', imported.includes(`${engine}pyodide.mjs`) && imported.includes(`${engine}pyodide.asm.mjs`));
expect('wasm and stdlib from the engine address', ['pyodide.asm.wasm', 'python_stdlib.zip'].every((f) => served.includes(`/pyodide/${version}/${f}`)));
expect('wheels from the packages address', served.some((p) => p.startsWith('/packages/numpy-')) && served.some((p) => p.startsWith('/packages/sclab-')), `${served.filter((p) => p.startsWith('/packages/')).length} wheels`);
expect('no 404', !assets.log.concat(app.log).some((p) => p.startsWith('404')), assets.log.concat(app.log).filter((p) => p.startsWith('404')).join(', '));
const fromApp = app.log.filter((p) => p.startsWith('/pyodide/')).sort();
expect('manifest and lock from the build', fromApp.join() === '/pyodide/manifest.json,/pyodide/sclab-lock.json', fromApp.join(', '));
const downloaded = events.filter((e) => e.type === 'boot' && e.phase === 'download');
const got = downloaded.find((e) => e.status === 'ok');
expect('boot progress counts the other origin', got?.done === sizes(served) && downloaded.some((e) => e.status === 'running' && e.done > 0), `${got?.done} of ${sizes(served)} B, total ${downloaded[0]?.total}`);

// ---------------------------------------------------------------- one step, one optional feature
const opened = await call('dataset.open', { source: { kind: 'file', file: new File([readFileSync(data)], basename(data)) } });
lap(`opened ${opened.n_obs} x ${opened.n_vars}`);
const qc = await call('step.run', { step: 'qc', params: {} });
expect('QC ran', qc.summary.history.at(-1)?.step === 'QC', `${qc.summary.n_obs} x ${qc.summary.n_vars}`);
lap('QC');
assets.log.length = 0;
events.length = 0;
await call('packages.install', { feature: 'scrublet' });
const info = await call('packages.list');
expect('scrublet installed', info.features.find((f) => f.feature === 'scrublet')?.installed === true);
expect('its wheels from the packages address', assets.log.some((p) => p.startsWith('/packages/scrublet-')) && assets.log.every((p) => p.startsWith('/packages/')), assets.log.map((p) => p.replace(/^\/packages\/|-.*/g, '')).join(', '));
const progress = events.filter((e) => e.type === 'progress').at(-1);
expect('install progress counts the other origin', progress?.done === sizes(assets.log), `${progress?.done} of ${sizes(assets.log)} B`);
lap('scrublet');

const keys = next((m) => m.shim === 'cache');
worker.postMessage({ shim: 'cache' });
const cached = (await keys).keys;
const want = ['pyodide.asm.wasm', 'python_stdlib.zip', 'scrublet-'];
expect('runtime cache holds the files of both addresses', want.every((w) => cached.some((k) => k.startsWith(w) && k.includes('@sha256-'))), `${cached.length} entries`);

worker.removeAllListeners('exit');
await worker.terminate();
assets.server.close();
app.server.close();
rmSync(dist, { recursive: true, force: true });
console.log(bad ? `${bad} FAILED` : 'smoke-assets: all ok');
process.exit(bad ? 1 : 0);
