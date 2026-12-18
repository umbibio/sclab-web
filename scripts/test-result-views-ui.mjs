// The Results tab's viewers (sclab dev76 result views; docs/contracts/sclab-dev76-ui.md §3) in node against the mock
// backend (src/lib/backend/mockDev76.ts: a QC run's views, a group of a 1,500-row table cut at 1,000, a figure and a
// note): Vite bundles the stores and the components as a server (SSR) build; they render to HTML with the same stores.
// No DOM, no Python, no plotly (it loads in the browser only). Checks:
//   - the Results list: an entry per History entry with views, by label with the plugin muted, among the results;
//   - table: "1,000 of 1,500 rows" with "Download all" (cut off), "N rows" with "Download CSV" (complete), the grid's
//     virtual window (a few rows drawn, the rest held by padding), the window's math;
//   - figure: full width, the layout's height else 420 px, the app's font and a clear background with the figure's own
//     colors, the mode bar reduced to Download PNG and Download SVG;
//   - markdown: 72ch prose, script / style / raw tags stripped, links only to http(s) / mailto, in a new tab, noopener;
//   - group: sections in order with headings, a nested group's smaller ones, deeper flattened, several views of one
//     entry, the jump list above more than 4 sections;
//   - the links: "View results" on the step panel's done line, "Results" on History rows with views, both opening
//     History & tables on Results with the entry shown.
//
//   node scripts/test-result-views-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'result-views-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/result-views-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, runtime, steps, results, resultViews, VIEWS_TEXT, MAX_ROWS, ui, openPending, openViews } = U;
const { renderMarkdown, safeUrl, FIGURE_HEIGHT, FIGURE_TEXT, figureConfig, figureHeight, figureLayout, imageName } = U;
const { JUMP_AFTER, PANE_TEXT, jumpList, paneSections, entryIcon, windowOf, FIRST_ROWS } = U;
const { ResultsPage, ViewsPane, ViewTable, ViewFigure, ViewMarkdown, HistoryTab, StepPanel } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const has = (html, s, what) => {
  n++;
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 3000)}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
/** the rendered HTML's text: comments and tags out, entities back, whitespace collapsed (no-break spaces kept) */
const text = (h) =>
  h
    .replace(/<!--[^]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t\n]+/g, ' ');
const count = (h, re) => (h.match(re) ?? []).length;
const bodyRows = (h) => count(h, /role="row" class="row body/g);

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary && steps.items.length, 'open');
ui.screen = 'workspace';
await results.reload();
await until(() => resultViews.entries.length === 1, 'views');

// ================================================================ the Results list
const qcEntry = resultViews.entries[0];
const qcv = qcEntry.views[0];
eq([qcEntry.entry, qcv.label, qcv.plugin], [0, 'QC metrics', 'mockplug'], 'the mock: QC metrics by mockplug at History entry 0');
let h = render(ResultsPage).body;
has(h, `data-views-item="0"`, 'the Results list: the History entry with views is an entry');
const item = h.match(/<button[^>]*data-views-item="0"[^]*?<\/button>/)[0];
eq([text(item).includes('QC metrics'), /class="meta[^"]*">mockplug</.test(item)], [true, true], 'listed by label, the plugin on the muted line');
eq(results.list.length, 0, 'the mock has no results of its own (DE, scType) here');
has(h, 'data-views="0"', 'no other result: the newest views show');

// ================================================================ table: cut off, Download all, virtual scrolling
h = render(ViewsPane, { props: { entry: qcEntry } }).body;
const t = text(h);
has(t, `${(1000).toLocaleString('en-US')} of 1,500 rows`, 'cut off: "1,000 of 1,500 rows"');
has(t, VIEWS_TEXT.downloadAll, '"Download all" next to it');
ok(!t.includes(VIEWS_TEXT.downloadCsv), 'no "Download CSV" for a cut-off table');
eq(MAX_ROWS, 1000, 'the list carries 1,000 rows of a table');
eq(bodyRows(h), FIRST_ROWS, `virtual scrolling: ${FIRST_ROWS} rows drawn before the box is measured`);
has(h, 'aria-rowcount="1000"', 'the grid knows every row it can scroll to');
const pad = h.match(/class="pad" aria-hidden="true" style="height:(\d+)px"/);
eq(pad && Number(pad[1]), (1000 - FIRST_ROWS) * 33, 'the rows not drawn are held by padding (no paging)');
ok(!/Previous rows|Next rows/.test(h), 'no paging buttons');
ok(!/class="hbtn(?! plain)/.test(h) && /class="hbtn plain/.test(h), 'the header is plain text (the rows are sclab’s order)');
// the window: rows in view and 10 more each side
eq(windowOf(1000, 0, 0, 33), { start: 0, end: FIRST_ROWS }, 'window: before measuring');
eq(windowOf(1000, 0, 330, 33), { start: 0, end: 20 }, 'window: at the top');
eq(windowOf(1000, 3300, 330, 33), { start: 90, end: 120 }, 'window: scrolled to row 100');
eq(windowOf(1000, 33000, 330, 33), { start: 990, end: 1000 }, 'window: at the bottom');
eq(windowOf(5, 0, 330, 33), { start: 0, end: 5 }, 'window: a short table, all of it');

// Download all fetches the full table (results.table) under its download name
const saved = [];
globalThis.URL.createObjectURL = () => 'blob:x';
globalThis.URL.revokeObjectURL = () => {};
globalThis.document = {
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
const calls = [];
const call0 = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = (m, p, o) => (calls.push([m, p]), call0(m, p, o));
eq(await resultViews.download(qcv, [0]), true, 'Download all');
eq([calls.map((c) => c[0]), calls[0][1].path, calls[0][1].format, saved], [['results.table'], [0], 'csv', ['qc_metrics.csv']], 'Download all: results.table as CSV, saved as qc_metrics.csv');

// a complete table: "N rows" and "Download CSV", saved from what it has
const small = { type: 'table', title: 'Top genes', columns: ['gene', 'score', 'n'], rows: [['CD3E', 1.2345, 12000], ['MS4A1', null, 3]], total_rows: 2, download_name: 'top_genes' };
const one = { step: 'Plug', result: 'r1', entry_index: 3, viewer: 'top', label: 'Top genes', plugin: null, view: small };
h = render(ViewTable, { props: { entry: one, path: [], view: small } }).body;
has(text(h), '2 rows', 'complete: "2 rows"');
has(text(h), VIEWS_TEXT.downloadCsv, 'complete: "Download CSV"');
ok(!text(h).includes(VIEWS_TEXT.downloadAll), 'complete: no "Download all"');
eq(bodyRows(h), 2, 'complete: both rows drawn');
has(text(h), '1.23', 'numbers as the results table shows them');
has(text(h), '12,000', 'whole numbers with separators');
has(text(h), '–', 'an empty cell');
calls.length = 0;
saved.length = 0;
eq(await resultViews.download(one, []), true, 'Download CSV');
eq([calls.length, saved], [0, ['top_genes.csv']], 'Download CSV: no call, saved under its download name');
runtime.backend.call = call0;

// a lone table fills the pane
const lone = { entry: 3, views: [one] };
h = render(ViewsPane, { props: { entry: lone } }).body;
ok(/class="pane[^"]*fill/.test(h) && /class="vt[^"]*fill/.test(h), 'a lone table fills the pane');

// ================================================================ figure
const fig = qcv.view.views[1];
eq(fig.type, 'figure', 'the QC group’s second view is a figure');
h = render(ViewFigure, { props: { view: fig, label: qcv.label } }).body;
has(h, 'style="height:320px"', 'the layout’s height');
eq([figureHeight({ data: [] }), figureHeight({ layout: { height: 'x' } }), FIGURE_HEIGHT], [420, 420, 420], 'no height in the layout: 420 px');
const own = {
  data: [{ type: 'bar', x: [1, 2], y: [3, 4], marker: { color: '#ff0000' } }],
  layout: { width: 900, height: 300, colorway: ['#123456'], font: { size: 14, color: '#000' }, paper_bgcolor: '#fff', plot_bgcolor: '#E5ECF6', template: { layout: { paper_bgcolor: '#fff', plot_bgcolor: '#E5ECF6', colorway: ['#636efa'] } } },
};
const lay = figureLayout(own, { font: 'Inter Variable, sans-serif', ink: '#1a1a1a' });
eq(['width' in lay, lay.autosize, lay.height], [false, true, 300], 'full width of the pane: no fixed width, autosize, its height');
eq([lay.font, lay.paper_bgcolor, lay.plot_bgcolor], [{ size: 14, color: '#1a1a1a', family: 'Inter Variable, sans-serif' }, 'rgba(0,0,0,0)', 'rgba(0,0,0,0)'], 'the app’s font, a clear background');
eq([lay.template.layout.paper_bgcolor, lay.template.layout.plot_bgcolor, lay.template.layout.colorway, lay.colorway], ['rgba(0,0,0,0)', 'rgba(0,0,0,0)', ['#636efa'], ['#123456']], 'the template’s background cleared, its colors and the figure’s colorway kept');
eq(own.layout.width, 900, 'the figure itself untouched');
const downloads = [];
const P = { Icons: { camera: { svg: '<svg/>' } }, downloadImage: (gd, o) => (downloads.push(o), Promise.resolve()) };
const cfg = figureConfig(P, imageName('Counts per cell'));
eq([cfg.displaylogo, cfg.responsive, cfg.modeBarButtons.length, cfg.modeBarButtons[0].map((b) => b.name)], [false, true, 1, [FIGURE_TEXT.png, FIGURE_TEXT.svg]], 'the mode bar: Download PNG and Download SVG only');
cfg.modeBarButtons[0][0].click({});
cfg.modeBarButtons[0][1].click({});
eq(downloads, [{ format: 'png', filename: 'Counts per cell' }, { format: 'svg', filename: 'Counts per cell' }], 'PNG and SVG under the figure’s title');
eq([imageName(null, 'QC metrics'), imageName('a/b: c')], ['QC metrics', 'a_b_ c'], 'image names: the title, else the label');

// ================================================================ markdown
const md = (s) => renderMarkdown(s);
eq(md('**1,500 cells** passed QC.'), '<p><strong>1,500 cells</strong> passed QC.</p>', 'bold');
eq(md('# Title\n\nSome *italic* and `x < y`'), '<h1>Title</h1>\n<p>Some <em>italic</em> and <code>x &lt; y</code></p>', 'heading, italic, code');
eq(md('- a\n- b\n\n1. one\n2. two'), '<ul><li>a</li><li>b</li></ul>\n<ol><li>one</li><li>two</li></ol>', 'lists');
eq(md('```\n<b>kept as text</b>\n```'), '<pre><code>&lt;b&gt;kept as text&lt;/b&gt;</code></pre>', 'a code block shows tags as text');
// no raw HTML
for (const [src, what] of [
  ['<script>alert(1)</script>Hello', 'script'],
  ['Hello<script>\nalert(1)\n\nfetch("x")\n</script>', 'script across blank lines'],
  ['<style>body{display:none}</style>Hello', 'style'],
  ['Hello<!-- <script>alert(1)</script> -->', 'comment'],
  ['<iframe src="https://x.test"></iframe>Hello', 'iframe'],
]) {
  const o = md(src);
  ok(!/<script|<style|<iframe|alert|fetch|display:none/i.test(o) && o.includes('Hello'), `stripped: ${what} (${o})`);
}
eq(md('<b>bold</b> <img src=x onerror="alert(1)"> <div onclick="x()">text</div>'), '<p>bold  text</p>', 'raw tags stripped, their text kept');
eq(md('a < b & c > d'), '<p>a &lt; b &amp; c &gt; d</p>', 'a lone < is text');
ok(!/<(?!\/?(p|h[1-6]|ul|ol|li|pre|code|blockquote|hr|br|strong|em|a)\b)/.test(md('<svg onload=alert(1)><a href="javascript:x">y</a><marquee>z</marquee>')), 'no tag but the renderer’s own');
// links
const L = '<a href="https://example.org/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">docs</a>';
eq(md('[docs](https://example.org/a?b=1&c=2)'), `<p>${L}</p>`, 'a link: new tab, rel noopener');
eq(md('<https://example.org>'), '<p><a href="https://example.org" target="_blank" rel="noopener noreferrer">https://example.org</a></p>', 'an autolink');
eq(md('[mail](mailto:a@b.org)').includes('href="mailto:a@b.org" target="_blank" rel="noopener noreferrer"'), true, 'mailto');
eq(md('[x](javascript:alert(1))'), '<p>x)</p>', 'javascript: no link, the text only');
eq(md('[x](data:text/html,hi)'), '<p>x</p>', 'data: no link');
eq(md('[x](https://a.test/"onmouseover="alert(1))').includes('href="https://a.test/&quot;onmouseover=&quot;alert(1"'), true, 'quotes in a URL stay inside href');
eq([safeUrl('https://a'), safeUrl('HTTP://a'), safeUrl('java\nscript:x'), safeUrl('/rel'), safeUrl('ftp://x')], ['https://a', 'HTTP://a', null, null, null], 'safe targets');
h = render(ViewMarkdown, { props: { text: 'See [docs](https://example.org) <script>alert(1)</script>' } }).body;
ok(/<div class="md[^"]*">/.test(h) && h.includes('target="_blank" rel="noopener noreferrer"') && !h.includes('<script'), 'the view: rendered, safe');

// ================================================================ group: sections, nesting, jump list
h = render(ViewsPane, { props: { entry: qcEntry } }).body;
eq(paneSections(qcEntry).map((s) => [s.title, s.level, s.view?.type ?? null]), [['Per-cell metrics', 1, 'table'], ['Counts per cell', 1, 'figure'], [null, 1, 'markdown']], 'the QC group: three sections in order');
ok(h.indexOf('Per-cell metrics') < h.indexOf('Counts per cell') && h.indexOf('Counts per cell') < h.indexOf('<strong>1,500 cells</strong>'), 'rendered in order');
eq(count(h, /<h4 class="h1/g), 2, 'level-1 headings (the titled sections)');
ok(!h.includes('<nav'), `${paneSections(qcEntry).length} sections: no jump list`);
eq(entryIcon(qcEntry), 'layout-grid', 'the list icon: the first view’s (a table)');
const leaf = (t) => ({ type: 'markdown', text: t });
const nested = {
  type: 'group',
  title: 'All',
  views: [
    { type: 'table', title: 'T1', columns: ['a'], rows: [[1]], total_rows: 1, download_name: null },
    { type: 'group', title: 'Inner', views: [leaf('i1'), { type: 'group', title: 'Deep', views: [leaf('d1'), { type: 'group', title: 'Deeper', views: [leaf('d2')] }] }] },
    { type: 'figure', title: 'F1', figure: { data: [] } },
    leaf('tail'),
  ],
};
const deepEntry = { entry: 5, views: [{ step: 'Plug', result: 'r5', entry_index: 5, viewer: 'v', label: 'Deep views', plugin: 'plug', view: nested }] };
const ds = paneSections(deepEntry);
eq(ds.map((s) => [s.title, s.level, s.view?.type ?? 'heading']), [
  ['T1', 1, 'table'],
  ['Inner', 1, 'heading'],
  [null, 2, 'markdown'],
  ['Deep', 2, 'heading'],
  [null, 2, 'markdown'],
  ['Deeper', 2, 'heading'],
  [null, 2, 'markdown'],
  ['F1', 1, 'figure'],
  [null, 1, 'markdown'],
], 'nesting: a nested group at level 2, anything deeper flattened into it');
h = render(ViewsPane, { props: { entry: deepEntry } }).body;
eq([count(h, /<h4 class="h1/g), count(h, /<h5 class="h2/g)], [3, 2], 'a nested group gets smaller headings');
eq(count(h, /data-level="2"/g), 5, 'level-2 sections');
has(h, `<nav class="jump`, `${ds.length} sections (> ${JUMP_AFTER}): a jump list`);
has(h, `aria-label="${PANE_TEXT.jump}"`, 'the jump list’s label');
const nav = h.match(/<nav[^]*?<\/nav>/)[0];
eq(text(nav).trim().split(/\s+/), ['T1', 'Inner', 'Deep', 'Deeper', 'F1'], 'the jump list: the titled sections, in order');
eq(count(nav, /class="jlink[^"]*\bsub\b/g), 2, "level-2 sections are marked (ink-2) in the list");
ok(ds.every((s) => h.includes(`id="${s.id}"`)), 'each section has the id the jump list scrolls to');
has(h, 'class="plugin', 'the pane title: label with the plugin muted');
eq(jumpList(ds.slice(0, JUMP_AFTER)).length, 0, `${JUMP_AFTER} sections: no jump list`);
// several views of one History entry: each a section by its label
const two = { entry: 7, views: [{ ...one, label: 'Table A', entry_index: 7 }, { step: 'Plug', result: 'r7', entry_index: 7, viewer: 'g', label: 'Group B', plugin: 'plug', view: { type: 'group', title: 'x', views: [leaf('b1'), { type: 'group', title: 'B2', views: [leaf('b2')] }] } }] };
eq(paneSections(two).map((s) => [s.title, s.level, s.path]), [['Top genes', 1, []], ['Group B', 1, []], [null, 2, [0]], ['B2', 2, [1]], [null, 2, [1, 0]]], 'several views: each a section, a group’s children at level 2');

// ================================================================ the links
// History: "Results" on the rows with views
h = render(HistoryTab).body;
const histLinks = [...h.matchAll(/<tr id="hist-([^"]+)"[^]*?<\/tr>/g)].filter((m) => m[0].includes('data-views-link="history"')).map((m) => m[1]);
eq(histLinks, ['e0'], 'History: "Results" on the QC row only');
has(text(h), VIEWS_TEXT.historyLink, 'History: the link reads "Results"');
// the step panel: "View results" on the done line after a run
const qcKey = steps.items.find((i) => i.step.name === 'qc').key;
steps.pick(qcKey);
await until(() => !!steps.panels[qcKey], 'qc panel');
eq(await steps.run(qcKey), true, 'QC ran');
await until(() => resultViews.entries.length === 2, 'the run’s views');
const last = dataset.summary.history.length - 1;
h = render(StepPanel, { props: {} }).body;
ok(!text(h).includes('Last run succeeded'), 'no "Last run succeeded" in the run area');
has(h, 'data-views-link="step"', 'the step’s link');
has(/<div class="strip[^>]*data-strip="done"[\s\S]*?<\/div>/.exec(h)?.[0] ?? '', VIEWS_TEXT.viewResults, 'the strip’s done state: "View results" on the right');
h = render(HistoryTab).body;
eq([...h.matchAll(/<tr id="hist-([^"]+)"[^]*?<\/tr>/g)].filter((m) => m[0].includes('data-views-link="history"')).map((m) => m[1]), ['e0', `e${last}`], 'History: the new run’s row has "Results" too');
// a step without views: no link
const pre = steps.items.find((i) => i.step.name === 'preprocess')?.key;
if (pre) {
  steps.pick(pre);
  await until(() => !!steps.panels[pre], 'preprocess panel');
  eq(await steps.run(pre), true, 'Preprocess ran');
  h = render(StepPanel, { props: {} }).body;
  ok(!h.includes('data-views-link'), 'a run without views: no "View results"');
}
// the links open History & tables on Results with the entry shown
ui.section = 'analyze';
ui.secTab = 'history';
openViews(last);
eq([ui.section, ui.secTab, resultViews.sel], ['data', 'results', last], 'a link: History & tables, Results, the run’s entry');
h = render(ResultsPage).body;
has(h, `data-views="${last}"`, 'the Results tab shows the run’s views');
ok(/<button[^>]*class="item[^"]* on"[^>]*data-views-item="\d+"/.test(h) && h.match(/class="item[^"]* on"[^>]*data-views-item="(\d+)"/)[1] === String(last), 'its list entry is marked');
eq(h.indexOf(`data-views-item="${last}"`) < h.indexOf('data-views-item="0"'), true, 'newest first');
openViews(0);
has(render(ResultsPage).body, 'data-views="0"', 'the History row’s link: that entry');
resultViews.pick(99);
eq(resultViews.sel, 0, 'an entry without views is not picked');

console.log(`test-result-views-ui: ${n} checks passed`);
process.exit(0);
