// The deploy's research-data guard (scripts/deploy-pages.mjs): research data never leaves the machine (see .gitignore).
// Every data-looking file in the build is refused, except the example datasets scripts/build-demo.mjs wrote and a
// viewer's own data files (deploy-pages --viewer): a file is allowed only when demo/demo.json lists it (demo/<file>), or
// viewer.json lists it (a dataset's `file`, at the root), and its sha256 is the listed one.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export const DATA = /\.(h5ad|h5|hdf5|loom|mtx|mtx\.gz|csv\.gz|tsv\.gz|xlsx)$|\.zarr(\/|$)/i;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** every file under dir, relative, with '/' */
export function listFiles(dir) {
  const files = [];
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else files.push(relative(dir, p).split(sep).join('/'));
    }
  };
  walk(dir);
  return files;
}

/** demo/demo.json's files as path -> sha256 (empty without one) */
export function demoAllowList(dist) {
  const index = join(dist, 'demo/demo.json');
  const allow = new Map();
  if (!existsSync(index)) return allow;
  const list = JSON.parse(readFileSync(index, 'utf8'));
  if (!Array.isArray(list)) throw new Error('demo/demo.json is not a list');
  for (const e of list) {
    if (typeof e?.file !== 'string' || !NAME.test(e.file) || typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) throw new Error(`demo/demo.json: bad entry ${JSON.stringify(e?.id ?? e)}`);
    allow.set(`demo/${e.file}`, e.sha256);
  }
  return allow;
}

/** viewer.json's data files (its datasets' `file`) as path -> sha256 (empty without one) */
export function viewerAllowList(dist) {
  const index = join(dist, 'viewer.json');
  const allow = new Map();
  if (!existsSync(index)) return allow;
  const cfg = JSON.parse(readFileSync(index, 'utf8'));
  for (const d of Array.isArray(cfg?.datasets) ? cfg.datasets : []) {
    if (d?.file === undefined) continue;
    if (typeof d.file !== 'string' || !NAME.test(d.file) || typeof d.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(d.sha256)) throw new Error(`viewer.json: bad entry ${JSON.stringify(d?.id ?? d)}`);
    allow.set(d.file, d.sha256);
  }
  return allow;
}

/** The build's files, the allowed example datasets (and a viewer's data files) and the refused data-like files. */
export function dataGuard(dist) {
  const files = listFiles(dist);
  const allow = new Map([...demoAllowList(dist), ...viewerAllowList(dist)]);
  const allowed = [];
  const bad = [];
  for (const f of files.filter((f) => DATA.test(f))) {
    const want = allow.get(f);
    if (want && createHash('sha256').update(readFileSync(join(dist, f))).digest('hex') === want) allowed.push(f);
    else bad.push(f);
  }
  return { files, allowed, bad };
}
