// A built viewer deploy (deploy-pages --viewer) end to end without a browser: dist/ served over http by a static server
// in this process, then
//   1. viewer.json read by the app's loader (src/lib/viewer/config.ts) under the served base, valid;
//   2. each local dataset fetched from its address (datasetUrl): the sha256 viewer.json lists; _headers' frame-ancestors;
//   3. the browser's path: the bytes written into Pyodide's file system as the worker's dataset.stage does, then the
//      calls the viewer makes (each in its list, viewer/mode.ts): dataset.inspect, dataset.open with the origin the
//      viewer sends (its code_url, else its address), the shape viewer.json gives, session.code reading that address.
//
//   node scripts/smoke-viewer.mjs [dist]
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runnerImport } from 'vite';
import { rpcReply } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(process.argv[2] ?? join(root, 'dist'));
if (!existsSync(join(dist, 'viewer.json'))) throw new Error(`no viewer build in ${dist} (deploy-pages --viewer <dir> --branch <name> --dry-run)`);
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);
const check = (cond, what) => {
  if (!cond) throw new Error(`FAILED: ${what}`);
  console.log(`ok ${what}`);
};

const { loadViewerConfig, datasetUrl } = await import(pathToFileURL(join(root, 'src/lib/viewer/config.ts')).href);
// through Vite: mode.ts imports app modules by specifiers without an extension, which node alone doesn't resolve
const { VIEWER_CALLS } = (await runnerImport(join(root, 'src/lib/viewer/mode.ts'), { configFile: false, logLevel: 'error' })).module;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.wasm': 'application/wasm' };
const server = createServer((req, res) => {
  const path = normalize(join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!path.startsWith(dist + sep) || !existsSync(path) || !statSync(path).isFile()) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Content-Length': statSync(path).size });
  createReadStream(path).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;
lap(`serving ${dist} at ${base}`);

try {
  // 1. viewer.json through the app's loader
  const parsed = await loadViewerConfig(base);
  check(parsed?.ok === true, `viewer.json served and valid: ${parsed?.ok ? parsed.config.datasets.map((d) => d.id).join(', ') : parsed?.error}`);
  const config = parsed.config;
  const headers = readFileSync(join(dist, '_headers'), 'utf8');
  check(headers.includes(`frame-ancestors 'self'${config.embed_allow.map((o) => ` ${o}`).join('')}`), `_headers: frame-ancestors 'self' and embed_allow`);

  // 2. each local dataset from its address
  const files = [];
  for (const d of config.datasets.filter((x) => x.file)) {
    const url = datasetUrl(d, base);
    const res = await fetch(url);
    check(res.ok, `${d.id}: ${url} served (${res.status})`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    check(createHash('sha256').update(bytes).digest('hex') === d.sha256, `${d.id}: sha256 as viewer.json lists`);
    files.push({ d, url, bytes });
  }

  // 3. the browser's path: Pyodide in Node, the viewer's calls
  const bundle = join(root, 'public/pyodide') + '/';
  const manifest = JSON.parse(readFileSync(bundle + 'manifest.json', 'utf8'));
  const { loadPyodide } = await import(pathToFileURL(bundle + 'pyodide.mjs').href);
  const lock = JSON.parse(readFileSync(bundle + 'sclab-lock.json', 'utf8'));
  const py = await loadPyodide({ indexURL: bundle, lockFileContents: lock, packageBaseUrl: bundle });
  await py.loadPackage(manifest.packages, { messageCallback: () => {} });
  const dir = '/home/pyodide/sclab_web';
  py.FS.mkdirTree(dir);
  const pydir = join(root, 'src/py/sclab_web');
  for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
  await py.runPythonAsync('import sclab, sclab_web');
  lap('Pyodide ready');
  const call = async (method, params = {}) => {
    if (!VIEWER_CALLS.has(method)) throw new Error(`${method} is not a viewer call`);
    const r = JSON.parse(await rpcReply(py, method, params));
    if (!r.ok) throw new Error(`${method}: ${r.error.type}: ${r.error.message}`);
    return r.result;
  };
  for (const { d, url, bytes } of files) {
    py.FS.mkdirTree('/data');
    const path = `/data/${d.file}`;
    py.FS.writeFile(path, bytes);
    const info = await call('dataset.inspect', { path });
    check(info.format === 'h5ad', `${d.id}: inspect · ${info.format_label}`);
    const source = d.code_url ?? url;
    const s = await call('dataset.open', { path, name: d.file, max_barcodes: null, origin: { source, max_barcodes: null } });
    lap(`${d.id}: opened in Pyodide`);
    check(s.n_obs === d.cells && s.n_vars === d.genes, `${d.id}: ${s.n_obs} × ${s.n_vars}, as viewer.json says`);
    const { code } = await call('session.code');
    check(code.includes(JSON.stringify(source)) || code.includes(`'${source}'`), `${d.id}: the Code reads ${source}`);
    const again = await call('dataset.summary');
    check(again.n_obs === d.cells && Array.isArray((await call('citations.list')).entries), `${d.id}: the summary and Citations read`);
  }
  lap('done');
} finally {
  server.close();
}
process.exit(0);
