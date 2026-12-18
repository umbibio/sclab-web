// Gene IDs, symbols and descriptions in lookup and display (docs/contracts/gene-names.md) over the mock backend, in node:
// Vite bundles the stores and components as a server (SSR) build. The mock's var_names are locus-tag ids with `symbol`
// and `description` columns (setMockGeneLayout; gene 15 repeats CD3E's symbol, every 7th from 20 has none, every 3rd
// from 16 has no description). Checks, by spec item:
//   - lookup: id, then symbol, then description; prefix before contains; a description word; every gene;
//   - 1) dropdown rows: symbol + mono id, the description below with its tooltip, the match in bold; no symbol; none;
//   - 2) chip, Genes tab name and caption, shortcut lead-in and tooltip, plot tab names, view summaries, figure label;
//        History params "SAG1 (id)" and the id stored;
//   - 3) no symbol: the id in mono; 4) a repeated symbol: "CD3E · id";
//   - 5) the columns detected, changed in Data › Genes ("Names from" / "Descriptions from", "None (use IDs)"), kept in
//        the dataset, no History entry; symbol var_names: nothing changes;
//   - 6) DE tables: Gene by symbol with the tooltip, ID after it (hideable), Description off until shown, the CSV.
//
//   node scripts/test-gene-labels-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-labels-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/gene-labels-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const saved = [];
let lastBlob = null;
URL.createObjectURL = (b) => ((lastBlob = b), 'blob:x');
URL.revokeObjectURL = () => {};
globalThis.document = {
  baseURI: `${ORIGIN}/`,
  getElementById: () => null,
  createElement: () => {
    const a = { href: '', download: '', click: () => saved.push({ name: a.download, blob: lastBlob }), remove() {} };
    return a;
  },
  body: { appendChild() {} },
  documentElement: {},
  addEventListener() {},
  removeEventListener() {},
};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, steps, openPending, plots, views, results, GENE_ID_COL, GENE_DESC_COL, geneLabels, geneSearch, geneShortcuts, rowParams, setMockGeneLayout } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const has = (html, s, what) => {
  n++;
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 4000)}`);
};
const hasnt = (html, s, what) => {
  n++;
  if (html.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found`);
};
const section = (s) => console.log(`ok ${s}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await sleep(20);
  }
  throw new Error(`timeout: ${what}`);
};
const clean = (h) => h.replace(/<!--[^]*?-->/g, '').replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');
const tagWith = (h, attr) => {
  const i = h.indexOf(attr);
  if (i < 0) throw new Error(`no ${attr} in\n${h.slice(0, 4000)}`);
  return h.slice(h.lastIndexOf('<', i), h.indexOf('>', i) + 1);
};
const idOf = (i) => `TGME49_${200000 + i * 7}`;
const LYZ = idOf(3);
const CD3E = idOf(0);
const NOSYM = idOf(21);
const NODESC = idOf(16);

async function open(name) {
  await dataset.prepare({ kind: 'url', url: `http://example.test/${name}` });
  await openPending(null);
  await until(() => dataset.summary && !dataset.pending && !steps.busy, 'open');
  // the store reads the labels on a dataset change through an $effect, which a server build doesn't run
  await geneLabels.refresh();
}

setMockGeneLayout(true);
await runtime.boot();
await open('toxo.h5ad');
await until(() => geneLabels.index, 'labels read');

// ================================================================ 5. which columns (auto-detect)
{
  eq(geneLabels.kind, 'id', 'locus-tag var_names: ids');
  eq(geneLabels.cols, { names: 'symbol', descs: 'description', alt: null }, 'symbol and description columns detected');
  eq([geneLabels.symbols, geneLabels.named], [false, true], 'names come from a column');
  section('5. columns detected');
}

// ================================================================ lookup
{
  const ids = async (q) => (await geneSearch.search(q)).map((h) => [h.id, h.field]);
  eq((await ids('lysozyme'))[0], [LYZ, 'desc'], 'a description word finds the gene');
  eq((await ids('LYZ'))[0], [LYZ, 'symbol'], 'a symbol');
  eq((await ids(LYZ))[0], [LYZ, 'id'], 'an id');
  const cd = await ids('CD');
  ok(cd.slice(0, 2).every(([, f]) => f === 'symbol') && cd[0][0] === CD3E, 'symbol prefix first (CD3E, CD8A, ...)');
  const mix = await geneSearch.search('20002');
  ok(mix.length && mix.every((h) => h.field === 'id'), 'id hits from 1 character on, over every gene');
  const t = await geneSearch.search('T-cell');
  eq(t.map((h) => h.field), ['desc', 'desc'], 'descriptions: both CD3E and CD8A');
  section('lookup: id, symbol, description');
}

// ================================================================ 1. dropdown rows
{
  const { GeneHitText } = U;
  const [hit] = await geneSearch.search('lyso');
  const h = clean(render(GeneHitText, { props: { hit } }).body);
  has(h, '<span class="main">LYZ</span>', 'line 1: the symbol in ink (no mono)');
  has(h, `<span class="sub mono">${LYZ}</span>`, 'then the id in monospace, muted');
  has(h, '<span class="desc" title="lysozyme"><b>lyso</b>zyme</span>', 'line 2: the description, its tooltip, the match bold');
  const [sym] = await geneSearch.search('LY');
  has(clean(render(GeneHitText, { props: { hit: sym } }).body), '<b>LY</b>Z', 'a symbol match bold');
  const bare = geneSearch.row(NOSYM);
  const hb = clean(render(GeneHitText, { props: { hit: bare } }).body);
  has(hb, `<span class="main mono">${NOSYM}</span>`, 'no symbol: the id in monospace ink');
  hasnt(hb, 'class="sub', 'no symbol: nothing muted after it');
  const nd = clean(render(GeneHitText, { props: { hit: geneSearch.row(NODESC) } }).body);
  hasnt(nd, 'class="desc"', 'no description: a single line');
  section('1. dropdown rows');
}

// ================================================================ 2-4. chip, titles, tooltips, History
{
  const { GeneSearch, GenesPlot, GeneShortcuts } = U;
  plots.pickGene(LYZ);
  await sleep(50);
  eq(plots.geneNow, LYZ, 'the plot stores the id');
  const g = clean(render(GeneSearch, { props: {} }).body);
  has(g, `<span class="chipname" title="LYZ · ${LYZ}\nlysozyme">LYZ</span>`, 'chip: the symbol, tooltip "LYZ · id" and the description');
  has(g, 'aria-label="Clear gene LYZ"', 'chip: the clear button names the symbol');
  const lead = clean(render(GeneShortcuts, { props: {} }).body);
  has(lead, `<span title="LYZ · ${LYZ}\nlysozyme">LYZ</span> by`, 'shortcut lead-in: "LYZ by"');
  ok(geneShortcuts.title(geneShortcuts.list[0]).includes(' of LYZ by '), 'shortcut tooltip names the symbol');
  const main = plots.tabs.find((t) => t.kind === 'color') ?? null;
  ok(!main || plots.label(main).endsWith('· LYZ'), 'a color tab is named by the symbol');

  const id = plots.openGenes({ gene: LYZ, x: 'leiden', split: '' });
  const tab = plots.tabs.find((t) => t.id === id);
  eq(plots.label(tab), 'LYZ · by leiden', 'Genes tab title: the symbol');
  const gp = clean(render(GenesPlot, { props: { tab } }).body);
  has(gp, `<strong class="capgene" title="LYZ · ${LYZ}\nlysozyme">LYZ</strong>`, 'Genes caption: the symbol with its tooltip');
  has(gp, `<span class="chiptext" title="LYZ · ${LYZ}\nlysozyme">LYZ</span>`, 'Genes tab chip');
  eq(tab.gene, LYZ, 'the tab stores the id');

  // 3) no symbol: the id, in mono
  const id2 = plots.openGenes({ gene: NOSYM, x: 'leiden', split: '' });
  const tab2 = plots.tabs.find((t) => t.id === id2);
  eq(plots.label(tab2), `${NOSYM} · by leiden`, 'no symbol: the id in the title');
  has(clean(render(GenesPlot, { props: { tab: tab2 } }).body), `<strong class="capgene mono" title="${NOSYM}\nhypothetical protein">${NOSYM}</strong>`, 'no symbol: the id in monospace');
  // 4) a repeated symbol
  eq([geneLabels.short(CD3E), geneLabels.short(idOf(15)), geneLabels.short(idOf(1))], [`CD3E · ${CD3E}`, `CD3E · ${idOf(15)}`, 'CD8A'], 'a repeated symbol shows "CD3E · id"; unique ones stay short');

  // pinned view summary and figure label
  const pinned = { kind: 'view', spec: { source: 'genes', genes: { gene: LYZ, layer: null, x: 'leiden', split: '', o: tab.o }, name: 'View 1' } };
  ok(views.summary(pinned).startsWith('Genes · LYZ by leiden'), `a pinned Genes view's summary names the symbol (${views.summary(pinned)})`);

  // History: "LYZ (id)", the entry keeps the id
  eq(rowParams('some_step', { genes: [LYZ, NOSYM], n: 3 }), `genes=[LYZ (${LYZ}), ${NOSYM}], n=3`, 'History params: "LYZ (id)"; no symbol: the id');
  eq(rowParams('some_step', { gene: CD3E }), `gene=CD3E (${CD3E})`, 'History: a single gene');
  eq(rowParams('gene_expression', { gene_input: `${LYZ} - LYZ - lysozyme` }), `gene_input=LYZ (${LYZ})`, "History: sclab's annotated Gene Expression option");
  section('2-4. chip, titles, tooltips, History');
}

// ================================================================ 6. DE tables
{
  const { ResultTable } = U;
  const keyOf = (name) => steps.items.find((i) => i.step.name === name)?.key;
  ok(await steps.run(keyOf('differential_expression')), 'DE ran on the mock');
  await results.reload();
  const info = results.list.find((r) => r.kind === 'de');
  const view = results.view(info.key);
  // fill the page the table shows (its own effect does this in the browser)
  const page = await results.table(info, view);
  results.lastTable.set(info.key, { ...page, tag: `${info.key}|${view.group}|${view.identity ?? ''}` });
  const html = () => clean(render(ResultTable, { props: { info, view, size: 'full', onentity: () => {} } }).body);
  let h = html();
  const heads = [...h.matchAll(/<span class="hlabel">([^<]*)<\/span>/g)].map((m) => m[1]);
  eq(heads.slice(0, 2), ['gene', 'ID'], 'the ID column right after Gene');
  hasnt(heads.join('|'), 'Description', 'Description off by default');
  const g0 = String(page.rows[0][0]);
  const l0 = geneLabels.label(g0);
  has(h, `title="${geneLabels.tip(g0).replace(/\n/g, '\n')}">${geneLabels.short(g0)}</span>`, 'the Gene cell: the symbol, its tooltip');
  has(h, `<span role="cell" class="cell mono muted">${g0}</span>`, 'the ID cell: the id, mono and muted');
  ok(l0.symbol, 'the first row has a symbol');
  // the Columns menu: hide ID, show Description
  results.setHidden(info.key, GENE_ID_COL, true);
  results.setHidden(info.key, GENE_DESC_COL, false);
  h = html();
  const heads2 = [...h.matchAll(/<span class="hlabel">([^<]*)<\/span>/g)].map((m) => m[1]);
  eq(heads2.slice(0, 2), ['gene', 'Description'], 'ID hidden; Description shown after Gene');
  // the search finds symbols and descriptions
  results.setQuery(info.key, 'lysozyme');
  const found = await results.table(info, results.view(info.key));
  eq(found.rows.map((r) => r[0]), [LYZ], 'the table search finds a description');
  results.setQuery(info.key, '');
  // CSV: gene_id, symbol, description in the gene column's place
  await results.exportCsv(info, true);
  await until(() => saved.length, 'csv');
  const text = await saved.at(-1).blob.text();
  const [head, first] = text.split('\n');
  ok(head.startsWith('gene_id,symbol,description,'), `CSV header: gene_id, symbol, description (${head.slice(0, 60)})`);
  const want = [l0.id, l0.symbol ?? '', l0.description ?? ''];
  eq(first.split(',').slice(0, 3), want, 'CSV row: the id, the symbol, the description');
  section('6. DE tables');
}

// ================================================================ 5. Data › Genes: Names from / Descriptions from
{
  const { GeneLabelsBar } = U;
  const before = dataset.summary.history.length;
  let h = clean(render(GeneLabelsBar).body);
  has(h, 'Names from:', '"Names from:"');
  has(h, 'Descriptions from:', '"Descriptions from:"');
  ok(/name="gene-names-from"[^>]*>[^]*?<option value="symbol" selected/.test(h) || /<option value="symbol"[^>]*selected/.test(h.slice(h.indexOf('gene-names-from'), h.indexOf('gene-descs-from'))), 'Names from: symbol');
  has(h, '<option value="">None (use IDs)</option>', 'both lists offer "None (use IDs)"');
  await geneLabels.choose({ names: null, descs: 'description' });
  eq(geneLabels.cols.names, null, 'None (use IDs): no names');
  eq([geneLabels.short(LYZ), geneLabels.mono(LYZ)], [LYZ, true], 'the id shows, in mono');
  eq(dataset.summary.history.length, before, 'no History entry');
  // the choice travels with the dataset: read again from it
  geneLabels.reset();
  await geneLabels.refresh();
  eq(geneLabels.cols, { names: null, descs: 'description', alt: null }, 'kept in the dataset (read back)');
  await geneLabels.choose({ names: 'symbol', descs: null });
  eq([geneLabels.short(LYZ), geneLabels.tip(LYZ)], ['LYZ', `LYZ · ${LYZ}`], 'Descriptions from None: no description');
  await geneLabels.choose({ names: 'symbol', descs: 'description' });
  h = clean(render(GeneLabelsBar).body);
  ok(/<option value="description"[^>]*selected/.test(h.slice(h.indexOf('gene-descs-from'))), 'Descriptions from: description');
  section('5. Names from / Descriptions from');
}

// ================================================================ symbol var_names: nothing changes
{
  const { GeneSearch, ResultTable, GeneLabelsBar } = U;
  setMockGeneLayout(false);
  await open('pbmc.h5ad');
  await until(() => geneLabels.kind === 'symbol' && geneLabels.index, 'labels read again');
  eq(geneLabels.cols, { names: null, descs: null, alt: 'gene_ids' }, 'symbols (10x): no names column, gene_ids as the other id');
  eq([geneLabels.symbols, geneLabels.short('CD3E'), geneLabels.keepMono('CD3E'), geneLabels.mono('CD3E')], [true, 'CD3E', true, false], 'the var_name shows as before');
  const [hit] = await geneSearch.search('CD3E');
  const hh = clean(render(U.GeneHitText, { props: { hit } }).body);
  has(hh, '<span class="main mono"><b>CD3E</b></span>', 'dropdown: the var_name in mono, as before');
  ok(/<span class="sub mono">ENSG/.test(hh), 'then its gene id, muted');
  plots.pickGene('CD3E');
  await sleep(30);
  has(clean(render(GeneSearch, { props: {} }).body), '<span class="chipname mono" title="CD3E · ENSG', 'chip: mono as before');
  const keyOf = (name) => steps.items.find((i) => i.step.name === name)?.key;
  ok(await steps.run(keyOf('differential_expression')), 'DE ran');
  await results.reload();
  const info = results.list.filter((r) => r.kind === 'de').at(-1);
  const view = results.view(info.key);
  const page = await results.table(info, view);
  results.lastTable.set(info.key, { ...page, tag: `${info.key}|${view.group}|${view.identity ?? ''}` });
  const h = clean(render(ResultTable, { props: { info, view, size: 'full', onentity: () => {} } }).body);
  const heads = [...h.matchAll(/<span class="hlabel">([^<]*)<\/span>/g)].map((m) => m[1]);
  ok(heads[0] === 'gene' && !heads.includes('ID'), 'no ID column');
  has(clean(render(GeneLabelsBar).body), 'Names from:', 'the header menus still offer a choice');
  section('symbol var_names: nothing changes');
}

console.log(`\n${n} checks passed`);
process.exit(0);
