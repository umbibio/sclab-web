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
//   7. nothing is ever written outside sclab/ in the picked folder;
//   8. the review's fixes: names in any case, untrusted records and files.json, no debris after a failed write, a
//      failed fingerprint read, a destination holding the id, dropped files never deleted, the storage lock, both
//      copies of an id listed and acted on in their place, a folder copy's save with browser storage active, the
//      strip (dataset counts, files, restore points), the Storage tab and the Start page wording, sizes in B.
//   9. the re-review's fixes: a move waiting for a save (its strip, Stop cancels it), no move while a step runs, a
//      worker crash freeing the lock, a same-looking save checked byte for byte, Settings' browser files.
//  10. the browser re-check's fixes: Stop using with the data moved first (no folder rows, also when stopped during a
//      read), where each copy is on the Datasets rows and header, Size and Source of folder copies and dropped files,
//      "Files not moved", the files-only dialog.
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
/** a read that fails (path → an error name), for an unreadable fingerprint */
let failRead = () => null;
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
    const err = failRead(this.path);
    if (err === 'BadBytes') {
      // the file opens, its bytes can't be read (a fingerprint that fails)
      const f = new File([this.data], this.name, { lastModified: this.mtime });
      const no = () => Promise.reject(Object.assign(new Error('io'), { name: 'NotReadableError' }));
      f.arrayBuffer = no;
      f.slice = () => ({ arrayBuffer: no, text: no, stream: () => new ReadableStream({ pull: (c) => c.error(new Error('io')) }) });
      return f;
    }
    if (err) throw Object.assign(new Error(err), { name: err });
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
const { render, P, FC, MV, FileLibrary, opfsDir, makeRecord, writeRecord, listCopiesIn, BACKING_TEXT, DSP_TEXT, storagePlace: sp, PLACE_TEXT: T, browserCopies: bc, datasetsPage: dp, records, runtime, toasts, readEntry } = U;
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

// ---------------------------------------------------------------- 8. the review's fixes

const { freeStored, checkEntry, freeName, StorageLock, usesStorage, placeSize, datasets, toErrorInfo, PlaceStrip, StoredDatasets, DatasetView } = U;
const enc = (v) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
const put = async (dir, name, data) => (await dir.getFileHandle(name, { create: true })).touch(data instanceof Uint8Array ? data : enc(data));
const pickedF = await home.getDirectoryHandle('fixes', { create: true });
const R3 = new P.StorageRoot(async () => opfs);
R3.set((await P.openSclab(pickedF)).dir, 'folder', 'fixes');
const ds3 = await R3.dir('datasets', 'folder', true);

// names compared in any case (NFC + lower case)
eq(freeName('Markers.csv', [{ name: 'markers.csv' }]), 'Markers (2).csv', 'freeName: "Markers.csv" takes "markers.csv"');
eq(freeName('e\u0301.csv', [{ name: '\u00c9.csv' }]), 'e\u0301 (2).csv', 'freeName: NFC and case folded');
eq(freeStored('Markers.csv', (k) => k === 'markers.csv'), 'Markers (2).csv', 'freeStored: any case');
ok(FC.stemTaken(new Set(['pbmc (d1).h5ad']))('PBMC (d1)'), 'stemTaken: any case');
const flF = new FileLibrary(opfsDir(await R3.libRoot('folder')), (s, nm) => `/files/${s}/${nm}`, () => '2026-12-28T12:00:00.000Z', 'flat');
await flF.add({ data: new Blob(['a\n1\n']), name: 'Markers.csv', kind: 'markers' });
const m2 = await flF.add({ data: new Blob(['a\n2\n']), name: 'markers.csv', kind: 'markers' });
const libF = await R3.libRoot('folder');
const filesF = libF.kids.get('files');
eq([m2.file.name, names(filesF)], ['markers (2).csv', ['Markers.csv', 'markers (2).csv']], 'a library name taken in another case: " (2)", nothing written over');
await put(ds3, 'PBMC (d1).h5ad', bytes(1, 40));
const wCase = await FC.writeFolderCopy(ds3, 'ds-case-d1', src(2), meta('pbmc'));
ok(wCase.file !== 'pbmc (d1).h5ad' && ds3.kids.get('PBMC (d1).h5ad').data.length === 40, `a copy name taken in another case (stemFor): another name (${wCase.file}), the dropped file untouched`);
section('names in any case');

// untrusted records and files.json
const rec = (o = {}) => ({ v: 1, id: 'ds-x', name: 'x', n_obs: 1, n_vars: 2, bytes: 3, saved_at: '2026-12-28T00:00:00Z', mtime: 1, ...o });
eq(FC.checkRecord(rec())?.id, 'ds-x', 'a valid record');
for (const [bad, why] of [
  [rec({ id: 5 }), 'an id not a string'],
  [rec({ id: 'a\u0000b' }), 'a control character'],
  [rec({ id: 'x'.repeat(400) }), 'an id too long'],
  [rec({ n_obs: 1.5 }), 'a count not whole'],
  [rec({ bytes: -1 }), 'bytes below 0'],
  [rec({ saved_at: 'soon' }), 'a date not a date'],
  [rec({ adopted: 'yes' }), 'adopted not true'],
  [[1, 2], 'an array'],
])
  eq(FC.checkRecord(bad), null, `a bad record refused: ${why}`);
await put(ds3, 'odd.h5ad', bytes(3, 30));
await put(ds3, 'odd.json', { v: 1, id: 5 });
await put(ds3, 'huge.h5ad', bytes(4, 30));
await put(ds3, 'huge.json', new Uint8Array(2 ** 20 + 10).fill(32));
const all3 = await FC.listFolderCopiesAll(ds3);
eq(all3.bad.sort(), ['huge.h5ad', 'odd.h5ad'], 'a bad record and one over 1 MB: skipped and named');
eq(all3.copies.map((c) => c.id).sort(), ['ds-case-d1', 'file-PBMC (d1)'], 'the others listed: the folder never hidden');
for (const x of ['huge.json', 'odd.json', 'huge.h5ad', 'odd.h5ad', 'PBMC (d1).h5ad']) await ds3.removeEntry(x);
// files.json: a bad entry, a stored name used twice, an entry naming a folder
const ixF = JSON.parse(new TextDecoder().decode(libF.kids.get('files.json').data));
const good = ixF.files[0];
await put(await filesF.getDirectoryHandle('a-folder', { create: true }), 'inside.txt', 'keep me');
ixF.files.push({ ...good, name: 'evil', stored: '../escape' }, { ...good, name: 'twin', sha256: 'f'.repeat(64) }, { name: 'broken' }, { ...good, name: 'dir', sha256: 'e'.repeat(64), stored: 'a-folder' });
await put(libF, 'files.json', ixF);
const listF = await flF.list();
eq(listF.map((f) => f.name).sort(), ['Markers.csv', 'dir', 'markers (2).csv'], 'files.json: bad entries skipped, the rest listed');
eq([...flF.unreadable].sort(), ['broken', 'evil', 'twin'], "skipped entries named (\"<name> couldn't be read\")");
ok(!checkEntry({ ...good, sha256: 'NOT' }) && !checkEntry({ ...good, used_by: [{ dataset: 1 }] }) && !checkEntry({ ...good, kind: 'virus' }) && checkEntry(good), 'checkEntry: types, fingerprints, kinds');
await flF.forget('e'.repeat(64));
ok(filesF.kids.get('a-folder')?.kids.has('inside.txt'), 'an entry naming a folder: never removed recursively');
const after = JSON.parse(new TextDecoder().decode(libF.kids.get('files.json').data));
eq((after.bad ?? []).map((b) => b.name).sort(), ['broken', 'evil', 'twin'], 'skipped entries written back as they were (never lost)');
// an unreadable files.json: nothing listed, nothing written over
const keepIx = libF.kids.get('files.json').data;
await put(libF, 'files.json', '{not json');
eq([await flF.list(), flF.unreadable], [[], ['files.json']], "files.json unreadable: \"files.json couldn't be read\"");
await rejects(flF.add({ data: new Blob(['z']), name: 'z.csv', kind: 'other' }), 'unreadable index');
await rejects(flF.clear(), 'unreadable index');
eq([new TextDecoder().decode(libF.kids.get('files.json').data), filesF.kids.has('z.csv'), filesF.kids.has('Markers.csv')], ['{not json', false, true], 'an unreadable files.json: never written over, no file added, nothing cleared');
libF.kids.get('files.json').touch(keepIx);
section('untrusted records and files.json');

// no debris after a failed write
failWrite = (p) => (p.endsWith('/new.csv') ? 'QuotaExceededError' : null);
await rejects(flF.add({ data: new Blob(['new']), name: 'new.csv', kind: 'other' }), 'disk full');
failWrite = () => null;
ok(!filesF.kids.has('new.csv'), 'a failed library write (opfsDir.write): no 0-byte file left');
const opfsDs3 = await opfs.getDirectoryHandle('sclab-datasets', { create: true });
await FC.writeFolderCopy(ds3, 'ds-deb-d1', src(7, 900), meta('debris'));
failWrite = (p) => (p.startsWith('opfs/') && p.includes('ds-deb-d1') ? 'QuotaExceededError' : null);
await rejects(MV.moveItem(R3, { kind: 'dataset', id: 'ds-deb-d1', name: 'debris', bytes: 900 }, 'folder', 'browser', 'move'), 'disk full');
failWrite = () => null;
ok(!opfsDs3.kids.has('ds-deb-d1.h5ad') && !opfsDs3.kids.has('ds-deb-d1.json'), 'a failed folder → browser copy: nothing left in browser storage');
ok((await FC.listFolderCopies(ds3)).some((c) => c.id === 'ds-deb-d1'), 'and the folder copy kept');
section('no debris after a failed write');

// a failed fingerprint read is a mismatch
await put(opfsDs3, 'ds-fp-d1.h5ad', bytes(8, 700));
await writeRecord(opfsDs3, makeRecord('ds-fp-d1', meta('fp'), 700, new Date(Date.UTC(2026, 11, 21))));
failRead = (p) => (p.startsWith('home/fixes/') && /\/fp \([^)]*\)\.h5ad$/.test(p) ? 'BadBytes' : null);
const fpErr = await rejects(MV.moveItem(R3, { kind: 'dataset', id: 'ds-fp-d1', name: 'fp', bytes: 700 }, 'browser', 'folder', 'move'), 'unreadable');
failRead = () => null;
eq([fpErr.reason, opfsDs3.kids.has('ds-fp-d1.h5ad')], ['read', true], "the copy's fingerprint unreadable: a mismatch, the source kept");
section('a failed fingerprint read');

// a destination already holding the id
const fold3 = async (id) => (await FC.listFolderCopies(ds3)).find((c) => c.id === id);
await FC.writeFolderCopy(ds3, 'ds-same-d1', src(9, 500), meta('same'), undefined, new Date(Date.UTC(2026, 11, 22)));
await put(opfsDs3, 'ds-same-d1.h5ad', bytes(9, 500));
await writeRecord(opfsDs3, makeRecord('ds-same-d1', meta('same'), 500, new Date(Date.UTC(2026, 11, 22))));
eq(await MV.moveItem(R3, { kind: 'dataset', id: 'ds-same-d1', name: 'same', bytes: 500 }, 'browser', 'folder', 'move'), null, 'the same save there: moved');
ok(!opfsDs3.kids.has('ds-same-d1.h5ad') && (await fold3('ds-same-d1')).bytes === 500, 'the same save: only the source deleted');
await FC.writeFolderCopy(ds3, 'ds-diff-d1', src(10, 600), meta('diff'), undefined, new Date(Date.UTC(2026, 11, 22)));
await put(opfsDs3, 'ds-diff-d1.h5ad', bytes(11, 650));
await writeRecord(opfsDs3, makeRecord('ds-diff-d1', meta('diff'), 650, new Date(Date.UTC(2026, 11, 23))));
eq(await MV.moveItem(R3, { kind: 'dataset', id: 'ds-diff-d1', name: 'diff', bytes: 650 }, 'browser', 'folder', 'move'), { kind: 'differs', name: 'diff' }, 'another save there: a note');
ok(opfsDs3.kids.get('ds-diff-d1.h5ad').data.length === 650 && (await fold3('ds-diff-d1')).bytes === 600, 'another save there: neither written over nor deleted');
section('a destination holding the id');

// a dropped file: never deleted by sclab
await put(ds3, 'by hand.h5ad', bytes(12, 300));
ok((await fold3('file-by hand'))?.adopted, 'a dropped file: adopted');
eq((await rejects(FC.deleteFolderCopy(ds3, 'file-by hand'), 'adopted')).type, 'NotOurs', 'Delete copy refused');
await FC.touchFolderRecord(ds3, 'file-by hand', meta('by hand'));
ok(JSON.parse(new TextDecoder().decode(ds3.kids.get('by hand.json').data)).adopted === true, 'its first Load writes a record with adopted: true');
ok((await fold3('file-by hand')).adopted, 'with its record: still adopted');
eq((await rejects(FC.writeFolderCopy(ds3, 'file-by hand', src(13, 10), meta('by hand')), 'adopted')).type, 'NotOurs', 'a save never writes over it');
await FC.annotateFolderCopy(ds3, 'file-by hand', { name: 'renamed by sclab' });
ok(ds3.kids.has('by hand.h5ad'), 'a rename never renames its file');
eq(await MV.moveItem(R3, { kind: 'dataset', id: 'file-by hand', name: 'by hand', bytes: 300 }, 'folder', 'browser', 'move'), { kind: 'adopted', name: 'by hand' }, 'Move: copied, the note');
ok(ds3.kids.has('by hand.h5ad') && opfsDs3.kids.has('file-by_hand.h5ad'), 'Move: the original left in the folder');
await opfsDs3.removeEntry('file-by_hand.h5ad');
await opfsDs3.removeEntry('file-by_hand.json');
eq(await FC.deleteFolderCopy(ds3, 'file-by hand', true), false, 'Remove: only its record');
ok(ds3.kids.has('by hand.h5ad') && !ds3.kids.has('by hand.json'), 'Remove: the file stays');
// a file moved: its size and fingerprint from its bytes, not from the index
const opfsLib3 = new FileLibrary(opfsDir(await opfs.getDirectoryHandle('sclab-files', { create: true })), (s, nm) => `/files/${s}/${nm}`);
const liar = await opfsLib3.add({ data: new Blob(['true bytes']), name: 'liar.csv', kind: 'table' });
const ixO = opfs.kids.get('sclab-files').kids.get('index.json');
const ixv = JSON.parse(new TextDecoder().decode(ixO.data));
ixv.files.find((f) => f.name === 'liar.csv').size = 3;
ixO.touch(enc(ixv));
await MV.moveItem(R3, { kind: 'file', id: liar.file.sha256, name: 'liar.csv', bytes: 3 }, 'browser', 'folder', 'move');
const movedLiar = (await flF.list()).find((f) => f.name === 'liar.csv');
eq([movedLiar.size, movedLiar.sha256], [10, liar.file.sha256], 'a moved file: size and fingerprint from its bytes');
section('dropped files, rehash');

// the storage lock: a move waits for calls in flight and holds the others
const L = new StorageLock();
const order = [];
let release1;
const c1 = L.call(() => new Promise((r) => (release1 = r)).then(() => order.push('save done')));
let waited = false;
const mv = L.exclusive(
  async () => order.push('move'),
  () => (waited = true),
);
await new Promise((r) => setTimeout(r, 5));
const c2 = L.call(async () => order.push('load'));
await new Promise((r) => setTimeout(r, 5));
eq([order, waited, L.waiting], [[], true, 1], 'a move waits for the save in flight; a load waits for the move');
release1();
await Promise.all([c1, mv, c2]);
eq(order, ['save done', 'move', 'load'], 'one at a time: the save, the move, then the load');
ok(['snapshot.save', 'snapshot.restore', 'step.run', 'files.add', 'files.use', 'merge.stage', 's3.save'].every(usesStorage) && !usesStorage('snapshot.list') && !usesStorage('plot.data'), 'storage calls held during a move; list reads and plots not');
section('the storage lock');

// the state: both copies of one id, each acted on in its place
globalThis.__sclabPickFolder = async () => pickedF;
globalThis.__sclabFolderAccess = 'granted';
await sp.choose();
if (sp.moveAsk) sp.answerMove('not-now');
eq([sp.active, sp.name], ['folder', 'fixes'], 'the fixes folder active');
bc.read = async () => ({ copies: await listCopiesIn(opfsDs3).catch(() => []), persisted: false, usage_bytes: 1e6, quota_bytes: 8e9 });
await dp.refresh();
eq(
  bc.data.copies
    .filter((c) => c.id === 'ds-diff-d1')
    .map((c) => c.place ?? 'browser')
    .sort(),
  ['browser', 'folder'],
  'both copies of one id listed',
);
const twoRows = dp.rows.filter((r) => r.e.copy?.id === 'ds-diff-d1');
eq(twoRows.map((r) => [r.e.copy.place ?? 'browser', r.placeNote]).sort(), [['browser', 'in this browser'], ['folder', 'in fixes']], 'each with its place');
eq(
  dp.storage.lines.map((l) => l.replace(/\u00a0/g, ' ').replace(/[\d.]+ (B|KB|MB)/, 'x')),
  [`${(await FC.listFolderCopies(ds3)).length} stored in fixes · x`, `${(await listCopiesIn(opfsDs3)).length} stored in this browser · x`],
  'the counts: each place its own (the browser line counts browser copies)',
);
const calls = [];
const realCall = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = (m, p, o) => (calls.push([m, p]), realCall(m, p, o));
const lastCall = (m) => calls.filter(([x]) => x === m).at(-1)?.[1];
const bRow = twoRows.find((r) => r.e.copy.place !== 'folder');
const fRow = twoRows.find((r) => r.e.copy.place === 'folder');
eq([dp.copyWords(bRow).delete, dp.copyWords(fRow).delete, dp.copyWords(fRow).title], ['Delete browser copy', 'Delete stored copy', 'Delete the stored copy of diff?'], 'each delete names its place');
await dp.doDeleteCopy(bRow.e.id);
eq([lastCall('snapshot.delete')?.id, lastCall('snapshot.delete')?.place], ['ds-diff-d1', 'browser'], 'Delete browser copy: browser storage only');
await dp.doDeleteCopy(fRow.e.id);
eq(lastCall('snapshot.delete')?.place, 'folder', 'Delete stored copy: the folder only');
// Remove of a dropped file: its record only
await put(ds3, 'dropped2.h5ad', bytes(14, 80));
await dp.refresh();
const dRow = dp.rows.find((r) => r.e.copy?.id === 'file-dropped2');
ok(dRow?.e.copy.adopted && !dp.canDeleteCopy(dRow), 'a dropped file: Delete stored copy not offered');
await dp.doRemove(dRow.e.id);
eq([lastCall('snapshot.delete').place, lastCall('snapshot.delete').record_only], ['folder', true], 'Remove from list: the record only');
// Load of a dropped file: the loader on the file (the size and memory checks of opening a file), nothing restored
await put(ds3, 'dropped3.h5ad', bytes(16, 90));
await dp.refresh();
const lRow = dp.rows.find((r) => r.e.copy?.id === 'file-dropped3');
const realPrepare = U.dataset.prepare.bind(U.dataset);
const prepared = [];
U.dataset.prepare = async (src) => void prepared.push(src);
const restores = calls.filter(([m]) => m === 'snapshot.restore').length;
// (Python not started in this test: nothing else blocks a Load)
Object.defineProperty(datasets, 'block', { get: () => '', configurable: true });
await dp.load(lRow);
delete datasets.block;
U.dataset.prepare = realPrepare;
eq([prepared.length, prepared[0]?.kind, prepared[0]?.file?.size, calls.filter(([m]) => m === 'snapshot.restore').length - restores], [1, 'file', 90, 0], 'Load of a dropped .h5ad: the loader with its size check, not a restore');
runtime.backend.call = realCall;
section('both copies of one id, each in its place');

// a folder copy's save with browser storage active
sp.active = 'browser';
sp.access = 'prompt';
globalThis.__sclabFolderRequest = async () => 'denied';
const t0 = toasts.msgs.length;
const refused = await rejects(datasets.allowSave('folder'), 'not allowed');
eq([toErrorInfo(refused).type, toasts.msgs.length - t0, lastToast()], ['NotSaved', 1, "Not saved · fixes isn't allowed"], "a folder copy's save asks for its folder with browser storage active; refused: one toast, typed NotSaved");
await datasets.allowSave('browser');
sp.access = 'not-found';
const gone2 = await rejects(datasets.allowSave('folder'), 'not found');
eq([toErrorInfo(gone2).type, lastToast()], ['NotSaved', "Not saved · fixes isn't found · moved or deleted"], 'a folder not found: its own toast');
globalThis.__sclabFolderRequest = async () => 'granted';
sp.access = 'prompt';
ok((await datasets.allowSave('folder')) === undefined && sp.access === 'granted', 'allowed in the click: the folder copy saves (browser storage still active)');
eq(sp.active, 'browser', 'the active place unchanged');
sp.active = 'folder';
sp.push();
section("a folder copy's save");

// the strip: datasets counted, files and restore points along
for (const [i, nm] of ['c1', 'c2'].entries()) {
  await put(opfsDs3, `ds-cnt-d${i}.h5ad`, bytes(20 + i, 100));
  await writeRecord(opfsDs3, makeRecord(`ds-cnt-d${i}`, meta(nm), 100, new Date(Date.UTC(2026, 11, 24, i))));
}
await opfsLib3.add({ data: new Blob(['cell,x\n']), name: 'along.csv', kind: 'table' });
(await (await opfs.getDirectoryHandle('sclab-restore-points', { create: true })).getFileHandle('before-9-umap.h5ad', { create: true })).touch(bytes(15, 50));
const strips = new Set();
failWrite = (p) => {
  if (p.includes('home/fixes/') && sp.strip) strips.add(sp.strip.replace(/\u00a0/g, ' ').replace(/[\d.]+ (B|KB|MB)/, 'x'));
  return null;
};
await dp.refresh();
const c1Entry = records.list.find((e) => e.copy?.id === 'ds-cnt-d0');
eq(c1Entry?.copy.place ?? 'browser', 'browser', 'c1 in browser storage');
const items3 = await MV.itemsIn(sp.root, 'browser');
const dsItems = items3.filter((i) => i.kind === 'dataset');
ok(await sp.moveAll('folder', 'move'), `moved (${sp.failure?.text})`);
failWrite = () => null;
const counted = [...strips].filter((x) => x.startsWith('Moving ') && / of /.test(x));
ok(dsItems.length < items3.length && strips.has(`Moving 1 of ${dsItems.length} · ${dsItems[0].name} · x`) && counted.every((x) => x.includes(` of ${dsItems.length} · `)), `the count: datasets only, of ${dsItems.length} (${[...strips].join(' | ')})`);
ok(strips.has('Moving files · along.csv') && strips.has('Moving restore points'), 'files and restore points: their own strip text');
eq(sp.notes, ['diff not moved · a different copy is already in fixes'], 'what a move left where it was: its note');
await dp.refresh();
eq(records.list.filter((e) => e.copy?.id === 'ds-cnt-d0').map((e) => [e.id, e.copy.place ?? 'browser']), [[c1Entry.id, 'folder']], 'a moved copy: its entry follows it (no second entry, not lost)');
ok(text(html(PlaceStrip)).includes('diff not moved · a different copy is already in fixes'), 'the note under the strip');
section('the strip: datasets counted');

// restore points: the strip after 2 s (here 5 ms), no Stop; a failure with Retry
let doneSave;
const rp = sp.restorePoint(
  1.2e9,
  () => new Promise((r) => (doneSave = r)),
  null,
  5,
);
await until(() => sp.strip, 'the saving strip');
eq(sp.strip.replace(/\u00a0/g, ' '), 'Saving restore point · 1.2 GB', 'Saving restore point · 1.2 GB');
h = html(PlaceStrip);
ok(text(h).includes('Saving restore point') && !h.includes('data-place-stop-move'), 'its strip: no Stop');
doneSave(1);
await rp;
eq(sp.strip, '', 'saved: the strip gone');
await sp.restorePoint(10, async () => 1, null, 50);
eq(sp.strip, '', 'under 2 s: nothing');
let retried = 0;
await rejects(
  sp.restorePoint(
    10,
    async () => {
      throw { type: 'DiskFull', message: 'the disk is full' };
    },
    async () => retried++,
    5,
  ),
  'disk full',
);
eq(sp.failure.text, 'Restore point not saved · the disk is full', 'Restore point not saved · <reason>');
h = html(PlaceStrip);
ok(/<button[^>]*class="btn btn-sm"[^>]*data-sc="btn-secondary"[^>]*data-place-retry/.test(h), 'Retry: a secondary small button');
await sp.failure.retry();
eq([retried, sp.failure], [1, null], 'Retry runs it again');
section('restore points');

// sizes, Settings, the Storage tab, the Start page
eq([placeSize(28).replace(/\u00a0/g, ' '), placeSize(24_000).replace(/\u00a0/g, ' ')], ['28 B', '24 KB'], 'small sizes: "28 B", not "0 MB"');
await dp.refresh();
h = text(html(StoragePlaceRow));
ok(!h.includes('stored in fixes') && /\d+ stored · /.test(h), 'Settings: the folder line once, no duplicate "N stored in <folder>"');
const fr = dp.rows.find((r) => r.e.copy?.place === 'folder' && !r.e.copy.adopted && r.status === 'stored');
dp.show(fr.id, 'storage');
h = text(html(DatasetView));
ok(h.includes('Stored copy') && h.includes('Delete stored copy') && h.includes('Stored in fixes') && !h.includes('Browser copy') && !h.includes('may clear'), 'the Storage tab of folder data: stored-copy wording, no browser warning');
sp.access = 'not-found';
dp.show(fr.id, 'summary');
h = html(DatasetView);
ok(text(h).includes('Folder not found') && /data-dsv-summary-act[^>]*disabled|disabled[^>]*data-dsv-summary-act/.test(h), 'folder not found: the header tag, Load off');
sp.access = 'granted';
h = text(html(StoredDatasets));
ok(h.includes('Stored datasets') && !h.includes('Stored in this browser'), 'the Start page: "Stored datasets"');
section('sizes, Settings, the Storage tab, the Start page');


// ---------------------------------------------------------------- 9. the re-review's fixes
const { storageLock, steps, files: activeFiles, browserLibFiles, PyodideBackend, StorageSection } = U;
const tick = () => new Promise((r) => setTimeout(r, 5));

// the lock: a move waiting for a save gives up its place on Stop
const L2 = new StorageLock();
let hold2;
const save2 = L2.call(() => new Promise((r) => (hold2 = r)));
const ac = new AbortController();
let ran2 = false;
let waited2 = false;
const mv2 = L2.exclusive(
  async () => (ran2 = true),
  () => (waited2 = true),
  ac.signal,
);
await tick();
let loaded2 = false;
const load2 = L2.call(async () => (loaded2 = true));
await tick();
eq([waited2, L2.held, L2.waiting, loaded2], [true, true, 1, false], 'a move waiting for a save holds the queue');
ac.abort();
const ab = await rejects(mv2, 'aborted');
await load2;
eq([ab.name, ran2, L2.held, loaded2, L2.busy], ['AbortError', false, false, true, true], 'Stop: the move never runs, its place released, the calls held go on (the save still under way)');
hold2();
await save2;
eq([ran2, L2.busy, L2.held], [false, false, false], 'the save ends: nothing runs late');
section('the lock: a waiting move given up');

// the state: a move waiting for a save shows "Waiting to move · saving", Stop cancels it, nothing moved
await put(opfsDs3, 'ds-wait-d1.h5ad', bytes(30, 120));
await writeRecord(opfsDs3, makeRecord('ds-wait-d1', meta('waiting'), 120, new Date(Date.UTC(2026, 11, 25))));
const inFolder = async () => (await FC.listFolderCopies(ds3)).some((c) => c.id === 'ds-wait-d1');
let holdSave;
const saving = storageLock.call(() => new Promise((r) => (holdSave = r)));
const mvW = sp.moveAll('folder', 'move');
await until(() => sp.waiting, 'the move waiting');
eq([sp.strip, sp.moving, sp.movingNow, sp.stoppable], ['Waiting to move · saving', null, null, true], 'waiting: its strip, no progress, Stop offered; moving set only once the lock is held');
h = html(PlaceStrip);
ok(text(h).includes('Waiting to move · saving') && h.includes('data-place-stop-move') && !h.includes('class="bar"'), 'the strip: the waiting line and Stop, no bar');
const t9 = toasts.msgs.length;
sp.stopMove();
eq(await mvW, false, 'Stop while waiting: the move ends');
eq([toasts.msgs.length - t9, lastToast(), sp.waiting, sp.strip, sp.failure, storageLock.held], [1, 'Stopped · nothing moved', false, '', null, false], 'only "Stopped · nothing moved"; the strip gone, the lock free');
ok(opfsDs3.kids.has('ds-wait-d1.h5ad') && !(await inFolder()), 'nothing moved');
holdSave();
await saving;
// waiting, then the save ends: the move runs
const saving2 = storageLock.call(() => new Promise((r) => (holdSave = r)));
const mvW2 = sp.moveAll('folder', 'move');
await until(() => sp.waiting, 'the move waiting again');
holdSave();
await saving2;
eq(await mvW2, true, 'the save ends: the move runs');
ok(!opfsDs3.kids.has('ds-wait-d1.h5ad') && (await inFolder()), 'moved');
section('a move waiting for a save');

// a step running: no move starts ("Unavailable while a step runs")
Object.defineProperty(steps, 'busy', { get: () => true, configurable: true });
eq(sp.moveOff, 'Unavailable while a step runs', 'a step running: moves off');
await put(opfsDs3, 'ds-step-d1.h5ad', bytes(31, 110));
await writeRecord(opfsDs3, makeRecord('ds-step-d1', meta('stepping'), 110, new Date(Date.UTC(2026, 11, 26))));
const t10 = toasts.msgs.length;
eq([await sp.moveAll('folder', 'move'), sp.moving, sp.waiting, toasts.msgs.length - t10], [false, null, false, 0], 'moveAll refused at once (no wait, no strip, no toast)');
ok(opfsDs3.kids.has('ds-step-d1.h5ad'), 'nothing moved');
await dp.refresh();
const stepRow = dp.rows.find((r) => r.e.copy?.id === 'ds-step-d1');
eq(await dp.moveCopy(stepRow, 'folder').then(() => opfsDs3.kids.has('ds-step-d1.h5ad')), true, 'Move to folder refused');
eq(dp.placeOf(stepRow).move.block, 'Unavailable while a step runs', "the Storage tab's Move: its reason");
dp.show(stepRow.id, 'storage');
h = html(DatasetView);
ok(/<button[^>]*data-dsv-move[^>]*disabled[^>]*title="Unavailable while a step runs"/.test(h), 'Move to folder off with the tooltip');
sp.moveAsk = { n: 1, bytes: 110 };
h = html(PlaceDialogs);
ok(/data-place-copy[^>]*disabled[^>]*title="Unavailable while a step runs"/.test(h) && /data-place-move[^>]*disabled[^>]*title="Unavailable while a step runs"/.test(h), 'the first-time dialog: Copy and Move off with the tooltip');
sp.answerMove('move');
ok(sp.moveAsk && !sp.moving && !sp.waiting, 'Move in the dialog: nothing starts, the dialog stays');
sp.moveAsk = null;
sp.stopAsk = { moveFirst: true, block: '' };
h = html(PlaceDialogs);
ok(/name="place-move-first"[^>]*disabled/.test(h) && text(h).includes('Unavailable while a step runs'), 'Stop using: "move first" off with the reason');
await sp.confirmStop();
eq([sp.active, sp.moving], ['folder', null], 'Stop using with "move first" while a step runs: nothing moved, still connected');
sp.stopAsk = null;
sp.failure = { text: 'Moved 0 of 1 · the disk is full', retry: async () => {} };
h = html(PlaceStrip);
ok(/data-place-retry[^>]*disabled[^>]*title="Unavailable while a step runs"/.test(h), 'Retry off while a step runs');
sp.failure = null;
delete steps.busy;
eq(sp.moveOff, '', 'the step ends: moves on');
ok((await sp.moveAll('folder', 'move')) && !opfsDs3.kids.has('ds-step-d1.h5ad'), 'then it moves');
section('a step running: no move');

// a worker failing before boot completes: every pending call rejects, the lock frees
const realWorker = globalThis.Worker;
let fakeW;
globalThis.Worker = class {
  constructor() {
    fakeW = this;
  }
  postMessage() {}
  terminate() {}
};
const pb = new PyodideBackend('/');
const booting = pb.boot(() => {});
const pend = pb.call('snapshot.save', { id: 'x' });
const plotCall = pb.call('plot.data', {});
await tick();
ok(storageLock.busy, 'a save under way');
fakeW.onerror({ message: 'out of memory' });
const hung = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('FAILED: a call still pending after the worker failed')), 2000))]);
const [e1, e2, e3] = await Promise.all([rejects(hung(pend), 'crash'), rejects(hung(plotCall), 'crash'), rejects(hung(booting), 'crash')]);
eq([e1.type ?? toErrorInfo(e1).type, toErrorInfo(e2).type, toErrorInfo(e3).type, storageLock.busy], ['WorkerError', 'WorkerError', 'WorkerError', false], 'the worker fails: the save, other calls and boot reject; the lock frees');
const holdAfter = storageLock.exclusive(async () => 'ran');
eq(await holdAfter, 'ran', 'a move after the crash runs at once');
// booted: an uncaught error leaves the worker running (and its calls waiting), logged without URLs
const pb2 = new PyodideBackend('/');
const booted2 = pb2.boot(() => {});
fakeW.onmessage({ data: { kind: 'booted', env: {} } });
await booted2;
let settled = false;
const pend2 = pb2.call('snapshot.save', { id: 'y' }).finally(() => (settled = true));
const plot2 = pb2.call('plot.data', {});
const warned = [];
const realWarn = console.warn;
console.warn = (...a) => warned.push(a.join(' '));
fakeW.onerror({ message: 'Uncaught TypeError at https://bucket.example/x.h5ad?X-Amz-Signature=abc123' });
console.warn = realWarn;
await tick();
eq([settled, storageLock.busy, warned.length, warned.some((w) => w.includes('X-Amz-Signature') || w.includes('bucket.example'))], [false, true, 1, false], 'an uncaught error after boot: logged (no URL), the save still waiting, the lock held');
// Pyodide's fatal error: the worker says so, every call waiting fails, the lock frees
fakeW.onmessage({ data: { kind: 'fatal' } });
const [f1, f2] = await Promise.all([rejects(hung(pend2), 'fatal'), rejects(hung(plot2), 'fatal')]);
eq([toErrorInfo(f1).type, toErrorInfo(f2).type, f1.message, storageLock.busy], ['WorkerError', 'WorkerError', 'Python stopped · reload the page', false], "Pyodide's fatal error: the save and other calls reject; the lock frees");
globalThis.Worker = realWorker;
section('a worker crash frees the lock');

// a same-looking save with other bytes: kept (Low 3)
const D = new Date(Date.UTC(2026, 11, 27));
await FC.writeFolderCopy(ds3, 'ds-look-d1', src(40, 500), meta('look'), undefined, D);
await put(opfsDs3, 'ds-look-d1.h5ad', bytes(41, 500));
await writeRecord(opfsDs3, makeRecord('ds-look-d1', meta('look'), 500, D));
eq(await MV.moveItem(R3, { kind: 'dataset', id: 'ds-look-d1', name: 'look', bytes: 500 }, 'browser', 'folder', 'move'), { kind: 'differs', name: 'look' }, 'browser to folder: same size and time, other bytes: a note');
ok(opfsDs3.kids.has('ds-look-d1.h5ad') && (await fold3('ds-look-d1')).bytes === 500, 'the source kept');
await FC.writeFolderCopy(ds3, 'ds-look2-d1', src(42, 400), meta('look2'), undefined, D);
await put(opfsDs3, 'ds-look2-d1.h5ad', bytes(43, 400));
await writeRecord(opfsDs3, makeRecord('ds-look2-d1', meta('look2'), 400, D));
eq(await MV.moveItem(R3, { kind: 'dataset', id: 'ds-look2-d1', name: 'look2', bytes: 400 }, 'folder', 'browser', 'move'), { kind: 'differs', name: 'look2' }, 'folder to browser: the same');
ok(await fold3('ds-look2-d1'), 'the folder source kept');
section('the same save checked byte for byte');

// Settings "Browser files": browser storage's library, with the folder active
const listed = [];
const realCall2 = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = (m, p, o) => (m === 'files.list' && listed.push(p), realCall2(m, p, o));
await browserLibFiles.load();
await activeFiles.load();
runtime.backend.call = realCall2;
eq(listed, [{ place: 'browser' }, {}], "Settings lists browser storage's library; the Files panel the active one");
eq(sp.active, 'folder', '(the folder active)');
ok(text(html(StorageSection)).includes('Browser files'), 'Settings renders its line');
section('Settings: browser files');

// ---------------------------------------------------------------- 10. the browser re-check's fixes
const { DatasetsPage } = U;
const rowsIn = (place) => dp.rows.filter((r) => (r.e.copy?.place ?? 'browser') === place && r.e.copy);

// the dialog with only files; a move where only files fail
eq(T.moveBody(0, '28 B'), 'Files · 28 B', 'the dialog, only files: "Files · 28 B"');
await put(opfsDs3, 'ds-fo-d1.h5ad', bytes(50, 90));
await writeRecord(opfsDs3, makeRecord('ds-fo-d1', meta('fo'), 90, new Date(Date.UTC(2026, 11, 28))));
await opfsLib3.add({ data: new Blob(['a,b\n1,2\n']), name: 'only-file.csv', kind: 'table' });
failWrite = (p) => (p.includes('home/fixes/') && p.includes('only-file') ? 'QuotaExceededError' : null);
eq(await sp.moveAll('folder', 'move'), false, 'a file not written');
failWrite = () => null;
eq(sp.failure?.text, 'Files not moved · the disk is full', 'the datasets moved, a file not: "Files not moved · <reason>"');
ok((await fold3('ds-fo-d1')) && !opfsDs3.kids.has('ds-fo-d1.h5ad'), 'its dataset moved');
await sp.failure.retry();
eq(sp.failure, null, 'Retry: the file moves');
section('files not moved; the files-only dialog');

// where each copy is: the rows and the header; a folder copy's and a dropped file's Storage tab
await dp.refresh();
const fRow2 = rowsIn('folder').find((r) => !r.e.copy.adopted && r.status === 'stored' && !r.e.bytes);
const bRow2 = rowsIn('browser').find((r) => r.placeNote);
ok(fRow2 && bRow2, 'rows in both places');
dp.back();
h = html(DatasetsPage);
ok(new RegExp(`data-dsp-row="${fRow2.id}"[\\s\\S]*?data-dsp-place[^>]*>[^<]*in fixes<`).test(h) && new RegExp(`data-dsp-row="${bRow2.id}"[\\s\\S]*?data-dsp-place[^>]*>[^<]*in this browser<`).test(h), 'the Datasets rows: "· in fixes", "· in this browser"');
dp.show(fRow2.id, 'storage');
h = html(DatasetView);
ok(/data-dsv-place[^>]*>in fixes</.test(h), 'the detail header: "in fixes"');
const sizeOf = (row) => dp.storageRows(row).find((x) => x.label === 'Size');
eq(sizeOf(fRow2).value, placeSize(fRow2.e.copy.bytes), "a folder copy not loaded: Size is its file's size");
const hand = rowsIn('folder').find((r) => r.e.copy.adopted);
ok(hand, 'a dropped file listed');
eq([dp.storageRows(hand).find((x) => x.label === 'Source').value, sizeOf(hand).value], [hand.src || 'Added to fixes outside sclab', placeSize(hand.e.copy.bytes)], 'a dropped file: Source "Added to fixes outside sclab", its size');
ok(!hand.src, '(a dropped file has no source of its own)');
section('where each copy is; Size and Source');

// a dropped file's Source stays on its moved and copied entries
// (Summary's Source is the same, not muted when there is one)
const sourceOf = (row) => {
  const storage = dp.storageRows(row).find((x) => x.label === 'Source').value;
  const summary = dp.overview(row).find((x) => x.label === 'Source');
  eq([summary.value, summary.muted], [storage, storage === '—'], `Summary and Storage: one Source (${row.name})`);
  return storage;
};
const entryRow = (id, place) => rowsIn(place).find((r) => r.e.copy.id === id);
const added = 'Added to fixes outside sclab';
await put(ds3, 'origin-move.h5ad', bytes(60, 70));
await put(ds3, 'origin-copy.h5ad', bytes(61, 75));
await dp.refresh();
eq(['origin-move', 'origin-copy'].map((x) => entryRow(`file-${x}`, 'folder').e.addedOutside), ['fixes', 'fixes'], 'first seen as a dropped file: the folder kept on its entry');
// an entry recorded before the folder was kept on it gets it on the next read
records.update(entryRow('file-origin-copy', 'folder').e.id, (x) => void delete x.addedOutside);
await dp.refresh();
eq(entryRow('file-origin-copy', 'folder').e.addedOutside, 'fixes', 'an older entry of a dropped file: the folder filled in');
for (const [name, mode] of [['origin-move', 'move'], ['origin-copy', 'copy']]) await MV.moveItem(sp.root, { kind: 'dataset', id: `file-${name}`, name, bytes: 70 }, 'folder', 'browser', mode);
await dp.refresh();
for (const [name, what] of [['origin-move', 'moved'], ['origin-copy', 'copied']]) {
  const there = entryRow(`file-${name}`, 'browser');
  eq([!!there.e.copy.adopted, there.src, sourceOf(there)], [false, '', added], `a dropped file ${what} to the browser: the same Source`);
}
// a real source wins
const realSource = entryRow('file-origin-copy', 'browser');
records.update(realSource.e.id, { source: { kind: 'file', label: 'saved.h5ad' } });
eq(sourceOf(dp.rowOf(records.get(realSource.e.id))), 'saved.h5ad · local file', 'a source of its own is shown instead');
records.update(realSource.e.id, { source: null });
section("a dropped file's Source after a move and a copy");

// Stop using with "Move its data to this browser first": the folder's entries leave the list
const followed = records.list.find((e) => e.copy?.id === 'ds-fo-d1' && e.copy.place === 'folder');
ok(followed, 'an entry of a folder copy');
sp.stopAsk = { moveFirst: true, block: '' };
await sp.confirmStop();
eq([sp.active, sp.saved, sp.key], ['browser', null, ''], 'stopped using the folder');
await dp.refresh();
eq(rowsIn('folder').map((r) => r.name), [], 'no folder rows (moved data and dropped files alike)');
eq(records.list.filter((e) => e.copy?.id === 'ds-fo-d1').map((e) => [e.id, e.copy.place ?? 'browser']), [[followed.id, 'browser']], 'the moved entry followed its data (one entry, in this browser)');
ok(!records.list.some((e) => e.copy?.place === 'folder' && !e.copy.folder), 'no folder entry without its folder');
// one stored by an older build without its folder's key: not listed either
records.list = [...records.list, { ...followed, id: 'ghost-1', copy: { ...followed.copy, place: 'folder', folder: '' } }];
ok(!dp.rows.some((r) => r.id === 'ghost-1'), 'an old folder entry without a key: not listed');
records.list = records.list.filter((e) => e.id !== 'ghost-1');
section('Stop using, the data moved first: no folder rows');

// kept after Stop using and a reload; a malformed one is ignored
const originRows = () => ['file-origin-move', 'file-origin-copy'].map((id) => sourceOf(entryRow(id, 'browser')));
eq(originRows(), [added, added], 'Stop using: the same Source');
records.load();
eq(originRows(), [added, added], 'a reload: the same Source');
const stored = records.list.find((e) => e.copy?.id === 'file-origin-copy' && e.copy.place !== 'folder');
for (const bad of [5, { name: 'fixes' }, ['fixes'], '', 'x'.repeat(201)]) ok(!('addedOutside' in readEntry({ ...stored, addedOutside: bad })), `a malformed addedOutside is dropped: ${JSON.stringify(bad).slice(0, 30)}`);
eq(readEntry({ ...stored, addedOutside: 'x'.repeat(200) }).addedOutside.length, 200, '200 characters kept');
let saved = JSON.stringify({ v: 1, records: records.list.map((e) => (e.id === stored.id ? { ...e, addedOutside: { evil: true } } : e)) });
records.load({ read: () => saved, write: (text) => void (saved = text) });
eq(sourceOf(entryRow('file-origin-copy', 'browser')), '—', 'a record with a malformed one: ignored, no Source');
section("a dropped file's Source after Stop using and a reload");

// Stop using while the folder is being read: what was read isn't listed
globalThis.__sclabPickFolder = async () => pickedF;
globalThis.__sclabFolderAccess = 'granted';
await sp.choose();
if (sp.moveAsk) sp.answerMove('not-now');
eq(sp.active, 'folder', 'the folder chosen again');
await dp.refresh();
ok(rowsIn('folder').length > 0, 'its leftovers listed');
const realFolderCopies = sp.folderCopies;
let once = true;
sp.folderCopies = async function () {
  const c = await realFolderCopies.call(sp);
  if (once) {
    once = false;
    await sp.useBrowser();
  }
  return c;
};
await dp.refresh();
sp.folderCopies = realFolderCopies;
await dp.refresh();
eq([sp.key, rowsIn('folder').length, records.list.filter((e) => e.copy?.place === 'folder' && !e.copy.folder).length], ['', 0, 0], 'stopped during a read: no folder rows, no entry without a key');
section('Stop using during a read');

// ---------------------------------------------------------------- 7. never outside sclab/

/** the test's own setup in the picked folders (a user's file, the folders, a foreign sclab/, a file named sclab) */
const setup = new Set(['create home/lab-data/notes.txt', 'write home/lab-data/notes.txt', 'mkdir home/other/sclab', 'create home/odd/sclab']);
const app = writes.filter((w) => / home\//.test(w) && !setup.has(w) && !/^mkdir home\/[^/]+$/.test(w));
ok(app.some((w) => w.startsWith('write home/project/sclab/datasets/')), 'the folders were written (the check below is not vacuous)');
eq(app.filter((w) => !/ home\/[^/]+\/sclab(\/| |$)/.test(w)), [], 'every write in a picked folder is under its sclab/');
console.log(`storage folder: ${n} checks passed`);
process.exit(0);
