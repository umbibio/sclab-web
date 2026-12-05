// The picker's state classes (picker.svelte.ts, s3.svelte.ts) run in node against scripts/fake-s3.mjs: Vite bundles
// them with the Svelte plugin (runes compile), then the S3 tab, the folder URL and the local folder flows run through
// the same objects the components use. No DOM. Synthetic data only.
//
//   node scripts/test-picker-state.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { startFakeS3 } from './fake-s3.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'picker-state-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/picker-state.entry.ts'), formats: ['es'], fileName: 'state' } },
});

// what the modules expect from a browser
globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { picker, s3, lastUsed, earlyWarning, earlyWarningText, dataset, runtime } = await import(pathToFileURL(join(out, 'state.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const until = async (cond, what) => {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what}`);
};
const listed = async (prefix) => {
  s3.go(prefix);
  await until(() => s3.status === 'listed' && s3.loc.prefix === prefix, `listing ${prefix}`);
};

const fake = await startFakeS3();
try {
  // ---------- S3 tab ----------
  picker.tab = 's3';
  s3.epOpen = true;
  s3.epUrl = fake.origin;
  s3.epBucket = '';
  s3.list();
  eq(s3.formError, 'Enter a bucket name', 's3: endpoint form needs a bucket');
  s3.epBucket = 'demo';
  s3.list();
  eq([s3.formError, s3.status], ['', 'listing'], 's3: listing starts');
  await until(() => s3.status === 'listed', 'root listing');
  eq(s3.rows.map((r) => [r.name, r.kind, r.badge, r.openable, r.size]).slice(0, 3), [['GSM5123-pbmc', 'dir', '', false, null], ['commented-mtx', 'dir', '', false, null], ['lung-subset.zarr', 'dir', 'Zarr · view only', true, null]], 's3: folder rows have no size and no mtx badge; a .zarr keeps its name badge');
  eq(s3.rows.filter((r) => r.kind === 'file').map((r) => [r.name, r.badge, r.openable]), [['README.md', '', false], ['cell annotations.csv', '', false], ['huge-claimed.h5ad', '.h5ad', true], ['pbmc-10k_filtered.h5', '10x h5', true]], 's3: file rows and badges');
  eq([s3.crumbs, s3.bar], [[{ label: 'demo', prefix: '' }], null], 's3: root has one crumb and no mtx bar');
  eq(s3.recents.map((r) => [r.bucket, r.prefix]), [['demo', '']], 's3: listed bucket goes to recent');
  eq(JSON.parse(store.get('sclab.s3.recent')).length, 1, 's3: recent persisted');
  eq(s3.loaded, 13, 's3: item count (9 folders, 4 files)');
  s3.q = 'MIXED';
  eq(s3.rows.map((r) => r.name), ['mixed'], 's3: filter is case-insensitive over loaded rows');
  s3.q = '';

  // a .zarr row opens in place; a file row opens by URL; selecting one replaces the other
  const zarrRow = s3.rows.find((r) => r.name === 'lung-subset.zarr');
  s3.select(zarrRow);
  eq([picker.s3Object.name, picker.s3Object.fmt, picker.s3Object.url, picker.s3Object.size, picker.s3Object.where], ['lung-subset.zarr', 'zarr', `${fake.origin}/demo/lung-subset.zarr`, null, `${fake.origin.replace('http://', '')}/demo/`], 's3: zarr object');
  eq([s3.isSelected(zarrRow), picker.source.kind, picker.source.url], [true, 'url', `${fake.origin}/demo/lung-subset.zarr`], 's3: source is the object URL');
  const h5Row = s3.rows.find((r) => r.name === 'pbmc-10k_filtered.h5');
  s3.select(h5Row);
  eq([s3.isSelected(zarrRow), s3.isSelected(h5Row), picker.s3Object.fmt, picker.s3Object.size], [false, true, 'h5', 20], 's3: file object with its listing size');
  s3.select(s3.rows.find((r) => r.name === 'huge-claimed.h5ad'));
  eq([picker.s3Object.fmt, picker.s3Object.size, earlyWarning(picker.s3Object.size) !== null], ['h5ad', 400 * 2 ** 20, true], 's3: a 400 MB h5ad warns from the listing size');
  s3.select(h5Row);
  eq(earlyWarning(picker.s3Object.size), null, 's3: the 20-byte .h5 shows no line');
  s3.select(s3.rows.find((r) => r.name === 'README.md')); // not openable: ignored
  eq(picker.s3Object.name, 'pbmc-10k_filtered.h5', 's3: a non-openable row selects nothing');

  // an entered folder with all three roles: bar "10x mtx folder · Open", detected, collapsed
  await listed('pbmc-10k-mtx/');
  eq([s3.bar, s3.crumbs.map((c) => c.label)], [{ kind: 'mtx', text: '10x mtx folder', action: 'Open' }, ['demo', 'pbmc-10k-mtx']], 's3: bar for a detected folder');
  eq(s3.hereSelected, false, 's3: bar not selected yet');
  await s3.selectHere();
  eq([s3.hereSelected, picker.s3Object, picker.mtxView.mode, picker.mtxView.short, picker.mtxView.model.blocked, picker.mtxView.name], [true, null, 'select', true, '', 'pbmc-10k-mtx'], 's3: folder selected, collapsed, nothing blocking');
  let src = picker.source;
  eq([src.kind, src.name, src.where, src.files.map((f) => f.name)], ['mtx', 'pbmc-10k-mtx', `${fake.origin.replace('http://', '')}/demo/pbmc-10k-mtx/`, ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz']], 's3: mtx source under standard names');
  eq(src.files.map((f) => f.url), ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'].map((x) => `${fake.origin}/demo/pbmc-10k-mtx/${x}`), 's3: file URLs');
  eq(src.files.every((f) => f.bytes > 0 && !f.file), true, 's3: sizes known from the listing, no File');
  picker.expandMtx();
  eq(picker.mtxView.short, false, 's3: Change opens the selects');
  picker.setRole('barcodes', 'features.tsv.gz');
  eq([picker.mtxView.model.blocked, picker.source], ['Features and barcodes are the same file', null], 's3: same file twice blocks Open');
  picker.setRole('barcodes', '');
  eq(picker.mtxView.model.blocked, 'Choose the barcodes file', 's3: unset role blocks Open');
  picker.setRole('barcodes', 'barcodes.tsv.gz');
  eq(picker.source.kind, 'mtx', 's3: fixed again');

  // GSM prefix: names map to the standard ones
  await listed('GSM5123-pbmc/');
  await s3.selectHere();
  eq(picker.source.files.map((f) => [f.name, f.url.split('/').pop()]), [['matrix.mtx.gz', 'GSM5123_matrix.mtx.gz'], ['features.tsv.gz', 'GSM5123_features.tsv.gz'], ['barcodes.tsv.gz', 'GSM5123_barcodes.tsv.gz']], 's3: prefixed files staged under standard names');
  // Maybe: a role missing, selects open, reason shown
  await listed('pbmc-5k-mtx/');
  eq(s3.bar, { kind: 'maybe', text: 'Maybe 10x mtx', action: 'Choose files' }, 's3: bar for a Maybe folder');
  await s3.selectHere();
  eq([picker.mtxView.short, picker.mtxView.model.blocked, picker.source], [false, 'Choose the barcodes file', null], 's3: Maybe folder opens the selects, Open blocked');
  eq(picker.mtxView.options, ['features.tsv.gz', 'matrix.mtx.gz'], 's3: selects list the folder files');
  // renamed: only the matrix is recognized; the user assigns the rest
  await listed('pbmc-renamed/');
  await s3.selectHere();
  eq(picker.mtxView.model.blocked, 'Choose the features and barcodes files', 's3: renamed folder, two roles to choose');
  picker.setRole('features', 'genes_renamed.tsv.gz');
  picker.setRole('barcodes', 'cells.tsv.gz');
  eq([picker.mtxView.model.blocked, picker.source.files.map((f) => [f.name, f.url.split('/').pop()])], ['', [['matrix.mtx.gz', 'counts.mtx.gz'], ['features.tsv.gz', 'genes_renamed.tsv.gz'], ['barcodes.tsv.gz', 'cells.tsv.gz']]], 's3: chosen files staged under standard names');
  // mixed compression
  await listed('mixed/');
  await s3.selectHere();
  eq(picker.mtxView.model.blocked, 'Features must be gzipped like the matrix', 's3: mixed compression named');
  // inside a .zarr there is no bar, and its files are not datasets
  await listed('lung-subset.zarr/');
  eq([s3.bar, s3.rows.some((r) => r.openable)], [null, false], 's3: no bar and nothing openable inside a .zarr');
  // up again
  await listed('');
  eq(s3.hereSelected, false, 's3: at the root the bar is gone');

  // pages
  await listed('samples/');
  eq([s3.loaded, s3.next !== null], [1000, true], 's3: samples page 1');
  await s3.loadMore();
  await s3.loadMore();
  eq([s3.loaded, s3.next], [2500, null], 's3: Load more adds the pages');
  s3.q = '_0007_';
  eq(s3.rows.map((r) => r.name), ['sample_0007_filtered.h5'], 's3: filter over the loaded pages');
  s3.q = '';
  await listed('');

  // errors
  s3.epBucket = 'locked';
  s3.list();
  await until(() => s3.status === 'error', 'locked');
  eq([s3.error.kind, s3.error.status, s3.error.code], ['denied', 403, 'AccessDenied'], 's3: 403 listing');
  eq(s3.recents[0].bucket, 'locked', 's3: a bucket that denies listing is still remembered');
  s3.epBucket = 'nobucket';
  s3.list();
  await until(() => s3.status === 'error' && s3.error.kind === 'not-found', 'nobucket');
  eq(s3.recents[0].bucket, 'locked', 's3: a bucket that does not exist is not remembered');
  s3.listRecent(s3.recents.find((r) => r.bucket === 'demo'));
  await until(() => s3.status === 'listed', 'recent click lists');
  eq([s3.loc.bucket, s3.rows.length > 0], ['demo', true], 's3: a recent bucket lists again');
  s3.removeRecent(s3.recents.find((r) => r.bucket === 'locked'));
  eq(s3.recents.map((r) => r.bucket), ['demo'], 's3: remove from recent');
  s3.epOpen = false;
  s3.input = 'definitely not a bucket!';
  s3.list();
  eq(s3.formError.length > 0, true, 's3: bad bucket text gives a terse reason');
  s3.input = `${fake.origin}/demo/`;
  eq(s3.recents.length, 1, 's3: nothing changed by the bad input');
  eq([lastUsed(1000, 1000 + 30_000), lastUsed(new Date(2026, 10, 12, 9).getTime(), new Date(2026, 10, 12, 15).getTime()), lastUsed(new Date(2026, 10, 11, 23).getTime(), new Date(2026, 10, 12, 8).getTime()), lastUsed(new Date(2026, 10, 1, 9).getTime(), new Date(2026, 10, 12, 8).getTime())], ['Just now', 'Today', 'Yesterday', '1 Nov'], 'recent: last used wording');

  // ---------- URL tab: a folder URL ----------
  picker.tab = 'url';
  picker.urlText = `${fake.origin}/demo/pbmc-10k-mtx/`;
  eq([picker.parts.fmt, picker.parts.name, picker.parts.ok], ['mtx', 'pbmc-10k-mtx', true], 'url: a trailing slash is a folder');
  eq(picker.checks.map((c) => [c.name, c.st]), [['Scheme', 'ok'], ['Suffix', 'ok'], ['CORS', 'todo'], ['Matrix', 'todo'], ['Features', 'todo'], ['Barcodes', 'todo']], 'url: folder checks before probing');
  eq(picker.checks[1].msg, 'Folder · probed for 10x mtx files by name', 'url: folder suffix text');
  eq([picker.mtxView, picker.source], [null, null], 'url: nothing selected before probing');
  await picker.checkUrl();
  eq(picker.checks.map((c) => [c.name, c.st, c.msg]).slice(2), [['CORS', 'ok', 'Origin allowed'], ['Matrix', 'ok', 'matrix.mtx.gz · found'], ['Features', 'ok', 'features.tsv.gz · found'], ['Barcodes', 'ok', 'barcodes.tsv.gz · found']], 'url: probed checks');
  eq([picker.urlOk, picker.mtxView.mode, picker.mtxView.short, picker.mtxView.model.blocked, picker.mtxView.name, picker.mtxView.where], [true, 'probe', false, '', 'pbmc-10k-mtx', `${fake.origin.replace('http://', '')}/demo/pbmc-10k-mtx/`], 'url: aside shows what probing found');
  src = picker.source;
  eq([src.kind, src.name, src.files.map((f) => f.name), src.files.every((f) => f.url.startsWith(`${fake.origin}/demo/pbmc-10k-mtx/`) && f.bytes > 0)], ['mtx', 'pbmc-10k-mtx', ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'], true], 'url: mtx source with download URLs and sizes');
  // a missing role fails its check only; the URL stays usable and the aside names it
  picker.urlText = `${fake.origin}/demo/pbmc-5k-mtx/`;
  await picker.checkUrl();
  eq(picker.checks.map((c) => [c.name, c.st, c.msg]).slice(2), [['CORS', 'ok', 'Origin allowed'], ['Matrix', 'ok', 'matrix.mtx.gz · found'], ['Features', 'ok', 'features.tsv.gz · found'], ['Barcodes', 'failed', 'barcodes.tsv(.gz) · not found']], 'url: a missing file');
  eq([picker.urlOk, picker.mtxView.model.blocked, picker.mtxView.tried.barcodes, picker.source], [true, 'Set the barcodes file name under Other file names', 'barcodes.tsv.gz', null], 'url: Missing <name>, reason under Open, no source');
  // Other file names
  picker.urlText = `${fake.origin}/demo/pbmc-renamed/`;
  await picker.checkUrl();
  eq(picker.mtxView.model.blocked, 'Set the matrix, features and barcodes file names under Other file names', 'url: renamed folder, nothing found by standard names');
  picker.urlNames.matrix = 'counts.mtx.gz';
  eq([picker.urlMtx, picker.mtxView], [null, null], 'url: typing a name invalidates the probe');
  eq(picker.unchecked, true, 'url: and it waits for a check');
  picker.urlNames.features = 'genes_renamed.tsv.gz';
  picker.urlNames.barcodes = 'cells.tsv.gz';
  await picker.checkUrl();
  eq(picker.checks.map((c) => [c.name, c.st, c.msg]).slice(3), [['Matrix', 'ok', 'counts.mtx.gz · found'], ['Features', 'ok', 'genes_renamed.tsv.gz · found'], ['Barcodes', 'ok', 'cells.tsv.gz · found']], 'url: typed names found');
  eq(picker.source.files.map((f) => [f.name, f.url.split('/').pop()]), [['matrix.mtx.gz', 'counts.mtx.gz'], ['features.tsv.gz', 'genes_renamed.tsv.gz'], ['barcodes.tsv.gz', 'cells.tsv.gz']], 'url: typed names staged under standard names');
  picker.urlNames.barcodes = 'nope.tsv.gz';
  await picker.checkUrl();
  eq([picker.checks.at(-1).msg, picker.mtxView.model.blocked, picker.mtxView.tried.barcodes], ['nope.tsv.gz · not found', 'Set the barcodes file name under Other file names', 'nope.tsv.gz'], 'url: a typed name that is not there');
  picker.useUrl(`${fake.origin}/locked/data/pbmc.h5ad`);
  eq([picker.tab, picker.parts.fmt, picker.urlNames, picker.urlNamesOpen], ['url', 'h5ad', { matrix: '', features: '', barcodes: '' }, false], 'url: Paste an object URL moves to the URL tab and clears the names');
  await picker.checkUrl();
  eq([picker.urlOk, picker.source.kind, picker.source.url.endsWith('/locked/data/pbmc.h5ad')], [true, 'url', true], 'url: object URL checks and opens as before');
  // early warning: the URL check's Content-Length (bytes) and the S3 listing's size feed the aside's line
  eq(picker.urlBytes, 10, 'url: the checked object reports its bytes (10)');
  eq(earlyWarning(picker.urlBytes), null, 'early: a 10-byte file shows no line');
  picker.urlText = `${fake.origin}/demo/huge-claimed.h5ad`;
  eq([picker.urlBytes, picker.urlSize], [0, ''], 'url: bytes are of the checked URL only, none before the check');
  await picker.checkUrl();
  eq([picker.urlBytes, earlyWarning(picker.urlBytes) !== null, earlyWarningText(earlyWarning(picker.urlBytes))], [400 * 2 ** 20, true, 'Likely too large · about 4.7 GB needed · 3.8 GB free'], 'early: URL tab, 400 MB Content-Length warns');
  picker.urlText = `${fake.origin}/demo/pbmc-10k_filtered.h5`;
  eq(picker.parts.fmt, 'h5', 'url: .h5 file');
  await picker.checkUrl();
  eq([picker.urlBytes, earlyWarning(picker.urlBytes)], [20, null], 'early: a small .h5 shows no line');
  picker.urlText = 'http://127.0.0.1:1/data/x.csv';
  eq([picker.parts.ok, picker.checks[1].msg], [false, 'Unsupported suffix · use .h5ad, .h5, .zarr or a 10x mtx folder'], 'url: a file with another suffix is not a folder');
  picker.urlText = 'http://127.0.0.1:1';
  eq(picker.parts.fmt, '', 'url: a bare host is not a folder');
  picker.urlText = 'http://127.0.0.1:1/atlas.zarr/';
  eq(picker.parts.fmt, 'zarr', 'url: .zarr/ stays a Zarr');
  picker.urlText = 'http://127.0.0.1:1/data/dir?x=1#y';
  eq(picker.parts.fmt, 'mtx', 'url: a path without a suffix (query ignored) is a folder');

  // ---------- remote 10x mtx: size check from the matrix header, download at Open (mock backend) ----------
  await runtime.boot();
  picker.tab = 'url';
  picker.urlText = `${fake.origin}/demo/pbmc-10k-mtx/`;
  picker.urlNames = { matrix: '', features: '', barcodes: '' };
  await picker.checkUrl();
  const stageCalls = [];
  const realCall = runtime.backend.call.bind(runtime.backend);
  runtime.backend.call = (method, params, opts) => (stageCalls.push(method), realCall(method, params, opts));
  await dataset.prepare(picker.source);
  let pend = dataset.pending;
  eq([pend.deferred, pend.phase, pend.staged.path, pend.staged.bytes > 0, stageCalls], [true, 'check', '', true, []], 'mtx remote: the size check shows from the header, nothing staged or inspected');
  eq([pend.info.format, pend.info.n_obs, pend.info.n_vars, pend.info.matrices[0].nnz > 1000, pend.info.missing, pend.info.bytes === pend.staged.bytes], ['mtx', 300, 400, true, [], true], 'mtx remote: shape from the header, cells = columns');
  eq(fake.requests.some((r) => r === 'GET /demo/pbmc-10k-mtx/matrix.mtx.gz'), true, 'mtx remote: the matrix was asked for (Range)');
  const seen = [];
  const watch = setInterval(() => pend.dl && seen.push(pend.dl.done / (pend.dl.total ?? 1)), 5);
  const opened = await dataset.openPending(null, 'standard').catch((e) => e);
  clearInterval(watch);
  eq(opened instanceof Error ? opened.message : opened.n_obs > 0, true, 'mtx remote: Open stages, inspects and opens');
  eq(stageCalls.slice(0, 3), ['dataset.stage', 'dataset.inspect', 'dataset.open'], 'mtx remote: stage, then inspect the staged folder, then open');
  eq([pend.staged.path !== '', pend.info.n_obs, pend.dl, pend.stages.map((s) => s.label)[0], pend.stages.map((s) => s.label)[1]], [true, 9000, null, 'Downloading', 'Reading 10x mtx'], 'mtx remote: the staged folder\'s own shape replaces the header\'s; stages Downloading, Reading 10x mtx');
  eq(seen.length > 0 && seen.every((x) => x >= 0 && x <= 1), true, 'mtx remote: download progress reached the pending state');
  eq([pend.stages[0].secs != null, pend.stageSecs > 0], [true, true], 'mtx remote: the Downloading stage has its time');
  dataset.close();
  // a header that can't be read (404): the old way, download first, then check
  stageCalls.length = 0;
  const bad = { kind: 'mtx', name: 'gone-mtx', files: ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'].map((name) => ({ name, url: `${fake.origin}/demo/gone/${name}` })) };
  await dataset.prepare(bad);
  eq([dataset.pending.deferred, dataset.pending.staged.path !== '', stageCalls.slice(0, 2)], [false, true, ['dataset.stage', 'dataset.inspect']], 'mtx remote: an unreadable header falls back to staging first');
  dataset.close();
  // a local folder keeps today's flow: staged before the size check, no header request
  stageCalls.length = 0;
  const before = fake.requests.length;
  await dataset.prepare({ kind: 'mtx', name: 'local-mtx', files: ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz'].map((name) => ({ name, file: new File([new Uint8Array(3)], name) })) });
  eq([dataset.pending.deferred, stageCalls.slice(0, 2), fake.requests.length], [false, ['dataset.stage', 'dataset.inspect'], before], 'mtx local: staged first, no request');
  dataset.close();

  // ---------- Local tab ----------
  const F = (path, size = 3) => ({ path, file: new File([new Uint8Array(size)], path.split('/').pop()) });
  const dir = (name, paths) => ({ name, files: paths.map((p) => F(p)), bytes: paths.length * 3 });
  picker.tab = 'local';
  picker.setDir(dir('filtered', ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz']));
  eq([picker.localMtx.name, picker.localMtx.det.status, picker.mtxView.short, picker.mtxView.where, picker.dir], ['filtered', 'mtx', true, '', null], 'local: detected folder, collapsed');
  src = picker.source;
  eq([src.kind, src.where, src.files.map((f) => [f.name, f.file instanceof File, f.url])], ['mtx', undefined, [['matrix.mtx.gz', true, undefined], ['features.tsv.gz', true, undefined], ['barcodes.tsv.gz', true, undefined]]], 'local: source carries the Files, no URLs');
  picker.setDir(dir('GSM5123_pbmc', ['GSM5123_matrix.mtx', 'GSM5123_genes.tsv', 'GSM5123_barcodes.tsv', 'GSM5123_meta.csv']));
  eq(picker.source.files.map((f) => f.name), ['matrix.mtx', 'genes.tsv', 'barcodes.tsv'], 'local: plain prefixed set -> legacy names');
  picker.setDir(dir('odd', ['counts.mtx.gz', 'g.tsv.gz', 'cells.tsv.gz']));
  eq([picker.localMtx.det.status, picker.mtxView.short, picker.mtxView.model.blocked, picker.source], ['maybe', false, 'Choose the features and barcodes files', null], 'local: Maybe folder, selects open, blocked');
  picker.setDir(dir('study', ['notes.txt', 's1/matrix.mtx.gz', 's1/features.tsv.gz', 's1/barcodes.tsv.gz', 's2/matrix.mtx.gz']));
  eq([picker.localMtx.name, picker.localMtx.det.status], ['s1', 'mtx'], 'local: a study folder picks the first complete mtx folder inside');
  picker.setDir(dir('pbmc.zarr', ['zarr.json', 'X/zarr.json']));
  eq([picker.localMtx, picker.dir.name, picker.source.kind], [null, 'pbmc.zarr', 'dir'], 'local: a .zarr stays a Zarr store');
  picker.setDir(dir('photos', ['a.jpg', 'b.jpg']));
  eq([picker.localMtx, picker.dir.name, picker.source], [null, 'photos', null], 'local: any other folder is kept (the card says no) and gives no source');
  picker.setFile(new File(['x'], 'a.h5ad'));
  eq([picker.localMtx, picker.dir, picker.source.kind], [null, null, 'file'], 'local: a file replaces a folder');
  picker.setDir(dir('filtered', ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz']));
  picker.setFile(null);
  eq([picker.localMtx, picker.source], [null, null], 'local: Remove clears a folder');

  console.log(`ok · ${n} checks on the picker state against the fake S3 at ${fake.origin} (${fake.requests.length} requests)`);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await fake.close();
  process.exit(process.exitCode ?? 0); // the shared clock's interval keeps node alive
}
