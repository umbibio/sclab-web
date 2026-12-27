// A small static server for Zarr fixtures (scripts/gen-zarr-fixtures.py), with what a data host may or may not do:
// Range requests (206, suffix ranges), CORS, and throttling. For the reader's tests, the measurements and the embed's
// dev server. Never for real data.
//
//   import { serveFixtures } from './zarr-fixture-server.mjs';
//   const srv = await serveFixtures(dir, { cors: 'all', ranges: true, latencyMs: 0, bytesPerSec: 0 });
//   srv.url (http://127.0.0.1:<port>), srv.log ([method, path, range, status, bytes]), srv.set({...}), srv.close()
//
//   node scripts/zarr-fixture-server.mjs [DIR] [--port 8077]     serve DIR (default /tmp/claude-1001/zarr-fixtures)
//
// Options (srv.set changes them between requests):
//   cors       'all': Access-Control-Allow-Origin * and a preflight that allows Range; 'simple': ACAO * on answers,
//              but a preflight that allows no headers (suffix ranges fail); 'none': no CORS headers
//   ranges     true: 206 for Range requests; false: ignore Range (200 with the whole file)
//   chunked    true: no Content-Length (chunked transfer)
//   latencyMs  delay before each answer; bytesPerSec: the bodies share one link of this speed (0: off)
//   status     a fixed status for every GET (e.g. 503), 0: off
//   hang       true: never answer (timeouts)
import { execFileSync } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The small fixtures in `dir`, made with the repo's .venv-kernel Python when missing (or when the generator is newer). */
export function ensureFixtures(repo, dir) {
  const marker = join(dir, 'not-anndata.zarr', 'zarr.json');
  const gen = join(repo, 'scripts/gen-zarr-fixtures.py');
  if (existsSync(marker) && statSync(marker).mtimeMs >= statSync(gen).mtimeMs) return;
  const py = join(repo, '.venv-kernel/bin/python');
  if (!existsSync(py)) {
    console.error(`no fixtures in ${dir} and no ${py}: run npm run kernel:env, then python -I scripts/gen-zarr-fixtures.py --small-only`);
    process.exit(1);
  }
  console.log(`making the small Zarr fixtures in ${dir}`);
  execFileSync(py, ['-I', gen, '--small-only', '--out', dir], { stdio: ['ignore', 'ignore', 'inherit'] });
}

export async function serveFixtures(dir, opts = {}) {
  const root = resolve(dir);
  const o = { cors: 'all', ranges: true, chunked: false, latencyMs: 0, bytesPerSec: 0, status: 0, hang: false, ...opts };
  const log = [];
  let link = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const path = decodeURIComponent(url.pathname);
    const entry = { method: req.method, path, range: req.headers.range ?? '', status: 0, bytes: 0, headers: { ...req.headers } };
    log.push(entry);
    const cors = {};
    if (o.cors !== 'none') Object.assign(cors, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Length, Content-Range' });
    if (req.method === 'OPTIONS') {
      entry.status = 204;
      res.writeHead(204, o.cors === 'all' ? { ...cors, 'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Max-Age': '600' } : cors);
      return res.end();
    }
    if (o.hang) return; // never answers
    if (o.latencyMs) await sleep(o.latencyMs);
    if (o.status) {
      entry.status = o.status;
      res.writeHead(o.status, cors);
      return res.end();
    }
    const file = normalize(join(root, path));
    if (!file.startsWith(root) || !existsSync(file) || !statSync(file).isFile()) {
      entry.status = 404;
      res.writeHead(404, cors);
      return res.end();
    }
    const size = statSync(file).size;
    let start = 0;
    let end = size - 1;
    let status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (m && o.ranges) {
      if (m[1] === '') start = Math.max(0, size - Number(m[2]));
      else {
        start = Number(m[1]);
        end = m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2]));
      }
      if (start > end || start >= size) {
        entry.status = 416;
        res.writeHead(416, { ...cors, 'Content-Range': `bytes */${size}` });
        return res.end();
      }
      status = 206;
    }
    const n = end - start + 1;
    const headers = { ...cors, 'Content-Type': 'application/octet-stream', 'Accept-Ranges': o.ranges ? 'bytes' : 'none' };
    if (!o.chunked) headers['Content-Length'] = String(req.method === 'HEAD' && status === 200 ? size : n);
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    entry.status = status;
    res.writeHead(status, headers);
    if (req.method === 'HEAD') return res.end();
    entry.bytes = n;
    const stream = createReadStream(file, { start, end, highWaterMark: 64 * 1024 });
    if (!o.bytesPerSec) return stream.pipe(res);
    // one shared link: every connection's bytes queue on the same bandwidth
    for await (const chunk of stream) {
      const now = Date.now();
      link = Math.max(link, now) + (chunk.length / o.bytesPerSec) * 1000;
      await sleep(link - now);
      res.write(chunk);
    }
    res.end();
  });
  await new Promise((r) => server.listen(opts.port ?? 0, '127.0.0.1', r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    log,
    set: (x) => Object.assign(o, x),
    close: () =>
      new Promise((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const pi = args.indexOf('--port');
  const port = pi >= 0 ? Number(args[pi + 1]) : 8077;
  const dir = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--port') ?? '/tmp/claude-1001/zarr-fixtures';
  const srv = await serveFixtures(dir, { port });
  console.log(`serving ${dir} at ${srv.url} (CORS, Range)`);
}
