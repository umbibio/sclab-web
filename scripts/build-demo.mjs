// Example datasets for the hosted app: each entry of scripts/demo-datasets.json is downloaded into a cache, checked
// against its sha256 (a mismatch is refused, never used or overwritten), converted to a gzip-compressed .h5ad (raw
// counts, no processing: scripts/demo-h5ad.py with .venv-kernel's Python) and written with an index the app reads
// (src/lib/examples.ts):
//   <out>/demo/<id>.h5ad
//   <out>/demo/demo.json   [{ id, name, file, cells, genes, bytes, sha256, source, source_url, license, license_url, citation }]
// The same tarball and the same Python packages give the same bytes (HDF5 without timestamps): rerunning keeps the sha.
//
//   node scripts/build-demo.mjs [--out dist] [--cache ~/.cache/sclab-web/demo] [--registry scripts/demo-datasets.json]
//                               [--python .venv-kernel/bin/python]
// The cache is also $SCLAB_DEMO_CACHE. Downloads use curl (it follows the proxy environment). Called by
// scripts/deploy-pages.mjs after the build; the kernel build (npm run build:kernel) gets no demo.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** sha256 of a file, hex */
export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SHA = /^[0-9a-f]{64}$/;

/** The registry's entries, checked: an id usable as a file name, an https URL, a sha256. */
export function readRegistry(path) {
  const reg = JSON.parse(readFileSync(path, 'utf8'));
  const list = reg.datasets;
  if (!Array.isArray(list)) throw new Error(`${path}: no "datasets" list`);
  const seen = new Set();
  for (const d of list) {
    if (typeof d.id !== 'string' || !ID.test(d.id) || seen.has(d.id)) throw new Error(`${path}: bad or repeated id ${JSON.stringify(d.id)}`);
    seen.add(d.id);
    if (typeof d.sha256 !== 'string' || !SHA.test(d.sha256)) throw new Error(`${path}: ${d.id}: sha256 must be 64 hex digits`);
    if (typeof d.url !== 'string' || !/^https?:\/\//.test(d.url)) throw new Error(`${path}: ${d.id}: url must be http(s)`);
    for (const k of ['name', 'source', 'license', 'license_url', 'citation']) if (typeof d[k] !== 'string' || !d[k]) throw new Error(`${path}: ${d.id}: no ${k}`);
    if (d.format !== '10x-mtx-tar') throw new Error(`${path}: ${d.id}: unknown format ${JSON.stringify(d.format)}`);
  }
  return list;
}

/**
 * The entry's source in the cache, downloaded when missing. A cached file whose sha256 isn't the registry's is
 * refused (left in place for a look; delete it to download again); a download that doesn't match is deleted and refused.
 */
export function fetchSource(d, cache, log = console.log) {
  const dir = join(cache, d.id);
  const path = join(dir, basename(new URL(d.url).pathname) || `${d.id}.download`);
  if (existsSync(path)) {
    const got = sha256File(path);
    if (got !== d.sha256) throw new Error(`refusing ${d.id}: cached ${path} has sha256 ${got}, the registry wants ${d.sha256} (delete it to download again)`);
    log(`${d.id}: cached ${path}`);
    return path;
  }
  mkdirSync(dir, { recursive: true });
  const part = `${path}.part`;
  rmSync(part, { force: true });
  log(`${d.id}: downloading ${d.url}`);
  try {
    execFileSync('curl', ['-fsSL', '--retry', '2', '-o', part, d.url], { stdio: ['ignore', 'inherit', 'inherit'] });
  } catch (e) {
    rmSync(part, { force: true });
    throw new Error(`${d.id}: download failed (${d.url}): ${e.message}`);
  }
  const got = sha256File(part);
  if (got !== d.sha256) {
    rmSync(part, { force: true });
    throw new Error(`refusing ${d.id}: download from ${d.url} has sha256 ${got}, the registry wants ${d.sha256}`);
  }
  renameSync(part, path);
  return path;
}

/** Build <out>/demo/ from the registry; returns demo.json's entries. */
export function buildDemo({
  out = join(root, 'dist'),
  cache = process.env.SCLAB_DEMO_CACHE || join(homedir(), '.cache/sclab-web/demo'),
  registry = join(root, 'scripts/demo-datasets.json'),
  python = join(root, '.venv-kernel/bin/python'),
  log = console.log,
  unapproved = process.env.SCLAB_DEMO_UNAPPROVED === '1',
} = {}) {
  // only examples the maintainer has looked at and approved ("approved": "<date>"), unless asked for local checks
  const all = readRegistry(registry);
  const list = all.filter((d) => unapproved || (typeof d.approved === 'string' && d.approved));
  const skipped = all.filter((d) => !list.includes(d)).map((d) => d.id);
  if (skipped.length) log(`demo: not approved, left out: ${skipped.join(', ')}`);
  if (!list.length) {
    rmSync(join(out, 'demo'), { recursive: true, force: true });
    return [];
  }
  if (!existsSync(python)) throw new Error(`no Python at ${python} (the kernel venv, .venv-kernel, with anndata)`);
  const demo = join(out, 'demo');
  rmSync(demo, { recursive: true, force: true });
  mkdirSync(demo, { recursive: true });
  const index = [];
  for (const d of list) {
    const src = fetchSource(d, cache, log);
    const file = `${d.id}.h5ad`;
    const dest = join(demo, file);
    const res = execFileSync(python, ['-I', '-W', 'ignore', join(root, 'scripts/demo-h5ad.py'), src, dest], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
    const { cells, genes } = JSON.parse(res.trim().split('\n').pop());
    const entry = { id: d.id, name: d.name, file, cells, genes, bytes: statSync(dest).size, sha256: sha256File(dest), source: d.source, source_url: d.url, license: d.license, license_url: d.license_url, citation: d.citation };
    log(`${d.id}: ${file} ${cells} cells x ${genes} genes, ${entry.bytes} bytes, sha256 ${entry.sha256}`);
    index.push(entry);
  }
  writeFileSync(join(demo, 'demo.json'), `${JSON.stringify(index, null, 2)}\n`);
  return index;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: opt } = parseArgs({ options: { out: { type: 'string' }, cache: { type: 'string' }, registry: { type: 'string' }, python: { type: 'string' } } });
  try {
    buildDemo(Object.fromEntries(Object.entries(opt).filter(([, v]) => v !== undefined).map(([k, v]) => [k, resolve(v)])));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
