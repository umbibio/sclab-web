// The Plot tab's pure parts (docs/contracts/plot-tab.md), in node: the category labels' placement (median of the cells,
// nudge up to one label height, the smaller category hidden on overlap, anchors off the plot hidden, the 40 cap, the
// dimming with the selection), the "More options · N set" count, "Draw high values on top" in the draw order, and the
// labels in the SVG export (figureSvg: halo stroke under the text, clipped to the plot). Synthetic data only.
//
//   node scripts/test-plot-tab.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'plot-tab-'));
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
globalThis.location = { protocol: 'http:', search: '?backend=mock' };
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });

const U = await import(pathToFileURL(join(out, 'tab.js')).href);
const { catMedians, dimmedCats, labelBoxes, labelsOff, LABELS_MAX, LABELS_TEXT, LABEL_BOX_H, nudges, placeLabels, svgLabels } = U;
const { freshControls, moreLabel, moreSetCount, figureSvg, readTheme, encode } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};
const ok = (c, what) => eq(!!c, true, what);

// ================================================================ the 40 cap
eq([LABELS_MAX, LABELS_TEXT.tooMany, LABELS_TEXT.field], [40, '40 categories at most', 'Labels on plot'], 'cap: 40, its tooltip and the switch name');
eq([labelsOff(40), labelsOff(41), labelsOff(null), labelsOff(2)], ['', '40 categories at most', '', ''], 'cap: off over 40 only (unknown: on)');
{
  const K = 41;
  const codes = Array.from({ length: 82 }, (_, i) => i % K);
  const xs = codes.map((c) => c);
  eq(catMedians(codes, Array.from({ length: K }, (_, k) => `c${k}`), 255, xs, xs).length, 0, 'cap: 41 categories give no labels');
  eq(catMedians(codes.map((c) => c % 40), Array.from({ length: 40 }, (_, k) => `c${k}`), 255, xs, xs).length, 40, 'cap: 40 categories give 40');
}

// ================================================================ the median
{
  const NA = 255;
  // category a: x 1, 2, 10 (median 2, not the mean 4.33); b: 5, 7 (even: 6); a NA cell and a NaN position left out
  const codes = [0, 0, 0, 1, 1, NA, 1, 2];
  const x = [1, 2, 10, 5, 7, 100, NaN, 3];
  const y = [0, 4, 1, 3, 9, 100, 0, 3];
  const m = catMedians(codes, ['a', 'b', 'empty?', 'none'], NA, x, y);
  eq(m.map((c) => [c.text, c.count, c.x, c.y]), [['a', 3, 2, 1], ['b', 2, 6, 6], ['empty?', 1, 3, 3]], 'median: per category, NA cells and missing positions left out, empty categories none');
  const z = [3, 2, 1, 0, 2, 0, 0, 5];
  eq(catMedians(codes, ['a', 'b', 'c'], NA, x, y, z).map((c) => c.z), [2, 1, 5], '3D: the median z too');
  eq(dimmedCats(codes, NA, 3, null), [false, false, false], 'dim: nothing without a selection');
  // selected: cell 1 (a) only -> b and c have no selected cell
  eq(dimmedCats(codes, NA, 3, Uint8Array.from([1, 0, 1, 1, 1, 0, 1, 1])), [false, true, true], 'dim: categories with no selected cell');
}

// ================================================================ nudge and hide-smaller
{
  const h = LABEL_BOX_H;
  eq(h, 18, 'label box: 12 px text and a 3 px halo above and below');
  const ns = nudges(h);
  eq(ns[0], [0, 0], 'nudge: first at the median');
  ok(ns.every(([dx, dy]) => Math.hypot(dx, dy) <= h + 1e-9), 'nudge: never more than one label height');
  ok(Math.abs(ns[1][0]) === 0, 'nudge: vertical before sideways');
  const L = (k, count, x, y, w = 40) => ({ k, text: `L${k}`, count, x, y, w, h });
  // apart: both at their medians
  let p = placeLabels([L(0, 10, 50, 50), L(1, 5, 200, 50)]);
  eq(p.map((l) => [l.shown, l.x, l.y]), [[true, 50, 50], [true, 200, 50]], 'apart: both at the median');
  // overlapping: the smaller one is nudged (at most one label height), the larger stays put
  p = placeLabels([L(1, 5, 100, 104), L(0, 100, 100, 100)]);
  eq([p[1].shown, p[1].x, p[1].y], [true, 100, 100], 'overlap: the larger category keeps its median');
  ok(p[0].shown && Math.hypot(p[0].x - 100, p[0].y - 104) <= h && Math.abs(p[0].y - 100) * 2 >= h + h, 'overlap: the smaller one nudged clear, within one label height');
  // boxed in above and below by larger categories, and too wide to move sideways: hidden
  const wide = 200;
  p = placeLabels([L(9, 3, 100, 100, wide), L(0, 100, 100, 100, wide), L(1, 50, 100, 82, wide), L(2, 40, 100, 118, wide)]);
  eq(p.map((l) => l.shown), [false, true, true, true], 'still overlapping: the smaller category is hidden (listed first or not)');
  // the two in the middle the other way round: the other one hides
  p = placeLabels([L(9, 300, 100, 100, wide), L(0, 100, 100, 100, wide), L(1, 500, 100, 82, wide), L(2, 400, 100, 118, wide)]);
  eq(p.map((l) => l.shown), [true, false, true, true], 'the larger category wins the spot');
  // a tie: the first category wins
  p = placeLabels([L(1, 10, 100, 100, wide), L(0, 10, 100, 100, wide), L(2, 99, 100, 82, wide), L(3, 99, 100, 118, wide)]);
  eq([p[0].shown, p[1].shown], [false, true], 'a tie: the first category wins');
  // an anchor off the plot (zoomed in): hidden
  p = placeLabels([L(0, 10, 50, 50), L(1, 10, 500, 50)], { l: 0, t: 0, w: 300, h: 200 });
  eq(p.map((l) => l.shown), [true, false], 'an anchor off the plot: hidden');
  // boxes from medians: width from the text plus the halo
  const boxes = labelBoxes([{ k: 0, text: 'abc', count: 3, x: 1, y: 2, dim: true }], (m) => ({ x: m.x * 10, y: m.y * 10 }), (t) => t.length * 7);
  eq(boxes, [{ k: 0, text: 'abc', count: 3, x: 10, y: 20, w: 27, h: 18, dim: true }], 'boxes: anchor on screen, text width + halo');
}

// ================================================================ "More options · N set"
{
  const f = freshControls('X_umap');
  eq([moreSetCount(f, '2D'), moreLabel(0)], [0, 'More options'], 'defaults: "More options"');
  eq([moreSetCount({ ...f, marker_size: 2, marker_opacity: 0.5 }, '2D'), moreLabel(2)], [2, 'More options · 2 set'], 'two set: "More options · 2 set"');
  eq(moreSetCount({ ...f, emphasize_values: false, aspect_equal: true, enable_hover_info: false, marker_size: 0.5, marker_opacity: 0.2 }, '2D'), 5, 'every Size and Appearance control counts');
  eq(moreSetCount({ ...f, marker_size: 2, emphasize_values: false, aspect_equal: true }, '1D'), 1, '1D: Size is not shown, so not counted');
  eq(moreSetCount({ ...f, color: 'leiden', labels_on_plot: true, high_on_top: false, scale_color: 'log' }, '2D'), 0, 'Axes and Color settings are not counted');
}

// ================================================================ Draw high values on top
{
  const values = Float32Array.from({ length: 200 }, (_, i) => (i * 37) % 200);
  const color = { kind: 'numeric', values, range: [0, 199], n_nan: 0, gene: 'G', column: null };
  const opt = { highlight: [], colorscale: 'Oryel', emphasize: true, gene: true };
  const on = encode(200, color, opt);
  const off = encode(200, color, { ...opt, highOnTop: false });
  const sorted = (e) => Array.from(e.order).every((i, j, a) => j === 0 || values[a[j - 1]] <= values[i]);
  eq([sorted(on), sorted(off)], [true, false], 'high on top: low to high; off: the shuffle');
  eq(values[off.order[0]], 0, 'off: a gene\'s zeros (NA grey) still first');
  eq(Array.from(off.size), Array.from(on.size), 'off: emphasize keeps its sizes by rank');
}

// ================================================================ the SVG export
{
  const theme = readTheme({});
  const labels = [
    ...placeLabels([
      { k: 0, text: 'T <cells>', count: 50, x: 100, y: 80, w: 60, h: 18 },
      { k: 1, text: 'B cells', count: 20, x: 220, y: 140, w: 50, h: 18, dim: true },
    ]),
    { k: 2, text: 'hidden', count: 1, x: 100, y: 80, w: 200, h: 18, shown: false },
  ];
  const spec = {
    w: 640, h: 400, box: { l: 28, t: 52 }, rect: { l: 10, t: 10, w: 400, h: 280 }, view: { x0: 0, x1: 1, y0: 0, y1: 1 }, diameter: 3, opacity: 1, theme,
    x: Float32Array.from([0.2, 0.8]), y: Float32Array.from([0.3, 0.7]),
    enc: encode(2, { kind: 'categorical', codes: Uint8Array.from([0, 1]), categories: ['T <cells>', 'B cells'], counts: [1, 1], na_code: 255, n_na: 0, column: 'leiden' }, { highlight: [], colorscale: 'viridis', emphasize: false, gene: false }),
    title: 'UMAP', colorLabel: 'leiden', nCells: '2', xLabel: 'UMAP 1', yLabel: 'UMAP 2', ticks: null, legendTitle: 'leiden', vmin: '', vmax: '', labels,
  };
  const svg = figureSvg(spec);
  const g = svg.slice(svg.indexOf('<g class="cat-labels"'));
  ok(svg.includes('<g clip-path="url(#plot)"><g class="cat-labels"'), 'SVG: the labels in their own group, clipped to the plot');
  ok(/font-size="12" font-weight="600"/.test(g) && /stroke="#FFFFFF" stroke-width="6"/.test(g) && /paint-order="stroke"/.test(g), 'SVG: 12 px semibold, a 3 px halo (6 px stroke) in the plot background under the text');
  ok(g.includes(`x="${28 + 100}.0" y="${52 + 80}.0"`) && g.includes('>T &lt;cells&gt;</text>'), 'SVG: at the placed position in the figure, the name escaped');
  ok(g.includes(`fill="${theme.unused}" opacity="0.7">B cells</text>`), 'SVG: a dimmed label in the points\' "not selected" grey');
  ok(!g.includes('>hidden</text>'), 'SVG: a hidden label left out');
  ok(svgLabels(labels.map((l) => ({ ...l, shown: false })), theme) === '' && !figureSvg({ ...spec, labels: [] }).includes('cat-labels'), 'SVG: no labels, no group');
  // legend and hover still name a hidden category: the legend rows come from the colors, not the labels
  ok(svg.includes('>B cells</text>') && (svg.match(/>T &lt;cells&gt;<\/text>/g) ?? []).length === 2, 'SVG: the legend still names each category');
}

console.log(`ok · ${n} checks on the Plot tab's labels, count, draw order and SVG export`);
process.exit(0);
