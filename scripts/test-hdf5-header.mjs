// Unit checks of the HDF5 superblock reader (src/lib/storage/hdf5Header.ts): headers of files h5py and anndata write
// here (.venv-kernel), and hand-made byte arrays. Synthetic data only; the files live in a temp folder.
//
//   node scripts/test-hdf5-header.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'hdf5-header-'));
const files = join(tmp, 'files');
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  build: { outDir: join(tmp, 'out'), emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/storage/hdf5Header.ts'), formats: ['es'], fileName: 'header' } },
});
const { HEAD_BYTES, hdf5Header, receivedProblem, shortOf, shortText } = await import(pathToFileURL(join(tmp, 'out/header.js')).href);

const MAKE = `
import os, sys
import anndata as ad, h5py, numpy as np, pandas as pd, scipy.sparse as sp
d = sys.argv[1]
os.makedirs(d)
x = sp.random(200, 50, density=0.2, format="csr", random_state=0, dtype=np.float32)
ad.AnnData(x, obs=pd.DataFrame(index=[f"c{i}" for i in range(200)]), var=pd.DataFrame(index=[f"g{i}" for i in range(50)])).write_h5ad(f"{d}/anndata.h5ad")
def fill(f):
    f["matrix/data"] = np.arange(5000, dtype=np.int32)
for name, kw in {"plain": {}, "block512": {"userblock_size": 512}, "block2048": {"userblock_size": 2048},
                 "earliest": {"libver": "earliest"}, "v108": {"libver": ("v108", "v108")}, "latest": {"libver": "latest"},
                 "latest-block": {"libver": "latest", "userblock_size": 1024}}.items():
    with h5py.File(f"{d}/{name}.h5", "w", **kw) as f:
        fill(f)
# 4-byte addresses
fcpl = h5py.h5p.create(h5py.h5p.FILE_CREATE)
fcpl.set_sizes(4, 4)
with h5py.File(h5py.h5f.create(f"{d}/offsets4.h5".encode(), fcpl=fcpl)) as f:
    fill(f)
# a user block put in front of a finished file: the recorded base address stays 0
with open(f"{d}/plain.h5", "rb") as a, open(f"{d}/prepended.h5", "wb") as b:
    b.write(bytes(512) + a.read())
for name in os.listdir(d):
    with h5py.File(f"{d}/{name}", "r") as f:  # each one opens
        assert list(f)
`;
execFileSync(join(root, '.venv-kernel/bin/python'), ['-I', '-c', MAKE, files], { stdio: ['ignore', 'inherit', 'inherit'] });

let checks = 0;
const ok = (name, fn) => {
  fn();
  checks++;
  console.log(`ok ${name}`);
};

const versions = new Set();
for (const name of readdirSync(files).sort()) {
  ok(`h5py: ${name}`, () => {
    const bytes = new Uint8Array(readFileSync(join(files, name)));
    const head = bytes.subarray(0, HEAD_BYTES);
    const at = [0, 512, 1024, 2048].find((o) => head[o] === 0x89 && head[o + 1] === 0x48);
    versions.add(head[at + 8]);
    assert.deepEqual(hdf5Header(head), { storedEof: bytes.length });
    assert.equal(shortOf(head, bytes.length), null);
    assert.equal(shortOf(head, bytes.length + 10), null, 'extra bytes are fine');
    const cut = bytes.subarray(0, Math.floor(bytes.length * 0.75));
    assert.equal(shortOf(cut.subarray(0, HEAD_BYTES), cut.length), bytes.length);
  });
}
// version 1 needs a setting h5py doesn't expose: hand-made below
ok('h5py wrote superblock versions 0, 2 and 3', () => assert.deepEqual([...versions].sort(), [0, 2, 3]));

/** A superblock at `at`: version, size of offsets, base address and end of file. */
function superblock({ version = 2, size = 8, base = 0, eof = 9000, at = 0, length = at + 96 } = {}) {
  const b = new Uint8Array(length);
  const put = (off, v, n = 1) => {
    for (let i = 0; i < n && at + off + i < length; i++) b[at + off + i] = v === null ? 0xff : Math.floor(v / 256 ** i) % 256;
  };
  [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a].forEach((c, i) => put(i, c));
  put(8, version);
  const addr = version < 2 ? (version === 0 ? 24 : 28) : 12;
  put(version < 2 ? 13 : 9, size);
  put(addr, base, size);
  put(addr + 2 * size, eof, size);
  return b;
}

ok('every version, every offset size', () => {
  for (const version of [0, 1, 2, 3]) for (const size of [2, 4, 8]) assert.deepEqual(hdf5Header(superblock({ version, size })), { storedEof: 9000 }, `v${version} ${size}`);
});
ok('beyond 4 GB', () => assert.deepEqual(hdf5Header(superblock({ eof: 6_000_000_000 })), { storedEof: 6_000_000_000 }));
ok('user blocks of 512, 1024 and 2048', () => {
  for (const at of [512, 1024, 2048]) assert.deepEqual(hdf5Header(superblock({ at, base: at })), { storedEof: 9000 }, String(at));
});
ok('a superblock away from its base address moves the end', () => {
  assert.deepEqual(hdf5Header(superblock({ at: 512, base: 0 })), { storedEof: 9512 });
  assert.deepEqual(hdf5Header(superblock({ at: 0, base: 512 })), { storedEof: 8488 });
});
ok('not HDF5, or unreadable: null', () => {
  for (const b of [
    new Uint8Array(0),
    new TextEncoder().encode('obs,var\n1,2\n'),
    new Uint8Array(HEAD_BYTES),
    superblock({ at: 300 }), // not a superblock place
    superblock({ version: 4 }),
    superblock({ size: 3 }),
    superblock({ length: 10 }), // cut inside the header
    superblock({ length: 30 }), // cut before the end address
    superblock({ eof: null }), // undefined address
    superblock({ base: null }),
    superblock({ eof: 2 ** 60 }),
    superblock({ base: 9000 }), // nothing left
  ])
    assert.equal(hdf5Header(b), null);
});

const NB = '\u00a0';
ok('wording', () => {
  assert.equal(shortText(6_815_744, 8_841_442, 'copy'), `File incomplete · 7 of 9${NB}MB · copy it again from its source`);
  assert.equal(shortText(6_815_744, 8_841_442, 'read'), `File incomplete · 7 of 9${NB}MB read`);
  assert.equal(shortText(6_815_744, 8_841_442, 'browser'), `Browser read 7 of 9${NB}MB · try again or another browser`);
  assert.equal(shortText(1_200_000_000, 2_500_000_000, 'read'), `File incomplete · 1.2 of 2.5${NB}GB read`);
  assert.equal(shortText(8_841_000, 8_841_442, 'read'), `File incomplete · 8,841,000 of 8,841,442${NB}B read`);
});
ok('received bytes: the reason', () => {
  const head = superblock({ eof: 9_000_000 });
  assert.equal(receivedProblem(head, 9_000_000, 9_000_000), '');
  assert.equal(receivedProblem(head, 5_000_000), `File incomplete · 5 of 9${NB}MB read`);
  assert.equal(receivedProblem(head, 5_000_000, 9_000_000), `Browser read 5 of 9${NB}MB · try again or another browser`);
  assert.equal(receivedProblem(head, 5_000_000, 5_000_000), `File incomplete · 5 of 9${NB}MB · copy it again from its source`);
  assert.equal(receivedProblem(new Uint8Array(100), 100, 200), '');
});

rmSync(tmp, { recursive: true, force: true });
console.log(`${checks} checks passed`);
