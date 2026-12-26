// Make gene table (docs/contracts/gene-info.md §2) with the mock backend, rendered to HTML (SSR) between store calls.
// Synthetic GFF3 / GTF text with made-up IDs (XYZ_…):
//   1. Files page: "Make gene table…" for .gff / .gff3 / .gtf files (and .gz), not for others;
//   2. the dialog: the source in monospace, Feature type with counts, ID from with a sample, the amber repeats line,
//      Columns with fill % (checked over 50%, the ID left out), Location off, the first 5 rows, "<source>_genes.tsv";
//      the preview again on each change (the latest wins);
//   3. Save table: a gene_table file with its source in meta and the source's genome tags; the toast; closed;
//      the details popover's source line; a hosted table's license and citation;
//   4. GTF attributes; the error line; "Reading … of …" with a bar; no source: the picker; Cancel;
//   5. Save and attach (only with a dataset open): Attach gene info opened with the table picked; from Attach gene info,
//      Save table picks it;
//   6. Genome and Release (docs/contracts/gene-info.md, "Genome and Release"): the prefill from the file's tag, the dashed
//      suggestion from the header and its click, an empty genome, Release disabled / enabled, an existing release vs a new
//      one, both toasts, the replace confirm (Cancel, Replace), "Add genome…" returning the new genome chosen.
//
//   node scripts/test-gene-table-ui.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
const { render, dataset, runtime, steps, toasts, ui, openPending, files, filesPanel: fp, filesPage: pg, isGffName, makeSourceOf, geneInfoUi, geneTable, genomeStore, genomeForm, GENE_TABLE_TEXT: G, GENE_TABLE_LIMITS, defaultTableName, FILES_TEXT: T, FP_TEXT } = U;
const { FilesPage, MakeGeneTableDialog, GeneInfoDialogs, PreviewView, DESCRIPTION, gffScan, gffTable, descColumn, previewColumns, textPreview } = U;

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
const pitem = (name) => pg.items.find((p) => p.it.name === name);
const canMake = (name) => pg.canMakeTable(pitem(name));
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
  for (const nm of ['toy.gff3', 'toy.gtf', 'toy.gff.gz', 'plain.gff', 'broken.gff']) ok(canMake(nm), `Files page: Make gene table… on ${nm}`);
  ok(!canMake('notes.csv'), 'Files page: not on a .csv');
  eq(G.menu, 'Make gene table…', 'the menu label');
  eq([isGffName('a.GTF.gz'), isGffName('a.gff3.gz'), isGffName('a.gtf.txt')], [true, true, false], 'GFF/GTF names');
  // the rendered details: the button on a GFF, none on a .csv
  await pg.refresh();
  pg.open(item('toy.gff3').key);
  let h = html(FilesPage);
  has(h, `>${G.menu}</button>`, 'the details show it');
  pg.open(item('notes.csv').key);
  h = html(FilesPage);
  hasnt(h, `>${G.menu}</button>`, "a .csv's details: not there");
  pg.focus = null;
  // the button opens the dialog on the file (the library path, its fingerprint, its confirmed tags)
  pg.makeTable(pitem('toy.gff3'));
  const src = geneInfoUi.make?.source;
  eq([src?.name, src?.sha256, src?.tags, src?.path, geneInfoUi.make?.fromAttach], ['toy.gff3', toy.sha256, ['ToyGenome1'], toy.path, false], 'opens Make gene table on the file');
  eq(makeSourceOf(item('notes.csv')), null, 'no source for other files');
  section('Files page: Make gene table…');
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
  has(bare(h), 'Description · 29%<span class="src">from description</span>', 'one Description row: "Description · 29%", muted "from description"');
  eq((h.match(/name="gt-col" value="description"/g) ?? []).length, 1, 'the raw description attribute not listed again');
  ok(/value="description"(?! checked)/.test(h), 'Description (29%) not checked');
  hasnt(h, '<option value="description"', 'ID from: not the description attribute');
  eq(d.idChoices.map((a) => a.key), ['ID', 'Name', 'Note'].filter((k) => d.attributes.some((a) => a.key === k)), 'ID from: the attributes but the description ones');
  eq(G.idOpt('ID', 'XYZ_1'), 'ID · XYZ_1', 'ID from: a short sample as is');
  eq(G.idOpt('Note', 'kinase A, a rather long description\nof a gene'), 'Note · kinase A, a rather long…', 'ID from: a long sample one line, cut with an ellipsis');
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
  eq(d.preview.header, ['ID', 'Name', 'seqid', 'start', 'end', 'strand', 'description'], 'Location: seqid, start, end, strand; the Description last');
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
  await pg.refresh();
  pg.open(item('toy_genes.tsv').key);
  let h = html(FilesPage);
  has(h, 'data-fp-details', 'the details panel');
  has(text(h.slice(h.indexOf('data-fp-made-from'))), 'Made from toy.gff3 · Make gene table', 'source: Made from its name');
  has(text(h.slice(h.indexOf('data-fp-source-opts'))), 'gene · ID from ID · Name', 'source: feature, ID, columns');
  has(h, 'data-fp-fingerprint', 'the fingerprint');
  eq(G.sourceOpts({ name: 'x', sha256: null, feature: 'gene', id_from: 'ID', columns: ['Name', 'description'], location: true }), 'gene · ID from ID · Name, description · Location', 'source line with Location');
  pg.focus = null;
  // a hosted table: license and citation as built-in resources
  const hosted = await add('ToyDB-1_X1_genes.tsv', 'ID\tName\nXYZ_000001\tabcA\n', 'gene_table');
  await files.call('files.set_meta', { sha256: hosted.sha256, meta: { hosted: { id: 'toy-1-x', name: 'ToyDB 1 · X1', source: 'ToyDB', release: '1', genome: 'X1', organism: 'Toy', license: 'CC BY 4.0', citation: 'Toy et al. 2026, A made-up gene table.', url: 'https://example.test/x.tsv' } } });
  await fp.refresh();
  await pg.refresh();
  pg.open(item('ToyDB-1_X1_genes.tsv').key);
  h = html(FilesPage);
  has(text(h.slice(h.indexOf('data-fp-hosted'))), 'ToyDB 1 · X1', 'hosted: its name');
  has(text(h), FP_TEXT.license('CC BY 4.0'), 'hosted: License: CC BY 4.0');
  has(text(h), 'Toy et al. 2026, A made-up gene table.', 'hosted: the citation');
  hasnt(h, 'data-fp-made-from', 'hosted: no source line');
  pg.focus = null;
  section('Save table, details');
}

// ================================================================ 4. GTF, errors, Reading, the picker, Cancel
{
  pg.makeTable(pitem('toy.gtf'));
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
  pg.makeTable(pitem('broken.gff'));
  d = cur();
  await until(() => d.error, 'error');
  h = dialog();
  has(h, "role=\"alert\" data-gt-error>Can't read broken.gff · No features · is it a GFF or GTF file?<", "error: Can't read broken.gff · <detail>");
  hasnt(h, 'name="gt-feature"', 'no options');
  ok(!d.canSave, 'no Save');
  eq(G.cantRead('toxo.gff', 'x'), "Can't read toxo.gff · x", 'the spec line');
  d.close();
  pg.makeTable(pitem('toy.gff.gz'));
  d = cur();
  await until(() => d.error, 'gz error (mock)');
  eq(d.error, "Can't read toy.gff.gz · gzip is not read by the mock", '.gz: opened; the mock says why');
  d.close();

  // Reading 120 of 340 MB: a large file read, with a bar
  eq(G.reading(120e6, 340e6), `Reading 120 of 340${NB}MB`, 'Reading: the spec line');
  GENE_TABLE_LIMITS.reading = 0;
  runtime.backend.gffMs = 300;
  pg.makeTable(pitem('plain.gff'));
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

// ================================================================ 4b. Description: one normalized column
{
  // a GTF's descriptions: gene_description on 2 of 4 genes, description on 1, none on 1 (75% filled)
  const GTF_DESC = tsv([
    g('chrA', 'gene', 100, 900, '+', 'gene_id "XYZ_300001"; gene_name "abcA"; gene_description "kinase A, a rather long description of what this made-up gene does in the toy genome";'),
    g('chrA', 'gene', 1000, 1900, '-', 'gene_id "XYZ_300002"; gene_name "abcB"; gene_description "kinase B";'),
    g('chrA', 'gene', 2000, 2900, '+', 'gene_id "XYZ_300003"; gene_name "abcC"; description "transporter";'),
    g('chrA', 'gene', 3000, 3900, '+', 'gene_id "XYZ_300004"; gene_name "abcD";'),
  ]);
  await add('desc.gtf', GTF_DESC);
  await fp.refresh();
  await pg.refresh();
  pg.makeTable(pitem('desc.gtf'));
  const d = cur();
  await until(() => d.preview && !d.busy, 'desc.gtf previewed');
  let h = dialog();
  const t = text(h);
  has(bare(h), 'Description · 75%<span class="src">from gene_description</span>', 'Description · 75%, from the attribute most rows took');
  eq(G.descFrom('product (mRNA)'), 'from product (mRNA)', "sclab's source as given");
  hasnt(h, 'name="gt-col" value="gene_description"', 'gene_description fed it: not listed again');
  eq((h.match(/name="gt-col" value="description"/g) ?? []).length, 1, 'one Description checkbox');
  hasnt(h, '<option value="gene_description"', 'ID from: not gene_description (it feeds the Description)');
  hasnt(h, '<option value="description"', 'ID from: not description');
  eq(d.idFrom, 'gene_id', 'ID from: gene_id');
  eq(d.columnChoices.at(-1)?.key, DESCRIPTION, 'Description: the last row of Columns');
  eq(d.columns, ['gene_name', 'description'], 'checked over 50%, as every column');
  ok(/value="description" checked/.test(h), 'Description (75%) checked');
  eq(d.preview.header, ['gene_id', 'gene_name', 'description'], 'preview: the Description last, named description');
  eq(d.preview.rows.map((r) => r[2]), ['kinase A, a rather long description of what this made-up gene does in the toy genome', 'kinase B', 'transporter', ''], 'normalized: description, else gene_description; empty where neither');
  const b = bare(h);
  has(b, ' desc">description</th>', 'the Description header: max 320 px');
  has(b, '<td class="desc" title="kinase A, a rather long description of what this made-up gene does in the toy genome"><span class="clip">kinase A, a rather long', 'one line, cut, the full text in a tooltip');
  has(b, '<td class="desc"><span class="clip"></span></td>', 'empty: a blank cell, no tooltip');
  ok(/<table class="[^"]*\bfit\b/.test(b), 'the table fills the width (the Description takes what is left)');
  hasnt(t, 'No description', 'no "No description" text');
  // the threshold: under half filled, not checked; the default again on another feature type
  d.toggleColumn('description');
  eq(d.columns, ['gene_name'], 'unchecked');
  d.toggleColumn('description');
  eq(d.columns, ['gene_name', 'description'], 'checked again, in Columns order');
  await settled(d, 'preview');
  const f = await d.save(false);
  const tbl = new TextDecoder().decode((await files.call('files.read', { sha256: f.sha256 })).bytes);
  eq(tbl.split('\n')[0], 'gene_id\tgene_name\tdescription', 'saved as description: gene-names auto-detect finds it');
  eq(tbl.split('\n')[4], 'XYZ_300004\tabcD\t', 'an empty value: an empty cell');
  eq(f.meta?.source?.columns, ['gene_name', 'description'], 'the source records the column');
  // the gene table views: Files and a release's table in Genomes (PreviewView): the same column, cut, a tooltip
  const pv = (await files.call('files.read_preview', { sha256: f.sha256 }));
  eq(pv.columns, ['gene_id', 'gene_name', 'description'], 'Files preview: the Description column');
  const ph = bare(html(PreviewView, { pv }));
  has(ph, ' desc">description</th>', 'Files preview: the header');
  has(ph, '<td class="desc" title="kinase B"><span class="clip">kinase B</span></td>', 'Files preview: the tooltip');
  has(ph, '<td class="desc"><span class="clip"></span></td>', 'Files preview: a blank cell');
  ok(/<table class="[^"]*\bfit\b/.test(ph), 'Files preview: the table fills its box');
  ok(!/\bfit\b/.test(bare(html(PreviewView, { pv: textPreview('t.csv', 'a,b\n1,2\n', true) }))), 'no Description: the table as before');
  // a wide table: the Description is shown, last, past the 6 columns
  const wide = textPreview('w_genes.tsv', 'ID\tdescription\ta\tb\tc\td\te\tf\nX1\tdesc 1\t1\t2\t3\t4\t5\t6\n', true);
  eq([wide.columns, wide.rows[0], wide.n_cols], [['ID', 'a', 'b', 'c', 'd', 'description'], ['X1', '1', '2', '3', '4', 'desc 1'], 8], 'a wide table: the Description last');
  eq([descColumn(['id', 'Product']), descColumn(['id', 'gene_description', 'description']), descColumn(['id', 'name'])], [1, 2, -1], "the Description column: gene-names' names, any case, description first");
  eq(previewColumns(['a', 'b', 'c']), [0, 1, 2], 'no Description: the first columns');
  section('Description');
}

// ================================================================ 4b'. the Description column never widens a table (static CSS)
{
  // no layout engine here: the rules that make it so, in each table with a Description column. The table fills its
  // box (width: 100%); the column asks 120 px and takes the rest (width: 100%; min-width = max-width = 120px, so its
  // text never widens the table); its text is one line of at most 320 px, cut with an ellipsis. So in the 360 px
  // inspector (Attach gene info) the Description is what gives way, not the panel.
  const decl = (css, sel) => {
    const m = new RegExp(`(?:^|})\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*{([^}]*)}`).exec(css);
    return m ? Object.fromEntries(m[1].split(';').map((x) => x.split(':').map((y) => y.trim())).filter((x) => x[0])) : null;
  };
  for (const [file, sel] of [['src/lib/ui/geneinfo/MakeGeneTableDialog.svelte', '.desc'], ['src/lib/ui/files/PreviewView.svelte', '.desc'], ['src/lib/ui/workspace/GeneInfoFields.svelte', '.pv .desc']]) {
    const css = readFileSync(join(root, file), 'utf8').split('<style>')[1].replace(/\/\*[\s\S]*?\*\//g, '');
    eq(decl(css, '.fit'), { width: '100%' }, `${file}: the table fills its box`);
    eq(decl(css, sel), { width: '100%', 'min-width': '120px', 'max-width': '120px' }, `${file}: the Description column takes the width left, from 120 px`);
    eq(decl(css, '.clip'), { display: 'block', 'max-width': '320px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }, `${file}: one line, at most 320 px, an ellipsis`);
    ok(!/\.desc[^{]*{[^}]*sc-num|font-variant-numeric/.test(css.slice(css.indexOf('.desc'))), `${file}: no tabular figures on the Description`);
  }
  section('Description column: fills the width left (CSS)');
}

// ================================================================ 4c. the mock as Python reads it (gene_info.py)
{
  const NCBI = '##gff-version 3\n' + tsv([
    g('chrA', 'gene', 1, 90, '+', 'ID=XYZ_400001;Name=n1;description=own%20text'),
    g('chrA', 'mRNA', 1, 90, '+', 'ID=XYZ_400001-t1;Parent=XYZ_400001;product=protein%201'),
    g('chrA', 'gene', 100, 190, '+', 'ID=XYZ_400002;Name=n2'),
    g('chrA', 'mRNA', 100, 190, '+', 'ID=XYZ_400002-t1;Parent=XYZ_400002;product=protein%202'),
  ]);
  const GTF_D = tsv([
    g('chrA', 'gene', 1, 90, '+', 'gene_id "XYZ_500001"; gene_description "kinase A";'),
    g('chrA', 'gene', 100, 190, '+', 'gene_id "XYZ_500002"; description "transporter";'),
    g('chrA', 'gene', 200, 290, '+', 'gene_id "XYZ_500003"; gene_description "kinase B";'),
    g('chrA', 'gene', 300, 390, '+', 'gene_id "XYZ_500004";'),
  ]);
  // NCBI's prefixes (sclab dev99): products under gene- ids (the first child with one: an exon without product skipped, a
  // CDS under the mRNA not the gene's), a gene's own gene_description losing to its child's product, ID from Name not
  // stripped ("gene-rich" kept), a gene without children (no Description)
  const NCBI_PREFIXED = '##gff-version 3\n' + tsv([
    g('chrB', 'gene', 1, 90, '+', 'ID=gene-XYZ_600001;Name=gene-rich1'),
    g('chrB', 'exon', 1, 90, '+', 'ID=exon-XYZ_600001-1;Parent=gene-XYZ_600001'),
    g('chrB', 'mRNA', 1, 90, '+', 'ID=rna-XYZ_600001.1;Parent=gene-XYZ_600001;product=kinase%2C%20putative'),
    g('chrB', 'CDS', 1, 90, '+', 'ID=cds-XYZ_600001.1;Parent=rna-XYZ_600001.1;product=other'),
    g('chrB', 'gene', 100, 190, '+', 'ID=gene-XYZ_600002;Name=n2;gene_description=its%20own'),
    g('chrB', 'ncRNA', 100, 190, '+', 'ID=rna-XYZ_600002.1;Parent=gene-XYZ_600002;product=lncRNA%202'),
    g('chrB', 'gene', 200, 290, '+', 'ID=gene-XYZ_600003;Name=n3'),
  ]);
  const cases = [['ncbi.gff3', NCBI, 'ID', ['Name', 'description']], ['ncbi2.gff3', NCBI_PREFIXED, 'Name', ['ID', 'description']],
    ['ncbi3.gff3', NCBI_PREFIXED, 'ID', ['Name', 'description']], ['d.gtf', GTF_D, 'gene_id', ['description']], ['toy.gff3', GFF3, 'ID', ['description', 'Name']]];
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-desc-'));
  for (const [name, body] of cases) writeFileSync(join(dir, name), body);
  const PY = `
import json, sys
sys.path.insert(0, sys.argv[1])
from sclab_web import gene_info
out = {}
for name, idf, cols in json.loads(sys.argv[3]):
    path = sys.argv[2] + "/" + name
    s = gene_info.scan(path)
    t = gene_info.table(path, "gene", idf, cols)
    out[name] = {"description": s["description"]["gene"], "header": t["header"], "rows": t["rows"]}
print(json.dumps(out))
`;
  const py = JSON.parse(execFileSync(join(root, '.venv-kernel/bin/python'), ['-I', '-c', PY, join(root, 'src/py'), dir, JSON.stringify(cases.map(([n, , i, c]) => [n, i, c]))], { encoding: 'utf8' }));
  for (const [name, body, idf, cols] of cases) {
    const s = gffScan(name, body);
    const t = gffTable(body, { feature: 'gene', id_from: idf, columns: cols, location: false });
    const want = py[name];
    const round = (x) => x && { ...x, filled: Math.round(x.filled * 1e6) / 1e6 };
    eq(round(s.description.gene), round(want.description), `${name}: the Description row as Python's`);
    eq([t.header, t.rows], [want.header, want.rows], `${name}: the table as Python's`);
  }
  eq(py['ncbi.gff3'].description, { filled: 1, sample: 'own text', source: 'description', keys: ['description'] }, "NCBI: every gene a Description (sclab dev99's child product=), the source a tie: the first seen");
  eq(py['ncbi.gff3'].rows.map((r) => r[2]), ['own text', 'protein 2'], 'NCBI: the gene\'s own description wins, else its mRNA\'s product');
  eq(py['ncbi2.gff3'].description.source, 'product (mRNA)', 'NCBI: the source "product (mRNA)", most rows');
  eq(py['ncbi2.gff3'].rows, [['gene-rich1', 'gene-XYZ_600001', 'kinase, putative'], ['n2', 'gene-XYZ_600002', 'lncRNA 2'], ['n3', 'gene-XYZ_600003', '']], 'NCBI: ID from Name kept whole (an ID column as written too), products URL-decoded, before gene_description');
  eq(py['ncbi3.gff3'].rows.map((r) => r[0]), ['XYZ_600001', 'XYZ_600002', 'XYZ_600003'], 'NCBI: ID from ID without gene-');
  section('Description: mock and Python agree');
}

// ================================================================ 5. Save and attach, from Attach gene info
{
  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
  await until(() => geneInfoUi.key, 'Attach gene info listed');
  pg.makeTable(pitem('plain.gff'));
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


// ================================================================ 6. Genome and Release
{
  const ME49 = 'builtin:ME49';
  const toxo = (name, tags) => add(name, GFF3.replace(/XYZ_00/g, 'TGME49_00') + `# ${name}\n`).then(async (f) => (tags ? (await files.call('files.set_organisms', { sha256: f.sha256, organisms: tags })).file : f));
  const reopen = async (name) => {
    await fp.refresh();
    await pg.refresh();
    pg.makeTable(pitem(name));
    const d = cur();
    await until(() => d.preview && !d.busy, `${name} previewed`);
    return d;
  };
  const ann = (id) => genomeStore.reg.annotations.find((a) => a.id === id);
  const savedFiles = () => files.list.filter((f) => f.kind === 'gene_table').length;
  eq([G.genome, G.release, G.addGenome, G.suggestTip, G.releaseHint, G.replace], ['Genome', 'Release', 'Add genome…', 'Suggested · from the file header', "The table becomes this release's gene table", 'Replace'], 'the spec strings');
  eq(G.savedLinked('TGME49_genes.tsv', 'ToxoDB 68'), 'Saved TGME49_genes.tsv · linked to ToxoDB 68', 'toast: linked');
  eq(G.replaceConfirm('ToxoDB 68'), 'ToxoDB 68 already has a gene table · replace the link?', 'the confirm line');

  // prefill from the source's tag; Release enabled (empty); grouped by organism, ending with Add genome…
  await toxo('tagged.gff3', [ME49]);
  let d = await reopen('tagged.gff3');
  eq([d.genome, d.suggest, d.release], [ME49, '', ''], 'the tag prefills Genome');
  let h = dialog();
  ok(/<select id="sc-gt-genome"[^>]*>/.test(h), 'Genome select');
  ok(/<option value="builtin:ME49"[^>]*selected/.test(h), 'Genome: ME49 selected');
  has(h, '<optgroup label="Toxoplasma gondii">', 'Genome: grouped by organism');
  const sel = h.slice(h.indexOf('id="sc-gt-genome"'), h.indexOf('</select>', h.indexOf('id="sc-gt-genome"')));
  ok(/<option value="__add-genome__"[^>]*>Add genome…<\/option>$/.test(sel), 'Genome: ends with Add genome…');
  ok(h.indexOf('data-gt-genome-row') < h.indexOf('name="gt-feature"'), 'the fields sit before Feature type');
  hasnt(h, 'data-gt-suggest', 'a tagged file: no suggestion');
  ok(!/name="gt-release"[^>]*disabled/.test(h), 'Release enabled with a genome');
  has(text(h), G.releaseHint, 'the hint under Release');
  d.close();

  // the dashed suggestion from the header (a VEuPathDB file name), clicked to accept; Release prefilled; disabled before
  await toxo('ToxoDB-68_TgondiiME49.gff', null);
  d = await reopen('ToxoDB-68_TgondiiME49.gff');
  await until(() => d.suggest, 'the header guess');
  eq([d.genome, d.suggest, d.release], ['', ME49, ''], 'no tag: the suggestion, Genome empty');
  h = dialog();
  ok(/<button[^>]*class="sugg"[^>]*title="Suggested · from the file header"[^>]*data-gt-suggest[^>]*>ME49<\/button>/.test(h) || /title="Suggested · from the file header"[^>]*>ME49</.test(h), 'the dashed suggestion with its tooltip');
  ok(/name="gt-release"[^>]*disabled/.test(h), 'Release disabled until a genome is chosen');
  d.setGenome(d.suggest);
  eq([d.genome, d.suggest, d.release], [ME49, '', 'ToxoDB 68'], 'accepted: chosen; Release prefilled from the file name');
  h = dialog();
  hasnt(h, 'data-gt-suggest', 'accepted: the suggestion is gone');
  ok(!/name="gt-release"[^>]*disabled/.test(h), 'Release enabled');
  has(h, 'name="gt-release"', 'Release field');
  d.setGenome('');
  eq([d.genome, d.release], ['', ''], 'cleared: Release empties');
  ok(/name="gt-release"[^>]*disabled/.test(dialog()), 'cleared: Release disabled again');
  d.close();

  // an empty genome: saved without tag or link
  await add('lone.gff', GFF3.replace(/XYZ_00/g, 'LONE_00'));
  d = await reopen('lone.gff');
  eq([d.genome, d.suggest], ['', ''], 'no tag, no header guess');
  const releases = genomeStore.reg.annotations.length;
  let before = toasts.msgs.length;
  let f = await d.save(false);
  eq(f?.name, 'lone_genes.tsv', 'saved with no genome');
  eq(f.organisms ?? [], [], 'untagged');
  eq(toasts.msgs.at(-1).text, 'Saved lone_genes.tsv', 'toast: Saved <name>');
  eq(genomeStore.reg.annotations.length, releases, 'no release made');

  // an existing release (any case) vs a new one typed; the toast; the link
  await genomeStore.put('annotations', { id: 'annotation:toxodb-67', genome: ME49, release: 'ToxoDB 67' });
  d = await reopen('tagged.gff3');
  h = dialog();
  has(bare(h), '<datalist id="sc-gt-releases"><option value="ToxoDB 67"></option></datalist>', "the genome's releases listed");
  d.setRelease('toxodb 67');
  eq(d.existingRelease?.id, 'annotation:toxodb-67', 'an existing release picked (any case)');
  const nAnn = genomeStore.reg.annotations.length;
  f = await d.save(false);
  eq(f?.name, 'tagged_genes.tsv', 'saved');
  eq(f.organisms, [ME49], 'tagged with the genome');
  eq(ann('annotation:toxodb-67')?.table, f.path, 'linked as the release gene table');
  eq(genomeStore.reg.annotations.length, nAnn, 'no new release');
  eq(toasts.msgs.at(-1).text, 'Saved tagged_genes.tsv · linked to ToxoDB 67', 'toast: linked to the existing release (its own name)');
  const first = f;
  d = await reopen('tagged.gff3');
  d.setRelease('ToxoDB 68');
  eq(d.existingRelease, null, 'a typed new name: no existing release');
  f = await d.save(false);
  const made = genomeStore.reg.annotations.find((a) => a.release === 'ToxoDB 68' && a.genome === ME49);
  ok(made, 'the new release is created');
  eq(made?.table, f.path, 'and linked');
  eq(toasts.msgs.at(-1).text, `Saved ${f.name} · linked to ToxoDB 68`, 'toast: linked to the new release');

  // the release already has a gene table: confirm first; Cancel keeps everything, Replace moves the link
  d = await reopen('tagged.gff3');
  d.setRelease('ToxoDB 67');
  d.setLocation(true);
  await settled(d, 'preview (Location)');
  const tables = savedFiles();
  before = toasts.msgs.length;
  eq(await d.save(false), null, 'confirm: nothing saved yet');
  eq(d.confirm?.release, 'ToxoDB 67', 'the question names the release');
  h = dialog();
  has(h, 'data-gt-confirm', 'the confirm shows');
  has(text(h), 'ToxoDB 67 already has a gene table · replace the link?', 'the spec line');
  has(h, 'data-gt-confirm-cancel', 'Cancel');
  has(h, 'data-gt-confirm-replace', 'Replace');
  eq([savedFiles(), toasts.msgs.length], [tables, before], 'nothing written, no toast');
  d.cancelConfirm();
  eq(d.confirm, null, 'Cancel: the question goes');
  ok(geneInfoUi.make, 'Cancel: the dialog stays');
  hasnt(dialog(), 'data-gt-confirm', 'Cancel: the buttons are back');
  eq(ann('annotation:toxodb-67').table, first.path, 'Cancel: the link is kept');
  await d.save(false);
  d.confirmReplace();
  await until(() => !geneInfoUi.make, 'saved after Replace');
  const second = files.list.find((x) => x.name === 'tagged_genes.tsv' && x.path !== first.path) ?? files.list.find((x) => x.path === ann('annotation:toxodb-67').table);
  ok(ann('annotation:toxodb-67').table !== first.path, 'Replace: the link moved to the new table');
  ok(files.list.some((x) => x.path === first.path), 'Replace: the old file stays in Files');
  eq(toasts.msgs.at(-1).text, `Saved ${second.name} · linked to ToxoDB 67`, 'Replace: the toast');

  // Add genome…: the new genome comes back chosen
  d = await reopen('lone.gff');
  d.addGenome();
  ok(genomeForm.draft, 'Add genome… opens the genome form');
  genomeForm.draft.name = 'TOYG1';
  await genomeForm.add();
  const newId = genomeStore.reg.genomes.find((g) => g.name === 'TOYG1')?.id;
  ok(newId, 'the genome is saved');
  eq([d.genome, genomeForm.draft], [newId, null], 'Add genome…: returned selected');
  h = dialog();
  ok(new RegExp(`<option value="${newId}"[^>]*selected`).test(h), 'the select shows it');
  ok(!/name="gt-release"[^>]*disabled/.test(h), 'Release enabled');
  d.close();
  section('Genome and Release');
}

console.log(`gene table UI: ${n} checks passed`);
process.exit(0);
