// The example datasets of a built deploy, end to end without a browser: dist/ served over http by a static server in
// this process, then
//   1. demo/demo.json read by the app's loader (src/lib/examples.ts) under the served base;
//   2. each example's file fetched from its URL (exampleUrl): the bytes and sha256 demo.json gives;
//   3. the browser's path: the bytes written into Pyodide's file system as the worker's dataset.stage does, then the
//      RPC layer's dataset.inspect / dataset.open (the size demo.json gives; pbmc3k: 2,700 × 32,738), dataset.example
//      (the summary's mark, the Data reference first in citations.list);
//   4. a Jupyter kernel's path: .venv-kernel's Python downloads the URL with sclab_web.kernel's dataset.fetch_url (what
//      the kernel does for a URL source) and opens it with the same shape.
// Build dist/ first (SCLAB_DEMO_UNAPPROVED=1 node scripts/deploy-pages.mjs --dry-run: examples not yet approved too).
//
//   node scripts/smoke-demo.mjs [dist]
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { rpcReply } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(process.argv[2] ?? join(root, 'dist'));
if (!existsSync(join(dist, 'index.html'))) throw new Error(`no build in ${dist} (node scripts/deploy-pages.mjs --dry-run)`);
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);
const check = (cond, what) => {
  if (!cond) throw new Error(`FAILED: ${what}`);
  console.log(`ok ${what}`);
};

// ---------------------------------------------------------------- a static server for dist/
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.wasm': 'application/wasm' };
const served = [];
const server = createServer((req, res) => {
  const path = normalize(join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!path.startsWith(dist + sep) || !existsSync(path) || !statSync(path).isFile()) {
    res.writeHead(404).end('Not found');
    return;
  }
  served.push(path.slice(dist.length + 1));
  res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream', 'Content-Length': statSync(path).size });
  createReadStream(path).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/index.html`;
lap(`serving ${dist} at ${base}`);

try {
  // ---------------------------------------------------------------- 1. demo.json through the app's loader
  const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'smoke-demo-'));
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    publicDir: false,
    build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/examples.entry.ts'), formats: ['es'], fileName: 'examples' } },
  });
  const { loadExamples, exampleUrl } = await import(pathToFileURL(join(out, 'examples.js')).href);
  rmSync(out, { recursive: true, force: true });
  const list = await loadExamples({ base });
  check(list.length > 0 && served.includes(join('demo', 'demo.json')), `demo/demo.json served and read: ${list.map((e) => e.id).join(', ')}`);

  // ---------------------------------------------------------------- 2. each file from its URL
  const files = [];
  for (const e of list) {
    const url = exampleUrl(e, base);
    const res = await fetch(url);
    check(res.ok, `${e.id}: ${url} served (${res.status})`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    check(bytes.length === e.bytes, `${e.id}: ${bytes.length} bytes, as demo.json says`);
    check(createHash('sha256').update(bytes).digest('hex') === e.sha256, `${e.id}: sha256 as demo.json says`);
    files.push({ e, url, bytes });
  }

  // ---------------------------------------------------------------- 3. the browser's path: Pyodide in Node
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
    const r = JSON.parse(await rpcReply(py, method, params));
    if (!r.ok) throw new Error(`${method}: ${r.error.type}: ${r.error.message}`);
    return r.result;
  };
  await call('packages.offer', { optional: manifest.optional ?? {} });
  const mark = (e) => ({ id: e.id, name: e.name, source: e.source, source_url: e.source_url, license: e.license, license_url: e.license_url, citation: e.citation });
  for (const { e, bytes } of files) {
    // as worker.ts stageDataset: the fetched bytes into /data/<name>
    py.FS.mkdirTree('/data');
    const path = `/data/${e.file}`;
    py.FS.writeFile(path, bytes);
    const info = await call('dataset.inspect', { path });
    check(info.format === 'h5ad', `${e.id}: inspect · ${info.format_label}`);
    const s = await call('dataset.open', { path, name: e.file, max_barcodes: null });
    lap(`${e.id}: opened in Pyodide`);
    check(s.n_obs === e.cells && s.n_vars === e.genes, `${e.id} (Pyodide): ${s.n_obs} × ${s.n_vars}, as demo.json says`);
    if (e.id === 'pbmc3k') check(s.n_obs === 2700 && s.n_vars === 32738, 'pbmc3k (Pyodide): 2700 × 32738');
    await call('dataset.example', mark(e));
    const again = await call('dataset.summary');
    check(again.example?.id === e.id, `${e.id} (Pyodide): marked as the example`);
    const cites = await call('citations.list');
    check(cites.entries[0]?.key === `data-${e.id}` && cites.entries[0].text === e.citation, `${e.id} (Pyodide): its Data reference first in Citations`);
    await call('dataset.close');
  }

  // ---------------------------------------------------------------- 4. a Jupyter kernel's path: it downloads the URL
  const kpy = join(root, '.venv-kernel/bin/python');
  if (!existsSync(kpy)) console.log('skip the kernel path: no .venv-kernel');
  else {
    const work = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'smoke-demo-kernel-'));
    const code = `
import json, os, sys
from sclab_web import kernel, rpc
kernel._ROOT[0] = sys.argv[1]
def call(m, **p):
    r = json.loads(rpc.dispatch_sync(m, json.dumps(p)))
    if not r["ok"]:
        raise SystemExit(f"{m}: {r['error']['type']}: {r['error']['message']}")
    return r["result"]
out = []
for url, name in json.loads(sys.argv[2]):
    st = call("dataset.fetch_url", url=url, name=name, trusted=True)  # as the app: the user picked it
    s = call("dataset.open", path=os.path.join(kernel._root(), st["path"]), name=st["name"])
    out.append({"name": name, "bytes": st["bytes"], "shape": [s["n_obs"], s["n_vars"]]})
    call("dataset.close")
print(json.dumps(out))
`;
    try {
      const env = { ...process.env, PYTHONPATH: join(root, 'src/py'), NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
      const args = JSON.stringify(files.map(({ e, url }) => [url, e.file]));
      // async: this process serves the files the child downloads
      const got = await new Promise((ok, fail) => {
        const p = spawn(kpy, ['-W', 'ignore', '-c', code, work, args], { env, stdio: ['ignore', 'pipe', 'inherit'] });
        let text = '';
        p.stdout.on('data', (d) => (text += d));
        p.on('close', (c) => (c === 0 ? ok(JSON.parse(text.trim().split('\n').pop())) : fail(new Error(`kernel path: exit ${c}`))));
      });
      for (const g of got) {
        const e = files.find((f) => f.e.file === g.name).e;
        check(g.bytes === e.bytes && g.shape[0] === e.cells && g.shape[1] === e.genes, `${e.id} (kernel): downloaded ${g.bytes} bytes, ${g.shape[0]} × ${g.shape[1]}`);
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
  console.log(`smoke-demo: ${files.length} example(s) served and opened`);
} finally {
  server.close();
}
process.exit(0);
