// Browser storage (docs/contracts/browser-storage.md) over a fake OPFS: the record next to each browser copy (write,
// read, rename, a record for a copy opened from storage, delete), the listing (recorded and unrecorded copies, records
// without a copy left out, no folder created, persisted and the estimate, a read error), the source probe, the typed
// Load and Merge errors, the fingerprint, and persistent storage asked once after the first save.
//
//   node scripts/test-browser-storage.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'browser-storage-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/browser-storage.entry.ts'), formats: ['es'], fileName: 'storage' } },
});

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { C, B, requestPersistent, storagePersist } = await import(pathToFileURL(join(out, 'storage.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const rejects = async (p, what) => {
  try {
    await p;
  } catch (e) {
    n++;
    return e;
  }
  throw new Error(`FAILED (resolved): ${what}`);
};
const gone = () => Object.assign(new Error('A requested file or directory could not be found at the time an operation was processed.'), { name: 'NotFoundError' });

// ---------- a fake OPFS ----------
class FakeDir {
  kind = 'directory';
  map = new Map();
  async getDirectoryHandle(name, o = {}) {
    let d = this.map.get(name);
    if (!d) {
      if (!o.create) throw gone();
      this.map.set(name, (d = new FakeDir()));
    }
    return d;
  }
  async getFileHandle(name, o = {}) {
    let f = this.map.get(name);
    if (!f) {
      if (!o.create) throw gone();
      this.map.set(name, (f = new FakeFile(name)));
    }
    return f;
  }
  async removeEntry(name) {
    if (!this.map.delete(name)) throw gone();
  }
  async *entries() {
    yield* this.map.entries();
  }
}
class FakeFile {
  kind = 'file';
  data = new Uint8Array();
  lastModified = 0;
  constructor(name) {
    this.name = name;
  }
  async getFile() {
    return new File([this.data], this.name, { lastModified: this.lastModified });
  }
  async createWritable() {
    const parts = [];
    return { write: async (b) => parts.push(Buffer.from(b)), close: async () => (this.data = new Uint8Array(Buffer.concat(parts))) };
  }
}
const put = async (dir, name, text, lastModified = 0) => {
  const f = await dir.getFileHandle(name, { create: true });
  f.data = new TextEncoder().encode(text);
  f.lastModified = lastModified;
};

// ---------- records ----------
const root0 = new FakeDir();
const storage = { getDirectory: async () => root0, persisted: async () => false, estimate: async () => ({ usage: 1000, quota: 5000 }) };
eq(await C.listStoredCopies(storage), { copies: [], persisted: false, usage_bytes: 1000, quota_bytes: 5000 }, 'no folder yet: no copies, the estimate and persisted');
eq(root0.map.size, 0, 'listing creates no folder');

const dir = await root0.getDirectoryHandle(C.COPIES_DIR, { create: true });
await put(dir, 'ds-a.h5ad', '12345678');
const meta = { name: 'pbmc', n_obs: 3000, n_vars: 2000, source: { kind: 'file', label: 'pbmc.h5ad' } };
await C.writeRecord(dir, C.makeRecord('ds-a', meta, 8, new Date('2026-12-20T14:02:00Z')));
eq(JSON.parse(await (await (await dir.getFileHandle('ds-a.json')).getFile()).text()), { v: 1, id: 'ds-a', name: 'pbmc', n_obs: 3000, n_vars: 2000, bytes: 8, saved_at: '2026-12-20T14:02:00.000Z', source: { kind: 'file', label: 'pbmc.h5ad' } }, 'the record next to the copy');
await C.annotateRecord(dir, 'ds-a', { name: 'pbmc-3k' });
eq([(await C.readRecord(dir, 'ds-a')).name, (await C.readRecord(dir, 'ds-a')).saved_at], ['pbmc-3k', '2026-12-20T14:02:00.000Z'], 'renamed in place');
await C.annotateRecord(dir, 'ds-a', { source: null });
eq('source' in (await C.readRecord(dir, 'ds-a')), false, 'its source dropped');
await C.annotateRecord(dir, 'ds-a', { source: { kind: 'url', label: 'b.h5ad' } });
eq((await C.readRecord(dir, 'ds-a')).source, { kind: 'url', label: 'b.h5ad' }, 'its new source');
await C.annotateRecord(dir, 'ds-a', { source: { kind: 'url', label: 'atlas-v2', format: 'zarr', extra: 1 } });
eq((await C.readRecord(dir, 'ds-a')).source, { kind: 'url', label: 'atlas-v2', format: 'zarr' }, "a Zarr store's format kept (nothing else)");
eq(C.makeRecord('ds-z', { ...meta, source: { kind: 'url', label: 'atlas-v2', format: 'zarr' } }, 1).source, { kind: 'url', label: 'atlas-v2', format: 'zarr' }, "a new record keeps a Zarr store's format");

// unrecorded: listed by its file
await put(dir, 'ds-old.h5ad', '123', Date.UTC(2026, 11, 1, 8, 0));
await put(dir, 'ds-bad.h5ad', '1', Date.UTC(2026, 10, 1));
await put(dir, 'ds-bad.json', '{not json');
await put(dir, 'ds-orphan.json', JSON.stringify(C.makeRecord('ds-orphan', meta, 1)));
let list = (await C.listStoredCopies(storage)).copies;
eq(list.map((c) => c.id), ['ds-a', 'ds-old', 'ds-bad'], 'every copy, the newest first; a record without its copy left out');
eq(list[1], { id: 'ds-old', name: null, n_obs: null, n_vars: null, bytes: 3, saved_at: '2026-12-01T08:00:00.000Z' }, 'no record: name null, the file’s lastModified');
eq([list[0].name, list[0].bytes, list[2].name], ['pbmc-3k', 8, null], 'recorded; an unreadable record: unnamed');
await C.annotateRecord(dir, 'ds-old', { name: 'x' });
eq(await C.readRecord(dir, 'ds-old'), null, 'a rename alone writes no record');
await C.annotateRecord(dir, 'ds-old', { name: 'dataset' }, { name: 'dataset', n_obs: 5, n_vars: 6, source: null });
eq(await C.readRecord(dir, 'ds-old'), { v: 1, id: 'ds-old', name: 'dataset', n_obs: 5, n_vars: 6, bytes: 3, saved_at: '2026-12-01T08:00:00.000Z' }, 'opened: the record it gets, saved_at the file’s');
await C.removeRecord(dir, 'ds-a');
await C.removeRecord(dir, 'ds-a');
eq([await C.readRecord(dir, 'ds-a'), dir.map.has('ds-a.json')], [null, false], 'the record deleted (twice is fine)');

eq((await rejects(C.listStoredCopies(undefined), 'no storage')).message, 'not supported by this browser', 'no OPFS: an error');
eq((await rejects(C.listStoredCopies({ getDirectory: async () => Promise.reject(new Error('locked')) }), 'read error')).message, 'locked', 'a read error is thrown');

// ---------- the source probe ----------
const file = new File(['abc'], 'a.h5ad', { lastModified: 1 });
const bad = { name: 'b.h5ad', size: 3, lastModified: 1, slice: () => ({ arrayBuffer: () => Promise.reject(Object.assign(new Error('unreadable'), { name: 'NotReadableError' })) }) };
eq(await B.sourceReadable({ kind: 'file', file }), true, 'a readable file');
eq(await B.sourceReadable({ kind: 'file', file: bad }), false, 'a moved or rewritten one');
eq(await B.sourceReadable({ kind: 'mtx', name: 'm', files: [{ name: 'matrix.mtx', file }, { name: 'genes.tsv', file: bad }] }), false, 'mtx: every picked file');
eq(await B.sourceReadable({ kind: 'url', url: 'http://x/y.h5ad' }), true, 'a URL: the load tries it');
eq([B.isLocalSource({ kind: 'url', url: 'http://x/y' }), B.isLocalSource({ kind: 'file', file }), B.isLocalSource(null)], [false, true, false], 'local sources');

// ---------- the typed errors ----------
const err = (type, message = 'x') => ({ type, message });
const map = (type, from, action, message) => B.backingError(err(type, message), { name: 'pbmc', from, action })?.message ?? null;
eq(map('CopyLost', 'copy', 'load'), "Can't load pbmc · its browser copy is gone", 'load, copy');
eq(map('NotReadableError', 'source', 'load'), "Can't load pbmc · source file not found", 'load, source');
eq(map('NotFoundError', 'copy', 'merge'), "Can't merge · pbmc's browser copy is gone", 'merge, copy');
eq(map('SourceMissing', 'source', 'merge'), "Can't merge · pbmc's source file isn't found", 'merge, source');
eq(map('BackendError', 'copy', 'load', 'A requested file or directory could not be found at the time an operation was processed.'), "Can't load pbmc · its browser copy is gone", "the browser's text alone is recognized");
eq(map('ValueError', 'copy', 'load'), null, 'another failure: not mapped');
eq([B.backingTag('copy-lost'), B.backingTag('source-missing'), B.backingTag('ok')], ['Browser copy lost', 'Source file not found', ''], 'tags');
eq([B.backingStatus('copy-lost'), B.backingStatus('source-missing')], ['Browser copy lost · open the source again', 'Source file not found · locate it'], 'status lines');

// ---------- fingerprint ----------
const fp = await B.fingerprint(file);
eq([fp === (await B.fingerprint(new File(['abc'], 'other.h5ad'))), fp === (await B.fingerprint(new File(['abd'], 'a.h5ad')))], [true, false], 'the contents, not the name');
const big = new Uint8Array(20 * 2 ** 20);
const one = await B.fingerprint(new Blob([big]));
big[big.length - 1] = 1;
eq([one.startsWith(`${big.length}:`), one === (await B.fingerprint(new Blob([big])))], [true, false], 'a large file: size and sampled parts, the last byte among them');

// ---------- persistent storage ----------
let granted = false;
let asks = 0;
const sm = { persisted: async () => granted, persist: async () => (asks++, granted) };
Object.defineProperty(globalThis.navigator, 'storage', { value: sm, configurable: true });
await storagePersist.afterSave();
await storagePersist.afterSave();
eq([asks, store.get('sclab.persistAskedOnSave'), storagePersist.persisted], [1, '1', false], 'asked once after the first save, remembered');
eq(await requestPersistent(), false, 'refused');
granted = true;
eq([await requestPersistent(), storagePersist.persisted], [true, true], 'granted');
Object.defineProperty(globalThis.navigator, 'storage', { value: undefined, configurable: true });
eq(await requestPersistent(), null, 'no storage API');

console.log(`${n} checks passed`);
process.exit(0);
