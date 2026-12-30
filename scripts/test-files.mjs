// The Files library in node, no DOM, no Python (synthetic data only):
//   1. storage/library.ts over a fake OPFS (FileSystemDirectoryHandle-like, through opfsDir): the index (add, the same
//      fingerprint, a name replaced, rename, resolve ok/changed/missing, used files refused unless forced, the trash
//      and Undo, Used by), kept across a new library on the same folder;
//   2. the pure helpers (files.ts): library paths, kinds, previews, History text;
//   3. the state against the mock backend: Settings → Files (intro, usage, filters, inline rename and its errors,
//      Delete at once with Undo, a used file's confirm, Download), the Add file dialog (detected kind, preview,
//      "Already in Files as …", the field's locked kind), the file field (label, kinds, search above 8, missing and
//      changed, Use current, preview), a replay's check, and a backend move's carrying ("Moving 1 file · …").
//
//   node scripts/test-files.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'files-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/files.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const saved = [];
globalThis.document = {
  createElement: () => ({
    click() {},
    remove() {},
    set download(v) {
      saved.push(v);
    },
    set href(v) {},
  }),
  body: { appendChild() {} },
};
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { tableRows, F, FileLibrary, opfsDir, sha256Hex, files, FileFieldState, checkEntryFiles, carryFiles, usedFiles, freeName, historyFileText, historyFiles, fileRecords, rowParams, rowParamSegments, historyRows, MockBackend, runtime, toasts, ui, KINDS, fmtCell, sctypeDefaultCluster, results } = S;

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
    return e;
  }
  throw new Error(`FAILED: ${what} should reject`);
};
const until = async (cond, what, ms = 5000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what}`);
};
const lastToast = () => toasts.msgs.at(-1);
const NB = ' ';

// ---------------------------------------------------------------- 1. the library over a fake OPFS

/** A FileSystemDirectoryHandle as much as opfsDir uses: getDirectoryHandle, getFileHandle (getFile, createWritable),
 *  removeEntry (recursive), keys. */
class FakeDir {
  kind = 'directory';
  entries = new Map();
  async getDirectoryHandle(name, o = {}) {
    let d = this.entries.get(name);
    if (!d) {
      if (!o.create) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
      this.entries.set(name, (d = new FakeDir()));
    }
    if (d.kind !== 'directory') throw Object.assign(new Error('type'), { name: 'TypeMismatchError' });
    return d;
  }
  async getFileHandle(name, o = {}) {
    let f = this.entries.get(name);
    if (!f) {
      if (!o.create) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
      this.entries.set(name, (f = new FakeFile(name)));
    }
    return f;
  }
  async removeEntry(name, o = {}) {
    const e = this.entries.get(name);
    if (!e) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
    if (e.kind === 'directory' && e.entries.size && !o.recursive) throw new Error('not empty');
    this.entries.delete(name);
  }
  async *keys() {
    yield* this.entries.keys();
  }
}
class FakeFile {
  kind = 'file';
  data = new Uint8Array();
  constructor(name) {
    this.name = name;
  }
  async getFile() {
    return new File([this.data], this.name);
  }
  async createWritable() {
    const parts = [];
    return { write: async (b) => parts.push(new Uint8Array(b)), close: async () => (this.data = new Uint8Array(Buffer.concat(parts))) };
  }
}

const opfs = new FakeDir();
const pathOf = (sha, name) => `/files/${sha}/${name}`;
let clock = 0;
const now = () => new Date(Date.UTC(2026, 11, 15, 12, 0, clock++)).toISOString();
const L = new FileLibrary(opfsDir(await opfs.getDirectoryHandle('sclab-files', { create: true })), pathOf, now);
const csv = 'gene,cell_type\nCD3E,T\nMS4A1,B\n';
const sha = await sha256Hex(new TextEncoder().encode(csv));
eq(sha.length, 64, 'sha256 hex');
const a = await L.add({ data: new Blob([csv]), name: 'markers.csv', kind: 'markers' });
eq([a.existing, a.replaced, a.file.name, a.file.kind, a.file.size, a.file.sha256, a.file.path, a.file.used_by], [false, false, 'markers.csv', 'markers', csv.length, sha, `/files/${sha}/markers.csv`, []], 'add: the entry and its library path');
const lib = opfs.entries.get('sclab-files');
eq([[...lib.entries.keys()].sort(), [...lib.entries.get(sha).entries.keys()]], [[sha, 'index.json'].sort(), ['markers.csv']], 'OPFS: sclab-files/<sha256>/<name> and index.json');
eq(new TextDecoder().decode(lib.entries.get(sha).entries.get('markers.csv').data), csv, 'OPFS: the bytes');
const same = await L.add({ data: new Blob([csv]), name: 'copy.csv', kind: 'table' });
eq([same.existing, same.file.name, (await L.list()).length], [true, 'markers.csv', 1], 'the same fingerprint again: nothing added, the existing file named');
const t1 = await L.add({ data: new Blob(['barcode,x\nc1,1\n']), name: 'cells.csv', kind: 'table' });
eq((await L.list()).map((f) => f.name), ['cells.csv', 'markers.csv'], 'list: the newest first');
eq((await rejects(L.rename(sha, ' '), 'empty name')).message, 'Name required', 'rename: Name required');
eq((await rejects(L.rename(sha, 'cells.csv'), 'taken name')).message, 'Name already used', 'rename: Name already used');
eq((await L.rename(sha, 'pbmc_markers.csv')).file.path, `/files/${sha}/pbmc_markers.csv`, 'rename: the index only');
eq([...lib.entries.get(sha).entries.keys()], ['markers.csv'], 'rename: stored under its first name');
eq((await L.blob(sha)).file.name, 'pbmc_markers.csv', 'blob: the current name');
const r1 = await L.resolve('markers.csv', sha);
eq([r1.status, r1.file.name], ['ok', 'pbmc_markers.csv'], 'resolve: by fingerprint first, whatever the name');
const t1b = await L.add({ data: new Blob(['barcode,x\nc1,3\n']), name: 'cells.csv', kind: 'table' });
eq([t1b.replaced, t1b.file.name, (await L.resolve('cells.csv', t1.file.sha256)).status], [false, 'cells (2).csv', 'ok'], 'add: a name in use with other contents is never replaced silently (a free name)');
await L.remove(t1b.file.sha256);
const t2 = await L.add({ data: new Blob(['barcode,x\nc1,2\n']), name: 'cells.csv', kind: 'table', replace: true });
eq([t2.replaced, t2.file.name, lib.entries.has(t1.file.sha256)], [true, 'cells.csv', false], 'add (replace): replaced');
const r2 = await L.resolve('cells.csv', t1.file.sha256);
eq([r2.status, r2.file.sha256, r2.path], ['changed', t2.file.sha256, t2.file.path], 'resolve: same name, another fingerprint → changed');
eq(await L.resolve('nope.csv', t1.file.sha256), { status: 'missing', path: null, file: null }, 'resolve: missing');
const use = { dataset: 'pbmc', step: 'attach_metadata', slot: null, label: 'Attach metadata' };
await L.use(sha, use);
await L.use(sha, use);
eq((await L.get(sha)).used_by, [use], 'use: once per dataset, step and slot');
const inUse = await rejects(L.remove(sha), 'remove a used file');
eq([inUse.type, inUse.message], ['FileInUse', 'Used by 1 step in History'], 'remove: refused while used');
await L.remove(sha, true);
eq([(await L.resolve('pbmc_markers.csv', sha)).status, lib.entries.has(sha)], ['missing', true], 'remove (forced): gone from the index, kept for Undo');
eq((await L.restore(sha)).file.name, 'pbmc_markers.csv', 'restore: Undo');
await L.remove(t2.file.sha256);
await L.remove(sha, true);
eq([lib.entries.has(t2.file.sha256), lib.entries.has(sha)], [false, true], 'remove: the previous one in the trash is freed');
// a new library on the same folder reads the index
const L2 = new FileLibrary(opfsDir(await opfs.getDirectoryHandle('sclab-files')), pathOf, now);
eq([(await L2.list()).length, (await L2.restore(sha)).file.used_by], [0, [use]], 'the index persists (trash included)');
eq(await L2.bytes(), csv.length, 'bytes');

// ---------------------------------------------------------------- 2. pure helpers

eq(F.libRef(`/srv/root/.sclab/files/${sha}/m.csv`), { sha256: sha, name: 'm.csv' }, 'libRef: a kernel path');
eq([F.libRef('uploads/m.csv'), F.libRef(42)], [null, null], 'libRef: other values');
eq(F.refsIn({ path: `/files/${sha}/a.csv`, list: [`/files/${sha}/b.csv`, 'x'] }), [{ sha256: sha, name: 'a.csv' }], 'refsIn: each fingerprint once');
eq(F.mapRefs({ path: `/k/files/${sha}/a.csv`, on: 'x' }, (r) => F.pyodidePath(r.sha256, 'b.csv')), { path: `/files/${sha}/b.csv`, on: 'x' }, 'mapRefs');
eq(['m.gmt', 'ref.h5ad', 'model.pkl', 'cell_markers.csv', 'x.tsv', 'notes.pdf'].map((x) => F.detectKind(x)), ['gene_sets', 'reference', 'model', 'markers', 'table', 'other'], 'detectKind by name');
eq(F.detectKind('table.csv', 'gene,cell_type\n'), 'markers', 'detectKind: a gene column beside a cell type column');
// sclab dev77: a plugin's dataset type (env.info readers.adata past sclab's own) is a Reference dataset, as a .h5ad
F.setDatasetSuffixes(['.h5', '.h5ad', '.zarr', '.plugdata']);
eq([F.detectKind('cells.PLUGDATA'), F.detectKind('cells.unknowndata'), F.kindAccepts('reference')('cells.plugdata'), F.kindAccepts('table')('cells.plugdata')], ['reference', 'other', true, false], 'a plugin dataset type: Reference dataset');
F.setDatasetSuffixes(null);
eq([F.detectKind('cells.plugdata'), F.kindAccepts('reference')('cells.plugdata')], ['other', false], 'no plugin: not a dataset');
const pv = F.textPreview('m.csv', 'a,b,c,d,e,f,g\n' + Array.from({ length: 7 }, (_, i) => `${i},1,2,3,4,5,6`).join('\n'), true);
eq([pv.columns, pv.rows.length, pv.rows[0], pv.n_rows, pv.n_cols], [['a', 'b', 'c', 'd', 'e', 'f'], 5, ['0', '1', '2', '3', '4', '5'], 7, 7], 'textPreview: 5 rows × 6 columns, the size');
eq(F.textPreview('m.csv', 'a,b\n1,2\n3,', false).n_rows, null, 'textPreview: a cut text has no row count');
eq(F.textPreview('s.gmt', 'A\td\tG1\tG2\tG3\nB\td\tG1\nC\t\tG1\tG2\nD\t\tG1\n', true), { kind: 'gene_sets', n_sets: 4, median_genes: 2, names: ['A', 'B', 'C'] }, 'textPreview: gene sets');
eq([F.FILES_TEXT.tableSize(1204, 8), F.FILES_TEXT.geneSets(48, 32)], [`1,204${NB}rows · 8${NB}columns`, `48${NB}gene sets · median 32${NB}genes`], 'preview lines');
eq(F.FILES_TEXT.shaTip('3f2a' + '0'.repeat(56) + '9c1d'), 'Fingerprint 3f2a…9c1d', 'row tooltip');
eq(freeName('m.csv.gz', [{ name: 'm.csv.gz' }, { name: 'm (2).csv.gz' }]), 'm (3).csv.gz', 'freeName');
eq(historyFileText(`/files/${sha}/old.csv`, new Map([[sha, { name: 'new.csv' }]])), `new.csv · ${sha.slice(0, 8)}`, 'History: the current name and 8 characters');
// ---------------------------------------------------------------- 3. state against the mock backend

await runtime.boot();
const mock = runtime.backend;
await files.load();
eq([files.list, files.loaded, files.intro, files.usage], [[], true, 'Files steps can use · kept in this browser', `0${NB}files · 0${NB}B`], 'Settings → Files: empty');
eq(F.FILES_TEXT.empty, 'No files yet · upload one here or from a step', 'empty text');
eq(F.FILES_TEXT.introKernel('data/.sclab/files'), 'Files steps can use · kept in data/.sclab/files on the server', 'intro with a kernel');
ui.openSettings('files');
eq([ui.section, ui.setSec], ['settings', 'files'], 'Settings → Files');

// Add file: detected kind and preview, then Add
const markersCsv = 'gene,cell_type\nCD3E,T cell\nMS4A1,B cell\nLYZ,Monocyte\n';
let added = null;
const dlg = files.openAdd(new File([markersCsv], 'pbmc.csv'), null, (f) => (added = f));
await until(() => dlg.preview, 'Add file preview');
eq([files.adding === dlg, dlg.name, dlg.kind, dlg.preview.columns, dlg.preview.n_rows], [true, 'pbmc.csv', 'markers', ['gene', 'cell_type'], 3], 'Add file: name prefilled, kind detected, preview');
dlg.name = '  ';
await dlg.add();
eq(dlg.error, 'Name required', 'Add file: Name required');
dlg.name = 'markers.csv';
await dlg.add();
eq([files.adding, added?.name, files.list.map((f) => f.name), files.selected === added.sha256], [null, 'markers.csv', ['markers.csv'], true], 'Add: added, the dialog closes, the file selected');
eq(files.usage, `1${NB}file · ${markersCsv.length}${NB}B`, 'usage line');
// the same fingerprint: nothing added
const dup = files.openAdd(new File([markersCsv], 'again.csv'), null, () => {});
await dup.add();
eq([files.list.length, lastToast().text], [1, 'Already in Files as markers.csv'], 'Add: Already in Files as …');
// a cell table, and a .gmt
const cellsCsv = 'barcode,cell_type,donor\nAAAC-1,T,D1\nAAAG-1,B,D2\n';
const cells = files.openAdd(new File([cellsCsv], 'cells.csv'), null, () => {});
await until(() => cells.preview, 'preview');
eq(cells.kind, 'table', 'a cell table detected');
await cells.add();
const gmt = files.openAdd(new File(['SET_A\t\tCD3E\tCD3D\nSET_B\t\tMS4A1\n'], 'sets.gmt'), null, () => {});
await until(() => gmt.preview, 'gmt preview');
eq([gmt.kind, gmt.preview.n_sets], ['gene_sets', 2], 'a .gmt detected');
await gmt.add();
eq(
  files.list.map((f) => [f.name, F.KIND_LABEL[f.kind]]),
  [
    ['sets.gmt', 'Gene sets'],
    ['cells.csv', 'Cell table'],
    ['markers.csv', 'Marker table'],
  ],
  'Kind column labels, newest first',
);
// the same name, other contents: never a silent replace
const cellsOld = files.list.find((f) => f.name === 'cells.csv');
await mock.call('files.use', { sha256: cellsOld.sha256, use: { dataset: 'pbmc', step: 'attach_metadata', slot: null, label: 'Attach metadata' } });
await mock.call('files.use', { sha256: cellsOld.sha256, use: { dataset: 'pbmc', step: 'attach_metadata', slot: 1, label: 'Attach metadata' } });
await files.load();
const cells2 = 'barcode,cell_type,donor\nAAAC-1,NK,D1\n';
const again = files.openAdd(new File([cells2], 'cells.csv'), null, () => {});
eq([again.name, again.differs, again.replaces, again.replacing], ['cells (2).csv', 'A different cells.csv exists', '', null], 'Add file: a free name prefilled, the muted note');
again.name = 'cells.csv';
eq([again.differs, again.replaces, again.replacing?.name, F.FILES_TEXT.replace], ['', `Replaces cells.csv · 2${NB}steps will show it changed`, 'cells.csv', 'Replace'], 'Add file: the taken name typed back: Replaces …, Add becomes Replace');
again.name = 'other.csv';
eq([again.differs, again.replaces], ['A different cells.csv exists', ''], 'Add file: another free name');
again.close();
eq(files.adding, null, 'Add file: Cancel');
const sets = files.list.find((f) => f.name === 'sets.gmt');
const rep = files.openAdd(new File(['SET_C\t\tX\n'], 'sets.gmt'), null, () => {});
rep.name = 'sets.gmt';
eq(rep.replaces, 'Replaces sets.gmt', 'Replaces: an unused file names no steps');
await rep.add();
const repNow = files.list.find((f) => f.name === 'sets.gmt');
eq([files.list.filter((f) => f.name.startsWith('sets')).length, repNow.sha256 !== sets.sha256, (await mock.call('files.resolve', { name: 'sets.gmt', sha256: sets.sha256 })).status], [1, true, 'changed'], 'Replace: the old one goes, History finds it changed');
const dupName = files.openAdd(new File([cells2], 'cells.csv'), null, () => {});
await dupName.add();
eq([files.list.find((f) => f.name === 'cells.csv').sha256, files.list.some((f) => f.name === 'cells (2).csv')], [cellsOld.sha256, true], 'Add (free name): the old one kept');
// a server file from Settings → Add server file…: Add file with its kind detected by name (the mock has no server)
const srv = files.openAdd({ server: 'refs/atlas.h5ad', name: 'atlas.h5ad' });
await srv.init();
eq([srv.name, srv.kind, srv.preview], ['atlas.h5ad', 'reference', { kind: 'none' }], 'Add server file…: Add file, the kind by name');
await srv.add();
eq(srv.error, 'Server files need a Jupyter kernel', 'Add server file… without a kernel: the error');
srv.close();
// the server dialog: a field's kind picks its files, the rest greyed out; Settings: any file
const names = ['m.csv', 'm.tsv', 'm.txt', 'm.csv.gz', 'm.xlsx', 's.gmt', 'model.pkl', 'model.pt', 'ref.h5ad', 'ref.zarr', 'notes.pdf'];
const pick = (k) => names.filter(F.kindAccepts(k));
eq(
  [pick('gene_sets'), pick('markers'), pick('table'), pick('model'), pick('reference'), names.filter(F.anyFile).length],
  [['s.gmt'], ['m.csv', 'm.tsv', 'm.txt', 'm.csv.gz', 'm.xlsx'], ['m.csv', 'm.tsv', 'm.txt', 'm.csv.gz', 'm.xlsx'], ['model.pkl', 'model.pt'], ['ref.h5ad', 'ref.zarr'], names.length],
  'KIND_FILES: what each kind picks',
);
const rows = tableRows([{ name: 'sub', prefix: 'sub/' }], names.map((n) => ({ name: n, key: n, size: 1, modified: '' })), '', F.kindAccepts('gene_sets'));
eq([rows.rows.filter((r) => r.live).map((r) => r.name), rows.rows.length], [['sub', 's.gmt'], names.length + 1], 'the dialog: the field kind\'s files live, the rest listed greyed out');
eq(tableRows([], names.map((n) => ({ name: n, key: n, size: 1, modified: '' })), '').rows.filter((r) => r.live).length, 5, 'the dialog: tables by default (Attach Metadata)');
// filters
files.query = 'cell';
eq(files.shown.map((f) => f.name), ['cells (2).csv', 'cells.csv'], 'Filter files');
files.query = '';
files.kind = 'gene_sets';
eq(files.shown.map((f) => f.name), ['sets.gmt'], 'kind select');
files.kind = '';
eq(files.kinds, ['markers', 'gene_sets', 'table', 'model', 'reference'], 'kinds: other hidden while no file has it');

// inline rename
const mk = files.list.find((f) => f.name === 'markers.csv');
files.startRename(mk);
files.renameText = '';
eq([await files.commitRename(), files.renameError], [false, 'Name required'], 'rename: Name required');
files.renameText = 'cells.csv';
eq([await files.commitRename(), files.renameError], [false, 'Name already used'], 'rename: Name already used');
files.renameText = 'pbmc_markers.csv';
eq([await files.commitRename(), files.renaming, files.bySha.get(mk.sha256).name], [true, null, 'pbmc_markers.csv'], 'rename: done');

// the file field
const picked = [];
const fld = new FileFieldState('markers', (f) => picked.push(f.name));
await fld.resolve('');
eq([fld.status, fld.label], ['empty', 'Choose a file'], 'field: empty');
eq(fld.options.map((f) => f.name), ['pbmc_markers.csv'], 'field: the files of its kind');
await fld.resolve(mk.path);
eq([fld.status, fld.label], ['ok', `pbmc_markers.csv · ${markersCsv.length}${NB}B`], 'field: the old path, renamed since: used silently');
await fld.togglePreview();
eq([fld.previewOpen, fld.preview.kind, fld.preview.n_rows], [true, 'table', 3], 'field: the preview disclosure');
fld.toggle();
eq(fld.open, true, 'field: popover');
fld.choose(fld.options[0]);
eq([fld.open, picked], [false, ['pbmc_markers.csv']], 'field: choose');
// Upload… from the field: the kind is locked to the field's
fld.upload(new File(['gene,cell_type\nX,Y\n'], 'more.csv'));
const locked = files.adding;
eq([locked.locked, locked.kind], ['markers', 'markers'], 'field Upload…: Add file with the kind locked');
await locked.add();
eq(picked.at(-1), 'more.csv', 'field Upload…: the new file is chosen');
// missing and changed
const gone = `/files/${'0'.repeat(64)}/old_markers.csv`;
await fld.resolve(gone);
eq([fld.status, fld.label, F.FILES_TEXT.missingNext], ['missing', 'old_markers.csv · missing', 'Upload it again or choose another'], 'field: missing');
const stale = `/files/${'1'.repeat(64)}/cells.csv`;
await fld.resolve(stale);
eq([fld.status, fld.label], ['changed', 'cells.csv · changed since this step ran'], 'field: changed');
fld.useCurrent();
eq(picked.at(-1), 'cells.csv', 'field: Use current');
// search above 8
for (let i = 0; i < 8; i++) await mock.call('files.add', { file: new Blob([`gene,cell_type\nG${i},T\n`]), name: `m${i}.csv`, kind: 'markers' });
await files.load();
fld.query = 'm3';
eq([fld.searchable, fld.options.map((f) => f.name)], [true, ['m3.csv']], 'field: a search above 8 files');
// a field of two kinds (scType's Markers: Marker table and Gene sets): lists both; Upload… takes the kind the name says
await mock.call('files.add', { file: new Blob(['T1\tsynthetic\tG1\tG2\n']), name: 'sets.gmt', kind: 'gene_sets' });
await files.load();
const two = new FileFieldState(['markers', 'gene_sets'], () => {});
eq([two.kind, two.options.some((f) => f.name === 'sets.gmt'), two.options.some((f) => f.name === 'm3.csv')], ['markers', true, true], 'field of two kinds: lists both');
eq([F.kindFor(['markers', 'gene_sets'], 'x.gmt'), F.kindFor(['markers', 'gene_sets'], 'x.csv'), F.kindFor(['markers', 'gene_sets'], 'cell_markers.csv')], ['gene_sets', 'markers', 'markers'], 'kindFor: the detected kind when the field takes it, else its first');
eq([F.kindAccepts(['markers', 'gene_sets'])('s.gmt'), F.kindAccepts(['markers', 'gene_sets'])('m.xlsx'), F.kindAccepts(['markers', 'gene_sets'])('r.h5ad')], [true, true, false], 'kindAccepts: any of the kinds');
two.upload(new File(['T2\tsynthetic\tG3\n'], 'more.gmt'));
eq(files.adding.locked, 'gene_sets', 'field of two kinds, Upload…: the kind its name says');
files.adding.close();
// scType's History row: result column, the file with its fingerprint, tissue, clusters or cells, threshold
const sct = { markers_path: `/files/${sha}/markers.csv`, markers_file: 'markers.csv', markers_sha256: sha, tissue: 'Immune system', cluster_key: 'leiden', threshold: 0.25, key_added: 'sctype' };
eq(rowParams('Cell type (scType)', sct), `sctype · markers.csv · ${sha.slice(0, 8)} · Immune system · clusters leiden · threshold 0.25`, 'History: a scType row');
eq(rowParams('Cell type (scType)', { ...sct, markers_path: '/data/m.gmt', markers_file: 'm.gmt', tissue: undefined, cluster_key: null }), `sctype · m.gmt · ${sha.slice(0, 8)} · cells · threshold 0.25`, 'History: a scType row, a plain path, per cell');
// scType's Annotate by: Clusters with the panel's default column until the user chose a mode or a column
eq([sctypeDefaultCluster(false, null, 'leiden'), sctypeDefaultCluster(false, null, null), sctypeDefaultCluster(true, null, 'leiden'), sctypeDefaultCluster(false, 'louvain', 'leiden')], ['leiden', null, null, null], 'Annotate by: the default column, else Cells; never over a choice');
// scType's Results entry: "scType · sctype", Cell type · Cells · Median score, History's line as its summary
const sk = KINDS.sctype;
const sInfo = { key: 'sctype', kind: 'sctype', name: 'scType · sctype', params: sct, history_id: 0, time: null, groups: [], skipped: [], identities: [], n_rows: 3, columns: [{ name: 'cell_type', kind: 'category' }, { name: 'cells', kind: 'number' }] };
eq([sk.columns.map((c) => c.label({ cnd: '', ref: '' })), sk.defaultSort(sInfo), sk.layout, sk.exportable, sk.deletable], [['Cell type', 'Cells', 'Median score'], { column: 'cells', desc: true }, ['header', 'table'], false, false], 'scType result: its columns, by Cells, a table only');
eq(sk.summary(sInfo), `sctype · markers.csv · ${sha.slice(0, 8)} · Immune system · clusters leiden · threshold 0.25`, 'scType result: History\'s line as its summary');
eq([fmtCell(8057, 'int'), fmtCell(312, 'int'), sk.code(sInfo, '', null)], ['8,057', '312', 'adata.obs["sctype"].value_counts(dropna=False)\n'], 'scType result: whole cell counts, its code');
results.reset();
results['apply']([sInfo]);
eq([results.current?.name, results.visibleColumns(sInfo, 'compact').map((c) => c.name), results.entityColumn(sInfo)], ['scType · sctype', ['cell_type', 'cells'], 'cell_type'], 'scType result in the list: no figure, no Median score without saved scores, cell types are the entity');
results.reset();

// Used by, then Delete: a used file asks; an unused one goes at once with Undo
const cellsFile = files.list.find((f) => f.name === 'cells.csv');
await files.noteUse({ path: cellsFile.path, on: 'barcode' }, { dataset: 'pbmc', step: 'attach_metadata', slot: null, label: 'Attach metadata' });
eq(files.bySha.get(cellsFile.sha256).used_by.map((u) => u.slot), [null, 1], 'a run records Used by (once per dataset, step and slot)');
await files.remove(files.bySha.get(cellsFile.sha256));
eq(
  [files.confirm?.name, F.FILES_TEXT.confirmTitle('cells.csv'), F.FILES_TEXT.confirmLine(2)],
  ['cells.csv', 'Delete cells.csv?', `Used by 2${NB}steps in History · replay will report it missing`],
  'Delete of a used file: the confirm',
);
await files.doRemove(files.confirm, true);
eq([files.confirm, files.bySha.has(cellsFile.sha256), lastToast().text, lastToast().act.label], [null, false, 'Deleted cells.csv', 'Undo'], 'Delete (confirmed): toast with Undo');
lastToast().act.run();
await until(() => files.bySha.has(cellsFile.sha256), 'Undo');
const gmtFile = files.list.find((f) => f.name === 'sets.gmt');
await files.remove(gmtFile);
eq([files.confirm, files.bySha.has(gmtFile.sha256), lastToast().text], [null, false, 'Deleted sets.gmt'], 'Delete of an unused file: at once');
// Download
globalThis.URL.createObjectURL = () => 'blob:x';
globalThis.URL.revokeObjectURL = () => {};
await files.download(files.bySha.get(mk.sha256));
eq(saved.at(-1), 'pbmc_markers.csv', 'Download');

// a replay's check: ok (rewritten to this library's path), changed, missing
const entry = (path) => ({ step: 'attach_metadata', params: { path, on: 'barcode' }, status: 'success' });
const okE = await checkEntryFiles(mock, entry(`/srv/root/.sclab/files/${mk.sha256}/markers.csv`));
eq([okE.problem, okE.entry.params.path], [null, `/files/${mk.sha256}/pbmc_markers.csv`], 'replay: a moved and renamed file resolves by fingerprint');
eq((await checkEntryFiles(mock, entry(stale))).problem, { name: 'cells.csv', status: 'changed', sha256: '1'.repeat(64) }, 'replay: changed (with the recorded fingerprint)');
eq((await checkEntryFiles(mock, entry(gone))).problem, { name: 'old_markers.csv', status: 'missing', sha256: '0'.repeat(64) }, 'replay: missing (with the recorded fingerprint)');
eq(F.FILES_TEXT.replayStopped('scType', 'markers.csv', 'changed'), 'Replay stopped at scType · markers.csv changed', 'replay stop text');
eq(rowParams('Attach Metadata', { path: mk.path, on: 'barcode' }), `pbmc_markers.csv · ${mk.sha256.slice(0, 8)}, on=barcode`, 'History params');

// a backend move: the files History names go along
const other = new MockBackend();
const history = [entry(mk.path), entry(gone), { step: 'qc', params: {} }];
const list = await usedFiles(mock, history);
eq(list.map((f) => f.name), ['pbmc_markers.csv'], 'move: the files History names that are here');
const lines = [];
await carryFiles(mock, other, list, (l) => lines.push(l));
eq(lines, [`Moving 1${NB}file · ${markersCsv.length}${NB}B`], 'move: the job line');
const there = await other.call('files.resolve', { name: 'markers.csv', sha256: mk.sha256 });
eq([there.status, there.file.name, there.file.kind, there.file.used_by.length], ['ok', 'pbmc_markers.csv', 'markers', 0], 'move: same fingerprint, name, kind');
await carryFiles(mock, other, list, () => {});
eq((await other.call('files.list', {})).files.length, 1, 'move again: nothing doubled');

// the mock reads a library table for Attach Metadata (table.preview, as the worker mounts it)
const pvm = await mock.call('table.preview', { path: cellsFile.path });
eq([pvm.name, pvm.columns, pvm.n_rows], ['cells.csv', ['barcode', 'cell_type', 'donor'], 2], 'table.preview of a library file');

// ---------------------------------------------------------------- 4. File params (sclab dev74 schema.File), any step's
// the field from the param: its kinds (the hint's; Gene sets for .gmt; the suffixes' without a known hint), the upload's
// accept attribute, the files it takes
const ffAttach = F.fileParamField({ type: 'File', kind: 'table', accept: ['.csv', '.tsv', '.txt', '.xlsx', '.csv.gz', '.tsv.gz', '.txt.gz'] });
eq([ffAttach.kinds, ffAttach.accept], [['table'], '.csv,.tsv,.txt,.xlsx,.csv.gz,.gz,.tsv.gz,.txt.gz'], 'File param: Attach Metadata\'s Table');
const ffMarkers = F.fileParamField({ kind: 'markers', accept: ['.csv', '.tsv', '.txt', '.xlsx', '.csv.gz', '.tsv.gz', '.txt.gz', '.gmt'] });
eq([ffMarkers.kinds, ffMarkers.takes('sets.gmt'), ffMarkers.takes('sets.gmt.gz'), ffMarkers.takes('m.CSV')], [['markers', 'gene_sets'], true, false, true], 'File param: scType\'s Markers (no .gmt.gz)');
const ffBam = F.fileParamField({ kind: 'table', accept: ['.csv', '.csv.gz'], record_as: 'bam_qc', what: 'BAM QC table' });
eq([ffBam.kinds, ffBam.accept, ffBam.takes('s.bam_qc.csv.gz'), ffBam.takes('s.tsv'), ffBam.takes('s.xlsx')], [['table'], '.csv,.csv.gz,.gz', true, false, false], 'File param: a plugin\'s table (scBAMqc), only its suffixes');
eq([F.fileParamField({ kind: 'h5ad', accept: ['.h5ad'] }).kinds, F.fileParamField({ accept: ['.gmt'] }).kinds, F.fileParamField({ kind: 'weird', accept: ['.bam'] }).kinds, F.fileParamField({}).kinds],
  [['reference'], ['gene_sets'], ['other'], ['other']], 'File param: other hints and suffixes');
// the field lists only the library files it takes; null and a path
await mock.call('files.add', { file: new Blob(['barcode,x\nc1,1\n']), name: 'cells.tsv', kind: 'table' });
await files.load();
const bamPicked = [];
const bamField = new FileFieldState(ffBam.kinds, (f) => bamPicked.push(f.path), ffBam.takes);
eq([bamField.options.some((f) => f.name === 'cells.tsv'), bamField.options.every((f) => ffBam.takes(f.name)), new FileFieldState('table', () => {}).options.some((f) => f.name === 'cells.tsv')], [false, true, true], 'File param field: its suffixes only (a .tsv table left out)');
const valuePath = (v) => (typeof v === 'string' ? v : ''); // FileField: the value, null before a file is chosen
await bamField.resolve(valuePath(null));
eq([bamField.status, bamField.label], ['empty', 'Choose a file'], 'File param field: null is empty');
const cellsLib = files.list.find((f) => f.name === 'cells.csv');
bamField.choose(cellsLib);
eq(bamPicked, [cellsLib.path], 'File param field: the value is the library path');
await bamField.resolve(valuePath(cellsLib.path));
eq(bamField.status, 'ok', 'File param field: the path resolves');
// the mock lists Attach Metadata's Table as sclab dev74 does: a File param, empty null
const amSchema = (await mock.call('steps.list', {})).find((st) => st.name === 'attach_metadata').params.find((p) => p.name === 'path');
eq([amSchema.type, amSchema.default, amSchema.kind], ['File', null, 'table'], 'mock: Attach Metadata\'s path is a File param');

// History: a run's file record (<prefix>_file, _sha256, _size) under the param that named the file, any step's
const fp = 'ab12cd34'.repeat(8);
const am = { path: '/srv/root/data/meta.csv', on: 'barcode', path_file: 'meta.csv', path_sha256: fp, path_size: 120 };
eq(fileRecords(am), [{ prefix: 'path', param: 'path', file: 'meta.csv', sha256: fp }], 'records: Attach Metadata (prefix path)');
eq(rowParams('Attach Metadata', am, '/srv/root'), 'meta.csv · ab12cd34, on=barcode', 'History: Attach Metadata\'s table by its record');
const bam = { path: 'data/s1.bam_qc.csv.gz', bam_qc_file: 's1.bam_qc.csv.gz', bam_qc_sha256: fp, bam_qc_size: 9 };
eq(rowParams('Attach BAM QC', bam), 's1.bam_qc.csv.gz · ab12cd34', 'History: a plugin\'s record_as prefix, by the path it names');
eq(rowParams('Fake', { table_path: 'x/t.csv', table_file: 't.csv', table_sha256: fp, table_size: 3, n: 2 }), 't.csv · ab12cd34, n=2', 'History: <name>_path gives <name>_file');
eq(rowParams('Fake', { src: 'elsewhere.csv', other_file: 'gone.csv', other_sha256: fp, other_size: 3 }), 'src=elsewhere.csv, gone.csv · ab12cd34', 'History: a record with no param naming it stays as the file');
eq(rowParams('Attach Metadata', { ...am, path: cellsLib.path, path_file: 'cells_old.csv', path_sha256: cellsLib.sha256 }), `cells.csv · ${cellsLib.sha256.slice(0, 8)}, on=barcode`, 'History: a library file by its current name');
// the row in parts: the name monospace, " · ", the fingerprint muted with the full sha256 in its tooltip; the rest plain
eq(
  rowParamSegments('Attach Metadata', am, '/srv/root'),
  [
    { text: 'meta.csv', mono: true },
    { text: ' · ' },
    { text: 'ab12cd34', mono: true, muted: true, title: `Fingerprint ${fp}` },
    { text: ', ' },
    { text: 'on=barcode' },
  ],
  'History: a file in parts',
);
eq(F.FILES_TEXT.historyShaTip(fp), `Fingerprint ${fp}`, 'History: the fingerprint tooltip is the full sha256');
const sctSeg = rowParamSegments('Cell type (scType)', sct);
eq(sctSeg.filter((x) => x.muted).map((x) => [x.text, x.title]), [[sha.slice(0, 8), `Fingerprint ${sha}`]], 'History: scType\'s markers fingerprint apart');
eq(sctSeg.filter((x) => x.mono).map((x) => x.text), ['markers.csv', sha.slice(0, 8)], 'History: scType\'s markers file in monospace');
eq(rowParamSegments('Fake', { n: 2 }), [{ text: 'n=2' }], 'History: no file, plain');
// a History row carries both: params as plain text for copies and exports, parts for the row
const hr = historyRows({ entries: [{ step: 'Attach Metadata', params: am, status: 'success' }], attempts: [], load: null, label: (st) => st, duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null })[0];
eq([hr.params, hr.parts.map((x) => x.text).join(''), hr.parts.some((x) => x.title === `Fingerprint ${fp}`)], ['meta.csv · ab12cd34, on=barcode', 'meta.csv · ab12cd34, on=barcode', true], 'History row: params text and parts agree');
eq(historyFiles({ on: 'barcode' }), { on: 'barcode' }, 'History: no file, as it is');
eq([historyFileText('a/b.csv', files.bySha, { file: 'b.csv', sha256: fp }), historyFileText('a/b.csv'), historyFileText(null, files.bySha, { file: 'b.csv', sha256: null })], ['b.csv · ab12cd34', null, null], 'historyFileText: a record');

// sclab's replay refusal of a missing or changed file, in the app's words (the replay's toast and the failed row)
const refusal = "Cannot replay the loaded history here, nothing was applied:\nstep 1 (Cell type (scType)): Markers file 'x.csv' is missing or changed (sha256 differs)";
eq(F.fileRefusal(refusal), "Markers file x.csv is missing or changed · choose it again", 'replay refusal: scType');
eq(F.fileRefusal("step 2 (Attach Metadata): File 'meta (2).csv' is missing or changed (sha256 differs)"), "File meta (2).csv is missing or changed · choose it again", 'replay refusal: Attach Metadata');
eq([F.fileRefusal('ValueError: something else'), F.fileRefusal(undefined)], [null, null], 'replay refusal: other errors');
// sclab dev97: any refusal before anything was applied gives its reason as sclab words it (a file's in the app's words)
const noSource = "Cannot replay the loaded history here, nothing was applied:\nstep 3 (Gene set scores): The gene table of 'builtin:GRCh38' (3 rows, sha256:ab) was recorded without its source: run the step again with the table in 'gene_tables' (and its file in 'gene_table_sources' to record it)";
eq(F.replayRefusal(noSource), "The gene table of 'builtin:GRCh38' (3 rows, sha256:ab) was recorded without its source: run the step again with the table in 'gene_tables' (and its file in 'gene_table_sources' to record it)", "replay refusal: sclab's reason as is");
// sclab dev100: a gene table source that reads to the recorded sha under no reading (its reason as is, the version too)
const mismatch = "The gene table of 'builtin:GRCh38' (3 rows, sha256:ab) at '/w/genes.tsv' does not match the recorded table: it has 4 rows, sha sha256:cd. The file changed, or this sclab version reads it differently (recorded with sclab 0.5.0.dev98)";
eq(F.replayRefusal(`Cannot replay the loaded history here, nothing was applied:\nstep 2 (Gene Set Scores): ${mismatch}`), mismatch, "replay refusal: a gene table that doesn't match, sclab's reason as is");
eq(F.replayRefusal(refusal), 'Markers file x.csv is missing or changed · choose it again', "replay refusal: a file's, in the app's words");
eq([F.replayRefusal('ValueError: something else'), F.replayRefusal(undefined)], [null, null], 'replay refusal: not a refusal');
eq(F.FILES_TEXT.replayRefused('scType', F.fileRefusal(refusal)), "Replay stopped at scType · Markers file x.csv is missing or changed · choose it again", 'replay refusal: the toast');

console.log(`test-files: ${n} checks passed`);
process.exit(0);
