// The Genomes page (docs/contracts/genomes.md) with the mock backend, a fake server copy and synthetic entries only,
// rendered to HTML (SSR) between store calls:
//   1. the rail (Genomes after Files), the header line ("Saved in this browser", "… and on the server" with a server; the
//      newer copy of an entry wins both ways), the tree (Filter, All · Mine · Built-in, "Built-in" tags, Mine first),
//      the empty Mine state, Add ▾ and its items;
//   2. the forms: Organism (Name, NCBI taxon ID, Look up ↗, the no-taxon hint, "Use digits only"), saved on blur,
//      the context buttons; Genome (Organism, Name, Strain, Accession, Aliases, Source, the pattern table: Starts with / Label, ⋯
//      Use a regex / Remove, Regex and /…/, Add pattern, "Not a valid pattern · …" not saved, "Also used by ME49", "Open a
//      dataset to test", "Matches … of … genes in …" and row counts with a dataset, More options › Build name pattern);
//      Annotation release (Genome, Release, Date, Source, URL, Gene table, From GFF/GTF…);
//   3. built-ins read-only, Duplicate to edit ("ME49 (copy)", Mine, its patterns first in the guess), "Replaces the
//      built-in ME49", a rename shown on file tags, Delete with its usage ("used by 1 file … · their tags stay as plain
//      text", an organism "· and its 1 genome"), tags left as plain text;
//   4. Export ("Only my entries", sclab-genomes.json, "File links aren't exported"), Import (the preview, Keep mine |
//      Replace, "Imported 3 entries", "Can't read sclab-genomes.json · …");
//   5. From a GFF/GTF… (the muted line, the three blocks, an existing match selected, "New", "Added ME49 · ToxoDB 68");
//   6. "Add genome…" at the end of the Genomes… dialog (the genome form as a dialog, the new genome tagged) and Dataset
//      info's "Not in Genomes · Add genome…" (the written text kept, then linked by id);
//   7. the glossary terms;
//   8. a v1 document stored by an earlier version: read as v2 (organism with a strain → strain), stored as v2.
//
//   node scripts/test-genomes-ui.mjs
import { mkdtempSync } from 'node:fs';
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
const { render, dataset, runtime, steps, toasts, ui, openPending, files, filesPanel: fp, filesPage: fpg, datasets, datasetsPage: dp, dsInfo: di, genomeStore: gs, genomeForm, patternCounts, genomesPage: pg, datasetOrg, GENOMES_TEXT: T, mergeNewer, emptyDoc, glossaryEntry } = U;
const { Rail, GenomesPage, GenomeFormDialog, GenomesDialog, FilesPage, InfoDatasetTab } = U;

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
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const lastToast = () => toasts.msgs.at(-1)?.text;
const section = (name) => console.log(`ok ${name}`);
const page = () => html(GenomesPage);
const tick = () => new Promise((r) => setTimeout(r, 20));

await runtime.boot();
let axo = null;

// ================================================================ 1. rail, header, tree, Add ▾
{
  const h = html(Rail);
  const t = text(h);
  ok(t.indexOf('Files') < t.indexOf('Genomes') && t.indexOf('Genomes') < t.indexOf('Settings'), 'the rail: Genomes after Files');
  has(h, 'data-nav="genomes"', 'its button');
  ui.goto('genomes');
  eq(ui.section, 'genomes', 'the Genomes page');

  await pg.open();
  let p = page();
  has(p, '<h1>Genomes</h1>', 'the title');
  has(p, 'data-genomes-saved="">Saved in this browser<', 'the header line, no server');
  has(p, 'placeholder="Filter"', 'Filter');
  for (const c of ['All', 'Mine', 'Built-in']) has(p, `>${c}</button>`, `chip ${c}`);
  has(text(p), 'All · Mine · Built-in', 'chips joined by " · "');
  has(p, 'data-genomes-node="builtin:homo-sapiens"', 'built-ins always there');
  has(p, '<span class="nm">Homo sapiens</span> <span class="bi" data-genomes-builtin="">Built-in</span>', 'a muted "Built-in" tag');
  has(p, 'data-genomes-node="builtin:GRCh38"', 'organism › genome');
  pg.setChip('mine');
  p = page();
  has(text(p), 'No entries of your own · use Add or Import', 'Mine, empty');
  pg.setChip('all');
  pg.addOpen = true;
  p = page();
  has(p, 'data-genomes-add-menu', 'Add ▾ open');
  const menu = text(p.slice(p.indexOf('data-genomes-add-menu'), p.indexOf('</div>', p.indexOf('data-genomes-add-menu'))));
  for (const s of ['Organism', 'Genome', 'Annotation release', 'From a GFF/GTF…', 'Import…', 'Export…']) has(menu, s, `Add ▾: ${s}`);
  ok(menu.indexOf('From a GFF/GTF…') < menu.indexOf('Import…'), 'the divider between them');
  has(p, 'role="separator"', 'a divider');
  pg.addOpen = false;
  section('rail, header, tree, Add ▾');
}

// ================================================================ 2. forms
{
  // organism
  pg.startNew('organisms');
  let p = page();
  has(text(p), 'Name', 'Name');
  has(text(p), 'NCBI taxon ID', 'NCBI taxon ID');
  has(p, '>Look up ↗</a>', 'Look up ↗');
  has(p, 'target="_blank"', 'in a new tab');
  has(p, 'https://www.ncbi.nlm.nih.gov/taxonomy', 'NCBI Taxonomy');
  hasnt(text(p), 'Strain', 'no Strain: strains are entries of their own (format v2)');
  hasnt(text(p), 'Short label', 'no Short label');
  has(p, 'Without it, the CELLxGENE check flags this organism', 'the no-taxon hint');
  pg.draft.taxon = '58x';
  p = page();
  has(p, '>Use digits only<', '"Use digits only"');
  await pg.commit();
  eq(gs.user.organisms.length, 0, 'not saved while invalid');
  pg.draft.taxon = '5811';
  await pg.commit();
  eq(gs.user.organisms.length, 0, 'a new entry: not saved before it has a name');
  pg.draft.name = 'Toxoplasma gondii';
  await pg.commit();
  eq(gs.user.organisms.map((o) => [o.id, o.name, o.taxon_id]), [['organism:Toxoplasma-gondii', 'Toxoplasma gondii', '5811']], 'saved on blur, an id from the name');
  eq(pg.selected, 'organism:Toxoplasma-gondii', 'selected');
  ok(typeof gs.user.organisms[0].modified === 'number', 'stamped (the newer copy wins)');
  ok(JSON.parse(store.get('sclab.genomes.v2')).organisms.length === 1, 'kept in this browser');
  p = page();
  has(p, 'data-genomes-ctx="genome"', 'an organism: "Add genome"');
  has(p, '>Add genome</button>', '"Add genome"');
  has(p, 'data-genomes-delete', 'Mine: Delete');
  hasnt(p, 'data-genomes-duplicate', 'Mine: no Duplicate');
  hasnt(p, 'Without it, the CELLxGENE', 'with a taxon: no hint');
  const tree = pg.rows.map((r) => r.id);
  ok(tree.indexOf('organism:Toxoplasma-gondii') < tree.indexOf('builtin:homo-sapiens'), 'Mine first');

  // genome, from the context button
  pg.startNew('genomes', 'organism:Toxoplasma-gondii');
  pg.draft.name = 'RH88';
  pg.draft.addRow();
  p = page();
  for (const s of ['Organism', 'Name', 'Aliases', 'Source', 'Gene ID patterns', 'Starts with', 'Label', 'Add pattern', 'More options']) has(text(p), s, `genome form: ${s}`);
  for (const s of ['Ensembl', 'NCBI', 'VEuPathDB', 'UCSC', 'Custom']) has(p, `>${s}</option>`, `Source: ${s}`);
  has(p, 'Open a dataset to test', 'no dataset: "Open a dataset to test"');
  has(p, 'placeholder="TGME49_"', 'the prefix column');
  hasnt(p, '>Strain</th>', 'no Strain column (sclab patterns have none)');
  has(p, 'data-gf-prefix-hint="">Followed by a digit · use a regex for other IDs<', 'the Starts with hint: a digit after the prefix');
  pg.draft.rowMenu = 0;
  p = page();
  has(p, '>Use a regex</button>', 'the row ⋯: Use a regex');
  has(p, '>Remove</button>', 'the row ⋯: Remove');
  pg.draft.setRow(0, { text: 'TGRH88_' });
  pg.draft.aliasText = 'RH';
  pg.draft.addAlias();
  pg.draft.source = 'VEuPathDB';
  pg.draft.rowMenu = -1;
  await pg.commit();
  const rh = gs.user.genomes.find((g) => g.name === 'RH88');
  eq([rh.id, rh.organism, rh.aliases, rh.id_patterns, rh.source], ['genome:RH88', 'organism:Toxoplasma-gondii', ['RH'], [{ prefix: 'TGRH88_' }], 'VEuPathDB'], 'a genome saved: a prefix pattern as is');
  eq([rh.build_regex, pg.draft.build], ['^(?:RH88|RH)$', '^(?:RH88|RH)$'], 'no build pattern typed: one from the name and aliases, shown in More options');
  // regex mode, invalid regex: inline error, not saved
  pg.draft.toggleRegex(0);
  eq(pg.draft.rows[0], { mode: 'regex', text: '^TGRH88_', label: '' }, 'Use a regex: the prefix as a regex');
  p = page();
  has(p, '>Regex</th>', 'regex mode: the column reads "Regex"');
  has(p, 'value="/^TGRH88_/"', 'shown between slashes');
  pg.draft.setRow(0, { text: 'TGRH88_(' });
  p = page();
  ok(/Not a valid pattern · [^<]+</.test(p), '"Not a valid pattern · <detail>"');
  await pg.commit();
  eq(gs.user.genomes.find((g) => g.id === 'genome:RH88').id_patterns, [{ prefix: 'TGRH88_' }], 'not saved until fixed');
  pg.draft.setRow(0, { text: 'TGRH88_\\d+' });
  await pg.commit();
  eq(gs.user.genomes.find((g) => g.id === 'genome:RH88').id_patterns, [{ regex: 'TGRH88_\\d+' }], 'a regex saved without slashes');
  // a duplicate: amber, still saved
  pg.draft.addRow();
  pg.draft.setRow(1, { text: 'TGME49_', label: 'ME49 genes' });
  p = page();
  has(p, '>Also used by ME49<', '"Also used by ME49"');
  await pg.commit();
  eq(gs.user.genomes.find((g) => g.id === 'genome:RH88').id_patterns.length, 2, 'a duplicate still saves');
  pg.draft.removeRow(1);
  await pg.commit();
  // More options
  pg.draft.moreOpen = true;
  p = page();
  has(text(p), 'Build name pattern', 'More options › Build name pattern');
  has(p, 'Matches the genome name in 10x and GFF files', 'its hint');
  has(text(p), 'Species-wide IDs', 'More options › Species-wide IDs');
  has(p, 'Same IDs in every assembly · the guess names the organism, not the assembly', 'its hint');
  pg.draft.setBuild('^RH(88)?$');
  await pg.commit();
  eq(gs.user.genomes.find((g) => g.id === 'genome:RH88').build_regex, '^RH(88)?$', 'a typed build pattern saved');
  pg.draft.name = 'RH88';
  pg.draft.organismLevel = true;
  await pg.commit();
  eq([gs.user.genomes.find((g) => g.id === 'genome:RH88').build_regex, gs.user.genomes.find((g) => g.id === 'genome:RH88').organism_level], ['^RH(88)?$', true], 'kept; species-wide saved');
  pg.draft.organismLevel = false;
  await pg.commit();
  p = page();
  has(p, 'data-genomes-ctx="annotation"', 'a genome: "Add annotation release"');
  has(p, '>Add annotation release</button>', '"Add annotation release"');

  // annotation release
  pg.startNew('annotations', 'genome:RH88');
  p = page();
  for (const s of ['Genome', 'Release', 'Date', 'Source', 'URL', 'Gene table', 'From GFF/GTF…']) has(text(p), s, `annotation form: ${s}`);
  hasnt(text(p), 'Annotation file', 'no Annotation file field');
  pg.draft.release = 'ToxoDB 68';
  pg.draft.date = '2026-12-01';
  await pg.commit();
  eq(gs.user.annotations.map((a) => [a.id, a.genome, a.release, a.date]), [['annotation:ToxoDB-68', 'genome:RH88', 'ToxoDB 68', '2026-12-01']], 'a release saved');
  // From GFF/GTF…: Make gene table fills the field
  ok(text(page()).includes('From GFF/GTF…'), 'the gene table field keeps From GFF/GTF…');
  section('forms');
}

// ================================================================ 2b. live counts with a dataset
{
  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && dataset.summary, 'a dataset');
  const names = (await runtime.backend.call('var.table', { offset: 0, limit: dataset.summary.n_vars, columns: [] })).rows.map((r) => String(r[0]));
  const want = names.filter((g) => /^CD\d/.test(g)).length;
  ok(want > 0, 'synthetic genes with CD and a digit');
  pg.startNew('genomes', 'organism:Toxoplasma-gondii');
  pg.draft.name = 'Counted';
  pg.draft.addRow();
  pg.draft.setRow(0, { text: 'CD' });
  page();
  await until(() => patternCounts.get(pg.draft.patterns) && patternCounts.get([{ prefix: 'CD' }]), 'the counts');
  const p = page();
  has(p, `Matches ${want.toLocaleString('en-US')} of ${names.length.toLocaleString('en-US')} genes in ${dataset.summary.name}`, 'the test line');
  has(p, `data-gf-count="0">${want} ${want === 1 ? 'gene' : 'genes'}<`, 'the row count');
  await pg.commit();
  pg.select('');
  section('live counts');
}

// ================================================================ 3. built-ins, Duplicate, rename, Delete
{
  pg.select('builtin:ME49');
  let p = page();
  has(p, 'data-genomes-duplicate', 'a built-in: Duplicate to edit');
  has(p, '>Duplicate to edit</button>', '"Duplicate to edit"');
  hasnt(p, 'data-genomes-delete', "built-ins can't be deleted");
  has(p, 'readonly', 'read-only fields');
  has(p, 'value="TGME49_"', 'its pattern shown');
  has(p, 'name="genome-strain"', 'its strain');
  has(p, '>ME49</option>', 'by name');
  has(p, 'value="GCA_000006565.2"', 'its accession');
  await pg.duplicate();
  const copy = gs.user.genomes.find((g) => g.name === 'ME49 (copy)');
  eq([copy?.id, pg.selected], ['genome:ME49-copy', 'genome:ME49-copy'], 'the copy "ME49 (copy)", selected');
  eq(gs.reg.genomes.find((g) => g.id === 'genome:ME49-copy')?.source_kind, 'user', 'marked Mine');
  eq([copy.strain, copy.accession, copy.refseq_accession, 'strain_name' in copy], ['builtin:toxoplasma-gondii-me49', 'GCA_000006565.2', 'GCF_000006565.2', false], 'the copy keeps the strain and accessions, no derived keys');
  pg.draft.accession = 'GCA_1';
  has(page(), '>Use an assembly accession · GCA_000001405.15<', 'a malformed accession');
  await pg.commit();
  eq(gs.user.genomes.find((g) => g.id === 'genome:ME49-copy').accession, 'GCA_000006565.2', 'not saved');
  pg.draft.accession = 'GCA_000006565.2';
  pg.draft.setOrganism('builtin:homo-sapiens');
  eq(pg.draft.strain, '', "another organism: the strain goes");
  pg.select('genome:ME49-copy');
  p = page();
  has(p, 'data-genomes-delete', 'the copy: Delete');
  has(p, '>Also used by ME49<', 'its pattern: also used by ME49');
  // its patterns first in the guess
  const ids = Array.from({ length: 30 }, (_, i) => `TGME49_${200000 + i}`);
  const { guessGenes } = await import(pathToFileURL(join(root, 'src/lib/organisms.ts')).href);
  eq(guessGenes(ids, gs.reg)[0].genome_id, 'genome:ME49-copy', "the copy's patterns take priority");
  // "Replaces the built-in ME49"
  pg.draft.name = 'ME49';
  await pg.commit();
  has(page(), 'data-genomes-replaces="">Replaces the built-in ME49<', '"Replaces the built-in ME49"');

  // a file tagged with it; a rename shows there
  const f = (await files.call('files.add', { file: new Blob(['gene\nTGME49_1\n']), name: 'toxo_markers.csv', kind: 'markers' })).file;
  await fp.refresh();
  const it = fp.items.find((i) => i.name === 'toxo_markers.csv');
  await fp.setTags(it, ['genome:ME49-copy']);
  await fpg.refresh();
  has(html(FilesPage), '>ME49<', 'the tag shows the name');
  pg.draft.name = 'ME49 lab';
  await pg.commit();
  await tick();
  has(html(FilesPage), '>ME49 lab<', 'a rename shows everywhere at once');
  eq(files.list.find((x) => x.sha256 === f.sha256).organisms, ['genome:ME49-copy'], 'the file keeps the id');

  // Delete: its usage
  pg.askDelete();
  eq(pg.confirm.text, 'Delete ME49 lab? · used by 1 file · their tags stay as plain text', 'the confirm names the usage');
  p = page();
  has(p, 'data-genomes-confirm', 'the confirm');
  has(text(p), 'Cancel Delete', 'Cancel / Delete');
  await pg.doDelete();
  eq(gs.user.genomes.some((g) => g.id === 'genome:ME49-copy'), false, 'deleted');
  ok(gs.user.deleted['genome:ME49-copy'] > 0, 'a tombstone (so the server copy goes too)');
  eq(lastToast(), 'Deleted ME49 lab', 'the toast');
  await until(() => files.list.find((x) => x.sha256 === f.sha256).organisms?.[0] === 'ME49 lab', 'the tag as plain text');
  await fp.refresh();
  const it2 = fp.items.find((i) => i.name === 'toxo_markers.csv');
  eq([it2.tags, fpg.items.find((x) => x.it.key === it2.key).organisms], [['ME49 lab'], []], 'plain text, no organism grouping');
  // an organism: "· and its N genomes"
  pg.select('organism:Toxoplasma-gondii');
  pg.askDelete();
  eq(pg.confirm.text, 'Delete Toxoplasma gondii? · and its 2 genomes', 'an organism adds its genomes');
  pg.confirm = null;
  section('built-ins, Duplicate, rename, Delete');
}

// ================================================================ 4. Export, Import
{
  pg.exportOpen = true;
  let p = page();
  has(p, 'data-genomes-export', 'the Export dialog');
  has(p, 'checked', '"Only my entries" checked');
  has(text(p), 'Only my entries', '"Only my entries"');
  has(text(p), 'sclab-genomes.json', 'the file name');
  has(text(p), "File links aren't exported", 'the note');
  pg.doExport();
  eq(saved.at(-1), 'sclab-genomes.json', 'saved as sclab-genomes.json');
  const exported = JSON.parse(await savedBlob.text());
  eq([exported.version, exported.organisms.length, exported.genomes.map((g) => g.id).sort(), 'table' in (exported.annotations[0] ?? {})], [2, 1, ['genome:Counted', 'genome:RH88'], false], 'only mine, no file links');

  const file = new File(
    [
      JSON.stringify({
        version: 1,
        organisms: [{ id: 'organism:Toxoplasma-gondii', name: 'T. gondii (shared)', taxon_id: 5811 }, { id: 'organism:Pfal', name: 'Plasmodium falciparum lab', taxon_id: 5833 }],
        genomes: [{ id: 'genome:Pf', name: 'Pf lab', organism: 'organism:Pfal', id_patterns: [{ prefix: 'PFL_' }] }],
        annotations: [{ id: 'annotation:PlasmoDB-68', genome: 'genome:Pf', release: 'PlasmoDB 68' }],
      }),
    ],
    'sclab-genomes.json',
  );
  await pg.pickImport(file);
  p = page();
  has(p, 'data-genomes-import', 'the Import preview');
  has(text(p), '2 organisms, 1 genome, 1 release', 'the counts');
  has(text(p), 'Toxoplasma gondii Keep mine | Replace', 'a conflict: Keep mine | Replace');
  has(p, 'role="radio" aria-checked="true">Keep mine<', 'default Keep mine');
  has(p, '>Import</button>', 'Import');
  await pg.doImport();
  eq(lastToast(), 'Imported 3 entries', '"Imported 3 entries"');
  eq(gs.user.organisms.find((o) => o.id === 'organism:Toxoplasma-gondii').name, 'Toxoplasma gondii', 'mine kept');
  await pg.pickImport(new File(['{"version": 1, "organisms": [{"id": "organism:Toxoplasma-gondii", "name": "Replaced", "taxon_id": 5811}]}'], 'sclab-genomes.json'));
  pg.setReplace('organism:Toxoplasma-gondii', true);
  await pg.doImport();
  eq([lastToast(), gs.user.organisms.find((o) => o.id === 'organism:Toxoplasma-gondii').name], ['Imported 1 entry', 'Replaced'], 'Replace');
  await pg.pickImport(new File(['{nope'], 'sclab-genomes.json'));
  ok(/^Can't read sclab-genomes\.json · .+/.test(lastToast()), `"Can't read sclab-genomes.json · <detail>" (${lastToast()})`);
  await pg.pickImport(new File(['{"version": 7}'], 'sclab-genomes.json'));
  eq(lastToast(), "Can't read sclab-genomes.json · Not a genomes file · version 7", 'a wrong version');
  eq(pg.importing, null, 'no preview after an error');
  section('Export, Import');
}

// ================================================================ 5. From a GFF/GTF…
{
  const gff = ['##gff-version 3', '##species https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=5811', ...Array.from({ length: 5 }, (_, i) => `chr1\tVEuPathDB\tprotein_coding_gene\t1\t9\t.\t+\t.\tID=TGME49_${200010 + i};Name=g`)].join('\n');
  await pg.pickGff(new File([gff], 'ToxoDB-68_TgondiiME49.gff'));
  let p = page();
  has(p, 'data-genomes-gff', 'the dialog');
  has(p, 'data-genomes-gff-line="">Read from the file: taxon 5811 · build ME49 · IDs start with TGME49_<', 'the muted line on top');
  for (const b of ['organism', 'genome', 'annotation']) has(p, `data-gff-block="${b}"`, `block ${b}`);
  eq([...p.matchAll(/<legend[^>]*>([^<]+)<\/legend>/g)].map((m) => m[1]), ['Organism', 'Genome', 'Annotation release'], 'three blocks, in order');
  eq([pg.gff.org, pg.gff.genome, pg.gff.release, pg.gff.releaseName], ['builtin:toxoplasma-gondii', 'builtin:ME49', 'new', 'ToxoDB 68'], 'existing matches selected, the release "New"');
  has(p, '>New</option>', '"New"');
  has(text(p), 'Cancel Add', 'Cancel / Add');
  await pg.addGff();
  eq(lastToast(), 'Added ME49 · ToxoDB 68', '"Added ME49 · ToxoDB 68"');
  eq(gs.user.annotations.find((a) => a.release === 'ToxoDB 68' && a.genome === 'builtin:ME49')?.id, 'annotation:ToxoDB-68-2', 'the release under the built-in ME49');
  // an unknown organism: all "New", prefilled
  const gtf = ['#!genome-build Axo2', '#!organism Ambystoma mexicanum', 'c\tensembl\tgene\t1\t9\t.\t+\t.\tgene_id "AMEX60_000001";'].join('\n');
  await pg.pickGff(new File([gtf], 'axo.gtf'));
  eq([pg.gff.org, pg.gff.orgName, pg.gff.genome, pg.gff.genomeName, pg.gff.prefix], ['new', 'Ambystoma mexicanum', 'new', 'Axo2', 'AMEX60_'], 'all New, prefilled from the file');
  await pg.addGff();
  eq(lastToast(), 'Added Axo2', 'the toast without a release');
  axo = gs.reg.genomes.find((g) => g.name === 'Axo2');
  eq([axo.organism_name, axo.id_patterns], ['Ambystoma mexicanum', [{ prefix: 'AMEX60_', label: 'AMEX60_' }]], 'organism and genome added, its prefix');
  section('From a GFF/GTF…');
}

// ================================================================ 6. Add genome… in the pickers, Dataset info
{
  // the Genomes… dialog (file tags)
  const it = fp.items.find((i) => i.name === 'toxo_markers.csv');
  fpg.editGenomes(fpg.items.find((p) => p.it.key === it.key));
  const d = fpg.orgDialog;
  let h = html(GenomesDialog, { d });
  has(h, '>Add genome…</button>', 'the pickers end with "Add genome…"');
  ok(h.lastIndexOf('<button type="button" class="pre"') < h.indexOf('>Add genome…<'), 'at the end');
  has(h, '>Axo2<', "the user's genomes in the picker");
  d.text = 'Newt1';
  d.addGenome();
  ok(genomeForm.draft, 'the genome form as a dialog');
  eq(genomeForm.draft.name, 'Newt1', 'prefilled with what was typed');
  h = html(GenomeFormDialog, { d: genomeForm.draft });
  has(h, 'data-genome-form-dialog', 'the dialog');
  has(text(h), 'Gene ID patterns', 'the genome form');
  has(text(h), 'Cancel Add', 'Cancel / Add');
  genomeForm.draft.organism = axo.organism;
  await genomeForm.add();
  eq(genomeForm.draft, null, 'closed');
  const newt = gs.reg.genomes.find((g) => g.name === 'Newt1');
  ok(d.has(newt.id), 'the new genome tagged');
  await d.save();
  await until(() => files.list.find((x) => x.name === 'toxo_markers.csv').organisms?.includes('genome:Newt1'), 'saved by id');

  // Dataset info: "Not in Genomes · Add genome…"
  await di.ensure();
  di.type('assembly', 'Salamander9');
  await di.commit('assembly');
  await until(() => !steps.busy && !di.saving, 'the save');
  await tick();
  let t = html(InfoDatasetTab);
  has(text(t), 'Not in Genomes · Add genome…', 'a genome not in Genomes: the hint');
  eq(di.stored('assembly'), 'Salamander9', 'the written value kept');
  has(t, '<datalist id="info-genomes">', 'the genome field offers the registry');
  genomeForm.open(di.stored('assembly'), (id) => void di.linkGenome(id), axo.organism);
  await genomeForm.add();
  await until(() => !steps.busy && !di.saving && !di.notInGenomes, 'linked');
  await tick();
  const g0 = di.info.genome[0] ?? di.info.genome;
  eq([g0.assembly, g0.id], ['Salamander9', 'genome:Salamander9'], 'linked by id (the persisted link)');
  hasnt(text(html(InfoDatasetTab)), 'Not in Genomes', 'no hint once in Genomes');
  // typing a registry genome's name links it
  di.type('assembly', 'GRCh38');
  await di.commit('assembly');
  await until(() => !steps.busy && !di.saving, 'the save');
  await tick();
  eq([(di.info.genome[0] ?? di.info.genome).id, dp.genomes(datasets.current).tags], ['builtin:GRCh38', ['builtin:GRCh38']], 'a registry name picked: its id');
  section('Add genome… in the pickers, Dataset info');
}

// ================================================================ 8. a stored v1 document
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
  eq([gs.user.version, gs.user.organisms, gs.user.strains.map((s) => [s.id, s.name, s.organism])], [2, [], [['organism:RH', 'RH', 'builtin:toxoplasma-gondii']]], 'v1: the organism with a strain is a strain of the built-in species');
  eq([gs.reg.errors, gs.reg.genomes.find((g) => g.id === 'genome:RHv1')?.strain_name], [[], 'RH'], 'its genome follows');
  pg.select('genome:RHv1');
  has(page(), '<span class="st" data-genomes-strain="">RH</span>', 'the tree shows the strain');
  pg.draft.source = 'Custom';
  await pg.commit();
  const now = JSON.parse(store.get('sclab.genomes.v2'));
  eq([now.version, now.strains.length, now.genomes[0].strain, now.genomes[0].source], [2, 1, 'organism:RH', 'Custom'], 'stored as v2');
  eq(JSON.parse(store.get('sclab.genomes.v1')).version, 1, "the v1 document is left as it was");
  // deleting the organism takes the user's strains under it
  pg.startNew('organisms');
  pg.draft.name = 'Gone';
  await pg.commit();
  const gone = gs.user.organisms[0].id;
  await gs.put('strains', { id: 'strain:G1', name: 'G1', organism: gone });
  pg.select(gone);
  pg.askDelete();
  await pg.doDelete();
  eq([gs.user.strains.map((s) => s.id), gs.reg.errors], [['organism:RH'], []], 'an organism goes with its strains');
  pg.select('');
  store.clear();
  for (const [k, v] of kept) store.set(k, v);
  gs.reload();
  section('a stored v1 document');
}

// ================================================================ 1b. the server copy
{
  let server = { ...emptyDoc(), genomes: [{ id: 'genome:Srv', name: 'Server one', organism: 'builtin:homo-sapiens', modified: Date.now() + 1e6 }] };
  const writes = [];
  gs.serverOverride = {
    load: async () => server,
    save: async (doc) => {
      writes.push(doc);
      server = mergeNewer(server, doc);
      return server;
    },
  };
  await gs.sync(true);
  has(page(), 'data-genomes-saved="">Saved in this browser and on the server<', 'with a kernel: "… and on the server"');
  ok(gs.reg.genomes.some((g) => g.id === 'genome:Srv'), "the server's entry here");
  ok(server.genomes.some((g) => g.id === 'genome:RH88'), "this browser's entries there");
  // per entry the newer copy wins
  server = { ...server, genomes: server.genomes.map((g) => (g.id === 'genome:RH88' ? { ...g, name: 'RH88 (server)', modified: Date.now() + 2e6 } : g)) };
  await gs.sync(true);
  eq(gs.user.genomes.find((g) => g.id === 'genome:RH88').name, 'RH88 (server)', "the server's newer copy wins");
  pg.select('genome:RH88');
  pg.draft.name = 'RH88';
  await pg.commit();
  await tick();
  eq(server.genomes.find((g) => g.id === 'genome:RH88').name, 'RH88', 'an edit here goes to the server');
  gs.serverOverride = null;
  await gs.sync();
  has(page(), 'Saved in this browser<', 'no server again');
  section('the server copy');
}

// ================================================================ 7. glossary
{
  eq(glossaryEntry('taxon ID').meaning, "The species' number in NCBI Taxonomy, such as 9606 for human", 'taxon ID');
  eq(glossaryEntry('assembly').meaning, 'A genome sequence version, such as GRCh38', 'assembly');
  eq(glossaryEntry('strain').meaning, 'A genetic variant within a species, such as ME49', 'strain');
  eq(glossaryEntry('gene ID pattern').meaning, "How a genome's gene IDs start · used to guess the genome", 'gene ID pattern');
  void datasetOrg;
  void T;
  section('glossary');
}

console.log(`test-genomes-ui: ${n} checks passed`);
process.exit(0);
