// Storage in a folder on this computer (HANDOFF "Storage in a folder on this computer"; docs/contracts/browser-storage.md
// "In a folder") in node over fake directory handles (a picked folder, its parent, browser storage), synthetic bytes
// only, no Python:
//   1. names for every OS; the marker: a new sclab/, a picked sclab folder, a foreign sclab/ refused with nothing written;
//   2. the root: browser storage's paths unchanged without a folder, the folder's under sclab/, a lost folder fails safe;
//   3. dataset copies in the folder: readable names with the short id, records with the id and mtime, a dropped .h5ad
//      listed, a deleted one gone, an edited one "Changed outside sclab", a failed write keeping the old copy, delete
//      refused without sclab's record, rename;
//   4. the Files library's flat layout (files.json, files/<name>, " (2)"), Clear removing only its own files;
//   5. moves: Copy and Move item by item, checked; a partial failure "Moved 2 of 4 · the disk is full" and Retry;
//      moving back refused without room;
//   6. the state: choosing a folder (the root switch, the worker's root), "Found 3 stored datasets", the foreign line,
//      the first-time dialog; later visits granted, prompt (the band, Allow access), denied, not found; Stop using;
//      the entries' tags; hidden on kernel and hub setups; the unsupported line;
//   7. nothing is ever written outside sclab/ in the picked folder.
//
//   node scripts/test-storage-folder.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'storage-folder-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.64') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/storage-folder.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

// ---------------------------------------------------------------- fake directory handles

/** every write, create, move and remove, by path */
const writes = [];
let clock = 1_700_000_000_000;
/** a write that fails (path → an error name), for the disk-full case */
let failWrite = () => null;
const nf = () => Object.assign(new Error('A requested file or directory could not be found'), { name: 'NotFoundError' });
const tm = () => Object.assign(new Error('type mismatch'), { name: 'TypeMismatchError' });

class FDir {
  kind = 'directory';
  kids = new Map();
  gone = false;
  constructor(name, parent = null) {
    this.name = name;
    this.parent = parent;
  }
  get path() {
    return this.parent ? `${this.parent.path}/${this.name}` : this.name;
  }
  alive() {
    for (let d = this; d; d = d.parent) if (d.gone) throw nf();
  }
  async getDirectoryHandle(name, o = {}) {
    this.alive();
    let d = this.kids.get(name);
    if (!d) {
      if (!o.create) throw nf();
      this.kids.set(name, (d = new FDir(name, this)));
      writes.push(`mkdir ${d.path}`);
    }
    if (d.kind !== 'directory') throw tm();
    return d;
  }
  async getFileHandle(name, o = {}) {
    this.alive();
    let f = this.kids.get(name);
    if (!f) {
      if (!o.create) throw nf();
      this.kids.set(name, (f = new FFile(name, this)));
      writes.push(`create ${f.path}`);
    }
    if (f.kind !== 'file') throw tm();
    return f;
  }
  async removeEntry(name, o = {}) {
    this.alive();
    const e = this.kids.get(name);
    if (!e) throw nf();
    if (e.kind === 'directory' && e.kids.size && !o.recursive) throw new Error('not empty');
    e.gone = true;
    this.kids.delete(name);
    writes.push(`rm ${e.path}`);
  }
  async *entries() {
    this.alive();
    yield* [...this.kids.entries()];
  }
  async *keys() {
    this.alive();
    yield* [...this.kids.keys()];
  }
}
class FFile {
  kind = 'file';
  data = new Uint8Array();
  mtime = clock;
  gone = false;
  constructor(name, parent) {
    this.name = name;
    this.parent = parent;
  }
  get path() {
    return `${this.parent.path}/${this.name}`;
  }
  async getFile() {
    if (this.gone) throw nf();
    this.parent.alive();
    return new File([this.data], this.name, { lastModified: this.mtime });
  }
  async createWritable() {
    this.parent.alive();
    const parts = [];
    const f = this;
    return {
      async write(b) {
        const err = failWrite(f.path);
        if (err) throw Object.assign(new Error(err), { name: err });
        parts.push(new Uint8Array(b instanceof Uint8Array ? b : await new Blob([b]).arrayBuffer()));
      },
      async close() {
        f.data = new Uint8Array(Buffer.concat(parts));
        f.mtime = ++clock;
        writes.push(`write ${f.path}`);
      },
      async abort() {},
    };
  }
  async move(name) {
    this.parent.kids.delete(this.name);
    writes.push(`mv ${this.path} ${name}`);
    this.name = name;
    this.parent.kids.set(name, this);
  }
  /** an edit outside sclab */
  touch(data) {
    this.data = data;
    this.mtime = ++clock;
  }
}

const opfs = new FDir('opfs');
const home = new FDir('home');
let quota = { quota: 8e9, usage: 1e9 };
Object.defineProperty(globalThis, 'navigator', { value: { storage: { getDirectory: async () => opfs, estimate: async () => quota, persisted: async () => true, persist: async () => true } }, configurable: true });
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
let pageScript = null;
globalThis.document = { getElementById: (id) => (id === 'sclab-kernel' ? pageScript : null), querySelector: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, P, FC, MV, FileLibrary, opfsDir, makeRecord, writeRecord, listCopiesIn, BACKING_TEXT, DSP_TEXT, storagePlace: sp, PLACE_TEXT: T, browserCopies: bc, datasetsPage: dp, records, runtime, toasts } = U;
const { StoragePlaceRow, PlaceBand, PlaceDialogs } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const rejects = async (p, what) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error(`FAILED: ${what} should reject`);
};
const until = async (cond, what, ms = 5000) => {
  for (let t = 0; t < ms; t += 5) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`timed out: ${what}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/<!--[\s\S]*?-->/g, '');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
const lastToast = () => toasts.msgs.at(-1)?.text.replace(/\u00a0/g, ' ');
const section = (name) => console.log(`ok ${name}`);
const bytes = (k, size = 3000) => Uint8Array.from({ length: size }, (_, i) => (i * 31 + k) & 255);
const names = (d) => [...d.kids.keys()].sort();
/** the picked folder's writes: every one under its sclab/ */
const outside = (picked) => writes.filter((w) => w.includes(` ${picked.path}/`) && !w.includes(` ${picked.path}/sclab`) && !w.startsWith(`mkdir ${picked.path}/sclab`));

// ---------------------------------------------------------------- 1. names and the marker

eq(P.safeName('pbmc 3k'), 'pbmc 3k', 'a plain name kept');
eq(P.safeName('a/b\\c:d*e?f"g<h>i|j'), 'a-b-c-d-e-f-g-h-i-j', 'characters illegal on Windows and macOS become -');
eq(P.safeName('tab\there\u0001x'), 'tab here-x', 'whitespace folded, control characters replaced');
eq(P.safeName('trailing. . '), 'trailing', 'no trailing dots or spaces (Windows)');
eq(P.safeName('.hidden'), '-hidden', 'no leading dot');
eq([P.safeName('CON'), P.safeName('nul.txt'), P.safeName('com1'), P.safeName('console')], ['CON-', 'nul-.txt', 'com1-', 'console'], 'Windows reserved names get "-"');
eq(P.safeName(''), 'dataset', 'empty: the fallback');
eq(P.safeName('???'), '---', 'only illegal characters');
const long = P.safeName('é'.repeat(200));
ok(new TextEncoder().encode(long).length <= 150 && /^é+$/.test(long), 'capped at 150 bytes of UTF-8, whole characters');
eq(P.freeFileName('a.csv', (x) => ['a.csv', 'a (2).csv'].includes(x)), 'a (3).csv', 'a free file name');

const picked1 = await home.getDirectoryHandle('lab-data', { create: true });
await (await picked1.getFileHandle('notes.txt', { create: true })).createWritable().then(async (w) => (await w.write(new TextEncoder().encode('mine')), w.close()));
const before = writes.length;
const o1 = await P.openSclab(picked1, () => '2026-12-28T10:00:00.000Z');
ok(o1.ok && o1.created && o1.dir.path === 'home/lab-data/sclab', 'an empty folder: sclab/ made');
eq(JSON.parse(new TextDecoder().decode(picked1.kids.get('sclab').kids.get('sclab-storage.json').data)), { v: 1, created: '2026-12-28T10:00:00.000Z' }, 'the marker');
eq(writes.slice(before), ['mkdir home/lab-data/sclab', 'create home/lab-data/sclab/sclab-storage.json', 'write home/lab-data/sclab/sclab-storage.json'], 'only sclab/ and its marker written');
const o2 = await P.openSclab(picked1);
ok(o2.ok && !o2.created && o2.marker.created === '2026-12-28T10:00:00.000Z', 'picked again: the same sclab folder, the marker kept');
const o3 = await P.openSclab(picked1.kids.get('sclab'));
ok(o3.ok && o3.dir === picked1.kids.get('sclab'), 'a picked sclab folder (it holds the marker): used directly');
const foreign = await home.getDirectoryHandle('other', { create: true });
await foreign.getDirectoryHandle('sclab', { create: true });
const w0 = writes.length;
eq(await P.openSclab(foreign), { ok: false, reason: 'foreign' }, 'a sclab/ without the marker: refused');
eq(writes.length, w0, 'refused: nothing written');
const fileNamed = await home.getDirectoryHandle('odd', { create: true });
await fileNamed.getFileHandle('sclab', { create: true });
eq(await P.openSclab(fileNamed), { ok: false, reason: 'foreign' }, 'a file named sclab: refused');
section('names, the marker, a foreign sclab/');

// ---------------------------------------------------------------- 2. the root

const R = new P.StorageRoot(async () => opfs);
eq((await R.dir('datasets')).path, 'opfs/sclab-datasets', 'no folder: browser storage as before (sclab-datasets)');
eq([(await R.dir('restore')).path, (await R.dir('start-over')).path, (await R.libRoot()).path], ['opfs/sclab-restore-points', 'opfs/sclab-start-over', 'opfs/sclab-files'], 'no folder: the other OPFS folders unchanged');
eq((await rejects(R.dir('datasets', 'folder'), 'no folder')).type, 'FolderLost', 'the folder asked without one: FolderLost');
R.set(o1.dir, 'folder', 'lab-data');
eq([(await R.dir('datasets')).path, (await R.dir('restore')).path, (await R.dir('start-over')).path, (await R.libRoot()).path], ['home/lab-data/sclab/datasets', 'home/lab-data/sclab/snapshots', 'home/lab-data/sclab/snapshots/start-over', 'home/lab-data/sclab'], 'the folder: datasets/, snapshots/, snapshots/start-over/, the library at sclab/');
const lostRoot = new P.StorageRoot(async () => opfs);
const tmpPick = await home.getDirectoryHandle('tmp-pick', { create: true });
const tmpSclab = (await P.openSclab(tmpPick)).dir;
lostRoot.set(tmpSclab, 'folder', 'tmp-pick');
await tmpSclab.removeEntry('sclab-storage.json');
eq((await rejects(lostRoot.dir('datasets'), 'marker gone')).message, 'access to tmp-pick was lost', 'the marker gone: no write there (FolderLost)');
ok(!tmpSclab.kids.has('datasets'), 'the marker gone: nothing made');
lostRoot.set(null, 'folder', 'tmp-pick');
eq((await rejects(lostRoot.dir('restore'), 'no access')).type, 'FolderLost', 'the folder active without access: its writes fail, none goes to browser storage');
eq(P.folderError({ name: 'QuotaExceededError' }, 'x'), { type: 'DiskFull', message: 'the disk is full' }, 'disk full');
eq(P.folderError({ name: 'NotAllowedError' }, 'lab'), { type: 'FolderLost', message: 'access to lab was lost' }, 'access lost');
section('the root');

// ---------------------------------------------------------------- 3. dataset copies in the folder

const ds = await R.dir('datasets');
const src = (k, size) => FC.blobSource(new Blob([bytes(k, size)]));
const meta = (name) => ({ name, n_obs: 3000, n_vars: 2000, source: { kind: 'file', label: `${name}.h5ad` } });
const w1 = await FC.writeFolderCopy(ds, 'ds-k3f9qa-d1', src(1), meta('pbmc 3k'), undefined, new Date('2026-12-28T11:00:00Z'));
eq(w1, { bytes: 3000, file: 'pbmc 3k (d1).h5ad' }, 'a copy: "<name> (<short id>).h5ad"');
const rec1 = JSON.parse(new TextDecoder().decode(ds.kids.get('pbmc 3k (d1).json').data));
eq([rec1.id, rec1.name, rec1.bytes, rec1.saved_at, rec1.mtime === ds.kids.get('pbmc 3k (d1).h5ad').mtime], ['ds-k3f9qa-d1', 'pbmc 3k', 3000, '2026-12-28T11:00:00.000Z', true], 'its record beside it: the id, the file time');
ok(!JSON.stringify(rec1).includes('/home') && !JSON.stringify(rec1).includes('handle'), 'the record: relative names only');
eq((await FC.writeFolderCopy(ds, 'ds-zz9-d1', src(2), meta('pbmc 3k'))).file, 'pbmc 3k (zz9-d1).h5ad', 'the short id taken by another copy: the longer one');
eq((await FC.writeFolderCopy(ds, 'ds-q-d7', src(3), meta('a/b: c?'))).file, 'a-b- c- (d7).h5ad', 'the name made safe');
eq((await FC.writeFolderCopy(ds, 'ds-k3f9qa-d1', src(4, 4000), meta('pbmc 3k'))).file, 'pbmc 3k (d1).h5ad', 'written again: the same file');
// a dropped file, a copy of sclab's whose record is a stranger's
const dropped = await ds.getFileHandle('from-colleague.h5ad', { create: true });
dropped.touch(bytes(9, 500));
let list = await FC.listFolderCopies(ds);
eq(list.map((c) => [c.id, c.name, c.bytes, c.place, c.file, !!c.changed]).sort(), [
  ['ds-k3f9qa-d1', 'pbmc 3k', 4000, 'folder', 'pbmc 3k (d1).h5ad', false],
  ['ds-q-d7', 'a/b: c?', 3000, 'folder', 'a-b- c- (d7).h5ad', false],
  ['ds-zz9-d1', 'pbmc 3k', 3000, 'folder', 'pbmc 3k (zz9-d1).h5ad', false],
  ['file-from-colleague', 'from-colleague', 500, 'folder', 'from-colleague.h5ad', false],
].sort(), 'listed: the records map files to ids; a dropped .h5ad is a copy named after its file');
ds.kids.get('pbmc 3k (zz9-d1).h5ad').touch(bytes(5, 2999));
list = await FC.listFolderCopies(ds);
ok(list.find((c) => c.id === 'ds-zz9-d1').changed, 'edited outside sclab (size differs): changed');
await FC.touchFolderRecord(ds, 'ds-zz9-d1');
ok(!(await FC.listFolderCopies(ds)).find((c) => c.id === 'ds-zz9-d1').changed, 'read (Load): the record updated, not changed any more');
await FC.touchFolderRecord(ds, 'file-from-colleague', meta('from-colleague'));
eq(JSON.parse(new TextDecoder().decode(ds.kids.get('from-colleague.json').data)).id, 'file-from-colleague', 'a dropped file: its record written on its first Load');
await ds.removeEntry('a-b- c- (d7).h5ad');
ok(!(await FC.listFolderCopies(ds)).some((c) => c.id === 'ds-q-d7'), 'deleted outside sclab: not listed (the entry is lost)');
eq((await rejects(FC.folderCopyFile(ds, 'ds-q-d7'), 'gone')).type, 'CopyLost', 'reading a deleted copy: CopyLost');
// a failed write keeps the old copy and its record
failWrite = (p) => (p.endsWith('pbmc 3k (d1).h5ad') ? 'QuotaExceededError' : null);
await rejects(FC.writeFolderCopy(ds, 'ds-k3f9qa-d1', src(6, 5000), meta('pbmc 3k')), 'disk full');
failWrite = () => null;
eq([ds.kids.get('pbmc 3k (d1).h5ad').data.length, JSON.parse(new TextDecoder().decode(ds.kids.get('pbmc 3k (d1).json').data)).bytes], [4000, 4000], 'a failed write: the old copy and its record kept');
failWrite = (p) => (p.includes('new one') ? 'QuotaExceededError' : null);
await rejects(FC.writeFolderCopy(ds, 'ds-n-d9', src(6), meta('new one')), 'disk full');
failWrite = () => null;
ok(!names(ds).some((x) => x.startsWith('new one')), 'a failed new copy: no partial file left');
// delete only with sclab's record
const plain = await ds.getFileHandle('plain.h5ad', { create: true });
plain.touch(bytes(1, 10));
eq((await rejects(FC.deleteFolderCopy(ds, 'file-plain'), 'not ours')).type, 'NotOurs', 'a file without a record of sclab: never deleted');
ok(ds.kids.has('plain.h5ad'), 'it stays');
ok(await FC.deleteFolderCopy(ds, 'ds-zz9-d1'), 'a copy of sclab: deleted');
ok(!names(ds).some((x) => x.includes('zz9')), 'its file and record gone');
await FC.annotateFolderCopy(ds, 'ds-k3f9qa-d1', { name: 'pbmc renamed' });
ok(ds.kids.has('pbmc renamed (d1).h5ad') && ds.kids.has('pbmc renamed (d1).json') && !ds.kids.has('pbmc 3k (d1).json'), 'renamed: its files renamed too (move())');
eq((await FC.listFolderCopies(ds)).find((c) => c.id === 'ds-k3f9qa-d1').name, 'pbmc renamed', 'the record keeps the id across the rename');
section('dataset copies in the folder');

// ---------------------------------------------------------------- 4. the Files library in the folder

const libRoot = await R.libRoot();
const lib = new FileLibrary(opfsDir(libRoot), (s, nm) => `/files/${s}/${nm}`, () => '2026-12-28T12:00:00.000Z', 'flat');
const a = await lib.add({ data: new Blob(['gene,x\nA,1\n']), name: 'markers.csv', kind: 'markers' });
const userFile = await (await libRoot.getDirectoryHandle('files')).getFileHandle('my notes.txt', { create: true });
userFile.touch(bytes(2, 20));
const b = await lib.add({ data: new Blob(['gene,x\nB,2\n']), name: 'markers.csv', kind: 'markers' });
eq([a.file.name, b.file.name], ['markers.csv', 'markers (2).csv'], 'library names as before');
const filesDir = libRoot.kids.get('files');
eq(names(filesDir), ['markers (2).csv', 'markers.csv', 'my notes.txt'], 'files/: original names');
const ix = JSON.parse(new TextDecoder().decode(libRoot.kids.get('files.json').data));
eq(ix.files.map((f) => f.stored).sort(), ['markers (2).csv', 'markers.csv'], 'files.json beside files/: relative names only');
const c = await lib.add({ data: new Blob(['x']), name: 'my notes.txt', kind: 'other' });
eq([c.file.name, names(filesDir).includes('my notes (2).txt')], ['my notes.txt', true], "a name taken by the user's own file: the library's gets \" (2)\" on disk");
eq(await (await lib.blob(a.file.sha256)).blob.text(), 'gene,x\nA,1\n', 'read back');
await lib.clear();
eq(names(filesDir), ['my notes.txt'], "Clear: only the library's files go");
section('the Files library in the folder');

// ---------------------------------------------------------------- 5. moves

// browser storage with 4 copies (as the worker writes them), a file, a restore point
const opfsDs = await opfs.getDirectoryHandle('sclab-datasets', { create: true });
const seed = async (id, name, k) => {
  const f = await opfsDs.getFileHandle(`${id}.h5ad`, { create: true });
  f.touch(bytes(k, 2000 + k));
  await writeRecord(opfsDs, makeRecord(id, meta(name), 2000 + k, new Date(Date.UTC(2026, 11, 20, k))));
};
for (const [i, nm] of ['alpha', 'beta', 'gamma', 'delta'].entries()) await seed(`ds-pg1-d${i + 1}`, nm, i + 1);
const opfsLib = new FileLibrary(opfsDir(await opfs.getDirectoryHandle('sclab-files', { create: true })), (s, nm) => `/files/${s}/${nm}`);
await opfsLib.add({ data: new Blob(['cell,label\nc1,T\n']), name: 'labels.csv', kind: 'table' });
(await (await opfs.getDirectoryHandle('sclab-restore-points', { create: true })).getFileHandle('before-3-pca.h5ad', { create: true })).touch(bytes(7, 100));

const picked2 = await home.getDirectoryHandle('project', { create: true });
const R2 = new P.StorageRoot(async () => opfs);
R2.set((await P.openSclab(picked2)).dir, 'folder', 'project');
let items = await MV.itemsIn(R2, 'browser');
eq(items.map((i) => [i.kind, i.name]), [['dataset', 'delta'], ['dataset', 'gamma'], ['dataset', 'beta'], ['dataset', 'alpha'], ['file', 'labels.csv'], ['restore', 'before-3-pca.h5ad']], 'browser storage: datasets, Files, restore points');
// Copy: both places hold it
await MV.moveItem(R2, items[0], 'browser', 'folder', 'copy');
ok(opfsDs.kids.has('ds-pg1-d4.h5ad'), 'Copy: the browser copy stays');
eq((await FC.listFolderCopies(await R2.dir('datasets', 'folder'))).map((x) => [x.id, x.file, x.saved_at]), [['ds-pg1-d4', 'delta (d4).h5ad', '2026-12-20T04:00:00.000Z']], 'Copy: in the folder, named, its record (saved time kept)');
// Move: copied, checked, deleted
await MV.moveItem(R2, items[1], 'browser', 'folder', 'move');
ok(!opfsDs.kids.has('ds-pg1-d3.h5ad') && !opfsDs.kids.has('ds-pg1-d3.json'), 'Move: gone from browser storage after the check');
for (const it of items.slice(4)) await MV.moveItem(R2, it, 'browser', 'folder', 'move');
const flib = new FileLibrary(opfsDir(await R2.libRoot('folder')), (s, nm) => `/files/${s}/${nm}`, undefined, 'flat');
eq([(await flib.list()).map((f) => f.name), (await opfsLib.list()).length], [['labels.csv'], 0], 'a file moved with its index entry');
ok(picked2.kids.get('sclab').kids.get('snapshots').kids.has('before-3-pca.h5ad'), 'the restore point in snapshots/');
// moving back
await MV.moveItem(R2, { kind: 'dataset', id: 'ds-pg1-d3', name: 'gamma', bytes: 2003 }, 'folder', 'browser', 'move');
ok(opfsDs.kids.has('ds-pg1-d3.h5ad') && opfsDs.kids.has('ds-pg1-d3.json'), 'moved back: the browser copy and its record');
ok(!(await FC.listFolderCopies(await R2.dir('datasets', 'folder'))).some((x) => x.id === 'ds-pg1-d3'), 'moved back: gone from the folder');
// a dropped file moved to the browser stays in the folder (no record of sclab)
const dropped2 = await (await R2.dir('datasets', 'folder')).getFileHandle('hand.h5ad', { create: true });
dropped2.touch(bytes(3, 50));
await MV.moveItem(R2, { kind: 'dataset', id: 'file-hand', name: 'hand', bytes: 50 }, 'folder', 'browser', 'move');
ok(dropped2.parent.kids.has('hand.h5ad') && opfsDs.kids.has('file-hand.h5ad'), 'a dropped file: copied to the browser, never deleted from the folder');
await opfsDs.removeEntry('file-hand.h5ad');
await opfsDs.removeEntry('file-hand.json');
await dropped2.parent.removeEntry('hand.h5ad');
// an unreadable source
eq((await rejects(MV.moveItem(R2, { kind: 'dataset', id: 'ds-none', name: 'ghost', bytes: 1 }, 'browser', 'folder', 'move'), 'gone')).message, "ghost couldn't be read", "a source that can't be read: \"<name> couldn't be read\"");
section('moves');

// ---------------------------------------------------------------- 6. the state

let pickResult = null;
globalThis.__sclabPickFolder = async () => {
  if (!pickResult) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  return pickResult;
};
const kept = { v: null };
sp.store = { get: async () => kept.v, set: async (v) => void (kept.v = v) };
const roots = [];
runtime.backend.setStorageRoot = (dir, active, name) => roots.push([dir?.path ?? null, active, name]);
bc.read = async () => ({ copies: await listCopiesIn(opfsDs).catch(() => []), persisted: true, usage_bytes: 1e9, quota_bytes: 8e9 });

ok(sp.shown && sp.supported, 'the browser (mock): the option shown, a picker');
await sp.init();
eq([sp.active, sp.saved, sp.access, roots.at(-1)], ['browser', null, null, [null, 'browser', '']], 'no folder kept: browser storage, the worker told so');
let h = text(html(StoragePlaceRow));
ok(h.includes('Keep new data in') && h.includes('Browser storage') && h.includes('A folder') && !h.includes('Change folder'), 'Settings: Keep new data in, Browser storage | A folder');

// the picker closed: nothing changes
pickResult = null;
await sp.choose();
eq([sp.active, sp.saved], ['browser', null], 'the picker closed or refused: browser storage, no message');
// a foreign sclab/
pickResult = foreign;
const w2 = writes.length;
await sp.choose();
eq([sp.error, sp.active, writes.length], ['other/sclab holds other files · choose another folder', 'browser', w2], 'a foreign sclab/: its line, nothing written, browser storage');
ok(text(html(StoragePlaceRow)).includes('other/sclab holds other files · choose another folder'), 'the line under the control');
// a folder with sclab data from another computer: 3 datasets found, browser data: the dialog
const other = await home.getDirectoryHandle('from-laptop', { create: true });
const otherSclab = (await P.openSclab(other)).dir;
const otherDs = await otherSclab.getDirectoryHandle('datasets', { create: true });
for (const [i, nm] of ['one', 'two', 'three'].entries()) await FC.writeFolderCopy(otherDs, `ds-lap-e${i + 1}`, src(i + 20), meta(nm));
pickResult = other;
await sp.choose();
eq([sp.error, sp.active, sp.name, sp.access, roots.at(-1)], ['', 'folder', 'from-laptop', 'granted', ['home/from-laptop/sclab', 'folder', 'from-laptop']], 'chosen: the folder active, the worker gets its sclab folder');
eq(lastToast(), 'Found 3 stored datasets in from-laptop', 'existing sclab data used as is: the toast');
eq([kept.v.name, kept.v.active, kept.v.dir.path], ['from-laptop', 'folder', 'home/from-laptop/sclab'], 'the handle kept (IndexedDB), never in the folder');
eq(sp.moveAsk?.n, 4, 'browser storage holds data: the Move dialog');
let d = text(html(PlaceDialogs));
ok(d.includes('Move browser storage to from-laptop?') && /4 datasets · \d+ (B|KB|MB) · Files and snapshots included/.test(d) && d.includes('Not now') && d.includes('Copy') && d.includes('Move'), 'the dialog: title, body, Not now · Copy · Move');
sp.answerMove('not-now');
eq([sp.moveAsk, (await listCopiesIn(opfsDs)).length], [null, 4], 'Not now: browser data where it is');
// listed from both places, the usage lines
await dp.refresh();
eq(bc.data.copies.length, 7, 'the Datasets list: both places');
eq(dp.storage.lines.map((l) => l.replace(/\u00a0/g, ' ').replace(/[\d.]+ (B|KB|MB)/, 'x MB')), ['3 stored in from-laptop · x MB', '4 stored in this browser · x MB'], 'usage lines by place');
const fromFolder = records.list.filter((e) => e.copy?.place === 'folder');
eq([fromFolder.length, new Set(fromFolder.map((e) => e.copy.folder)).size, fromFolder[0].copy.folder], [3, 1, kept.v.key], "the folder's entries: their place and folder");
eq(sp.filesHead, 'In from-laptop', 'the Files page: In <folder>');
// Move (the dialog's): everything, item by item
ok(await sp.moveAll('folder', 'move'), 'Move: done');
eq([(await MV.itemsIn(sp.root, 'browser')).length, (await FC.listFolderCopies(otherDs)).length], [0, 7], 'Move: browser storage emptied into the folder');
// partial failure and Retry: 4 items to the folder, the third fails
for (const [i, nm] of ['p1', 'p2', 'p3', 'p4'].entries()) await seed(`ds-pf-d${i + 1}`, nm, 40 + i);
items = await MV.itemsIn(sp.root, 'browser');
eq(items.length, 4, '4 items in browser storage');
const third = items[2];
let seen = '';
failWrite = (p) => {
  if (!seen && p.includes('from-laptop')) seen = sp.strip.replace(/\u00a0/g, ' ');
  return p.includes(`(${third.id.split('-').pop()})`) ? 'QuotaExceededError' : null;
};
ok(!(await sp.moveAll('folder', 'move')), 'the move stops at the failing item');
eq(seen.replace(/[\d.]+ (B|KB|MB)/, 'x MB'), `Moving 1 of 4 · ${items[0].name} · x MB`, 'the strip: Moving 1 of 4 · <name> · <size>');
eq(sp.failure.text, 'Moved 2 of 4 · the disk is full', 'Moved 2 of 4 · the disk is full');
eq((await MV.itemsIn(sp.root, 'browser')).map((i) => i.id), items.slice(2).map((i) => i.id), 'items moved stay moved, the rest where they were');
h = text(html(PlaceBand)) + text(html(StoragePlaceRow));
ok(h.includes('Moved 2 of 4 · the disk is full') && h.includes('Retry'), 'Settings: the failure and Retry');
failWrite = () => null;
await sp.failure.retry();
eq((await MV.itemsIn(sp.root, 'browser')).length, 0, 'Retry: the rest moved');
// Stop: after the item in progress
for (const [i, nm] of ['s1', 's2', 's3'].entries()) await seed(`ds-st-d${i + 1}`, nm, 30 + i);
failWrite = () => {
  sp.stopMove();
  return null;
};
await sp.moveAll('folder', 'move');
failWrite = () => null;
eq([lastToast(), (await MV.itemsIn(sp.root, 'browser')).length], ['Stopped · moved 1 of 3', 2], 'Stop: the item in progress ends, "Stopped · moved 1 of 3"');
await sp.moveAll('folder', 'copy');
eq((await MV.itemsIn(sp.root, 'browser')).length, 2, 'Copy: the browser copies stay');
for (const it of await MV.itemsIn(sp.root, 'browser')) await MV.moveItem(sp.root, it, 'browser', 'folder', 'move');
// moving back refused without room
quota = { quota: 1e6, usage: 9.9e5 };
ok(!(await sp.moveAll('browser', 'move')), 'moving back without room: refused before starting');
ok(/^Not enough browser storage · needs .+ · .+ free$/.test(sp.failure.text.replace(/\u00a0/g, ' ')), 'Not enough browser storage · needs … · … free');
quota = { quota: 8e9, usage: 1e9 };
sp.failure = null;
await sp.askStop();
eq(sp.stopAsk, { moveFirst: false, block: '' }, 'Stop using: the option off, it fits');
d = text(html(PlaceDialogs));
ok(d.includes('Stop using from-laptop?') && d.includes('Its data stays in the folder · new data goes to browser storage') && d.includes('Move its data to this browser first') && d.includes('Cancel') && d.includes('Stop using'), 'Stop using: the dialog');
sp.stopAsk = null;
section('choosing a folder, the first-time dialog, moves, Retry, Stop');

// tags: changed outside sclab
await dp.refresh();
const one = (await FC.listFolderCopies(otherDs)).find((x) => x.name === 'one');
otherDs.kids.get(one.file).touch(bytes(99, 10));
await dp.refresh();
const rowOf = (name) => dp.rows.find((r) => r.name === name);
eq(rowOf('one').placeTag, 'Changed outside sclab', 'edited outside sclab: the tag');
// a dropped file is listed
(await otherDs.getFileHandle('dropped here.h5ad', { create: true })).touch(bytes(4, 30));
await dp.refresh();
eq([rowOf('dropped here')?.status, rowOf('dropped here')?.e.copy.id], ['stored', 'file-dropped here'], 'a dropped .h5ad: listed as a stored copy');
// a deleted one: Stored copy lost
await otherDs.removeEntry((await FC.listFolderCopies(otherDs)).find((x) => x.name === 'two').file);
await dp.refresh();
eq([rowOf('two').status, DSP_TEXT.copyLost, BACKING_TEXT.copyTag, BACKING_TEXT.copyStatus], ['copy-lost', 'Stored copy lost', 'Stored copy lost', 'Stored copy lost · open the source again'], 'deleted outside sclab: Stored copy lost');
section('changes outside sclab');

// later visits
const reload = async (access) => {
  globalThis.__sclabFolderAccess = access;
  Object.assign(sp, { saved: null, access: null, active: 'browser' });
  await sp.init();
};
await reload('granted');
eq([sp.active, sp.access, sp.band, roots.at(-1)[0]], ['folder', 'granted', null, 'home/from-laptop/sclab'], 'a later visit, access granted: the folder at once');
await reload('prompt');
eq([sp.access, sp.band.text, sp.band.actions.map((x) => x.label), roots.at(-1)], ['prompt', 'from-laptop needs your permission again', ['Allow access'], [null, 'folder', 'from-laptop']], 'prompt: the band, Allow access; the worker without the handle, the folder still active');
await dp.refresh();
eq([rowOf('three').status, rowOf('three').placeTag], ['stored', 'Not connected'], "before access: the folder's entries listed from the last session, Not connected");
ok(text(html(PlaceBand)).includes('from-laptop needs your permission again'), 'the band rendered');
globalThis.__sclabFolderRequest = async () => 'denied';
ok(!(await sp.ensureSave()), 'saving while not allowed and declined: nothing saved');
eq([lastToast(), sp.access, sp.band.text], ["Not saved · from-laptop isn't allowed", 'denied', 'Access to from-laptop was denied'], 'declined: the toast, then the denied band');
globalThis.__sclabFolderRequest = async () => 'granted';
ok(await sp.allow(), 'Allow access (in the click): granted');
eq([sp.access, sp.band, roots.at(-1)[0]], ['granted', null, 'home/from-laptop/sclab'], 'allowed: the worker gets the folder');
await reload('denied');
eq(sp.band.text, 'Access to from-laptop was denied', 'denied on a later visit: its band');
// moved or deleted
await reload('granted');
other.gone = true;
home.kids.delete('from-laptop');
await sp.recheck();
eq([sp.access, sp.band.text, sp.band.actions.map((x) => x.label)], ['not-found', "from-laptop isn't found · moved or deleted", ['Choose folder…', 'Use browser storage']], 'moved or deleted: the band, Choose folder… and Use browser storage');
await dp.refresh();
eq([rowOf('three').placeTag, rowOf('three').status], ['Folder not found', 'stored'], 'its entries: Folder not found (not lost)');
ok(!(await sp.ensure('folder')), "a folder not found can't be loaded");
await sp.useBrowser();
eq([sp.active, sp.saved, kept.v, roots.at(-1)], ['browser', null, null, [null, 'browser', '']], 'Use browser storage: the folder forgotten');
eq(dp.rows.some((r) => r.name === 'three'), false, "the folder's entries leave the list");
ok(records.list.some((e) => e.name === 'three'), 'their records kept: choosing the folder again brings them back');
section('later visits: granted, prompt, denied, not found');

// Stop using: entries leave, the browser active
pickResult = picked2;
await sp.choose();
sp.answerMove('not-now');
eq([sp.active, sp.name], ['folder', 'project'], 'another folder chosen');
await sp.askStop();
await sp.confirmStop();
eq([sp.active, sp.saved, roots.at(-1)], ['browser', null, [null, 'browser', '']], 'Stop using: browser storage, the folder forgotten');
section('stop using');

// hidden on kernel and hub setups; the unsupported line
const realKind = Object.getOwnPropertyDescriptor(runtime.backend, 'kind');
Object.defineProperty(runtime.backend, 'kind', { value: 'kernel', configurable: true });
eq([sp.shown, html(StoragePlaceRow).trim()], [false, ''], 'a kernel: no option');
if (realKind) Object.defineProperty(runtime.backend, 'kind', realKind);
else delete runtime.backend.kind;
pageScript = { textContent: JSON.stringify({ baseUrl: '/user/al/', hub: { base: '/hub/' } }) };
eq([sp.shown, html(StoragePlaceRow).trim()], [false, ''], 'a hub (the page served by sclab-web): no option');
pageScript = null;
ok(sp.shown, 'the browser again: shown');
delete globalThis.__sclabPickFolder;
h = html(StoragePlaceRow);
ok(text(h).includes('Folders need Chrome or Edge on a computer · data stays in browser storage') && /data-place="folder"[^>]*disabled|disabled[^>]*data-place="folder"/.test(h), 'no folder picker (Firefox, Safari, phones): A folder off, the muted line');
section('hidden on kernel and hub setups, unsupported browsers');

// ---------------------------------------------------------------- 7. never outside sclab/

/** the test's own setup in the picked folders (a user's file, the folders, a foreign sclab/, a file named sclab) */
const setup = new Set(['create home/lab-data/notes.txt', 'write home/lab-data/notes.txt', 'mkdir home/other/sclab', 'create home/odd/sclab']);
const app = writes.filter((w) => / home\//.test(w) && !setup.has(w) && !/^mkdir home\/[^/]+$/.test(w));
ok(app.some((w) => w.startsWith('write home/project/sclab/datasets/')), 'the folders were written (the check below is not vacuous)');
eq(app.filter((w) => !/ home\/[^/]+\/sclab(\/| |$)/.test(w)), [], 'every write in a picked folder is under its sclab/');
console.log(`storage folder: ${n} checks passed`);
process.exit(0);
