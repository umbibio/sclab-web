// The example datasets' deploy plumbing, on a synthetic 10x tarball made here (never the real data):
// scripts/build-demo.mjs (cache, sha256 check, download, .h5ad + demo.json, same bytes on a rerun) and
// scripts/data-guard.mjs (only demo.json's files, by path and sha256; every other data-like file refused).
// Needs .venv-kernel (anndata) and curl; the download checks use a local HTTP server.
//
//   node scripts/test-demo.mjs
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { dataGuard } from './data-guard.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'demo-test-'));
let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

// a synthetic 10x v1 folder (5 cells x 4 genes, one repeated symbol) as a tarball
const src = join(tmp, 'src/filtered_gene_bc_matrices/hg19');
mkdirSync(src, { recursive: true });
writeFileSync(join(src, 'matrix.mtx'), '%%MatrixMarket matrix coordinate integer general\n%\n4 5 6\n1 1 3\n2 1 1\n4 2 7\n3 3 2\n1 4 1\n2 5 4\n');
writeFileSync(join(src, 'genes.tsv'), 'ENSG1\tA\nENSG2\tB\nENSG3\tA\nENSG4\tC\n');
writeFileSync(join(src, 'barcodes.tsv'), ['AAA-1', 'CCC-1', 'GGG-1', 'TTT-1', 'ACG-1'].join('\n') + '\n');
const tarball = join(tmp, 'fake_filtered_gene_bc_matrices.tar.gz');
execFileSync('tar', ['czf', tarball, '-C', join(tmp, 'src'), 'filtered_gene_bc_matrices']);
const tarSha = sha(tarball);

// a local server for the download checks
const server = createServer((req, res) => {
  if (req.url === '/fake_filtered_gene_bc_matrices.tar.gz') res.end(readFileSync(tarball));
  else res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const URL0 = `http://127.0.0.1:${server.address().port}/fake_filtered_gene_bc_matrices.tar.gz`;

const registry = (over = {}) => {
  const p = join(tmp, `registry-${n}.json`);
  const d = { id: 'fake', name: 'Fake 5', source: 'Nobody', format: '10x-mtx-tar', url: URL0, sha256: tarSha, license: 'CC BY 4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', citation: 'Synthetic.', approved: '2026-12-17', ...over };
  writeFileSync(p, JSON.stringify({ datasets: [d] }));
  return p;
};
const env = { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
const build = async (reg, cache, out) => {
  try {
    const r = await promisify(execFile)('node', [join(root, 'scripts/build-demo.mjs'), '--registry', reg, '--cache', cache, '--out', out], { env, encoding: 'utf8' });
    return { status: 0, ...r };
  } catch (e) {
    return { status: e.code ?? 1, stdout: e.stdout, stderr: e.stderr };
  }
};

try {
  // a download: into the cache, then the .h5ad and demo.json
  const cache = join(tmp, 'cache');
  const out = join(tmp, 'out');
  let r = await build(registry(), cache, out);
  eq(r.status, 0, `build-demo runs (${r.stderr})`);
  const cached = join(cache, 'fake/fake_filtered_gene_bc_matrices.tar.gz');
  eq(existsSync(cached) && sha(cached), tarSha, 'the download is cached under <cache>/<id>/');
  const h5ad = join(out, 'demo/fake.h5ad');
  const index = JSON.parse(readFileSync(join(out, 'demo/demo.json'), 'utf8'));
  eq(index, [{ id: 'fake', name: 'Fake 5', file: 'fake.h5ad', cells: 5, genes: 4, bytes: readFileSync(h5ad).length, sha256: sha(h5ad), source: 'Nobody', source_url: URL0, license: 'CC BY 4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', citation: 'Synthetic.' }], 'demo.json: the entry, its counts, size and sha256');
  const py = execFileSync(join(root, '.venv-kernel/bin/python'), ['-I', '-W', 'ignore', '-c', 'import sys, json, anndata as ad; a = ad.read_h5ad(sys.argv[1]); print(json.dumps({"obs": list(a.obs_names), "var": list(a.var_names), "ids": list(a.var["gene_ids"]), "X": a.X.toarray().tolist(), "dtype": str(a.X.dtype), "fmt": type(a.X).__name__}))', h5ad], { encoding: 'utf8' });
  const a = JSON.parse(py);
  eq(a.obs, ['AAA-1', 'CCC-1', 'GGG-1', 'TTT-1', 'ACG-1'], 'obs: the barcodes');
  eq(a.var, ['A', 'B', 'A-1', 'C'], 'var_names: gene symbols made unique');
  eq(a.ids, ['ENSG1', 'ENSG2', 'ENSG3', 'ENSG4'], 'var gene_ids');
  eq(a.X, [[3, 1, 0, 0], [0, 0, 0, 7], [0, 0, 2, 0], [1, 0, 0, 0], [0, 4, 0, 0]], 'X: the raw counts, cells x genes');
  eq([a.dtype, a.fmt], ['float32', 'csr_matrix'], 'X: CSR float32, as read_10x_mtx');
  const h5py = execFileSync(join(root, '.venv-kernel/bin/python'), ['-I', '-c', 'import sys, h5py; print(h5py.File(sys.argv[1])["X/data"].compression)', h5ad], { encoding: 'utf8' }).trim();
  eq(h5py, 'gzip', 'gzip-compressed');

  // a rerun: from the cache (the server is not asked), the same bytes
  const first = sha(h5ad);
  let hits = 0;
  server.on('request', () => hits++);
  r = await build(registry(), cache, join(tmp, 'out2'));
  eq(r.status, 0, 'a rerun builds');
  eq(hits, 0, 'a rerun uses the cache');
  eq(sha(join(tmp, 'out2/demo/fake.h5ad')), first, 'a rerun gives the same sha256');

  // a tampered cache file: refused, left in place, no demo.json
  writeFileSync(cached, Buffer.concat([readFileSync(cached), Buffer.from('x')]));
  const out3 = join(tmp, 'out3');
  r = await build(registry(), cache, out3);
  ok(r.status !== 0 && /refusing fake: cached .* has sha256 /.test(r.stderr), `a tampered cache file is refused (${r.stderr.trim()})`);
  ok(existsSync(cached), 'the tampered file is left for a look');
  ok(!existsSync(join(out3, 'demo/demo.json')), 'no demo.json after a refusal');

  // a download that doesn't match the registry: refused, nothing left in the cache
  const cache2 = join(tmp, 'cache2');
  r = await build(registry({ sha256: '0'.repeat(64) }), cache2, join(tmp, 'out4'));
  ok(r.status !== 0 && /refusing fake: download from .* has sha256 /.test(r.stderr), 'a mismatching download is refused');
  ok(!existsSync(join(cache2, 'fake/fake_filtered_gene_bc_matrices.tar.gz')) && !existsSync(join(cache2, 'fake/fake_filtered_gene_bc_matrices.tar.gz.part')), 'nothing cached from it');

  // a bad registry
  r = await build(registry({ id: '../x' }), cache, join(tmp, 'out5'));
  ok(r.status !== 0 && /bad or repeated id/.test(r.stderr), 'an id that is not a file name is refused');

  // the deploy guard, on a fake dist/
  const dist = join(tmp, 'dist');
  mkdirSync(join(dist, 'demo'), { recursive: true });
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<!doctype html>');
  writeFileSync(join(dist, 'assets/app.js'), '');
  writeFileSync(join(dist, 'demo/ok.h5ad'), 'listed');
  const list = (entries) => writeFileSync(join(dist, 'demo/demo.json'), JSON.stringify(entries));
  list([{ id: 'ok', file: 'ok.h5ad', sha256: sha(join(dist, 'demo/ok.h5ad')) }]);
  let g = dataGuard(dist);
  eq([g.allowed, g.bad], [['demo/ok.h5ad'], []], 'guard: the listed file is allowed');
  eq(g.files.length, 4, 'guard: lists every file');
  writeFileSync(join(dist, 'other.h5ad'), 'unlisted');
  writeFileSync(join(dist, 'demo/unlisted.h5ad'), 'unlisted');
  writeFileSync(join(dist, 'assets/m.mtx.gz'), 'x');
  mkdirSync(join(dist, 'x.zarr'));
  writeFileSync(join(dist, 'x.zarr/.zattrs'), '{}');
  g = dataGuard(dist);
  eq(g.allowed, ['demo/ok.h5ad'], 'guard: still only the listed file');
  eq(g.bad.sort(), ['assets/m.mtx.gz', 'demo/unlisted.h5ad', 'other.h5ad', 'x.zarr/.zattrs'], 'guard: an unlisted .h5ad (in demo/ or not) and other data refused');
  for (const f of ['other.h5ad', 'demo/unlisted.h5ad', 'assets/m.mtx.gz', 'x.zarr']) rmSync(join(dist, f), { recursive: true });
  writeFileSync(join(dist, 'demo/ok.h5ad'), 'changed');
  eq(dataGuard(dist).bad, ['demo/ok.h5ad'], 'guard: a listed path with another sha256 is refused');
  writeFileSync(join(dist, 'ok.h5ad'), 'listed');
  writeFileSync(join(dist, 'demo/ok.h5ad'), 'listed');
  eq(dataGuard(dist).bad, ['ok.h5ad'], 'guard: the listed bytes at another path are refused');
  rmSync(join(dist, 'ok.h5ad'));
  list([{ id: 'up', file: '../ok.h5ad', sha256: '0'.repeat(64) }]);
  let threw = '';
  try {
    dataGuard(dist);
  } catch (e) {
    threw = e.message;
  }
  ok(/bad entry/.test(threw), 'guard: a demo.json entry outside demo/ is an error');
  rmSync(join(dist, 'demo/demo.json'));
  eq(dataGuard(dist).bad, ['demo/ok.h5ad'], 'guard: no demo.json, nothing allowed');
} finally {
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`demo: ${n} checks passed`);
