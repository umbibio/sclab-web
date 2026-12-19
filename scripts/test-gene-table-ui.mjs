// Make gene table (docs/contracts/gene-info.md §2) with the mock backend, rendered to HTML (SSR) between store calls.
// Synthetic GFF3 / GTF text with made-up IDs (XYZ_…):
//   1. Files: "Make gene table…" in the ⋯ menu of .gff / .gff3 / .gtf rows (and .gz), not of others;
//   2. the dialog: the source in monospace, Feature type with counts, ID from with a sample, the amber repeats line,
//      Columns with fill % (checked over 50%, the ID left out), Location off, the first 5 rows, "<source>_genes.tsv";
//      the preview again on each change (the latest wins);
//   3. Save table: a gene_table file with its source in meta and the source's genome tags; the toast; closed;
//      the details popover's source line; a hosted table's license and citation;
//   4. GTF attributes; the error line; "Reading … of …" with a bar; no source: the picker; Cancel;
//   5. Save and attach (only with a dataset open): Attach gene info opened with the table picked; from Attach gene info,
//      Save table picks it.
//
//   node scripts/test-gene-table-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-table-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/gene-table-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, runtime, steps, toasts, ui, openPending, files, filesPanel: fp, isGffName, makeSourceOf, geneInfoUi, geneTable, GENE_TABLE_TEXT: G, GENE_TABLE_LIMITS, defaultTableName, FILES_TEXT: T } = U;
const { FilesPanel, MakeGeneTableDialog, GeneInfoDialogs } = U;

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
const html = (C, props = {}) => render(C, { props }).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/ (data-[a-z-]+)=""/g, ' $1');
const bare = (h) => h.replace(/<!--[\s\S]*?-->/g, '');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const text = (h) => h.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const section = (name) => console.log(`ok ${name}`);
const add = async (name, body, kind = 'other') => (await files.call('files.add', { file: new Blob([body]), name, kind })).file;
const item = (name) => fp.items.find((i) => i.name === name);
const rowId = (name) => fp.view.groups.flatMap((g) => g.rows).find((r) => r.item?.name === name)?.id;
const labels = (name) => fp.actions(item(name)).map((a) => a.label);
const dialog = () => html(MakeGeneTableDialog, { source: geneInfoUi.make?.source ?? null, fromAttach: !!geneInfoUi.make?.fromAttach });
const cur = () => geneTable.of(geneInfoUi.make);
const settled = async (d, what) => {
  await new Promise((r) => setTimeout(r, GENE_TABLE_LIMITS.debounceMs + 20));
  await until(() => !d.busy, what);
};
const NB = '\u00a0';

// synthetic GFF3: 7 gene records (XYZ_000006 twice), 3 mRNA; Name on 6 of 7 genes, description on 2
const tsv = (r) => r.map((x) => x.join('\t')).join('\n') + '\n';
const g = (seq, type, s, e, strand, attrs) => [seq, 'toy', type, s, e, '.', strand, '.', attrs];
const GFF3 =
  '##gff-version 3\n' +
  tsv([
    g('chrA', 'gene', 100, 900, '+', 'ID=XYZ_000001;Name=abcA;description=alpha%20protein'),
    g('chrA', 'mRNA', 100, 900, '+', 'ID=XYZ_000001-t1;Parent=XYZ_000001'),
    g('chrA', 'gene', 1000, 1900, '-', 'ID=XYZ_000002;Name=abcB'),
    g('chrA', 'mRNA', 1000, 1900, '-', 'ID=XYZ_000002-t1;Parent=XYZ_000002'),
    g('chrB', 'gene', 50, 500, '+', 'ID=XYZ_000003;Name=abcC'),
    g('chrB', 'gene', 600, 800, '+', 'ID=XYZ_000004;Name=abcD;description=delta'),
    g('chrB', 'gene', 900, 950, '-', 'ID=XYZ_000005;Name=abcE'),
    g('chrB', 'gene', 990, 999, '-', 'ID=XYZ_000006'),
    g('chrB', 'gene', 1990, 1999, '-', 'ID=XYZ_000006;Name=dup'),
    g('chrB', 'mRNA', 990, 999, '-', 'ID=XYZ_000006-t1;Parent=XYZ_000006'),
  ]);
const GTF = tsv([
  g('chrA', 'gene', 100, 900, '+', 'gene_id "XYZ_100001"; gene_name "abcA";'),
  g('chrA', 'transcript', 100, 900, '+', 'gene_id "XYZ_100001"; transcript_id "XYZ_100001.1";'),
  g('chrA', 'gene', 1000, 1900, '-', 'gene_id "XYZ_100002"; gene_name "abcB";'),
]);

await runtime.boot();
runtime.backend.gffMs = 5;

// ================================================================ 1. Files: the ⋯ menu item
{
  const toy = await add('toy.gff3', GFF3);
  await files.call('files.set_organisms', { sha256: toy.sha256, organisms: ['ToyGenome1'] });
  await add('toy.gtf', GTF);
  await add('toy.gff.gz', GFF3 + '# gz\n');
  await add('plain.gff', GFF3.replace(/XYZ_00/g, 'XYZ_20'));
  await add('broken.gff', 'not a gff\n');
  await add('notes.csv', 'gene,value\nXYZ_000001,1\n', 'table');
  await fp.refresh();
  for (const nm of ['toy.gff3', 'toy.gtf', 'toy.gff.gz', 'plain.gff', 'broken.gff']) ok(labels(nm).includes(G.menu), `⋯ menu: Make gene table… on ${nm}`);
  ok(!labels('notes.csv').includes(G.menu), '⋯ menu: not on a .csv');
  eq(G.menu, 'Make gene table…', 'the menu label');
  eq([isGffName('a.GTF.gz'), isGffName('a.gff3.gz'), isGffName('a.gtf.txt')], [true, true, false], 'GFF/GTF names');
  // the rendered menu
  fp.openMenu(rowId('toy.gff3'));
  let h = html(FilesPanel);
  ok(new RegExp(`role="menuitem"[^>]*>${G.menu}</button>`).test(h), 'the ⋯ menu shows it');
  fp.openMenu(rowId('notes.csv'));
  h = html(FilesPanel);
  hasnt(h, `>${G.menu}</button>`, "a .csv's menu: not there");
  fp.openMenu(null);
  // the item opens the dialog on the file (the library path, its fingerprint, its confirmed tags)
  fp.act(item('toy.gff3'), G.menu);
  const src = geneInfoUi.make?.source;
  eq([src?.name, src?.sha256, src?.tags, src?.path, geneInfoUi.make?.fromAttach], ['toy.gff3', toy.sha256, ['ToyGenome1'], toy.path, false], 'opens Make gene table on the file');
  eq(makeSourceOf(item('notes.csv')), null, 'no source for other files');
  section('Files menu');
}

// ================================================================ 2. the dialog
{
  const d = cur();
  ok(d === cur(), 'one state per opening');
  await until(() => d.preview && !d.busy, 'scanned and previewed');
  let h = dialog();
  const t = text(h);
  has(h, '>Make gene table</h2>', 'title');
  has(h, 'class="src mono" data-gt-source>toy.gff3<', 'the source at the top, monospace');
  has(h, `>${G.feature}`, 'Feature type');
  has(h, '>gene · 7</option>', 'feature: gene with its count');
  ok(/<option value="gene"[^>]*selected/.test(h), 'feature: gene the default');
  has(h, '>mRNA · 3</option>', 'feature: mRNA · 3');
  ok(h.indexOf('gene · 7') < h.indexOf('mRNA · 3'), 'the most first');
  has(h, `>${G.idFrom}`, 'ID from');
  has(h, '>ID · XYZ_000001</option>', 'ID from: ID with a sample');
  ok(/<option value="ID"[^>]*selected/.test(h), 'ID from: ID the default');
  has(h, '>Name · abcA</option>', 'ID from: other attributes');
  has(t, '1 repeat · the first row is kept', 'the repeats line');
  has(h, 'class="warn" role="status" data-gt-repeats', 'amber');
  eq(G.repeats(1203), '1,203 repeats · the first row is kept', 'repeats: the spec line');
  eq(G.featureOpt('gene', 8322), 'gene · 8,322', 'feature: the spec line');
  eq(G.idOpt('ID', 'TGME49_200010'), 'ID · TGME49_200010', 'ID from: the spec line');
  eq(G.colOpt('Name', 0.98), 'Name · 98%', 'columns: the spec line');
  ok(/value="Name" checked/.test(h), 'Name (86%) checked');
  has(t, 'Name · 86%', 'Name · 86%');
  has(t, 'description · 29%', 'description · 29%');
  ok(/value="description"(?! checked)/.test(h), 'description (29%) not checked');
  hasnt(h, 'name="gt-col" value="ID"', 'the ID attribute is not a column');
  ok(/name="gt-location"(?! checked)/.test(h), 'Location off by default');
  has(h, `title="${G.locationTip}"`, "Location's tip");
  eq(d.preview.header, ['ID', 'Name'], 'preview header');
  eq(d.preview.rows.length, 5, 'preview: the first 5 rows');
  has(bare(h), '<td>XYZ_000001</td><td>abcA</td>', 'preview rows rendered');
  has(t, '6 rows', 'the row count');
  eq(defaultTableName('toxo.gff.gz'), 'toxo_genes.tsv', 'default name: .gz and .gff dropped');
  has(h, 'name="gt-name"', 'File name field');
  has(h, 'value="toy_genes.tsv"', 'File name: <source>_genes.tsv');
  has(h, '>Cancel</button>', 'Cancel');
  has(t, 'Save table', 'Save table');
  hasnt(h, 'data-gt-attach', 'no dataset: no Save and attach');
  ok(d.canSave, 'can save');
  // changes: the preview again, the latest wins
  d.setFeature('mRNA');
  d.setFeature('gene');
  d.setFeature('mRNA');
  await settled(d, 'preview (mRNA)');
  eq([d.feature, d.idFrom, d.columns, d.preview.header, d.preview.repeats], ['mRNA', 'ID', ['Parent'], ['ID', 'Parent'], 0], 'mRNA: its defaults; the latest preview');
  d.setFeature('gene');
  await settled(d, 'preview (gene)');
  d.setIdFrom('Name');
  await settled(d, 'preview (Name)');
  eq([d.columns, d.preview.header[0]], [[], 'Name'], 'ID from Name: Name leaves the columns');
  d.setIdFrom('ID');
  eq(d.columns, [], 'ID back: the columns as left');
  d.toggleColumn('description');
  await settled(d, 'preview (description)');
  eq(d.preview.header, ['ID', 'description'], 'Columns toggled');
  d.toggleColumn('Name');
  d.setLocation(true);
  await settled(d, 'preview (Location)');
  eq(d.preview.header, ['ID', 'Name', 'description', 'seqid', 'start', 'end', 'strand'], 'Location: seqid, start, end, strand (columns in file order)');
  h = dialog();
  ok(/name="gt-location" checked/.test(h), 'Location checked');
  section('dialog');
}

// ================================================================ 3. Save table, the details popover
{
  const d = cur();
  d.toggleColumn('description');
  d.setLocation(false);
  await settled(d, 'preview');
  const before = toasts.msgs.length;
  const f = await d.save(false);
  ok(f, 'saved');
  eq([f.name, f.kind], ['toy_genes.tsv', 'gene_table'], 'a gene_table file named toy_genes.tsv');
  const toy = files.list.find((x) => x.name === 'toy.gff3');
  eq(f.meta?.source, { name: 'toy.gff3', sha256: toy.sha256, feature: 'gene', id_from: 'ID', columns: ['Name'], location: false }, 'its source in meta');
  eq(f.organisms, ['ToyGenome1'], "the source's genome tag copied");
  ok(files.list.some((x) => x.sha256 === f.sha256 && x.meta?.source), 'Files reloaded');
  eq(toasts.msgs.length, before + 1, 'a toast');
  eq(toasts.msgs.at(-1).text, 'Saved toy_genes.tsv', 'toast: Saved toy_genes.tsv');
  eq(geneInfoUi.make, null, 'closed');
  const body = (await files.call('files.read', { sha256: f.sha256 })).bytes;
  const table = new TextDecoder().decode(body);
  eq(table.split('\n').slice(0, 3), ['ID\tName', 'XYZ_000001\tabcA', 'XYZ_000002\tabcB'], 'the table: TSV, ID first');
  eq(table.trim().split('\n').length, 7, 'one row per ID (the repeat dropped)');
  // the details popover: the source
  await fp.refresh();
  fp.toggleDetails(rowId('toy_genes.tsv'));
  let h = html(FilesPanel);
  has(h, 'data-file-details', 'the details popover');
  const src = h.slice(h.indexOf('data-file-source'), h.indexOf('</dd>', h.indexOf('data-file-source')));
  has(src, '<span class="mono">toy.gff3</span>', 'source: its name in mono');
  has(src, `<span class="mut mono fp8" title="${T.historyShaTip(toy.sha256)}">${toy.sha256.slice(0, 8)}</span>`, 'source: its 8-char fingerprint, muted');
  has(text(src), 'gene · ID from ID · Name', 'source: feature, ID, columns');
  has(text(h), 'Made from', 'the label');
  eq(G.sourceOpts({ name: 'x', sha256: null, feature: 'gene', id_from: 'ID', columns: ['Name', 'description'], location: true }), 'gene · ID from ID · Name, description · Location', 'source line with Location');
  fp.details = null;
  // a hosted table: license and citation as built-in resources
  const hosted = await add('ToyDB-1_X1_genes.tsv', 'ID\tName\nXYZ_000001\tabcA\n', 'gene_table');
  await files.call('files.set_meta', { sha256: hosted.sha256, meta: { hosted: { id: 'toy-1-x', name: 'ToyDB 1 · X1', source: 'ToyDB', release: '1', genome: 'X1', organism: 'Toy', license: 'CC BY 4.0', citation: 'Toy et al. 2026, A made-up gene table.', url: 'https://example.test/x.tsv' } } });
  await fp.refresh();
  fp.toggleDetails(rowId('ToyDB-1_X1_genes.tsv'));
  h = html(FilesPanel);
  has(h, 'data-file-hosted>ToyDB 1 · X1<', 'hosted: its name');
  has(h, `data-file-license>${T.license('CC BY 4.0')}<`, 'hosted: License: CC BY 4.0');
  has(h, 'data-file-citation>Toy et al. 2026, A made-up gene table.<', 'hosted: the citation');
  hasnt(h, 'data-file-source', 'hosted: no source line');
  fp.details = null;
  section('Save table, details');
}

// ================================================================ 4. GTF, errors, Reading, the picker, Cancel
{
  fp.act(item('toy.gtf'), G.menu);
  let d = cur();
  await until(() => d.preview && !d.busy, 'GTF previewed');
  let h = dialog();
  has(h, '>gene · 2</option>', 'GTF: gene · 2');
  has(h, '>gene_id · XYZ_100001</option>', 'GTF: gene_id with its sample');
  eq(d.idFrom, 'gene_id', 'GTF: gene_id the default');
  has(text(h), 'gene_name · 100%', 'GTF: gene_name · 100%');
  eq(d.preview.rows, [['XYZ_100001', 'abcA'], ['XYZ_100002', 'abcB']], 'GTF: key "value"; parsed');
  has(h, 'value="toy_genes.tsv"', 'GTF: default name');
  d.close();
  eq(geneInfoUi.make, null, 'Cancel closes');

  // errors: an unreadable file, the first line
  fp.act(item('broken.gff'), G.menu);
  d = cur();
  await until(() => d.error, 'error');
  h = dialog();
  has(h, "role=\"alert\" data-gt-error>Can't read broken.gff · No features · is it a GFF or GTF file?<", "error: Can't read broken.gff · <detail>");
  hasnt(h, 'name="gt-feature"', 'no options');
  ok(!d.canSave, 'no Save');
  eq(G.cantRead('toxo.gff', 'x'), "Can't read toxo.gff · x", 'the spec line');
  d.close();
  fp.act(item('toy.gff.gz'), G.menu);
  d = cur();
  await until(() => d.error, 'gz error (mock)');
  eq(d.error, "Can't read toy.gff.gz · gzip is not read by the mock", '.gz: opened; the mock says why');
  d.close();

  // Reading 120 of 340 MB: a large file read, with a bar
  eq(G.reading(120e6, 340e6), `Reading 120 of 340${NB}MB`, 'Reading: the spec line');
  GENE_TABLE_LIMITS.reading = 0;
  runtime.backend.gffMs = 300;
  fp.act(item('plain.gff'), G.menu);
  d = cur();
  await until(() => d.reading, 'reading');
  h = dialog();
  has(h, 'data-gt-reading', 'the reading line');
  ok(/Reading 0 of \d+ KB/.test(text(h)), 'Reading 0 of N KB');
  has(h, 'role="progressbar" aria-label="Reading"', 'the bar');
  await until(() => d.preview && !d.busy, 'read');
  hasnt(dialog(), 'data-gt-reading', 'done: the line gone');
  runtime.backend.gffMs = 5;
  GENE_TABLE_LIMITS.reading = 4 * 1024 * 1024;
  d.close();

  // no source: the picker
  geneInfoUi.openMake(null);
  d = cur();
  h = dialog();
  has(h, 'data-gt-picks', 'the picker');
  for (const nm of ['toy.gff3', 'toy.gtf', 'toy.gff.gz', 'plain.gff']) has(h, `>${nm}</button>`, `picker: ${nm}`);
  hasnt(h, '>notes.csv<', 'picker: not a .csv');
  hasnt(h, 'name="gt-feature"', 'picker: no options yet');
  d.pick(d.choices.find((c) => c.name === 'toy.gtf'));
  await until(() => d.preview && !d.busy, 'picked, previewed');
  h = dialog();
  has(h, 'data-gt-source>toy.gtf<', 'picked: the source at the top');
  has(h, 'value="toy_genes.tsv"', 'picked: the default name');
  d.close();
  section('GTF, errors, Reading, picker');
}

// ================================================================ 5. Save and attach, from Attach gene info
{
  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
  await until(() => geneInfoUi.key, 'Attach gene info listed');
  fp.act(item('plain.gff'), G.menu);
  let d = cur();
  await until(() => d.preview && !d.busy, 'previewed');
  const h = dialog();
  ok(/data-sc="btn-primary"[^>]*data-gt-attach/.test(h), 'a dataset open: Save and attach, primary');
  has(h, `>${G.saveAttach}</button>`, 'Save and attach');
  ok(/data-sc="btn-secondary"[^>]*data-gt-save/.test(h), 'Save table secondary');
  ui.section = 'settings';
  const f = await d.save(true);
  eq(f?.name, 'plain_genes.tsv', 'saved');
  eq(geneInfoUi.make, null, 'closed');
  eq([ui.section, steps.sel], ['analyze', geneInfoUi.key], 'Attach gene info opened');
  eq(steps.values[geneInfoUi.key]?.path, f.path, 'with the table picked');
  eq(f.organisms ?? [], [], 'no tags on the source: none copied');
  // from Attach gene info: Save table picks it
  steps.setValue(geneInfoUi.key, 'path', null);
  geneInfoUi.openMake({ path: item('toy.gtf').browser.path, name: 'toy.gtf', sha256: item('toy.gtf').sha256, tags: [] }, true);
  d = cur();
  await until(() => d.preview && !d.busy, 'previewed');
  d.setName(' ');
  eq(await d.save(false), null, 'empty name: not saved');
  eq(d.nameError, 'Name required', 'Name required');
  d.setName('toy_gtf_genes.tsv');
  const g2 = await d.save(false);
  eq(g2?.name, 'toy_gtf_genes.tsv', 'saved under the name given');
  eq(steps.values[geneInfoUi.key]?.path, g2.path, 'from Attach gene info: picked');
  eq(geneInfoUi.make, null, 'closed');
  // the host renders the dialog while open
  geneInfoUi.openMake(null);
  has(html(GeneInfoDialogs), 'data-make-gene-table', 'GeneInfoDialogs hosts it');
  cur().close();
  section('Save and attach');
}

console.log(`gene table UI: ${n} checks passed`);
process.exit(0);
