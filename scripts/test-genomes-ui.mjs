// The Genomes page, a reference library (layouts/genomes-library-mock.md; docs/contracts/genomes.md, "Reference
// library") with the mock backend and synthetic data only, rendered to HTML (SSR) between store calls:
//   1. the rail (Genomes after Files); the empty library ("No genomes yet", Add genome, Import library…);
//   2. the Add genome assistant: the stepper, Species (search, common names, "Use '…' as a new species", Taxon ID),
//      Assembly (strain groups, GenBank / RefSeq, Other…: Strain, New strain, More, the GCA error), Release (Other…,
//      the field), Annotation (GFF or GTF file, URL + Read, Download from VEuPathDB / Ensembl disabled), the Gene table
//      line, the prefilled Name, Add genome (the registry entries written, the row, the toast); Escape's order;
//   3. the library rows (Name + summary, Genes, Gene sets, Used by), ⋯ Library actions;
//   4. a reference with two genomes and an extra (Add genome ▾ › From your library, Add extra sequences…, a GTF's
//      gene ids), the checks (a genome twice, a gene id twice), the Components table, the muted line; the references in
//      the registry document;
//   5. gene sets: QC | Enrichment, New gene set (the count, the not-found warning, Save keeps found genes), edit,
//      delete, Import… ▾ (GAF file…: the dialog, the progress line, GO · BP / MF / CC; Gene list as text…, Gene list
//      file…);
//   6. Duplicate, Export…, Delete; Export library / Import library (Skip duplicates, Replace, an empty library, errors);
//   7. migration: a stored v1 and a v2 registry, and the app-side references of earlier versions, into the registry;
//   8. "Add genome…" in the Genomes… dialog (files) and Dataset info (the registry's genome form); Used by; a
//      component's genes in the open dataset and the unassigned line (assign_summary);
//   9. the registry's server copy; the glossary terms.
//
//   node scripts/test-genomes-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'genomes-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/genomes-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const saved = [];
let savedBlob = null;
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
globalThis.URL.createObjectURL = (b) => ((savedBlob = b), 'blob:x');
globalThis.URL.revokeObjectURL = () => {};
if (!globalThis.crypto) globalThis.crypto = webcrypto;
globalThis.addEventListener ??= () => {};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, runtime, steps, toasts, ui, openPending, files, filesPanel: fp, filesPage: fpg, datasets, datasetsPage: dp, dsInfo: di, genomeStore: gs, genomeForm, genomesPage: pg, library: lib, mergeNewer, emptyDoc, glossaryEntry } = U;
const { Rail, GenomesPage, GenomeFormDialog, GenomesDialog, FilesPage } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);

const until = async (cond, what, ms = 15000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/class="svelte-[a-z0-9]+ /g, 'class="').replace(/<!--[\s\S]*?-->/g, '');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const lastToast = () => toasts.msgs.at(-1)?.text;
const bare = (rs) => rs.map(({ modified: _m, ...r }) => r);
const section = (name) => console.log(`ok ${name}`);
const page = () => html(GenomesPage);
const tick = () => new Promise((r) => setTimeout(r, 20));
const opts = (p, name) => [...p.slice(p.indexOf(`name="${name}"`), p.indexOf('</select>', p.indexOf(`name="${name}"`))).matchAll(/<option value="([^"]*)"[^>]*>([^<]+)</g)].map((m) => m[2]);
const gff = (prefix, k) => ['##gff-version 3', ...Array.from({ length: k }, (_, i) => `chr1\tsyn\tgene\t${i * 10 + 1}\t${i * 10 + 9}\t.\t+\t.\tID=${prefix}${String(i + 1).padStart(6, '0')}`)].join('\n') + '\n';
const human = ['##gff-version 3', ...['MT-CO1', 'MT-ND1', 'RPS3', 'RPL5', 'CD3E', 'CD8A'].map((nm, i) => `chr1\tsyn\tgene\t${i * 10 + 1}\t${i * 10 + 9}\t.\t+\t.\tID=ENSG0000000000${i + 1}.${i + 2};Name=${nm}`)].join('\n') + '\n';

await runtime.boot();

// ================================================================ 1. rail, the empty library
{
  const h = html(Rail);
  const t = text(h);
  ok(t.indexOf('Files') < t.indexOf('Genomes') && t.indexOf('Genomes') < t.indexOf('Settings'), 'the rail: Genomes after Files');
  ui.goto('genomes');
  eq(ui.section, 'genomes', 'the Genomes page');
  await pg.open();
  eq(lib.refs, [], 'nothing stored: an empty library');
  const p = page();
  has(p, '<h1>Genomes</h1>', 'the title');
  has(p, 'data-genomes-empty', 'the empty state');
  has(text(p), 'No genomes yet Add a genome to annotate datasets with gene names and gene sets Add genome Import library…', 'its strings and buttons');
  hasnt(p, 'aria-label="Library actions"', 'no ⋯ while empty');
  hasnt(p, 'Homo sapiens', 'built-in species are not listed');
  section('rail, the empty library');
}

// ================================================================ 2. the assistant
{
  pg.openWizard('lib');
  const w = pg.wiz;
  let p = page();
  has(p, 'data-genome-assistant', 'the assistant');
  has(p, 'aria-labelledby="gn-wiz-title"', 'a dialog');
  has(p, 'aria-label="Close"', '× Close');
  eq([...p.matchAll(/data-wiz-step="\d"[^>]*>([^<]+)</g)].map((m) => m[1]), ['Species', 'Assembly', 'Release', 'Annotation'], 'the stepper');
  ok(/aria-current="step"[^>]*data-wiz-step="0"/.test(p), 'Species current');
  ok(/disabled=""[^>]*data-wiz-step="2"/.test(p), 'later steps disabled');
  has(p, 'placeholder="Search species"', 'the search');
  eq(w.matches.map((m) => m.name), ['Homo sapiens', 'Mus musculus', 'Toxoplasma gondii', 'Plasmodium falciparum', 'Danio rerio'], "the short list: 5, in the spec's order");
  has(text(p), 'Homo sapiens · human', 'the common name, muted');
  has(text(p), 'Mus musculus · mouse', 'mouse');
  has(text(p), 'Taxon ID optional', 'Taxon ID, optional');
  ok(/disabled=""[^>]*data-wiz-next/.test(p), 'Next disabled until a species');
  hasnt(p, 'data-wiz-back', 'no Back on the first step');
  hasnt(text(p), 'Cancel', 'no Cancel (× and Escape close it)');
  w.query = 'toxo';
  eq(w.matches.map((m) => m.name), ['Toxoplasma gondii'], 'the search filters');
  has(text(page()), "Use 'toxo' as a new species", 'free text offered');
  // a species picked by search stays in the list (the review: it vanished once the search was cleared)
  w.query = 'leish';
  w.pickSpecies('builtin:leishmania-major');
  w.query = '';
  eq([w.matches.length, w.matches[0].id], [5, 'builtin:leishmania-major'], 'search cleared: the pick still listed');
  has(page(), 'aria-selected="true" data-wiz-sp="builtin:leishmania-major"', '…selected, with its check');
  w.query = 'mus';
  eq(w.matches.map((m) => m.name), ['Leishmania major', 'Mus musculus'], 'another search: the pick stays');
  w.query = 'Toxoplasma gondii';
  eq(w.hasFree, false, 'an exact name: no free text');
  w.pickSpecies('builtin:toxoplasma-gondii');
  eq(w.taxon, '5811', 'the taxon prefilled');
  w.next();
  eq(w.step, 1, 'Assembly');
  p = page();
  has(p, 'data-wiz-summary="">Toxoplasma gondii<', 'the muted summary from step 2');
  eq(w.groups.map((g) => [g.strain, g.rows.map((r) => r.id)]), [['ME49', ['builtin:ME49']], ['GT1', ['builtin:GT1']]], 'assemblies under their strains');
  has(p, '<span class="glabel">ME49</span>', 'a strain label');
  has(text(p), 'TGA4 · GCA_000006565.2 GCF_000006565.2', 'the assembly name (not the strain again), GenBank, RefSeq on the right');
  has(text(p), 'TGGT1 · GCA_000149715.2', 'GT1: TGGT1');
  eq(w.asm, 'builtin:ME49', 'the first assembly preselected');
  w.next();
  p = page();
  has(p, 'data-wiz-summary="">Toxoplasma gondii · ME49 · TGA4<', 'the summary: strain, then assembly');
  eq([w.releases, w.rel], [['ToxoDB 68'], 'ToxoDB 68'], "the species' current release, preselected");
  has(text(p), 'ToxoDB 68 Other…', 'Release: ToxoDB 68, Other…');
  w.back();
  has(text(p), 'Other…', 'Other…');
  w.pickAsm('other');
  p = page();
  has(p, 'data-wiz-other', 'the Other… form');
  eq(opts(p, 'genome-strain'), ['No strain', 'ME49', 'GT1', 'New strain…'], 'Strain: No strain, the known ones, New strain…');
  for (const s of ['placeholder="TGA4"', 'placeholder="GCA_000006565.2"', 'placeholder="GCF_000006565.2"']) has(p, s, `a placeholder: ${s}`);
  has(text(p), 'Strain optional', 'Strain optional');
  has(text(p), 'RefSeq accession optional', 'RefSeq optional');
  w.setO({ strain: 'new' });
  p = page();
  has(p, 'placeholder="RH"', 'New strain');
  has(text(p), 'More', 'More');
  w.setO({ more: true });
  p = page();
  has(text(p), 'Strain taxon ID optional', 'More: Strain taxon ID');
  has(p, 'placeholder="RH-88"', 'More: Aliases');
  w.setO({ strainText: 'RH', taxon: '383379', aliases: 'RH-88', name: 'RHasm', gca: 'GCA_1' });
  p = page();
  has(p, 'data-wiz-gca-error="">Use a GCA accession, e.g. GCA_000006565.2<', 'the GCA error');
  eq(w.valid(1), false, 'Next off');
  w.setO({ gca: 'GCF_000006565.2' });
  eq([w.gcaError, w.valid(1)], ['Use a GCA accession, e.g. GCA_000006565.2', false], 'a RefSeq accession in the GenBank field: refused');
  w.setO({ gca: 'GCA_900000001.1' });
  eq([w.gcaError, w.valid(1)], ['', true], 'a GCA accession: Next on');
  w.next();
  p = page();
  has(p, 'data-wiz-summary="">Toxoplasma gondii · RH · RHasm<', 'the summary');
  eq([w.releases, w.rel], [['ToxoDB 68'], 'ToxoDB 68'], "a new assembly of a built-in species: the species' release");
  hasnt(p, 'name="genome-release"', 'no field until Other…');
  w.pickRel('other');
  has(page(), 'placeholder="ToxoDB 66"', 'Other…: the Release field');
  w.setRelText('ToxoDB 68');
  w.go(0);
  eq(w.step, 0, 'the stepper goes back');
  w.go(2);
  eq(w.step, 2, 'and forward to a reached step');
  w.next();
  p = page();
  has(p, 'data-wiz-summary="">Toxoplasma gondii · RH · RHasm · ToxoDB 68<', 'the summary on the last step');
  eq(w.annKinds.map((k) => [k.label, k.disabled]), [['GFF or GTF file', false], ['URL', false]], 'Annotation rows: no Download row until sclab downloads');
  hasnt(p, 'data-wiz-ann="download"', 'the Download row hidden');
  hasnt(text(p), 'sclab', 'no internal reasons');
  eq(w.name, 'T. gondii RH · ToxoDB 68', 'the Name prefilled on entering the step');
  has(p, 'name="genome-name" spellcheck="false" autocomplete="off" value="T. gondii RH · ToxoDB 68"', '…in the field');
  hasnt(p, 'data-wiz-qc', 'T. gondii: no QC gene sets (sclab ships no apicoplast list)');
  has(text(p), 'Choose file… No file chosen', 'Choose file…');
  w.setAnn('download');
  eq(w.ann, 'file', 'Download cannot be picked: nothing downloads');
  ok(/disabled=""[^>]*data-wiz-add/.test(p), 'Add genome off before the table is read');
  await w.chooseFile(new File([gff('TGRH_', 5)], 'rh.gff3'));
  eq(w.error, '', 'read');
  p = page();
  has(p, 'data-wiz-read-line=""', 'the read line');
  has(text(p), 'Gene table · 5 genes · IDs like TGRH_000001', 'Gene table · N genes · IDs like …');
  has(p, 'data-wiz-file="">rh.gff3<', 'the file name');
  eq(w.name, 'T. gondii RH · ToxoDB 68', 'the Name prefilled');
  ok(files.list.some((f) => f.name === 'rh.gff3') && files.list.some((f) => f.name === 'rh_genes.tsv'), 'the annotation and its gene table in Files');
  // Escape: the menu, then the dialog, then the assistant
  pg.menu = 'lib';
  pg.escape();
  eq([pg.menu, !!pg.wiz], ['', true], 'Escape: the menu first');
  await pg.addFromWizard();
  eq(lastToast(), 'Added T. gondii RH · ToxoDB 68', 'the toast');
  eq(pg.wiz, null, 'closed');
  const rh = gs.user.genomes.find((g) => g.name === 'RHasm');
  const st = gs.user.strains.find((s) => s.name === 'RH');
  eq([rh.organism, rh.accession, rh.strain === st.id, st.taxon_id, st.aliases], ['builtin:toxoplasma-gondii', 'GCA_900000001.1', true, '383379', ['RH-88']], 'the registry: strain and assembly');
  const ann = gs.user.annotations.find((a) => a.genome === rh.id);
  eq([ann.release, ann.table === files.list.find((f) => f.name === 'rh_genes.tsv').path], ['ToxoDB 68', true], 'the release with its gene table');
  eq(lib.refs.map((r) => [r.name, r.components]), [['T. gondii RH · ToxoDB 68', [{ genome: rh.id, annotation: ann.id }]]], 'a reference with one component');

  // a new species, read from a URL
  pg.openWizard('lib');
  const w2 = pg.wiz;
  w2.query = 'Cryptosporidium parvum';
  w2.pickFree();
  eq([w2.sp, w2.valid(0)], ['free', true], "Use 'Cryptosporidium parvum'");
  w2.next();
  p = page();
  eq([w2.groups, w2.asm], [[], 'other'], 'no assemblies: Other… only');
  eq(opts(p, 'genome-strain'), ['No strain', 'New strain…'], 'Strain: none known');
  w2.setO({ name: 'CpIOWA', gca: 'GCA_000165345.1' });
  w2.next();
  eq([w2.releases, w2.showRelText], [[], true], 'a new species: the Release field only');
  w2.setRelText('CryptoDB 68');
  w2.next();
  eq(w2.annKinds.map((k) => k.kind), ['file', 'url'], 'no download for a new species');
  w2.setAnn('url');
  p = page();
  has(p, 'placeholder="https://…/annotation.gtf.gz"', 'the URL field');
  ok(/disabled=""[^>]*data-wiz-read/.test(p), 'Read off without a URL');
  w2.url = 'https://example.org/data/CpIOWA.gff';
  await w2.readUrl();
  eq([w2.error, w2.read?.url, w2.name], ['', 'https://example.org/data/CpIOWA.gff', 'C. parvum CpIOWA · CryptoDB 68'], 'read from the URL (the backend downloads it on Read)');
  await pg.addFromWizard();
  eq(gs.user.organisms.find((o) => o.name === 'Cryptosporidium parvum')?.id, 'organism:Cryptosporidium-parvum', 'a new species in the registry');
  eq(gs.user.annotations.find((a) => a.release === 'CryptoDB 68').url, 'https://example.org/data/CpIOWA.gff', 'the URL kept on the release');

  // a built-in assembly of an Ensembl species
  pg.openWizard('lib');
  const w3 = pg.wiz;
  w3.pickSpecies('builtin:homo-sapiens');
  w3.next();
  eq(w3.asm, 'builtin:GRCh38', 'GRCh38 first');
  w3.next();
  eq(w3.releases, [], 'an Ensembl species: the field only');
  has(page(), 'name="genome-release" placeholder="Ensembl 113"', 'its placeholder: Ensembl 113');
  w3.setRelText('Ensembl 113');
  w3.next();
  eq(w3.annKinds.map((k) => k.kind), ['file', 'url'], 'no Download row');
  p = page();
  has(text(p), 'QC gene sets Mitochondrial Ribosomal', "the species' standard QC sets offered");
  eq([...p.matchAll(/<input type="checkbox"([^>]*)data-wiz-qc-set="(\w+)"/g)].map((m) => [m[2], / checked/.test(m[1])]), [['Mitochondrial', true], ['Ribosomal', true]], 'ticked by default');
  eq(w3.qcSets.map((q) => [q.name, q.rules]), [['Mitochondrial', ['MT-*']], ['Ribosomal', ['RPS*', 'RPL*']]], 'human: MT-, RPS / RPL');
  w3.toggleQc('Mitochondrial');
  w3.toggleQc('Ribosomal');
  await w3.chooseFile(new File([human], 'human.gff3'));
  eq(w3.name, 'H. sapiens GRCh38 · Ensembl 113', 'an Ensembl name: the assembly');
  await pg.addFromWizard();
  eq(lib.refs.length, 3, 'three references');
  eq(lib.sets, [], 'unticked: no sets');

  // mouse: mt-, Rps / Rpl, built from the new gene table by prefix; an unticked one is not made
  pg.openWizard('lib');
  const w4 = pg.wiz;
  w4.pickSpecies('builtin:mus-musculus');
  w4.next();
  w4.next();
  w4.setRelText('Ensembl 113');
  w4.next();
  eq(w4.qcSets.map((q) => [q.name, q.rules, q.on]), [['Mitochondrial', ['mt-*'], true], ['Ribosomal', ['Rps*', 'Rpl*'], true]], 'mouse: mt-, Rps / Rpl, ticked');
  w4.toggleQc('Ribosomal');
  eq(w4.qcSets.map((q) => q.on), [true, false], 'Ribosomal unticked');
  const mouse = ['##gff-version 3', ...['mt-Co1', 'mt-Nd1', 'Rps3', 'Rpl5', 'Cd3e'].map((nm, i) => `chr1\tsyn\tgene\t${i * 10 + 1}\t${i * 10 + 9}\t.\t+\t.\tID=ENSMUSG0000000000${i + 1};Name=${nm}`)].join('\n') + '\n';
  await w4.chooseFile(new File([mouse], 'mouse.gff3'));
  await pg.addFromWizard();
  const mref = lib.refs.find((r) => r.name.startsWith('M. musculus'));
  const genome = mref.components[0].genome;
  eq(lib.sets.map((x) => [x.name, x.kind, x.component, x.genes, lib.doc.set_rules[x.id]]), [['Mitochondrial', 'qc', genome, ['mt-Co1', 'mt-Nd1'], ['mt-*']]], 'Mitochondrial made from the gene table (a prefix rule); Ribosomal not');
  await lib.removeRef(mref.id);
  await until(() => !lib.sets.length, 'its sets go with it');
  section('the assistant');
}

// ================================================================ 3. the library
{
  const p = page();
  has(p, 'data-genomes-table', 'the table');
  eq([...p.matchAll(/role="columnheader"[^>]*>([^<]+)</g)].map((m) => m[1]), ['Name', 'Genes', 'Gene sets', 'Used by'], 'the columns');
  has(text(p), 'T. gondii RH · ToxoDB 68 RH · ToxoDB 68 5 0 Not used', 'a row: name, summary, genes, sets, used by');
  has(text(p), 'H. sapiens GRCh38 · Ensembl 113 GRCh38 · Ensembl 113 6 0 Not used', 'an Ensembl row');
  has(p, 'aria-label="Library actions"', '⋯ Library actions');
  has(p, '<span class="nm" title="T. gondii RH · ToxoDB 68">', 'a long name: its tooltip');
  has(p, 'title="RH · ToxoDB 68">RH · ToxoDB 68<', 'the summary: its tooltip');
  // small buttons: 12 px as the board's (T['fs-sm']); base.css's .btn-sm sets only the height
  for (const f of ['GenomesPage', 'AddGenomeAssistant']) ok(/\.btn-sm \{\s*font-size: var\(--sc-fs-sm\);/.test(readFileSync(join(root, `src/lib/ui/genomes/${f}.svelte`), 'utf8')), `${f}: small buttons 12 px`);
  pg.toggleMenu('lib');
  has(text(page()), 'Import library… Export library…', 'its items');
  pg.toggleMenu('lib');
  section('the library');
}

// ================================================================ 4. a reference: two genomes and an extra
let hs;
{
  hs = lib.refs.find((r) => r.name.startsWith('H. sapiens')).id;
  const toxo = lib.refs.find((r) => r.name.startsWith('T. gondii')).id;
  pg.openRef(hs);
  await until(() => Object.values(lib.indexes).filter(Boolean).length >= 1, 'the gene table read');
  let p = page();
  has(p, 'data-reference-page', 'the reference');
  has(p, '>← Genomes<', '← Genomes');
  has(p, 'aria-label="Name"', 'the name in place');
  has(p, 'value="H. sapiens GRCh38 · Ensembl 113"', 'its value');
  has(p, 'aria-label="Genome actions"', '⋯ Genome actions');
  has(p, 'data-ref-line="">6 genes · not used<', 'the muted line');
  eq([...p.matchAll(/role="columnheader"[^>]*>([^<]+)</g)].slice(0, 6).map((m) => m[1]), ['Species', 'Strain', 'Assembly', 'Release', 'Genes', 'Gene IDs'], 'Components columns');
  has(text(p), 'Homo sapiens — GRCh38 Ensembl 113 6 ENSG…', 'a component row');
  pg.toggleMenu('add');
  p = page();
  has(text(p), 'New genome… From your library', 'Add genome ▾');
  has(text(p), 'T. gondii RH · ToxoDB 68 RH · ToxoDB 68', 'a library entry with its summary');
  await pg.addFromLibrary(toxo);
  eq([lastToast(), lib.get(hs).components.length], ['Added T. gondii RH · ToxoDB 68', 2], 'its component copied in');
  ok(gs.user.references.some((r) => r.id === hs && r.components.length === 2 && r.modified > 0), "in the registry document's references, stamped");
  await pg.addFromLibrary(toxo);
  eq([lastToast(), lib.get(hs).components.length], ['Already in this reference · RHasm', 2], 'a genome twice: refused');
  // New genome… inside a reference: a component only, checked too
  pg.openWizard('ref');
  pg.wiz.pickSpecies('builtin:homo-sapiens');
  pg.wiz.next();
  pg.wiz.next();
  pg.wiz.setRelText('Ensembl 112');
  pg.wiz.next();
  await pg.wiz.chooseFile(new File([human], 'human112.gff3'));
  await pg.addFromWizard();
  eq([lastToast(), lib.get(hs).components.length, lib.refs.length], ['Already in this reference · GRCh38', 2, 3], 'New genome… with a genome already there: refused');
  pg.wiz = null;
  // Add extra sequences…
  pg.openExtra();
  p = page();
  has(p, 'data-extra-dialog', 'the dialog');
  has(text(p), 'Add extra sequences FASTA file Choose file… GTF file optional Choose file… Name', 'its fields');
  has(text(p), 'Construct or marker DE and enrichment mark or skip these', 'the checkbox and its hint');
  ok(/disabled=""[^>]*data-ex-add/.test(p), 'Add off without a FASTA');
  await pg.ex.pickFasta(new File(['>tdTomato synthetic\nACGT\n'], 'tdTomato.fa'));
  has(text(page()), 'tdTomato.fa · 1 sequence', 'the FASTA line');
  eq(pg.ex.name, 'tdTomato', 'the name from the file');
  await pg.addExtra();
  eq(lastToast(), 'Added tdTomato', 'Added tdTomato');
  p = page();
  has(p, 'data-ref-marker="">marker<', 'the marker tag');
  has(text(p), 'tdTomato marker — tdTomato.fa — 1 tdTomato', 'the extra row');
  // a gene id twice
  pg.openExtra();
  await pg.ex.pickFasta(new File(['>tdTomato\nAC\n'], 'again.fa'));
  await pg.addExtra();
  eq([lastToast(), lib.get(hs).extras.length, !!pg.ex], ['Gene ID used twice · tdTomato', 1, true], 'an extra gene id twice: refused, the dialog stays');
  pg.escape();
  eq(pg.ex, null, 'Escape closes the dialog');
  eq(lib.get(hs).extras, [{ id: 'extra:tdTomato', name: 'tdTomato', flag: 'marker', genes: ['tdTomato'] }], "the extra in sclab's shape");
  // a GTF: the extra's genes are its gene ids (gtf_gene_ids)
  pg.openExtra();
  await pg.ex.pickFasta(new File(['>neo\nAC\n'], 'neo.fa'));
  await pg.ex.pickGtf(new File(['c\tx\texon\t1\t9\t.\t+\t.\tgene_id "NeoR"; transcript_id "t1";\nc\tx\texon\t20\t29\t.\t+\t.\tgene_id "NeoR2";\n'], 'neo.gtf'));
  eq([pg.ex.gtf?.ids, pg.ex.error], [['NeoR', 'NeoR2'], ''], "the GTF's gene ids");
  pg.ex.marker = false;
  await pg.addExtra();
  eq([lastToast(), lib.get(hs).extras.at(-1).genes], ['Added neo', ['NeoR', 'NeoR2']], 'an extra sequence from FASTA + GTF');
  p = page();
  eq([...p.matchAll(/data-ref-extra="extra:neo" data-ref-seq="([^"]+)"/g)].map((m) => m[1]), ['NeoR', 'NeoR2'], 'one row per sequence, as the board (not one row per file)');
  has(text(p), 'NeoR — neo.fa — 1 NeoR NeoR2 — neo.fa — 1 NeoR2', 'each: its name, the FASTA, 1 gene, its ID');
  await lib.putRef({ ...lib.get(hs), extras: lib.get(hs).extras.slice(0, 1) });
  await until(() => Object.values(lib.indexes).filter(Boolean).length >= 2, 'both gene tables read');
  has(page(), 'data-ref-line="">12 genes · not used<', 'genes: both tables and the extra');
  eq(U.REF_TEXT.refLine(68210, 2), '68,210 genes · used by 2 datasets', 'the muted line, used');
  pg.backToLib();
  has(text(page()), 'GRCh38 · Ensembl 113 + RH · ToxoDB 68 + 1 marker', 'the library summary');
  pg.openRef(hs);
  section('a reference: two genomes and an extra');
}

// ================================================================ 5. gene sets
{
  let p = page();
  eq([...p.matchAll(/data-sets-tab="(\w+)"[^>]*>([^<]+)</g)].map((m) => m[2]), ['QC', 'Enrichment'], 'tabs QC | Enrichment');
  has(p, 'data-sets-hint="">Each set gives a per-cell % of counts, usable as a QC filter<', 'the QC hint');
  has(text(p), 'Homo sapiens · GRCh38 No QC sets', 'a group per genome, empty');
  has(text(p), 'Toxoplasma gondii · RH No QC sets', 'the RH group (by strain)');
  hasnt(p, 'data-sets-group="extra:tdTomato"', 'markers have no group');
  pg.newSet();
  p = page();
  has(p, 'data-gene-set-dialog', 'the dialog');
  has(text(p), 'New gene set', 'New gene set');
  has(text(p), 'One ID or name per line · end with * to match by prefix', 'the hint');
  eq(opts(p, 'gene-set-component'), ['Homo sapiens · GRCh38', 'Toxoplasma gondii · RH · RHasm'], 'Component');
  ok(/disabled=""[^>]*data-gs-save/.test(p), 'Add off without a name');
  pg.gs.name = 'Mitochondrial';
  pg.gs.setText('MT-*');
  eq(pg.gs.checking, true, 'checked by sclab as the list changes');
  await until(() => pg.gs.check.n === 2 && !pg.gs.checking, 'the count');
  has(page(), 'data-gs-count="">2 genes<', 'the count: names start with MT-');
  await pg.saveSet();
  eq(lastToast(), 'Added Mitochondrial · 2 genes', 'the toast');
  has(text(page()), 'Mitochondrial Names start with MT- 2 genes', 'the row');
  const mt = lib.sets.find((s) => s.name === 'Mitochondrial');
  eq([Object.keys(mt).sort(), mt.component, mt.genes, lib.doc.set_rules[mt.id]], [['component', 'genes', 'id', 'kind', 'name', 'source'], 'builtin:GRCh38', ['MT-CO1', 'MT-ND1'], ['MT-*']], "sclab.gene_sets' six keys, the rule's genes; the rule as typed kept apart");
  pg.editSet(mt.id);
  eq(pg.gs.text, 'MT-*', 'Edit shows the rule as typed');
  pg.gs = null;
  // a list with comments, unknown genes, version suffixes
  pg.newSet({ name: 'Immune' });
  pg.gs.kind = 'enrichment';
  pg.gs.setText('ENSG00000000005, CD3E\nNOPE1 # not a gene\n# a comment\nENSG00000000006.99 XYZ2');
  await pg.gs.recheck();
  p = page();
  has(p, 'data-gs-count="">3 genes<', 'found: ids (versions stripped) and names');
  has(p, 'data-gs-warn="">2 genes not in this reference · NOPE1, …<', 'the amber line');
  await pg.saveSet();
  eq([lastToast(), pg.tab], ['Added Immune · 3 genes', 'enrichment'], 'added; the Enrichment tab');
  const imm = lib.sets.find((s) => s.name === 'Immune');
  eq([imm.kind, imm.component, imm.genes, imm.source], ['enrichment', 'builtin:GRCh38', ['ENSG00000000005', 'CD3E', 'ENSG00000000006.99'], { kind: 'custom' }], "kept in sclab.gene_sets' shape, found genes only");
  p = page();
  has(text(p), 'Immune List 3 genes', 'an enrichment row');
  has(text(p), 'Toxoplasma gondii · RH No enrichment sets', 'No enrichment sets');
  pg.newSet({ name: 'None', text: 'NOPE1 NOPE2' });
  await pg.gs.recheck();
  eq([pg.gs.check.missing, pg.gs.ok], [['NOPE1', 'NOPE2'], false], '0 genes found: Add off');
  pg.gs = null;
  // the review's state 10 (Pyodide): unknown genes passed and "MT-*" was missing, the gene table never read. The
  // worker answered files.read as JSON, so its bytes came as a plain object; a failed read stayed cached as "no table".
  const worker = readFileSync(join(root, 'src/lib/backend/pyodide/worker.ts'), 'utf8');
  ok(/if \(method === 'files\.read'\) return \{ result: await filesCall\(/.test(worker) && worker.indexOf("method === 'files.read')") < worker.indexOf("method.startsWith('files.')"), "the worker posts files.read's bytes as bytes, not JSON");
  lib.indexes = {};
  const call0 = runtime.backend.call;
  runtime.backend.call = function (m, p, o) {
    if (m === 'files.read') return Promise.reject(new Error('NotFoundError: gone'));
    return call0.call(this, m, p, o);
  };
  pg.newSet({ name: 'Markers', text: 'CD3E\nMT-*\nBOGUS_1\nBOGUS_2' });
  await pg.gs.recheck();
  p = page();
  has(p, 'data-gs-table-error="">Can\'t read human_genes.tsv · NotFoundError: gone<', "a table that can't be read: the reason, not a silent pass");
  runtime.backend.call = call0;
  await pg.gs.recheck();
  p = page();
  eq([pg.gs.check.n, pg.gs.check.missing], [3, ['BOGUS_1', 'BOGUS_2']], 'read on the next check (a failed read is not kept): unknown genes flagged, MT-* expanded');
  has(p, 'data-gs-warn="">2 genes not in this reference · BOGUS_1, …<', 'the amber line');
  hasnt(p, 'data-gs-table-error', 'no read error');
  pg.gs = null;
  // edit, delete
  pg.editSet(imm.id);
  p = page();
  has(text(p), 'Edit gene set', 'Edit gene set');
  has(p, 'data-gs-delete', 'Delete (edit only)');
  pg.gs.setText('CD3E');
  await pg.saveSet();
  eq(lastToast(), 'Saved Immune · 1 gene', 'Saved');
  pg.editSet(imm.id);
  pg.deleteSet();
  eq([lastToast(), lib.sets.some((s) => s.id === imm.id)], ['Deleted Immune', false], 'Deleted');
  // Import… ▾
  pg.toggleMenu('imp');
  p = page();
  has(text(p), 'GAF file… Gene list as text… Gene list file…', 'Import… ▾');
  ok(!/disabled=""[^>]*data-sets-gaf/.test(p), 'GAF file… on');
  pg.openGaf();
  p = page();
  has(p, 'data-gaf-dialog', 'the GAF dialog');
  has(text(p), 'Import GAF file Component', 'its title');
  has(text(p), 'GAF file Choose file… GO ontology Choose file… go.obo or go-basic.obo · from geneontology.org Cancel Import', 'its fields: both files from this computer');
  eq(opts(p, 'gaf-component'), ['Homo sapiens · GRCh38', 'Toxoplasma gondii · RH · RHasm'], 'Component');
  ok(/disabled=""[^>]*data-gaf-import/.test(p), 'Import off without the files');
  const oboText = ['format-version: 1.2', 'data-version: releases/2026-10-01', '', '[Term]', 'id: GO:0008150', 'name: biological_process', 'namespace: biological_process', '', '[Term]', 'id: GO:0000001', 'name: alpha process', 'namespace: biological_process', 'is_a: GO:0008150', '', '[Term]', 'id: GO:0003674', 'name: molecular_function', 'namespace: molecular_function', '', '[Term]', 'id: GO:0000002', 'name: beta function', 'namespace: molecular_function', 'is_a: GO:0003674', ''].join('\n');
  const gafRow = (gene, go, aspect) => ['SynDB', gene, gene, '', go, 'REF:1', 'IEA', '', aspect, '', '', 'gene', 'taxon:1', '20260101', 'SynDB'].join('\t');
  const gafText = ['!gaf-version: 2.2', ...['ENSG00000000001', 'ENSG00000000002', 'ENSG00000000003'].flatMap((g) => [gafRow(g, 'GO:0000001', 'P'), gafRow(g, 'GO:0000002', 'F')])].join('\n');
  pg.gafd.gaf = new File([gafText], 'syn.gaf');
  pg.gafd.obo = new File([oboText], 'go-basic.obo');
  eq(pg.gafd.ok, true, 'Import on');
  const lines = [];
  const seen = pg.gafd.onEvent;
  const d0 = pg.gafd;
  const importing = pg.importGaf();
  await until(() => d0.busy && d0.progress, 'the progress');
  lines.push(d0.line);
  has(page(), 'data-gaf-reading', 'the progress line');
  await importing;
  ok(typeof seen === 'function' && /^Reading go-basic\.obo · \d+%$/.test(lines[0]), `the progress line (${lines[0]})`);
  eq([lastToast(), pg.gafd, pg.tab], ['Added GO · 2 terms', null, 'enrichment'], 'Added GO · N terms; the Enrichment tab');
  const goCols = lib.collections.map((c) => [c.id, c.name, c.component, c.sets.length]);
  eq(goCols, [['go:BP:syn.gaf', 'GO · biological process', 'builtin:GRCh38', 1], ['go:MF:syn.gaf', 'GO · molecular function', 'builtin:GRCh38', 1]], 'GO · BP, MF stored for the component (CC: no terms, not stored)');
  has(text(page()), 'GO · biological process GAF · syn.gaf · terms from releases/2026-10-01 1 term', "a GO row: the GAF, the ontology's data-version");
  ok(!store.get('sclab.references.v1').includes('go:BP'), 'collections kept out of localStorage');
  // a GAF without annotations: the reason, the dialog stays
  pg.openGaf();
  pg.gafd.gaf = new File(['!gaf-version: 2.2\n'], 'empty.gaf');
  pg.gafd.obo = new File([oboText], 'go-basic.obo');
  await pg.importGaf();
  eq([pg.gafd?.error, pg.gafd?.busy], ["Can't read empty.gaf · No GO annotations in empty.gaf", false], 'an empty GAF: the reason');
  pg.escape();
  eq(pg.gafd, null, 'Escape closes it');
  for (const c of [...lib.collections]) await lib.removeSet(c.id);
  eq(lib.collections, [], 'removed');
  await pg.pickListFile(new File(['# markers\nTGRH_000001\nTGRH_000002, TGRH_999999\n'], 'rh markers.txt'));
  eq([pg.gs.name, pg.gs.text, pg.gs.mode], ['rh markers', 'TGRH_000001\nTGRH_000002\nTGRH_999999', 'new'], 'Gene list file…: the list in New gene set');
  pg.gs.setComponent(lib.get(hs).components[1].genome);
  await until(() => pg.gs.check.n === 2 && !pg.gs.checking, 'found in the RH table');
  has(page(), 'data-gs-warn="">1 gene not in this reference · TGRH_999999<', 'one missing');
  await pg.saveSet();
  eq(lastToast(), 'Added rh markers · 2 genes', 'added');
  pg.backToLib();
  eq(pg.rows.find((x) => x.id === hs).sets, '2', 'the library counts the sets');
  section('gene sets');
}

// ================================================================ 6. Duplicate, Export…, Delete; Export / Import library
{
  pg.openRef(hs);
  pg.toggleMenu('ref');
  let p = page();
  has(text(p), 'Duplicate Export… Delete', 'Genome actions');
  has(p, 'role="separator"', 'a separator before Delete');
  pg.duplicate();
  eq(lastToast(), 'Duplicated as H. sapiens GRCh38 · Ensembl 113 copy', 'Duplicated as … copy');
  eq(pg.ref.components.length, 2, 'the copy opened');
  pg.rename('Copy to go');
  eq(pg.ref.name, 'Copy to go', 'renamed in place');
  pg.exportRef();
  eq([saved.at(-1), lastToast()], ['copy-to-go.json', 'Exported copy-to-go.json'], 'Export…: one reference');
  pg.askDelete();
  p = page();
  has(p, 'data-genomes-confirm', 'the confirm');
  has(text(p), 'Delete Copy to go? Not used by any dataset Cancel Delete', 'its strings');
  pg.doDelete();
  eq([lastToast(), pg.view, lib.refs.length], ['Deleted Copy to go', 'lib', 3], 'deleted, back to the library');
  eq(lib.sets.length, 2, 'the gene sets stay with the genomes still used');

  pg.exportLib();
  eq([saved.at(-1), lastToast()], ['sclab-genomes.json', 'Exported sclab-genomes.json'], 'Export library…');
  const exported = JSON.parse(await savedBlob.text());
  eq([exported.format, exported.references.length, exported.gene_sets.length, exported.registry.genomes.length], ['sclab-genomes', 3, 2, 2], 'the file');
  exported.references.push({ id: 'reference:mouse', name: 'M. musculus GRCm39', components: [{ genome: 'builtin:GRCm39', annotation: null }], extras: [] });
  const file = () => new File([JSON.stringify(exported)], 'sclab-genomes.json');
  await pg.pickImport(file());
  p = page();
  has(p, 'data-genomes-import-ask', 'the ask');
  has(text(p), 'Import 4 genomes? 3 already in your library Cancel Replace Skip duplicates', 'duplicates: Replace, Skip duplicates');
  await pg.doImport('skip');
  eq([lastToast(), lib.refs.length], ['Imported 1 genome · skipped 3', 4], 'Skip duplicates');
  exported.references[0].name = 'Renamed in the file';
  await pg.pickImport(file());
  await pg.doImport('replace');
  eq([lastToast(), lib.refs[0].name], ['Imported 4 genomes · replaced 4', 'Renamed in the file'], 'Replace');
  // an empty library
  await gs.replaceAll({ ...gs.user, references: [] });
  await pg.pickImport(file());
  has(text(page()), 'Import 4 genomes? From sclab-genomes.json Cancel Import', 'no duplicates: Import');
  await pg.doImport('skip');
  eq(lastToast(), 'Imported 4 genomes', 'Imported 4 genomes');
  await pg.pickImport(new File(['{nope'], 'bad.json'));
  ok(/^Can't read bad\.json · .+/.test(lastToast()), `an unreadable file (${lastToast()})`);
  await pg.pickImport(new File([JSON.stringify({ version: 2, organisms: [] })], 'old.json'));
  eq(lastToast(), "Can't read old.json · Not a genomes file", 'not a library file');
  eq(pg.importing, null, 'no ask after an error');
  section('Duplicate, Export…, Delete; Export / Import library');
}

// ================================================================ 7. migration of a stored registry
{
  const kept = new Map(store);
  store.clear();
  store.set('sclab.genomes.v1', JSON.stringify({
    version: 1,
    organisms: [{ id: 'organism:RH', name: 'Toxoplasma gondii', taxon_id: '383379', strain: 'RH', modified: 1 }],
    genomes: [{ id: 'genome:RHv1', name: 'RH v1', organism: 'organism:RH', id_patterns: [{ prefix: 'TGRH1_' }], modified: 1 }],
    annotations: [],
    deleted: {},
  }));
  gs.reload();
  lib.reload();
  eq(bare(lib.refs), [{ id: 'reference:T.-gondii-RH', name: 'T. gondii RH', components: [{ genome: 'genome:RHv1', annotation: null }], extras: [] }], 'v1: its genome as a reference');
  ok(JSON.parse(store.get('sclab.references.v1')).migrated, 'stored, migrated once');
  ok(JSON.parse(store.get('sclab.genomes.v2')).references.length === 1, "in the registry document's references");
  pg.reset();
  has(text(page()), 'T. gondii RH RH', 'listed');
  hasnt(page(), 'data-genomes-empty', 'not empty');
  store.clear();
  store.set('sclab.genomes.v2', JSON.stringify({
    version: 2,
    organisms: [],
    strains: [],
    genomes: [{ id: 'genome:ME49-copy', name: 'ME49 lab', organism: 'builtin:toxoplasma-gondii', strain: 'builtin:toxoplasma-gondii-me49', modified: 1 }],
    annotations: [{ id: 'annotation:ToxoDB-68', genome: 'builtin:ME49', release: 'ToxoDB 68', modified: 1 }],
    deleted: {},
  }));
  gs.reload();
  lib.reload();
  eq(lib.refs.map((r) => [r.name, r.components]), [
    ['T. gondii ME49 · ToxoDB 68', [{ genome: 'builtin:ME49', annotation: 'annotation:ToxoDB-68' }]],
    ['T. gondii ME49', [{ genome: 'genome:ME49-copy', annotation: null }]],
  ], 'v2: a release on a built-in and a genome of their own');
  await lib.removeRef(lib.refs[0].id);
  lib.reload();
  eq(lib.refs.length, 1, 'not migrated again');
  // the app-side references of earlier versions move into the registry once; an id the registry has with other
  // content gets a new id, nothing lost
  const before = store.get('sclab.references.v1');
  const legacy = { ...JSON.parse(before), moved: undefined, references: [
    { id: 'reference:old-one', name: 'Old one', components: [{ genome: 'builtin:GRCh38', annotation: null }], extras: [] },
    { id: lib.refs[0].id, name: 'Same id, other content', components: [{ genome: 'builtin:GRCm39', annotation: null }], extras: [] },
  ] };
  delete legacy.moved;
  store.set('sclab.references.v1', JSON.stringify(legacy));
  lib.reload();
  eq(lib.refs.map((r) => r.name), ['T. gondii ME49', 'Old one', 'Same id, other content'], 'moved into the registry');
  eq(new Set(lib.refs.map((r) => r.id)).size, 3, 'ids distinct');
  ok(JSON.parse(store.get('sclab.references.v1')).moved, 'moved once');
  lib.reload();
  eq(lib.refs.length, 3, 'not moved again');
  store.clear();
  for (const [k, v] of kept) store.set(k, v);
  gs.reload();
  lib.reload();
  pg.reset();
  section('migration of a stored registry');
}

// ================================================================ 8. Add genome… in the pickers, Dataset info, Used by
{
  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && dataset.summary, 'a dataset');
  await files.call('files.add', { file: new Blob(['gene\nTGME49_1\n']), name: 'toxo_markers.csv', kind: 'markers' });
  await fp.refresh();
  await fpg.refresh();
  const it = fp.items.find((i) => i.name === 'toxo_markers.csv');
  fpg.editGenomes(fpg.items.find((p) => p.it.key === it.key));
  const d = fpg.orgDialog;
  let h = html(GenomesDialog, { d });
  has(h, '>Add genome…</button>', 'the pickers end with "Add genome…"');
  has(h, '>RHasm<', "the user's genomes in the picker");
  d.text = 'Newt1';
  d.addGenome();
  ok(genomeForm.draft, 'the genome form as a dialog');
  h = html(GenomeFormDialog, { d: genomeForm.draft });
  has(h, 'data-genome-form-dialog', 'the dialog');
  genomeForm.draft.organism = 'builtin:homo-sapiens';
  await genomeForm.add();
  const newt = gs.reg.genomes.find((g) => g.name === 'Newt1');
  ok(d.has(newt.id), 'the new genome tagged');
  await d.save();
  await until(() => files.list.find((x) => x.name === 'toxo_markers.csv').organisms?.includes('genome:Newt1'), 'saved by id');

  await di.ensure();
  di.type('assembly', 'Salamander9');
  await di.commit('assembly');
  await until(() => !steps.busy && !di.saving, 'the save');
  await tick();
  ok(di.notInGenomes, 'Dataset info: not in Genomes');
  genomeForm.open(di.stored('assembly'), (id) => void di.linkGenome(id), 'builtin:homo-sapiens');
  await genomeForm.add();
  await until(() => !steps.busy && !di.saving && !di.notInGenomes, 'linked');
  const g0 = di.info.genome[0] ?? di.info.genome;
  eq([g0.assembly, g0.id], ['Salamander9', 'genome:Salamander9'], 'linked by id');
  // a dataset tagged with a reference's genome: Used by
  di.type('assembly', 'GRCh38');
  await di.commit('assembly');
  await until(() => !steps.busy && !di.saving, 'the save');
  await tick();
  eq(dp.genomes(datasets.current).tags, ['builtin:GRCh38'], 'tagged GRCh38');
  const row = pg.rows.find((x) => x.summary.startsWith('GRCh38'));
  eq([row.used, row.unused], ['1 dataset', false], 'Used by: datasets tagged with its genomes');
  // with a dataset open: the share of its genes found (by gene table, else assign_summary); Genes stay the reference's. The import above
  // left the release without its gene table (files aren't exported): given back here
  const humanTable = Object.keys(lib.doc.tables).find((t) => t.endsWith('/human_genes.tsv'));
  await gs.put('annotations', { id: 'annotation:Ensembl-113', genome: 'builtin:GRCh38', release: 'Ensembl 113', table: humanTable });
  pg.openRef(row.id);
  page();
  await until(() => /data-ref-dataset/.test(page()), 'the summary');
  const rp = page();
  const line = rp.match(/<p class="([^"]*)" data-ref-dataset="">([^<]+)</);
  ok(line && /^[\w-]+ · ([\d,]+ of [\d,]+ genes? not in this reference|none of [\d,]+ genes? found in this reference · check the gene IDs or the reference|\d+% of genes found in this reference)$/.test(line[2]) && line[2].startsWith(dataset.summary.name.replace(/\.h5ad$/, '') + ' · '), `the dataset line, its name without the extension (${line?.[2]})`);
  eq(line[1].includes('warn'), (line[2].includes('not in') || line[2].includes('none of')), 'amber when notable');
  // the Genes column: the reference's genes (as the header's count), not the dataset's. sclab's assign_summary per
  // component (dev96): GRCh38's gene table read and passed on (gene_tables: by its IDs and names), RHasm without one by
  // its ID patterns (none of the mock's genes)
  const varNames = (await runtime.backend.call('var.table', { offset: 0, limit: dataset.summary.n_vars, columns: [] })).rows.map((x) => String(x[0]));
  const inHuman = varNames.filter((x) => ['MT-CO1', 'MT-ND1', 'RPS3', 'RPL5', 'CD3E', 'CD8A'].includes(x));
  ok(inHuman.length > 0, `some of the mock's gene names are in the human table (${inHuman})`);
  const sumRows = lib.summary(lib.get(row.id)).rows;
  eq(sumRows.map((x) => [x.component, x.n_genes, x.method]), [['builtin:GRCh38', inHuman.length, 'table'], ['genome:RHasm', 0, 'pattern'], ['extra:tdTomato', 0, 'list'], [null, varNames.length - inHuman.length, null]], 'GRCh38 by its gene table (by name), RHasm (no table) by ID patterns');
  const genes6 = (h) => /data-ref-component="builtin:GRCh38"[^>]*>(?:(?!data-ref-component).)*?data-ref-genes="">(?:<button[^>]*>)?6</s.test(h);
  await until(() => genes6(page()), "Genes: the gene table's 6, with a dataset open");
  // every component's gene table read: each by table membership (IDs and names)
  const dsName = dataset.summary.name.replace(/\.h5ad$/, '');
  const rhTable = Object.keys(lib.doc.tables).find((t) => t.endsWith('/rh_genes.tsv'));
  await gs.put('annotations', { id: 'annotation:ToxoDB-68', genome: 'genome:RHasm', release: 'ToxoDB 68', table: rhTable });
  await until(() => lib.summary(lib.get(row.id))?.rows?.[1]?.method === 'table', 'by table');
  eq(lib.summary(lib.get(row.id)).rows.map((x) => [x.component, x.n_genes]), [['builtin:GRCh38', inHuman.length], ['genome:RHasm', 0], ['extra:tdTomato', 0], [null, varNames.length - inHuman.length]], 'found by name in the human table (ID patterns: none)');
  has(page(), `data-ref-dataset="">${dsName} · ${(varNames.length - inHuman.length).toLocaleString('en-US')} of ${varNames.length.toLocaleString('en-US')} genes not in this reference<`, 'the rest not in it, amber');
  // a reference whose gene table holds the dataset's genes (read from a URL: the mock's own gene names)
  const cpTable = Object.keys(lib.doc.tables).find((t) => t.endsWith('/CpIOWA_genes.tsv'));
  await gs.put('annotations', { id: 'annotation:CryptoDB-68', genome: 'genome:CpIOWA', release: 'CryptoDB 68', table: cpTable });
  await lib.putRef({ id: 'reference:cp-table', name: 'Cp by table', components: [{ genome: 'genome:CpIOWA', annotation: 'annotation:CryptoDB-68' }], extras: [] });
  pg.openRef('reference:cp-table');
  await until(() => /data-ref-dataset/.test(page()), 'its summary');
  has(page(), `<p class="mut sumline" data-ref-dataset="">${dsName} · 100% of genes found in this reference<`, 'every dataset gene in its table: 100% found, muted');
  await lib.removeRef('reference:cp-table');
  pg.backToLib();
  section('Add genome… in the pickers, Dataset info, Used by');
}

// ================================================================ 9. the registry's server copy, glossary
{
  let server = { ...emptyDoc(), genomes: [{ id: 'genome:Srv', name: 'Server one', organism: 'builtin:homo-sapiens', modified: Date.now() + 1e6 }] };
  gs.serverOverride = {
    load: async () => server,
    save: async (doc) => {
      server = mergeNewer(server, doc);
      return server;
    },
  };
  await gs.sync(true);
  ok(gs.reg.genomes.some((g) => g.id === 'genome:Srv'), "the server's entry here");
  ok(server.genomes.some((g) => g.name === 'RHasm'), "this browser's entries there");
  eq(gs.savedLine, 'Saved in this browser and on the server', 'both copies');
  gs.serverOverride = null;
  await gs.sync();
  eq(gs.savedLine, 'Saved in this browser', 'no server again');
  eq(glossaryEntry('taxon ID').meaning, "The species' number in NCBI Taxonomy, such as 9606 for human", 'taxon ID');
  eq(glossaryEntry('assembly').meaning, 'A genome sequence version, such as GRCh38', 'assembly');
  eq(glossaryEntry('strain').meaning, 'A genetic variant within a species, such as ME49', 'strain');
  section('the server copy, glossary');
}

console.log(`test-genomes-ui: ${n} checks passed`);
process.exit(0);
