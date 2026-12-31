// Dataset info (docs/contracts/dataset-info.md) with the mock backend, rendered to HTML (SSR) between store calls:
//   1. the dataset view's Info tab (docs/contracts/datasets-page.md; the old Info page is gone), its chip;
//   2. the editor's state (its old Dataset and Samples tabs' HTML checks went with them): sections, labels and keys, save on blur and "Saved", the DOI check, accessions and contributors
//      rows, the license's Other field, Suggest and its dashed line accepted, the Organism popover (Ontology ID, its
//      check, the dot and tooltip), Batch columns and Default embedding;
//   3. the Samples tab: One row per, the Columns menu (Self-reported ethnicity only for human data), the default
//      columns, a cell's popover (label, Ontology ID) committed with Enter and Tab, the dot and its tooltip, TSV paste,
//      fill down (Ctrl/⌘+D), Set all…, Copy from column… (1:1 and a map), Mixed and its confirm, Cell type from;
//   4. the checklist popover and its jumps, the Export dialog's line and Review, the History's burst row, the Genome
//      column from the record and the session tags moved into it on the first edit, the glossary additions;
//   4b. Info › Species in sample as a lookup (Mockups layouts/specs/organism-lookup.md): the shared matcher, the empty
//      row, 5 library rows (common name muted), the NCBI Taxonomy row only on an explicit choice (Enter never sends it
//      by accident), a stubbed fetch (no real network): running, results (species rank only, 5 of N), the library's
//      own rows, not found, failure + Retry, no answer, offline, blocked (CORS / CSP: the row goes, Look up ↗ stays),
//      picks added to the library as Mine, the taxon tag and its field, rows with Strain, the reference line.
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

// ================================================================ 1. the dataset view's Info tab
{
  ui.goto('datasets');
  await di.ensure();
  await dp.openInfo(rec);
  eq([dp.view, dp.tab], [rec.entry, 'info'], 'Review / Edit…: the dataset view on Info');
  const h = page();
  has(h, 'data-dsv-panel="info"', 'the Info tab');
  for (const w of ['Species in sample', 'Reference', 'Title', 'Tissue', 'Suspension type', 'Development stage', 'Checklist', 'CELLxGENE organism']) has(text(h), w, `Info: ${w}`);
  has(text(h), 'Ready to publish · 0 of 15', 'the chip');
  hasnt(h, 'data-info-page', 'no separate Info page');
  dp.back();
  section('the Info tab');
}

// ================================================================ 2. the Dataset tab
{

  // save on blur
  di.type('title', 'Synthetic lung atlas');
  eq(infoCount(), 0, 'typing saves nothing');
  await di.commit('title');
  await settle();
  eq([infoCount(), lastInfo()], [1, { title: 'Synthetic lung atlas' }], 'blur: one History entry with the field');
  eq(di.info.title, 'Synthetic lung atlas', 'read back');
  di.savedAt = Date.now() - 5000;
  await di.commit('title');
  eq(infoCount(), 1, 'a blur with nothing typed saves nothing');
  di.type('title', 'Synthetic lung atlas ');
  await di.commit('title');
  eq(infoCount(), 1, 'the same value: nothing saved');

  // DOI
  di.type('publication_doi', 'science.abl4896');
  di.type('publication_doi', 'https://doi.org/10.1126/science.abl4896');
  await di.commit('publication_doi');
  await settle();
  eq(lastInfo(), { publication_doi: '10.1126/science.abl4896' }, 'saved as the plain DOI');

  // Accessions
  di.addAccession();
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
  await di.setLicense('CC-BY-4.0');
  await settle();
  eq(lastInfo(), { license: 'CC-BY-4.0' }, 'a preset');
  await di.setLicense('other');
  di.type('license_other', 'MIT');
  await di.commit('license_other');
  await settle();
  eq([lastInfo(), di.licenseSel], [{ license: 'MIT' }, 'other'], 'Other: the text typed');

  // Suggest: the dashed line, a click accepts
  const nSuggest = infoCount();
  di.showSuggest();
  eq(infoCount(), nSuggest, 'not written until accepted');
  await di.acceptSuggest();
  await settle();
  eq(lastInfo(), { genome: [{ assembly: 'GRCh38', annotation: 'Ensembl 116', accession: 'GCA_000001405.15' }], organism_ontology_term_id: 'NCBITaxon:9606', organism: 'Homo sapiens' }, 'accepted: genome and organism');
  eq([di.text('assembly'), di.text('annotation')], ['GRCh38', 'Ensembl 116'], 'the fields show it');

  // Organism: the popover (label, Ontology ID), the check, the dot and its tooltip
  di.openOrganism();
  di.setPop('id', 'Homo sapiens');
  di.setPop('id', 'UBERON:0002048');
  di.setPop('id', 'NCBITaxon:10090');
  di.setPop('label', 'Mus musculus');
  await di.commitPop();
  await settle();
  eq(lastInfo(), { organism: 'Mus musculus', organism_ontology_term_id: 'NCBITaxon:10090' }, 'both saved');
  di.openOrganism();
  di.setPop('id', 'NCBITaxon:9606');
  di.setPop('label', 'Homo sapiens');
  await di.commitPop();
  await settle();

  // Defaults
  await di.toggleBatch('stage');
  await settle();
  eq(lastInfo(), { batch_condition: ['stage'] }, 'Batch columns saved');
  await di.setEmbedding('X_umap');
  await settle();
  eq(lastInfo(), { default_embedding: 'X_umap' }, 'Default embedding saved');
  section('Dataset tab');
}

// ================================================================ 3. the Samples tab
{
  di.tab = 'samples';
  await di.setBy('stage');
  const rows = di.samples.rows;
  ok(rows.length >= 5, 'one row per stage');

  // the Columns menu: human data offers Self-reported ethnicity
  di.colsMenu = true;
  await di.save({ organism_ontology_term_id: 'NCBITaxon:10090', organism: 'Mus musculus' });
  await settle();
  await di.save({ organism_ontology_term_id: 'NCBITaxon:9606', organism: 'Homo sapiens' });
  await settle();
  di.toggleCol('tissue_type');
  di.toggleCol('timepoint');
  di.colsMenu = false;
  eq(di.cols.map((c) => c.name), ['assay', 'tissue', 'disease', 'sex', 'donor_id', 'condition', 'tissue_type', 'timepoint'], 'in the menu\'s order');

  // a cell: the popover (label, Ontology ID); Enter commits and moves down
  const k0 = rows[0].key;
  di.openCell(0, 'tissue');
  di.setPop('label', 'lung');
  di.setPop('id', 'UBERON:0002048');
  await di.key('Enter');
  await settle();
  eq(lastInfo(), { tissue: { from: 'stage', map: { [k0]: 'lung' } }, tissue_ontology_term_id: { from: 'stage', map: { [k0]: 'UBERON:0002048' } } }, 'a map from the row column, label and ID');
  eq(di.active, { row: 1, col: 1 }, 'Enter: down');
  eq(di.pop, null, 'the popover closed');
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
  di.startHead('sex', 'set');
  di.setHeadValue('PATO:0000383');
  await di.applyHead();
  await settle();
  eq(Object.values(lastInfo().sex_ontology_term_id.map), rows.map(() => 'PATO:0000383'), 'Set all: every row');

  // Copy from column…: 1:1 copies the column; a column that varies in a row too
  await di.copyFrom('condition', 'stage');
  await settle();
  eq(lastInfo(), { condition: { from: 'stage' } }, 'Copy from column (1:1): the column itself');
  di.startHead('donor_id', 'copy');
  di.setHeadValue('leiden');
  await di.applyHead();
  await settle();
  eq(lastInfo(), { donor_id: { from: 'leiden' } }, 'leiden varies within a stage: copied as is');
  ok(di.samples.values.donor_id.every((v) => v && typeof v === 'object'), 'every row Mixed');

  // editing a Mixed row asks first
  const before = infoCount();
  di.openCell(0, 'donor_id');
  di.setPop('label', 'd1');
  await di.commitPop();
  ok(di.ask, 'the confirm');
  eq(di.ask.text.split(' · ')[0], `Set Donor for all ${rows[0].n.toLocaleString('en-US')} cells in ${k0}?`, '"Set Donor for all N cells in s1?"');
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
  // sclab's own hint for an unset batch_condition (check()'s message), under the list and at Batch columns; not an item
  const HINT = "the 'batch' column looks like one; add it to batch_condition";
  const checks0 = di.data.checklist;
  di.data.checklist = checks0.map((c) => (c.field === 'batch_condition' ? { ...c, status: 'missing', message: HINT } : c));
  eq(di.items.length, 15, 'the hint is not an item');
  di.data.checklist = checks0;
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
  let h = html(ExportDialog, { form: s3save.form });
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
  eq(dp.genomes(rec), { tags: ['builtin:GRCh38'], guess: false }, 'from dataset info (a built-in genome\'s name: its registry id)');
  await di.setGenomeTags(['GRCh38', 'GRCm39']);
  await settle();
  eq(lastInfo(), { genome: [{ assembly: 'GRCh38', annotation: 'Ensembl 116', accession: 'GCA_000001405.15', id: 'builtin:GRCh38' }, { assembly: 'GRCm39', id: 'builtin:GRCm39', accession: 'GCA_000001635.9' }] }, 'Genomes… writes genome (annotations kept; a registry genome with its id)');
  eq(rec.infoBrief.genomes, ['builtin:GRCh38', 'builtin:GRCm39'], 'kept on the record for when it is not current');

  // the glossary additions (final text)
  const G = { 'ontology ID': 'A standard ID for a term, such as UBERON:0002048 for lung', accession: 'The ID of a dataset in a public archive, such as GEO or SRA', 'annotation release': 'The version of the gene annotation used, such as Ensembl 116', assay: "The method used to measure the cells, such as 10x 3' v3", 'suspension type': 'Whole cells or nuclei', donor: 'The individual the sample came from', 'development stage': "The donor's age or stage", 'batch columns': 'Cell columns that mark technical batches', CELLxGENE: 'A public single-cell data portal and its metadata standard' };
  for (const [term, meaning] of Object.entries(G)) eq(glossaryEntry(term)?.meaning, meaning, `glossary: ${term}`);
  section('checklist, Export, History, genomes, glossary');
}

// ================================================================ 4b. Info › Species in sample: the lookup (Mockups layouts/specs/organism-lookup.md)
{
  const { speciesField: spf, genomeStore, matchSpecies, SHORT_LIST, lookupSpecies, LookupError, NCBI_SUGGEST, InfoTab } = U;
  // no real network: every NCBI call goes through the stub below; a real fetch to NCBI fails the test
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('ncbi')) throw new Error(`real network call in a test: ${url}`);
    return realFetch(url, init);
  };
  const calls = [];
  let answer = null;
  const stub = (make) => (answer = make);
  spf.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return answer(init);
  };
  const json = (body, status = 200) => () => ({ ok: status >= 200 && status < 300, status, statusText: '', json: async () => body });
  const sp = (name, tax, common, rank = 'SPECIES') => ({ sci_name: name, tax_id: String(tax), ...(common ? { common_name: common } : {}), matched_term: name, rank, group_name: 'synthetic' });
  // a save, then its read back (dataset_info.get) over
  const settled = async () => {
    await settle();
    await until(() => !di.loading, 'the read back');
  };
  const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

  ui.goto('datasets');
  await di.ensure();
  await dp.openInfo(rec);
  const row = () => dp.rows.find((r) => r.id === rec.entry);
  const tab = () => html(InfoTab, { row: row() });
  const count = (h, s) => h.split(s).length - 1;
  await di.save({ organisms: null });
  await settled();

  // the matcher (one for the Add genome assistant and this field)
  const reg = genomeStore.reg;
  eq(matchSpecies(reg, '').map((m) => m.id), SHORT_LIST, 'no text: the short list');
  eq(matchSpecies(reg, 'HUMAN').map((m) => [m.name, m.common, m.taxon]), [['Homo sapiens', 'human', '9606']], 'the common name matches, case ignored; the taxon ID');
  eq(matchSpecies(reg, 'a').length, 5, 'up to 5');
  eq(matchSpecies(reg, '', { exclude: ['builtin:homo-sapiens'], first: ['builtin:danio-rerio'] }).map((m) => m.id).slice(0, 2), ['builtin:danio-rerio', 'builtin:mus-musculus'], 'first, exclusions');

  // no species: one empty row at once; no tag, no Strain, no ×, no + Add species
  let h = tab();
  eq([count(h, 'data-spf-species='), count(h, 'name="strain-'), count(h, 'aria-label="Remove '), h.includes('data-spf-add')], [1, 0, 0, false], 'one empty row');
  has(h, 'placeholder="Search species"', 'its placeholder');
  has(h, 'role="combobox"', 'a combobox');
  for (const a of ['aria-autocomplete="list"', 'autocomplete="off"', 'spellcheck="false"', 'aria-label="Species in sample"', 'aria-expanded="false"']) has(h, a, `the field: ${a}`);
  hasnt(text(h), 'Choose species', 'the select is gone');

  // focus (Tab) doesn't open; a click does: 5 library rows, the common name muted, the taxon ID at the right, the first highlighted
  spf.focus(row(), 0);
  hasnt(tab(), 'data-spf-list', 'Tab focus: no list');
  spf.openList(row(), 0);
  h = tab();
  eq(count(h, 'data-spf-opt="lib"'), 5, '5 library rows');
  has(h, '<span class="cn muted">\u00a0· human</span>', 'the common name muted');
  has(h, 'title="Homo sapiens · human · NCBITaxon:9606"', "the row's tooltip: the full text");
  has(h, '<span class="rt muted mono">NCBITaxon:9606</span>', 'the taxon ID at the right');
  has(h, 'aria-label="Homo sapiens, human, NCBITaxon 9606"', "a row's accessible name");
  ok(/<button[^>]*aria-selected="true"[^>]*data-spf-opt="lib"[^>]*>\s*<span class="sp"><span class="sci">Homo sapiens/.test(h), 'the first library row highlighted');
  has(h, 'aria-activedescendant="spf-opt-0-0"', 'aria-activedescendant');
  hasnt(h, 'data-spf-opt="lookup"', 'no text: no Look up row');

  // typing 'tox': one library row, then the two action rows
  spf.type(row(), 0, 'tox');
  h = tab();
  eq(count(h, 'data-spf-opt="lib"'), 1, "'tox': one library row");
  has(text(h), "Look up 'tox' in NCBI Taxonomy", 'the Look up row');
  has(h, `title="Sends 'tox' to NCBI Taxonomy"`, 'its tooltip');
  has(text(h), "Use 'tox' as a new species", 'Use … as a new species');
  has(h, 'role="separator"', 'after a hairline');
  spf.type(row(), 0, 'to');
  hasnt(tab(), 'data-spf-opt="lookup"', 'under 3 characters: no Look up row');

  // typing 'crypto': no library match, nothing highlighted, Enter does nothing (and never sends)
  spf.type(row(), 0, 'crypto');
  h = tab();
  has(text(h), 'No species match', 'No species match');
  eq(spf.view(row()).hi, -1, 'nothing highlighted');
  hasnt(h, 'aria-selected="true"', 'no row selected');
  const i0 = infoCount();
  eq(spf.key(row(), 0, 'Enter'), true, 'Enter handled');
  await tick(20);
  eq([calls.length, spf.ncbi, infoCount()], [0, null, i0], 'Enter: no request, nothing picked');
  spf.type(row(), 0, 'tox');
  spf.key(row(), 0, 'Enter');
  await settled();
  eq([calls.length, di.info.organisms], [0, [{ organism: 'builtin:toxoplasma-gondii', taxon_id: '5811' }]], "Enter on 'tox': the library row picked (no request); the item carries the taxon ID");
  eq(spf.focusTo, { id: rec.entry, i: 0, part: 'strain' }, 'after a pick: focus to Strain');
  spf.focusTo = null;
  h = tab();
  has(h, 'value="Toxoplasma gondii"', 'at rest: the full name');
  ok(/<span class="term" data-spf-tag="0"[^>]*>NCBITaxon:5811<\/span>/.test(h), 'the tag NCBITaxon:5811 (built-in: read-only)');
  has(h, 'name="strain-0"', 'Strain now');
  has(h, 'aria-label="Remove Toxoplasma gondii"', '× now');
  has(h, 'data-spf-add', '+ Add species after the first species');

  // + Add species: an empty row with the list open, the species of other rows left out
  spf.addRow(row());
  h = tab();
  eq([count(h, 'data-spf-species='), spf.at, spf.open], [2, { id: rec.entry, i: 1 }, true], 'an empty row, the list open');
  hasnt(h, 'data-spf-add', '+ Add species hidden while adding');
  ok(!spf.view(row()).lib.some((o) => o.m.id === 'builtin:toxoplasma-gondii'), 'species already in another row: left out');

  // the NCBI row needs an explicit choice: ↓ to it, Enter sends ONE request; running; Escape stops it
  spf.type(row(), 1, 'crypto');
  eq(calls.length, 0, 'typing sends nothing');
  let release;
  stub(() => new Promise((r) => (release = r)));
  spf.key(row(), 1, 'ArrowDown');
  eq(spf.view(row()).opts[spf.view(row()).hi]?.kind, 'lookup', '↓: the Look up row');
  spf.key(row(), 1, 'Enter');
  await tick(5);
  eq(calls.length, 1, 'Enter on the Look up row: one request');
  const c0 = calls[0];
  eq([c0.url, c0.init.credentials, c0.init.referrerPolicy, 'headers' in c0.init], [`${NCBI_SUGGEST}crypto?tax_rank_filter=species`, 'omit', 'no-referrer', false], 'only the typed text; no cookies, no referrer, no key, no header');
  h = tab();
  has(text(h), 'Looking up in NCBI Taxonomy…', 'running');
  has(h, 'data-spf-running', 'the running row');
  spf.key(row(), 1, 'Enter');
  await tick(5);
  eq(calls.length, 1, 'Enter while running: no second request');
  spf.key(row(), 1, 'Escape');
  release(json({ sci_name_and_ids: [sp('Cryptosporidium parvum', 5807)] })());
  await tick(5);
  eq([spf.ncbi, spf.open, spf.text], [null, false, ''], 'Escape: stopped, the list closed, the stored text back (empty row: empty)');
  hasnt(text(tab()), 'Cryptosporidium', 'no result after Escape');

  // results: species rank only, 5 of the total, the first highlighted
  const many = [
    sp('Cryptosporidium parvum', 5807),
    sp('Cryptosporidium parvum Iowa II', 353152, '', 'STRAIN'),
    sp('Cryptococcus neoformans', 5207),
    sp('Cryptomeria japonica', 3369, 'Japanese cedar'),
    sp('Cryptocaryon irritans', 153251),
    sp('Cryptotermes secundus', 105785),
    sp('Cryptochiton stelleri', 6655, 'gumboot chiton'),
    sp('Cryptopygus antarcticus', 187623),
    sp('Cryptosporidium', 5806, '', 'GENUS'),
  ];
  stub(json({ sci_name_and_ids: many }));
  spf.type(row(), 1, 'crypto');
  await spf.lookup(row());
  eq(calls.length, 2, 'one more request (one per choice)');
  h = tab();
  has(text(h), 'NCBI Taxonomy', 'the results head');
  has(h, 'role="group" aria-labelledby="spf-head-1"', 'the head labels its group');
  eq(count(h, 'data-spf-opt="ncbi"'), 5, 'up to 5 results');
  hasnt(text(h), 'Iowa II', 'species rank only (no strain)');
  hasnt(h, '<span class="sci">Cryptosporidium</span>', 'no genus');
  has(text(h), '5 of 7 · type more to narrow', 'the count line');
  has(h, 'aria-label="Cryptomeria japonica, Japanese cedar, NCBITaxon 3369"', 'a result: name, common name, taxon ID');
  const v = spf.view(row());
  eq(v.opts[v.hi]?.hit?.name, 'Cryptosporidium parvum', 'the first result highlighted');
  eq(v.live, '5 results from NCBI Taxonomy', 'the live region');
  hasnt(h, 'data-spf-opt="lookup"', 'results shown: no Look up row');
  has(text(h), "Use 'crypto' as a new species", 'Use … stays');
  spf.type(row(), 1, 'crypt');
  h = tab();
  eq([count(h, 'data-spf-opt="ncbi"'), h.includes('data-spf-opt="lookup"')], [0, true], 'new text: results gone, Look up back');
  spf.type(row(), 1, 'crypto');
  ok(!tab().includes('data-spf-opt="ncbi"'), 'results are not kept');

  // a result the library has (same taxon ID): its library row, not twice; one in another row: left out
  stub(json({ sci_name_and_ids: [sp('Toxoplasma gondii', 5811), sp('Homo sapiens', 9606, 'human'), sp('Toxoplasma gondii ME49', 508771, '', 'STRAIN')] }));
  spf.type(row(), 1, 'synthetic query');
  await spf.lookup(row());
  eq(spf.view(row()).results.rows.map((o) => [o.kind, o.m?.id ?? o.hit?.name]), [['lib', 'builtin:homo-sapiens']], 'library species: as their rows; one in another row left out');
  stub(json({ sci_name_and_ids: [sp('Plasmodium falciparum 3D7', 36329, '', 'STRAIN')] }));
  spf.type(row(), 1, 'synthetic strain');
  await spf.lookup(row());
  eq(spf.view(row()).results?.rows.map((o) => o.m?.id), ['builtin:plasmodium-falciparum'], 'a strain-level hit: its species (the library has it by name)');

  // pick an NCBI result: added to the library as Mine (name and taxon ID), set, saved with its taxon ID
  stub(json({ sci_name_and_ids: many }));
  spf.type(row(), 1, 'crypto');
  await spf.lookup(row());
  const before = infoCount();
  const nCalls = calls.length;
  spf.key(row(), 1, 'Enter');
  await settled();
  const cp = genomeStore.user.organisms.find((o) => o.name === 'Cryptosporidium parvum');
  eq([cp?.id, cp?.taxon_id], ['organism:Cryptosporidium-parvum', '5807'], 'added to the library as Mine');
  eq(genomeStore.reg.organisms.find((o) => o.id === cp.id)?.source_kind, 'user', 'Mine');
  eq([infoCount(), lastInfo()], [before + 1, { organisms: [{ organism: 'builtin:toxoplasma-gondii', taxon_id: '5811' }, { organism: 'organism:Cryptosporidium-parvum', taxon_id: '5807' }] }], 'one Edit Dataset Info: the items with taxon_id (text)');
  h = tab();
  ok(/<button type="button" class="term tagbtn" data-spf-tag="1" data-spf-tagbtn="1"[^>]*>NCBITaxon:5807<\/button>/.test(h), 'the tag NCBITaxon:5807 (Mine: a button)');
  eq(calls.length, nCalls, 'no request on a pick');

  // not found; failure + Retry; a network failure; no answer in 10 s; stopped; offline
  spf.addRow(row());
  stub(json({ sci_name_and_ids: [sp('Synthetica nowhere ST1', 1, '', 'STRAIN')] }));
  spf.type(row(), 2, 'Synthetica');
  await spf.lookup(row());
  h = tab();
  has(text(h), 'Not found in NCBI Taxonomy · check the spelling', 'not found');
  has(text(h), "Use 'Synthetica' as a new species", 'Use … stays');
  stub(json({}, 429));
  spf.type(row(), 2, 'Synthetic');
  await spf.lookup(row());
  h = tab();
  has(text(h), "Can't reach NCBI Taxonomy · 429 Too Many Requests", 'failure: the status');
  has(h, 'data-spf-opt="retry"', 'Retry, a row');
  has(text(h), "Use 'Synthetic' as a new species", 'Use … stays');
  spf.key(row(), 2, 'ArrowDown');
  eq(spf.view(row()).opts[spf.view(row()).hi]?.kind, 'retry', '↓ reaches Retry');
  stub(json({ sci_name_and_ids: [] }));
  const nRetry = calls.length;
  spf.key(row(), 2, 'Enter');
  await tick();
  eq(calls.length, nRetry + 1, 'Retry: one request');
  has(text(tab()), 'Not found in NCBI Taxonomy', 'retried');
  stub(() => {
    throw new TypeError('Failed to fetch');
  });
  spf.type(row(), 2, 'Synthet');
  await spf.lookup(row());
  has(text(tab()), "Can't reach NCBI Taxonomy · No answer", 'a network failure: No answer');
  const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))));
  let err = null;
  await lookupSpecies('synthetic', { fetch: hang, timeout: 20 }).catch((e) => (err = e));
  eq([err instanceof LookupError, err?.why], [true, 'No answer'], 'no answer in time: No answer');
  const stop = new AbortController();
  const p = lookupSpecies('synthetic', { fetch: hang, signal: stop.signal }).catch((e) => e);
  stop.abort();
  eq((await p)?.name, 'AbortError', 'stopped (Escape, typing, leaving): no failure line');
  Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
  spf.type(row(), 2, 'Synthetica');
  h = tab();
  has(h, 'data-spf-lookup="off"', 'offline: the row off');
  has(text(h), 'Offline', 'Offline at its right end');
  const n0 = calls.length;
  await spf.lookup(row());
  eq(calls.length, n0, 'offline: no request');
  Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });

  // the browser can't call NCBI (CORS, the deploy's CSP): the row goes; Use … stays; the taxon field keeps Look up ↗
  spf.blocked = true;
  spf.type(row(), 2, 'Synthetica');
  h = tab();
  eq([h.includes('data-spf-opt="lookup"'), h.includes('data-spf-lookup'), text(h).includes("Use 'Synthetica' as a new species")], [false, false, true], 'blocked: no Look up row');
  await spf.lookup(row());
  eq(calls.length, n0, 'blocked: no request');

  // Use '…' as a new species: Mine, name only; "Add taxon ID"; its field: digits only, Look up ↗
  spf.type(row(), 2, '  Babesia synthetica ');
  const nv = spf.view(row());
  eq(nv.newRow, { kind: 'new', name: 'Babesia synthetica' }, 'trimmed');
  await spf.choose(row(), nv.newRow);
  await settled();
  const bs = genomeStore.user.organisms.find((o) => o.name === 'Babesia synthetica');
  eq([bs?.id, bs?.taxon_id], ['organism:Babesia-synthetica', undefined], 'a new species of Mine, no taxon ID');
  eq(di.info.organisms.at(-1), { organism: 'organism:Babesia-synthetica' }, 'saved without taxon_id');
  h = tab();
  ok(/<button type="button" class="term addtax" data-spf-addtax="2" data-spf-tagbtn="2" title="Without it, the CELLxGENE check flags this organism"[^>]*>Add taxon ID<\/button>/.test(h), 'Add taxon ID, its tooltip');
  spf.editTaxon(row(), 2);
  h = tab();
  has(text(h), 'Taxon ID', 'the taxon field');
  has(h, 'data-spf-ncbi-link', 'Look up ↗ beside it');
  has(h, 'href="https://www.ncbi.nlm.nih.gov/taxonomy/?term=Babesia%20synthetica"', 'NCBI in a new tab, with the name');
  has(text(h), 'Look up ↗', 'its text');
  spf.typeTaxon('12a');
  await spf.commitTaxon(row());
  has(text(tab()), 'Use digits only', 'not digits');
  eq(genomeStore.user.organisms.find((o) => o.id === bs.id).taxon_id, undefined, 'not saved');
  spf.typeTaxon('999991');
  await spf.commitTaxon(row());
  await settled();
  eq([genomeStore.user.organisms.find((o) => o.id === bs.id).taxon_id, di.info.organisms.at(-1)], ['999991', { organism: 'organism:Babesia-synthetica', taxon_id: '999991' }], 'saved into the library and the item');
  has(tab(), 'NCBITaxon:999991', 'the tag');
  spf.editTaxon(row(), 0);
  eq(spf.taxonEdit, null, 'built-in: the tag is read-only');
  spf.blocked = false;

  // the tag falls back to the library's taxon ID for items written without one
  await di.save({ organisms: [{ organism: 'builtin:homo-sapiens' }, { organism: 'builtin:toxoplasma-gondii', strain: 'RH', taxon_id: '5811' }, { organism: 'organism:Cryptosporidium-parvum' }] });
  await settled();
  h = tab();
  has(h, '>NCBITaxon:9606</span>', "no taxon_id on the item: the library's");
  has(h, '>NCBITaxon:5807</button>', "Mine: the library's");

  // several species: rows, each with its Strain; a strain edit keeps the rest
  eq(count(h, 'data-spf-species='), 3, 'three rows');
  has(h, 'value="RH"', 'its strain');
  await spf.setStrain(row(), 2, 'Iowa II');
  await settled();
  eq(lastInfo().organisms, [{ organism: 'builtin:homo-sapiens' }, { organism: 'builtin:toxoplasma-gondii', strain: 'RH', taxon_id: '5811' }, { organism: 'organism:Cryptosporidium-parvum', strain: 'Iowa II' }], 'a strain edit keeps the others as they are');

  // text not picked is never saved: Tab / blur / Escape put the stored name back
  const k0 = infoCount();
  spf.type(row(), 0, 'Mus');
  spf.key(row(), 0, 'Tab');
  eq([spf.at, spf.open], [null, false], 'Tab: closed, left');
  spf.type(row(), 0, '');
  spf.leave(row());
  await tick(20);
  eq(infoCount(), k0, 'nothing saved');
  has(tab(), 'value="Homo sapiens"', 'the stored name back');

  // the reference line: its species the rows don't list; Add appends them and focuses the first
  await genomeStore.putRefs([{ id: 'reference:synthetic-barnyard', name: 'Synthetic barnyard', components: [{ genome: 'builtin:GRCh38', annotation: null }, { genome: 'builtin:GRCm39', annotation: null }], extras: [] }]);
  await di.save({ organisms: [{ organism: 'builtin:homo-sapiens' }], reference: 'reference:synthetic-barnyard' });
  await settled();
  h = tab();
  has(text(h), 'In the reference · Mus musculus', 'the reference line (the listed species left out)');
  spf.addRow(row());
  eq(spf.view(row()).lib[0]?.m.id, 'builtin:mus-musculus', "no text: the reference's species first");
  spf.leave(row());
  await spf.addFromReference(row());
  await settled();
  eq([di.info.organisms, spf.focusTo], [[{ organism: 'builtin:homo-sapiens' }, { organism: 'builtin:mus-musculus', taxon_id: '10090' }], { id: rec.entry, i: 1, part: 'species' }], 'Add: appended, focus to the first added');
  spf.focusTo = null;
  hasnt(text(tab()), 'In the reference', 'none left');

  // a stored species the library lacks: its text + "· not in your library", no tag; focusing searches that text
  await di.save({ organisms: [{ organism: 'Synthetica remota' }], reference: null });
  await settled();
  h = tab();
  has(h, 'value="Synthetica remota"', 'the stored text');
  has(h, '>· not in your library</span>', '· not in your library');
  hasnt(h, 'data-spf-tag', 'no tag');
  spf.openList(row(), 0);
  eq(spf.view(row()).newRow, { kind: 'new', name: 'Synthetica remota' }, 'focusing searches that text: one pick fixes it');
  spf.leave(row());

  // the row's widths (UX check): the species field keeps 320 px and never shrinks; Strain has its own; the taxon line
  // doesn't wrap
  {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync(join(root, 'src/lib/ui/datasets/InfoTab.svelte'), 'utf8').split('<style>')[1];
    const rule = (sel) => (new RegExp(`\\n  ${sel.replace('.', '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '').replace(/\s+/g, ' ').trim();
    has(rule('.spwrap'), 'flex: 0 0 320px;', 'the species field: 320 px, no shrink');
    has(rule('.spwrap'), 'width: 320px;', 'its width');
    has(rule('.strain'), 'flex: 0 0 200px;', 'Strain: its own width');
    has(rule('.txrow'), 'white-space: nowrap;', 'the taxon line: no wrap');
    // the list: 440 to 520 px from the field's left edge; the scientific name never cut, the common name cut past 520
    for (const d of ['left: 0;', 'width: max-content;', 'min-width: 440px;', 'max-width: 520px;']) has(rule('.splist'), d, `the list: ${d}`);
    has(rule('.sci'), 'flex: none;', 'the scientific name: never shrinks');
    for (const d of ['min-width: 0;', 'overflow: hidden;', 'text-overflow: ellipsis;']) has(rule('.cn'), d, `the common name: ${d}`);
    has(rule('.sp'), 'white-space: nowrap;', 'one line');
    has(tab(), 'class="field strain"', 'Strain uses it');
  }

  // the taxon ID field takes focus when it opens; Enter (save) and Escape (cancel) give it back to the tag; a blur
  // leaves focus where it went
  {
    const cp = genomeStore.reg.organisms.find((o) => o.name === 'Cryptosporidium parvum');
    await di.save({ organisms: [{ organism: 'builtin:homo-sapiens' }, { organism: cp.id, taxon_id: '5807' }] });
    await settled();
    spf.editTaxon(row(), 1);
    eq(spf.focusTo, { id: rec.entry, i: 1, part: 'taxon' }, 'open: focus to the field');
    h = tab();
    has(h, 'data-spf-taxon="1"', 'the field to focus');
    has(h, 'data-spf-txrow="1"', 'on its own line');
    spf.focusTo = null;
    spf.cancelTaxon();
    eq([spf.taxonEdit, spf.focusTo], [null, { id: rec.entry, i: 1, part: 'tag' }], 'Escape: back to the tag');
    has(tab(), 'data-spf-tagbtn="1"', 'the tag to focus');
    spf.focusTo = null;
    spf.editTaxon(row(), 1);
    spf.typeTaxon('5807');
    await spf.commitTaxon(row(), true);
    eq([spf.taxonEdit, spf.focusTo], [null, { id: rec.entry, i: 1, part: 'tag' }], 'Enter: saved, back to the tag');
    spf.focusTo = null;
    spf.editTaxon(row(), 1);
    spf.focusTo = null;
    await spf.commitTaxon(row());
    eq([spf.taxonEdit, spf.focusTo], [null, null], 'blur: focus stays where it went');
    has(tab(), 'data-spf-strain="1" list', 'Strain handles its own Escape');
    ok(/data-spf-field[^>]*data-spf-strain="1"/.test(tab()), 'Strain: Escape never reaches the page');
  }

  // a stored species id the library lacks: a readable name, never the id (only in the tooltip); the lookup and "Use …"
  // send that name, never the id; × says it; Add to library adds it as Mine (readable name, the item's taxon ID)
  {
    const raw = 'organism:Theileria-synthetica-2';
    await di.save({ organisms: [{ organism: raw, taxon_id: '424242' }] });
    await settled();
    h = tab();
    has(h, 'value="Theileria synthetica"', 'the readable name');
    has(h, `title="${raw}"`, 'the id in the tooltip');
    eq(text(h).includes('organism:'), false, 'no "organism:" text rendered');
    has(h, '>· not in your library</span>', '· not in your library');
    has(h, 'data-spf-addlib="0"', 'Add to library');
    has(text(h), 'Add to library', 'its text');
    spf.openList(row(), 0);
    const nv = spf.view(row());
    eq(nv.newRow, { kind: 'new', name: 'Theileria synthetica' }, "Use '…' with the readable name");
    eq(nv.action?.q, 'Theileria synthetica', 'Look up with the readable name');
    ok(!text(tab()).includes('organism:'), 'the open list: no id');
    stub(json({ sci_name_and_ids: [] }));
    const n1 = calls.length;
    await spf.lookup(row());
    eq(calls.length, n1 + 1, 'one request');
    eq([calls.at(-1).url, /organism|builtin|%3A/i.test(calls.at(-1).url)], [`${NCBI_SUGGEST}Theileria%20synthetica?tax_rank_filter=species`, false], 'NCBI never gets an id-shaped query');
    spf.leave(row());
    eq(dp.speciesFull(raw), 'Theileria synthetica', 'the list and Samples: the readable name');
    // ×: the toast names it readably (Undo puts it back)
    spf.remove(row(), 0);
    await settled();
    eq(toasts.msgs.at(-1)?.text, 'Removed Theileria synthetica', 'the toast');
    toasts.msgs.at(-1).act.run();
    await settled();
    eq(di.info.organisms, [{ organism: raw, taxon_id: '424242' }], 'Undo');
    // Add to library
    await spf.addToLibrary(row(), 0);
    await settled();
    const th = genomeStore.user.organisms.find((o) => o.id === raw);
    eq([th?.name, th?.taxon_id, genomeStore.reg.organisms.find((o) => o.id === raw)?.source_kind], ['Theileria synthetica', '424242', 'user'], 'added as Mine: the readable name, the taxon ID');
    h = tab();
    hasnt(h, 'not in your library', 'the tail is gone');
    hasnt(h, 'data-spf-addlib', 'no Add to library');
    has(h, '>NCBITaxon:424242</button>', 'its tag (Mine)');
    // a stored name (not an id) the library lacks: added under a new id, the item points at it
    await di.save({ organisms: [{ organism: 'Babesia remota' }] });
    await settled();
    await spf.addToLibrary(row(), 0);
    await settled();
    eq([di.info.organisms, genomeStore.reg.organisms.find((o) => o.id === 'organism:Babesia-remota')?.name], [[{ organism: 'organism:Babesia-remota' }], 'Babesia remota'], 'a name: a new species of Mine, the item points at it');
  }

  calls.length = 0;
  globalThis.fetch = realFetch;
  spf.reset();
  await di.save({ organisms: null });
  await settled();
  dp.back();
  section('Species in sample: the lookup');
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

  section('session tags');
}

console.log(`test-dataset-info-ui: ${n} checks passed`);
process.exit(0);
