// The inspector's 1D plot controls and pinned 1D views, in node on the mock backend (SSR build: PlotControls renders to
// HTML; a recording fake canvas stands in for the DOM's). Synthetic data only. Checks:
//   - the Distribution controls' order: Group by, then the Violin | Strip switch, then Split by (violins) or Color by
//     (strips), so the switch stays put when the kind changes;
//   - a pinned 1D view's thumbnail and its PNG (Views tab) draw the 1D plot (dist1dDraw: groups, the Split by or Color
//     by legend, caption "grouped by"), not the 2D scatter; a 2D view's thumbnail still draws the points.
//
//   node scripts/test-plot-views.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'plot-views-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/plot-views.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'state.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

// ---------------------------------------------------------------- a recording canvas
/** every canvas made, with the calls on its 2D context ([method, ...args]) */
const canvases = [];
function fakeCanvas() {
  const ops = [];
  const cv = { width: 300, height: 150, ops, id: canvases.length };
  const ctx = new Proxy(
    { canvas: cv },
    {
      get(t, k) {
        if (k in t) return t[k];
        if (k === 'measureText') return (s) => ({ width: String(s).length * 6, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
        if (k === 'createLinearGradient' || k === 'createRadialGradient') return (...a) => (ops.push([k, ...a]), { addColorStop() {} });
        if (k === 'getImageData') return (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
        return (...a) => ops.push([k, ...a]);
      },
      set(t, k, v) {
        t[k] = v;
        return true;
      },
    },
  );
  cv.getContext = () => ctx;
  cv.toDataURL = () => `data:image/png;fake,${cv.id}`;
  cv.toBlob = (cb) => cb(new Blob([`png ${cv.id}`], { type: 'image/png' }));
  canvases.push(cv);
  return cv;
}
const saved = [];
globalThis.document = {
  createElement: (tag) => (tag === 'canvas' ? fakeCanvas() : { tag, click() { saved.push(this.download); }, remove() {} }),
  body: { appendChild() {} },
  documentElement: {},
};
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
URL.createObjectURL = () => 'blob:fake';
URL.revokeObjectURL = () => {};

const { render, dataset, runtime, steps, openPending, plots, MAIN, freshControls, views, PlotControls } = await import(pathToFileURL(join(out, 'state.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};
const ok = (cond, what) => eq(!!cond, true, what);

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
for (let t = 0; !(dataset.summary && !dataset.pending && !steps.busy); t += 20) {
  if (t > 60000) throw new Error('timed out: open');
  await new Promise((r) => setTimeout(r, 20));
}

const d0 = { v: 'obs:total_counts', layer: null, hist: 'hist', bins: 'auto', group: 'stage', gkind: 'violin', scale: null };
const c1 = (d) => ({ ...freshControls('metadata', ['total_counts', 'n_genes']), n_dimensions: '1D', dist: { ...d0, ...d } });

// ================================================================ the Distribution controls' order
{
  const at = (html, needle) => {
    const i = html.indexOf(needle);
    if (i < 0) throw new Error(`FAILED: "${needle}" not rendered`);
    return i;
  };
  const show = (d) => {
    plots.main = c1(d);
    plots.current = MAIN;
    return render(PlotControls, { props: {} }).body;
  };
  let h = show({ gkind: 'violin' });
  const vio = [at(h, 'name="plot-dist-group"'), at(h, 'aria-label="Group shape"'), at(h, 'name="plot-dist-split"')];
  eq(vio.slice().sort((a, b) => a - b), vio, 'violins: Group by, then Violin | Strip, then Split by');
  ok(!h.includes('name="plot-dist-color"'), 'violins: no Color by');
  h = show({ gkind: 'strip', color: 'obs:total_counts' });
  const str = [at(h, 'name="plot-dist-group"'), at(h, 'aria-label="Group shape"'), at(h, 'name="plot-dist-color"'), at(h, 'name="plot-dist-colormap"')];
  eq(str.slice().sort((a, b) => a - b), str, 'strips: Group by, then Violin | Strip, then Color by (and its colormap)');
  ok(!h.includes('name="plot-dist-split"'), 'strips: no Split by');
  // the switch directly under Group by either way: nothing between them
  const between = (html) => html.slice(at(html, 'name="plot-dist-group"'), at(html, 'aria-label="Group shape"'));
  eq([between(show({ gkind: 'violin' })).includes('<label'), between(show({ gkind: 'strip' })).includes('<label')], [false, false], 'the switch stays put when the kind changes');
  h = show({ group: null });
  ok(at(h, 'name="plot-dist-group"') < at(h, 'aria-label="Distribution shape"') && at(h, 'aria-label="Distribution shape"') < at(h, 'name="plot-dist-bins"'), 'ungrouped: Group by, Histogram | Density, then Bins');
}

// ================================================================ pinned 1D views: thumbnails and PNG
const texts = (cv) => cv.ops.filter((o) => o[0] === 'fillText').map((o) => String(o[1]));
/** the canvases drawn into `cv` (drawImage of a fake canvas) */
const drawn = (cv) => cv.ops.filter((o) => o[0] === 'drawImage' && o[1]?.ops).map((o) => o[1]);
const pin = (c, size = [800, 500]) => views.pin({ controls: c, zoom: null, camera: null, size, markerPx: 3, layer: null }, null);
const thumbOf = async (v) => {
  const from = canvases.length;
  await views.drawThumbs({});
  const t = views.thumbs[v.id];
  ok(t && t.url, `${v.spec.name}: a thumbnail`);
  const cv = canvases.find((x, i) => i >= from && t.url === `data:image/png;fake,${x.id}`);
  ok(cv, `${v.spec.name}: its canvas`);
  return cv;
};
{
  views.items = [];
  // violins split by a bool (2 values: split halves), grouped by stage
  const vs = pin(c1({ gkind: 'violin', split: 'is_doublet' }));
  const tv = await thumbOf(vs);
  eq([tv.width, tv.height], [288, 176], 'thumbnail: the card size');
  const [fig] = drawn(tv);
  ok(fig, 'violins: the figure drawn into the card');
  const ft = texts(fig);
  ok(ft.includes('total_counts') && ft.includes('grouped by') && ft.includes('stage'), 'violins: the 1D caption (variable, grouped by, group)');
  ok(ft.includes('is_doublet') && ft.includes('True') && ft.includes('False'), 'violins: the Split by legend');
  const [plot] = drawn(fig);
  ok(plot && plot.ops.some((o) => o[0] === 'bezierCurveTo' || o[0] === 'lineTo'), 'violins: the 1D plot drawn (dist1dDraw)');
  const stageCats = (await runtime.backend.call('plot.color', { column: 'stage' })).categories;
  ok(stageCats.some((g) => texts(plot).includes(g)), 'violins: the groups labeled on the plot');
  eq(tv.ops.filter((o) => o[0] === 'drawImage').length, 1, 'violins: the card holds the figure only (no scatter sprites)');

  // strips colored by a number: the color bar
  const vn = pin(c1({ gkind: 'strip', color: 'obs:n_genes' }));
  const tn = await thumbOf(vn);
  const [fn] = drawn(tn);
  ok(fn.ops.some((o) => o[0] === 'createLinearGradient'), 'strips by a number: the color bar');
  ok(texts(fn).includes('grouped by'), 'strips: the 1D caption');
  const [pn] = drawn(fn);
  ok(pn.ops.filter((o) => o[0] === 'arc').length > 100, 'strips: the points of the strips');

  // a histogram
  const vh = pin(c1({ group: null }));
  const fh = drawn(await thumbOf(vh))[0];
  ok(texts(fh).includes('Cells') && !texts(fh).includes('grouped by'), 'histogram: the 1D figure (Cells axis, no grouping)');

  // a 2D view: the points as before
  const v2 = pin({ ...freshControls('X_umap', ['X_UMAP 1', 'X_UMAP 2']), color: 'leiden' });
  const t2 = await thumbOf(v2);
  ok(!texts(t2).length && drawn(t2).length > 0 && drawn(t2).every((x) => !texts(x).length), '2D: the points (sprites) and the frame, no figure');

  // the Views tab's PNG: the same 1D figure at the Views dpi
  saved.length = 0;
  const from = canvases.length;
  await views.png(vs.id);
  eq(saved, [`${views.nameOf(vs)}.png`.replace(/\s+/g, '_')], 'PNG saved');
  const png = canvases.slice(from).find((x) => x.width === Math.round(800 * views.dpi / 100) && x.height === Math.round(500 * views.dpi / 100));
  ok(png, 'PNG: the pinned size at the Views dpi');
  ok(texts(png).includes('grouped by') && texts(png).includes('is_doublet'), 'PNG: the 1D figure with its Split by legend');
  ok(drawn(png).some((p) => p.ops.some((o) => o[0] === 'bezierCurveTo' || o[0] === 'lineTo')), 'PNG: the 1D plot drawn');
}

console.log(`ok · ${n} checks on the 1D plot controls and pinned 1D views`);
process.exit(0);
