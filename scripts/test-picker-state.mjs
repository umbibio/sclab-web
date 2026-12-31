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
const { picker, datasetReaders, fmtLong, serverFiles, s3, lastUsed, earlyWarning, earlyWarningText, dataset, runtime, s3conn, TableBrowser, OTHER, URL_SOURCE, URL_INVALID, isTableUrl, errorPanel, conn } = await import(pathToFileURL(join(out, 'state.js')).href);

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
  eq(picker.tab, 'local', 'picker: no folder picker (node): opens on the Single dataset tab');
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
  eq(s3.loaded, 14, 's3: item count (10 folders, 4 files)');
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
  // the source remembers the S3 folder it was picked in; the open dataset hands it to the table browser
  const demoDir = (prefix) => ({ endpoint: fake.origin, bucket: 'demo', prefix, style: 'path' });
  eq(picker.source.s3, demoDir(''), 's3: an object source records its folder');
  dataset.source = picker.source;
  eq(dataset.s3Dir, demoDir(''), 'dataset: s3Dir of an S3 object');
  dataset.source = { kind: 'url', url: 'https://example.org/a.h5ad' };
  eq(dataset.s3Dir, null, 'dataset: s3Dir of a plain URL');
  dataset.source = { kind: 'file', file: new File(['x'], 'a.h5ad') };
  eq(dataset.s3Dir, null, 'dataset: s3Dir of a local file');
  dataset.source = null;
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
  eq(picker.source.s3, demoDir('pbmc-10k-mtx/'), 's3: an mtx source records its folder');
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

  // ---------- Attach Metadata: table files, S3 connections, the table browser ----------
  eq(['a.csv', 'B.TSV', 'c.txt', 'd.csv.gz', 'x.gz', 'e.xlsx', 'f.h5ad', 'g.md', 'h.csv.bak', 'csv'].map(conn.isTableFile), [true, true, true, true, true, true, false, false, false, false], 'tables: csv, tsv, txt, gz and xlsx are tables');
  const fl = [{ name: 'old', prefix: 'tables/old/' }];
  const fi = [['README.md', 1], ['a.csv', 2], ['b.h5ad', 3], ['Z.xlsx', 4]].map(([name, size]) => ({ name, key: `tables/${name}`, size, modified: '2026-11-02T10:00:00.000Z' }));
  let tr = conn.tableRows(fl, fi, '');
  eq([tr.rows.map((r) => [r.name, r.kind, r.live]), tr.hasLive, tr.rows[2].modified], [[['old', 'dir', true], ['README.md', 'file', false], ['a.csv', 'file', true], ['b.h5ad', 'file', false], ['Z.xlsx', 'file', true]], true, '2026-11-02'], 'tables: rows are folders first, only tables live, date cut to the day');
  eq(conn.tableRows(fl, fi, ' Z.X ').rows.map((r) => r.name), ['Z.xlsx'], 'tables: the filter is case-insensitive');
  tr = conn.tableRows([], fi.filter((f) => !conn.isTableFile(f.name)), '');
  eq([tr.rows.length, tr.hasLive], [2, false], 'tables: a folder of non-tables has nothing live ("No tables in this folder")');
  tr = conn.tableRows(fl, fi, 'nomatch');
  eq([tr.rows.length, tr.hasLive], [0, true], 'tables: a filter without a match keeps hasLive ("No matches in this folder")');

  // the connection list: pure operations
  const at0 = 1_000;
  let cl = [];
  const r1 = conn.addBucket(cl, 's3://my-bucket/some/prefix/', '', at0);
  eq(r1.list.map((c) => [c.bucket, c.endpoint, c.style, c.at]), [['my-bucket', 'https://my-bucket.s3.amazonaws.com', 'virtual', at0]], 'conn: add drops the prefix, AWS virtual-host');
  cl = r1.list;
  eq(conn.addBucket(cl, 'my-bucket', '', at0 + 1), { error: 'Already in the list' }, 'conn: the same bucket again');
  eq(conn.addBucket(cl, 'https://s3.us-west-2.amazonaws.com/my-bucket/x', '', at0 + 1), { error: 'Already in the list' }, 'conn: the same AWS bucket in another region');
  eq(typeof conn.addBucket(cl, '!! nope', '', at0).error, 'string', "conn: not a bucket gives parseBucket's reason");
  eq('error' in conn.addBucket(cl, 'my-bucket', 'https://s3.example.org', at0), false, 'conn: the same name on another server is another bucket');
  cl = conn.addBucket(cl, 'my-bucket', 'https://s3.example.org', at0 + 5).list;
  eq(cl.map((c) => [c.bucket, conn.endpointHost(c.endpoint, c.bucket), c.at]), [['my-bucket', 's3.example.org', at0 + 5], ['my-bucket', 's3.amazonaws.com', at0]], 'conn: new buckets go first; the virtual-host host shows without the bucket');
  eq(cl.map(conn.connLabel), ['my-bucket · s3.example.org', 'my-bucket'], 'conn: select label names a non-AWS host');
  eq(new Set(cl.map(conn.bucketId)).size, 2, 'conn: bucket ids differ per server');
  cl = conn.touch(cl, { endpoint: 'https://my-bucket.s3.eu-west-1.amazonaws.com', bucket: 'my-bucket', style: 'virtual' }, at0 + 9);
  eq(cl.map((c) => [conn.endpointHost(c.endpoint, c.bucket), c.at]), [['s3.eu-west-1.amazonaws.com', at0 + 9], ['s3.example.org', at0 + 5]], 'conn: touch moves a bucket first and takes its newest region');
  eq(conn.removeBucket(cl, cl[1]).map((c) => c.at), [at0 + 9], 'conn: remove');
  eq(conn.removeBucket([], cl[0]), [], 'conn: remove from an empty list');
  eq(conn.newest([{ at: 3, bucket: 'a' }, { at: 9, bucket: 'b' }, { at: 5, bucket: 'c' }]).bucket, 'b', 'conn: newest by time, not by position');
  const org = { endpoint: 'https://data.s3.amazonaws.com', bucket: 'data', prefix: 'MCA/', style: 'virtual' };
  eq([conn.startPlace(org, cl).kind, conn.startPlace(null, cl).kind, conn.startPlace(null, []).kind], ['dataset', 'bucket', 'other'], 'start: the dataset folder, else the newest bucket, else Other bucket');
  eq(conn.startPlace(null, cl).conn.at, at0 + 9, 'start: the bucket is the most recently used');
  eq(
    [conn.atFolder(org, org), conn.atFolder({ ...org, prefix: '' }, org), conn.atFolder({ ...org, endpoint: 'https://s3.us-east-2.amazonaws.com' }, org), conn.atFolder({ ...org, bucket: 'other' }, org), conn.atFolder(null, org), conn.atFolder(org, null)],
    [true, false, true, false, false, false],
    'start: "Dataset folder" is the same bucket and folder',
  );

  // the connection store: persisted, Add / Remove
  eq(s3conn.list.map((c) => c.bucket).sort(), ['demo', 'locked'], 'store: buckets opened in the picker joined the list');
  eq(JSON.parse(store.get('sclab.s3.buckets')).map((c) => c.bucket).sort(), ['demo', 'locked'], 'store: persisted');
  eq(s3conn.add('demo', fake.origin), 'Already in the list', 'store: Add of a listed bucket');
  eq(s3conn.add('!! nope', ''), conn.addBucket([], '!! nope', '', 0).error, 'store: Add of a bad name gives the reason');
  eq([s3conn.add('s3://tmp-bucket/x', fake.origin), s3conn.list[0].bucket, s3conn.list.length], ['', 'tmp-bucket', 3], 'store: Add puts the bucket first');
  s3conn.remove(s3conn.list[0]);
  eq([s3conn.list.map((c) => c.bucket).sort(), JSON.parse(store.get('sclab.s3.buckets')).length], [['demo', 'locked'], 2], 'store: Remove, at once, persisted');

  // the table browser, no dataset from S3, no kernel: opens on URL (the browser has no Local here); sources run Server, Web, S3
  let tb = new TableBrowser(null);
  tb.start();
  eq([tb.mode, tb.bucket === URL_SOURCE, tb.status, tb.other], ['url', true, 'idle', false], 'browser: no dataset and no kernel opens on URL');
  eq([tb.options.map((o) => o.value === OTHER ? 'other' : o.value === URL_SOURCE ? 'url' : 'bucket'), tb.options[0].label], [['url', 'bucket', 'bucket', 'other'], 'URL'], 'browser: URL, the configured buckets, then Other bucket…');
  eq(tb.groups.map((g) => [g.label, g.options.length]), [['Web', 1], ['S3', 3]], 'browser: Source options grouped Web (URL) then S3 (buckets, Other bucket…), no divider, no Server without a kernel');
  tb.pickBucket(conn.bucketId({ endpoint: fake.origin, bucket: 'demo' }));
  await until(() => tb.status === 'listed', 'table browser: start listing');
  eq([tb.loc.bucket, tb.loc.prefix, tb.other, tb.bucket === conn.bucketId(tb.loc), tb.atDataset, tb.datasetLink], ['demo', '', false, true, false, false], "browser: a bucket opens at its root");
  tb.go('tables/');
  await until(() => tb.status === 'listed' && tb.loc.prefix === 'tables/', 'table browser: tables/');
  eq(
    tb.table.rows.map((r) => [r.name, r.live]),
    [['old', true], ['README.md', false], ['batch-info.xlsx', true], ['cell_annotations.csv', true], ['cell_annotations.csv.gz', true], ['donors.tsv', true], ['notes.txt', true], ['pbmc-12k.h5ad', false]],
    'browser: tables are live, other files greyed out',
  );
  eq(tb.crumbs.map((c) => c.label), ['demo', 'tables'], 'browser: breadcrumb');
  tb.click(tb.table.rows.find((r) => r.name === 'README.md'));
  eq(tb.sel, '', 'browser: a greyed-out file is not selectable');
  eq(tb.choose('tables/README.md'), null, 'browser: Use table refuses a non-table');
  tb.click(tb.table.rows.find((r) => r.name === 'cell_annotations.csv'));
  eq(tb.sel, 'tables/cell_annotations.csv', 'browser: a click selects a table');
  tb.q = 'ANNOT';
  eq([tb.table.rows.map((r) => r.name), tb.count], [['cell_annotations.csv', 'cell_annotations.csv.gz'], '2 of 8 items'], 'browser: filter and count line');
  tb.q = '';
  eq(tb.count, '8 items', 'browser: count line');
  const pick = tb.choose();
  eq(pick, { kind: 'url', url: `${fake.origin}/demo/tables/cell_annotations.csv`, name: 'cell_annotations.csv', where: 's3 · demo/tables/' }, 'browser: Use table gives the object URL, name and source line');
  const body = await (await fetch(pick.url)).text();
  eq([body.split('\n')[0], body.split('\n').length], ['barcode,cell_type,donor', 302], 'browser: the URL downloads the synthetic table');
  tb.click(tb.table.rows.find((r) => r.name === 'old'));
  await until(() => tb.status === 'listed' && tb.loc.prefix === 'tables/old/', 'table browser: into a folder');
  eq([tb.sel, tb.table.rows.map((r) => r.name)], ['', ['cell_annotations.2023.csv']], 'browser: a folder click opens it and clears the selection');
  // gz files count as tables, a .zarr folder lists its folders
  tb.go('pbmc-10k-mtx/');
  await until(() => tb.status === 'listed' && tb.loc.prefix === 'pbmc-10k-mtx/', 'table browser: mtx folder');
  eq([tb.table.hasLive, tb.table.rows.filter((r) => r.live).length], [true, 3], 'browser: the .gz files of an mtx folder are offered as tables');
  tb.go('lung-subset.zarr/');
  await until(() => tb.status === 'listed' && tb.loc.prefix === 'lung-subset.zarr/', 'table browser: zarr folder');
  eq([tb.table.rows.map((r) => [r.name, r.kind, r.live])], [[['X', 'dir', true], ['obs', 'dir', true], ['zarr.json', 'file', false]]], 'browser: a folder with no table files has only folders to open ("No tables" once the folders are gone)');

  // the open dataset came from S3: starts in its folder, with the tag; the link goes back there
  tb = new TableBrowser(demoDir('tables/'));
  tb.start();
  await until(() => tb.status === 'listed', 'table browser: dataset folder');
  eq([tb.loc.prefix, tb.atDataset, tb.datasetLink], ['tables/', true, false], 'browser: starts in the dataset folder, tagged');
  tb.go('');
  await until(() => tb.status === 'listed' && tb.loc.prefix === '', 'table browser: root');
  eq([tb.atDataset, tb.datasetLink], [false, true], 'browser: elsewhere shows the Dataset folder link');
  tb.goDataset();
  await until(() => tb.status === 'listed' && tb.loc.prefix === 'tables/', 'table browser: back to the dataset folder');
  eq([tb.atDataset, tb.datasetLink], [true, false], 'browser: the link goes back to the dataset folder');
  // a dataset's bucket that is not in the list (removed in Settings) still shows in the select
  s3conn.remove(s3conn.list.find((c) => c.bucket === 'locked'));
  tb = new TableBrowser({ endpoint: fake.origin, bucket: 'locked', prefix: '', style: 'path' });
  tb.start();
  await until(() => tb.status === 'error', 'table browser: locked');
  eq([tb.options.map((o) => o.label.split(' ')[0]), tb.bucket === conn.bucketId(tb.loc)], [['URL', 'demo', 'locked', 'Other'], true], 'browser: the bucket shown joins the select');
  eq([errorPanel(tb.error, tb.loc).title, errorPanel(tb.error, tb.loc).paste], ["Can't list · bucket doesn't allow this site", true], 'browser: a denied listing reads as not allowed');

  // the URL source: one field, Use table for a valid address, the address as given
  tb = new TableBrowser(null);
  tb.pickBucket(URL_SOURCE);
  eq([tb.mode, tb.bucket === URL_SOURCE, tb.canUse, tb.urlError, tb.state, tb.locked], ['url', true, false, '', 'idle', false], 'url: Use table is off until an address is typed, nothing is said before the field is left');
  tb.urlText = 'ftp://x/a.csv';
  tb.urlTouched = true;
  eq([tb.canUse, tb.urlError, tb.choose()], [false, URL_INVALID, null], 'url: a wrong address on blur or Enter says so, nothing is used');
  eq(URL_INVALID, 'Use an https:// address', 'url: the wording');
  tb.urlText = '  https://example.org/files/metadata.tsv.gz?sig=1  ';
  eq([tb.canUse, tb.urlError, tb.choose()], [true, '', { kind: 'url', url: 'https://example.org/files/metadata.tsv.gz?sig=1', name: '', where: '' }], 'url: a valid address enables Use table and is used as given (name left to the download)');
  tb.urlText = 'https://example.org/notes.pdf';
  eq(tb.canUse, true, 'url: a wrong extension is allowed (the reading error covers it)');
  eq([isTableUrl('https://a'), isTableUrl('http://a/b.csv'), isTableUrl('https://'), isTableUrl('https://a b'), isTableUrl('s3://b/k.csv'), isTableUrl('')], [true, true, false, false, false, false], 'url: what counts as an address');
  // the table in use came from a URL: the dialog opens on it, filled; any other start place stays
  tb = new TableBrowser(demoDir('tables/'), null, 'https://example.org/m.csv');
  tb.start();
  eq([tb.mode, tb.urlText, tb.canUse, tb.bucket === URL_SOURCE, tb.urlError], ['url', 'https://example.org/m.csv', true, true, ''], 'url: opens on URL with the field filled');
  tb.pickBucket(conn.bucketId({ endpoint: fake.origin, bucket: 'demo' }));
  await until(() => tb.mode === 's3' && tb.status === 'listed', 'url: back to a bucket');
  eq([tb.mode, tb.canUse], ['s3', false], 'url: another source leaves the URL source');

  // no buckets: Other bucket…
  for (const c of s3conn.list.slice()) s3conn.remove(c);
  tb = new TableBrowser(null);
  tb.start();
  eq([tb.mode, tb.options.map((o) => o.value)], ['url', [URL_SOURCE, OTHER]], 'browser: no buckets still opens on URL, Other bucket… after it');
  tb.pickBucket(OTHER);
  eq([tb.other, tb.status, tb.bucket], [true, 'idle', OTHER], 'browser: Other bucket… shows the form');
  await tb.list();
  eq(tb.formError, 'Enter a bucket name', 'other: List needs a name');
  tb.otName = 'definitely not a bucket!';
  await tb.list();
  eq([tb.formError.length > 0, tb.status], [true, 'idle'], 'other: bad text gives a reason and lists nothing');
  tb.otName = 'nobucket';
  tb.otEp = fake.origin;
  await tb.list();
  eq([tb.other, tb.status, tb.error.kind, tb.formError, s3conn.list.length], [true, 'error', 'not-found', '', 0], 'other: a bucket that does not exist stays in the form and is not added');
  eq([errorPanel(tb.error, tb.loc).title, errorPanel(tb.error, tb.loc).sub], ['Bucket not found · check the name and endpoint', `NoSuchBucket · nobucket at ${new URL(fake.origin).host}`], 'other: NoSuchBucket panel');
  tb.otName = 'locked';
  await tb.list();
  eq([tb.other, tb.error.kind, s3conn.list.length], [true, 'denied', 0], 'other: a denied listing stays in the form, not added');
  tb.otName = 's3://demo/tables/';
  await tb.list();
  eq([tb.other, tb.status, tb.loc.prefix, tb.otName, s3conn.list.map((c) => c.bucket), tb.bucket === conn.bucketId(tb.loc)], [false, 'listed', 'tables/', '', ['demo'], true], 'other: a found bucket joins the list and shows its folder');
  tb.pickBucket(OTHER);
  eq([tb.other, tb.status, tb.loc, tb.sel], [true, 'idle', null, ''], 'other: choosing Other bucket… clears the listing');
  tb.pickBucket(conn.bucketId(s3conn.list[0]));
  await until(() => tb.status === 'listed', 'table browser: pick a bucket');
  eq([tb.other, tb.loc.bucket, tb.loc.prefix], [false, 'demo', ''], 'browser: picking a configured bucket opens its root');

  // ---------- URL tab: a folder URL ----------
  picker.tab = 'url';
  picker.urlText = `${fake.origin}/demo/pbmc-10k-mtx/`;
  eq([picker.parts.fmt, picker.parts.name, picker.parts.ok], ['mtx', 'pbmc-10k-mtx', true], 'url: a trailing slash is a folder');
  eq(picker.checks.map((c) => [c.name, c.st]), [['Scheme', 'ok'], ['Suffix', 'ok'], ['CORS', 'todo'], ['Matrix', 'todo'], ['Features', 'todo'], ['Barcodes', 'todo']], 'url: folder checks before probing');
  eq(picker.checks[1].msg, 'Folder · checked for 10x mtx files by name', 'url: folder suffix text');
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
  eq([picker.urlBytes, earlyWarning(picker.urlBytes) !== null, earlyWarningText(earlyWarning(picker.urlBytes))], [400 * 2 ** 20, true, 'Likely too large · about 5.0\u00a0GB needed · 4.1\u00a0GB free'], 'early: URL tab, 400 MB Content-Length warns');
  picker.urlText = `${fake.origin}/demo/pbmc-10k_filtered.h5`;
  eq(picker.parts.fmt, 'h5', 'url: .h5 file');
  await picker.checkUrl();
  eq([picker.urlBytes, earlyWarning(picker.urlBytes)], [20, null], 'early: a small .h5 shows no line');
  picker.urlText = 'http://127.0.0.1:1/data/x.csv';
  eq([picker.parts.ok, picker.checks[1].msg], [false, 'Unsupported file type · use .h5ad, .h5, .zarr or a 10x mtx folder'], 'url: a file with another suffix is not a folder');
  picker.urlText = 'http://127.0.0.1:1';
  eq(picker.parts.fmt, '', 'url: a bare host is not a folder');
  picker.urlText = 'http://127.0.0.1:1/atlas.zarr/';
  eq(picker.parts.fmt, 'zarr', 'url: .zarr/ stays a Zarr');
  picker.urlText = 'http://127.0.0.1:1/data/dir?x=1#y';
  eq(picker.parts.fmt, 'mtx', 'url: a path without a suffix (query ignored) is a folder');
  // a Zarr store whatever its name: the folder's zarr.json found first, then a Zarr (sclab's format="zarr")
  const CONS = JSON.stringify({ zarr_format: 3, node_type: 'group', consolidated_metadata: { kind: 'inline', must_understand: false, metadata: {} } });
  fake.objects.demo.set('stores/atlas-v2/zarr.json', Buffer.from(CONS));
  fake.objects.demo.set('stores/bare-v2/zarr.json', Buffer.from('{"zarr_format":3,"node_type":"group"}'));
  for (const url of [`${fake.origin}/demo/stores/atlas-v2`, `${fake.origin}/demo/stores/atlas-v2/`]) {
    picker.urlText = url;
    eq(picker.parts.fmt, 'mtx', `url: ${url.slice(-9)} is a folder until checked`);
    await picker.checkUrl();
    eq([picker.zarrAt, picker.parts.fmt, picker.parts.name, picker.checks[1].msg, picker.urlOk, picker.urlSize], [url, 'zarr', 'atlas-v2', 'Zarr store (v3)', true, 'Not reported · many files'], `url: ${url.slice(-9)}: a Zarr store found at the folder`);
    eq(picker.checks.map((c) => [c.name, c.st, c.msg]).slice(2), [['Reachable', 'ok', 'Zarr consolidated metadata found'], ['CORS', 'ok', 'Origin allowed']], 'url: the Zarr checks, no 10x mtx files probed');
    eq(picker.source, { kind: 'url', url, name: 'atlas-v2', format: 'zarr' }, 'url: its source is a Zarr store (format "zarr")');
  }
  picker.urlText = `${fake.origin}/demo/stores/bare-v2`;
  await picker.checkUrl();
  eq([picker.parts.fmt, picker.checks[2].msg, picker.urlOk, picker.source], ['zarr', 'No consolidated metadata · write with sclab.io.write_web_zarr', false, null], 'url: a store without consolidated metadata: refused as a .zarr is');
  picker.urlText = `${fake.origin}/demo/pbmc-10k-mtx`;
  await picker.checkUrl();
  eq([picker.parts.fmt, picker.urlOk], ['mtx', true], 'url: no zarr.json: the 10x mtx folder as before');
  picker.urlText = `${fake.origin}/demo/lung-subset.zarr`;
  await picker.checkUrl();
  eq(picker.source, null, 'url: a .zarr without consolidated metadata opens nothing');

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
  picker.setDir(dir('atlas-v2', ['zarr.json', 'X/zarr.json', 'obs/zarr.json']));
  eq([picker.localMtx, picker.dir.name, picker.source.kind, picker.source.name], [null, 'atlas-v2', 'dir', 'atlas-v2'], 'local: a folder holding zarr.json is a Zarr store whatever its name');
  picker.setDir(dir('old-v2', ['.zmetadata', '.zgroup', 'X/.zarray']));
  eq([picker.localMtx, picker.source.kind], [null, 'dir'], 'local: a v2 store (.zmetadata) too');
  picker.setDir(dir('photos', ['a.jpg', 'b.jpg']));
  eq([picker.localMtx, picker.dir.name, picker.source], [null, 'photos', null], 'local: any other folder is kept (the card says no) and gives no source');
  picker.setFile(new File(['x'], 'a.h5ad'));
  eq([picker.localMtx, picker.dir, picker.source.kind], [null, null, 'file'], 'local: a file replaces a folder');
  // an .h5 shorter than its superblock says (version 2, end of file 9,000,000) is refused; a whole one is not
  const h5 = new Uint8Array(48);
  h5.set([0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a, 2, 8, 8]);
  new DataView(h5.buffer).setUint32(28, 9_000_000, true);
  picker.setFile(new File([h5, new Uint8Array(5_000_000)], 'cut.h5'));
  await until(() => picker.fileProblem, 'local: a short .h5 is found');
  eq(picker.fileProblem, 'File incomplete · 5 of 9\u00a0MB · copy it again from its source', 'local: a short .h5 says so');
  picker.setFile(new File([h5, new Uint8Array(9_000_000 - 48)], 'whole.h5ad'));
  eq(picker.fileProblem, '', 'local: the next file starts clean');
  await new Promise((r) => setTimeout(r, 50));
  eq(picker.fileProblem, '', 'local: a whole file has no problem');
  picker.setFile(null);
  picker.setDir(dir('filtered', ['matrix.mtx.gz', 'features.tsv.gz', 'barcodes.tsv.gz']));
  picker.setFile(null);
  eq([picker.localMtx, picker.source], [null, null], 'local: Remove clears a folder');

  // ---------- sclab dev77: a plugin's dataset type (the mock lists ".plugdata"), opened in full like a .h5ad ----------
  const PLUG = 'Plug data .plugdata · sclab_plugdata';
  eq(datasetReaders.formats, [{ suffix: '.plugdata', label: PLUG }], 'plugin type: set from env.info readers at boot');
  eq([datasetReaders.of('A/CELLS.PLUGDATA')?.suffix, datasetReaders.of('x.plugdata.h5ad'), datasetReaders.of('x.h5ad'), datasetReaders.accept], ['.plugdata', null, null, '.plugdata'], 'plugin type: by suffix, any case; sclab\'s own first');
  picker.tab = 'url';
  picker.urlText = 'http://127.0.0.1:1/data/cells.plugdata?sig=1';
  eq([picker.parts.fmt, picker.parts.ok, picker.parts.name, picker.checks[1].msg, fmtLong('plugin', picker.parts.path)], ['plugin', true, 'cells.plugdata', PLUG, PLUG], 'url: a plugin\'s type passes the suffix check, named');
  picker.urlText = 'http://127.0.0.1:1/data/cells.unknowndata';
  eq([picker.parts.ok, picker.checks[1].msg], [false, 'Unsupported file type · use .h5ad, .h5, .zarr or a 10x mtx folder'], 'url: a type no plugin reads stays refused');
  picker.tab = 'local';
  picker.setFile(new File(['x'], 'cells.PLUGDATA'));
  eq([picker.source?.kind, picker.source?.file.name], ['file', 'cells.PLUGDATA'], 'local: a plugin\'s type is a file source');
  picker.setFile(new File(['x'], 'cells.unknowndata'));
  eq(picker.source, null, 'local: an unknown type gives no source');
  picker.setDir(dir('cells.plugdata', ['a.csv']));
  eq(picker.source, null, 'local: a folder named as a plugin type is not one (plugin types are files)');
  picker.setFile(null);
  // S3: a listing's file of a plugin type is openable, its suffix the badge (".md" made one here)
  picker.tab = 's3';
  datasetReaders.set({ adata: ['.h5', '.h5ad', '.zarr', '.plugdata', '.md'], table: [], labels: { '.md': 'Markdown .md · mdplug' } });
  await listed('tables/');
  const md = s3.rows.find((r) => r.name === 'README.md');
  eq([md.badge, md.fmt, md.openable, s3.rows.find((r) => r.name === 'notes.txt').openable], ['.md', 'plugin', true, false], 's3: a plugin type\'s row');
  s3.select(md);
  eq([picker.s3Object.fmt, picker.source.kind, picker.source.url.endsWith('/demo/tables/README.md'), fmtLong(picker.s3Object.fmt, picker.s3Object.name)], ['plugin', 'url', true, 'Markdown .md · mdplug'], 's3: opened by URL, named');
  datasetReaders.set({ adata: ['.h5', '.h5ad', '.zarr', '.plugdata'], table: [], labels: { '.plugdata': PLUG } });
  eq(s3.rows.find((r) => r.name === 'README.md').openable, false, 's3: the type gone with its plugin (another backend)');
  picker.setS3Object(null);
  // Server files: a plugin type's file is selectable, its suffix the badge
  serverFiles.files = [{ name: 'cells.plugdata', path: 'data/cells.plugdata', size: 3, modified: '' }, { name: 'notes.unknowndata', path: 'data/notes.unknowndata', size: 3, modified: '' }];
  eq(serverFiles.rows.map((r) => [r.name, r.badge, r.fmt, r.openable]), [['cells.plugdata', '.plugdata', 'plugin', true], ['notes.unknowndata', '', '', false]], 'server: a plugin type\'s row');
  serverFiles.files = [];
  // the size check names it (dataset.inspect format "plugin") and Open reads it in full
  stageCalls.length = 0;
  await dataset.prepare({ kind: 'file', file: new File(['x'], 'cells.plugdata') });
  pend = dataset.pending;
  eq([pend.info.format, pend.info.format_label, pend.phase, stageCalls.slice(0, 2)], ['plugin', PLUG, 'check', ['dataset.stage', 'dataset.inspect']], 'plugin type: staged, inspected, the size check (not view only)');
  const plugOpened = await dataset.openPending(null, 'standard');
  eq([plugOpened.n_obs > 0, stageCalls.includes('dataset.open'), stageCalls.includes('dataset.view'), dataset.lazy], [true, true, false, null], 'plugin type: opened in full');
  dataset.close();

  console.log(`ok · ${n} checks on the picker state against the fake S3 at ${fake.origin} (${fake.requests.length} requests)`);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await fake.close();
  process.exit(process.exitCode ?? 0); // the shared clock's interval keeps node alive
}
