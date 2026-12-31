// The Genomes genes view (specs genomes-gene-table.md) with the mock backend and synthetic data only (the mock switches'
// seed, state/genesViewMock.ts), rendered to HTML (SSR) between store calls:
//   1. the reference page: every set row opens its view (a click, Enter, Space), the pen opens Edit; the component's
//      Genes count is a link;
//   2. a set's genes view: ← back, title, Edit, the muted line; columns (Status only when a row needs it); the count
//      line; the three-state sort; the search (Find genes' rules, highlights, Unclosed quote); the selection (a row,
//      Shift range, All · None, "3 selected"); Copy N gene IDs and the ⋯ menu's copies (clipboard stub), which rows they
//      take; Download CSV (csv-safety: a cell starting with "="), file names; the toasts, the clipboard error and the
//      download error;
//   3. a rule set (Mitochondrial on GRCh38): three columns, the file name;
//   4. GO: the terms table, its search, a term's genes view and back, Copy term IDs, both downloads;
//   5. the component's Genes;
//   6. with an alias table: Renamed (mark, Current ID), Ambiguous, Unknown, the tooltips, Copy current IDs;
//   7. Edit from the view (Save keeps the view, Delete leaves it), Escape's order;
//   8. the gene table's states: missing (Load gene table), can't read, reading; No genes, No match;
//   9. the pure rules: natural sort, blanks last, nextSort's cycle, slugs;
//  10. the check rows and the focus moves (UX check of 04a8db3): a Shift+click on a cell is a range whatever text got
//      selected, the checkbox column 32 px, the sticky header cells opaque, the row's focus ring, the title as wide as
//      its text, the focus back to ⋯ after a menu action or Escape, and to the title after Save from Edit.
//
//   node scripts/test-genomes-gene-table-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'genes-view-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/genomes-gene-table-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const saved = [];
let savedBlob = null;
let saveFails = false;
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
globalThis.URL.createObjectURL = (b) => {
  if (saveFails) throw new Error('QuotaExceededError: no room');
  savedBlob = b;
  return 'blob:x';
};
globalThis.URL.revokeObjectURL = () => {};
if (!globalThis.crypto) globalThis.crypto = webcrypto;
globalThis.addEventListener ??= () => {};
// the clipboard stub: what was written, or a refusal
let clip = null;
let clipBlocked = false;
const clipboard = {
  writeText: async (t) => {
    if (clipBlocked) throw new Error('NotAllowedError');
    clip = t;
  },
};
if (!globalThis.navigator) globalThis.navigator = {};
Object.defineProperty(globalThis.navigator, 'clipboard', { value: clipboard, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, toasts, genomesPage: pg, library: lib, GenesView, TermsView, geneAliases, seedGenesView, rules: R, GenomesPage, rowToggles } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const until = async (cond, what, ms = 20000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))}`);
};
const html = (C, props = {}) =>
  render(C, { props })
    .body.replace(/ class="svelte-[a-z0-9]+"/g, '')
    .replace(/ svelte-[a-z0-9]+/g, '')
    .replace(/class="svelte-[a-z0-9]+ /g, 'class="')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\u00a0/g, ' ');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const nb = (s) => String(s).replace(/\u00a0/g, ' ');
const lastToast = () => nb(toasts.msgs.at(-1)?.text);
const section = (name) => console.log(`ok ${name}`);
const page = () => html(GenomesPage);
const headers = (h) => [...h.matchAll(/role="columnheader"[^>]*>(?:<button[^>]*>)?(?:<span class="hlabel">)?([^<]*)</g)].map((m) => m[1]);
const count = (h) => text(/data-gv-count[^>]*>([\s\S]*?)<\/span>\s*<span class="(?:selpart|copyrow)/.exec(h)?.[1] ?? '').trim();
const readBlob = async () => (savedBlob ? await savedBlob.text() : '');
const src = (f) => readFileSync(join(root, f), 'utf8');

await runtime.boot();

const MARKERS = 'gene_set:mock-Bradyzoite-markers';
const MITO = 'gene_set:mock-Mitochondrial';
const BP = 'go:BP:mock.gaf';
/** a set's genes view, rendered in section 7 (for section 10) */
let viewPage = '';
const toxoTable = () => Object.keys(lib.indexes).find((p) => p.endsWith('/ME49_genes.tsv'));

// ================================================================ 1. the reference page: rows and the Genes link
{
  await seedGenesView({ genes: 'set', unknown: 3, aliases: false, table: 'ok' });
  await until(() => toxoTable() && lib.indexes[toxoTable()], 'the gene table read');
  ok(pg.level instanceof GenesView, 'genes=set opens the view');
  pg.levelBack();
  eq(pg.level, null, '← back: the reference page');
  pg.tab = 'enrichment';
  let p = page();
  has(p, 'data-reference-page', 'the reference page');
  ok(new RegExp(`class="tr click" data-sc="row" tabindex="0" aria-label="Bradyzoite markers" data-set="${MARKERS}"`).test(p), 'a custom set row: .tr.click, a tab stop');
  ok(new RegExp(`class="tr click" data-sc="row" tabindex="0" aria-label="GO · biological process" data-set="${BP}"`).test(p), 'a GO collection row: clickable too');
  has(p, `aria-label="Edit Bradyzoite markers" title="Edit Bradyzoite markers" data-set-edit="${MARKERS}"`, 'the pen stays on a custom row');
  hasnt(p, `data-set-edit="${BP}"`, 'no pen on a GO row');
  const pageSrc = src('src/lib/ui/genomes/GenomesPage.svelte');
  eq((pageSrc.match(/onclick=\{\(\) => pg\.openSet\(s\.id\)\} onkeydown=\{\(e\) => setKey\(e, s\.id\)\}/g) ?? []).length, 2, 'every set row: a click and Enter / Space open the view');
  ok(/data-set-edit=\{s\.id\} onclick=\{\(e\) => \(e\.stopPropagation\(\), pg\.editSet\(s\.id\)\)\}/.test(pageSrc), 'the pen opens Edit (not the view)');
  has(p, 'aria-label="Show 8,322 genes of ME49" data-ref-genes-link="builtin:ME49"', 'the Genes count: a link with its name');
  has(p, '>8,322</button>', 'the count as the link text');
  // the pen: Edit over the reference page
  pg.editSet(MARKERS);
  has(page(), 'data-gene-set-dialog', 'the pen opens Edit gene set');
  pg.gs = null;
  // a click, Enter or Space opens the view
  pg.openSet(MARKERS);
  p = page();
  has(p, `data-genes-view="set:${MARKERS}"`, 'the genes view');
  hasnt(p, 'data-reference-page', 'in the place of the reference page');
  section('the reference page: rows and the Genes link');
}

// ================================================================ 2. a set's genes view
let v;
{
  v = pg.level;
  let p = page();
  has(p, 'data-gv-back="">← Toxoplasma ME49<', '← <reference>');
  has(p, 'tabindex="-1" title="Bradyzoite markers"', 'the title: plain text, its tooltip, focus target');
  has(p, 'data-gv-edit="">Edit<', 'Edit: a custom set');
  has(p, 'data-gv-line="">Enrichment · Toxoplasma gondii · ME49 · List<', 'the muted line');
  eq(headers(p), ['', 'ID', 'Name', 'Description', 'Status'], 'columns: the checkbox, ID, Name, Description, Status (3 unknown)');
  eq(count(p), '120 genes · 3 unknown', 'the count line with its tail');
  has(p, 'class="tail warn" data-gv-tail="unknown"', 'unknown in amber');
  has(p, 'placeholder="Search genes"', 'Search genes');
  has(text(p), 'words · all must match', "the ? is Find genes' rules");
  has(p, 'data-gv-copy="">Copy 120 gene IDs<', 'Copy 120 gene IDs');
  has(p, 'aria-label="Copy actions" title="Copy actions"', '⋯ Copy actions');
  hasnt(p, 'data-gv-selected', 'nothing selected on opening');
  has(p, 'aria-label="Select all Genes"', 'All · None (label Genes)');
  // the edit from the view
  pg.editSet(v.set.id);
  p = page();
  ok(p.includes('data-gene-set-dialog') && p.includes('data-genes-view'), "the view's Edit: the dialog over the view");
  pg.gs = null;
  ok(/data-gv-edit onclick=\{\(\) => gv\.set && pg\.editSet\(gv\.set\.id\)\}/.test(src('src/lib/ui/genomes/GenesView.svelte')), "the view's Edit button opens it");

  // the table: an unknown row as written, its status word, the ID tooltip; the checkbox's name
  const unk = v.rows.findIndex((r) => r.status === 'unknown');
  eq([v.rows[unk].id, v.rows[unk].name], ['TGME49_999991', ''], 'an entry not in the table: as written');
  // sort: Status ascending brings the unknown rows up
  v.sortBy('status');
  eq(v.sort, { column: 'status', desc: false }, 'a header click: ascending');
  eq(v.shown.slice(0, 3).map((i) => v.rows[i].status), ['unknown', 'unknown', 'unknown'], 'Status ascending: Unknown first');
  p = page();
  has(p, 'aria-sort="ascending"', 'aria-sort');
  has(p, 'aria-label="TGME49_999991, unknown"', "the checkbox's name ends with the status");
  has(p, 'title="TGME49_999991\nUnknown ID · not in ToxoDB 68"', "the ID cell's tooltip: the status line");
  has(p, 'class="cell warn"', 'Unknown in amber');
  v.sortBy('status');
  eq(v.sort, { column: 'status', desc: true }, 'again: descending');
  eq(v.shown.slice(-3).map((i) => v.rows[i].status), ['', '', ''], 'blanks last both ways');
  v.sortBy('status');
  eq([v.sort, v.shown.slice(0, 5)], [null, [0, 1, 2, 3, 4]], "the third: the set's own order (the arrow goes)");
  hasnt(page(), 'aria-sort="descending"', 'no arrow');
  v.sortBy('name');
  const names = v.shown.map((i) => v.rows[i].name);
  const firstBlank = names.indexOf('');
  ok(firstBlank > 0 && names.slice(firstBlank).every((x) => !x), 'Name ascending: blanks last');
  v.sortBy('name');
  v.sortBy('name');

  // search: Find genes' plain rules, highlights, the count
  v.search.set('SAG');
  v.search.run();
  const k = v.shown.length;
  ok(k > 0 && k < 120 && v.shown.every((i) => /sag/i.test(`${v.rows[i].id} ${v.rows[i].name} ${v.rows[i].desc}`)), `the search leaves ${k} rows`);
  p = page();
  eq(count(p), `${k} of 120 genes · 3 unknown`, 'the count line: k of 120 genes; the tail counts the whole set');
  has(p, '<mark>SAG</mark>', 'matched text marked');
  has(p, `data-gv-copy="">Copy ${k} gene IDs<`, 'Copy takes the search');
  v.search.set('surface -SAG1');
  v.search.run();
  ok(v.shown.every((i) => !/sag1(?!\d)/i.test(v.rows[i].name)), '-word excludes');
  v.search.set('"bradyzoite');
  v.search.run();
  eq(count(page()), 'Unclosed quote', 'Unclosed quote');
  v.search.set('nothing-like-this');
  v.search.run();
  p = page();
  eq(count(p), '0 of 120 genes · 3 unknown', '0 of 120 genes');
  has(p, '>No match<', 'No match under the header');
  ok(/disabled=""[^>]*data-gv-copy="">Copy gene IDs</.test(p), 'Copy gene IDs, off');
  ok(/aria-expanded="false" disabled=""[^>]*data-gv-menu/.test(p), 'the menu off too');
  v.search.set('');
  v.search.run();

  // selection
  const sh = v.shown;
  v.toggle(sh[0]);
  v.toggle(sh[2], true);
  eq(v.picked, [sh[0], sh[1], sh[2]], 'Shift+click: from the last toggled row to this one');
  p = page();
  has(p, 'data-gv-selected="">3 selected<', '3 selected');
  has(p, 'data-gv-copy="">Copy 3 gene IDs<', 'Copy 3 gene IDs');
  v.menu = true;
  p = page();
  has(p, 'data-gv-scope="">Selected · 3<', 'the menu head: Selected · 3');
  eq([...p.matchAll(/role="menuitem"[^>]*>([^<]+)</g)].map((m) => m[1]), ['Copy names', 'Copy table', 'Download CSV · 3 rows'], 'the menu (no Current ID column: no Copy current IDs)');
  ok(/data-gv-copy-names[\s\S]*?role="separator"[\s\S]*?data-gv-copy-table[\s\S]*?role="separator"[\s\S]*?data-gv-download/.test(p), 'a divider before Copy table, and before Download');
  // the copies, the selected rows
  await v.copyIds();
  eq([clip, lastToast(), v.menu], [[sh[0], sh[1], sh[2]].map((i) => v.rows[i].id).join('\n'), 'Copied 3 gene IDs', false], 'Copy gene IDs: the selected rows, one per line, no trailing break; the menu closes');
  v.clearSelection();
  v.toggle(sh[1]);
  await v.copyIds();
  eq(lastToast(), 'Copied 1 gene ID', 'Copied 1 gene ID');
  v.setAll(true);
  eq(v.picked.length, 120, 'All: every shown row');
  v.setAll(false);
  eq(v.picked.length, 0, 'None');
  // a selected row the search hides: kept, not counted, not copied
  v.toggle(unk);
  v.search.set('SAG');
  v.search.run();
  ok(v.selected.has(unk) && !v.picked.length, 'a hidden row keeps its state, uncounted');
  hasnt(page(), 'data-gv-selected', 'no "selected" count');
  await v.copyIds();
  eq([clip.split('\n').length, lastToast()], [k, `Copied ${k} gene IDs`], 'no selection shown: the rows the search leaves');
  v.menu = true;
  has(page(), `data-gv-scope="">Shown · ${k}<`, 'the menu head: Shown · k');
  v.menu = false;
  v.search.set('');
  v.search.run();
  eq(v.picked, [unk], 'shown again: it counts again');
  v.clearSelection();
  v.menu = true;
  has(page(), 'data-gv-scope="">All 120 rows<', 'the menu head: All 120 rows');
  await v.copyNames();
  const withName = v.rows.filter((r) => r.name);
  eq([clip, lastToast()], [withName.map((r) => r.name).join('\n'), `Copied ${withName.length} names · ${120 - withName.length} genes have no name`], 'Copy names: rows without a name left out, the tail');
  await v.copyTable();
  const tsvLines = clip.split('\n');
  eq([tsvLines[0], tsvLines.length, lastToast()], ['gene_id\tsymbol\tgene_id_status\tdescription', 121, 'Copied 120 rows'], 'Copy table: TSV, the shown columns with their file names, one header row');
  ok(tsvLines.some((l) => l.startsWith('TGME49_999991\t\tUnknown\t')) && tsvLines.some((l) => /\tSame\t/.test(l)), 'the status word in every row (Same, Unknown)');
  // downloads
  saved.length = 0;
  eq(v.download(), true, 'Download CSV');
  const csv = await readBlob();
  eq([saved.at(-1), lastToast()], ['Toxoplasma-ME49_Bradyzoite-markers_genes.csv', 'Downloaded Toxoplasma-ME49_Bradyzoite-markers_genes.csv'], 'the file name, slugged; the toast');
  eq([csv.split('\n')[0], csv.trim().split('\n').length], ['gene_id,symbol,gene_id_status,description', 121], 'CSV: the same columns as Copy table, a header row');
  // the clipboard refused, the download failing
  clipBlocked = true;
  await v.copyIds();
  eq(lastToast(), "Can't copy · clipboard blocked", 'the clipboard blocked');
  clipBlocked = false;
  saveFails = true;
  eq(v.download(), false, 'a failing download');
  eq(lastToast(), "Can't download Toxoplasma-ME49_Bradyzoite-markers_genes.csv · QuotaExceededError: no room", "Can't download <file> · <detail>");
  saveFails = false;
  section("a set's genes view: columns, sort, search, selection, copy, download, toasts");
}

// ================================================================ 2b. csv-safety in copies and the download
{
  const id = 'gene_set:formula';
  const bad = '=HYPERLINK("http://example.invalid/x","y")';
  const err = await lib.putSet({ id, name: 'Formula: test', kind: 'enrichment', component: 'builtin:ME49', genes: [bad, 'TGME49_200010'], source: { kind: 'custom' } }, [bad, 'TGME49_200010']);
  eq(err, '', 'a set with a formula-like entry');
  pg.openSet(id);
  const f = pg.level;
  await f.copyIds();
  eq(clip.split('\n')[0], `'${bad}`, "Copy gene IDs: the ' prefix (lineList)");
  await f.copyTable();
  eq(clip.split('\n')[1].split('\t')[0], `'${bad}`, 'Copy table: tsvCell');
  f.download();
  const csv = await readBlob();
  eq(csv.split('\n')[1].split(',')[0], `"'=HYPERLINK(""http://example.invalid/x""`, "Download CSV: the ' prefix before CSV quoting (tableCsv's rule)");
  eq(saved.at(-1), 'Toxoplasma-ME49_Formula-test_genes.csv', 'the name slugged (":" and spaces become "-")');
  await lib.removeSet(id);
  pg.dropGone();
  eq(pg.level, null, 'the set removed elsewhere: back to the reference page');
  section('csv-safety in copies and the download');
}

// ================================================================ 3. a rule set on a human reference
{
  pg.openRef('reference:mock-GRCh38');
  pg.openSet(MITO);
  const m = pg.level;
  await until(() => m.tableState === 'ready', 'the human table read');
  const p = page();
  has(p, 'data-gv-back="">← GRCh38<', '← GRCh38');
  has(p, 'data-gv-line="">QC · Homo sapiens · GRCh38 · Names start with MT-<', 'the muted line: the rule');
  eq(headers(p), ['', 'ID', 'Name', 'Description'], 'all genes in the table: three columns, no Status');
  eq(count(p), '13 genes', 'no tail');
  m.download();
  eq(saved.at(-1), 'GRCh38_Mitochondrial_genes.csv', 'GRCh38_Mitochondrial_genes.csv');
  section('a rule set');
}

// ================================================================ 4. GO: terms, a term's genes
{
  pg.openRef('reference:mock-Toxoplasma-ME49');
  pg.tab = 'enrichment';
  pg.openSet(BP);
  const t = pg.level;
  ok(t instanceof TermsView, 'a collection row opens its terms');
  let p = page();
  has(p, `data-terms-view="${BP}"`, 'the terms table');
  has(p, 'data-gv-back="">← Toxoplasma ME49<', '← <reference>');
  has(p, 'data-gv-line="">Toxoplasma gondii · ME49 · GAF · ToxoDB 68 · terms from 2026-11-01<', 'the muted line (collectionRule)');
  eq(headers(p), ['Term', 'ID', 'Genes'], 'Term, ID, Genes; no checkboxes');
  hasnt(p, 'type="checkbox"', 'no row selection');
  hasnt(p, 'data-gv-edit', 'no Edit');
  eq(count(p), '1,204 terms', '1,204 terms');
  has(p, 'placeholder="Filter terms"', 'Filter terms');
  has(p, 'data-gv-copy="">Copy 1,204 term IDs<', 'Copy 1,204 term IDs');
  ok(/role="columnheader" aria-sort="ascending"[^>]*>(?:<button[^>]*>)?<span class="hlabel">Term</.test(p), 'default: Term A to Z');
  const names = t.shown.map((i) => t.terms[i].name);
  ok(names.every((x, i) => !i || x.localeCompare(names[i - 1], 'en', { numeric: true, sensitivity: 'base' }) >= 0), 'sorted by name');
  t.sortBy('genes');
  eq(t.sort, { column: 'genes', desc: true }, 'Genes sorts high to low first');
  ok(t.terms[t.shown[0]].genes.length >= t.terms[t.shown.at(-1)].genes.length, 'high to low');
  t.sortBy('genes');
  t.sortBy('genes');
  eq(t.sort, null, 'the third: back to Term A to Z');
  t.sortBy('term');
  eq(t.sort, { column: 'term', desc: true }, 'Term: Z to A next (A to Z is the default)');
  t.sortBy('term');
  eq(t.sort, null, 'then A to Z again');
  ok(new RegExp(`<button type="button" data-sc="row" role="row"[^>]*data-row="${t.terms[t.shown[0]].id}"`).test(page()), 'a term row is a button (DataGrid entity row)');
  t.search.set('apoptotic');
  t.search.run();
  const k = t.shown.length;
  p = page();
  eq(count(p), `${k} of 1,204 terms`, 'k of 1,204 terms');
  has(p, '<mark>apoptotic</mark>', 'highlights');
  t.menu = true;
  p = page();
  eq([...p.matchAll(/role="menuitem"[^>]*>([^<]+)</g)].map((m) => m[1]), ['Copy names', 'Copy table', `Download CSV · ${k} terms`, `Download term × gene · ${k} terms`], "the terms' menu, both downloads");
  has(p, `data-gv-scope="">Shown · ${k}<`, 'Shown · k');
  await t.copyIds();
  eq([clip.split('\n').length, lastToast()], [k, `Copied ${k} term IDs`], 'Copy term IDs: the shown terms');
  await t.copyTable();
  eq([clip.split('\n')[0], lastToast()], ['term_id\tterm\tn_genes', `Copied ${k} rows`], 'Copy table: term_id, term, n_genes');
  t.download();
  let csv = await readBlob();
  eq([saved.at(-1), csv.split('\n')[0], csv.trim().split('\n').length, lastToast()], ['Toxoplasma-ME49_GO-biological-process_terms.csv', 'term_id,term,n_genes', k + 1, 'Downloaded Toxoplasma-ME49_GO-biological-process_terms.csv'], 'Download CSV · k terms');
  t.downloadPairs();
  csv = await readBlob();
  const pairs = t.scope.rows.reduce((a, x) => a + x.genes.length, 0);
  eq([saved.at(-1), csv.split('\n')[0], csv.trim().split('\n').length], ['Toxoplasma-ME49_GO-biological-process_term_genes.csv', 'term_id,term,gene_id,symbol', pairs + 1], 'Download term × gene: one row per pair');
  const apo = t.terms.find((x) => x.id === 'GO:0006915');
  const firstPair = csv.split('\n')[1].split(',');
  ok(firstPair[0].startsWith('GO:') && firstPair.length === 4, 'term_id, term, gene_id, symbol');
  // a term's genes
  pg.openTerm('GO:0006915');
  const g = pg.level;
  ok(g instanceof GenesView && pg.parent === t, "a term's genes view, the terms under it");
  p = page();
  has(p, 'data-gv-back="">← GO · biological process<', '← <collection>');
  has(p, 'title="apoptotic process"', "the title: the term's name");
  has(p, 'data-gv-line="">GO:0006915 · GO · biological process · Toxoplasma gondii · ME49<', 'the muted line');
  hasnt(p, 'data-gv-edit', 'read-only: no Edit');
  eq(count(p), `${apo.genes.length} genes`, "the term's genes");
  ok(p.includes('type="checkbox"'), 'selection');
  g.download();
  eq(saved.at(-1), 'Toxoplasma-ME49_GO-0006915_genes.csv', '<reference>_<term ID>_genes.csv (":" becomes "-")');
  g.toggle(g.shown[0]);
  pg.levelBack();
  ok(pg.level === t && t.search.text === 'apoptotic' && t.lastTerm === 'GO:0006915', 'back: the terms, their search kept, the focus to the term');
  eq(g.picked.length, 0, 'leaving the view clears its selection');
  pg.levelBack();
  eq(pg.level, null, 'back again: the reference page');
  pg.openSet(BP);
  eq(pg.level.search.text, 'apoptotic', 'search kept while the reference stays open');
  t.search.clear();
  pg.levelBack();
  section('GO: terms, a term, both downloads');
}

// ================================================================ 5. the component's Genes
{
  pg.openComponent('builtin:ME49');
  const c = pg.level;
  const p = page();
  has(p, 'data-genes-view="component:builtin:ME49"', "the component's Genes");
  has(p, 'title="Genes"', 'title Genes');
  has(p, 'data-gv-back="">← Toxoplasma ME49<', '← <reference>');
  has(p, 'data-gv-line="">Toxoplasma gondii · ME49 · ToxoDB 68<', 'the muted line');
  eq(count(p), '8,322 genes', '8,322 genes');
  eq(headers(p), ['', 'ID', 'Name', 'Description'], 'ID, Name, Description');
  hasnt(p, 'data-gv-edit', 'no Edit');
  eq(c.shown.slice(0, 3), [0, 1, 2], 'file order');
  ok((p.match(/type="checkbox"/g) ?? []).length <= 60, 'only the rows in view drawn');
  has(p, 'title="hypothetical protein with a long synthetic description', 'a long description: its tooltip');
  c.download();
  eq(saved.at(-1), 'Toxoplasma-ME49_ME49_genes.csv', '<reference>_<component>_genes.csv');
  pg.levelBack();
  section("the component's Genes");
}

// ================================================================ 6. with an alias table
{
  lib.indexes = {};
  lib.indexErrors = {};
  await seedGenesView({ genes: 'set', unknown: 3, aliases: true, table: 'ok' });
  await until(() => pg.level.tableState === 'ready', 'read');
  const a = pg.level;
  eq(a.counts, { renamed: 4, ambiguous: 1, unknown: 3 }, '4 renamed, 1 ambiguous, 3 unknown');
  let p = page();
  eq(count(p), '120 genes · 4 renamed · 1 ambiguous · 3 unknown', 'the tail');
  has(p, 'class="tail" data-gv-tail="renamed"> · 4 renamed<', 'renamed muted');
  has(p, 'class="tail warn" data-gv-tail="ambiguous"', 'ambiguous amber');
  eq(headers(p), ['', 'ID', 'Name', 'Description', 'Status', 'Current ID'], 'Status and Current ID');
  a.sortBy('status');
  p = page();
  has(p, 'role="img" aria-label="Renamed ID"', 'the Renamed mark');
  has(p, 'class="cmark warn" role="img" aria-label="Ambiguous ID"', 'the Ambiguous mark, amber');
  const ren = a.rows.find((r) => r.status === 'renamed');
  has(p, `Renamed ID · gene info from ToxoDB 68`, 'the Renamed tooltip line');
  has(p, 'Ambiguous ID · maps to ', 'the Ambiguous tooltip line');
  // the status words' glossary hover (gene-aliases.md §8)
  const stCells = (w) => [...p.matchAll(/<span role="cell" class="([^"]*)"([^>]*)>([A-Za-z]+)<\/span>/g)].filter((m) => m[3] === w);
  const stTip = (w) => stCells(w).map((m) => /title="([^"]*)"/.exec(m[2])?.[1]);
  eq([stCells('Renamed')[0][1], stCells('Ambiguous')[0][1], stCells('Unknown')[0][1]], ['cell muted', 'cell warn', 'cell warn'], 'Renamed muted, Ambiguous and Unknown amber');
  eq(stTip('Renamed')[0], 'Renamed · renamed ID\nThe gene has another ID in the gene info release · this list keeps its own', "Renamed: the glossary's hover, set-page variant");
  eq(stTip('Ambiguous')[0], 'Ambiguous · ambiguous ID\nThe old ID maps to several current genes · left without a name', "Ambiguous: the glossary's hover");
  eq(stTip('Unknown')[0], 'Unknown · unknown ID\nThe ID is not in the gene info release or its alias table', "Unknown: the glossary's hover");
  ok(stTip('Unknown').length === 3 && stTip('Renamed').length === 4, 'every status cell has it');
  ok(ren.current && ren.current !== ren.id, 'a renamed row: its current ID');
  a.search.set(ren.current);
  a.search.run();
  ok(a.shown.some((i) => a.rows[i] === ren), 'the search finds the current ID');
  a.search.clear();
  a.menu = true;
  has(page(), 'data-gv-copy-current="">Copy current IDs<', 'Copy current IDs, with a Current ID column');
  await a.copyCurrent();
  eq(lastToast(), 'Copied 116 current IDs · 4 genes have none', 'Copy current IDs: ambiguous and unknown left out');
  ok(clip.split('\n').includes(ren.current) && !clip.split('\n').includes(ren.id), "a renamed row's current ID");
  await a.copyTable();
  eq(clip.split('\n')[0], 'gene_id\tsymbol\tgene_id_current\tgene_id_status\tdescription', 'the table: all five, in order');
  geneAliases.of = () => null;
  section('with an alias table');
}

// ================================================================ 7. Edit from the view, Escape
{
  lib.indexes = {};
  await seedGenesView({ genes: 'set', unknown: 3, aliases: false, table: 'ok' });
  await until(() => pg.level.tableState === 'ready', 'read');
  const e = pg.level;
  viewPage = page();
  const asked = e.focusTitle;
  e.search.set('SAG');
  e.search.run();
  e.sortBy('name');
  e.toggle(e.shown[0]);
  pg.editSet(MARKERS);
  pg.gs.setText(e.set.genes.slice(0, 24).join('\n'));
  await pg.saveSet();
  eq([lastToast(), pg.level === e, e.search.text, e.sort, e.selected.size], ['Saved Bradyzoite markers · 24 genes', true, 'SAG', { column: 'name', desc: false }, 0], 'Save: the view shows the saved set; search and sort kept, selection cleared');
  eq(e.focusTitle, asked + 1, 'Save: the view asks for the focus on its title');
  e.search.clear();
  eq(e.rows.length, 24, 'the saved genes');
  // Escape: the menu, then the search, never the view
  e.menu = true;
  e.search.set('x');
  const moreAsked = e.focusMore;
  eq([pg.escape(), e.menu, e.search.text], [true, false, 'x'], 'Escape: the menu first');
  eq(e.focusMore, moreAsked + 1, 'Escape closing the menu asks for the focus on ⋯');
  eq([pg.escape(), e.search.text], [true, ''], 'then the search');
  eq([pg.escape(), pg.level === e], [false, true], 'then nothing: it never leaves the view');
  eq(e.focusMore, moreAsked + 1, 'only the menu asks for ⋯');
  // Cancel keeps the selection; Delete leaves the view
  e.toggle(e.shown[0]);
  pg.editSet(MARKERS);
  pg.gs = null;
  eq(e.picked.length, 1, 'Cancel: the view as it was, selection included');
  eq(e.focusTitle, asked + 1, 'Cancel: no title focus asked');
  pg.editSet(MARKERS);
  pg.deleteSet();
  eq([lastToast(), pg.level], ['Deleted Bradyzoite markers', null], 'Delete: back to the reference page');
  section('Edit from the view, Escape');
}

// ================================================================ 8. the gene table's states
{
  // not loaded: entries as written, no Status, Load gene table; copy works
  lib.indexes = {};
  lib.indexErrors = {};
  await seedGenesView({ genes: 'set', unknown: 3, aliases: false, table: 'missing' });
  let s = pg.level;
  let p = page();
  eq(s.tableState, 'missing', 'no gene table');
  has(p, "data-gv-no-table=\"\">ME49's gene table isn't loaded<", "ME49's gene table isn't loaded");
  has(p, 'data-gv-load="">Load gene table<', 'Load gene table');
  eq(headers(p), ['', 'ID'], 'the ID column only');
  eq(s.rows[0].id, s.set.genes[0], 'entries as written');
  await s.copyIds();
  eq(lastToast(), 'Copied 120 gene IDs', 'copy works');
  // can't read
  lib.indexes = {};
  lib.indexErrors = {};
  await seedGenesView({ genes: 'set', unknown: 3, aliases: false, table: 'error' });
  s = pg.level;
  await until(() => s.tableState === 'error', 'the read fails');
  p = page();
  has(p, 'role="alert" data-gv-table-error="">Can\'t read ME49_genes.tsv · NotReadableError: synthetic read failure<', "Can't read <table> · <reason>");
  ok(!/disabled=""[^>]*data-gv-copy/.test(p), 'copy works');
  // reading: the count line, copy off
  lib.indexes = {};
  lib.indexErrors = {};
  await seedGenesView({ genes: 'set', unknown: 3, aliases: false, table: 'reading' });
  s = pg.level;
  p = page();
  eq([s.tableState, count(p)], ['reading', 'Reading'], 'Reading');
  ok(/disabled=""[^>]*data-gv-copy="">Copy gene IDs</.test(p), 'copy off while it is read');
  // No genes
  const empty = await lib.putSet({ id: 'gene_set:empty', name: 'Empty', kind: 'qc', component: 'builtin:ME49', genes: [], source: { kind: 'custom' } }, []);
  if (!empty) {
    pg.openSet('gene_set:empty');
    p = page();
    has(p, '>No genes<', 'No genes');
    ok(!/\b0 genes/.test(count(p)), 'no "0 genes" beside No genes');
    ok(/\{:else if query === 'quote'\}\{T\.unclosedQuote\}\s*\{:else if !total\}/.test(src('src/lib/ui/genomes/GenesView.svelte')), 'the count line: empty when there are no rows (after Reading and Unclosed quote)');
    ok(/disabled=""[^>]*data-gv-copy="">Copy gene IDs</.test(p), 'copy off');
  } else console.log(`  (an empty set refused by validate: ${empty})`);
  section("the gene table's states");
}

// ================================================================ 9. the pure rules
{
  eq(R.sortBy(4, (i) => ['SAG10', 'SAG2', '', 'sag1'][i], false), [3, 1, 0, 2], 'digits as numbers, case ignored, blanks last');
  eq(R.sortBy(4, (i) => ['SAG10', 'SAG2', '', 'sag1'][i], true), [0, 1, 3, 2], 'descending: blanks still last');
  eq([R.nextSort(null, 'id'), R.nextSort({ column: 'id', desc: false }, 'id'), R.nextSort({ column: 'id', desc: true }, 'id')], [{ column: 'id', desc: false }, { column: 'id', desc: true }, null], 'three states');
  eq(R.genesFile('GRCh38', 'Mitochondrial'), 'GRCh38_Mitochondrial_genes.csv', 'the spec example');
  eq(R.genesFile('Toxoplasma ME49', 'GO:0006915'), 'Toxoplasma-ME49_GO-0006915_genes.csv', 'a term');
  eq(R.nameSlug('H. sapiens GRCh38 · Ensembl 113'), 'H-sapiens-GRCh38-Ensembl-113', 'a slug');
  const ix = { ids: ['A1', 'B2.3', 'C3'], names: ['x', 'dup', 'dup'], descs: ['d1', '', 'd3 · now C9'] };
  eq(R.resolveRows(['dup', 'B2', 'zz'], ix).map((r) => [r.id, r.status]), [['B2.3', ''], ['C3', ''], ['B2.3', ''], ['zz', 'unknown']], 'a repeated name: a row per gene; versions stripped; unknown as written');
  eq(R.resolveRows(['C3'], ix)[0].desc, 'd3', "the table's own description, without a ' · now' tail");
  section('the pure rules');
}

// ================================================================ 10. check rows and focus moves (UX check of 04a8db3)
{
  // a Shift+click on a cell: a range even when the browser selected text on the way (DataGrid's rowClick guard)
  eq(rowToggles(false, ''), true, 'a click: toggles');
  eq(rowToggles(false, 'TGME49_200010 SAG1 surface antigen'), false, 'the end of a text drag: no toggle');
  eq(rowToggles(true, 'TGME49_200010 SAG1 surface antigen 145 chars of rows'), true, 'Shift+click with text selected: the range');
  eq(rowToggles(true, ''), true, 'Shift+click: the range');
  const dg = src('src/lib/ui/common/DataGrid.svelte');
  ok(/onmousedown=\{rowDown\} onclick=\{\(e\) => rowClick\(e, pos\)\}/.test(dg), 'check rows: Shift+mousedown handled');
  ok(/function rowDown\(e: MouseEvent\) \{\s*if \(e\.shiftKey\) e\.preventDefault\(\);/.test(dg), 'Shift+mousedown: no native text selection');
  ok(/rowToggles\(e\.shiftKey, /.test(dg), 'rowClick goes by rowToggles');
  // the checkbox column: 32 px from the row's edge (its cell carries the row's 8 px padding)
  const p = viewPage;
  ok(/class="row head" style="grid-template-columns:calc\(var\(--sc-s-8\) - var\(--sc-s-2\)\) /.test(p), 'the checkbox track: 32 px less the row padding');
  ok(/\.tbl\.checks \.row > :nth-child\(2\) \{\s*position: sticky;\s*left: var\(--sc-s-8\);/.test(dg), 'ID sticks at 32 px');
  // the sticky header cells: opaque, the header's full height
  has(p, '<span role="columnheader" class="hcell ckh"></span>', 'the header checkbox cell');
  ok(/\.tbl\.checks \.row\.head > :first-child,\s*\.tbl\.checks \.row\.head > :nth-child\(2\) \{\s*align-self: stretch;\s*align-items: center;\s*background: var\(--sc-surface-2\);/.test(dg), 'sticky header cells: opaque, full height');
  // the focused row: an inset ring across the row (not the box's own, cut by its cell)
  ok(/\.row\.body:has\(\.ck input:focus-visible\)::after \{[^}]*inset: 0;[^}]*border: 2px solid var\(--sc-focus\);/.test(dg), 'the focused row: a ring across it');
  ok(/\.ck input:focus-visible \{\s*outline: none !important;/.test(dg), "the box's own ring off");
  // the title: as wide as its text (its ring hugs it); Edit stays right
  const gvs = src('src/lib/ui/genomes/GenesView.svelte');
  ok(/\.title \{\s*flex: 0 1 auto;\s*width: fit-content;\s*min-width: 0;\s*margin: calc\(-1 \* var\(--sc-s-half\)\);\s*padding: var\(--sc-s-half\);/.test(gvs), 'the title: fit-content, 2 px around its text');
  ok(/\.title:focus,\s*\.title:focus-visible \{\s*outline: none !important;/.test(gvs) && /\.title\.ring:focus-visible \{\s*outline: 2px solid var\(--sc-focus\) !important;\s*outline-offset: 0;/.test(gvs), "the title's ring: only with .ring");
  ok(/async function focusTitle\(\) \{\s*titleRing = byKey;/.test(gvs) && /addEventListener\('keydown', \(\) => \(byKey = true\), true\)/.test(gvs) && /addEventListener\('pointerdown', \(\) => \(byKey = false\), true\)/.test(gvs), '.ring on a keyboard open, not a pointer one');
  hasnt(viewPage, 'class="title ring"', 'rendered without the ring (no key pressed)');
  ok(/\.edit \{\s*flex: none;\s*margin-left: auto;/.test(gvs), 'Edit: right of the title row');
  has(p, 'class="btn btn-sm edit" data-sc="btn-secondary" data-gv-edit', 'Edit carries it');
  // ⋯: every menu item acts through act() (menu closed, focus back to ⋯); Escape inside the menu does the same
  const items = [...gvs.matchAll(/role="menuitem"[^>]*onclick=\{([^}]*\})/g)].map((m) => m[1]);
  eq(items.length, 8, 'eight menu items (genes 4, terms 4)');
  ok(items.every((h) => h.startsWith('() => act(')), 'every menu item: act()');
  ok(/function act\(fn: \(\) => unknown\) \{\s*v\.menu = false;\s*moreEl\?\.focus\(\);\s*void fn\(\);/.test(gvs), 'act: the menu closes, the focus to ⋯, then the action');
  ok(/data-gv-menu bind:this=\{moreEl\}/.test(gvs), '⋯ is moreEl');
  ok(/data-gv-menu-items onkeydown=\{menuKey\}/.test(gvs), 'the menu handles its keys');
  ok(/function menuKey\(e: KeyboardEvent\) \{\s*if \(e\.key !== 'Escape'\) return;[\s\S]*?e\.stopPropagation\(\);\s*v\.menu = false;\s*moreEl\?\.focus\(\);/.test(gvs), 'Escape on an item: the menu closes, the focus to ⋯');
  // Escape through the page's capture handler (it runs before menuKey): the view focuses ⋯ when asked
  ok(/const n = v\.focusMore;\s*if \(n === moreAsked\) return;\s*moreAsked = n;\s*void tick\(\)\.then\(\(\) => moreEl\?\.focus\(\)\);/.test(gvs), 'the view focuses ⋯ when asked');
  ok(/else if \(lv\?\.menu\) \{[^}]*lv\.menu = false;\s*lv\.focusMore\+\+;/.test(src('src/lib/state/genomesPage.svelte.ts')), 'escape() asks for it when it closes the menu');
  ok(/<svelte:window onkeydowncapture=\{esc\} \/>/.test(src('src/lib/ui/genomes/GenomesPage.svelte')), '(the page handles Escape in the capture phase)');
  // Save from Edit: the view's title takes the focus
  ok(/const n = gv\?\.focusTitle \?\? 0;\s*if \(n === titleAsked\) return;\s*titleAsked = n;\s*void tick\(\)\.then\(focusTitle\);/.test(gvs) && /async function focusTitle\(\) \{[^}]*titleEl\?\.focus\(\);/.test(gvs), 'the view focuses its title when asked');
  ok(/lv\.clearSelection\(\);\s*lv\.focusTitle\+\+;/.test(src('src/lib/state/genomesPage.svelte.ts')), 'saveSet asks for it');
  section('check rows and focus moves');
}

console.log(`test-genomes-gene-table-ui: ${n} checks passed`);
process.exit(0);
