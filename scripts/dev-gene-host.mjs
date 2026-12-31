// A local fake gene info host for the app in development (specs gene-aliases.md §12 shots; docs/contracts/gene-info.md
// "Hosted index"): synthetic data only (gene-host-fixtures.mjs), served at http://127.0.0.1:<port>/v1 as the hosted
// tables' base: index.json, <Stem>/<Stem>.meta.json, <Stem>/<Stem>.genes.tsv.gz and .aliases.tsv.gz (GET and HEAD,
// CORS open). Its state, switched at http://127.0.0.1:<port>/_mode?… (or by flags, --tables=slow --index=down):
//   tables=ok       the tables as they are
//   tables=slow     each table streamed over --slow seconds (default 8): "Counting…", the job card downloading
//   tables=fail     GET of a table answers 503 (HEAD still works): "Counted at Run · can't reach <host>"
//   tables=big      HEAD says 15 MB per table (GET serves the real one): "Counted at Run · 30 MB to download"
//   tables=big,slow both (no fetch on select; Run downloads slowly: the job card)
//   index=ok|down   index.json answers 404 when down: "Can't reach <host> · 404 Not Found"
//   hosted=all|human|toxo|none  the genomes index.json lists (human: Homo sapiens only; toxo: T. gondii and the rest)
//   /_mode?reset    back to ok / ok / all
// The mode is the host's own: reload the app (or choose another release) after switching.
//   npm run dev:gene-host [-- --port=8787 --tables=slow --slow=8]
//   npm run dev:gene-info   (this host and the Vite dev server pointed at it)
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { buildFixtures } from './gene-host-fixtures.mjs';

export const TABLE_MODES = ['ok', 'slow', 'fail', 'big'];
export const INDEX_MODES = ['ok', 'down'];
export const HOSTED_MODES = ['all', 'human', 'toxo', 'none'];
const HUMAN = 'Homo_sapiens.GRCh38';
/** the mode's table switches ("big,slow" → ['big', 'slow']; "ok" → []) */
export const tableModes = (t) => String(t).split(',').filter((x) => x && x !== 'ok');
export const BIG = 15 * 1024 * 1024;

/** `?tables=slow&index=down&slow=4` (or flags) applied to `mode`; unknown values refused. */
export function applyMode(mode, params) {
  const get = (k) => (params instanceof URLSearchParams ? params.get(k) : (params[k] ?? null));
  if (params instanceof URLSearchParams ? params.has('reset') : params.reset) Object.assign(mode, { tables: 'ok', index: 'ok', hosted: 'all' });
  const t = get('tables');
  const i = get('index');
  const h = get('hosted');
  const slow = get('slow');
  if (t != null && (!t || !t.split(',').every((x) => TABLE_MODES.includes(x)))) throw new Error(`tables must be one of ${TABLE_MODES.join(', ')} (or several, comma-separated)`);
  if (i != null && !INDEX_MODES.includes(i)) throw new Error(`index must be one of ${INDEX_MODES.join(', ')}`);
  if (h != null && !HOSTED_MODES.includes(h)) throw new Error(`hosted must be one of ${HOSTED_MODES.join(', ')}`);
  if (slow != null && !(Number(slow) > 0)) throw new Error('slow must be seconds above 0');
  if (t != null) mode.tables = tableModes(t).join(',') || 'ok';
  if (i != null) mode.index = i;
  if (h != null) mode.hosted = h;
  if (slow != null) mode.slow = Number(slow);
  return mode;
}

/** The host: `{ server, url (the base, …/v1), mode, hits, close() }`. */
export async function startGeneHost({ port = 8787, human = true, mode: initial = {} } = {}) {
  const fx = buildFixtures({ human });
  const mode = applyMode({ tables: 'ok', index: 'ok', hosted: 'all', slow: 8 }, initial);
  const has = (m) => tableModes(mode.tables).includes(m);
  const listed = () => ({
    genomes: fx.index.genomes.filter((g) => (mode.hosted === 'all' ? true : mode.hosted === 'human' ? g.genome === HUMAN : mode.hosted === 'toxo' ? g.genome !== HUMAN : false)),
  });
  const hits = { index: 0, meta: 0, head: 0, get: 0 };
  const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-length' };
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://localhost');
    const send = (code, headers = {}, body) => {
      res.writeHead(code, { ...cors, ...headers });
      res.end(body);
    };
    if (req.method === 'OPTIONS') return send(204, { 'access-control-allow-methods': 'GET, HEAD', 'access-control-allow-headers': '*' });
    if (u.pathname === '/_mode') {
      try {
        applyMode(mode, u.searchParams);
      } catch (e) {
        return send(400, { 'content-type': 'text/plain' }, String(e.message));
      }
      return send(200, { 'content-type': 'application/json' }, JSON.stringify(mode));
    }
    if (u.pathname === '/v1/index.json') {
      hits.index++;
      if (mode.index === 'down') return send(404, { 'content-type': 'text/plain' }, 'Not Found');
      return send(200, { 'content-type': 'application/json' }, JSON.stringify(listed()));
    }
    const mm = /^\/v1\/([^/]+)\/\1\.meta\.json$/.exec(u.pathname);
    if (mm && fx.metas[mm[1]]) {
      hits.meta++;
      return send(200, { 'content-type': 'application/json' }, JSON.stringify(fx.metas[mm[1]]));
    }
    const m = /^\/v1\/([^/]+)\/(\1\.(?:genes|aliases)\.tsv\.gz)$/.exec(u.pathname);
    const body = m ? fx.files.get(m[2]) : null;
    if (!body) return send(404, { 'content-type': 'text/plain' }, 'Not Found');
    if (req.method === 'HEAD') {
      hits.head++;
      return send(200, { 'content-type': 'application/gzip', 'content-length': String(has('big') ? BIG : body.length) });
    }
    hits.get++;
    if (has('fail')) return send(503, { 'content-type': 'text/plain' }, 'Service Unavailable');
    res.writeHead(200, { ...cors, 'content-type': 'application/gzip', 'content-length': String(body.length) });
    if (!has('slow')) return void res.end(body);
    // slow: 10 parts over `slow` seconds
    const parts = 10;
    const step = Math.ceil(body.length / parts);
    let k = 0;
    const tick = setInterval(() => {
      const piece = body.subarray(k * step, (k + 1) * step);
      k++;
      if (k >= parts || !piece.length) {
        clearInterval(tick);
        res.end(piece);
      } else res.write(piece);
    }, (mode.slow * 1000) / parts);
    req.on('close', () => clearInterval(tick));
  });
  await new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', ok);
  });
  const url = `http://127.0.0.1:${server.address().port}/v1`;
  return { server, url, mode, hits, fx, close: () => new Promise((ok) => server.close(ok)) };
}

/** `--port=8787 --tables=slow` → { port: '8787', tables: 'slow' } */
export function parseFlags(argv) {
  const out = {};
  for (const a of argv) {
    const m = /^--([a-z]+)(?:=(.*))?$/.exec(a);
    if (m) out[m[1]] = m[2] ?? '1';
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const f = parseFlags(process.argv.slice(2));
  const port = Number(f.port ?? process.env.GENE_HOST_PORT ?? 8787);
  const { port: _p, ...mode } = f;
  const host = await startGeneHost({ port, mode });
  const origin = host.url.replace(/\/v1$/, '');
  console.log(`fake gene info host (synthetic data): ${host.url}`);
  console.log(`  mode now ${JSON.stringify(host.mode)} · switch at ${origin}/_mode?tables=ok|slow|fail|big&index=ok|down&hosted=all|human|toxo|none (or ?reset)`);
  console.log(`  the app: VITE_SCLAB_GENE_INFO_URL=${host.url} npm run dev   (or npm run dev:gene-info)`);
}
