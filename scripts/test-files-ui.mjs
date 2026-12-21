// The Files page's stores and the pieces around it with the mock backend and a fake server (synthetic files only),
// rendered to HTML (SSR) between store calls:
//   1. Settings › Files gone, Storage keeps Clear browser files; the Files tip targets the rail's Files button;
//   2. the library: kind detection, suggested genome tags and the genome filter (the picker's);
//   3. the Genomes… dialog (presets under organisms, free text with its organism, the suggestion as dashed chips);
//   4. with a server: location icons, merged copies, Add files menu, Copy to server / to this browser on the page
//      (progress "Uploading … · x of y MB", cancel, error with Retry, toasts, free names, tags carried), moving into a
//      folder (the details' Folder select);
//   5. Show in Files: the Files page with the file selected, filters lifted, its group expanded, the picker's hidden count;
//   6. the dataset's genome line and the gene-overlap line of a step's gene-keyed file.
//
//   node scripts/test-files-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'files-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/files-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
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
const { render, dataset, runtime, steps, toasts, ui, SET_SECS, openPending, files, fileTags, FileFieldState, filesPanel: fp, filesPage: pg, rootLabel, datasetOrg, geneOverlapCheck, genomeOrgs, orgFilter, orgGuesses, PANEL_TEXT: P, ORG_TEXT: O, FP_TEXT: FT, TIPS } = U;
const { FilesPage, GenomesDialog, Rail, StorageSection, SettingsPage, FilePicker, GeneOverlapLine } = U;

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
const pitem = (name) => pg.items.find((p) => p.it.name === name);

await runtime.boot();

// ================================================================ 1. Settings, the tip
{
  eq(SET_SECS.map(([id]) => id).includes('files'), false, 'Settings: no Files section');
  ui.goto('settings');
  ui.setSec = 'storage';
  const h = html(StorageSection);
  has(h, 'Browser files', 'Storage: Browser files');
  has(h, 'Clear browser files', 'Storage: Clear browser files');
  ok(TIPS.find((x) => x.id === 'files-library').target.includes('data-nav="files"'), 'the Files tip points at the rail');
  has(html(Rail), 'data-nav="files"', 'the rail has that button');
  ui.goto('analyze');
  section('Settings, the tip');
}

// ================================================================ 2. the library: kinds, suggested genomes, the genome filter
{
  await fp.refresh();
  eq(fp.empty, true, 'empty');
  await add('mouse_markers_for_clusters.csv', ['gene_id,cluster', ...ids('ENSMUSG', 30).map((g, i) => `${g},${i % 3}`)].join('\n'), 'markers');
  await add('meta.csv', ['barcode,leiden', 'AAACCTGAGAAACCAT-1,0', 'AAACCTGAGAAACCGC-1,1'].join('\n'), 'table');
  await add('sets.gmt', 'A\tna\tCD3E\tLYZ\tNKG7\n', 'gene_sets');
  await add('model.pkl', 'pickle', 'model');
  await fp.refresh();
  await until(() => orgGuesses.has(`sha:${item('mouse_markers_for_clusters.csv').sha256}`), 'the guesses');
  const m = item('mouse_markers_for_clusters.csv');
  eq([m.tags, !!m.guess], [['builtin:GRCm39'], true], 'a suggested genome from ENSMUSG gene IDs (by its registry id)');
  await pg.refresh();
  let h = html(FilesPage);
  has(h, '>GRCm39<', 'the suggested genome on the page');
  has(h, 'class="tag guess"', 'a suggestion: dashed');
  // confirmed (what the Genomes… dialog's Save writes)
  await fp.setTags(m, [...m.tags]);
  await until(() => files.list.find((f) => f.name.startsWith('mouse_markers'))?.organisms?.[0] === 'builtin:GRCm39', 'confirmed (stored by id)');
  h = html(FilesPage);
  hasnt(h, 'class="tag guess"', 'confirmed: no longer dashed');

  // the genome filter (the picker's)
  orgFilter.toggle('GRCh38');
  orgFilter.toggle('GRCm39');
  eq(orgFilter.active, ['GRCh38', 'GRCm39'], 'several active');
  eq(JSON.parse(store.get('sclab.organisms.active')), ['GRCh38', 'GRCm39'], 'remembered');
  orgFilter.showAll();
  eq(orgFilter.active, [], 'Show all');
  section('library: kinds, suggested genomes, the genome filter');
}

// ================================================================ 3. the Genomes… dialog
{
  pg.editGenomes(pitem('sets.gmt'));
  const d = pg.orgDialog;
  let h = html(GenomesDialog, { d });
  has(h, '>Genomes <', 'title: Genomes');
  for (const [org, g] of [['Homo sapiens', 'GRCh38'], ['Mus musculus', 'GRCm39'], ['Saccharomyces cerevisiae', 'R64']]) {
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
  eq(fileTags(files.list.find((f) => f.name === 'sets.gmt')), ['builtin:GRCh38', 'TgRH88'], 'saved: the tags (a registry genome by id, free text as typed)');
  eq(genomeOrgs.map.TgRH88, 'toxoplasma-custom', 'its organism remembered');
  eq(pg.orgDialog, null, 'closed');
  // a suggestion: dashed chips
  await add('ens.csv', ['gene', ...ids('ENSG', 30)].join('\n'), 'markers');
  await fp.refresh();
  await until(() => item('ens.csv')?.guess, 'guessed');
  pg.editGenomes(pitem('ens.csv'));
  eq(pg.orgDialog.chips, [{ tag: 'builtin:GRCh38', guessed: true }], 'the guess: a dashed chip');
  pg.orgDialog.confirm('GRCh38');
  await pg.orgDialog.save();
  eq(fileTags(files.list.find((f) => f.name === 'ens.csv')), ['builtin:GRCh38'], 'a dashed chip confirmed in the dialog');
  section('Genomes dialog');
}

// ================================================================ 4. a server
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
  await pg.refresh();
  let h = html(FilesPage);
  has(h, 'data-loc="browser"', 'a laptop icon');
  has(h, 'data-loc="server"', 'a server icon');
  const both = item('meta.csv');
  eq(both.locations, ['browser', 'server'], 'the same fingerprint on both: one item');
  has(h, 'title="In this browser"', 'laptop tooltip');
  has(h, 'title="On the server"', 'server tooltip');
  // Add files with a server: a menu
  pg.openMenu('add');
  h = html(FilesPage);
  has(h, `>${FT.toBrowser}<`, 'Add files: To this browser');
  has(h, `>${FT.toServer}<`, 'Add files: To server');
  pg.menu = null;

  // Copy to server (the page's bulk action): the row, the toast, the tags carried
  pg.copyToServer([pitem('sets.gmt')]);
  await until(() => srv.files.has('sets.gmt') && !fp.transfers.length, 'copied');
  eq(lastToast().text, 'Copied sets.gmt to server', 'toast: Copied … to server');
  eq(srv.tagMap['sets.gmt'], ['builtin:GRCh38', 'TgRH88'], 'tags carried');
  await until(() => item('sets.gmt').locations.length === 2, 'both sides now');
  // the same name again: a free name
  await add('clash.gmt', 'A\tna\tCD3E\n', 'gene_sets');
  srv.files.set('clash.gmt', { blob: new Blob(['A\tna\tX\n']), modified: '2026-12-01T00:00:00Z' });
  await pg.refresh();
  pg.copyToServer([pg.items.find((p) => p.it.name === 'clash.gmt' && p.it.browser)]);
  await until(() => srv.files.has('clash (2).gmt') && !fp.transfers.length, 'a free name');
  eq(lastToast().text, 'Copied clash (2).gmt to server', 'markers (2) rule');

  // progress, cancel: on the Files page, under the toolbar
  await add('big.csv', 'gene\n' + mb(3), 'table');
  await pg.refresh();
  let release;
  srv.gate = new Promise((r) => (release = r));
  pg.copyToServer([pitem('big.csv')]);
  await until(() => fp.transfers[0]?.done > 0, 'progress');
  eq(fp.line(fp.transfers[0]), `Uploading big.csv · 0 of 3${NB}MB`, 'the progress line');
  h = html(FilesPage);
  has(text(h), `Uploading big.csv · 0 of 3${NB}MB`.replace(NB, ' '), 'the progress row on the page');
  has(h, 'class="pbar"', 'the thin bar');
  has(h, 'aria-label="Cancel copy of big.csv"', '× to cancel');
  fp.cancel(fp.transfers[0]);
  release();
  srv.gate = null;
  await new Promise((r) => setTimeout(r, 50));
  eq([fp.transfers.length, srv.files.has('big.csv')], [0, false], 'canceled: no row, no file');
  // an error, Retry
  srv.fail = 'Disk full';
  pg.copyToServer([pitem('big.csv')]);
  await until(() => fp.transfers[0]?.status === 'error', 'the error');
  eq(fp.line(fp.transfers[0]), "Can't copy big.csv · Disk full", 'the error line');
  h = html(FilesPage);
  has(h, '>Retry<', 'Retry');
  has(h, 'aria-label="Dismiss"', 'Dismiss');
  fp.retry(fp.transfers[0]);
  await until(() => srv.files.has('big.csv') && !fp.transfers.length, 'retried');

  // Copy to this browser
  await fp.loadServer();
  eq(pg.canCopyToBrowser, false, 'nothing checked: no bulk copy');
  pg.copyToBrowser([pitem('other.csv')]);
  await until(() => files.list.some((f) => f.name === 'other.csv') && !fp.transfers.length, 'downloaded');
  eq(lastToast().text, 'Copied other.csv to this browser', 'toast: to this browser');

  // the details' Folder select moves a server file between folders
  pg.open(item('big.csv').key);
  h = html(FilesPage);
  has(h, 'data-fp-folder', 'the Folder select');
  has(h, '>~/sclab-data/data<', 'its folders');
  eq(pg.folders.map((f) => f.path), ['', 'data'], 'the root, then the folders');
  await pg.moveTo(pitem('big.csv'), 'data');
  await until(() => srv.files.has('data/big.csv'), 'moved');
  ok(!srv.files.has('big.csv'), 'moved, not copied');
  pg.open(item('model.pkl').key);
  hasnt(html(FilesPage), 'data-fp-folder', 'a browser-only file: no Folder select');
  // an empty server
  const empty = new FakeServer();
  empty.dirs.clear();
  fp.serverOverride = empty;
  await fp.syncServer(true);
  eq(pg.folders.length, 1, 'an empty server: only the root');
  fp.serverOverride = srv;
  await fp.syncServer(true);
  section('server: icons, copies on the page, progress, errors, Folder moves');
}

// ================================================================ 5. Show in Files
{
  const f = files.list.find((x) => x.name === 'model.pkl');
  ui.goto('analyze');
  pg.setText('no such file');
  pg.toggleGroup('models');
  eq(pg.isCollapsed('models'), true, 'its group collapsed');
  await pg.reveal({ sha256: f.sha256 });
  eq(ui.section, 'files', 'the Files page opened');
  eq(pg.filters.text, '', 'a hiding filter lifted');
  eq(pg.isCollapsed('models'), false, 'its group expanded');
  eq(pg.focus, `sha:${f.sha256}`, 'the file selected');
  eq(pg.scrollTo?.key, `sha:${f.sha256}`, 'asked to scroll to');
  has(html(FilesPage), `data-fp-row="sha:${f.sha256}"`, 'its row drawn');
  has(html(FilesPage), 'data-fp-details', 'its details open');
  await pg.reveal({ name: 'no-such-file.csv' });
  eq(pg.focus, `sha:${f.sha256}`, 'not found: nothing changes');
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
  ui.goto('analyze');
  section('Show in Files');
}

// ================================================================ 6. the dataset's genome, the gene-overlap line
{
  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
  fp.stepsOverride = null;
  await until(() => steps.list.length, 'steps');
  ok(fp.stepList.some((x) => x.kinds.includes('table')), 'steps.list: a step takes tables (Attach Metadata)');
  datasetOrg.reset();
  await datasetOrg.refresh();
  ok(datasetOrg.genomes.length, `the mock dataset's genome guessed (${datasetOrg.genomes})`);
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

console.log(`test-files-ui: ${n} checks passed`);
process.exit(0);
