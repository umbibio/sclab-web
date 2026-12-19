// The left panel's Files (and Datasets) with the mock backend and a fake server (synthetic files only), rendered to
// HTML (SSR) between store calls:
//   1. layout: Datasets, Files, Settings at the bottom; collapsible sections remembered; the rail when collapsed (the
//      pages, Files among them); Show in Files opens the panel with Files expanded; Settings › Files gone, Storage keeps Clear browser files;
//   2. Files: empty state, groups by what it's for, rows (kind icon tooltips, middle-truncated names, sizes, suggested
//      genome tags and their tooltip, confirming one), the View menu (Group by, Show, Reset view, the dot, remembered),
//      the genome button and menu (organism sub-headers), "N hidden" / "Hide N" with dimmed rows, the Filtered line;
//   3. the Genomes… dialog (presets under organisms, free text with its organism, the suggestion as dashed chips);
//   4. rename (errors inline), delete with Undo, details (Used by, fingerprint);
//   5. with a server: location icons, merged copies, Location grouping (root, folders), drag targets that make sense,
//      Copy to server / to this browser (progress "Uploading … · x of y MB", cancel, error with Retry, toasts, free
//      names, tags carried), moving into a folder, delete with Undo, the empty server, "+" menu;
//   6. Show in Files (panel opened, Files expanded, group expanded, the file flashed), the picker's hidden count;
//   7. the dataset's genome line and the gene-overlap line of a step's gene-keyed file.
//
//   node scripts/test-files-panel-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'files-panel-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/files-panel-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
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

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, runtime, steps, toasts, ui, SET_SECS, openPending, files, fileTags, FileFieldState, filesPanel: fp, rootLabel, leftPanel, datasetOrg, geneOverlapCheck, genomeOrgs, orgFilter, orgGuesses, PANEL_TEXT: P, ORG_TEXT: O, VIEW_TEXT: V, TIPS } = U;
const { LeftPanel, FilesPanel, DatasetsList, GenomesDialog, Rail, StorageSection, SettingsPage, FilePicker, GeneOverlapLine } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 10000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/ svelte-[a-z0-9]+/g, "");
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const text = (h) => h.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const lastToast = () => toasts.msgs.at(-1);
const NB = '\u00a0';
const section = (name) => console.log(`ok ${name}`);
const mb = (k) => 'x'.repeat(k * 1024 * 1024);
const ids = (prefix, k) => Array.from({ length: k }, (_, i) => `${prefix}${String(1000 + i).padStart(11, '0')}`);
const add = async (name, body, kind) => (await files.call('files.add', { file: new Blob([body]), name, kind })).file;
const item = (name) => fp.items.find((i) => i.name === name);
const rowOf = (h, name) => {
  const i = h.indexOf(`>${name.slice(-6)}<`);
  return i < 0 ? '' : h.slice(h.lastIndexOf('class="row-wrap', i), h.indexOf('class="row-wrap', i) > 0 ? h.indexOf('class="row-wrap', i) : undefined);
};

await runtime.boot();

// ================================================================ 1. layout
{
  eq(leftPanel.open, true, 'a wide window (or none): the panel starts open');
  let h = html(LeftPanel);
  has(h, 'data-left-panel', 'the panel');
  const t = text(h);
  ok(t.indexOf('Datasets') < t.indexOf('Files') && t.indexOf('Files') < t.lastIndexOf('Settings'), 'Datasets, Files, then Settings');
  ok(h.indexOf('data-version') > h.lastIndexOf('>Settings<'), 'Settings and the version at the bottom');
  has(h, 'aria-label="Collapse panel"', 'the collapse button');
  has(h, 'Open dataset…', 'Datasets: Open dataset…');
  // collapse Datasets: remembered
  leftPanel.toggle('datasets');
  h = html(LeftPanel);
  ok(/id="lp-datasets"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*id="lp-datasets"/.test(h), 'Datasets collapsed');
  hasnt(h, 'Open dataset…', 'collapsed: its content gone');
  eq(JSON.parse(store.get('sclab.leftPanel')).datasets, true, 'remembered per browser');
  leftPanel.reload();
  eq(leftPanel.collapsed.datasets, true, 'read back');
  leftPanel.toggle('datasets');
  // the rail
  leftPanel.setOpen(false);
  h = html(LeftPanel);
  has(h, 'data-rail', 'collapsed: the rail');
  has(h, '>Files</span>', 'the rail: the Files page (docs/contracts/datasets-files-pages.md §0)');
  has(h, 'aria-label="Expand panel"', 'the rail: expand');
  ok(h.indexOf('>Files</span>') < h.indexOf('>Settings</span>'), 'the rail: Files before Settings');
  leftPanel.toggle('files');
  leftPanel.openFiles();
  eq([leftPanel.open, leftPanel.collapsed.files], [true, false], 'openFiles: the panel open, Files expanded');
  // Settings › Files is gone; Storage keeps the numbers and Clear browser files
  eq(SET_SECS.map(([id]) => id).includes('files'), false, 'Settings: no Files section');
  ui.goto('settings');
  ui.setSec = 'storage';
  h = html(StorageSection);
  has(h, 'Browser files', 'Storage: Browser files');
  has(h, 'Clear browser files', 'Storage: Clear browser files');
  ok(TIPS.find((x) => x.id === 'files-library').target.includes('data-panel-section="files"'), 'the Files tip points at the panel');
  ui.goto('analyze');
  section('layout');
}

// ================================================================ 2. Files
{
  await fp.refresh();
  let h = html(FilesPanel);
  has(h, 'No files · drop them here or use +', 'empty');
  has(h, 'title="Add files"', '"+": Add files');
  has(h, 'All genomes', 'the genome button');
  has(h, 'aria-label="Group and filter"', 'the View button');
  hasnt(h, 'data-view-dot', 'the default view: no dot');

  await add('mouse_markers_for_clusters.csv', ['gene_id,cluster', ...ids('ENSMUSG', 30).map((g, i) => `${g},${i % 3}`)].join('\n'), 'markers');
  await add('meta.csv', ['barcode,leiden', 'AAACCTGAGAAACCAT-1,0', 'AAACCTGAGAAACCGC-1,1'].join('\n'), 'table');
  await add('sets.gmt', 'A\tna\tCD3E\tLYZ\tNKG7\n', 'gene_sets');
  await add('model.pkl', 'pickle', 'model');
  await fp.refresh();
  await until(() => orgGuesses.has(`sha:${item('mouse_markers_for_clusters.csv').sha256}`), 'the guesses');
  h = html(FilesPanel);
  const t = text(h);
  ok(t.indexOf('Cell metadata') < t.indexOf('Gene sets and markers') && t.indexOf('Gene sets and markers') < t.indexOf('Models'), 'groups in order');
  hasnt(t, 'Reference datasets', 'empty groups hidden');
  has(h, 'title="Marker table"', 'kind icon tooltip: Marker table');
  has(h, 'title="Cell table"', 'kind icon tooltip: Cell table');
  has(h, '>mouse_markers_for_clus</span><span class="nb">ters.csv<', 'the name: middle-truncated, the end kept');
  has(h, 'class="tag guess"', 'a suggested tag: dashed');
  has(h, '>GRCm39<', 'the suggested genome');
  has(h, 'title="Suggested · from ENSMUSG gene IDs · check the assembly"', 'its tooltip');
  hasnt(h, 'data-loc=', 'no server: no location icons');
  ok(/<span class="size">[^<]*B<\/span>/.test(h), 'sizes');
  // confirm the suggestion
  fp.confirmGuess(item('mouse_markers_for_clusters.csv'));
  await until(() => files.list.find((f) => f.name.startsWith('mouse_markers'))?.organisms?.[0] === 'GRCm39', 'confirmed');
  h = html(FilesPanel);
  hasnt(h, 'class="tag guess"', 'confirmed: no longer dashed');
  has(h, '<span class="tag"', 'a confirmed tag');

  // the View menu
  fp.viewMenu = true;
  h = html(FilesPanel);
  for (const s of ['Group by', "What it's for", 'Step', 'Organism', 'Genome', 'Location', 'None', 'Show', 'This browser', 'Only files used in this dataset', 'Reset view']) has(text(h), s, `View menu: ${s}`);
  hasnt(h, '>Server</button>', 'View menu: no Server without one');
  fp.setGroupBy('none');
  fp.viewMenu = false;
  h = html(FilesPanel);
  has(h, 'data-view-dot', 'not the default: the dot');
  eq(JSON.parse(store.get('sclab.filesView')).groupBy, 'none', 'Group by remembered');
  fp.setGroupBy('step');
  fp.reloadView();
  eq(fp.groupBy, 'step', 'read back');
  fp.stepsOverride = [{ name: 'sctype', label: 'scType', kinds: ['markers', 'gene_sets'] }];
  h = html(FilesPanel);
  has(text(h), 'scType', 'Step: a step that takes markers');
  has(text(h), 'No step', 'Step: files no step takes');
  fp.resetView();
  eq(fp.groupBy, 'purpose', 'Reset view');
  // collapsed groups per grouping
  fp.toggleGroup('models');
  hasnt(text(html(FilesPanel)), 'model.pkl', 'a collapsed group');
  eq(JSON.parse(store.get('sclab.filesView')).collapsed.purpose, ['models'], 'remembered per grouping');
  fp.toggleGroup('models');
  // Show filters
  fp.toggleShow('browser');
  h = html(FilesPanel);
  has(text(h), 'Filtered · 4 hidden · Reset', 'the Filtered line');
  fp.resetView();

  // the genome filter
  orgFilter.toggle('GRCh38');
  h = html(FilesPanel);
  has(h, '>GRCh38<', 'the button: the active genome');
  has(text(h), '1 hidden', '"1 hidden" in Gene sets and markers');
  hasnt(h, '>ters.csv<', 'the mouse file hidden');
  fp.toggleHidden('sets');
  h = html(FilesPanel);
  has(text(h), 'Hide 1', '"Hide 1"');
  has(h, 'class="row dim', 'shown dimmed');
  fp.toggleHidden('sets');
  // the menu's groups (genomes under organism sub-headers): organisms.ts menuGroups, unit-tested
  orgFilter.toggle('GRCm39');
  eq(orgFilter.active, ['GRCh38', 'GRCm39'], 'several active');
  eq(JSON.parse(store.get('sclab.organisms.active')), ['GRCh38', 'GRCm39'], 'remembered');
  has(html(FilesPanel), 'GRCh38, GRCm39', 'the button: "GRCh38, GRCm39"');
  orgFilter.showAll();
  eq(orgFilter.active, [], 'Show all');
  section('Files: rows, groups, View menu, genome filter');
}

// ================================================================ 3. the Genomes… dialog, rename, delete, details
{
  const it = item('sets.gmt');
  fp.openOrganisms(it);
  const d = fp.orgDialog;
  let h = html(GenomesDialog, { d });
  has(h, '>Genomes <', 'title: Genomes');
  for (const [org, g] of [['human', 'GRCh38'], ['mouse', 'GRCm39'], ['yeast', 'R64']]) {
    has(h, `>${org}<`, `presets: ${org}`);
    has(h, `>${g}<`, `presets: ${g}`);
  }
  has(h, 'placeholder="Add genome"', 'free text');
  d.toggle('GRCh38');
  d.text = 'TgRH88';
  d.addText();
  eq(d.custom, ['TgRH88'], 'a free-text genome');
  h = html(GenomesDialog, { d });
  has(h, 'aria-label="Organism of TgRH88"', 'its organism select');
  d.setOrganism('TgRH88', 'toxoplasma-custom');
  await d.save();
  eq(fileTags(files.list.find((f) => f.name === 'sets.gmt')), ['GRCh38', 'TgRH88'], 'saved: the tags');
  eq(genomeOrgs.map.TgRH88, 'toxoplasma-custom', 'its organism remembered');
  eq(fp.orgDialog, null, 'closed');
  fp.setGroupBy('organism');
  eq(fp.view.groups.map((g) => g.label), ['human', 'mouse', 'toxoplasma-custom', 'No genome'], 'Organism grouping: the chosen organism');
  fp.resetView();
  // a suggestion: dashed chips
  const g = await add('ens.csv', ['gene', ...ids('ENSG', 30)].join('\n'), 'markers');
  await fp.refresh();
  await until(() => item('ens.csv')?.guess, 'guessed');
  fp.openOrganisms(item('ens.csv'));
  eq(fp.orgDialog.chips, [{ tag: 'GRCh38', guessed: true }], 'the guess: a dashed chip');
  fp.orgDialog.close();
  // rename
  fp.startRename(item('model.pkl'), 'models');
  fp.renaming.text = ' ';
  await fp.commitRename();
  eq(fp.renaming.error, 'Name required', 'rename: Name required');
  fp.renaming.text = 'meta.csv';
  await fp.commitRename();
  eq(fp.renaming.error, 'Name already used', 'rename: Name already used');
  h = html(FilesPanel);
  has(h, 'role="alert">Name already used', 'the error inline');
  fp.renaming.text = 'clf.pkl';
  eq(await fp.commitRename(), true, 'renamed');
  ok(item('clf.pkl'), 'the new name');
  // details
  const row = `sets|${item('sets.gmt').key}`;
  fp.toggleDetails(row);
  h = html(FilesPanel);
  has(h, 'data-file-details', 'the details popover');
  has(text(h), 'Used by', 'Used by …');
  has(text(h), 'Fingerprint', 'the fingerprint');
  fp.toggleDetails(row);
  // the ⋯ menu
  fp.openMenu(row);
  h = html(FilesPanel);
  for (const s of ['Rename', 'Genomes…', 'Download', 'Delete']) has(h, `>${s}</button>`, `menu: ${s}`);
  hasnt(h, '>Copy to server<', 'menu: no copy without a server');
  fp.menu = null;
  // delete (unused): at once, Undo
  await fp.remove(item('ens.csv'));
  ok(!item('ens.csv'), 'deleted');
  eq(lastToast().text, 'Deleted ens.csv', 'toast');
  lastToast().act.run();
  await until(() => files.list.some((f) => f.name === 'ens.csv'), 'Undo');
  section('Genomes dialog, rename, details, menu, delete');
}

// ================================================================ 5. a server
class FakeServer {
  root = '~/sclab-data';
  files = new Map();
  dirs = new Set(['data']);
  tagMap = {};
  trash = new Map();
  fail = null;
  gate = null;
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
    if (this.fail) {
      const e = this.fail;
      this.fail = null;
      throw new Error(e);
    }
    const step = 256 * 1024;
    for (let done = 0; done < blob.size; done += step) {
      if (o.signal?.aborted) throw Object.assign(new Error('Canceled'), { type: 'Cancelled' });
      o.onProgress?.(Math.min(done + step, blob.size), blob.size);
      if (this.gate) await this.gate;
    }
    this.files.set(path, { blob, modified: new Date().toISOString() });
  }
  async download(path, o = {}) {
    const f = this.files.get(path);
    o.onProgress?.(f.blob.size, f.blob.size);
    return f.blob;
  }
  async head(path, bytes) {
    return (await this.files.get(path).blob.slice(0, bytes).text());
  }
  async move(path, dir) {
    const name = path.split('/').pop();
    const to = dir ? `${dir}/${name}` : name;
    this.files.set(to, this.files.get(path));
    this.files.delete(path);
    if (this.tagMap[path]) {
      this.tagMap[to] = this.tagMap[path];
      delete this.tagMap[path];
    }
    return { path: to, name };
  }
  async rename(path, name) {
    const to = path.includes('/') ? `${path.slice(0, path.lastIndexOf('/'))}/${name}` : name;
    return this.move(path, '').then(() => ({ path: to, name }));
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
}

{
  eq([rootLabel('/home/ana/sclab-data', '/home/ana'), rootLabel('/home/ana', '/home/ana'), rootLabel('/srv/data', '/home/ana')], ['~/sclab-data', '~', '/srv/data'], 'the root as shown');
  const srv = new FakeServer();
  srv.files.set('meta.csv', { blob: new Blob([['barcode,leiden', 'AAACCTGAGAAACCAT-1,0', 'AAACCTGAGAAACCGC-1,1'].join('\n')]), modified: '2026-12-01T00:00:00Z' });
  srv.files.set('data/other.csv', { blob: new Blob(['barcode,x\nAAACCTGAGAAACCAT-1,1\n']), modified: '2026-12-01T00:00:00Z' });
  fp.serverOverride = srv;
  await fp.syncServer(true);
  await fp.refresh();
  let h = html(FilesPanel);
  has(h, 'data-loc="browser"', 'a laptop icon');
  has(h, 'data-loc="server"', 'a server icon');
  const both = item('meta.csv');
  eq(both.locations, ['browser', 'server'], 'the same fingerprint on both: one item');
  has(h, 'title="In this browser"', 'laptop tooltip');
  has(h, 'title="On the server"', 'server tooltip');
  // "+" menu with a server
  fp.addMenu = true;
  h = html(FilesPanel);
  has(h, '>Add to this browser<', '"+": Add to this browser');
  has(h, '>Add to server<', '"+": Add to server');
  fp.addMenu = false;
  // View: Server shown
  fp.viewMenu = true;
  has(html(FilesPanel), '>Server</button>', 'View menu: Server with one');
  fp.viewMenu = false;
  // Location grouping: browser total, the server root, folders
  fp.setGroupBy('location');
  h = html(FilesPanel);
  has(text(h), 'This browser', 'Location: This browser');
  has(h, '>~/sclab-data<', 'Location: the root');
  has(h, 'data-folder="data"', 'a folder row');
  hasnt(text(h), 'other.csv', 'closed folder');
  fp.toggleFolder('data');
  has(text(html(FilesPanel)), 'other.csv', 'opened folder: its file');

  // drag a browser-only file: only "Copy to server"
  const sets = item('sets.gmt');
  fp.startDrag(sets, `browser|${sets.key}`);
  eq(fp.dropTargets, ['server'], 'drop targets: Copy to server only');
  h = html(FilesPanel);
  has(h, 'data-drop-target="server"', 'the target slides in');
  has(text(h), 'Copy to server', 'labelled');
  hasnt(h, 'data-drop-target="browser"', 'no Copy to this browser');
  await fp.drop({ copy: 'server' });
  await until(() => srv.files.has('sets.gmt') && !fp.transfers.length, 'copied');
  eq(lastToast().text, 'Copied sets.gmt to server', 'toast: Copied … to server');
  eq(srv.tagMap['sets.gmt'], ['GRCh38', 'TgRH88'], 'tags carried');
  await until(() => item('sets.gmt').locations.length === 2, 'both sides now');
  // the same name again: a free name
  const blob = new Blob(['A\tna\tX\n']);
  await add('clash.gmt', 'A\tna\tCD3E\n', 'gene_sets');
  srv.files.set('clash.gmt', { blob, modified: '2026-12-01T00:00:00Z' });
  await fp.refresh();
  fp.copyToServer(fp.items.find((i) => i.name === 'clash.gmt' && i.browser));
  await until(() => srv.files.has('clash (2).gmt') && !fp.transfers.length, 'a free name');
  eq(lastToast().text, 'Copied clash (2).gmt to server', 'markers (2) rule');

  // progress, cancel
  await add('big.csv', 'gene\n' + mb(3), 'table');
  await fp.refresh();
  let release;
  srv.gate = new Promise((r) => (release = r));
  const t1 = fp.copyToServer(item('big.csv'));
  await until(() => fp.transfers[0]?.done > 0, 'progress');
  eq(fp.line(fp.transfers[0]), `Uploading big.csv · 0 of 3${NB}MB`, 'the progress line');
  h = html(FilesPanel);
  has(h, 'class="bar"', 'the thin bar');
  has(h, 'aria-label="Cancel copy of big.csv"', '× to cancel');
  fp.cancel(fp.transfers[0]);
  release();
  srv.gate = null;
  await new Promise((r) => setTimeout(r, 50));
  eq([fp.transfers.length, srv.files.has('big.csv')], [0, false], 'canceled: no row, no file');
  ok(t1, 'a transfer');
  // an error, Retry
  srv.fail = 'Disk full';
  fp.copyToServer(item('big.csv'));
  await until(() => fp.transfers[0]?.status === 'error', 'the error');
  eq(fp.line(fp.transfers[0]), "Can't copy big.csv · Disk full", 'the error line');
  h = html(FilesPanel);
  has(h, '>Retry<', 'Retry');
  fp.retry(fp.transfers[0]);
  await until(() => srv.files.has('big.csv') && !fp.transfers.length, 'retried');

  // Copy to this browser
  await fp.loadServer();
  const other = item('other.csv');
  fp.startDrag(other, `server|${other.key}`);
  eq(fp.dropTargets, ['browser'], 'a server-only file: Copy to this browser');
  ok(fp.canMoveInto(''), 'it can move to the root');
  ok(!fp.canMoveInto('data'), 'not into its own folder');
  fp.endDrag();
  fp.copyToBrowser(other);
  await until(() => files.list.some((f) => f.name === 'other.csv') && !fp.transfers.length, 'downloaded');
  eq(lastToast().text, 'Copied other.csv to this browser', 'toast: to this browser');
  // move into a folder
  const big = item('big.csv');
  fp.startDrag(big, `server|${big.key}`);
  await fp.drop({ folder: 'data' });
  await until(() => srv.files.has('data/big.csv'), 'moved');
  ok(!srv.files.has('big.csv'), 'moved, not copied');
  // delete on the server: Undo
  await fp.remove(item('big.csv'), 'server');
  ok(!srv.files.has('data/big.csv'), 'server delete');
  eq(lastToast().text, 'Deleted big.csv', 'toast');
  lastToast().act.run();
  await until(() => srv.files.has('data/big.csv'), 'restored');
  // the menu of a browser-only file offers Copy to server
  await fp.loadServer();
  fp.openMenu('x');
  eq(fp.actions(item('clf.pkl')).map((a) => a.label), ['Rename', 'Genomes…', 'Copy to server', 'Download', 'Delete'], 'menu: Copy to server');
  eq(fp.actions(item('other.csv'), 'server').map((a) => a.label).includes('Copy to this browser'), false, 'on both sides: no copy');
  fp.menu = null;
  // an empty server
  const empty = new FakeServer();
  empty.dirs.clear();
  fp.serverOverride = empty;
  await fp.syncServer(true);
  has(text(html(FilesPanel)), 'No files in ~/sclab-data', 'the empty server');
  fp.serverOverride = srv;
  await fp.syncServer(true);
  fp.resetView();
  section('server: icons, Location, copies, progress, errors, moves, deletes');
}

// ================================================================ 6. Show in Files
{
  leftPanel.toggle('files');
  fp.toggleGroup('models');
  fp.toggleShow('browser');
  fp.toggleShow('server');
  const f = files.list.find((x) => x.name === 'clf.pkl');
  await fp.reveal({ sha256: f.sha256 });
  eq(leftPanel.collapsed.files, false, 'Files expanded');
  eq(fp.isCollapsed('models'), false, 'its group expanded');
  eq(fp.show.browser, true, 'a hiding Show filter lifted');
  eq(fp.highlight, `sha:${f.sha256}`, 'the file flashed');
  // the picker: Show in Files, the hidden count
  orgFilter.toggle('GRCm39');
  const st = new FileFieldState(['markers', 'gene_sets'], () => {});
  st.toggle();
  await until(() => files.loaded, 'loaded');
  ok(st.hidden.length >= 1, 'the picker: files the filter hides');
  const h = html(FilePicker, { st, id: 'p' });
  has(h, '>Show in Files<', 'the picker: Show in Files');
  has(h, `>${st.hidden.length} hidden<`, 'the picker: N hidden');
  orgFilter.showAll();
  section('Show in Files');
}

// ================================================================ 7. the dataset's genome, the gene-overlap line
{
  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
  fp.stepsOverride = null;
  await until(() => steps.list.length, 'steps');
  ok(fp.stepList.some((x) => x.kinds.includes('table')), 'steps.list: a step takes tables (Attach Metadata)');
  datasetOrg.reset();
  await datasetOrg.refresh();
  const h = html(DatasetsList);
  ok(datasetOrg.genomes.length, `the mock dataset's genome guessed (${datasetOrg.genomes})`);
  has(h, O.datasetLine(datasetOrg.genomes), 'the dataset line');
  eq(O.datasetLine(['GRCh38']), 'Genome: GRCh38 (guessed)', 'the dataset line text');
  // a gene set mostly of the dataset's genes: no line; one of other genes: the line
  const good = await add('good.gmt', 'A\tna\tCD3E\tLYZ\tNKG7\tCD14\n', 'gene_sets');
  const bad = await add('bad.gmt', 'A\tna\t' + ids('TGGT1_', 20).join('\t') + '\n', 'gene_sets');
  const none = await add('few.gmt', 'A\tna\tCD3E\t' + Array.from({ length: 9 }, (_, i) => `Xyz${i}`).join('\t') + '\n', 'gene_sets');
  await files.load();
  for (const f of [good, bad, none]) await geneOverlapCheck.ensure(files, f);
  eq(geneOverlapCheck.get(good), { matched: 4, total: 4 }, 'overlap: all in');
  eq(text(html(GeneOverlapLine, { file: good })).trim(), '', 'fine: no line');
  eq(text(html(GeneOverlapLine, { file: bad })).trim(), "None of the table's genes are in this dataset · check IDs vs symbols", 'none in: the line');
  eq(text(html(GeneOverlapLine, { file: none })).trim().startsWith('Only 1 of 10 table genes are in this dataset'), true, 'few in: the line');
  const meta = files.list.find((f) => f.name === 'meta.csv');
  await geneOverlapCheck.ensure(files, meta);
  eq(geneOverlapCheck.get(meta), null, 'a cell table: no check');
  section('dataset genome line, gene overlap');
}

console.log(`test-files-panel-ui: ${n} checks passed`);
process.exit(0);
