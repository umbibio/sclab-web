// Measurements for 3D embeddings in the embed (SPEC.md §2.11: "if draw time at 1M cells needs a lower cap for 3D, the
// dev measures and brings it back"), on the synthetic store size-<n>-3d (scripts/gen-zarr-fixtures.py --size3d n):
//   1. the read: three components of X_umap3d and the color column through the reader and the view's budget (bytes,
//      requests, time per link profile, as scripts/measure-embed.mjs);
//   2. the drawing, in a headless Chromium (Playwright's headless shell, driven over the DevTools protocol; no
//      interaction, no screenshots): the app's Scatter3D renderer on those arrays: encode and style, points set, the
//      first frame, turning frames, a recolor by a gene, the hover pick (scripts/measure-embed-3d.entry.ts).
// Without a GPU the browser draws with SwiftShader (on the CPU): an upper bound of what a GPU takes.
//
//   node scripts/measure-embed-3d.mjs [FIXTURES_DIR] [--cells 1000000] [--profiles local,fast,4g] [--browser PATH]
import { mkdtempSync, writeFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { corsFetch } from './cors-fetch.mjs';
import { serveFixtures } from './zarr-fixture-server.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: args, positionals } = parseArgs({ allowPositionals: true, options: { cells: { type: 'string', default: '1000000' }, profiles: { type: 'string', default: 'local,fast,4g' }, browser: { type: 'string' } } });
const FIX = resolve(positionals[0] ?? '/tmp/claude-1001/zarr-fixtures');
const name = `size-${args.cells}-3d`;
if (!existsSync(join(FIX, `${name}.zarr`))) {
  console.log(`no ${name}.zarr in ${FIX}: .venv-kernel/bin/python -I scripts/gen-zarr-fixtures.py --sizes-only --sizes '' --size3d ${args.cells}`);
  process.exit(1);
}
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'measure-3d-'));

// ---- 1. the read
await build({ configFile: false, root, logLevel: 'warn', publicDir: false, build: { outDir: join(tmp, 'm'), emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/measure-embed.entry.ts'), formats: ['es'], fileName: 'm' } } });
const M = await import(pathToFileURL(join(tmp, 'm', 'm.js')).href);
const PROFILES = { local: [0, 0], fast: [6_250_000, 20], '4g': [1_500_000, 60], slow: [200_000, 150] };
const srv = await serveFixtures(FIX);
const H = 'https://data.example.org';
let arrays = null;
console.log(`\n${name}: three components of X_umap3d and cell_type (a view of its own)`);
console.log('profile | time | view bytes | requests');
for (const prof of args.profiles.split(',')) {
  const [bps, lat] = PROFILES[prof];
  srv.set({ bytesPerSec: bps, latencyMs: lat });
  const r = await M.open(`${H}/${name}.zarr`, { fetch: corsFetch({ server: srv.url }) });
  const d = r.dataset;
  d.newView();
  const t0 = performance.now();
  const [e, ct] = await Promise.all([d.embedding('X_umap3d', [0, 1, 2]), d.column('cell_type')]);
  const t = performance.now() - t0;
  const v = d.viewStats();
  console.log(`${prof} | ${Math.round(t)} ms | ${(v.bytes / 1e6).toFixed(1)} MB | ${v.requests}`);
  if (!arrays) {
    d.newView();
    const j = await d.findGene('gene1');
    arrays = { e, ct, gene: await d.gene(j, null) };
  }
}
srv.set({ bytesPerSec: 0, latencyMs: 0 });
await srv.close();

// ---- 2. the drawing, in a browser
const page = join(tmp, 'page');
await build({ configFile: false, root, logLevel: 'warn', publicDir: false, build: { outDir: page, emptyOutDir: true, minify: true, lib: { entry: join(root, 'scripts/measure-embed-3d.entry.ts'), formats: ['iife'], name: 'm3d', fileName: () => 'm3d.js' } } });
writeFileSync(join(page, 'index.html'), '<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="m3d.js"></script>');
const raw = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
writeFileSync(join(page, 'x.f32'), raw(arrays.e.x));
writeFileSync(join(page, 'y.f32'), raw(arrays.e.y));
writeFileSync(join(page, 'z.f32'), raw(arrays.e.z));
writeFileSync(join(page, 'codes.i32'), raw(arrays.ct.codes));
writeFileSync(join(page, 'gene.f32'), raw(arrays.gene));
writeFileSync(join(page, 'cats.json'), JSON.stringify(arrays.ct.categories));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
const http = createServer((req, res) => {
  const f = join(page, new URL(req.url, 'http://x').pathname.replace(/^\/+/, '') || 'index.html');
  if (!f.startsWith(page) || !existsSync(f)) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f));
});
await new Promise((r) => http.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${http.address().port}/`;

function findBrowser() {
  if (args.browser) return args.browser;
  const base = join(homedir(), '.cache/ms-playwright');
  for (const d of existsSync(base) ? readdirSync(base).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse() : []) {
    const p = join(base, d, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
    if (existsSync(p)) return p;
  }
  throw new Error('no headless Chromium: pass --browser');
}
const chrome = spawn(findBrowser(), ['--headless', '--no-sandbox', '--enable-unsafe-swiftshader', '--remote-debugging-port=0', `--user-data-dir=${join(tmp, 'profile')}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((res, rej) => {
  let err = '';
  chrome.stderr.on('data', (b) => {
    err += b;
    const m = /DevTools listening on (ws:\S+)/.exec(err);
    if (m) res(m[1]);
  });
  chrome.on('exit', () => rej(new Error(`the browser exited: ${err.slice(-500)}`)));
});
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
const cdp = (method, params = {}, sessionId) =>
  new Promise((res, rej) => {
    const i = ++id;
    pending.set(i, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)));
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
try {
  const { targetId } = await cdp('Target.createTarget', { url });
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  await cdp('Runtime.enable', {}, sessionId);
  for (let i = 0; i < 100; i++) {
    const r = await cdp('Runtime.evaluate', { expression: 'typeof window.measure', returnByValue: true }, sessionId);
    if (r.result.value === 'function') break;
    await new Promise((r2) => setTimeout(r2, 100));
  }
  const r = await cdp('Runtime.evaluate', { expression: 'window.measure()', awaitPromise: true, returnByValue: true, timeout: 600000 }, sessionId);
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  const res = r.result.value;
  console.log(`\n${res.n.toLocaleString('en-US')} cells drawn by the app's Scatter3D (${res.rows[0].renderer})`);
  const keys = ['cells', 'frame', 'encodeMs', 'styleMs', 'setPointsMs', 'setColorsMs', 'firstFrameMs', 'turnMedianMs', 'turnP95Ms', 'turnFps', 'geneRecolorMs', 'geneFrameMs', 'pickMs'];
  console.log(keys.join(' | '));
  for (const row of res.rows) console.log(keys.map((k) => row[k]).join(' | '));
} finally {
  ws.close();
  chrome.kill();
  http.close();
}
