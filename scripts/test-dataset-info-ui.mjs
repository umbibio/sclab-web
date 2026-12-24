// Dataset info (docs/contracts/dataset-info.md) with the mock backend, rendered to HTML (SSR) between store calls:
//   1. the Datasets details panel's "Dataset info" (the chip, "Edit…"), the Info page ("Datasets › pbmc › Info",
//      "← Datasets", the tabs, the chip at the top);
//   2. the Dataset tab: sections, labels and keys, save on blur and "Saved", the DOI check, accessions and contributors
//      rows, the license's Other field, Suggest and its dashed line accepted, the Organism popover (Ontology ID, its
//      check, the dot and tooltip), Batch columns and Default embedding;
//   3. the Samples tab: One row per, the Columns menu (Self-reported ethnicity only for human data), the default
//      columns, a cell's popover (label, Ontology ID) committed with Enter and Tab, the dot and its tooltip, TSV paste,
//      fill down (Ctrl/⌘+D), Set all…, Copy from column… (1:1 and a map), Mixed and its confirm, Cell type from;
//   4. the checklist popover and its jumps, the Export dialog's line and Review, the History's burst row, the Genome
//      column from the record and the session tags moved into it on the first edit, the glossary additions.
//
//   node scripts/test-dataset-info-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'dsinfo-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/dataset-info-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {}, set download(v) {}, set href(v) {} }), body: { appendChild() {} } };
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, runtime, steps, toasts, ui, openPending, datasetsPage: dp, dsInfo: di, s3save, INFO_TEXT: T, glossaryEntry, historyRows } = U;
const { DatasetsPage, ExportDialog } = U;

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
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const section = (name) => console.log(`ok ${name}`);
const page = () => html(DatasetsPage);
const lastInfo = () => dataset.summary.history.filter((e) => e.step === 'Edit Dataset Info').at(-1)?.params.info;
const infoCount = () => dataset.summary.history.filter((e) => e.step === 'Edit Dataset Info').length;
const settle = async () => {
  await until(() => !steps.busy && !di.saving, 'the save');
  await new Promise((r) => setTimeout(r, 30));
  await until(() => !steps.busy && !di.saving, 'the save (read back)');
};

async function open(url) {
  await dataset.prepare({ kind: 'url', url });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, `open ${url}`);
}

await runtime.boot();
await open('http://example.test/pbmc.h5ad');
const rec = datasets.current;

// ================================================================ 1. details panel, Info page
{
  ui.goto('datasets');
  dp.select(rec.id);
  await di.ensure();
  let h = page();
  has(h, 'data-ds-info', 'the details panel: Dataset info');
  has(text(h), 'Dataset info', '"Dataset info"');
  has(text(h), 'Ready to publish · 0 of 15', 'the chip');
  has(h, '>Edit…</button>', '"Edit…"');
  await dp.editInfo(rec.id);
  eq(di.page, true, 'Edit… opens the Info page');
  h = page();
  has(h, 'data-info-page', 'the Info page in the page\'s place');
  hasnt(h, 'data-datasets-page', 'not the table');
  has(text(h), 'Datasets › pbmc › Info', 'the breadcrumb');
  has(h, '>← Datasets</button>', 'the back link');
  has(h, 'role="tab"', 'tabs');
  has(text(h), 'Dataset Samples', 'Dataset and Samples');
  has(h, 'data-info-chip', 'the chip at the top');
  section('details panel, Info page');
}

// ================================================================ 2. the Dataset tab
{
  let h = page();
  const t = text(h);
  for (const s of ['Description', 'Organism and genome', 'Processing', 'Publication', 'License', 'People', 'Defaults']) has(h, `<h3>${s}</h3>`, `section ${s}`);
  for (const s of ['Title', 'Organism', 'Genome assembly', 'Annotation release', 'Pipeline', 'Version', 'Reference', 'DOI', 'Accessions', 'Contributors', 'Contact email', 'Batch columns', 'Default embedding']) has(t, ` ${s} `, `label ${s}`);
  has(h, '<code class="key">title</code>', 'the key under the label, monospace');
  has(h, '<code class="key">batch_condition</code>', 'Batch columns: batch_condition');
  has(h, 'placeholder="Citation or URL"', 'Reference: citation or URL');
  has(h, '<textarea', 'Description: a textarea');
  hasnt(t, 'Saved', 'no "Saved" yet');

  // save on blur
  di.type('title', 'Synthetic lung atlas');
  eq(infoCount(), 0, 'typing saves nothing');
  await di.commit('title');
  await settle();
  eq([infoCount(), lastInfo()], [1, { title: 'Synthetic lung atlas' }], 'blur: one History entry with the field');
  eq(di.info.title, 'Synthetic lung atlas', 'read back');
  h = page();
  has(h, 'data-info-saved="">Saved<', '"Saved", muted, at the top right');
  di.savedAt = Date.now() - 5000;
  hasnt(page(), 'data-info-saved="">Saved<', '"Saved" goes after a moment');
  await di.commit('title');
  eq(infoCount(), 1, 'a blur with nothing typed saves nothing');
  di.type('title', 'Synthetic lung atlas ');
  await di.commit('title');
  eq(infoCount(), 1, 'the same value: nothing saved');

  // DOI
  di.type('publication_doi', 'science.abl4896');
  has(page(), "Doesn't look like a DOI", 'a malformed DOI: amber');
  di.type('publication_doi', 'https://doi.org/10.1126/science.abl4896');
  hasnt(page(), "Doesn't look like a DOI", 'a DOI link is fine');
  await di.commit('publication_doi');
  await settle();
  eq(lastInfo(), { publication_doi: '10.1126/science.abl4896' }, 'saved as the plain DOI');

  // Accessions
  h = page();
  has(h, '>Add accession</button>', '"Add accession"');
  di.addAccession();
  h = page();
  has(h, 'name="info-acc-db-0"', 'a row: Type');
  for (const db of ['GEO', 'SRA', 'ArrayExpress', 'Other']) has(h, `>${db}</option>`, `Type ${db}`);
  has(h, 'name="info-acc-id-0"', 'and ID');
  di.setAccession(0, 'id', 'GSE000001');
  await di.commitAccessions();
  await settle();
  eq(lastInfo(), { accessions: [{ db: 'GEO', id: 'GSE000001' }] }, 'accessions saved');
  di.addAccession();
  di.setAccession(1, 'db', 'SRA');
  di.setAccession(1, 'id', 'SRP000002');
  await di.commitAccessions();
  await settle();
  eq(di.info.accessions, [{ db: 'GEO', id: 'GSE000001' }, { db: 'SRA', id: 'SRP000002' }], 'two rows');
  await di.removeAccession(0);
  await settle();
  eq(di.info.accessions, [{ db: 'SRA', id: 'SRP000002' }], 'a row removed');

  // Contributors
  di.addContributor();
  h = page();
  has(h, 'placeholder="ORCID optional"', 'ORCID optional');
  has(h, 'placeholder="Name"', 'Name');
  has(h, 'placeholder="Role"', 'Role');
  has(h, '>Add contributor</button>', 'Add contributor');
  di.setContributor(0, 'name', 'Ada Example');
  di.setContributor(0, 'role', 'Curator');
  await di.commitContributors();
  await settle();
  eq(lastInfo(), { contributors: [{ name: 'Ada Example', role: 'Curator' }] }, 'a contributor (no ORCID)');
  di.type('contact', 'someone@example.org');
  await di.commit('contact');
  await settle();
  eq(lastInfo(), { contact: 'someone@example.org' }, 'Contact email');

  // License: the presets, Other… with a text field
  h = page();
  for (const l of ['CC BY 4.0', 'CC0 1.0', 'CC BY-NC 4.0', 'Other…']) has(h, `>${l}</option>`, `License ${l}`);
  hasnt(h, 'data-info-license-other', 'no Other field yet');
  await di.setLicense('CC-BY-4.0');
  await settle();
  eq(lastInfo(), { license: 'CC-BY-4.0' }, 'a preset');
  await di.setLicense('other');
  has(page(), 'data-info-license-other', 'Other… shows a text field');
  di.type('license_other', 'MIT');
  await di.commit('license_other');
  await settle();
  eq([lastInfo(), di.licenseSel], [{ license: 'MIT' }, 'other'], 'Other: the text typed');

  // Suggest: the dashed line, a click accepts
  h = page();
  has(h, '>Suggest</button>', 'the Suggest link');
  const nSuggest = infoCount();
  di.showSuggest();
  h = page();
  has(h, 'data-info-suggestion="">GRCh38 · Ensembl 116 · from ENSG IDs<', 'the dashed suggestion');
  eq(infoCount(), nSuggest, 'not written until accepted');
  await di.acceptSuggest();
  await settle();
  eq(lastInfo(), { genome: [{ assembly: 'GRCh38', annotation: 'Ensembl 116', accession: 'GCA_000001405.15' }], organism_ontology_term_id: 'NCBITaxon:9606', organism: 'Homo sapiens' }, 'accepted: genome and organism');
  eq([di.text('assembly'), di.text('annotation')], ['GRCh38', 'Ensembl 116'], 'the fields show it');

  // Organism: the popover (label, Ontology ID), the check, the dot and its tooltip
  h = page();
  has(h, 'title="Homo sapiens · NCBITaxon:9606"', 'the dot\'s tooltip');
  di.openOrganism();
  h = page();
  has(h, 'data-info-pop', 'the popover');
  has(text(h), 'Ontology ID', '"Ontology ID"');
  has(h, 'placeholder="e.g. NCBITaxon:9606"', 'its placeholder');
  has(h, '<span class="lookup" aria-hidden="true">', 'room for a lookup button');
  di.setPop('id', 'Homo sapiens');
  has(page(), "Doesn't look like an ontology ID", 'a label as ID: amber');
  di.setPop('id', 'UBERON:0002048');
  has(page(), "Doesn't look like an ontology ID", 'the wrong ontology: amber');
  di.setPop('id', 'NCBITaxon:10090');
  di.setPop('label', 'Mus musculus');
  hasnt(page(), "Doesn't look like an ontology ID", 'a NCBITaxon ID is fine');
  await di.commitPop();
  await settle();
  eq(lastInfo(), { organism: 'Mus musculus', organism_ontology_term_id: 'NCBITaxon:10090' }, 'both saved');
  di.openOrganism();
  di.setPop('id', 'NCBITaxon:9606');
  di.setPop('label', 'Homo sapiens');
  await di.commitPop();
  await settle();

  // Defaults
  h = page();
  has(h, 'name="info-batch-leiden"', 'Batch columns: the cell columns');
  await di.toggleBatch('stage');
  await settle();
  eq(lastInfo(), { batch_condition: ['stage'] }, 'Batch columns saved');
  has(page(), '<option value="X_umap">X_umap</option>', 'Default embedding: the X_ embeddings');
  await di.setEmbedding('X_umap');
  await settle();
  eq(lastInfo(), { default_embedding: 'X_umap' }, 'Default embedding saved');
  section('Dataset tab');
}

// ================================================================ 3. the Samples tab
{
  di.tab = 'samples';
  await di.setBy('stage');
  let h = page();
  has(text(h), 'One row per:', '"One row per:"');
  has(h, 'name="info-row-per"', 'its select');
  has(h, '<option value="stage" selected="">stage</option>', 'any categorical column');
  has(h, '>Columns', '"Columns ▾"');
  has(text(h), 'Cell type from:', '"Cell type from:"');
  const t = text(h);
  for (const c of ['Assay', 'Tissue', 'Disease', 'Sex', 'Donor', 'Condition']) has(h, `data-info-col="${['Donor', 'Condition'].includes(c) ? (c === 'Donor' ? 'donor_id' : 'condition') : c.toLowerCase()}"`, `default column ${c}`);
  hasnt(h, 'data-info-col="tissue_type"', 'Tissue type: from the menu');
  const rows = di.samples.rows;
  ok(rows.length >= 5, 'one row per stage');
  has(t, `${rows[0].key} ${rows[0].n.toLocaleString('en-US')}`, 'the row value and its cell count');

  // the Columns menu: human data offers Self-reported ethnicity
  di.colsMenu = true;
  h = page();
  for (const c of ['Tissue type', 'Development stage', 'Self-reported ethnicity', 'Suspension type', 'Timepoint', 'Replicate']) has(h, `>${c}</button>`, `menu: ${c}`);
  hasnt(h, '>Batch</button>', 'menu: no Batch (marked by Batch columns only)');
  await di.save({ organism_ontology_term_id: 'NCBITaxon:10090', organism: 'Mus musculus' });
  await settle();
  hasnt(page(), '>Self-reported ethnicity</button>', 'not human: no Self-reported ethnicity');
  await di.save({ organism_ontology_term_id: 'NCBITaxon:9606', organism: 'Homo sapiens' });
  await settle();
  di.toggleCol('tissue_type');
  di.toggleCol('timepoint');
  di.colsMenu = false;
  h = page();
  has(h, 'data-info-col="tissue_type"', 'Tissue type shown');
  eq(di.cols.map((c) => c.name), ['assay', 'tissue', 'disease', 'sex', 'donor_id', 'condition', 'tissue_type', 'timepoint'], 'in the menu\'s order');

  // a cell: the popover (label, Ontology ID); Enter commits and moves down
  const k0 = rows[0].key;
  di.openCell(0, 'tissue');
  h = page();
  has(h, `data-info-cell="${k0}:tissue"`, 'the cell');
  has(h, 'placeholder="e.g. UBERON:0002048"', 'the spec placeholder');
  di.setPop('label', 'lung');
  di.setPop('id', 'UBERON:0002048');
  await di.key('Enter');
  await settle();
  eq(lastInfo(), { tissue: { from: 'stage', map: { [k0]: 'lung' } }, tissue_ontology_term_id: { from: 'stage', map: { [k0]: 'UBERON:0002048' } } }, 'a map from the row column, label and ID');
  eq(di.active, { row: 1, col: 1 }, 'Enter: down');
  eq(di.pop, null, 'the popover closed');
  h = page();
  has(h, `title="lung · UBERON:0002048"`, 'the dot\'s tooltip "lung · UBERON:0002048"');
  // Tab: commits and moves right
  di.openCell(1, 'tissue');
  di.setPop('label', 'liver');
  await di.key('Tab');
  await settle();
  eq(lastInfo().tissue, { from: 'stage', map: { [k0]: 'lung', [rows[1].key]: 'liver' } }, 'the map keeps the other rows');
  eq(di.active, { row: 1, col: 2 }, 'Tab: right');
  await di.key('Tab', { shift: true });
  eq(di.active, { row: 1, col: 1 }, 'Shift+Tab: left');
  // a plain field with allowed values: a select
  di.openCell(0, 'tissue_type');
  h = page();
  has(h, 'name="info-pop-value"', 'Tissue type: a select');
  has(h, '<option value="primary cell culture">primary cell culture</option>', 'its values');
  hasnt(h, 'name="info-pop-id"', 'no Ontology ID');
  di.cancelPop();

  // TSV paste at the active cell: rows down, columns right; an ID goes to the term
  di.focusCell(2, 0);
  await di.paste("10x 3' v3\tUBERON:0002107\n10x 5' v2\tkidney\n");
  await settle();
  const info = lastInfo();
  eq(info.assay.map, { [rows[2].key]: "10x 3' v3", [rows[3].key]: "10x 5' v2" }, 'paste: Assay, two rows');
  eq(info.tissue_ontology_term_id.map[rows[2].key], 'UBERON:0002107', 'an ID: the term');
  eq(info.tissue.map[rows[3].key], 'kidney', 'a label: the label');

  // the grid decides synchronously which keys it takes (the component calls preventDefault from that, before any await)
  di.focusCell(0, 0);
  eq(['Tab', 'Enter', 'Escape', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].map((k) => di.handles(k)), Array(7).fill(true), 'handles: Tab, Enter, Escape, arrows');
  eq([di.handles('d', { mod: true }), di.handles('D', { mod: true }), di.handles('d'), di.handles('a'), di.handles('a', { mod: true }), di.handles('F2')], [true, true, false, false, false, false], 'handles: Mod+D, not a plain letter or other keys');
  const hp = di.handles('Tab');
  const pending = di.key('Tab');
  eq([hp, di.handles('Tab')], [true, true], 'handles answers at once, with the async work still pending');
  await pending;
  di.focusCell(0, 0);
  di.openCell(0, 'tissue');
  eq([di.handles('ArrowDown'), di.handles('ArrowLeft'), di.handles('Tab'), di.handles('Enter'), di.handles('Escape')], [false, false, true, true, true], 'with the popover open: arrows stay the field\'s');
  eq(await di.key('ArrowDown'), false, 'key: an unhandled key returns false and does nothing');
  di.cancelPop();

  // fill down: one cell takes the one above; a block takes its first row
  di.focusCell(4, 0);
  await di.key('d', { mod: true });
  await settle();
  eq(lastInfo().assay.map[rows[4].key], "10x 5' v2", 'Ctrl/⌘+D: the row above');
  di.focusCell(2, 0);
  await di.key('ArrowDown', { shift: true });
  await di.key('ArrowDown', { shift: true });
  eq(di.selTo, 4, 'Shift+arrows: a block');
  await di.fillDown();
  await settle();
  eq([3, 4].map((i) => lastInfo().assay.map[rows[i].key]), ["10x 3' v3", "10x 3' v3"], 'a block: its first row');

  // Set all…
  di.toggleHead('sex');
  h = page();
  has(h, '>Set all…</button>', 'header menu: Set all…');
  has(h, '>Copy from column…</button>', 'header menu: Copy from column…');
  di.startHead('sex', 'set');
  has(page(), 'data-info-head-form="set"', 'Set all…: a field');
  di.setHeadValue('PATO:0000383');
  await di.applyHead();
  await settle();
  eq(Object.values(lastInfo().sex_ontology_term_id.map), rows.map(() => 'PATO:0000383'), 'Set all: every row');

  // Copy from column…: 1:1 copies the column; a column that varies in a row too
  await di.copyFrom('condition', 'stage');
  await settle();
  eq(lastInfo(), { condition: { from: 'stage' } }, 'Copy from column (1:1): the column itself');
  di.startHead('donor_id', 'copy');
  has(page(), 'name="info-copy-from"', 'Copy from column…: a column select');
  di.setHeadValue('leiden');
  await di.applyHead();
  await settle();
  eq(lastInfo(), { donor_id: { from: 'leiden' } }, 'leiden varies within a stage: copied as is');
  h = page();
  has(h, '<span class="mixed">Mixed</span>', 'Mixed, muted and italic');
  ok(di.samples.values.donor_id.every((v) => v && typeof v === 'object'), 'every row Mixed');

  // editing a Mixed row asks first
  const before = infoCount();
  di.openCell(0, 'donor_id');
  di.setPop('label', 'd1');
  await di.commitPop();
  ok(di.ask, 'the confirm');
  eq(di.ask.text.split(' · ')[0], `Set Donor for all ${rows[0].n.toLocaleString('en-US')} cells in ${k0}?`, '"Set Donor for all N cells in s1?"');
  has(page(), 'data-info-ask', 'shown above the table');
  eq(infoCount(), before, 'nothing saved yet');
  di.cancelAsk();
  eq(infoCount(), before, 'Cancel: nothing saved');
  di.openCell(0, 'donor_id');
  di.setPop('label', 'd1');
  await di.commitPop();
  await di.confirmAsk();
  await settle();
  eq(lastInfo(), { donor_id: { from: 'stage', map: { [k0]: 'd1' } } }, 'confirmed: the row set (the other Mixed rows cleared, as the confirm said)');
  eq(di.samples.values.donor_id[0], 'd1', 'read back');

  // a column that varies within a row is Mixed in any field, and its confirm covers it
  await di.save({ timepoint: { from: 'leiden' } });
  await settle();
  ok(di.samples.values.timepoint.every((v) => v && typeof v === 'object'), 'timepoint: Mixed');
  di.openCell(1, 'timepoint');
  di.setPop('label', 't1');
  await di.commitPop();
  ok(di.ask?.text.startsWith(`Set Timepoint for all ${rows[1].n.toLocaleString('en-US')} cells in ${rows[1].key}?`), 'timepoint: the confirm covers it');
  di.cancelAsk();
  eq(di.fields.some((f) => f.name === 'batch'), false, 'batch is not a field (batch_condition marks batches)');

  // Cell type from
  await di.setCellTypeFrom('leiden');
  await settle();
  eq(lastInfo(), { cell_type: { from: 'leiden' } }, 'Cell type from: the column copied');
  eq(di.cellTypeFrom, 'cell_type', 'shown');
  section('Samples tab');
}

// ================================================================ 4. checklist, Export, History, genomes, glossary
{
  di.checkOpen = true;
  let h = page();
  has(h, 'data-info-list', 'the checklist popover');
  has(text(h), 'Missing', '"Missing" on the missing ones');
  has(h, 'data-info-item="description" data-done="false"', 'Description missing');
  has(h, 'data-info-item="title" data-done="true"', 'Title done');
  hasnt(h, 'data-info-hint', 'no hint while Batch columns is set');
  // sclab's own hint for an unset batch_condition (check()'s message), under the list and at Batch columns; not an item
  const HINT = "the 'batch' column looks like one; add it to batch_condition";
  const checks0 = di.data.checklist;
  di.data.checklist = checks0.map((c) => (c.field === 'batch_condition' ? { ...c, status: 'missing', message: HINT } : c));
  h = page();
  has(h, 'data-info-hint', 'the checklist has the hint row');
  has(text(h), HINT, 'the hint is sclab\'s message');
  eq(di.items.length, 15, 'the hint is not an item');
  di.data.checklist = checks0;
  hasnt(page(), 'data-info-hint', 'the hint goes with the message');
  const desc = di.items.find((i) => i.key === 'description');
  di.jump(desc);
  eq([di.tab, di.focus, di.checkOpen], ['dataset', 'description', false], 'an item jumps to its field');
  const tissue = di.items.find((i) => i.key === 'tissue');
  di.jump(tissue);
  eq([di.tab, di.focus], ['samples', 'tissue'], 'a per-sample item: the Samples tab');
  const done = di.items.filter((i) => i.done).length;
  ok(di.chip === `Ready to publish · ${done} of 15`, 'the chip counts');

  // the Export dialog: a muted line, Review opens the Info page
  di.closePage();
  s3save.open(rec.id);
  h = html(ExportDialog, { form: s3save.form });
  has(text(h), `Dataset info · ${done} of 15 · Review`, 'the Export line');
  has(h, 'data-export-review', 'Review: a link');
  // Review (ExportDialog's review(): the dialog closes, the Info page opens)
  const review = () => {
    s3save.close();
    return di.openPage(rec.id);
  };
  await review();
  eq([di.page, s3save.form], [true, null], 'Review: the dialog closes, the Info page opens');

  // the History: one row per burst
  const hist = dataset.summary.history;
  const rowsH = historyRows({ entries: hist, attempts: steps.attempts, load: null, label: (s) => steps.historyLabel(s), duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null });
  const infoRows = rowsH.filter((r) => r.step === 'Edit dataset info');
  eq(infoRows.length, 1, 'every save of this burst: one row');
  ok(/^title, publication_doi, accessions, contributors, contact, license, genome, organism, batch_condition, default_embedding, \d+ sample fields$/.test(infoRows[0].params), `the row's text (${infoRows[0].params})`);
  eq(infoRows[0].index, hist.length - 1, 'the row points at the burst\'s last entry');
  // 5 min idle: a new row; another step: a new row
  const late = hist.map((e, i) => (e.step === 'Edit Dataset Info' ? { ...e, time: new Date(Date.parse('2026-12-20T10:00:00Z') + i * (i === hist.length - 1 ? 3600_000 : 1000)).toISOString() } : e));
  eq(historyRows({ entries: late, attempts: [], load: null, label: (s) => s, duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null }).filter((r) => r.step === 'Edit dataset info').length, 2, 'after 5 min idle: a new row');
  ok(steps.restorePointAt == null || steps.restorePointAt < hist.length - infoCount(), 'no restore point for the saves');

  // the Genome column: the record's genome
  di.closePage();
  h = page();
  has(h, '<span class="tag">GRCh38</span>', 'the Genome column: the record\'s genome, solid');
  eq(dp.genomes(rec), { tags: ['builtin:GRCh38'], guess: false }, 'from dataset info (a built-in genome\'s name: its registry id)');
  await dp.setGenomes(rec.id, ['GRCh38', 'GRCm39']);
  await settle();
  eq(lastInfo(), { genome: [{ assembly: 'GRCh38', annotation: 'Ensembl 116', accession: 'GCA_000001405.15', id: 'builtin:GRCh38' }, { assembly: 'GRCm39', id: 'builtin:GRCm39', accession: 'GCA_000001635.9' }] }, 'Genomes… writes genome (annotations kept; a registry genome with its id)');
  eq(rec.infoBrief.genomes, ['builtin:GRCh38', 'builtin:GRCm39'], 'kept on the record for when it is not current');

  // the glossary additions (final text)
  const G = { 'ontology ID': 'A standard ID for a term, such as UBERON:0002048 for lung', accession: 'The ID of a dataset in a public archive, such as GEO or SRA', 'annotation release': 'The version of the gene annotation used, such as Ensembl 116', assay: "The method used to measure the cells, such as 10x 3' v3", 'suspension type': 'Whole cells or nuclei', donor: 'The individual the sample came from', 'development stage': "The donor's age or stage", 'batch columns': 'Cell columns that mark technical batches', CELLxGENE: 'A public single-cell data portal and its metadata standard' };
  for (const [term, meaning] of Object.entries(G)) eq(glossaryEntry(term)?.meaning, meaning, `glossary: ${term}`);
  section('checklist, Export, History, genomes, glossary');
}

// ================================================================ 5. session genome tags move into the record
{
  await open('http://example.test/bladder.h5ad');
  const b = datasets.current;
  await di.ensure();
  eq(di.info, {}, 'a new dataset: no info');
  b.genomes = ['GRCm39'];
  eq(dp.genomes(b), { tags: ['builtin:GRCm39'], guess: false }, 'session tags shown');
  di.type('title', 'Bladder');
  await di.commit('title');
  await settle();
  eq(lastInfo(), { title: 'Bladder', genome: [{ assembly: 'GRCm39', id: 'builtin:GRCm39', accession: 'GCA_000001635.9' }] }, 'the first edit moves them into genome');
  eq([b.genomes, dp.genomes(b)], [null, { tags: ['builtin:GRCm39'], guess: false }], 'now from the record');
  // the other dataset's row: its info as it was when last current
  eq(dp.genomes(rec), { tags: ['builtin:GRCh38', 'builtin:GRCm39'], guess: false }, 'another row: its record when last current');
  eq(dp.infoOf(rec).title, 'Synthetic lung atlas', 'its title');
  dp.select(rec.id);
  const h = page();
  has(h, 'data-ds-info-title="">Synthetic lung atlas<', 'the details panel: its title');
  has(h, 'data-ds-info-chip="">Ready to publish', 'its chip');
  section('session tags');
}

console.log(`test-dataset-info-ui: ${n} checks passed`);
process.exit(0);
