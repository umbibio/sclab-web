// The Enrichment results view (layouts/enrichment-mock.md "Results view", "Inspector · Results") over the mock
// backend, in node, no DOM: the pure helpers (fmtQ, dot sizes, captions, list and collection labels, the summary line,
// the export name), the mock's enrichment.view / .top / .table, and the view, its plot tab and the inspector's compact
// view rendered (svelte/server) for an ORA result, a GSEA one and one with nothing significant.
//
//   node scripts/test-enrichment-view.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'enrichment-view-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/enrichment-view.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const sess = new Map();
globalThis.sessionStorage = { getItem: (k) => sess.get(k) ?? null, setItem: (k, v) => sess.set(k, String(v)), removeItem: (k) => sess.delete(k) };
const saved = [];
globalThis.document = {
  getElementById: () => null,
  createElement: () => {
    const a = { click() { saved.push(a.download); }, remove() {} };
    return a;
  },
  body: { appendChild() {} },
};
let clip = null;
Object.defineProperty(globalThis, 'navigator', {
  value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true, clipboard: { writeText: async (t) => void (clip = t) } },
  configurable: true,
});

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, steps, results, plots, toasts, openPending, enrichmentViews, openEnrichment, mockEnrichmentRun, EnrichmentView, EnrichmentCompact, PlotArea, EnrichmentFigure } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const has = (hay, needle, what) => eq(hay.includes(needle), true, `${what}: "${needle}"`);
const hasNot = (hay, needle, what) => eq(hay.includes(needle), false, `${what}: no "${needle}"`);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const decode = (h) => h.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const clean = (h) => decode(h.replace(/<!--[^>]*-->/g, ''));
const text = (h) => decode(h.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const lastToast = () => toasts.list[0]?.text;

// ---------------------------------------------------------------- pure helpers
eq([U.fmtQ(2e-14), U.fmtQ(6.66e-13), U.fmtQ(0.21), U.fmtQ(0.0012), U.fmtQ(0.999), U.fmtQ(9.96e-5), U.fmtQ(null), U.fmtQ(NaN)], ['2.0e-14', '6.7e-13', '0.21', '0.0012', '1.0', '1.0e-4', '—', '—'], 'fmtQ: 2.0e-14 below 0.001, else two significant digits');
eq([U.dotSize(12, 12), U.dotSize(0, 12), U.dotSize(3, 12)], [16, 5, 11], 'dotSize: 5 + 11·√(k/kMax)');
eq([U.sizeKeys(12), U.sizeKeys(1), U.sizeKeys(2)], [[3, 6, 12], [1], [1, 2]], 'sizeKeys: a quarter, half, all, distinct');
eq([U.figCaption('dots', 20), U.figCaption('dots', 1), U.figCaption('bars', 20)], ['Top 20 terms by q', 'Top term by q', 'Top 8 terms per list'], 'captions');
eq(U.lq(1e-13).toFixed(1), '13.0', 'lq');
eq([U.qRampColor(0), U.qRampColor(0.5), U.qRampColor(1)], ['rgb(214,224,240)', 'rgb(100,136,192)', 'rgb(31,58,110)'], 'q ramp: Q_RAMP ends and middle');
const E = {
  method: 'ora', alpha: 0.05, n_tests: 2416, n_sig: 42, has_go: true,
  lists: [{ id: '2_vs_rest|up', list: '2_vs_rest', direction: 'up' }, { id: 'B_vs_A', list: 'B_vs_A', direction: null }, { id: 'T: 3_vs_rest|down', list: 'T: 3_vs_rest', direction: 'down' }],
  collections: [
    { id: 'a', name: 'GO · biological process', short: 'GO BP', component: 'builtin:GRCh38' },
    { id: 'b', name: 'GO · biological process', short: 'GO BP', component: 'builtin:ME49' },
    { id: 'c', name: 'Bradyzoite markers', short: 'Bradyzoite markers', component: 'builtin:ME49' },
  ],
  de: { key: 'differential_expression', group_key: 'leiden' },
};
eq(Object.values(U.listLabels(E)), ['leiden 2 · up', 'leiden B vs A', 'T · leiden 3 · down'], 'list labels: group column + group, vs reference, identity, direction');
eq(U.listLabel({ ...E, de: null }, { list: 'Pasted genes', direction: null }), 'Pasted genes', 'list label: a gene list its name');
eq(Object.values(U.shortListLabels(E)), Object.values(U.listLabels(E)), 'short labels: an identity not every list shares stays');
const EI = { ...E, lists: [{ id: 'T: 3_vs_rest|up', list: 'T: 3_vs_rest', direction: 'up' }, { id: 'T: 4_vs_rest|down', list: 'T: 4_vs_rest', direction: 'down' }] };
eq(Object.values(U.shortListLabels(EI)), ['leiden 3 · up', 'leiden 4 · down'], 'short labels: the identity every list shares left out');
eq(U.shortListParts(EI)['T: 4_vs_rest|down'], { base: 'leiden 4', dir: 'down' }, 'short parts: base and direction apart');
eq(Object.values(U.collLabels(E, (id) => id.replace('builtin:', ''))), ['GO BP · GRCh38', 'GO BP · ME49', 'Bradyzoite markers'], 'collection labels: the genome when the short name repeats');
const SP = (id) => ({ 'builtin:GRCh38': 'Human', 'builtin:ME49': 'T. gondii' })[id] ?? id;
eq(Object.values(U.collLabels(E, SP)), ['GO BP · Human', 'GO BP · T. gondii', 'Bradyzoite markers'], 'collection labels: names collide, the species');
const E1 = { ...E, collections: [E.collections[0], E.collections[2]] };
eq(Object.values(U.collLabels(E1, SP)), ['GO BP', 'Bradyzoite markers'], 'collection labels: no collision, short');
const RI = (e, name, params = {}) => ({ key: 'enrichment', kind: 'enrichment', name, params, enrichment: { ...e, method: 'ora' } });
// result names (enrichmentNames): species only when collections collide, " (2)" for a repeat, a typed Name as typed
const named = U.N.nameEnrichmentResults([
  RI(E, 'Enrichment · ORA · GO BP + Bradyzoite markers'),
  RI(E1, 'Enrichment · ORA · GO BP + Bradyzoite markers (2)'),
  RI(E, 'Enrichment · ORA · GO BP + Bradyzoite markers (3)'),
  RI(E1, 'mine', { name: 'mine' }),
  { key: 'de', kind: 'de', name: 'DE · leiden', params: {} },
], SP).map((r) => r.name);
eq(named, ['Enrichment · ORA · GO BP · Human + GO BP · T. gondii + Bradyzoite markers', 'Enrichment · ORA · GO BP + Bradyzoite markers', 'Enrichment · ORA · GO BP · Human + GO BP · T. gondii + Bradyzoite markers (2)', 'mine', 'DE · leiden'], 'names: collide with species, no collision short, repeats (2), typed Name and other kinds kept');
eq(U.N.defaultName('gsea', E1.collections, SP), 'Enrichment · GSEA · GO BP + Bradyzoite markers', 'default name: no collision');
eq(U.N.defaultName('ora', E.collections, SP), 'Enrichment · ORA · GO BP · Human + GO BP · T. gondii + Bradyzoite markers', 'default name: collision');
const titled = (r) => {
  const t = U.N.shortTitle(r, SP);
  return t && [t.lead, t.name, t.tail];
};
eq(
  [
    titled(RI(E, 'Enrichment · ORA · GO BP + x')),
    titled(RI(E, 'PCA enrichment · GO BP + x (2)')),
    titled(RI(E1, 'Enrichment · ORA · GO BP + Bradyzoite markers')),
    titled(RI(E, 'mine', { name: 'mine' })),
  ],
  [['Enrichment · ', 'GO BP · Human', ' + 2 more'], ['Enrichment · ', 'GO BP · Human', ' + 2 more (2)'], null, null],
  'tab titles: three or more collections are counted, a typed Name kept',
);
eq(U.enrichmentMeta(E), '3 lists · 2,416 tests · 42 significant', 'meta');
eq(U.exportFileName('Enrichment · ORA · GO BP'), 'enrichment_ora_go_bp.tsv', 'export file name');
const ora = { kind: 'enrichment', params: { method: 'ora', de_key: 'differential_expression', direction: 'both', padj: 0.05, logfc: 1, alternative: 'greater', min_size: 3, max_size: 0, alpha: 0.05 }, enrichment: E };
eq(U.enrichmentSummary(ora, 'DE · leiden · 3 groups vs rest'), 'DE · leiden · 3 groups vs rest · both · adjusted p below 0.05 · |log2 fold change| above 1.0 · one-sided · set size 3 or more · q below 0.05', 'summary: ORA');
const gs = { kind: 'enrichment', params: { method: 'gsea', de_key: 'differential_expression', rank_by: 'signed_p', nperm: 10000, seed: 0, min_size: 15, max_size: 500, alpha: 0.05 }, enrichment: { ...E, method: 'gsea' } };
eq(U.enrichmentSummary(gs, 'DE · leiden · 3 groups vs rest'), 'DE · leiden · 3 groups vs rest · ranked by signed p · 10,000 permutations · seed 0 · set size 15–500 · q below 0.05', 'summary: GSEA');
eq(U.enrichmentSummary({ kind: 'enrichment', params: { method: 'ora', alternative: 'two-sided', min_size: 3, max_size: null, alpha: 0.05 }, enrichment: { ...E, de: null } }, null), 'Gene lists · two-sided · set size 3 or more · q below 0.05', 'summary: gene lists');
const row = { list: 'x', collection: 'a', set_id: 'GO:1', set_name: 't', k: 12, K: 180, size: 180, n_le: 9, odds_ratio: 8.43, NES: -1.684, q: 1e-3, q_global: 2e-3, significant: true, leaf: true, genes: [], leading_edge: [] };
eq([U.genesText(row, false), U.genesText(row, true), U.effText(row, false), U.effText(row, true), U.effText({ ...row, NES: 1.5 }, true), U.effText({ ...row, odds_ratio: null }, false)], ['12 of 180', '9 of 180', '8.4', '−1.68', '1.50', '—'], 'genes and effect cells');
eq([U.termIdText('GO:0006954'), U.termIdText('gene_set:Markers')], ['GO:0006954', 'custom set'], 'term id');
eq(U.emptyState(true, 10, 0.05), { text: 'No terms with q below 0.05', label: 'Show all rows', act: 'all' }, 'empty: Significant only');
eq(U.emptyState(true, 0, 0.05), { text: 'No terms match', label: 'Clear filters', act: 'clear' }, 'empty: other filters');
eq([U.moreText(50, 2416), U.countText(42, 2416)], ['50 of 2,416 shown', '42 of 2,416'], 'paging and count');
eq(U.tsvText(['a', 'b'], [[1, null], ['x\ty', true]]), 'a\tb\n1\t\nx y\ttrue\n', 'TSV');
eq([U.firstDesc('genes'), U.firstDesc('effect'), U.firstDesc('q'), U.firstDesc('term')], [true, true, false, false], 'sort: counts and effects largest first');
eq(U.tableColumns(false).map((c) => [c.label, c.tip]), [['Term', 'Term'], ['List', 'List'], ['Genes', 'Genes found of the set size'], ['Odds ratio', 'Odds ratio'], ['q', 'q within the list and collection'], ['q (all lists)', 'q across every list and collection']], 'columns and tooltips (ORA)');
eq(U.tableColumns(true).map((c) => c.label), ['Term', 'List', 'Leading edge', 'NES', 'q', 'q (all lists)'], 'columns (GSEA)');

// Dots with many lists: the head and the rows share one template (equal widths), the rotated heads' overhang a trailing
// track of it, no padding of their own
for (const n of [6, 12, 20]) {
  const ids = Array.from({ length: n }, (_, i) => `cell_type type${i}|up`);
  const fv = { q_max: 3, k_max: 9, bars: [], dots: { lists: ids, terms: [{ collection: 'c', set_id: 's', set_name: 'a term' }], cells: [ids.map(() => ({ k: 3, q: 0.01, significant: true }))] } };
  const fh = clean(render(EnrichmentFigure, { props: { view: fv, fig: 'dots', labels: Object.fromEntries(ids.map((l) => [l, l])) } }).body);
  const head = /class="headrow[^"]*" style="grid-template-columns:([^;"]*);?([^"]*)"/.exec(fh);
  const rows = [...fh.matchAll(/class="row[^"]*" style="grid-template-columns:([^;"]*)"/g)].map((m) => m[1]);
  eq([!!head, rows.length > 0 && rows.every((r) => r === head?.[1]), /padding/.test(head?.[2] ?? ''), fh.includes('class="rt')], [true, true, false, true], `Dots ${n} lists: head and rows one template (same width), no head padding, rotated`);
  eq(new RegExp(`repeat\\(${n},var\\(--sc-w-col-sm\\)\\) \\d+px$`).test(head?.[1] ?? ''), true, `Dots ${n} lists: 72px columns and the rise as a trailing track`);
}

// ---------------------------------------------------------------- the mock backend
await runtime.boot();
const mock = runtime.backend;
mock.runMs = 50;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');

const DE = { key: 'differential_expression', group_key: 'leiden', groups: ['2_vs_rest', '5_vs_rest', '9_vs_rest'] };
const ORA_P = { method: 'ora', de_key: DE.key, direction: 'both', padj: 0.05, logfc: 1, alternative: 'greater', min_size: 3, max_size: 0, alpha: 0.05, name: '' };
const r1 = mockEnrichmentRun(ORA_P, DE);
eq([r1.key, r1.info.name, r1.nSig, r1.info.enrichment.n_tests, r1.info.enrichment.lists.length], ['enrichment', 'Enrichment · ORA · GO BP', 42, 306, 6], 'run: key, automatic name, 42 significant of 306 tests, 6 lists');
eq(r1.info.enrichment.lists.map((l) => l.id).slice(0, 2), ['2_vs_rest|up', '2_vs_rest|down'], 'run: lists "contrast|direction"');
eq([Object.keys(r1.info.params).includes('collections'), r1.info.enrichment.has_go, r1.info.enrichment.de], [false, true, { key: DE.key, group_key: 'leiden' }], 'run: params without collections; has GO; the DE result');
const r1b = mockEnrichmentRun(ORA_P, DE);
eq([r1b.key, r1b.info.name], ['enrichment_2', 'Enrichment · ORA · GO BP (2)'], 'run again: numbered key, the name repeated with (2)');
await mock.call('result.delete', { key: 'enrichment_2' });
await results.reload();
eq(results.list.filter((r) => r.kind === 'enrichment').map((r) => r.key), ['enrichment'], 'results.list: the enrichment result merged; the deleted one gone');

let v = await mock.call('enrichment.view', { key: 'enrichment', significant_only: true, sort: 'q', limit: 50 });
eq([v.total, v.base, v.rows.length, v.rows.every((r, i, a) => i === 0 || a[i - 1].q <= r.q)], [42, 306, 42, true], 'view: significant rows by q ascending');
eq([v.dots.lists.length, v.dots.terms.length, v.dots.cells.length, v.dots.cells[0].length, v.bars.length, v.bars.every((b) => b.rows.length <= 8)], [6, 20, 20, 6, 6, true], 'view: dots 20 terms × 6 lists, bars per list up to 8');
eq([v.q_max >= 14, v.k_max], [true, 12], 'view: q_max and k_max');
v = await mock.call('enrichment.view', { key: 'enrichment', significant_only: false, list: '2_vs_rest|up', sort: 'genes', desc: true, limit: 5 });
eq([v.total, v.rows.length, v.rows[0].k, v.dots.lists], [51, 5, 12, ['2_vs_rest|up']], 'view: one list, by genes descending');
v = await mock.call('enrichment.view', { key: 'enrichment', significant_only: false, query: 'GO:0006954', limit: 50 });
eq([v.total, new Set(v.rows.map((r) => r.set_name)).size], [6, 1], 'view: search by GO id');
v = await mock.call('enrichment.view', { key: 'enrichment', leaf_only: true, significant_only: true, limit: 50 });
eq(v.rows.every((r) => r.leaf === true) && v.total === 42 - 4, true, 'view: Leaf terms only (4 non-leaf significant terms)');
const top = await mock.call('enrichment.top', { key: 'enrichment', n: 5 });
eq([top.lists.length, top.lists[0].rows.length, top.lists[1].rows.length, top.lists[0].rows[0].set_name], [6, 5, 0, 'response to type II interferon'], 'top: 5 per list, none for a down list');
const tab = await mock.call('enrichment.table', { key: 'enrichment', offset: 0, limit: 10 });
eq([tab.total, tab.rows.length, tab.columns.slice(0, 4), tab.columns.length], [306, 10, ['method', 'list', 'direction', 'effect'], 23], "table: sclab's columns, paged");

// ---------------------------------------------------------------- the view (plot tab)
const info = () => results.list.find((r) => r.key === 'enrichment');
openEnrichment('enrichment');
eq([plots.active?.kind, plots.label(plots.active)], ['enrichment', 'Enrichment · ORA · GO BP · Human + GO BP · T. gondii'], 'tab: opened, named after the result (colliding collections with their species)');
const tabs0 = plots.tabs.length;
openEnrichment('enrichment');
eq(plots.tabs.length, tabs0, 'tab: opening again focuses it');
const pa = clean(render(PlotArea, { props: {} }).body);
has(pa, 'aria-label="Close Enrichment · ORA · GO BP · Human + GO BP · T. gondii"', 'tab: ×');
// the narrow case: a long first name over six collections, a repeat. Only that name can be cut
{
  const LONG = 'Hallmark and curated signatures of the tumor microenvironment';
  const own = info();
  const many = { ...own, name: `${own.name} (2)`, enrichment: { ...own.enrichment, collections: [LONG, 'b', 'c', 'd', 'e', 'f'].map((short) => ({ id: short, short })) } };
  const short = results.shortTitle(many);
  plots.openEnrichment(own.key, many.name, short);
  eq([plots.label(plots.active), plots.tip(plots.active)], [`Enrichment · ${LONG} + 5 more (2)`, many.name], 'counted tab: the full name in its tooltip');
  const parts = new RegExp(`<span class="lead[^"]*">Enrichment · </span><span class="first[^"]*">${LONG}</span><span class="tail[^"]*"> \\+ 5 more \\(2\\)</span>`);
  const strip = clean(render(PlotArea, { props: {} }).body);
  eq([parts.test(strip), /class="tabwrap[^"]* counted[ "]/.test(strip)], [true, true], 'counted tab: the name apart from what follows it');
  const head = clean(render(EnrichmentView, { props: { info: many } }).body);
  eq([parts.test(/<h2 [^>]*>([\s\S]*?)<\/h2>/.exec(head)?.[1] ?? ''), head.includes(`<h2 class="name`), /<h2 [^>]*title="([^"]*)"/.exec(head)?.[1]], [true, true, many.name], "the view's heading: the same, the full name in its tooltip");
  const css = (await import('node:fs')).readFileSync(new URL('../src/lib/ui/results/ShortTitle.svelte', import.meta.url), 'utf8');
  eq([/\.lead,\s*\.tail \{\s*flex: 0 0 auto;/.test(css), /\.first \{[^}]*min-width: 0;[^}]*text-overflow: ellipsis;/.test(css)], [true, true], 'narrow: the name shrinks, the count does not');
  openEnrichment('enrichment');
}

await enrichmentViews.load('enrichment');
const view = () => clean(render(EnrichmentView, { props: { info: info() } }).body);
let h = view();
let t = text(h);
for (const s of ['Enrichment · ORA · GO BP', '6 lists · 306 tests · 42 significant', 'Export TSV', 'Significant only', 'Leaf terms only', 'All lists', 'leiden 2 · up', 'leiden 9 · down', 'Enrichment · ORA · GO BP · Human + GO BP · T. gondii', 'All collections', 'GO BP · Human', 'GO BP · T. gondii', '42 of 306', 'Plot', 'Dots', 'Bars', 'Top 20 terms by q', 'Genes found', '−log10 q', 'Not significant', 'Term', 'Odds ratio', 'q (all lists)', 'response to type II interferon'])
  has(t, s, 'view');
has(h, 'aria-label="Result actions"', 'view');
has(h, 'title="Genes found of the set size"', 'view: header tooltip');
has(h, 'title="q within the list and collection"', 'view: header tooltip');
has(h, 'title="q across every list and collection"', 'view: header tooltip');
has(h, 'aria-sort="ascending"', 'view: sorted by q ascending');
const deName = results.list.find((r) => r.key === DE.key)?.name ?? 'DE';
has(t, `${deName} · both · adjusted p below 0.05 · |log2 fold change| above 1.0 · one-sided · set size 3 or more · q below 0.05`, 'view: summary (the DE result\'s name)');
has(h, 'title="leiden 2 · up · 12 genes · q ', 'view: dot tooltip');
has(h, '<span class="rt', 'view: 6 lists, heads wider than a column: rotated');
hasNot(h, 'max-height', 'view: the plot has no height cap (at most 20 rows), so no vertical scrollbar');
{
  const css = (await import('node:fs')).readFileSync(new URL('../src/lib/ui/results/EnrichmentFigure.svelte', import.meta.url), 'utf8');
  const grid = /\n  \.grid \{([^}]*)\}/.exec(css)?.[1] ?? '';
  eq([/overflow-x:\s*auto/.test(grid), /overflow-y:\s*hidden/.test(grid), /scrollbar-gutter/.test(grid)], [true, true, false], 'Dots grid: scrolls sideways only, no gutter reserved');
}
has(h, 'title="No significant narrower term in this list"', 'view: leaf tag');
hasNot(t, 'Show more', 'view: 42 rows, all shown');

enrichmentViews.filter('enrichment', { sigOnly: false });
await enrichmentViews.load('enrichment');
t = text(view());
has(t, '306 of 306', 'all rows: count');
has(t, '50 of 306 shown · Show more', 'all rows: paging');
enrichmentViews.set('enrichment', { limit: enrichmentViews.get('enrichment').limit + 50 });
await enrichmentViews.load('enrichment');
has(text(view()), '100 of 306 shown', 'Show more: 50 more');

enrichmentViews.sortBy('enrichment', 'genes');
eq([enrichmentViews.get('enrichment').sort, enrichmentViews.get('enrichment').desc], ['genes', true], 'sort: Genes largest first');
enrichmentViews.sortBy('enrichment', 'genes');
eq(enrichmentViews.get('enrichment').desc, false, 'sort: toggles');

enrichmentViews.set('enrichment', { fig: 'bars' });
await enrichmentViews.load('enrichment');
h = view();
has(text(h), 'Top 8 terms per list', 'Bars: caption');
has(h, 'aria-label="Top terms per list by −log10 q"', 'Bars');
enrichmentViews.set('enrichment', { figOpen: false });
hasNot(text(view()), 'Top 8 terms per list', 'Plot collapsed');

enrichmentViews.filter('enrichment', { q: 'zzz' });
await enrichmentViews.load('enrichment');
enrichmentViews.set('enrichment', { figOpen: true });
t = text(view());
has(t, 'No terms match · Clear filters', 'empty: no match');
has(t, 'Nothing to plot · change the filters', 'empty: nothing to plot');
enrichmentViews.clearFilters('enrichment');
eq(enrichmentViews.get('enrichment').q, '', 'Clear filters');

// the inspector's top term: the full view on that list with the row expanded
openEnrichment('enrichment', { list: '2_vs_rest|up', expand: { collection: 'go_bp:builtin:GRCh38', set_id: 'GO:0006954' } });
eq([enrichmentViews.get('enrichment').list, enrichmentViews.get('enrichment').open, enrichmentViews.get('enrichment').sigOnly], ['2_vs_rest|up', '2_vs_rest|up|go_bp:builtin:GRCh38|GO:0006954', true], 'open with a term: list and row');
eq(results.sel, 'enrichment', 'open: the inspector\'s Results tab follows');
await enrichmentViews.load('enrichment');
h = view();
t = text(h);
has(t, 'Genes found · 12 of 180', 'expanded row');
has(t, 'Copy genes', 'expanded row');
has(h, 'aria-expanded="true"', 'expanded row');
has(h, 'title="Open LYZ in the gene plot"', 'gene chip tooltip');
const opened = info();
const row0 = enrichmentViews.shown('enrichment').rows.find((r) => r.set_id === 'GO:0006954');
await enrichmentViews.copyGenes(row0.genes);
eq([lastToast(), clip.split('\n').length], ['Copied 12 genes', 12], 'Copy genes: toast and clipboard');
enrichmentViews.openGene('LYZ', false);
eq([plots.active?.kind, plots.active?.gene], ['genes', 'LYZ'], 'gene chip: a Genes tab for the gene');
openEnrichment('enrichment');
eq(plots.active?.kind, 'enrichment', 'back to the result tab');

await enrichmentViews.exportTsv(opened);
eq([saved.at(-1), lastToast()], ['enrichment_ora_go_bp_human_go_bp_t_gondii.tsv', 'Exported enrichment_ora_go_bp_human_go_bp_t_gondii.tsv'], 'Export TSV: file and toast');

// ---------------------------------------------------------------- the inspector's compact view
await enrichmentViews.loadTop('enrichment');
h = clean(render(EnrichmentCompact, { props: { info: info() } }).body);
t = text(h);
for (const s of ['6 lists · 306 tests · 42 significant', 'Top terms · q', 'leiden 2 · up', 'response to type II interferon', 'No terms with q below 0.05', 'Open full view']) has(t, s, 'compact');
eq((h.match(/data-sc="row"/g) ?? []).length, 15, 'compact: 5 terms for each of the 3 up lists');

// ---------------------------------------------------------------- GSEA columns
const r2 = mockEnrichmentRun({ method: 'gsea', de_key: DE.key, rank_by: 'signed_p', nperm: 10000, seed: 0, min_size: 15, max_size: 500, alpha: 0.05, name: 'gsea' }, DE);
await results.reload();
eq([r2.key, r2.info.enrichment.lists.length], ['enrichment_gsea', 3], 'GSEA: key with the name, 3 lists');
await enrichmentViews.load('enrichment_gsea');
h = clean(render(EnrichmentView, { props: { info: results.list.find((r) => r.key === 'enrichment_gsea') } }).body);
t = text(h);
for (const s of ['3 lists ·', 'Leading edge', 'NES', 'ranked by signed p · 10,000 permutations · seed 0 · set size 15–500 · q below 0.05', '−']) has(t, s, 'GSEA');
has(h, 'title="Leading-edge genes of the set size"', 'GSEA: header tooltip');

// ---------------------------------------------------------------- nothing significant (a custom collection only)
const r3 = mockEnrichmentRun({ method: 'ora', alternative: 'greater', min_size: 3, max_size: 0, alpha: 0.05, name: '', collections: [{ id: 'gene_set:Markers', name: 'Bradyzoite markers' }], gene_lists: { 'Pasted genes': ['CD3E'] } }, null);
await results.reload();
eq([r3.key, r3.info.name, r3.nSig, r3.info.enrichment.has_go, r3.info.enrichment.de], ['enrichment_3', 'Enrichment · ORA · Bradyzoite markers', 0, false, null], 'nothing significant: run (key numbered: enrichment is taken; a new name is not)');
await enrichmentViews.load(r3.key);
h = clean(render(EnrichmentView, { props: { info: results.list.find((r) => r.key === r3.key) } }).body);
t = text(h);
has(t, 'No terms with q below 0.05 · Show all rows', 'nothing significant: empty line');
has(t, 'Gene lists · one-sided · set size 3 or more · q below 0.05', 'nothing significant: summary');
has(h, 'aria-disabled="true"', 'Leaf terms only off');
has(h, 'title="Needs GO terms"', 'Leaf terms only: why');
hasNot(t, 'custom set', 'nothing significant: no rows');
enrichmentViews.filter(r3.key, { sigOnly: false });
await enrichmentViews.load(r3.key);
t = text(clean(render(EnrichmentView, { props: { info: results.list.find((r) => r.key === r3.key) } }).body));
has(t, 'Bradyzoite markers custom set', 'Show all rows: the custom set with its id');
await enrichmentViews.loadTop(r3.key);
has(text(clean(render(EnrichmentCompact, { props: { info: results.list.find((r) => r.key === r3.key) } }).body)), 'Pasted genes No terms with q below 0.05', 'compact: none');

// ---------------------------------------------------------------- delete closes the tab
await results.remove(results.list.find((r) => r.key === 'enrichment'));
eq([plots.tabs.some((x) => x.kind === 'enrichment' && x.key === 'enrichment'), results.list.some((r) => r.key === 'enrichment')], [false, false], 'delete: result and its tab gone');

console.log(`ok ${n} checks`);
process.exit(0);
