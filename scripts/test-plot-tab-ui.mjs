// The Inspector's Plot tab (docs/contracts/plot-tab.md) in node on the mock backend: an SSR build, so PlotControls
// renders to HTML with the same stores; a side switch runs what the segmented buttons run (plotTab.ts through
// plots.setSides). Synthetic data only; no DOM, no Python. Checks, per spec item:
//   §3 sections in order Axes, Color, "More options" (collapsed; "More options · 2 set"); 1D keeps its Distribution
//      section; Dimensions after Basis (3D hidden under 3 components, opened by itself, 2D kept per basis, 1D kept,
//      links' and saved views' dimensions kept); Axes "Embedding | Metadata" (Basis, X and Y, Z in 3D, no scales; metadata: X and Y columns with their
//      scale beside each); Color "Metadata | Gene" (Column with "None"; categories: "Labels on plot"; numbers: Color
//      scale and Colormap; Gene: search, Layer, Color scale, Colormap, "Draw high values on top"); each side remembers
//      its last values; More options holds Size and Appearance;
//   §4 "Labels on plot" for categorical columns only, disabled over 40 ("40 categories at most"); saved with the view
//      (pin, the uns views store, restore), in view links (build, read, apply); old views and links load with it off;
//      a pinned view's figure (Views tab PNG) and its SVG carry the labels.
//
//   node scripts/test-plot-tab-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'plot-tab-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/plot-tab.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'tab.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
/** a canvas whose 2D context measures text at 6 px a character and records nothing else (with a WebGL2 to report) */
function fakeCanvas() {
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : k === 'measureText' ? (s) => ({ width: String(s).length * 6 }) : () => ({ addColorStop() {} })), set: (t, k, v) => ((t[k] = v), true) });
  return { width: 300, height: 150, getContext: (k) => (k === 'webgl2' ? { getExtension: () => null } : ctx), toDataURL: () => 'data:image/png;fake', toBlob: (cb) => cb(new Blob(['png'])) };
}
globalThis.document = { createElement: (tag) => (tag === 'canvas' ? fakeCanvas() : { click() {}, remove() {} }), body: { appendChild() {} }, documentElement: {}, getElementById: () => null };
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
URL.createObjectURL = () => 'blob:fake';
URL.revokeObjectURL = () => {};

const U = await import(pathToFileURL(join(out, 'tab.js')).href);
const { render, dataset, runtime, steps, openPending, plots, MAIN, freshControls, withScales, plotData, coordsRequest, views, controlsOf, specOf, viewLinks, decodeFragment, encodeFragment, ui } = U;
const { withAxesSide, withColorSide, PLOT_TAB_TEXT: T, LABELS_TEXT, viewFigure, figureSvg, readTheme, PlotControls } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};
const ok = (c, what) => eq(!!c, true, what);
const at = (html, needle) => {
  const i = html.indexOf(needle);
  if (i < 0) throw new Error(`FAILED: "${needle}" not rendered in\n${html.slice(0, 3000)}`);
  return i;
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const pc = () => render(PlotControls, {}).body.replace(/<!--[^>]*-->/g, '');
/** the segmented control `label`'s buttons: [side, checked, disabled] */
const seg = (h, label) => {
  const s = h.slice(at(h, `aria-label="${label}"`), h.indexOf('</div>', at(h, `aria-label="${label}"`)));
  return [...s.matchAll(/data-side="(\w+)" aria-checked="(\w+)"(?: aria-disabled="(\w+)")?/g)].map((m) => [m[1], m[2] === 'true', m[3] === 'true']);
};
const selectOf = (h, name) => h.slice(at(h, `name="${name}"`), h.indexOf('</select>', at(h, `name="${name}"`)));
const optionsOf = (h, name) => [...selectOf(h, name).matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</g)].map((m) => m[2]);
const selected = (h, name) => /<option value="([^"]*)" selected/.exec(selectOf(h, name))?.[1] ?? null;
/** the side switch, as the segmented buttons run it */
const axesTo = (side) => {
  const r = withAxesSide(plots.shownControls, side, plots.shownSides, dataset.summary);
  plots.setSides(r.mem, r.controls);
};
const colorTo = (side) => {
  const r = withColorSide(plots.shownControls, side, plots.shownSides);
  plots.setSides(r.mem, r.controls);
};
const fresh = () => {
  plots.reset();
  plots.current = MAIN;
};

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/data/mock_pbmc.h5ad' });
await openPending(null);
await until(() => dataset.summary && !dataset.pending && !steps.busy, 'open');

// ================================================================ §3 sections and their order
{
  fresh();
  let h = pc();
  const legends = [...h.matchAll(/<legend[^>]*>([^<]*)</g)].map((m) => m[1]);
  eq(legends, ['Axes', 'Color'], 'sections: Axes, then Color');
  ok(at(h, '<legend') < at(h, 'aria-label="More options"') && h.lastIndexOf('<legend') < at(h, 'aria-label="More options"'), '"More options" after Color');
  ok(h.includes('class="morebtn svelte-') && /aria-expanded="false"[^>]*>.*?More options<\/button>/.test(h), '"More options" collapsed, its header plain with defaults');
  ok(!h.includes('Marker size') && !h.includes('name="plot-opacity"'), 'collapsed: Size and Appearance hidden');
  plots.update({ marker_size: 2, marker_opacity: 0.5 });
  ok(pc().includes('More options · 2 set</button>'), 'two set: "More options · 2 set"');
  plots.update({ aspect_equal: true });
  ok(pc().includes('More options · 3 set</button>'), 'three set: the count follows');
  plots.moreOpen = true;
  h = pc();
  const inner = h.slice(at(h, 'aria-label="More options"'));
  const legs = [...inner.matchAll(/<legend[^>]*>([^<]*)</g)].map((m) => m[1]);
  eq(legs, ['Size', 'Appearance'], 'More options: Size, then Appearance');
  ok(at(inner, 'name="plot-marker-size"') < at(inner, 'name="plot-emphasize"') && at(inner, 'name="plot-opacity"') < at(inner, 'name="plot-equal-aspect"') && at(inner, 'name="plot-equal-aspect"') < at(inner, 'name="plot-hover-info"'), 'Size: marker size, emphasize; Appearance: opacity, equal aspect, hover info');
  plots.moreOpen = false;
  // 1D: the Distribution section stays, as before
  fresh();
  plots.setDims('1D');
  h = pc();
  eq([...h.matchAll(/<legend[^>]*>([^<]*)</g)].map((m) => m[1]), ['Axes', 'Distribution'], '1D: Axes, then its own Distribution section (Group by, Split by, Color by)');
  ok(h.includes('name="plot-dist-group"') && h.includes('aria-label="More options"'), '1D: Group by there, More options after');
  plots.moreOpen = true;
  ok(!pc().includes('Marker size') && pc().includes('name="plot-opacity"'), '1D: More options without Size');
  plots.moreOpen = false;
}

// ================================================================ §3 Axes: Embedding | Metadata
{
  fresh();
  let h = pc();
  eq(seg(h, T.axes), [['embedding', true, false], ['metadata', false, false]], 'Axes: "Embedding | Metadata", Embedding on a UMAP');
  eq(optionsOf(h, 'plot-data'), ['PCA', 'UMAP'], 'Embedding: Basis lists the embeddings (no Metadata in it)');
  ok(at(h, 'name="plot-data"') < at(h, 'name="plot-axis-1"') && at(h, 'name="plot-axis-1"') < at(h, 'name="plot-axis-2"'), 'Embedding: Basis, then X and Y');
  ok(!h.includes('data-scale="scale-x"') && !h.includes('data-scale="scale-y"'), 'Embedding: no scale controls');
  plots.update({ data_key: 'X_pca' });
  plots.setDims('3D');
  h = pc();
  ok(at(h, 'name="plot-data"') < at(h, 'name="plot-axis3-0"') && h.includes('name="plot-axis3-2"'), '3D: Basis, then X, Y and Z');
  ok(h.includes('role="group" aria-label="PCA"'), '3D: the embedding named over the three selects');
  eq(optionsOf(h, 'plot-axis3-0').slice(0, 3), ['PC1', 'PC2', 'PC3'], '3D: PCA keeps its PC numbers');
  {
    const was = dataset.summary;
    dataset.summary = { ...was, obsm: [...was.obsm, { key: 'X_3Dumap', width: 3 }] };
    plots.update({ data_key: 'X_3Dumap' });
    plots.setDims('3D');
    const u = pc();
    ok(u.includes('role="group" aria-label="UMAP 3D"'), '3D UMAP: named over the selects');
    eq(optionsOf(u, 'plot-axis3-2'), ['1', '2', '3'], '3D UMAP: its component numbers alone, without the name again');
    dataset.summary = was;
    plots.update({ data_key: 'X_pca' });
    plots.setDims('3D');
  }
  // metadata: X and Y columns, each with its scale beside it
  axesTo('metadata');
  h = pc();
  eq(seg(h, T.axes)[1], ['metadata', true, false], 'Metadata picked');
  ok(!h.includes('name="plot-data"'), 'Metadata: no Basis');
  for (const k of [1, 2]) {
    const s = h.slice(at(h, `id="pc-axis-${k}-l"`));
    const row = s.slice(at(s, 'class="beside'), at(s, '</div></div>'));
    ok(row.includes(`name="plot-axis-${k}"`) && row.includes(`data-scale="scale-${k === 1 ? 'x' : 'y'}"`), `Metadata: ${k === 1 ? 'X' : 'Y'} column with its scale beside it`);
    eq([...row.matchAll(/role="radio"[^>]*>([^<]*)</g)].map((m) => m[1]), ['Linear', 'Log', 'Log (x+1)'], `${k === 1 ? 'X' : 'Y'} scale: Linear | Log | Log (x+1)`);
  }
  eq(plots.shownControls.n_dimensions, '2D', 'metadata has no 3D: 2D');
  // no embedding yet: Embedding is off, with its reason
  const s0 = dataset.summary;
  dataset.summary = { ...s0, obsm: [] };
  const e = seg(pc(), T.axes)[0];
  ok(e[0] === 'embedding' && e[2] && pc().includes(`title="${T.noEmbedding}"`), 'no embedding: Embedding disabled, "No embedding yet"');
  axesTo('embedding');
  eq(plots.shownControls.data_key, 'metadata', 'no embedding: Embedding changes nothing');
  dataset.summary = s0;
}

// ================================================================ §3 Axes: each side remembers its last values
{
  fresh();
  plots.update({ data_key: 'X_pca' });
  plots.pickDims('2D');
  plots.update({ selected_axes_1: 'X_PCA 3', selected_axes_2: 'X_PCA 5' });
  axesTo('metadata');
  eq([plots.shownControls.selected_axes_1, plots.shownControls.selected_axes_2], ['total_counts', 'n_genes'], 'Metadata the first time: total_counts × n_genes');
  plots.update({ selected_axes_1: 'qc_score', scale_2: 'log' });
  axesTo('embedding');
  let c = plots.shownControls;
  eq([c.data_key, c.selected_axes_1, c.selected_axes_2, c.scale_1, c.scale_2], ['X_pca', 'X_PCA 3', 'X_PCA 5', 'linear', 'linear'], 'back to Embedding: PCA, PC3 × PC5 as left');
  let h = pc();
  eq([selected(h, 'plot-data'), selected(h, 'plot-axis-1'), selected(h, 'plot-axis-2')], ['X_pca', 'X_PCA 3', 'X_PCA 5'], 'Embedding restored in the controls');
  axesTo('metadata');
  c = plots.shownControls;
  eq([c.selected_axes_1, c.selected_axes_2, c.scale_1, c.scale_2], ['qc_score', 'n_genes', 'linear', 'log'], 'back to Metadata: its columns and Y on Log as left');
  h = pc();
  ok(selectOf(h, 'plot-axis-1').includes('value="qc_score" selected') && /data-scale="scale-y"><button[^>]*aria-checked="false"[^>]*>Linear<\/button><button[^>]*aria-checked="true"/.test(h), 'Metadata restored in the controls');
  // 3D comes back with its embedding
  fresh();
  plots.update({ data_key: 'X_pca' });
  plots.setDims('3D');
  plots.setAxis3(2, 'X_PCA 4');
  axesTo('metadata');
  axesTo('embedding');
  c = plots.shownControls;
  eq([c.n_dimensions, c.selected_axes_3], ['3D', 'X_PCA 4'], 'back to Embedding: 3D with its Z');
  // a colored tab keeps its own memory
  const id = plots.openControls({ ...freshControls('X_umap', ['X_UMAP 1', 'X_UMAP 2']), color: 'stage' });
  ok(plots.shownSides.emb === undefined, 'a tab: its own sides');
  plots.close(id);
  ok(!(id in plots.sides), 'a closed tab: its memory goes');
}

// ================================================================ §3 Dimensions: after Basis; 3D hidden, opened by itself, kept per basis
/** the Dimensions switch: its classes and [label, checked] per button */
const dimsSeg = (h) => {
  const end = at(h, 'aria-label="Dimensions"');
  const open = h.lastIndexOf('<div', end);
  const body = h.slice(end, h.indexOf('</div>', end));
  return { cls: /class="([^"]*)"/.exec(h.slice(open, end))[1].replace(/ ?svelte-\w+/g, ''), opts: [...body.matchAll(/role="radio" data-sc="seg" aria-checked="(\w+)"[^>]*>([^<]*)</g)].map((m) => [m[2], m[1] === 'true']) };
};
const labels = (h) => dimsSeg(h).opts.map(([l]) => l);
const now = () => [plots.shownControls.data_key, plots.shownControls.n_dimensions];
const basis = (key) => plots.update({ data_key: key });
{
  fresh();
  let h = pc();
  eq(now(), ['X_umap', '2D'], 'a basis of 2 components opens in 2D');
  eq(labels(h), ['1D', '2D'], '2 components: no 3D option');
  eq(dimsSeg(h).cls, 'seg no3d', '2 components: the outline ends after 2D (two thirds)');
  ok(!h.includes('has 2 components') && !h.includes('pc-dim3'), '2 components: no reason line');
  ok(at(h, 'name="plot-data"') < at(h, 'aria-label="Dimensions"') && at(h, 'aria-label="Dimensions"') < at(h, 'name="plot-axis-1"'), 'Basis, then Dimensions, then the axes');
  basis('X_pca');
  h = pc();
  eq(now(), ['X_pca', '3D'], 'PCA opens in 3D by itself');
  eq([plots.shownControls.selected_axes_1, plots.shownControls.selected_axes_2, plots.shownControls.selected_axes_3], ['X_PCA 1', 'X_PCA 2', 'X_PCA 3'], 'on its first three components');
  eq(dimsSeg(h).opts, [['1D', false], ['2D', false], ['3D', true]], '3 components or more: 1D | 2D | 3D');
  eq(dimsSeg(h).cls, 'seg', '3 components or more: the full width');
  basis('X_umap');
  eq(now(), ['X_umap', '2D'], '3D to a 2-component basis: 2D');
  basis('X_pca');
  eq(now(), ['X_pca', '3D'], 'and back: 3D again (nothing picked for PCA)');
  plots.pickDims('2D');
  basis('X_umap');
  basis('X_pca');
  eq(now(), ['X_pca', '2D'], '2D picked for PCA: PCA stays 2D');
  plots.pickDims('3D');
  basis('X_umap');
  basis('X_pca');
  eq(now(), ['X_pca', '3D'], '3D picked again: 3D');
  plots.setDims('2D');
  basis('X_umap');
  basis('X_pca');
  eq(now(), ['X_pca', '3D'], 'a 2D set by the app is not kept');
  // picks on a narrow basis are not kept for it
  basis('X_umap');
  plots.pickDims('2D');
  eq(plots.shownSides.dims?.X_umap, undefined, 'a 2-component basis keeps no pick');
  // 1D stays 1D across bases
  plots.pickDims('1D');
  basis('X_pca');
  eq(now(), ['X_pca', '1D'], '1D: switching basis keeps 1D');
  basis('X_umap');
  eq(now(), ['X_umap', '1D'], '1D: and back');
  // 2D from 1D is a pick too
  basis('X_pca');
  plots.pickDims('2D');
  basis('X_umap');
  basis('X_pca');
  eq(now(), ['X_pca', '2D'], '2D picked from 1D: kept');
  // metadata has no 3D option; each side comes back as left
  axesTo('metadata');
  eq(labels(pc()), ['1D', '2D'], 'metadata: no 3D option');
  axesTo('embedding');
  eq(now(), ['X_pca', '2D'], 'back to Embedding: PCA in 2D as picked');
  plots.pickDims('3D');
  axesTo('metadata');
  axesTo('embedding');
  eq(now(), ['X_pca', '3D'], 'and in 3D as picked');
  // a preset's data, on the same memory
  plots.pickDims('2D');
  basis('X_umap');
  eq(plots.controlsWith(plots.shownControls, { data_key: 'X_pca' }).n_dimensions, '2D', 'a plot preset: the basis as picked');
  eq(plots.controlsWith(plots.shownControls, { data_key: 'X_pca', n_dimensions: '3D' }).n_dimensions, '3D', "a preset's own dimensions win");
  // a tab has its own memory
  const id = plots.openControls({ ...freshControls('X_umap', ['X_UMAP 1', 'X_UMAP 2']), color: 'stage' });
  basis('X_pca');
  eq(now(), ['X_pca', '3D'], "a tab: its own picks (the main plot's don't apply)");
  plots.close(id);
}
{
  // the dataset's default basis at open, and an embedding a step wrote
  fresh();
  const s0 = dataset.summary;
  dataset.summary = { ...s0, obsm: [{ key: 'X_pca', width: 30 }] };
  eq(now(), ['X_pca', '3D'], 'PCA as the default basis: opens in 3D');
  plots.pickDims('2D');
  eq(now(), ['X_pca', '2D'], 'picked 2D on the followed plot: held');
  dataset.summary = s0;
  eq(now(), ['X_umap', '2D'], 'a UMAP appears: followed, in 2D');
  plots.showStepPlot(['X_pca', 'X_umap'], 'pca', null);
  eq(now(), ['X_pca', '2D'], 'PCA run again: shown as picked');
  fresh();
  plots.showStepPlot(['X_umap'], 'pca', null);
  eq(now(), ['X_pca', '3D'], 'PCA run: shown in 3D');
  fresh();
  dataset.summary = { ...s0, obsm: [...s0.obsm, { key: 'X_3Dumap', width: 3 }] };
  plots.showStepPlot(['X_pca', 'X_umap'], 'umap', { n_components: 3 });
  eq(now(), ['X_3Dumap', '3D'], '3D UMAP run: shown in 3D');
  dataset.summary = s0;
}
{
  // links: their dimensions win
  ui.screen = 'workspace';
  fresh();
  const open = async (plot) => {
    viewLinks.read(`#${encodeFragment({ kind: 'plot', name: 'mock_pbmc', fp: '', plot })}`);
    await viewLinks.applyPending(true);
    return [plots.active.controls.data_key, plots.active.controls.n_dimensions];
  };
  const pca = { data_key: 'X_pca', selected_axes_1: 'X_PCA 1', selected_axes_2: 'X_PCA 2' };
  eq(await open(pca), ['X_pca', '2D'], 'a 2D view link of PCA stays 2D');
  eq(await open({ ...pca, n_dimensions: '3D', selected_axes_3: 'X_PCA 3' }), ['X_pca', '3D'], 'a 3D view link stays 3D');
  eq(await open({ ...pca, n_dimensions: '1D' }), ['X_pca', '1D'], 'a 1D view link stays 1D');
  // a pinned 2D view of PCA restores in 2D
  views.items = [];
  const v = views.pin({ controls: { ...freshControls('X_pca', ['X_PCA 1', 'X_PCA 2']), color: 'leiden' }, zoom: null, camera: null, size: [800, 500], markerPx: 3, layer: null }, null);
  eq([controlsOf(v.spec).n_dimensions, v.spec.controls.n_dimensions], ['2D', '2D'], 'a saved 2D view of PCA stays 2D');
  // ?open=…&basis= names no dimensions: the basis's own
  fresh();
  plots.applyLinkPlot('pca', null);
  eq(now(), ['X_pca', '3D'], '?open basis: PCA in 3D');
}

// ================================================================ §3 Color: Metadata | Gene
{
  fresh();
  let h = pc();
  eq(seg(h, T.color).map(([s, on]) => [s, on]), [['metadata', true], ['gene', false]], 'Color: "Metadata | Gene", Metadata on leiden');
  eq(optionsOf(h, 'plot-color')[0], 'None', 'Column: "None" first');
  ok(h.includes(`<span class="swl svelte-`) && h.includes(`>${LABELS_TEXT.field}</span>`) && !h.includes('name="plot-scale"') && !h.includes('data-scale="scale-color"'), 'a category: "Labels on plot", no Color scale or Colormap');
  plots.update({ color: 'total_counts' });
  h = pc();
  ok(!h.includes(LABELS_TEXT.field) && h.includes('data-scale="scale-color"') && h.includes('name="plot-scale"'), 'a number: Color scale and Colormap, no labels switch');
  ok(at(h, 'data-scale="scale-color"') < at(h, 'name="plot-scale"'), 'a number: Color scale, then Colormap');
  plots.update({ color: null });
  h = pc();
  eq(selected(h, 'plot-color') ?? '', '', 'None picked');
  ok(!h.includes(LABELS_TEXT.field) && !h.includes('name="plot-scale"'), 'None: neither');
  plots.update({ color: 'is_doublet' });
  ok(pc().includes(LABELS_TEXT.field), 'a bool column: categories, the switch shows');
  // the 40 cap: over 40 categories the switch is off with its tooltip
  const s0 = dataset.summary;
  dataset.summary = { ...s0, obs: s0.obs.map((o) => (o.name === 'leiden' ? { ...o, n_categories: 41 } : o)) };
  plots.update({ color: 'leiden' });
  h = pc();
  const sw = h.slice(h.lastIndexOf('<button', at(h, LABELS_TEXT.field)), at(h, LABELS_TEXT.field));
  ok(sw.includes('aria-disabled="true"') && sw.includes('title="40 categories at most"') && sw.includes('aria-checked="false"'), 'over 40 categories: the switch disabled, tooltip "40 categories at most"');
  dataset.summary = { ...s0, obs: s0.obs.map((o) => (o.name === 'leiden' ? { ...o, n_categories: 40 } : o)) };
  h = pc();
  const sw40 = h.slice(h.lastIndexOf('<button', at(h, LABELS_TEXT.field)), at(h, LABELS_TEXT.field));
  ok(sw40.includes('aria-disabled="false"') && !sw40.includes('title='), '40 categories: on, no tooltip');
  dataset.summary = s0;
  plots.update({ labels_on_plot: true });
  h = pc();
  ok(h.slice(h.lastIndexOf('<button', at(h, LABELS_TEXT.field))).includes('aria-checked="true"'), 'the switch on');
  // the Gene side
  colorTo('gene');
  h = pc();
  eq(seg(h, T.color).map(([s, on]) => [s, on]), [['metadata', false], ['gene', true]], 'Gene picked (no gene yet)');
  ok(h.includes('name="plot-gene-search"') && !h.includes('name="plot-color"'), 'Gene: the gene search, no Column');
  const order = ['name="plot-gene-search"', 'name="plot-layer"', 'data-scale="scale-color"', 'name="plot-scale"', T.highOnTop].map((x) => at(h, x));
  eq(order.slice().sort((a, b) => a - b), order, 'Gene: search, Layer, Color scale, Colormap, "Draw high values on top"');
  ok(/name="plot-layer"[^>]*disabled/.test(h) && h.slice(h.lastIndexOf('<button', at(h, T.highOnTop))).includes('aria-disabled="true"'), 'no gene yet: its settings wait');
  eq(plots.shownControls.color, 'leiden', 'no gene yet: the plot keeps its column');
  plots.update({ gene: { gene: 'CD3E', layer: null, colorscale: null } });
  h = pc();
  ok(h.includes('aria-label="Clear gene CD3E"') && !/name="plot-layer"[^>]*disabled/.test(h), 'a gene: its chip, its settings on');
  ok(h.slice(h.lastIndexOf('<button', at(h, T.highOnTop))).includes('aria-checked="true"'), '"Draw high values on top": on by default');
}

// ================================================================ §3 Color: each side remembers its last values
{
  fresh();
  plots.update({ color: 'total_counts', scale_color: 'log', colorscale: 'Oryel' });
  colorTo('gene');
  plots.update({ gene: { gene: 'CD3E', layer: 'counts', colorscale: 'viridis' }, scale_color: 'log1p', high_on_top: false });
  colorTo('metadata');
  let c = plots.shownControls;
  eq([c.gene, c.color, c.scale_color, c.colorscale], [null, 'total_counts', 'log', 'Oryel'], 'back to Metadata: the column with its own Color scale and Colormap');
  let h = pc();
  eq(selected(h, 'plot-color'), 'total_counts', 'Metadata restored in the controls');
  colorTo('gene');
  c = plots.shownControls;
  eq([c.gene, c.scale_color, c.high_on_top], [{ gene: 'CD3E', layer: 'counts', colorscale: 'viridis' }, 'log1p', false], 'back to Gene: the gene, its layer, colormap, Color scale and "Draw high values on top"');
  h = pc();
  ok(h.includes('aria-label="Clear gene CD3E"') && selected(h, 'plot-layer') === 'counts' && selected(h, 'plot-scale') === 'viridis', 'Gene restored in the controls');
  // a table click on another column takes the plot back to Metadata
  plots.pickColumn('stage');
  eq(seg(pc(), T.color)[0].slice(0, 2), ['metadata', true], 'a column picked elsewhere: Metadata');
}

// ================================================================ §4 labels: saved with the view, in view links
{
  fresh();
  plots.update({ color: 'leiden', labels_on_plot: true });
  const c = plots.shownControls;
  // pinned: the spec carries it, the uns views store keeps it, restore brings it back
  views.items = [];
  const v = views.pin({ controls: c, zoom: null, camera: null, size: [800, 500], markerPx: 3, layer: null }, null);
  eq([v.spec.web.labels, v.spec.web.high_on_top], [true, true], 'pin: the view spec carries the labels (web.labels)');
  eq(controlsOf(v.spec).labels_on_plot, true, 'the spec reads back with labels on');
  views.autosave();
  await until(() => !views.saving, 'views saved');
  await views.load();
  const back = views.items.find((x) => x.id === v.id);
  ok(back && back.spec.web.labels === true, 'the uns views store keeps it');
  views.restore(v.id);
  const tab = plots.active;
  eq([tab?.kind, tab?.controls.labels_on_plot, tab?.controls.color], ['color', true, 'leiden'], 'restore: a tab with labels on');
  // an older view (no web.labels): off, high values on top
  const old = JSON.parse(JSON.stringify(v.spec));
  delete old.web.labels;
  delete old.web.high_on_top;
  eq([controlsOf(old).labels_on_plot, controlsOf(old).high_on_top], [false, true], 'an older view: labels off, high values on top');
  // a gene view keeps "Draw high values on top" off
  const gv = specOf({ controls: { ...c, gene: { gene: 'CD3E', layer: null, colorscale: null }, high_on_top: false }, zoom: null, camera: null, size: [800, 500], markerPx: 3, layer: null }, { id: 'g', name: 'G', created: '' });
  eq(controlsOf(gv).high_on_top, false, 'a gene view: "Draw high values on top" off kept');
  // a stored dataset record from before the labels
  const { labels_on_plot: _l, high_on_top: _h, ...pre } = c;
  eq([withScales(pre).labels_on_plot, withScales(pre).high_on_top], [false, true], 'a stored plot from before: labels off');

  // a view link: built from the tab, read, applied in a new tab
  ui.screen = 'workspace';
  const built = viewLinks.build({ kind: 'plot', controls: tab.controls }, false, '');
  const hash = built.url.slice(built.url.indexOf('#'));
  const d = decodeFragment(hash);
  eq([d.ok, d.link.plot.labels_on_plot, 'high_on_top' in d.link.plot], [true, true, false], 'link: carries labels_on_plot (defaults left out)');
  const before = plots.tabs.length;
  viewLinks.read(hash);
  await viewLinks.applyPending(true);
  eq([plots.tabs.length, plots.active.controls.labels_on_plot, plots.active.controls.color], [before + 1, true, 'leiden'], 'link applied: a new tab with labels on');
  // an older link without the field: off
  viewLinks.read(`#${encodeFragment({ kind: 'plot', name: 'mock_pbmc', fp: '', plot: { color: 'leiden' } })}`);
  await viewLinks.applyPending(true);
  eq([plots.active.controls.labels_on_plot, plots.active.controls.high_on_top], [false, true], 'an older link: labels off, high values on top');
  // a link turning "Draw high values on top" off
  const gl = viewLinks.build({ kind: 'plot', controls: { ...tab.controls, gene: { gene: 'CD3E', layer: null, colorscale: null }, high_on_top: false } }, false, '');
  eq(decodeFragment(gl.url.slice(gl.url.indexOf('#'))).link.plot.high_on_top, false, 'link: "Draw high values on top" off carried');
}

// ================================================================ §4 labels in a pinned view's figure (PNG) and SVG
{
  fresh();
  const c = { ...plots.shownControls, color: 'stage', labels_on_plot: true };
  const id = plotData.dataId();
  const pos = await plotData.positions(id, coordsRequest(c));
  const color = await plotData.color(id, { column: 'stage' });
  const theme = readTheme({});
  const fig = viewFigure(c, pos, color, null, [900, 600], theme, dataset.summary);
  const shown = fig.labels.filter((l) => l.shown);
  ok(shown.length >= 2 && shown.every((l) => color.categories.includes(l.text)), 'the figure: the stage labels placed');
  const svg = figureSvg(fig);
  ok(svg.includes('<g class="cat-labels"') && shown.every((l) => svg.includes(`>${l.text}</text>`)), 'the SVG: every shown label as text');
  eq(viewFigure({ ...c, labels_on_plot: false }, pos, color, null, [900, 600], theme, dataset.summary).labels, [], 'labels off: none in the figure');
  const g = await plotData.color(id, { gene: 'CD3E', layer: null });
  eq(viewFigure({ ...c, gene: { gene: 'CD3E', layer: null, colorscale: null } }, pos, g, null, [900, 600], theme, dataset.summary).labels, [], 'a gene color: no labels');
}

console.log(`ok · ${n} checks on the Plot tab and category labels`);
process.exit(0);
