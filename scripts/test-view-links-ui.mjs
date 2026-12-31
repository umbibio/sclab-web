// View links in the app (state/viewLinks.svelte.ts, ViewLinkBanner, the Copy link buttons; docs/contracts/view-links.md)
// in node on the mock backend: an SSR build, so the components render to HTML with the same stores. Synthetic data
// only; no DOM, no Python. The effect that applies a waiting link runs viewLinks.maybeApply(): called here as it would.
// Checks:
//   - reading: the fragment read once, the address cleaned (replaceState: path and query kept); hashchange the same;
//     another fragment left alone; a newer version and an unreadable link: their toasts;
//   - no dataset: the banner "Link to a view of <name> · open it to apply" with Open… (the loader's file source) and
//     Dismiss; it applies once a dataset of that name opens, in a NEW tab, "Opened linked view";
//   - another dataset: "… · a different dataset is open" with Apply here, Open… (Open dataset…) and Dismiss;
//   - a new tab each time (even for a view an open tab shows), existing tabs untouched;
//   - same name, another fingerprint: "· file differs from the linked one"; missing fields left out and named;
//   - the selection: a rule replaces it ("· selection replaced", Undo puts it back), as the same rule (filters and
//     shape); none before: no Undo; a missing selection column drops it and is named; not_in as a subtracted part;
//   - Genes links: a new Genes tab; copy from a plot tab, a Genes tab and a pinned view; "Link copied", "selection
//     left out (cell mask)", "(too long)", "Can't copy · clipboard blocked"; the buttons in the toolbars and cards.
//
//   node scripts/test-view-links-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'view-links-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/view-links-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const setHash = (h) => {
  location.hash = h;
  location.href = `${ORIGIN}/?backend=mock${h}`;
};
const replaced = [];
globalThis.history = {
  state: null,
  replaceState(_s, _t, url) {
    replaced.push(url);
    location.hash = '';
    location.href = `${ORIGIN}${url}`;
  },
};
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, documentElement: {} };
let clip = null;
const clipboard = (fail = false) =>
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => (fail ? Promise.reject(new Error('denied')) : void (clip = t)) } }, configurable: true });
clipboard();

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, runtime, steps, ui, picker, toasts, views, plotData, openPending, plots, MAIN, autoDataKey, selection, toFilterParams, modeOf } = U;
const { viewLinks, datasetFingerprint, VIEW_LINK_TEXT: T, encodeFragment, decodeFragment } = U;
const { ViewLinkBanner, GenesPlot, ViewsPanel, PlotArea } = U;

let n = 0;
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) && !ArrayBuffer.isView(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));
const eq = (got, want, what) => {
  n++;
  const a = canon(got);
  const b = canon(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const has = (html, s, what) => {
  n++;
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 2000)}`);
};
const hasnt = (html, s, what) => {
  n++;
  if (html.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const last = () => toasts.msgs[toasts.msgs.length - 1];
const lastText = () => last()?.text;
const section = (s) => console.log(`ok ${s}`);
const link = (l) => `#${encodeFragment({ fp: '', ...l })}`;
const tabsJson = () => JSON.stringify(plots.tabs);
const html = (C, props) => render(C, props ? { props } : undefined).body;

await runtime.boot();

// ================================================================ reading the fragment, no dataset open
{
  eq([ui.screen, datasets.none], ['picker', true], 'start: the picker, no dataset');
  setHash(link({ kind: 'plot', name: 'pbmc', plot: { color: 'leiden' } }));
  viewLinks.read();
  eq(replaced, ['/?backend=mock'], 'read once, the address cleaned (path and query kept)');
  eq(location.hash, '', 'no fragment left');
  eq(viewLinks.pending?.name, 'pbmc', 'the link waits for its dataset');
  eq(viewLinks.banner, { text: 'Link to a view of pbmc · open it to apply', other: false }, 'the banner: open it to apply');
  let h = html(ViewLinkBanner);
  has(h, 'Link to a view of pbmc · open it to apply', 'the banner renders its text');
  has(h, 'data-link-banner="none"', 'the no-dataset banner');
  has(h, `data-link-act="open">${T.open}</button>`, 'Open…');
  has(h, `data-link-act="dismiss">${T.dismiss}</button>`, 'Dismiss');
  hasnt(h, 'data-link-act="apply"', 'no Apply here without a dataset');
  picker.tab = 's3';
  viewLinks.openDialog();
  eq(picker.tab, 'local', 'Open… with no dataset: the open dialog on its file source');
  viewLinks.dismiss();
  eq([viewLinks.pending, viewLinks.banner, html(ViewLinkBanner).includes('data-link-banner')], [null, null, false], 'Dismiss: the banner goes');

  // a newer version, an unreadable link, another fragment
  const before = toasts.msgs.length;
  setHash('#v=3&view=e30');
  viewLinks.read();
  eq([last().kind, lastText(), viewLinks.pending, replaced.length], ['warning', 'This link needs a newer sclab-web · reload to update', null, 2], 'v=3: newer version, address cleaned');
  setHash('#v=1&view=%%%');
  viewLinks.read();
  eq([last().kind, lastText(), viewLinks.pending, replaced.length], ['error', "Can't read this link", null, 3], 'unreadable: its toast, address cleaned');
  setHash('#section-2');
  viewLinks.read();
  eq([toasts.msgs.length, replaced.length, location.hash], [before + 2, 3, '#section-2'], 'another fragment: left alone, no toast');

  // hashchange: the same as startup
  const listeners = {};
  globalThis.window = { addEventListener: (k, f) => (listeners[k] = f) };
  setHash('');
  viewLinks.start();
  ok(typeof listeners.hashchange === 'function', 'start listens to hashchange');
  setHash(link({ kind: 'plot', name: 'pbmc', plot: {} }));
  listeners.hashchange();
  eq([viewLinks.pending?.name, replaced.length], ['pbmc', 4], 'hashchange: read and cleaned');
  viewLinks.dismiss();
  section('reading the fragment, the no-dataset banner');
}

// ================================================================ a link waiting for its dataset applies once it opens
let NAME;
{
  // the mock opens "mock_pbmc"
  setHash(link({ kind: 'plot', name: 'mock_pbmc', plot: { data_key: 'X_pca', selected_axes_1: 'X_PCA 2', selected_axes_2: 'X_PCA 3', color: 'stage' } }));
  viewLinks.read();
  await dataset.prepare({ kind: 'url', url: 'http://example.test/data/mock_pbmc.h5ad' });
  await openPending(null);
  await until(() => dataset.summary && !dataset.pending && !steps.busy, 'open');
  NAME = datasets.current.name;
  eq(NAME, 'mock_pbmc', 'the dataset is named mock_pbmc');
  eq(viewLinks.banner, null, 'a dataset of that name: no banner');
  const tabs0 = plots.tabs.length;
  await viewLinks.maybeApply();
  eq(viewLinks.pending, null, 'applied');
  eq(plots.tabs.length, tabs0 + 1, 'a new tab');
  const t = plots.active;
  eq([t.kind, t.controls.data_key, t.controls.selected_axes_1, t.controls.selected_axes_2, t.controls.color], ['color', 'X_pca', 'X_PCA 2', 'X_PCA 3', 'stage'], 'the linked view, in view');
  eq([lastText(), last().kind, last().act], ['Opened linked view', 'success', null], 'toast "Opened linked view"');
  eq(ui.section, 'analyze', 'Analyze');
  section('the link applies when its dataset opens');
}

const FP = await datasetFingerprint(datasets.current);
ok(/^[0-9a-f]{8}$/.test(FP), `the dataset has a fingerprint (${FP})`);

// ================================================================ a new tab each time, existing tabs untouched
{
  const l = { kind: 'plot', name: NAME, fp: FP, plot: { data_key: 'X_umap', selected_axes_1: 'X_UMAP 1', selected_axes_2: 'X_UMAP 2', color: 'leiden' } };
  plots.focus(MAIN);
  plots.pickColumn('leiden', true); // an open tab showing the same view
  const before = tabsJson();
  const n0 = plots.tabs.length;
  setHash(link(l));
  viewLinks.read();
  await viewLinks.maybeApply();
  setHash(link(l));
  viewLinks.read();
  await viewLinks.maybeApply();
  eq(plots.tabs.length, n0 + 2, 'the same link twice: two new tabs (an open tab showing the view is not reused)');
  eq(JSON.stringify(plots.tabs.slice(0, n0)), before, 'existing tabs untouched');
  eq(plots.current, plots.tabs[plots.tabs.length - 1].id, 'the newest is in view');
  eq(lastText(), 'Opened linked view', 'same name and fingerprint: no note');

  // same name, another fingerprint
  setHash(link({ ...l, fp: 'ffffffff' }));
  viewLinks.read();
  await viewLinks.maybeApply();
  eq([lastText(), last().kind], ['Opened linked view · file differs from the linked one', 'warning'], 'another fingerprint: applied, the toast says so');

  // fields the dataset lacks: left out, named once
  const n1 = plots.tabs.length;
  setHash(link({ kind: 'plot', name: NAME, fp: FP, plot: { data_key: 'X_tsne', selected_axes_1: 'X_TSNE 1', selected_axes_2: 'X_TSNE 2', gene: { gene: 'NOTAGENE1', layer: 'counts', colorscale: null } } }));
  viewLinks.read();
  await viewLinks.maybeApply();
  eq(plots.tabs.length, n1 + 1, 'missing fields: the tab opens anyway');
  const t = plots.active;
  eq([t.controls.data_key, t.controls.gene], [autoDataKey(dataset.summary), null], 'the missing basis: the data’s own; the missing gene: no gene');
  eq([lastText(), last().kind], ['Opened linked view · not in this dataset: X_tsne, NOTAGENE1', 'warning'], 'one toast names them');
  setHash(link({ kind: 'plot', name: NAME, fp: FP, plot: { data_key: 'metadata', selected_axes_1: 'total_counts', selected_axes_2: 'gone_axis', color: 'gone_color', gene: { gene: 'CD3E', layer: 'no_layer', colorscale: null }, n_dimensions: '1D', dist: { v: 'obs:gone_var', layer: null, hist: 'hist', bins: 'auto', group: 'gone_group', gkind: 'violin', split: 'stage' } } }));
  viewLinks.read();
  await viewLinks.maybeApply();
  const c = plots.active.controls;
  eq([c.data_key, c.selected_axes_1, c.color, c.gene, c.n_dimensions, c.dist.v, c.dist.group, c.dist.split], ['metadata', 'total_counts', null, { gene: 'CD3E', layer: null, colorscale: null }, '1D', '', null, 'stage'], 'missing axis, color, layer, 1D variable and group left out; the rest kept');
  eq(lastText(), 'Opened linked view · not in this dataset: gone_axis, gone_color, no_layer, gone_var, gone_group', 'each named once, in order');
  section('a new tab each time; fingerprint and missing fields');
}

// ================================================================ another dataset open: Apply here
{
  setHash(link({ kind: 'plot', name: 'other_dataset', fp: '12345678', plot: { data_key: 'X_umap', selected_axes_1: 'X_UMAP 1', selected_axes_2: 'X_UMAP 2', color: 'is_doublet' } }));
  viewLinks.read();
  eq(viewLinks.banner, { text: 'Link to a view of other_dataset · a different dataset is open', other: true }, 'the banner: a different dataset is open');
  eq(await viewLinks.maybeApply(), null, 'another name: it waits');
  const h = html(ViewLinkBanner);
  has(h, 'data-link-banner="other"', 'the other-dataset banner');
  ok(/data-sc="btn-secondary" data-link-act="apply"[^>]*>Apply here<\/button>/.test(h), 'Apply here (secondary)');
  has(h, `data-link-act="open">${T.open}</button>`, 'Open…');
  has(h, `data-link-act="dismiss">${T.dismiss}</button>`, 'Dismiss');
  ok(h.indexOf('data-link-act="apply"') < h.indexOf('data-link-act="open"') && h.indexOf('data-link-act="open"') < h.indexOf('data-link-act="dismiss"'), 'in order: Apply here, Open…, Dismiss');
  // Open…: Open dataset… (the loader); the banner stays over it
  viewLinks.openDialog();
  eq([datasets.loaderOpen, datasets.loader], [true, true], 'Open…: the loader (Open dataset…)');
  eq(viewLinks.banner?.other, true, 'the banner stays while the loader shows');
  datasets.loaderOpen = false;
  const before = tabsJson();
  const n0 = plots.tabs.length;
  await viewLinks.applyPending(true);
  eq(plots.tabs.length, n0 + 1, 'Apply here: a new tab');
  eq(JSON.stringify(plots.tabs.slice(0, n0)), before, 'existing tabs untouched');
  eq(plots.active.controls.color, 'is_doublet', 'its state');
  eq([lastText(), viewLinks.pending, viewLinks.banner], ['Opened linked view', null, null], 'Apply here: no fingerprint note, the banner goes');
  section('another dataset: Apply here, Open…');
}

// ================================================================ the selection
const id = () => plotData.dataId();
const settle = async (cols) => {
  selection.fetch(id(), cols);
  await until(() => !selection.pending && cols.every((c) => selection.dataOf(c)), `values of ${cols}`);
};
{
  // the user has a selection: leiden = 3
  selection.clear();
  selection.addFilter('leiden');
  selection.toggleValue('leiden', '3');
  await settle(['leiden']);
  const mine = selection.current;
  ok(mine && mine.count > 0, 'a selection of mine (leiden = 3)');
  const mineParams = toFilterParams(mine);
  const rule = {
    filters: { leiden: { isin: ['0', '1', '2'] }, total_counts: { ge: 1000 }, is_doublet: { isin: [false] }, stage: { not_in: ['S1'] } },
    shape: { type: 'box', basis: 'X_umap', dims: [0, 1], x: [-5, 5], y: [-5, 5] },
  };
  setHash(link({ kind: 'plot', name: NAME, fp: FP, plot: { color: 'leiden' }, sel: rule }));
  viewLinks.read();
  await viewLinks.maybeApply();
  await settle(['leiden', 'total_counts', 'is_doublet']);
  const t = last();
  eq([t.text, t.act?.label], ['Opened linked view · selection replaced', 'Undo'], '"selection replaced" with Undo');
  const sel = selection.current;
  eq(modeOf(sel), 'code', 'the linked selection is a rule');
  const params = toFilterParams(sel);
  eq(params.filters, rule.filters, 'the same filters back (isin, ge, a boolean, not_in)');
  eq(params.shape, rule.shape, 'the same box on UMAP');
  eq(sel.shapes.map((s) => [s.op, s.shape.type, s.on]), [['set', 'box', 'UMAP'], ['sub', 'cats', 'stage']], 'parts: the box, then stage subtracted');
  // Undo puts mine back
  toasts.act(t.id);
  eq(toFilterParams(selection.current), mineParams, 'Undo: my selection back');

  // no selection before: no Undo
  selection.clear();
  setHash(link({ kind: 'plot', name: NAME, fp: FP, plot: {}, sel: { filters: { leiden: { isin: ['5'] } }, shape: null } }));
  viewLinks.read();
  await viewLinks.maybeApply();
  eq([lastText(), last().act], ['Opened linked view', null], 'no selection before: nothing replaced, no Undo');
  await settle(['leiden']);
  eq(toFilterParams(selection.current).filters, { leiden: { isin: ['5'] } }, 'the selection: the link’s');

  // a column the data lacks: the selection is dropped and named, mine stays
  const keep = toFilterParams(selection.current);
  setHash(link({ kind: 'plot', name: NAME, fp: FP, plot: {}, sel: { filters: { leiden: { isin: ['1'] }, gone_col: { isin: ['a'] } }, shape: { type: 'box', basis: 'X_gone', dims: [0, 1], x: [0, 1], y: [0, 1] } } }));
  viewLinks.read();
  await viewLinks.maybeApply();
  eq(lastText(), 'Opened linked view · not in this dataset: gone_col, X_gone', 'a missing selection column and basis: named');
  eq(toFilterParams(selection.current), keep, 'the selection left as it was');
  // a numeric filter on a categorical column (a crafted link): dropped the same way
  setHash(link({ kind: 'plot', name: NAME, fp: FP, plot: {}, sel: { filters: { leiden: { between: [0, 3] } }, shape: null } }));
  viewLinks.read();
  await viewLinks.maybeApply();
  eq(lastText(), 'Opened linked view · not in this dataset: leiden', 'a filter the column can’t take: dropped and named');
  section('the selection: replaced with Undo, missing columns');
}

// ---------------------------------------------------------------- missing values in a link (isna, notna, isin with na)
{
  // cells without a stage: read by the backend before plotData has the column of this dataset state
  const col = runtime.backend.obsFrame.cols.find((c) => c.name === 'stage');
  const stages = [...col.values];
  for (let i = 0; i < 20; i++) col.values[i] = null;
  const nNull = col.values.filter((v) => v === null).length;
  plotData.reset(); // the column was read before: read it again
  selection.clear();
  const open = async (filters) => {
    selection.clear();
    setHash(link({ kind: 'plot', name: NAME, fp: FP, plot: {}, sel: { filters, shape: null } }));
    viewLinks.read();
    await viewLinks.maybeApply();
    await settle(['stage']);
    eq(modeOf(selection.current), 'code', 'a rule');
    eq(toFilterParams(selection.current).filters, filters, `the same filters back: ${JSON.stringify(filters)}`);
    return selection.current;
  };
  const total = dataset.summary.n_obs;
  eq((await open({ stage: { isna: true } })).count, 20, 'isna: the cells without a stage');
  eq((await open({ stage: { notna: true } })).count, total - 20, 'notna: all the others');
  const early = col.values.filter((v) => v === 'E6.5').length;
  eq((await open({ stage: { isin: ['E6.5'], na: true } })).count, early + 20, 'isin with na: both');
  eq(nNull, 20, 'cells without a value');
  col.values.splice(0, col.values.length, ...stages);
  plotData.reset();
  section('the selection: missing values');
}

// ================================================================ Genes links
{
  const n0 = plots.tabs.length;
  const before = tabsJson();
  setHash(link({ kind: 'genes', name: NAME, fp: FP, genes: { gene: 'CD3E', layer: 'counts', x: 'stage', split: '', cells: 'all', o: { mark: 'strip', fit: 'none', period: null } } }));
  viewLinks.read();
  await viewLinks.maybeApply();
  eq(plots.tabs.length, n0 + 1, 'a Genes link: a new tab');
  eq(JSON.stringify(plots.tabs.slice(0, n0)), before, 'existing tabs untouched');
  const g = plots.active;
  eq([g.kind, g.gene, g.layer, g.x, g.split, g.o.mark, g.fitHand], ['genes', 'CD3E', 'counts', 'stage', '', 'strip', true], 'the Genes tab’s settings');
  eq(lastText(), 'Opened linked view', 'its toast');
  setHash(link({ kind: 'genes', name: NAME, fp: FP, genes: { gene: 'NOTAGENE2', layer: null, x: 'gone_x', split: 'gone_split', cells: 'all', o: { fit: 'none', period: null } } }));
  viewLinks.read();
  await viewLinks.maybeApply();
  eq([plots.active.kind, plots.active.gene], ['genes', ''], 'a missing gene: Choose a gene');
  eq(lastText(), 'Opened linked view · not in this dataset: NOTAGENE2, gone_x, gone_split', 'named');
  section('Genes links');
}

// ================================================================ copying a link
{
  const fragOf = (url) => decodeFragment(url.slice(url.indexOf('#')));
  selection.clear();
  plots.focus(MAIN);
  clip = null;
  eq(await viewLinks.copy({ kind: 'plot', controls: plots.mainControls }), true, 'copy the main plot');
  ok(clip.startsWith(`${ORIGIN}/?backend=mock#v=1&name=${encodeURIComponent(NAME)}&view=`), `the app’s address with the fragment, the dataset's name readable (${clip.slice(0, 60)}…)`);
  ok(!clip.includes('example.test') && !clip.includes('/data/'), 'no source URL or path in the link');
  eq([lastText(), last().kind], ['Link copied', 'success'], '"Link copied"');
  let d = fragOf(clip);
  eq([d.ok, d.link.kind, d.link.name, d.link.fp, d.link.sel], [true, 'plot', NAME, FP, undefined], 'kind, name, fingerprint, no selection');
  eq(d.link.plot.data_key, plots.mainControls.data_key, 'the basis');

  // a rule selection goes along
  selection.addFilter('leiden');
  selection.toggleValue('leiden', '2');
  await settle(['leiden']);
  await viewLinks.copy({ kind: 'plot', controls: plots.mainControls });
  d = fragOf(clip);
  eq([lastText(), d.link.sel], ['Link copied', { filters: { leiden: { isin: ['2'] } }, shape: null }], 'a rule: in the link');

  // a cell mask is left out
  selection.clear();
  const total = dataset.summary.n_obs;
  const cells = new Uint8Array(total);
  for (let i = 0; i < total; i += 3) cells[i] = 1;
  selection.apply({ op: 'set', shape: { type: 'range', column: null, lo: 0, hi: 1, text: 'PC1 0–1' }, on: 'PC1', exact: false, why: 'PC range' }, cells);
  eq(modeOf(selection.current), 'mask', 'a PC range: a cell mask');
  await viewLinks.copy({ kind: 'plot', controls: plots.mainControls });
  eq([lastText(), fragOf(clip).link.sel], ['Link copied · selection left out (cell mask)', undefined], 'a cell mask: left out, said so');

  // a rule too long for a link: left out
  selection.clear();
  const poly = Array.from({ length: 3000 }, (_, i) => [Math.cos(i / 400) * 9.87654321, Math.sin(i / 400) * 9.87654321]);
  selection.apply({ op: 'set', shape: { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: poly }, on: 'UMAP', exact: true }, cells);
  eq(modeOf(selection.current), 'code', 'a 3,000-vertex lasso: a rule');
  await viewLinks.copy({ kind: 'plot', controls: plots.mainControls });
  eq([lastText(), fragOf(clip).link.sel], ['Link copied · selection left out (too long)', undefined], 'too long: left out, said so');
  selection.clear();

  // a Genes tab
  const g = plots.tabs.find((t) => t.kind === 'genes' && t.gene === 'CD3E');
  await viewLinks.copy({ kind: 'genes', tab: g });
  d = fragOf(clip);
  eq([d.link.kind, d.link.genes.gene, d.link.genes.layer, d.link.genes.x, d.link.genes.o.mark], ['genes', 'CD3E', 'counts', 'stage', 'strip'], 'a Genes tab’s link');
  // a copied link opens as it was copied
  const n0 = plots.tabs.length;
  setHash(clip.slice(clip.indexOf('#')));
  viewLinks.read();
  await viewLinks.maybeApply();
  eq([plots.tabs.length, plots.active.gene, plots.active.x, plots.active.o.mark, lastText()], [n0 + 1, 'CD3E', 'stage', 'strip', 'Opened linked view'], 'the copied Genes link opens the same tab');

  // a pinned view (the Views tab): its state, never the selection
  selection.addFilter('leiden');
  selection.toggleValue('leiden', '2');
  await settle(['leiden']);
  const v = views.pinned[0];
  ok(v, 'the mock has pinned views');
  await viewLinks.copyView(v.id);
  d = fragOf(clip);
  eq([lastText(), d.link.kind, d.link.sel], ['Link copied', 'plot', undefined], 'a pinned view: its link, no selection');
  eq(d.link.plot.data_key ?? 'metadata', v.spec.controls.data_key ?? 'metadata', 'the view’s basis');

  // the clipboard refused
  clipboard(true);
  eq(await viewLinks.copy({ kind: 'plot', controls: plots.mainControls }), false, 'clipboard blocked');
  eq([lastText(), last().kind], ["Can't copy · clipboard blocked", 'error'], 'its toast');
  clipboard();
  selection.clear();
  section('copying: plot, Genes tab, pinned view, mask, too long, blocked');
}

// ================================================================ the buttons
{
  const g = plots.tabs.find((t) => t.kind === 'genes' && t.gene === 'CD3E');
  let h = html(GenesPlot, { tab: g });
  ok(/data-copy-link="genes" aria-label="Copy link to this view" title="Copy link to this view"/.test(h), 'the Genes tab’s toolbar: Copy link to this view');
  ok(h.indexOf('aria-label="Pin view"') < h.indexOf('data-copy-link="genes"') && h.indexOf('data-copy-link="genes"') < h.indexOf('aria-label="Save figure"'), 'next to Pin');
  plots.focus(MAIN);
  h = html(PlotArea);
  ok(/data-copy-link="plot" aria-label="Copy link to this view" title="Copy link to this view"/.test(h), 'the plot tab’s toolbar: Copy link to this view');
  ok(h.indexOf('aria-label="Pin view"') < h.indexOf('data-copy-link="plot"'), 'after Pin');
  h = html(ViewsPanel);
  const cards = (h.match(/data-copy-link="view"/g) ?? []).length;
  eq(cards, views.pinned.length, 'each pinned view’s card: Copy link');
  ok(/data-copy-link="view" aria-label="Copy link to [^"]+" title="Copy link"/.test(h), 'labelled Copy link');
  section('the buttons');
}

console.log(`test-view-links-ui: ${n} checks passed`);
process.exit(0);
