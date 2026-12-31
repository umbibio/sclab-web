// The Datasets page (docs/contracts/datasets-page.md; Mockups layouts/datasets-page-mock.md), with the mock backend,
// rendered to HTML (SSR) between store calls:
//   1. migration: browser copies stored before records appear as Stored entries, nothing lost;
//   2. the list partition: every row in exactly one of Open · Stored · Not stored, segments and counts;
//   3. the dataset view's tabs: Summary (default) · Info · Samples · History · Storage;
//   4. a raw file re-saved (other bytes, the same content) is recognized by its content signature, info restored;
//   5. "Differs from the raw source · Update source · Keep";
//   6. an ordinary save keeps the entry (content_history grows, the id stays); a save under a new name makes a new
//      entry derived from it ("processed");
//   7. Unload keeps the browser copy: the dataset becomes Stored and stays in the list;
//   8. attaching a table goes through the column picker with nothing ticked; Add on open for a dataset not open;
//   9. records Export / Import (Replace, Skip existing), no secrets, tokens or presigned URLs in the export;
//  10. the visual review's fixes: Info edits made while Stored written on Load (values only, not an obs summary);
//      Unload of a dataset with no browser copy writes one (Stored); Open… applies Add on open and the open
//      dataset's picker starts with nothing ticked; Source file not found kept; S3 sources ("Source in S3", Open
//      source again: the S3 dialog on the bucket); Samples species and strain; Info's species lookup on a dataset not open
//      (rows, a new species of Mine in the record, the replace ask, not in your library; Samples unchanged); Duplicate of stored data asks nothing;
//  11. sclab dev97: a large store opened in view only is not signed (no hash, no signature); loaded, it is signed
//      (lineage.read refresh) and then matched by its content to its raw entry;
//  12. Start over… in the row ⋯ and the dataset view ⋯ (after Duplicate, above the divider): on for the current dataset
//      (opens the dialog), off with History's reason when that is off, "Load it first" on one not loaded, "Open it
//      first" on one open beside the current (a kernel).
//
//   node scripts/test-datasets-page-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'datasets-page-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.59') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/datasets-page-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {}, set download(v) {}, set href(v) {} }), body: { appendChild() {} } };
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};
Object.defineProperty(globalThis.navigator, 'storage', { value: { persisted: async () => true, persist: async () => true }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, datasetsPage: dp, records, RECORDS_KEY, runtime, steps, toasts, openPending, openView, DatasetsPage, ColumnPicker, s3connect, dsInfo, copyId, startOver, SO_TEXT, StartOverDialog } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 20000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · cur ${datasets.current?.name} · busy ${steps.busy}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/class="svelte-[a-z0-9]+ /g, 'class="').replace(/<!--[\s\S]*?-->/g, '');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const lastToast = () => toasts.msgs.at(-1)?.text.replace(/\u00a0/g, ' ');
const section = (name) => console.log(`ok ${name}`);
const idle = () => !steps.busy && !dataset.pending && !records.busy;
const settle = async () => {
  await until(idle, 'idle');
  await records.idle();
};
const rec = (name) => datasets.list.find((d) => d.name === name);
const entryOf = (name) => records.get(rec(name)?.entry);
const byName = (name) => records.list.find((e) => e.name === name);
const rowsIn = (h, sec) => {
  const a = h.indexOf(`data-dsp-section="${sec}"`);
  if (a < 0) return [];
  const b = h.indexOf('data-dsp-section=', a + 10);
  return [...h.slice(a, b < 0 ? undefined : b).matchAll(/data-dsp-row="([^"]+)"/g)].map((m) => m[1]);
};
/** a picked file; `#mock-content:<key>[ raw]` is the content the mock reads (its signature), the rest only its bytes */
const file = (name, key, extra = '') => new File([`#mock-content:${key}\n${extra}`], name, { lastModified: 1 });
async function openFile(f) {
  await dataset.prepare({ kind: 'file', file: f });
  await openPending(null);
  await until(() => idle() && datasets.current?.source?.file === f, `open ${f.name}`);
  await settle();
  return datasets.current;
}

await runtime.boot();
records.load();

// ================================================================ 1. migration
{
  // a copy stored before this version: no records
  const old = await openFile(file('legacy.h5ad', 'legacy'));
  await runtime.backend.call('snapshot.save', { id: 'ds-legacy', dir: 'datasets', meta: { name: 'legacy-copy', n_obs: 100, n_vars: 50 } });
  // forget the records and the session (a page from before records)
  records.list = [];
  store.delete(RECORDS_KEY);
  await datasets.doRemove([old.id]);
  await settle();
  records.list = [];
  records.save();
  eq(records.list.length, 0, 'no records before migration');
  await dp.refresh();
  const e = records.list.find((x) => x.copy?.id === 'ds-legacy');
  ok(e, 'the stored copy became an entry');
  eq([e.name, e.shape, dp.rowOf(e).section], ['legacy-copy', [100, 50], 'stored'], 'its name, shape, section');
  await dp.refresh();
  eq(records.list.filter((x) => x.copy?.id === 'ds-legacy').length, 1, 'migrated once');
  ok(JSON.parse(store.get(RECORDS_KEY)).records.some((x) => x.copy?.id === 'ds-legacy'), 'persisted');
  section('1. migration');
}

// ================================================================ 2. the list partition
{
  const a = await openFile(file('alpha.h5ad', 'alpha'));
  await datasets.writeCopy?.(a);
  await settle();
  const b = await openFile(file('beta.h5ad', 'beta'));
  await settle();
  // a record only: an entry with neither data nor a source
  records.import([{ ...records.get(b.entry), id: 'urn:uuid:00000000-0000-4000-8000-000000000001', name: 'gone', copy: null, source: null, lineage: { ...records.get(b.entry).lineage, id: 'urn:uuid:00000000-0000-4000-8000-000000000001' } }], 'skip');
  const rows = dp.rows;
  const secs = dp.sections;
  eq(secs.map((s) => s.id), ['open', 'stored', 'notStored'], 'three sections');
  eq(secs.reduce((k, s) => k + s.n, 0), rows.length, 'the sections hold every row');
  const ids = secs.flatMap((s) => s.rows.map((r) => r.id));
  eq(new Set(ids).size, ids.length, 'no row in two sections');
  const where = (name) => rows.find((r) => r.name === name)?.section;
  // one dataset in memory (the mock, as Pyodide): opening beta parked alpha in its browser copy
  eq([where(a.name), where(b.name), where('legacy-copy'), where('gone')], ['stored', 'open', 'stored', 'notStored'], 'open, stored, record only');
  eq(dp.counts, { all: rows.length, open: 1, stored: 2, notStored: 1 }, 'segment counts');
  let h = html(DatasetsPage);
  eq(rowsIn(h, 'open').length + rowsIn(h, 'stored').length + rowsIn(h, 'notStored').length, rows.length, 'rendered: every row once');
  has(text(h), 'No data · record only', 'the record-only tag');
  dp.seg = 'stored';
  h = html(DatasetsPage);
  eq([rowsIn(h, 'open').length, rowsIn(h, 'stored').length], [0, 2], 'the Stored segment shows only its section');
  dp.seg = 'all';
  dp.query = 'zzz';
  has(text(html(DatasetsPage)), 'No datasets match', 'no match');
  dp.query = '';
  section('2. the list partition');
}

// ================================================================ 3. the tabs
{
  const r = datasets.current;
  dp.show(r.entry);
  eq(dp.tab, 'summary', 'Summary is the default');
  let h = html(DatasetsPage);
  const t = text(h);
  for (const w of ['Summary', 'Info', 'Samples', 'History', 'Storage']) has(h, `data-dsv-tab="${w.toLowerCase()}"`, `tab ${w}`);
  has(h, 'data-dsv-panel="summary"', 'the Summary panel');
  has(t, 'Overview', 'Summary: Overview');
  has(t, 'Lineage', 'Summary: Lineage');
  has(t, 'Attachable tables', 'Summary: Attachable tables');
  const want = { info: 'Species in sample', samples: '', history: 'Open', storage: 'Browser copy' };
  for (const [tab, w] of Object.entries(want)) {
    dp.show(r.entry, tab);
    await settle();
    h = html(DatasetsPage);
    has(h, `data-dsv-panel="${tab}"`, `the ${tab} panel`);
    if (w) has(text(h), w, `${tab}: ${w}`);
  }
  dp.back();
  has(html(DatasetsPage), 'data-datasets-page', 'back to the list');
  section('3. the tabs');
}

// ================================================================ 4. a re-saved raw file is recognized
{
  const first = await openFile(file('pbmc_raw.h5ad', 'pbmc raw', 'first bytes'));
  const e = records.get(first.entry);
  ok(e.raw, 'opened with no steps: a raw source');
  eq(e.lineage.schema, 'sclab.lineage/1', 'the lineage schema');
  ok(/^urn:uuid:/.test(e.lineage.id) && /^cs1:[0-9a-f]{64}$/.test(e.lineage.content_signature), 'id and cs1 signature');
  ok(/^[0-9a-f]{64}$/.test(e.lineage.sources[0].file_sha256), 'the file hash');
  eq([e.lineage.activity.type, e.lineage.content_history.length, e.lineage.content_history[0].content_signature, e.lineage.sources[0].id], ['load', 1, e.lineage.content_signature, `urn:sha256:${e.lineage.sources[0].file_sha256}`], 'sclab shapes: activity load, content_history starts with the creation signature, the source id');
  records.setInfo(e.id, { title: 'PBMC raw' }, false);
  // a new session (a reload): the session dataset is gone, its record stays
  const kept = JSON.parse(JSON.stringify(records.get(e.id)));
  await datasets.doRemove([first.id]);
  await settle();
  records.import([kept], 'skip');
  const count = records.list.length;
  const again = await openFile(file('pbmc_10k_v3.h5ad', 'pbmc raw', 'other bytes, the same content'));
  eq(again.entry, e.id, 'the same entry');
  eq(records.list.length, count, 'no new entry');
  ok(/^Recognized pbmc_10k_v3\.h5ad · opened [A-Z][a-z]{2} \d+ as pbmc_raw · info restored$/.test(lastToast()), `the toast (${lastToast()})`);
  eq(records.get(e.id).name, 'pbmc_raw', 'the entry keeps its name');
  eq(records.get(e.id).lineage.sources.length, 2, 'the re-saved file joins its sources');
  ok(records.get(e.id).events.at(-1).details.includes('recognized as pbmc_raw'), 'the History event');
  ok(dp.rowOf(records.get(e.id)).src.startsWith('pbmc_10k_v3.h5ad'), 'Source shows the new file');
  section('4. a re-saved raw file is recognized by signature');
}

// ================================================================ 6. ordinary save vs save as new
{
  const r = datasets.current;
  const raw = records.get(r.entry);
  // an ordinary save (the same name): the same entry, the id stays
  const id0 = raw.lineage.id;
  for (const h of steps.exportedHooks) h('pbmc_raw.h5ad');
  await settle();
  eq(records.get(r.entry).lineage.id, id0, 'ordinary save: the id stays');
  eq(r.entry, raw.id, 'ordinary save: the same entry');
  const before = records.list.length;
  for (const h of steps.exportedHooks) h('pbmc-12k.h5ad');
  await settle();
  eq(records.list.length, before + 1, 'save as: one new entry');
  const made = records.get(r.entry);
  eq(made.name, 'pbmc-12k', 'named after the file');
  eq(r.name, 'pbmc-12k', 'the session dataset takes the name');
  ok(made.lineage.id !== id0, 'save as: a new id');
  eq([made.lineage.derived_from[0].id, made.lineage.derived_from[0].relation], [id0, 'processed'], 'derived from the old id');
  eq([made.lineage.activity.type, made.lineage.derived_from[0].cells], ['save_as', null], 'activity save_as');
  eq(records.get(raw.id).name, 'pbmc_raw', 'the raw record stays');
  eq(dp.rowOf(made).line, 'from pbmc_raw · 1 step', 'the line under the name (the info restored: one Edit Dataset Info step)');
  // sclab dev97's save_as fills its steps (the app adds none): the History entries run under the old id, both ends in
  const st = made.lineage.derived_from[0].steps;
  const hist = dataset.summary.history;
  eq([st?.from, st?.to, st?.history_hash], [0, hist.length - 1, made.lineage.content_history.at(-1).history_hash], "save as: sclab's steps, from the load to the last entry");
  section('6. save as new vs ordinary save');
}

// ================================================================ 7. unload → Stored
{
  const r = datasets.current;
  await datasets.writeCopy?.(r);
  await settle();
  const e = records.get(r.entry);
  ok(e.copy, 'it has a browser copy');
  const count = dp.rows.length;
  await datasets.unload(r.id);
  await until(() => !datasets.isOpen(r), 'unloaded');
  await settle();
  eq(dp.rows.length, count, 'it stays in the list');
  const row = dp.rowOf(records.get(e.id));
  eq([row.status, row.section], ['stored', 'stored'], 'Stored');
  ok(records.get(e.id).copy, 'the copy is kept');
  eq(dp.action(row).label, 'Load', 'its action: Load');
  section('7. unload → Stored');
}

// ================================================================ 5. differs from the raw source
{
  const made = byName('pbmc-12k');
  records.setInfo(made.id, { title: 'PBMC 12k processed' }, false);
  const row = () => dp.rowOf(records.get(made.id));
  ok(dp.differs(row()), 'differs');
  dp.show(made.id, 'info');
  // not open: the Info tab shows the entry's info
  let h = html(DatasetsPage);
  has(text(h), 'Differs from the raw source · Update source · Keep', 'the line');
  dp.keepInfo(row());
  ok(!dp.differs(row()), 'Keep hides it');
  records.setInfo(byName('pbmc_raw').id, { title: 'PBMC raw v2' }, false);
  ok(dp.differs(row()), 'the raw source changed: it shows again');
  records.setInfo(made.id, { title: 'PBMC 12k v2' }, false);
  dp.updateSource(row());
  eq(lastToast(), 'Updated pbmc_raw info', 'Update source toast');
  eq(byName('pbmc_raw').info.title, 'PBMC 12k v2', 'the raw record took the info');
  ok(!dp.differs(row()), 'Update source hides it');
  dp.back();
  section('5. differs from the raw source');
}

// ================================================================ 8. attach through the picker
{
  const r = await openFile(file('pool.h5ad', 'pool'));
  const e = records.get(r.entry);
  const barcodes = (dataset.summary.obs_names ?? []).slice(0, 3);
  runtime.backend.tables.set('/files/lab.csv', `barcode,cell_type,leiden\n${(barcodes.length ? barcodes : ['AAAC-1', 'AAAG-1']).map((b, i) => `${b},T${i},${i}`).join('\n')}\n`);
  records.noteTable(e.id, { path: '/files/lab.csv', name: 'lab.csv' });
  const row = dp.rowOf(records.get(e.id));
  await dp.openPicker(row, { path: '/files/lab.csv', name: 'lab.csv' });
  await until(() => dp.picker?.data || dp.picker?.error, 'the columns');
  eq(dp.picker.ticked, [], 'nothing ticked');
  eq(dp.pickerGo, { label: 'Attach columns', off: true }, 'the button is off');
  let h = html(ColumnPicker);
  has(text(h), 'Columns from lab.csv', 'the title');
  hasnt(h, ' checked', 'no box ticked');
  has(text(h), 'in dataset', 'leiden is in the dataset');
  ok(!dp.pickable('leiden'), 'a column in the dataset is off');
  has(text(h), 'Replace', 'its values differ: Replace offered');
  dp.toggleReplace('leiden');
  eq([dp.picker.ticked, dp.pickerGo.label], [['leiden'], 'Attach 1 column'], 'Replace ticks it, counted');
  dp.toggleReplace('leiden');
  eq(dp.picker.ticked, [], 'Replace off: unticked');
  dp.toggleCol('cell_type');
  eq(dp.pickerGo.label, 'Attach 1 column', 'one ticked');
  dp.toggleCol('cell_type');
  dp.selectNew();
  eq(dp.picker.ticked, ['cell_type'], 'Select new columns');
  dp.clearPicks();
  eq(dp.picker.ticked, [], 'Clear');
  dp.toggleCol('cell_type');
  await dp.confirmPicker();
  await settle();
  eq(lastToast(), 'Attached 1 column from lab.csv', 'attached');
  const step = dataset.summary.history.filter((h) => /^attach[_ ]metadata$/i.test(h.step)).at(-1);
  eq(step?.params?.columns, ['cell_type'], 'one Attach Metadata step with the ticked column');
  ok(records.get(e.id).tables.find((t) => t.path === '/files/lab.csv')?.attached, 'the table is marked attached');

  // not open: Add on open
  const other = dp.rowOf(byName('pbmc-12k'));
  ok(other.status !== 'open', 'pbmc-12k is not open');
  await dp.openPicker(other, { path: '/files/lab.csv', name: 'lab.csv' });
  eq([dp.picker.open, dp.picker.ticked, dp.pickerGo.label], [false, [], 'Add on open'], 'Add on open, nothing ticked');
  dp.picker.data = { name: 'lab.csv', on: 'barcode', n_rows: 2, matched: 2, total: 2, columns: [{ name: 'cell_type', type: 'category', samples: ['T0'], in_dataset: false, differs: false }] };
  dp.toggleCol('cell_type');
  eq(dp.pickerGo.label, 'Add on open · 1 column', 'Add on open · 1 column');
  await dp.confirmPicker();
  eq(byName('pbmc-12k').pending, [{ path: '/files/lab.csv', name: 'lab.csv', columns: ['cell_type'], replace: [] }], 'the choice kept');
  dp.show(byName('pbmc-12k').id);
  has(text(html(DatasetsPage)), 'Add on open: cell_type from lab.csv ·', 'the Summary line');
  await dp.openPicker(dp.rowOf(byName('pbmc-12k')), { path: '/files/lab.csv', name: 'lab.csv' });
  eq(dp.picker.ticked, ['cell_type'], 'reopened: the earlier choice ticked');
  dp.picker.ticked = [];
  eq(dp.pickerGo, { label: 'Clear choice', off: false }, 'Clear choice');
  await dp.confirmPicker();
  eq(byName('pbmc-12k').pending, [], 'cleared');
  // Load applies the choice: one Attach Metadata step per table
  records.setPending(byName('pbmc-12k').id, { path: '/files/lab.csv', name: 'lab.csv', columns: ['cell_type'], replace: [] }, '/files/lab.csv');
  await dp.load(dp.rowOf(byName('pbmc-12k')));
  await until(() => lastToast() === 'Loaded pbmc-12k · attached 1 column from lab.csv', 'Load with Add on open');
  await settle();
  eq(datasets.current.entry, byName('pbmc-12k').id, 'pbmc-12k is current');
  eq(byName('pbmc-12k').pending, [], 'the choice used');
  ok(dataset.summary.history.some((h) => /^attach[_ ]metadata$/i.test(h.step) && h.params.columns?.[0] === 'cell_type'), 'attached on load');
  dp.back();
  section('8. attach through the picker, nothing ticked');
}

// ================================================================ 9. records export / import, no secrets
{
  const e = records.list[0];
  records.update(e.id, {
    source: { kind: 'url', label: 'https://bucket.example/x.h5ad?X-Amz-Signature=SIGSECRET&X-Amz-Credential=AKIAEXAMPLE' },
    info: { title: 'T', secret_access_key: 'SECRETKEY', nested: { session_token: 'TOKENVALUE', ok: 'kept' } },
    tables: [{ path: 's3://user:pw@bucket/t.csv?sig=PRESIGNED', name: 't.csv' }],
  });
  const textOut = dp.exportText();
  for (const s of ['SIGSECRET', 'AKIAEXAMPLE', 'SECRETKEY', 'TOKENVALUE', 'PRESIGNED', 'user:pw', 'X-Amz']) hasnt(textOut, s, `export: no ${s}`);
  has(textOut, '"kept"', 'other info stays');
  const doc = JSON.parse(textOut);
  eq(doc.format, 'sclab-records/1', 'the format');
  eq(doc.records.length, records.list.length, 'every entry');
  ok(doc.records.every((x) => x.copy === null), 'no browser copies in the export');
  dp.exportRecords();
  eq(lastToast(), `Exported ${records.list.length} records`, 'Export toast');

  dp.importText(textOut);
  eq(dp.confirm.kind, 'import', 'the confirm');
  has(text(html(DatasetsPage)), `Import records for ${records.list.length} datasets?`, 'the confirm title');
  dp.doImport('skip');
  eq(lastToast(), `Imported 0 records · skipped ${records.list.length}`, 'Skip existing');
  const all = records.list.length;
  records.list = records.list.slice(0, 1);
  dp.importText(textOut);
  dp.doImport('replace');
  eq(records.list.length, all, 'imported back');
  eq(lastToast(), `Imported ${all} records · replaced 1`, 'Replace toast');
  let threw = '';
  try {
    dp.importText('{"format":"x"}');
  } catch (err) {
    threw = err.message;
  }
  eq(threw, 'Not a records file · choose a sclab-records.json file', 'a wrong file');
  section('9. records export / import, no secrets');
}

// ================================================================ 10. the visual review's fixes
{
  // Info edits made while Stored are written into the data on Load (an obs column's summary is not sent)
  const alpha = byName('alpha');
  eq(dp.rowOf(alpha).status, 'stored', 'alpha is stored');
  records.update(alpha.id, (x) => void (x.info = { ...(x.info ?? {}), cell_type: { values: { T: 3 }, n_values: 1, missing: 0 } }));
  records.setInfo(alpha.id, { title: 'Synthetic pilot', tissue: 'blood' });
  ok(records.get(alpha.id).infoEdits?.title === 'Synthetic pilot', 'the edit is kept for the next load');
  await dp.load(dp.rowOf(records.get(alpha.id)));
  await until(() => datasets.current?.entry === alpha.id, 'alpha loaded');
  await until(() => !records.get(alpha.id).infoEdits, 'edits written');
  await settle();
  const edit = dataset.summary.history.filter((h) => /dataset[_ ]info/i.test(h.step)).at(-1);
  eq([edit?.params?.info?.title, edit?.params?.info?.tissue, 'cell_type' in (edit?.params?.info ?? {})], ['Synthetic pilot', 'blood', false], 'one Edit Dataset Info step with the edits, no summary');
  eq(dsInfo.info.title, 'Synthetic pilot', 'the data holds them');

  // Unload of a dataset with no browser copy: written first, then Stored
  const g = await openFile(file('gamma.h5ad', 'gamma'));
  eq(records.get(g.entry).copy, null, 'gamma has no browser copy');
  await datasets.unload(g.id);
  await until(() => !datasets.isOpen(g), 'gamma unloaded');
  await settle();
  const gRow = dp.rowOf(records.get(g.entry));
  eq([gRow.status, !!records.get(g.entry).copy], ['stored', true], 'Unload wrote the copy: Stored');

  // Open… (a record only) applies Add on open; the open dataset's picker starts with nothing ticked
  const gone = byName('gone');
  records.setPending(gone.id, { path: '/files/lab.csv', name: 'lab.csv', columns: ['cell_type'], replace: [] }, '/files/lab.csv');
  dp.openFile(dp.rowOf(records.get(gone.id)));
  await openFile(file('gone-again.h5ad', 'gone again'));
  await until(() => lastToast() === 'Loaded gone · attached 1 column from lab.csv', 'Open… with Add on open');
  await settle();
  eq(records.get(gone.id).pending, [], 'Open…: the choice used');
  records.setPending(gone.id, { path: '/files/lab.csv', name: 'lab.csv', columns: ['cell_type'], replace: [] }, '/files/lab.csv');
  await dp.openPicker(dp.rowOf(records.get(gone.id)), { path: '/files/lab.csv', name: 'lab.csv' });
  eq([dp.picker.open, dp.picker.ticked], [true, []], 'open: nothing ticked, an earlier choice or not');
  ok(dp.picker.data?.columns.some((c) => c.name === 'cell_type' && c.in_dataset) && !dp.pickable('cell_type'), 'a column in the dataset is off');
  dp.picker = null;
  records.setPending(gone.id, null, '/files/lab.csv');

  // Source file not found: a source that can't be read again is marked, and kept past a reload
  const lost = { ...JSON.parse(JSON.stringify(records.get(gone.id))), id: 'urn:uuid:00000000-0000-4000-8000-000000000002', name: 'far-away', copy: null, source: { kind: 'url', label: 'far.h5ad', url: 'https://example.org/far.h5ad' } };
  lost.lineage.id = lost.id;
  records.import([lost], 'skip');
  eq(dp.rowOf(records.get(lost.id)).status, 'available', 'a URL source: available');
  const prep = dataset.prepare;
  // a Zarr store at an address without .zarr: its record keeps format "zarr", and loading it again passes it on
  const atlas = 'https://example.org/datasets/atlas-v2';
  eq(U.entrySource({ kind: 'url', url: atlas, name: 'atlas-v2', linked: true, format: 'zarr' }), { kind: 'url', label: 'atlas-v2', url: atlas, format: 'zarr' }, 'a Zarr store without .zarr: its record keeps format "zarr"');
  records.update(lost.id, { source: { kind: 'url', label: 'atlas-v2', url: atlas, format: 'zarr' } });
  let again = null;
  dataset.prepare = async (src) => {
    again = src;
    throw new Error('404');
  };
  await dp.load(dp.rowOf(records.get(lost.id)));
  datasets.loaderOpen = false;
  records.expect = null;
  eq(again, { kind: 'url', url: atlas, name: 'atlas-v2', format: 'zarr' }, 'read again as a Zarr store (format "zarr")');
  records.update(lost.id, { sourceMissing: undefined, source: { kind: 'url', label: 'far.h5ad', url: 'https://example.org/far.h5ad' } });
  eq(dp.rowOf(records.get(lost.id)).status, 'available', 'back to the URL source');
  dataset.prepare = async () => {
    throw new Error('404');
  };
  await dp.load(dp.rowOf(records.get(lost.id)));
  dataset.prepare = prep;
  datasets.loaderOpen = false;
  records.expect = null;
  eq(dp.rowOf(records.get(lost.id)).status, 'source-missing', 'unreadable: Source file not found');
  records.load();
  eq(dp.rowOf(records.get(lost.id)).status, 'source-missing', 'kept past a reload');
  has(text(html(DatasetsPage)), 'Source file not found', 'the tag shows');

  // S3: "Not stored · source in S3", Open source again opens the S3 dialog on the bucket and folder
  records.update(lost.id, { sourceMissing: undefined, source: { kind: 's3', label: 's3://lab-data/lung/far.h5ad' } });
  const s3row = dp.rowOf(records.get(lost.id));
  eq(s3row.status, 's3', 'an S3 source');
  const act = dp.action(s3row);
  eq([act.short, act.label], ['Open source', 'Open source again'], 'the row button and its tooltip');
  const h = html(DatasetsPage);
  has(text(h), 'Source in S3', 'the short tag');
  has(h, 'title="Not stored · source in S3"', 'the full tag as tooltip');
  has(h, 'title="Open source again"', 'the button tooltip');
  await dp.openSourceAgain(s3row);
  eq(s3connect.form?.bucket, 's3://lab-data/lung/', 'the S3 dialog on the bucket and folder');
  ok(!JSON.stringify(records.get(lost.id)).match(/secret|token/i), 'no secret kept');
  s3connect.close();

  // Samples: species and strain per sample (a sample can hold several species, a strain belongs to a species)
  records.update(lost.id, (x) => {
    x.info = { organisms: [{ organism: 'Homo sapiens' }, { organism: 'Toxoplasma gondii' }] };
    x.samples = { col: 'sample_id', rows: [{ id: 's1', strain: '', cells: 10 }, { id: 's2', strain: '', cells: 12 }] };
    x.sampleSpecies = undefined;
    x.infoEdits = undefined;
  });
  let row = dp.rowOf(records.get(lost.id));
  eq(dp.sampleSpecies(row, 's2'), [{ species: 'Homo sapiens' }, { species: 'Toxoplasma gondii' }], 'default: every species in Info, no strain');
  dp.show(lost.id, 'samples');
  let sh = html(DatasetsPage);
  has(text(sh), 'Species and strain', 'the column');
  has(sh, 'aria-label="Select s1"', 'a row checkbox');
  has(sh, 'aria-label="Select all samples"', 'the header checkbox');
  ok(!/<select[^>]*species|name="strain-/.test(sh), 'no select or input in the rows');
  has(text(sh), 'T. gondii', 'chips');
  dp.openPop(row, ['s1']);
  eq(dp.pop.rows.map((r) => [r.species, r.on, r.strain]), [['Homo sapiens', true, ''], ['Toxoplasma gondii', true, '']], 'the popover: one row per species in Info');
  has(text(html(DatasetsPage)), 'Apply', 'its Apply');
  dp.pop.rows[1].strain = 'RH';
  await dp.applyPop(row);
  row = dp.rowOf(records.get(lost.id));
  eq(records.get(lost.id).sampleSpecies.s1, [{ species: 'Homo sapiens' }, { species: 'Toxoplasma gondii', strain: 'RH' }], 'kept per sample');
  eq(records.get(lost.id).infoEdits?.strain, { from: 'sample_id', map: { s1: 'RH', s2: null } }, 'one strain per sample: obs strain, written on the next load');
  has(text(html(DatasetsPage)), 'T. gondii · RH', 'the chip with its strain');
  // the bar on the samples ticked
  dp.togglePick('s1');
  dp.togglePick('s2');
  has(text(html(DatasetsPage)), 'Set species and strain for 2 samples…', 'the bar');
  dp.openPop(row, dp.picked, '');
  eq(dp.pop.rows.map((r) => [r.on, r.strain]), [[true, ''], [true, '']], 'both: every species, strains differ (blank)');
  dp.pop.rows[0].on = false;
  await dp.applyPop(row);
  row = dp.rowOf(records.get(lost.id));
  eq([dp.sampleSpecies(row, 's1'), dp.sampleSpecies(row, 's2'), dp.picked], [[{ species: 'Toxoplasma gondii' }], [{ species: 'Toxoplasma gondii' }], []], 'the bar sets them all');
  // two strains on one sample: kept here only, obs strain untouched
  const before = records.get(lost.id).infoEdits?.strain;
  dp.openPop(row, ['s1']);
  Object.assign(dp.pop.rows[0], { on: true, strain: 'HFF' });
  dp.pop.rows[1].strain = 'RH';
  await dp.applyPop(row);
  row = dp.rowOf(records.get(lost.id));
  eq([dp.sampleSpecies(row, 's1').length, records.get(lost.id).infoEdits?.strain], [2, before], 'two strains on a sample: in the record only');
  // Escape closes the popover only (the dataset view stays), then the checklist, then the view goes back
  dp.openPop(row, ['s1']);
  eq([dp.escape(), dp.pop, dp.view], [true, null, lost.id], 'Escape: the popover closes, the view stays');
  dsInfo.checkOpen = true;
  eq([dp.escape(), dsInfo.checkOpen, dp.view], [true, false, lost.id], 'Escape: the checklist closes, the view stays');
  // removing a species in Info that samples use asks; Cancel keeps it
  const orgs2 = [{ organism: 'Homo sapiens' }, { organism: 'Toxoplasma gondii' }];
  const setBefore = structuredClone(records.get(lost.id).sampleSpecies);
  let removed = false;
  const dropTg = () => ((removed = true), records.setInfo(lost.id, { organisms: [{ organism: 'Homo sapiens' }] }, true));
  const putBack = () => records.setInfo(lost.id, { organisms: orgs2 }, true);
  dp.removeSpecies(row, 'Toxoplasma gondii', 'Toxoplasma gondii', dropTg, putBack);
  eq([dp.confirm?.kind, dp.confirmView?.title, dp.confirmView?.buttons.map((b) => b.label), removed], ['species', '2 samples use Toxoplasma gondii · remove it from them too?', ['Cancel', 'Remove'], false], 'removing a used species asks: Cancel / Remove');
  eq([dp.escape(), dp.confirm, dp.view, removed], [true, null, lost.id, false], 'Escape (or Cancel): the confirm closes, the species stays');
  dp.removeSpecies(row, 'Toxoplasma gondii', 'Toxoplasma gondii', dropTg, putBack);
  dp.confirmView.buttons.at(-1).run();
  await settle();
  row = dp.rowOf(records.get(lost.id));
  ok(removed && !dp.sampleSpecies(row, 's1').some((x) => x.species === 'Toxoplasma gondii') && dp.sampleSpecies(row, 's2').length === 0, 'removed, and from the samples');
  const undoToast = toasts.msgs.at(-1);
  eq([undoToast.text, undoToast.act?.label], ['Removed Toxoplasma gondii', 'Undo'], 'the toast "Removed Toxoplasma gondii · Undo"');
  undoToast.act.run();
  await settle();
  eq([records.get(lost.id).info.organisms, records.get(lost.id).sampleSpecies], [orgs2, setBefore], 'Undo: Info and every sample (strains too) as before');
  row = dp.rowOf(records.get(lost.id));
  await dp.setSamples(row, { s2: [{ species: 'Toxoplasma gondii' }] });
  row = dp.rowOf(records.get(lost.id));
  dp.removeSpecies(row, 'Homo sapiens', 'Homo sapiens', () => {});
  eq(dp.confirmView?.title, '1 sample uses Homo sapiens · remove it from that sample too?', 'singular');
  dp.confirm = null;
  records.update(lost.id, (x) => void (x.info = { organisms: [] }));
  has(text(html(DatasetsPage)), 'No species · add them in Info', 'no species in Info');
  hasnt(text(html(DatasetsPage)), 'Not set', 'never Not set');
  // Info › Species in sample as a lookup (Mockups layouts/specs/organism-lookup.md) on a dataset not open: rows from the
  // record, a new species of Mine kept in the record, the replace ask, the not-in-library state; Samples unchanged
  {
    const { speciesField: spf, genomeStore } = U;
    spf.fetch = async () => {
      throw new Error('no request in this test');
    };
    const count = (h, s) => h.split(s).length - 1;
    const r = () => dp.rowOf(records.get(lost.id));
    records.update(lost.id, (x) => {
      x.info = { organisms: [{ organism: 'Homo sapiens' }, { organism: 'Toxoplasma gondii', strain: 'RH' }] };
      x.sampleSpecies = undefined;
    });
    dp.show(lost.id, 'info');
    let ih = html(DatasetsPage);
    eq([count(ih, 'data-spf-species='), count(ih, 'name="strain-'), count(ih, 'aria-label="Remove ')], [2, 2, 2], 'rows, not chips: each with Strain and ×');
    for (const s of ['value="Homo sapiens"', 'value="Toxoplasma gondii"', 'value="RH"', '>NCBITaxon:9606</span>', '>NCBITaxon:5811</span>', 'data-spf-add']) has(ih, s, `a row: ${s}`);
    hasnt(ih, '<select class="field" data-sc="field" name="species-', 'no species select');
    // a new species: Use '…', added as Mine, kept in the record
    spf.addRow(r());
    spf.type(r(), 2, 'Cryptosporidium parvum');
    await spf.choose(r(), spf.view(r()).newRow);
    eq(records.get(lost.id).info.organisms, [{ organism: 'Homo sapiens' }, { organism: 'Toxoplasma gondii', strain: 'RH' }, { organism: 'organism:Cryptosporidium-parvum' }], 'kept in the record');
    eq(genomeStore.user.organisms.map((o) => [o.id, o.name, o.taxon_id]), [['organism:Cryptosporidium-parvum', 'Cryptosporidium parvum', undefined]], 'the library: Mine, no taxon ID');
    ih = html(DatasetsPage);
    has(text(ih), 'Add taxon ID', 'Add taxon ID in the tag\'s place');
    // Samples, unchanged: one popover row per species in Info, the chips' short names
    await dp.setSamples(r(), { s1: [{ species: 'Homo sapiens' }, { species: 'Toxoplasma gondii', strain: 'RH' }, { species: 'organism:Cryptosporidium-parvum' }] });
    dp.show(lost.id, 'samples');
    const sh = html(DatasetsPage);
    for (const c of ['Human', 'T. gondii · RH', 'C. parvum']) has(text(sh), c, `Samples: the chip ${c}`);
    ok(!/<select[^>]*species|name="strain-|data-spf-/.test(sh), 'Samples: no lookup in the rows');
    dp.openPop(r(), ['s2']);
    eq(dp.pop.rows.map((x) => x.species), ['Homo sapiens', 'Toxoplasma gondii', 'organism:Cryptosporidium-parvum'], 'the popover: one row per species in Info');
    dp.pop = null;
    // replacing a species that 2 samples use: the × ask first; Cancel keeps it; Remove replaces it (strain cleared)
    await dp.setSamples(r(), { s2: [{ species: 'Toxoplasma gondii' }] });
    dp.show(lost.id, 'info');
    spf.type(r(), 1, 'falciparum');
    spf.key(r(), 1, 'Enter');
    eq([dp.confirm?.kind, dp.confirmView?.title, dp.confirmView?.buttons.map((b) => b.label)], ['species', '2 samples use Toxoplasma gondii · remove it from them too?', ['Cancel', 'Remove']], 'replacing a used species asks');
    eq(records.get(lost.id).info.organisms[1], { organism: 'Toxoplasma gondii', strain: 'RH' }, 'nothing changed yet');
    dp.escape();
    eq(records.get(lost.id).info.organisms[1], { organism: 'Toxoplasma gondii', strain: 'RH' }, 'Cancel: kept');
    spf.type(r(), 1, 'falciparum');
    spf.key(r(), 1, 'Enter');
    dp.confirmView.buttons.at(-1).run();
    await settle();
    eq(records.get(lost.id).info.organisms[1], { organism: 'builtin:plasmodium-falciparum', taxon_id: '5833' }, 'Remove: replaced, its strain cleared');
    ok(!dp.sampleSpecies(r(), 's2').some((x) => x.species === 'Toxoplasma gondii'), 'and from the samples');
    // a stored species the library lacks
    records.update(lost.id, (x) => void (x.info = { organisms: [{ organism: 'Synthetica remota' }] }));
    ih = html(DatasetsPage);
    has(ih, 'value="Synthetica remota"', 'the stored text');
    has(text(ih), '· not in your library', '· not in your library');
    hasnt(ih, 'data-spf-tag', 'no tag');
    // an id the library lacks: a readable name everywhere (the id in the tooltip only); Add to library
    records.update(lost.id, (x) => void (x.info = { organisms: [{ organism: 'organism:Theileria-synthetica' }] }));
    ih = html(DatasetsPage);
    has(ih, 'value="Theileria synthetica"', 'Info: the readable name');
    has(ih, 'title="organism:Theileria-synthetica"', 'the id in the tooltip');
    ok(!text(ih).includes('organism:'), 'no id rendered');
    eq(r().species.text, 'T. synthetica', 'the list: the readable short name');
    await spf.addToLibrary(r(), 0);
    ih = html(DatasetsPage);
    eq([genomeStore.reg.organisms.find((o) => o.id === 'organism:Theileria-synthetica')?.name, ih.includes('not in your library'), records.get(lost.id).info.organisms], ['Theileria synthetica', false, [{ organism: 'organism:Theileria-synthetica' }]], 'Add to library: Mine under its id, the tail gone');
    spf.reset();
    dp.back();
    records.update(lost.id, (x) => void (x.info = { organisms: [] }));
  }
  // a reference not in the library: its name as last seen
  records.update(lost.id, (x) => void Object.assign(x, { info: { reference: 'grch38-ens110-gone' }, refName: 'GRCh38 · Ensembl 110' }));
  row = dp.rowOf(records.get(lost.id));
  eq([row.reference.text, row.reference.tip], ['GRCh38 · Ensembl 110', 'GRCh38 · Ensembl 110 · not in your library'], 'the list: its name');
  dp.show(lost.id, 'info');
  sh = html(DatasetsPage);
  has(text(sh), 'GRCh38 · Ensembl 110 · not in your library', 'Info: its name, not in the library');
  hasnt(text(sh), "gene IDs aren't checked", 'not "Not set"');
  has(sh, 'data-dsi-add-genome', 'Add genome…');
  dp.back();

  // Duplicate of stored data: no ask
  await dp.refresh(); // copies whose entries went with the import above become entries first
  const n0 = records.list.length;
  await dp.duplicate(dp.rowOf(records.get(g.entry)));
  await settle();
  await dp.refresh(); // the storage read after it: the new copy already has its entry
  const dup = records.list.at(-1);
  eq(dup.name, 'gamma copy', 'its name');
  eq([dp.confirm, records.list.length, dup.copy?.id === copyId(datasets.list.find((d) => d.entry === dup.id)), dp.statusOf(dup, undefined)], [null, n0 + 1, true, 'stored'], 'Duplicate: no ask, exactly one new entry, Stored (its browser copy)');
  datasets.list = datasets.list.filter((d) => d.entry !== dup.id); // a reload: the first copy only in the records
  await dp.duplicate(dp.rowOf(records.get(g.entry)));
  await settle();
  await dp.refresh();
  eq([records.list.length, records.list.at(-1).name], [n0 + 2, 'gamma copy (2)'], 'a second Duplicate: one more entry, numbered');
  // the same file opened again after a reload: its entry (info restored), its browser copy kept, one row
  const d1 = await openFile(file('delta.h5ad', 'delta'));
  const de = records.get(d1.entry);
  await dsInfo.ensure();
  const saving = dsInfo.save({ title: 'Delta run' }); // an Edit Dataset Info step: the copy is the file + its info
  eq(records.get(de.id).info?.title, 'Delta run', 'Info typed on the open dataset: in its record at once');
  await saving;
  await settle();
  await datasets.unload(d1.id);
  await until(() => !datasets.isOpen(d1) && idle(), 'delta unloaded');
  eq([records.get(de.id).info?.title, records.get(de.id).history.at(-1)?.label, dp.statusOf(records.get(de.id), undefined)], ['Delta run', 'Edit Dataset Info', 'stored'], 'delta Stored with its info (an Edit Dataset Info step)');
  datasets.list = datasets.list.filter((d) => d.id !== d1.id); // a reload: the session is gone, the records stay
  await dp.refresh();
  const n1 = records.list.length;
  const d2 = await openFile(file('delta.h5ad', 'delta'));
  await until(() => records.get(de.id).infoEdits === undefined && idle(), 'info written');
  eq([d2.entry, d2.copyKey, /^Recognized delta\.h5ad · opened .+ as delta · info restored$/.test(toasts.msgs.map((t) => t.text).find((t) => t.startsWith('Recognized delta')) ?? '')], [de.id, records.get(de.id).copy.id, true], 'reopened by its hash: the same entry, info restored, its browser copy');
  await datasets.unload(d2.id);
  await until(() => !datasets.isOpen(d2) && idle(), 'delta unloaded again');
  await dp.refresh();
  eq([records.list.length, records.list.filter((e) => e.name === 'delta').length, records.get(de.id).info?.title, dp.statusOf(records.get(de.id), undefined)], [n1, 1, 'Delta run', 'stored'], 'Unload: one Stored row, its info kept');
  // nothing to restore: no "info restored"
  const p1 = await openFile(file('eps.h5ad', 'eps'));
  await datasets.unload(p1.id);
  await until(() => !datasets.isOpen(p1) && idle(), 'eps unloaded');
  records.update(p1.entry, (x) => void Object.assign(x, { info: null, infoEdits: undefined }));
  datasets.list = datasets.list.filter((d) => d.id !== p1.id);
  const p2 = await openFile(file('eps.h5ad', 'eps'));
  await until(() => idle(), 'eps reopened');
  const rec = toasts.msgs.map((t) => t.text).filter((t) => t.startsWith('Recognized eps')).at(-1) ?? '';
  eq([p2.entry, /^Recognized eps\.h5ad · opened .+ as eps$/.test(rec)], [p1.entry, true], 'reopened, nothing restored: no "info restored"');
  await datasets.unload(p2.id);
  await until(() => !datasets.isOpen(p2) && idle(), 'eps unloaded again');
  // an empty read never replaces the info
  records.captured(d2, { info: { title: '' } });
  eq(records.get(de.id).info?.title, 'Delta run', 'an empty capture keeps the info');
  section('10. the visual review fixes');
}

// ================================================================ 11. a large store: signed once loaded, then matched
{
  const raw = byName('pbmc_raw');
  ok(raw?.raw && !datasets.list.some((d) => d.entry === raw.id), 'pbmc_raw: a raw entry, not open');
  const count = records.list.length;
  const f = file('pbmc_store.zarr', 'pbmc raw');
  await dataset.prepare({ kind: 'file', file: f });
  await openView();
  await until(() => idle() && datasets.current?.source?.file === f, 'view pbmc_store.zarr');
  await settle();
  const r = datasets.current;
  const made = records.get(r.entry);
  eq([made.lineage.content_signature, made.lineage.sources[0]?.file_sha256, made.lineage.content_history[0]?.content_signature], [null, null, null], 'view only, a large store: not signed on open, no file hash');
  eq([records.list.length, r.entry !== raw.id], [count + 1, true], 'an entry of its own until loaded (nothing to match it by)');
  await steps.loadDataset();
  await settle();
  eq(r.entry, raw.id, 'loaded: signed, then matched by its content to the raw entry');
  eq([records.list.length, records.get(made.id)], [count, undefined], 'the entry made on open is dropped');
  ok(toasts.msgs.some((t) => /^Recognized pbmc_store\.zarr · opened .+ as pbmc_raw/.test(t.text.replace(/\u00a0/g, ' '))), 'the Recognized toast');
  ok(/^cs1:/.test(records.get(raw.id).lineage.content_signature), "the data carries the raw entry's signed record");
  section('11. a large store: signed once loaded, then matched');
}

// ================================================================ 12. Start over… in the dataset's ⋯
{
  dp.back();
  dp.query = '';
  dp.seg = 'all';
  const a = await openFile(file('zeta.h5ad', 'zeta'));
  const b = await openFile(file('theta.h5ad', 'theta'));
  eq([datasets.currentId, datasets.isOpen(a)], [b.id, false], 'theta current, zeta not loaded');
  /** the items of the menu on screen, in order: [label, off, tooltip]; '—' the divider */
  const menu = () => {
    const h = html(DatasetsPage);
    const from = h.indexOf('role="menu"');
    ok(from >= 0 && h.indexOf('role="menu"', from + 1) < 0, 'one menu on screen');
    const body = h.slice(from, h.indexOf('</div>', from));
    return [...body.matchAll(/<span role="separator"[^>]*><\/span>|<button type="button" role="menuitem"([^>]*)>([^<]*)<\/button>/g)].map((m) =>
      m[2] === undefined ? '—' : [m[2], /\sdisabled(=""|\s|$)/.test(m[1]), /title="([^"]*)"/.exec(m[1])?.[1] ?? ''],
    );
  };
  const rowMenu = (r) => {
    dp.back();
    dp.menu = r.entry;
    return menu();
  };
  const viewMenu = (r) => {
    dp.show(r.entry);
    dp.menu = 'ds';
    return menu();
  };
  const SO = SO_TEXT.menu;
  eq(SO, 'Start over…', 'verbatim');
  const current = (off) => [['Download .h5ad', false, ''], ['Duplicate', false, ''], [SO, !!off, off], '—', ['Unload', false, ''], ['Remove from list…', false, '']];
  await until(() => idle() && !datasets.block && !startOver.block, 'Start over on');
  await dp.refresh();
  for (const [where, open] of [['the row ⋯', rowMenu], ["the dataset view's ⋯", viewMenu]]) {
    eq(open(b), current(''), `${where}: after Duplicate, above the divider, on`);
    eq(open(a), [[SO, true, 'Load it first'], '—', ['Remove from list…', false, '']], `${where}: a dataset not loaded`);
    const stored = dp.rows.find((r) => r.status === 'stored');
    ok(stored, 'a stored dataset in the list');
    eq(open({ entry: stored.id }), [['Download .h5ad', false, ''], ['Duplicate', false, ''], [SO, true, 'Load it first'], '—', ['Remove from list…', false, '']], `${where}: a stored dataset`);
    // off as History's button is, with the same reason
    const src = dataset.source;
    dataset.source = null;
    eq(open(b)[2], [SO, true, SO_TEXT.noSource], `${where}: no source`);
    dataset.source = src;
    dataset.lazy = { bytes: 1, tooLarge: false, seconds: 1 };
    eq(open(b)[2], [SO, true, 'Load into memory first'], `${where}: view only`);
    dataset.lazy = null;
  }
  // open beside the current one (a kernel keeps both in memory)
  const kind = Object.getOwnPropertyDescriptor(runtime.backend, 'kind');
  Object.defineProperty(runtime.backend, 'kind', { value: 'kernel', configurable: true });
  a.live = 'k-zeta';
  const off = dp.menuItems(dp.rowOf(records.get(a.entry))).find((m) => m !== 'sep' && m.label === SO);
  eq([dp.rowOf(records.get(a.entry)).status, off?.off], ['open', 'Open it first'], 'open, not current: "Open it first"');
  a.live = null;
  if (kind) Object.defineProperty(runtime.backend, 'kind', kind);
  else delete runtime.backend.kind;
  eq(datasets.noStore, false, 'the browser backend again');
  // the click opens the dialog, from either menu
  for (const [where, open] of [['the row ⋯', () => (dp.back(), b.entry)], ["the dataset view's ⋯", () => (dp.show(b.entry), 'ds')]]) {
    dp.menu = open();
    dp.run(dp.menuItems(dp.rowOf(records.get(b.entry))).find((m) => m !== 'sep' && m.label === SO));
    await until(() => startOver.form, `${where}: the Start over dialog`);
    has(text(html(StartOverDialog, { form: startOver.form })), SO_TEXT.title, `${where}: its title`);
    eq([dp.menu, startOver.form.name], [null, 'theta'], `${where}: the menu closed, the current dataset's dialog`);
    startOver.close();
  }
  dp.back();
  section("12. Start over… in the dataset's ⋯");
}

console.log(`test-datasets-page-ui: ${n} checks passed`);
process.exit(0);
