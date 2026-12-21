// The Datasets and Files pages (docs/contracts/datasets-files-pages.md) with the mock backend, a fake server and
// synthetic files only, rendered to HTML (SSR) between store calls:
//   0. the nav: the rail only (Analyze · History & tables · Workflows, a divider, Datasets · Files, Settings, the version;
//      no expand button; the left panel is gone);
//   1. Datasets: empty ("No datasets open", Open…), the memory line ("x of 4.3 GB", Memory settings), the columns, the
//      current row ("Open"), Saved ("Never", amber "Unsaved changes", "Just now"), Steps, Restore points, Location, the
//      details panel (source, "Fingerprint 3f2a…9c1d", Opened, Genomes…, the last 3 History entries, Open History, the
//      actions, the same in the ⋯ menu), Rename in place, genome tags, Duplicate (at once; over 80 % the ask "Duplicate
//      pbmc-12k? · uses about … · … after"; a non-current one's browser copy; the toast; a dataset not loaded: off),
//      switching to the copy (same History), Remove of another row;
//   2. Files: empty ("No files yet · drop them here or use Add files"), the toolbar (Filter files, Group by and its
//      options, the chips and their menus, "Genome: ME49 ×", the column menu, Add files), the table (sticky header,
//      sort marks, kind names, group rows with counts, collapse, virtualized), "No files match · Clear filters", the
//      details for one (rename in place with its errors, Genome, Organism, Notes, Made from, License, Fingerprint,
//      Locations with sizes, Used by, Download / Make gene table… / Use in Attach Metadata / Use in Attach gene info /
//      Delete), bulk ("3 selected", Set genome…, copies, Download, Delete, Clear selection), "3 files"
//      panel, drop (to this browser; with a server, asked), notes and renames on server files, the view remembered
//      apart from the panel's;
//      Delete: no confirm, the toast "Deleted markers.csv" · Undo (8 s), hidden at once, deleted when the toast is gone
//      (time up, replaced, another delete, page left, pagehide); a location without Undo keeps its confirm;
//   3. the glossary: restore point, fingerprint.
//
//   node scripts/test-pages-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'pages-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/pages-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const saved = [];
globalThis.document = {
  getElementById: () => null,
  querySelector: () => null,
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
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};
if (!globalThis.crypto) globalThis.crypto = webcrypto;

// the page's listeners (pagehide: a delete waiting for its Undo runs)
const listeners = {};
globalThis.addEventListener = (t, f) => (listeners[t] ??= []).push(f);
const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, runtime, steps, toasts, ui, openPending, files, filesPanel: fp, filesPage: pg, datasetsPage: dp, memoryPage, NAV_TEXT, DS_TEXT, FP_TEXT, glossaryEntry, sizeText, usageText } = U;
const { Rail, DatasetsPage, FilesPage } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 15000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/class="svelte-[a-z0-9]+ /g, 'class="').replace(/<!--[\s\S]*?-->/g, '');
const text = (h) => h.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const lastToast = () => toasts.msgs.at(-1)?.text;
const NB = '\u00a0';
const section = (name) => console.log(`ok ${name}`);
const order = (t, words, what) => {
  let at = -1;
  for (const w of words) {
    const i = t.indexOf(w, at + 1);
    ok(i > at, `${what}: "${w}" after the one before`);
    at = i;
  }
};
const add = async (name, body, kind, meta) => {
  const f = (await files.call('files.add', { file: new Blob([body]), name, kind })).file;
  if (meta) await files.call('files.set_meta', { sha256: f.sha256, meta });
  return f;
};
const pitem = (name) => pg.items.find((p) => p.it.name === name);
const mock = runtime.backend;

await runtime.boot();

// ================================================================ 0. the nav
{
  let h = html(Rail);
  has(h, 'data-rail', 'the rail');
  order(text(h), ['Analyze', 'History & tables', 'Workflows', 'Datasets', 'Files', 'Settings'], 'the rail: analysis first, then Datasets, Files, Settings last');
  ok(h.indexOf('data-rail-divider') > h.indexOf('>Workflows<') && h.indexOf('data-rail-divider') < h.indexOf('>Datasets<'), 'a thin divider between Workflows and Datasets');
  eq(h.split('data-rail-divider').length - 1, 1, 'one divider');
  ok(h.indexOf('data-version') > h.indexOf('>Settings<'), 'the version under Settings');
  hasnt(h, 'data-panel-expand', 'no expand button');
  hasnt(h, 'Expand panel', 'no expand tooltip');
  has(h, 'data-nav="files"', 'the Files button (the Files tip targets it)');
  hasnt(h, 'Open Datasets page', 'no expand icons');
  ui.goto('datasets');
  eq(ui.section, 'datasets', 'the Datasets page');
  ui.goto('files');
  eq(ui.section, 'files', 'the Files page');
  section('nav');
}

// ================================================================ 2a. Files: empty, then files
{
  await pg.refresh();
  let h = html(FilesPage);
  has(h, '>Files<', 'the title');
  has(h, 'No files yet · drop them here or use Add files', 'empty');
  // a drop with no server: straight into this browser
  pg.drop([new File(['barcode,leiden\nAAACCTGAGAAACCAT-1,0\n'], 'meta.csv')]);
  eq(pg.dropAsk, null, 'no server: no ask');
  await until(() => fp.browser.list.some((f) => f.name === 'meta.csv'), 'the dropped file added');
  await pg.refresh();
  h = html(FilesPage);
  hasnt(h, 'No files yet', 'not empty any more');

  const gff = await add('toxo.gff', '##gff-version 3\nchr1\tsrc\tgene\t1\t100\t.\t+\t.\tID=TGME49_200010;Name=g1\n', 'other');
  await add('mouse_markers_for_clusters.csv', 'cell_type,gene\nT,Cd3e\n', 'markers');
  await add('TGME49_genes.tsv', 'ID\tName\nTGME49_200010\tg1\n', 'gene_table', { source: { name: 'toxo.gff', sha256: gff.sha256, feature: 'gene', id_from: 'ID', columns: [], location: false } });
  await add('sets.gmt', 'SET\tna\tCD3E\n', 'gene_sets', { hosted: { id: 'h', name: 'sets', source: 'MSigDB', release: '1', genome: 'GRCh38', organism: 'human', license: 'CC BY 4.0', citation: 'Liberzon 2015', url: '' } });
  await pg.refresh();
  await fp.setTags(pitem('toxo.gff').it, ['ME49']);
  await fp.setTags(pitem('TGME49_genes.tsv').it, ['ME49']);
  h = html(FilesPage);
  const t = text(h);
  // the toolbar
  has(h, 'placeholder="Filter files"', 'Filter files');
  has(t, 'Group by', 'Group by');
  for (const g of ["What it's for", 'Kind', 'Genome', 'Organism', 'Step', 'Location', 'None']) has(h.replace(/&#39;/g, "'"), `>${g}</option>`, `Group by option ${g}`);
  has(h, 'value="purpose"', "What it's for is the default");
  for (const c of ['Genome', 'Kind', 'Location', 'Used by']) has(h, `data-chip="${c === 'Used by' ? 'usedBy' : c.toLowerCase()}"`, `chip ${c}`);
  has(t, 'Add files', 'Add files');
  has(h, 'data-sc="btn-primary" data-fp-add', 'Add files: the primary button');
  hasnt(h, 'aria-haspopup="menu" aria-expanded="false" data-fp-add', 'no server: no menu');
  has(t, 'Columns', 'the column menu');
  // the table
  order(t, ['Name', 'Kind', 'Genome', 'Size', 'Location', 'Used by', 'Modified'], 'the columns');
  has(h, 'role="columnheader" aria-sort="ascending"', 'sorted by name');
  has(h, 'class="tr thead"', 'the header row (sticky)');
  for (const k of ['Table', 'Markers', 'Gene table', 'Gene set', 'Other']) has(t, k, `kind name ${k}`);
  has(h, 'data-fp-group="cells"', 'a group row');
  has(t, 'Cell metadata 1', 'group header with its count');
  has(h, '>mouse_markers_for_clus</span><span class="nb">ters.csv<', 'middle truncation');
  has(h, '">ME49</span>', 'a genome tag');
  // sort
  pg.sortBy('size');
  has(html(FilesPage), 'aria-sort="descending"><button type="button" class="sort" data-sort="size"', 'by size: largest first');
  pg.sortBy('name');
  eq(pg.sort, { key: 'name', desc: false }, 'another column: name ascending');
  pg.sortBy('name');
  eq(pg.sort, { key: 'name', desc: true }, 'a second click: descending');
  pg.sortBy('name');
  // filter, no match
  pg.setText('TGME49');
  eq(pg.rows.filter((r) => r.type === 'file').map((r) => r.p.it.name), ['TGME49_genes.tsv'], 'the filter field: by name');
  pg.setText('zzz');
  h = html(FilesPage);
  has(h, 'data-fp-nomatch', 'no match');
  has(text(h), 'No files match · Clear filters', '"No files match · Clear filters"');
  pg.clearFilters();
  // chips
  pg.openMenu('genome');
  h = html(FilesPage);
  has(h, 'role="menu" aria-label="Genome"', 'the Genome menu');
  has(h, '>Any<', 'Any');
  has(h, '>ME49<', 'ME49 in the menu');
  pg.setChip('genome', 'ME49');
  h = html(FilesPage);
  has(h, '>Genome: ME49<', 'active chip: "Genome: ME49"');
  has(h, 'aria-label="Clear Genome"', 'its ×');
  has(h, '>×<', 'the ×');
  eq(pg.rows.filter((r) => r.type === 'file').map((r) => r.p.it.name).sort(), ['TGME49_genes.tsv', 'toxo.gff'].sort(), 'filtered by genome');
  pg.setChip('genome', null);
  pg.setChip('kind', 'annotation');
  has(html(FilesPage), '>Kind: Gene annotation (GFF/GTF)<', 'Kind chip');
  pg.setChip('kind', null);
  // group by, collapse
  pg.setGroupBy('kind');
  h = html(FilesPage);
  has(text(h), 'Gene annotation (GFF/GTF) 1', 'Group by Kind: groups by kind name');
  pg.toggleGroup('kind:annotation');
  h = html(FilesPage);
  has(h, 'aria-expanded="false" aria-label="Expand Gene annotation (GFF/GTF)"', 'collapsed group');
  hasnt(h, `data-fp-row="sha:${gff.sha256}"`, 'its rows hidden');
  // remembered per browser
  const savedView = JSON.parse(store.get('sclab.filesPage'));
  eq([savedView.groupBy, savedView.collapsed.kind], ['kind', ['kind:annotation']], 'remembered');
  pg.groupBy = 'purpose';
  pg.reload();
  eq(pg.groupBy, 'kind', 'read back');
  pg.toggleGroup('kind:annotation');
  pg.setGroupBy('purpose');
  // columns
  pg.openMenu('cols');
  h = html(FilesPage);
  for (const c of ['Organism', 'Made from', 'License', 'Fingerprint', 'Notes']) has(h, `</span>${c}</button>`, `column menu: ${c}`);
  pg.toggleCol('madeFrom');
  pg.toggleCol('license');
  pg.menu = null;
  h = html(FilesPage);
  has(text(h), 'Made from', 'an added column');
  ok(text(h).includes('CC BY 4.0'), 'License column');
  pg.toggleCol('madeFrom');
  pg.toggleCol('license');
  section('Files: toolbar, table');
}

// ================================================================ 2b. Files: details for one
{
  const p = pitem('TGME49_genes.tsv');
  pg.open(p.it.key);
  let h = html(FilesPage);
  has(h, 'data-fp-details', 'the details panel');
  has(h, 'data-fp-name', 'the name (editable in place)');
  has(text(h), 'Kind Gene table', 'Kind');
  has(h, '>ME49<', 'Genome: tags');
  has(h, 'data-fp-genomes', 'Genomes…');
  has(text(h), 'Organism Toxoplasma gondii', 'Organism (derived, the registry organism\'s name)');
  has(h, 'placeholder="What this file is for"', 'Notes');
  has(text(h), 'Made from toxo.gff · Make gene table', 'Made from');
  has(h, 'data-fp-made-from=""><button', 'Made from: a link to the source');
  has(text(h), `Fingerprint ${p.it.sha256.slice(0, 4)}…${p.it.sha256.slice(-4)}`, 'Fingerprint');
  has(h, 'data-fp-loc="browser"', 'Locations');
  has(text(h), 'This browser · ', 'with its size');
  has(text(h), 'Used by Not used', 'Used by: none');
  has(text(h), 'Use in Attach gene info', 'gene table: Use in Attach gene info');
  ok(text(h).includes('Download') && text(h).includes('Delete'), 'Download, Delete');
  // Made from's link: the source's details
  pg.open(pitem('toxo.gff').it.key);
  h = html(FilesPage);
  has(text(h), 'Make gene table…', 'GFF: Make gene table…');
  hasnt(text(h), 'Use in', 'GFF: no Use in');
  const sets = pitem('sets.gmt');
  pg.open(sets.it.key);
  h = html(FilesPage);
  has(text(h), 'License: CC BY 4.0', 'License');
  has(text(h), 'Citation Liberzon 2015', 'citation');
  // notes: saved with the file, found by the filter
  await pg.setNotes(pitem('meta.csv'), 'Barcodes from run 2');
  eq(fp.browser.list.find((f) => f.name === 'meta.csv').meta.notes, 'Barcodes from run 2', 'notes saved in the meta');
  pg.setText('run 2');
  eq(pg.rows.filter((r) => r.type === 'file').map((r) => r.p.it.name), ['meta.csv'], 'the filter field: by notes');
  pg.clearFilters();
  await pg.setNotes(pitem('meta.csv'), '');
  eq(fp.browser.list.find((f) => f.name === 'meta.csv').meta?.notes, undefined, 'cleared');
  await pg.setNotes(pitem('meta.csv'), 'Barcodes from run 2');
  // rename in place
  const m = pitem('meta.csv');
  pg.open(m.it.key);
  pg.startName(m);
  pg.naming.text = '  ';
  eq(await pg.commitName(), false, 'blank: refused');
  has(html(FilesPage), '>Name required<', 'Name required');
  pg.naming.text = 'sets.gmt';
  eq(await pg.commitName(), false, 'taken: refused');
  has(html(FilesPage), '>Name already used<', 'Name already used');
  pg.naming.text = 'meta_run2.csv';
  eq(await pg.commitName(), true, 'renamed');
  ok(pitem('meta_run2.csv'), 'the new name');
  eq(pitem('meta_run2.csv').notes, 'Barcodes from run 2', 'notes kept');
  // Use in Attach Metadata: needs a dataset
  pg.open(pitem('meta_run2.csv').it.key);
  h = html(FilesPage);
  has(h, 'title="Open a dataset first"', 'Use in Attach Metadata: off without a dataset');
  has(text(h), 'Use in Attach Metadata', 'table: Use in Attach Metadata');
  section('Files: details');
}

// ================================================================ 2c. Files: bulk, several, delete
{
  pg.toggleCheck(pitem('meta_run2.csv').it.key);
  pg.toggleCheck(pitem('sets.gmt').it.key);
  pg.toggleCheck(pitem('mouse_markers_for_clusters.csv').it.key);
  let h = html(FilesPage);
  has(h, 'data-fp-bulk', 'the bulk bar replaces the toolbar');
  hasnt(h, 'data-fp-toolbar', 'no toolbar');
  const t = text(h);
  order(t, ['3 selected', 'Set genome…', 'Copy to this browser', 'Download', 'Delete', 'Clear selection'], 'bulk actions');
  hasnt(t, 'Copy to server', 'no server: no Copy to server');
  has(h, 'data-fp-details-many', 'the panel for several');
  has(h, `3${NB}files`, '"3 files"');
  has(h, 'data-fp-genomes-all', 'Genome editable for all');
  const total = pg.selected.reduce((s, p) => s + p.it.size, 0);
  has(h, `data-fp-total="">${FP_TEXT.totalSize(total)}<`, 'the total size');
  // Set genome… for all
  pg.setGenomeAll();
  ok(pg.orgDialog, 'Set genome…: the Genomes dialog');
  has(html(FilesPage), 'data-org-dialog', 'shown on the page');
  pg.orgDialog.toggle('GRCm39');
  await pg.orgDialog.save();
  await until(() => pg.selected.every((p) => p.it.tags.includes('builtin:GRCm39')), 'tags on all three');
  pg.clearSelection();
  eq(pg.checked, [], 'Clear selection');
  hasnt(html(FilesPage), 'data-fp-bulk', 'the toolbar back');
  // the header checkbox
  pg.toggleAll();
  eq(pg.checked.length, pg.items.length, 'select all');
  pg.toggleAll();
  eq(pg.checked.length, 0, 'none');
  section('Files: bulk');
}

// ================================================================ 2d. Files: virtualized
{
  for (let i = 0; i < 60; i++) await add(`t${String(i).padStart(2, '0')}.csv`, `a,b\n${i},1\n`, 'table');
  await pg.refresh();
  pg.viewH = 200;
  pg.scrollTop = 0;
  let rows = (html(FilesPage).match(/data-fp-row=/g) ?? []).length;
  ok(rows > 0 && rows < pg.rows.length, `only the rows in view are drawn (${rows} of ${pg.rows.length})`);
  pg.scrollTop = 40 * 36;
  const h = html(FilesPage);
  ok(h.includes('data-fp-row') && !h.includes('>meta_run2.csv<'.slice(0, 0) + 'data-fp-group="cells"'), 'scrolled: the first group row out of view');
  pg.scrollTop = 0;
  pg.viewH = 720;
  // delete them all (bulk): no confirm, hidden at once, deleted when the toast is gone
  for (const p of pg.items.filter((p) => /^t\d\d\.csv$/.test(p.it.name))) pg.toggleCheck(p.it.key);
  pg.askDelete();
  eq(pg.delAsk, null, 'this browser: no confirm (Undo instead)');
  eq(lastToast(), `Deleted 60${NB}files`, 'deleted: the toast');
  ok(!pg.items.some((p) => /^t\d\d\.csv$/.test(p.it.name)), 'gone from the list');
  await pg.flushDeletes();
  ok(!fp.browser.list.some((f) => /^t\d\d\.csv$/.test(f.name)), 'and deleted');
  section('Files: virtualized');
}

// ================================================================ 2e. Files: a server
class FakeServer {
  root = '~/sclab-data';
  files = new Map();
  dirs = new Set(['data']);
  tagMap = {};
  noteMap = {};
  trash = new Map();
  async sha(blob) {
    const b = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  async list() {
    const out = [];
    for (const [path, f] of this.files) out.push({ path, name: path.split('/').pop(), size: f.blob.size, modified: f.modified, sha256: await this.sha(f.blob), store: false });
    return { dirs: [...this.dirs].map((p) => ({ path: p, name: p.split('/').pop(), modified: '' })), files: out };
  }
  async upload(path, blob, o = {}) {
    o.onProgress?.(blob.size, blob.size);
    this.files.set(path, { blob, modified: new Date().toISOString() });
  }
  async download(path, o = {}) {
    const f = this.files.get(path);
    o.onProgress?.(f.blob.size, f.blob.size);
    return f.blob;
  }
  async head(path, bytes) {
    return await this.files.get(path).blob.slice(0, bytes).text();
  }
  async move(path, dir) {
    const name = path.split('/').pop();
    const to = dir ? `${dir}/${name}` : name;
    this.files.set(to, this.files.get(path));
    this.files.delete(path);
    return { path: to, name };
  }
  async rename(path, name) {
    const to = path.includes('/') ? `${path.slice(0, path.lastIndexOf('/'))}/${name}` : name;
    this.files.set(to, this.files.get(path));
    this.files.delete(path);
    if (this.noteMap[path]) {
      this.noteMap[to] = this.noteMap[path];
      delete this.noteMap[path];
    }
    return { path: to, name };
  }
  async remove(path) {
    const token = `t${this.trash.size}`;
    this.trash.set(token, [path, this.files.get(path)]);
    this.files.delete(path);
    return { token };
  }
  async restore(token) {
    const [path, f] = this.trash.get(token);
    this.files.set(path, f);
    return { path };
  }
  async tags() {
    return { ...this.tagMap };
  }
  async setTags(path, organisms) {
    if (organisms == null) delete this.tagMap[path];
    else this.tagMap[path] = organisms;
  }
  async notes() {
    return { ...this.noteMap };
  }
  async setNotes(path, notes) {
    if (!notes) delete this.noteMap[path];
    else this.noteMap[path] = notes;
  }
}

{
  const srv = new FakeServer();
  srv.files.set('data/atlas.csv', { blob: new Blob(['barcode,x\nAAACCTGAGAAACCAT-1,1\n']), modified: '2026-12-01T12:00:00Z' });
  srv.noteMap['data/atlas.csv'] = 'From the core';
  fp.serverOverride = srv;
  await fp.syncServer(true);
  await pg.refresh();
  let h = html(FilesPage);
  has(h, 'aria-haspopup="menu" aria-expanded="false" data-fp-add', 'with a server: Add files has a menu');
  pg.openMenu('add');
  h = html(FilesPage);
  has(h, 'data-fp-add-menu', 'the menu');
  order(text(h), ['To this browser', 'To server'], 'To this browser / To server');
  pg.menu = null;
  const atlas = pitem('atlas.csv');
  eq(atlas.notes, 'From the core', "a server file's notes");
  has(html(FilesPage), 'data-loc="server"', 'server icon');
  // notes on a server file go to its sidecar
  await pg.setNotes(atlas, 'From the core · run 3');
  eq(srv.noteMap['data/atlas.csv'], 'From the core · run 3', 'server notes saved');
  // rename a server file: through the server; its notes follow
  pg.open(atlas.it.key);
  pg.startName(atlas);
  pg.naming.text = 'atlas_v2.csv';
  eq(await pg.commitName(), true, 'server file renamed');
  ok(srv.files.has('data/atlas_v2.csv'), 'on the server');
  eq(pitem('atlas_v2.csv').notes, 'From the core · run 3', 'notes followed');
  // bulk with a server: both copies offered; delete names both locations
  pg.toggleCheck(pitem('atlas_v2.csv').it.key);
  pg.toggleCheck(pitem('sets.gmt').it.key);
  h = html(FilesPage);
  ok(text(h).includes('Copy to server') && text(h).includes('Copy to this browser'), 'bulk: both copies');
  pg.askDelete();
  eq(pg.delAsk, null, 'delete: both locations take Undo, no confirm');
  eq(lastToast(), `Deleted 2${NB}files`, 'the toast');
  toasts.act(toasts.msgs.at(-1).id);
  ok(pitem('atlas_v2.csv') && pitem('sets.gmt'), 'Undo: both back');
  pg.clearSelection();
  pg.toggleCheck(pitem('atlas_v2.csv').it.key);
  pg.toggleCheck(pitem('sets.gmt').it.key);
  pg.copyToServer();
  await until(() => srv.files.has('sets.gmt'), 'copied to the server (copy, not move)');
  ok(fp.browser.list.some((f) => f.name === 'sets.gmt'), 'still in this browser');
  pg.clearSelection();
  // a drop with a server: asked where
  pg.drop([new File(['a\n1\n'], 'dropped.csv')]);
  ok(pg.dropAsk, 'with a server: asked');
  h = html(FilesPage);
  has(h, 'data-fp-drop-ask', 'the ask');
  has(h, `Add 1${NB}file`, 'its title');
  order(text(h), ['Cancel', 'To server', 'To this browser'], 'its buttons');
  pg.dropTo('server');
  await until(() => srv.files.has('dropped.csv'), 'dropped to the server');
  fp.serverOverride = null;
  await fp.syncServer(true);
  await pg.refresh();
  section('Files: a server');
}

// ================================================================ 2e2. Files: delete with Undo
{
  const { readFileSync } = await import('node:fs');
  // the 8 s toast timer is ours to fire
  const timers = [];
  const realSet = globalThis.setTimeout;
  globalThis.setTimeout = (cb, ms, ...a) => {
    if (ms === 8000) {
      timers.push(cb);
      return 99999;
    }
    return realSet(cb, ms, ...a);
  };
  const removed = [];
  const b = fp.browser;
  const realCall = b.call.bind(b);
  b.call = (m, p) => {
    if (m === 'files.remove') removed.push(p.sha256);
    return realCall(m, p);
  };
  const inLib = (name) => fp.browser.list.some((f) => f.name === name);
  const act = () => toasts.msgs.at(-1).act;
  await add('markers.csv', 'gene,cluster\nA,0\n', 'table');
  await add('a1.csv', 'a,b\n1,2\n', 'table');
  await add('a2.csv', 'a,b\n3,4\n', 'table');
  await add('a3.csv', 'a,b\n5,6\n', 'table');
  await pg.refresh();

  // one file: no confirm, the toast with Undo, hidden at once, not deleted yet
  pg.askDelete([pitem('markers.csv')]);
  eq(pg.delAsk, null, 'no confirm');
  eq(lastToast(), 'Deleted markers.csv', 'the toast, verbatim');
  eq(act().label, 'Undo', 'with Undo');
  eq(timers.length, 1, 'for 8 s');
  ok(!pitem('markers.csv'), 'hidden from the list');
  ok(!pg.rows.some((r) => r.type === 'file' && r.p.it.name === 'markers.csv'), 'and from the table');
  ok(inLib('markers.csv'), 'but not deleted yet');
  eq(removed.length, 0, 'no remove call');
  // Undo: back, nothing deleted (and the toast's timer end does nothing)
  toasts.act(toasts.msgs.at(-1).id);
  ok(pitem('markers.csv'), 'Undo: back in the list');
  await new Promise((r) => realSet(r, 20));
  eq(removed.length, 0, 'Undo: nothing deleted');
  ok(inLib('markers.csv'), 'still in the library');

  // the timeout deletes
  pg.askDelete([pitem('markers.csv')]);
  eq(removed.length, 0, 'waiting');
  timers.at(-1)();
  await until(() => !inLib('markers.csv'), 'the timeout deleted it');
  eq(removed.length, 1, 'one remove');
  ok(!pitem('markers.csv'), 'gone from the list');
  eq(fp.hidden, [], 'nothing hidden any more');
  ok(!act(), 'the message keeps no Undo once it ran');

  // bulk: "Deleted 3 files", Undo brings all back
  for (const n of ['a1.csv', 'a2.csv', 'a3.csv']) pg.toggleCheck(pitem(n).it.key);
  pg.askDelete();
  eq(lastToast(), `Deleted 3${NB}files`, 'bulk toast');
  eq(pg.checked, [], 'no longer checked');
  ok(!pitem('a1.csv') && !pitem('a2.csv') && !pitem('a3.csv'), 'all hidden');
  toasts.act(toasts.msgs.at(-1).id);
  ok(pitem('a1.csv') && pitem('a2.csv') && pitem('a3.csv'), 'bulk Undo: all back');
  eq(removed.length, 1, 'still only the one remove');
  // bulk, not undone: all deleted
  for (const n of ['a1.csv', 'a2.csv', 'a3.csv']) pg.toggleCheck(pitem(n).it.key);
  pg.askDelete();
  timers.at(-1)();
  await until(() => !inLib('a1.csv') && !inLib('a2.csv') && !inLib('a3.csv'), 'bulk deleted');
  eq(removed.length, 4, 'three more removes');

  // the toast replaced by newer ones: the delete still happens
  await add('r1.csv', 'r,1\n', 'table');
  await pg.refresh();
  pg.askDelete([pitem('r1.csv')]);
  ok(inLib('r1.csv'), 'waiting');
  for (let i = 0; i < 3; i++) toasts.push('info', `other ${i}`);
  await until(() => !inLib('r1.csv'), 'replaced by other toasts: deleted');

  // another delete first runs the one before
  await add('r2.csv', 'r,2\n', 'table');
  await add('r3.csv', 'r,3\n', 'table');
  await pg.refresh();
  pg.askDelete([pitem('r2.csv')]);
  pg.askDelete([pitem('r3.csv')]);
  await until(() => !inLib('r2.csv'), 'a second delete: the first one ran');
  ok(inLib('r3.csv'), 'the second waits');

  // the page changes (the component is destroyed: SSR runs its onDestroy at the end of a render): deleted at once, the toast closes
  ok(readFileSync(join(root, 'src/lib/ui/files/FilesPage.svelte'), 'utf8').includes('onDestroy(() => void pg.flushDeletes())'), 'the page flushes on destroy');
  html(FilesPage);
  await until(() => !inLib('r3.csv'), 'the page was left: deleted');
  ok(!inLib('r3.csv'), 'the page changed: deleted');
  ok(!toasts.items.some((m) => m.text === 'Deleted r3.csv'), 'the toast closed');

  // pagehide: sent at once (best effort)
  await add('r4.csv', 'r,4\n', 'table');
  await pg.refresh();
  pg.askDelete([pitem('r4.csv')]);
  ok(listeners.pagehide?.length > 0, 'a pagehide listener');
  for (const f of listeners.pagehide) f();
  await until(() => !inLib('r4.csv'), 'pagehide: deleted');

  // a location without Undo keeps its confirm
  const srv = new FakeServer();
  srv.canUndoDelete = false;
  srv.files.set('data/remote.csv', { blob: new Blob(['x,y\n1,2\n']), modified: '2026-12-01T12:00:00Z' });
  fp.serverOverride = srv;
  await fp.syncServer(true);
  await pg.refresh();
  await add('local.csv', 'l,1\n', 'table');
  await pg.refresh();
  const nToasts = toasts.msgs.length;
  pg.askDelete([pitem('remote.csv')]);
  eq(pg.delAsk?.line, `Delete 1${NB}file? · they're removed from the server`, 'the confirm stays');
  eq(toasts.msgs.length, nToasts, 'no toast yet');
  ok(srv.files.has('data/remote.csv'), 'nothing deleted before the confirm');
  has(html(FilesPage), 'data-fp-delete', 'shown');
  pg.cancelDelete();
  eq(pg.delAsk, null, 'canceled');
  // a list that touches it confirms as a whole
  pg.askDelete([pitem('remote.csv'), pitem('local.csv')]);
  eq(pg.delAsk?.line, `Delete 2${NB}files? · they're removed from this browser and the server`, 'mixed: the confirm, both named');
  await pg.confirmDelete();
  ok(!srv.files.has('data/remote.csv') && !inLib('local.csv'), 'confirmed: deleted at once');
  eq(lastToast(), `Deleted 2${NB}files`, 'the toast');
  ok(!act(), 'without Undo');
  // a server that takes Undo: held back too
  const srv2 = new FakeServer();
  srv2.files.set('data/held.csv', { blob: new Blob(['x,y\n1,2\n']), modified: '2026-12-01T12:00:00Z' });
  fp.serverOverride = srv2;
  await fp.syncServer(true);
  await pg.refresh();
  pg.askDelete([pitem('held.csv')]);
  eq(pg.delAsk, null, 'a server with Undo: no confirm');
  ok(srv2.files.has('data/held.csv'), 'held back');
  toasts.act(toasts.msgs.at(-1).id);
  ok(pitem('held.csv') && srv2.files.has('data/held.csv'), 'Undo: nothing deleted');
  pg.askDelete([pitem('held.csv')]);
  await pg.flushDeletes();
  ok(!srv2.files.has('data/held.csv'), 'flush: deleted on the server');

  fp.serverOverride = null;
  await fp.syncServer(true);
  await pg.refresh();
  b.call = realCall;
  globalThis.setTimeout = realSet;
  section('Files: delete with Undo');
}

// ================================================================ 1. Datasets
{
  ui.goto('datasets');
  let h = html(DatasetsPage);
  has(h, '>Datasets<', 'the title');
  has(text(h), 'No datasets open', 'empty');
  has(text(h), 'Open…', 'Open…');

  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc-12k.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
  const A = datasets.current;
  eq(A.name, 'pbmc-12k', 'opened');
  await memoryPage.refresh();
  h = html(DatasetsPage);
  const t = text(h);
  ok(/\d\.\d of 4\.\d\u00a0GB|\d\.\d of 4\.\d GB/.test(t), `the memory line "x of 4.y GB" · ${t.slice(0, 80)}`);
  has(t, 'Memory settings', 'Memory settings');
  order(t, ['Name', 'Cells × genes', 'Memory', 'Genome', 'Steps', 'Restore points', 'Saved', 'Location'], 'the columns');
  has(h, 'data-ds-open="">Open<', 'the current row: "Open"');
  has(h, 'data-ds-saved="">Never<', 'Saved: Never');
  has(h, 'title="In this browser"', 'Location: this browser');
  dp.openMemory();
  eq([ui.section, ui.setSec], ['settings', 'memory'], 'Memory settings: Settings › Memory');
  ui.goto('datasets');

  // a step: Steps, Unsaved changes
  const run = await runtime.backend.call('step.run', { step: 'qc', params: {} });
  dataset.summary = run.summary;
  A.edit = 'Modified';
  h = html(DatasetsPage);
  has(h, 'data-ds-saved="" class="amber">Unsaved changes<', 'amber "Unsaved changes"');
  const histN = dataset.summary.history.filter((e) => !e.status || e.status === 'success').length;
  ok(histN >= 1, 'History has an entry');
  // details
  dp.select(A.id);
  A.sha256 = '3f2a' + '0'.repeat(56) + '9c1d';
  h = html(DatasetsPage);
  has(h, 'data-ds-details', 'the details panel');
  has(h, 'data-ds-source="">pbmc-12k.h5ad<', 'the source file');
  has(text(h), 'Fingerprint 3f2a…9c1d', 'the fingerprint');
  has(text(h), 'Opened ', 'Opened');
  has(h, 'data-ds-genomes', 'the Genome section\'s Edit');
  has(h, 'data-ds-recent', 'the last History entries');
  has(text(h), 'Open History', 'Open History');
  // the new strings and layout (selected-state redesign): header, status line, sections in order
  has(h, 'data-ds-rename="" aria-label="Rename" title="Rename"', 'the pencil: tooltip "Rename"');
  has(h, '<span class="open-tag">Open</span>', 'the "Open" tag by the name of the current one');
  {
    const sd = h.slice(h.indexOf('data-ds-status'), h.indexOf('data-ds-actions'));
    ok(/\d[\d,]* × \d[\d,]* · [\d.]+ (GB|MB) · Unsaved changes/.test(text(sd)), 'the status line "8,057 × 18,210 · 1.4 GB · Unsaved changes"');
    has(sd, '<span class="amber">Unsaved changes</span>', 'its "Unsaved changes" amber');
  }
  order(text(h.slice(h.indexOf('data-ds-details'))), ['Dataset info', 'Edit…', 'Genome', 'Edit', 'Source', 'Recent steps', 'Open History'], 'the panel sections, each with its link on the right');
  has(text(h), 'No title', 'Dataset info: muted "No title"');
  // the action bar: the current one with unsaved changes: Save… primary, Export…, ⋯; nothing disabled, nothing hidden-but-disabled
  has(h, 'data-sc="btn-primary" data-ds-primary="">Save…<', 'unsaved: Save… is the primary');
  hasnt(h, 'data-ds-quiet', 'no quiet Unload / Remove links');
  eq((h.slice(h.indexOf('data-ds-actions'), h.indexOf('data-ds-info')).match(/disabled=""/g) ?? []).length, 0, 'the bar: nothing shown disabled');
  order(text(h.slice(h.indexOf('data-ds-actions'), h.indexOf('data-ds-info'))), ['Save…', 'Export…'], 'the bar: Save…, Export…');
  hasnt(text(h.slice(h.indexOf('data-ds-actions'), h.indexOf('data-ds-info'))), 'Duplicate', 'Duplicate, Start over…, Unload, Remove are in the ⋯, not the bar');
  // the panel's ⋯: Duplicate, Start over…, divider, Unload, Remove
  dp.toggleMenu(`panel:${A.id}`);
  h = html(DatasetsPage);
  const pm = h.slice(h.indexOf('data-ds-actions'), h.indexOf('data-ds-info'));
  order(text(pm), ['Duplicate', 'Start over…', 'Unload', 'Remove'], 'the panel ⋯ in order');
  eq((pm.match(/role="menuitem"/g) ?? []).length, 4, 'four items');
  eq((pm.match(/role="separator" class="msep"/g) ?? []).length, 1, 'one divider');
  has(pm, 'role="menuitem" class="danger">Remove<', 'Remove in danger, last');
  dp.menu = null;
  // the row ⋯ menu (docs/contracts/dataset-switcher.md §2)
  dp.toggleMenu(A.id);
  h = html(DatasetsPage);
  has(h, `role="menu" aria-label="${DS_TEXT.rowMenu('pbmc-12k')}"`, 'the ⋯ menu');
  eq((h.match(/role="menuitem"/g) ?? []).length, 8, 'its eight actions');
  eq((h.match(/role="separator" class="msep"/g) ?? []).length, 3, 'three dividers');
  has(h, 'disabled="" title="Already open">Open<', 'Open: off on the open one');
  dp.menu = null;
  // Open History
  await dp.openHistory(A.id);
  eq([ui.section, ui.secTab], ['data', 'history'], 'Open History: History & tables › History');
  ui.goto('datasets');
  // genomes: like file tags
  dp.editGenomes(A.id);
  has(html(DatasetsPage), 'data-org-dialog', 'Genomes…: the dialog');
  dp.orgDialog.toggle('GRCh38');
  await dp.orgDialog.save();
  // the open dataset's genomes are its dataset info's `genome` (docs/contracts/dataset-info.md)
  eq(dp.genomes(A).tags.includes('builtin:GRCh38'), true, 'the genome set (in dataset info)');
  has(html(DatasetsPage), '>GRCh38<', 'shown');
  // rename in place
  dp.rename(A.id);
  h = html(DatasetsPage);
  has(h, 'name="dataset-page-rename"', 'Rename: the name in place');
  datasets.rename = null;

  // Duplicate, under 80 %: at once
  mock.live = 0.35e9;
  await dp.duplicate(A.id);
  eq(dp.ask, null, 'under 80 %: no ask');
  const C = datasets.list.find((d) => d.name === 'pbmc-12k copy');
  ok(C, 'a new row "pbmc-12k copy"');
  eq(lastToast(), 'Duplicated as pbmc-12k copy', 'the toast');
  eq(datasets.currentId, A.id, 'the current one stays current');
  // (+1: Genomes… saved the genome through Edit Dataset Info)
  eq([C.copy != null, C.copyHist, C.hist], [true, histN + 1, histN + 1], 'its browser copy holds the History');
  eq(dp.genomes(C).tags, ['builtin:GRCh38'], 'its genome too (its dataset info, as copied)');
  eq(dp.restorePoints(C), 1, 'Restore points: its browser copy');
  h = html(DatasetsPage);
  has(h, `data-ds-row="${C.id}"`, 'its row');
  eq(dp.sel, C.id, 'selected');
  has(h, 'title="Not in memory"', 'not in memory: Memory "—"');

  // over 80 %: asks
  mock.live = 3.3e9;
  await memoryPage.refresh();
  await dp.duplicate(A.id);
  ok(dp.ask, 'over 80 %: asks');
  const rep = memoryPage.report;
  const bytes = dp.memory(A);
  eq(dp.ask.line, `Duplicate pbmc-12k? · uses about ${sizeText(bytes)} · ${usageText(rep.used + bytes, rep.limit)} after`, 'the ask line');
  ok(/^Duplicate pbmc-12k\? · uses about [\d.]+\u00a0GB · [\d.]+ of [\d.]+\u00a0GB after$/.test(dp.ask.line), `its shape · ${dp.ask.line}`);
  has(html(DatasetsPage), 'data-ds-ask', 'shown');
  dp.cancelDuplicate();
  eq(datasets.list.length, 2, 'canceled: nothing made');
  await dp.duplicate(A.id);
  await dp.confirmDuplicate();
  ok(datasets.list.some((d) => d.name === 'pbmc-12k copy 2'), 'confirmed: "pbmc-12k copy 2"');
  mock.live = 0.35e9;

  // a non-current dataset's browser copy
  await dp.duplicate(C.id);
  const CC = datasets.list.find((d) => d.name === 'pbmc-12k copy copy');
  ok(CC && CC.copy != null, "another one's browser copy copied");
  eq(CC.copyHist, C.copyHist, 'its History count');

  // not loaded: off
  const X = { ...JSON.parse(JSON.stringify(C)), id: 'dX', name: 'bladder', copy: null, live: null, source: { kind: 'url', url: 'http://example.test/bladder.h5ad' } };
  datasets.list = [...datasets.list, X];
  const xr = datasets.list.find((d) => d.id === 'dX');
  dp.select('dX');
  let hx = html(DatasetsPage);
  has(hx, 'data-sc="btn-primary" data-ds-primary="">Load<', 'not loaded: Load is the primary');
  has(hx, 'data-ds-status=""><span>Not loaded</span></div>', 'not loaded: the status line "Not loaded"');
  const barx = hx.slice(hx.indexOf('data-ds-actions'), hx.indexOf('data-ds-info'));
  for (const w of ['Save…', 'Export…', 'Duplicate', 'Start over…', 'Unload']) hasnt(text(barx), w, `not loaded: "${w}" hidden, not disabled`);
  hasnt(barx, 'disabled=""', 'not loaded: nothing disabled in the bar');
  // the row's ⋯ keeps them, off with "Load it first"
  dp.toggleMenu('dX');
  has(html(DatasetsPage), 'disabled="" title="Load it first">Duplicate<', 'not loaded: the row ⋯ keeps Duplicate off, "Load it first"');
  dp.menu = null;
  has(text(html(DatasetsPage)), '—', 'Memory "—"');
  // Remove of another row: asks, then it leaves the list
  dp.act(xr, 'Remove');
  eq(datasets.dialog, { kind: 'remove', ids: ['dX'] }, 'Remove asks');
  await datasets.doRemove();
  await until(() => !datasets.list.some((d) => d.id === 'dX'), 'removed');
  eq(lastToast(), 'Removed bladder', 'the toast, no Undo');

  // switching to the copy: the same History
  const before = dataset.summary.history.map((e) => e.step);
  datasets.pick(C.id);
  await until(() => datasets.currentId === C.id && !steps.busy, 'switched to the copy');
  eq(dataset.summary.history.map((e) => e.step), before, 'the copy has the same History');
  has(html(DatasetsPage), `data-ds-row="${C.id}"`, 'its row');
  section('Datasets');
}

// ================================================================ 2f. Files: Use in Attach Metadata (a dataset open)
{
  await pg.refresh();
  const m = pitem('meta_run2.csv');
  pg.open(m.it.key);
  ui.goto('files');
  eq(pg.useBlock(m), '', 'a dataset open: on');
  await pg.useIn(m);
  const key = steps.items.find((i) => i.step.name === 'attach_metadata').key;
  eq([ui.section, steps.sel], ['analyze', key], 'Attach Metadata opened');
  eq(steps.values[key]?.path, m.it.browser.path, 'with the file picked');
  section('Files: Use in');
}

// ================================================================ 3. the glossary
{
  eq(glossaryEntry('restore point').meaning, 'A saved copy of the data before a step · lets you go back to it', 'restore point');
  eq(glossaryEntry('fingerprint').meaning, "A short code computed from a file's contents · tells copies and changed files apart", 'fingerprint');
  section('glossary');
}

console.log(`${n} checks passed`);
process.exit(0);
