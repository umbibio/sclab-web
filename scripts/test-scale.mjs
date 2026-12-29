// Axis scales and the hover readout's math, in node (Vite bundles the modules with the Svelte plugin; no DOM, no
// Python). Synthetic data only. Checks:
//   - the scale math: forward / inverse round trips, what Log and Log (x+1) leave out, the one combined count across
//     two axes, the readout formats, the caption note;
//   - ticks: labeled decades (1, 10, 100, 1k, …) with unlabeled minors at 2–9, 0 on Log (x+1), 1·2·5 and nice steps in
//     narrow windows, linear unchanged;
//   - the hover index (plot/render buildGrid + pick): the nearest cell within 8 px against brute force on 200k
//     clustered points at several zooms, and the lookup time;
//   - selections on scaled axes: a box back in data units takes the same cells as on the plotted values (and is sclab
//     code), a lasso keeps its vertices in data units with the scales it was drawn on, its cells and its outline on the
//     same and on other scales;
//   - colors on Log, the 1D bins and range texts, the Genes expression scale (dropped zeros, density per plotted unit);
//   - view persistence: scales saved in web.scales, sclab's log_axes from Log only, older views Linear (or Log where
//     sclab's log flag says so), Genes views without yscale Linear; count columns start Linear, older 1D views and
//     stored records keep the Log they showed;
//   - designer 2026-12-15: the color scale's NA note, the Genes tooltip as head and rows, the tick labels a value pill
//     covers (label boxes from drawTicks, the 1D plot and the Genes axis), the caption line under the axes (hint left
//     and truncating first, notes right).
//   - the 1D strips' Color by: options and default, what is read, legend vs color bar vs none, the 2D plot's category
//     colors and draw order (deterministic), gray 9 for unselected points, the hover rows, persistence in the view;
//   - the 1D violins' Split by: options and the 8-value cap, the 60-group message, split halves and dodged violins in
//     the level colors, gaps, small sub-groups, selection display, the hover's sub-group, a legend row's selection with
//     the modifiers, persistence and the view code (numeric strip colors: jittered as the app); the Genes tab's 2-value
//     split violins.
//
//   node scripts/test-scale.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'scale-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/scale.entry.ts'), formats: ['es'], fileName: 'scale' } },
});
globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const S = await import(pathToFileURL(join(out, 'scale.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const near = (a, b, tol, what) => ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${what} (${a} ~ ${b})`);
const section = (name) => console.log(`ok ${name}`);

// a small LCG and normals (deterministic)
function rng(seed = 7) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
}
const R = rng(11);
const gauss = () => Math.sqrt(-2 * Math.log(R())) * Math.cos(2 * Math.PI * R());

// ---------------------------------------------------------------- scale math
{
  const { fwd, inv, transform, droppedCells, fmtAxis, fmtCell, scaleOf } = S;
  for (const s of ['linear', 'log', 'log1p'])
    for (const v of [0.001, 0.5, 1, 7, 42, 999, 1234.5, 1e6]) near(inv(s, fwd(s, v)), v, 1e-12, `${s} round trip ${v}`);
  eq(fwd('log', 1000), 3, 'log10(1000) = 3');
  near(fwd('log1p', 9), 1, 1e-15, 'log10(1 + 9) = 1');
  eq(fwd('log1p', 0), 0, 'Log (x+1) keeps 0 at 0');
  ok(Number.isNaN(fwd('log', 0)) && Number.isNaN(fwd('log', -2)), 'Log leaves out 0 and negatives');
  ok(Number.isNaN(fwd('log1p', -1)) && Number.isFinite(fwd('log1p', -0.5)), 'Log (x+1) leaves out ≤ −1 only');
  const v = Float32Array.from([0, 1, 10, -3, NaN, 100, 0]);
  const t = transform(v, 'log');
  eq(t.dropped, 3, 'Log: 3 finite values ≤ 0 left out (NaN not counted)');
  eq(Array.from(t.values).map((a) => (Number.isNaN(a) ? null : a)), [null, 0, 1, null, null, 2, null], 'Log values');
  eq(transform(v, 'log1p').dropped, 1, 'Log (x+1): only −3 left out');
  ok(transform(v, 'linear').values === v, 'Linear: the same array');
  const x = Float32Array.from([0, 1, 0, 5, NaN]);
  const y = Float32Array.from([0, 0, 2, 3, 4]);
  eq(droppedCells([x, y], [transform(x, 'log').values, transform(y, 'log').values]), 3, 'both axes on Log: one combined count (a cell at 0 on both counts once)');
  eq(fmtAxis(4213), '4,210', 'pill: thousands separator, 3 significant digits');
  eq(fmtAxis(2.4137), '2.41', 'pill 2.41');
  eq(fmtAxis(0.012345), '0.0123', 'pill 0.0123');
  eq(fmtAxis(-1250.4), '−1,250', 'pill minus');
  eq(fmtCell(1532), '1,532', 'tooltip integers in full');
  eq(fmtCell(3.14159), '3.14', 'tooltip decimals as the axis');
  eq(scaleOf('bogus'), 'linear', 'unknown scale: Linear');
  eq(S.droppedNote(120, 'log'), '120 cells ≤ 0 not shown · use Log (x+1)', 'caption note (spec)');
  eq(S.droppedNote(1, 'log'), '1 cell ≤ 0 not shown · use Log (x+1)', 'caption note, one cell');
  eq(S.droppedNote(0, 'log'), '', 'no note without dropped cells');
  eq(S.scaleSuffix('log') + S.scaleSuffix('log1p') + S.scaleSuffix('linear'), ' (log) (log x+1)', 'axis title suffixes');
  eq(S.binTip('1,000', '1,250', 312), '1,000–1,250 · 312 cells', 'histogram bin readout');
  eq(S.groupReadout('leiden', '3', '2.41', 1180), 'leiden 3 · median 2.41 · n 1,180', 'group readout');
  section('scale math');
}

// ---------------------------------------------------------------- ticks
{
  const { axisTicks } = S;
  const lab = (ts) => ts.filter((t) => !t.minor).map((t) => t.label);
  const L = Math.log10;
  let ts = axisTicks(L(0.8), L(2e6), 600, 'log', false);
  eq(lab(ts), ['1', '10', '100', '1k', '10k', '100k', '1M'], 'decades 1 … 1M labeled');
  ok(ts.filter((t) => t.minor).length > 0 && ts.filter((t) => t.minor).every((t) => t.label === ''), 'unlabeled minors on wide decades');
  const minors = ts.filter((t) => t.minor && t.at > 2 && t.at < 3).map((t) => Math.round(10 ** t.at));
  eq(minors, [200, 300, 400, 500, 600, 700, 800, 900], 'minors at 2–9 × 10^k');
  ts.filter((t) => !t.minor).forEach((t) => near(10 ** t.at, Number(t.label.replace('k', 'e3').replace('M', 'e6')), 1e-9, `decade at its log ${t.label}`));
  ts = axisTicks(-12, 12, 300, 'log', false);
  ok(lab(ts).length <= 7 && ts.every((t) => !t.minor), 'many decades: every n-th, no minors');
  ts = axisTicks(-0.02, L(1 + 5000), 600, 'log1p', false);
  eq(lab(ts), ['0', '1', '10', '100', '1k'], 'Log (x+1): 0, 1, 10, 100, 1k (original values)');
  near(ts.find((t) => t.label === '10').at, L(11), 1e-12, 'Log (x+1): 10 sits at log10(11)');
  ts = axisTicks(L(500), L(5000), 600, 'log', false);
  eq(lab(ts), ['500', '1k', '2k', '5k'], 'one decade: 1·2·5');
  ts = axisTicks(L(1500), L(2500), 600, 'log', false);
  ok(lab(ts).length >= 3 && ts.every((t) => Number.isFinite(t.at)), 'inside a decade: nice steps placed at their logs');
  eq(lab(axisTicks(0, 100, 600, 'linear', false)), ['0', '20', '40', '60', '80', '100'], 'linear unchanged');
  section('ticks');
}

// ---------------------------------------------------------------- the hover index
{
  const { buildGrid, pick } = S;
  const N = 200_000;
  const x = new Float32Array(N);
  const y = new Float32Array(N);
  // clustered, like an embedding: 12 blobs of different sizes and spreads
  const centers = Array.from({ length: 12 }, () => [R() * 40 - 20, R() * 40 - 20, 0.3 + R() * 2.5]);
  for (let i = 0; i < N; i++) {
    const c = centers[Math.floor(R() ** 1.6 * centers.length)];
    x[i] = c[0] + gauss() * c[2];
    y[i] = c[1] + gauss() * c[2];
  }
  let lo = [Infinity, Infinity];
  let hi = [-Infinity, -Infinity];
  for (let i = 0; i < N; i++) {
    lo = [Math.min(lo[0], x[i]), Math.min(lo[1], y[i])];
    hi = [Math.max(hi[0], x[i]), Math.max(hi[1], y[i])];
  }
  const tb = performance.now();
  const grid = buildGrid(x, y, [lo[0], hi[0]], [lo[1], hi[1]]);
  const buildMs = performance.now() - tb;
  const rank = new Uint32Array(N);
  for (let i = 0; i < N; i++) rank[i] = i;
  const rect = { l: 48, t: 10, w: 900, h: 640 };
  const NEAR = 8;
  const views = [
    ['fit', { x0: lo[0], x1: hi[0], y0: lo[1], y1: hi[1] }],
    // around the densest blob
    ['zoom 10×', { x0: centers[0][0] - 2.4, x1: centers[0][0] + 2.4, y0: centers[0][1] - 1.7, y1: centers[0][1] + 1.7 }],
    ['zoom 200×', { x0: centers[0][0] - 0.11, x1: centers[0][0] + 0.11, y0: centers[0][1] - 0.08, y1: centers[0][1] + 0.08 }],
  ];
  const brute = (v, px, py) => {
    const kx = rect.w / (v.x1 - v.x0);
    const ky = rect.h / (v.y1 - v.y0);
    let best = -1;
    let bd = NEAR * NEAR;
    for (let i = 0; i < N; i++) {
      const ex = (x[i] - v.x0) * kx + rect.l - px;
      const ey = rect.t + rect.h - (y[i] - v.y0) * ky - py;
      const d = ex * ex + ey * ey;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return { best, d: best >= 0 ? Math.sqrt(bd) : Infinity };
  };
  const dist = (v, i, px, py) => Math.hypot((x[i] - v.x0) * (rect.w / (v.x1 - v.x0)) + rect.l - px, rect.t + rect.h - (y[i] - v.y0) * (rect.h / (v.y1 - v.y0)) - py);
  for (const [name, v] of views) {
    let hits = 0;
    for (let q = 0; q < 300; q++) {
      const px = rect.l + R() * rect.w;
      const py = rect.t + R() * rect.h;
      const b = brute(v, px, py);
      const g = pick(grid, x, y, rank, v, rect, px, py, 0, NEAR);
      if (b.best < 0) eq(g, -1, `${name}: nothing within 8 px (brute force agrees)`);
      else {
        hits++;
        near(dist(v, g, px, py), b.d, 1e-3, `${name}: nearest within 8 px as brute force`);
      }
    }
    ok(hits > 0, `${name}: some queries hit a cell`);
  }
  // time per lookup, 200k points, the radius the scatter uses (topmost within the marker, else nearest within 8 px)
  const timeIt = (v) => {
    const Q = 20_000;
    const qs = Float64Array.from({ length: 2 * Q }, () => R());
    const t0 = performance.now();
    let s = 0;
    for (let q = 0; q < Q; q++) s += pick(grid, x, y, rank, v, rect, rect.l + qs[2 * q] * rect.w, rect.t + qs[2 * q + 1] * rect.h, 3, NEAR);
    return { us: ((performance.now() - t0) * 1000) / Q, s };
  };
  const tf = timeIt(views[0][1]);
  const tz = timeIt(views[1][1]);
  console.log(`  hover index, 200,000 clustered points: build ${buildMs.toFixed(1)} ms; lookup ${tf.us.toFixed(1)} µs (fit), ${tz.us.toFixed(1)} µs (zoom 10×), mean of 20,000`);
  ok(tf.us < 1000 && tz.us < 1000, 'lookup well under a frame');
  section('hover index (nearest within 8 px vs brute force, 200k points)');
}

// ---------------------------------------------------------------- selections on scaled axes
{
  const { drawnToData, outlineOn, cellsInShape, inBox, inPolygon, transform, fwd } = S;
  const N = 20_000;
  const rx = new Float32Array(N);
  const ry = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    rx[i] = R() < 0.05 ? 0 : Math.round(10 ** (2 + 2 * R())); // counts, some zeros
    ry[i] = R() < 0.05 ? 0 : 10 ** (1 + 2.5 * R());
  }
  const sc = ['log', 'log'];
  const px = transform(rx, 'log').values;
  const py = transform(ry, 'log').values;
  // a box drawn on the log axes (plotted units)
  const box = { type: 'box', x: [2.5, 3.4], y: [1.5, 3] };
  const d = drawnToData(box, sc);
  near(d.x[0], 10 ** 2.5, 1e-12, 'box x back to counts');
  near(d.y[1], 1000, 1e-12, 'box y back to values');
  const onPlotted = inBox(px, py, 2.5, 3.4, 1.5, 3);
  const onData = cellsInShape({ type: 'box', dims: ['a', 'b'], ...d }, { x: rx, y: ry }, { x: px, y: py }, sc);
  let diff = 0;
  let cnt = 0;
  for (let i = 0; i < N; i++) {
    diff += onPlotted[i] !== onData[i] ? 1 : 0;
    cnt += onData[i];
  }
  ok(cnt > 100, `the box takes cells (${cnt})`);
  ok(diff <= 2, `box in data units takes the cells the plotted box does (${diff} differ at float32 edges)`);
  ok(!('scales' in d), 'a box needs no scales: it is sclab code (between on the values)');
  // the record: a box on log axes is exact (filter_rows shape in data units), a lasso a mask
  const sel = (shape, exact, why) => ({ key: 'k', total: N, mask: onData, count: cnt, shapes: [{ op: 'set', shape, on: 'a × b', exact, why }], filters: [] });
  const boxShape = { type: 'box', dims: ['a', 'b'], ...d };
  const fp = S.toFilterParams(sel(boxShape, true));
  ok('shape' in fp && fp.shape.x[0] === d.x[0], 'box on log axes recorded as sclab code in data units');
  // a lasso drawn on the log axes
  const poly = [
    [2.2, 1.2],
    [3.8, 1.6],
    [3.6, 3.2],
    [2.6, 3.4],
  ];
  const l = drawnToData({ type: 'lasso', polygon: poly }, sc);
  eq(l.scales, ['log', 'log'], 'lasso keeps the scales it was drawn on');
  near(l.polygon[1][0], 10 ** 3.8, 1e-12, 'lasso vertices in data units');
  const lassoShape = { type: 'lasso', dims: ['a', 'b'], ...l };
  const lp = inPolygon(px, py, poly);
  const ld = cellsInShape(lassoShape, { x: rx, y: ry }, { x: px, y: py }, sc);
  eq(Array.from(ld).reduce((a, b) => a + b, 0), Array.from(lp).reduce((a, b) => a + b, 0), 'lasso cells as drawn on the plotted values');
  // the same lasso evaluated from a linear plot (other scales): its edges stay straight in log space
  const lin = cellsInShape(lassoShape, { x: rx, y: ry }, { x: rx, y: ry }, ['linear', 'linear']);
  let ldiff = 0;
  for (let i = 0; i < N; i++) ldiff += lin[i] !== lp[i] ? 1 : 0;
  eq(ldiff, 0, 'lasso cells the same when shown on linear axes');
  ok('mask' in S.toFilterParams(sel(lassoShape, false, 'log axes')), 'lasso on log axes recorded as a mask');
  // outlines: same scales give the drawn polygon back; linear axes bend its edges (more points, at the values)
  const same = outlineOn(lassoShape, sc);
  same.forEach((p, k) => near(p[0], poly[k][0], 1e-9, `outline vertex ${k} back where drawn`));
  const bent = outlineOn(lassoShape, ['linear', 'linear']);
  ok(bent.length === 4 * 24, 'outline on linear axes: each edge followed in 24 steps');
  near(bent[0][0], 10 ** 2.2, 1e-9, 'bent outline starts at the vertex value');
  near(bent[12][0], 10 ** ((2.2 + 3.8) / 2), 1e-6, 'bent outline mid-edge at the log-space midpoint');
  const bo = outlineOn(boxShape, ['log', 'linear']);
  near(bo[0][0], 2.5, 1e-9, 'box outline on a log x');
  near(bo[1][1], 1000, 1e-9, 'box outline on a linear y');
  const neg = outlineOn({ type: 'box', dims: ['a', 'b'], x: [-5, 10], y: [1, 2] }, ['log', 'linear']);
  ok(neg[0][0] < -1e6, 'a corner the log axis leaves out sits far off the plot');
  ok(Number.isFinite(fwd('log', d.x[0])), 'box ends are drawable on log');
  section('selection under a log axis');
}

// ---------------------------------------------------------------- colors, 1D, Genes
{
  const values = Float32Array.from([0, 1, 10, 100, 1000, NaN]);
  const color = { kind: 'numeric', column: 'total_counts', values, range: [0, 1000], n_nan: 1 };
  const lin = S.encode(6, color, { highlight: [], colorscale: 'viridis', emphasize: false, gene: false });
  const lg = S.encode(6, color, { highlight: [], colorscale: 'viridis', emphasize: false, gene: false, scale: 'log' });
  eq([lg.legend.min, lg.legend.max, lg.legend.na], [1, 1000, 2], 'Log color: ends in own units, the 0 joins NA');
  // designer 2026-12-15 #3: the cells ≤ 0 stay NA grey, the caption says how many
  eq([lg.legend.scaled, lin.legend.scaled], [1, 0], 'Log color: the scale leaves out the 0 (not the missing value)');
  eq(lg.slot[0], lg.nSlots - 1, 'the 0 is drawn NA');
  eq(S.colorNaNote(lg.legend.scaled, 'log'), '1 cell ≤ 0 shown as NA', 'color note (one)');
  eq(S.colorNaNote(120, 'log'), '120 cells ≤ 0 shown as NA', 'color note: "120 cells ≤ 0 shown as NA"');
  eq(S.colorNaNote(3, 'log1p'), '3 cells ≤ −1 shown as NA', 'color note on Log (x+1)');
  eq([S.colorNaNote(0, 'log'), S.colorNaNote(5, 'linear')], ['', ''], 'no color note when nothing is left out');
  const neg = S.encode(3, { kind: 'numeric', column: 'score', values: Float32Array.from([-2, -0.5, 3]), range: [-2, 3], n_nan: 0 }, { highlight: [], colorscale: 'viridis', emphasize: false, gene: false, scale: 'log1p' });
  eq([neg.legend.scaled, neg.legend.na], [1, 1], 'Log (x+1) color: ≤ −1 left out, NA');
  ok(lg.slot[2] - lg.slot[1] === lg.slot[3] - lg.slot[2], 'Log color: decades evenly spaced on the colormap');
  ok(lin.slot[2] - lin.slot[1] < lin.slot[4] - lin.slot[3], 'Linear color: not');
  eq(lg.valueText(3), '100', 'tooltip value stays in own units');
  // the legend's NA row highlighted: the missing cells in a slot of their own (ink), on top; the others grey
  const gaps = { kind: 'categorical', column: 'phase', codes: Uint8Array.from([0, 255, 1, 255, 0, 1]), categories: ['G1', 'NA'], counts: [2, 2], na_code: 255, n_na: 2 };
  const cenc = (highlight) => S.encode(6, gaps, { highlight, colorscale: 'viridis', emphasize: false, gene: false });
  const [plain, naHl, litHl] = [cenc([]), cenc([-1]), cenc([1])];
  const grey = plain.nSlots - 1;
  eq([plain.slot[1], plain.legend.highlighted, litHl.slot[1], litHl.nSlots], [grey, false, grey, plain.nSlots], 'no NA highlight: missing cells grey, no extra slot');
  eq([naHl.nSlots, naHl.slot[1], naHl.slot[3]], [plain.nSlots + 1, plain.nSlots - 1, plain.nSlots - 1], 'NA highlighted: the missing cells in their own slot');
  eq([naHl.slot[0], naHl.slot[2]], [naHl.nSlots - 1, naHl.nSlots - 1], 'NA highlighted: the others grey, the category named "NA" too');
  eq([naHl.legend.highlighted, naHl.legend.items.map((i) => i.on)], [true, [false, false]], 'NA highlighted: the category rows off');
  eq(Array.from(naHl.order.slice(-2)).sort(), [1, 3], 'NA highlighted: drawn last');
  const theme = { point: '#pt', pointSel: '#sel', na: '#na', cat: Array.from({ length: plain.nSlots - 1 }, (_, i) => `#c${i}`), unused: '#999' };
  eq([S.slotColors(naHl, theme)[naHl.slot[1]], S.slotColors(naHl, theme)[naHl.slot[0]], S.slotColors(plain, theme)[plain.slot[1]]], ['#sel', '#na', '#na'], 'its color: ink over the grey');
  const used = S.withUse(naHl, Uint8Array.from([1, 0, 0, 0, 0, 0]), null);
  eq([S.slotColors(used, theme).length, S.slotColors(used, theme)[used.slot[1]]], [used.nSlots, '#sel'], 'with a selection greying cells too');
  // 1D: log-spaced bins, range texts
  const v = transform1(Float32Array.from([1, 10, 100, 1000, 10, 100]));
  const h = S.histogram(v, 0, 3, 3);
  eq(Array.from(h.counts), [1, 2, 3], 'equal bins in log10 = log-spaced bins of the values');
  const geo = { kind: 'h', x0: 0, x1: 300, y0: 0, y1: 100, lo: 0, hi: 3, bins: h.counts };
  eq(S.binAt(geo, 150, 50), { lo: 1, hi: 2, n: 2 }, 'the bin under the pointer (plotted units)');
  eq(S.rangeLabel('total_counts', Math.log10(1671), Math.log10(4649), 'log'), 'total_counts 1,671–4,649', 'range on Log in counts');
  eq(S.rangeText(Math.log10(1 + 41), 'log1p'), '41', 'range end on Log (x+1) back to the value');
  // Genes: the expression scale on a violin model
  const grid = Float32Array.from({ length: 11 }, (_, j) => j * 0.5); // 0 … 5
  const dens = Float32Array.from(grid, (g) => (g > 0 ? 0.2 : 0));
  const unit = { label: 'a', slab: '', gi: 0, si: 0, color: '#000', n: 100, pct: 0.6, q1: 0, med: 1.5, q3: 3, tlo: 0, thi: 5, p5: 0, p95: 4.5, dens, peak: 0.2, pts: [0, 1, 2, 0] };
  const m = { kind: 'cat', units: [unit], grid, wmax: 0.2, nG: 1, nS: 1, nAll: 1, split: '', splitLabels: [], splitColors: [], ylo: 0, yhi: 5, n: 100 };
  const ml = S.scaleModel(m, 'log');
  eq(ml.dropped, 40, 'Genes on Log: cells not expressing left out (n × (1 − pct))');
  eq(ml.grid.length, 10, 'violin grid: the 0 left out');
  near(ml.units[0].dens[0], 0.2 * Math.LN10 * 0.5, 1e-6, 'density per plotted unit (× dv/du = ln10 · v)');
  eq(ml.units[0].q1, -Infinity, 'a quartile at 0 sits at the axis floor');
  eq(ml.units[0].pts.filter(Number.isFinite).length, 2, 'strip points at 0 not drawn');
  ok(ml.raw === m, 'tooltips read the values in own units');
  const G = S.geometry(ml, 600, 400);
  const Ys = S.yScale(ml, G);
  eq(Ys.Y(-Infinity), Ys.Y(Ys.lo), 'Y(-Infinity) at the floor');
  near(Ys.V(Ys.Y(0.3)), 0.3, 1e-9, 'V inverts Y (crosshair)');
  ok(Ys.T.labels && Ys.T.labels.length >= 2, `Genes log ticks labeled (${Ys.T.labels})`);
  // Genes tooltip in the shared layout (designer 2026-12-15 #4): the group as the head line, label/value rows
  const gt = S.tipOf(ml, 0, 'leiden', '', false);
  eq(gt.head, 'leiden a', 'Genes tooltip head: the group');
  eq(gt.rows.slice(0, 2), [{ label: 'median', value: '1.50' }, { label: 'n', value: '100' }], 'Genes tooltip rows: median (own units), n');
  eq(gt.rows.map((r) => r.label), ['median', 'n', 'IQR', 'expressing'], 'Genes tooltip keeps IQR and % expressing');
  eq(S.tipOf(ml, 0, 'leiden', '', true).rows.map((r) => r.label), ['median', 'n', 'expressing'], 'strips: no IQR');
  eq(S.scaleModel(m, 'log1p').dropped, 0, 'Log (x+1) keeps zeros');
  eq(S.scaleModel(m, 'linear'), m, 'Linear: the model itself');
  section('colors, 1D bins and ranges, Genes expression scale');
}

function transform1(v) {
  return S.transform(v, 'log').values;
}

// ---------------------------------------------------------------- view persistence
{
  const { controlsOf, specOf, stateKey, freshControls, dataset, genesFigOf } = S;
  dataset.summary = {
    n_obs: 100,
    obs: [
      { name: 'total_counts', kind: 'numeric' },
      { name: 'n_genes_by_counts', kind: 'numeric' },
      { name: 'pct_counts_mt', kind: 'numeric' },
      { name: 'leiden', kind: 'categorical' },
    ],
    obsm: [{ key: 'X_umap', width: 2 }],
    layers: [],
    history: [],
  };
  eq(freshControls('metadata', ['total_counts', 'pct_counts_mt']).scale_1, 'linear', 'a count column starts Linear');
  const c = { ...freshControls('metadata', ['total_counts', 'pct_counts_mt']), scale_1: 'log', scale_2: 'log1p', scale_color: 'log', color: 'pct_counts_mt' };
  const pin = { controls: c, zoom: null, camera: null, size: [800, 600], markerPx: 3, layer: null };
  const spec = specOf(pin, { id: 'v1', name: 'View 1', created: 'now' });
  eq(spec.web.scales, { x: 'log', y: 'log1p', color: 'log' }, 'pinned: the scales in web.scales');
  eq([spec.controls.log_axes_1, spec.controls.log_axes_2], [true, false], "sclab's log_axes: Log only (Log (x+1) is not sclab's)");
  const back = controlsOf(JSON.parse(JSON.stringify(spec)));
  eq([back.scale_1, back.scale_2, back.scale_color], ['log', 'log1p', 'log'], 'restored: the same scales');
  eq(stateKey(back, null), stateKey(c, null), 'restored state key matches the pinned one');
  ok(stateKey({ ...c, scale_2: 'linear' }, null) !== stateKey(c, null), 'a scale change is a change since pin');
  // older views: no web.scales
  const old = { v: 3, id: 'o', name: 'Old', created: '', source: 'controls', controls: { data_key: 'metadata', n_dimensions: '2D', selected_axes_1: 'pct_counts_mt', selected_axes_2: 'n_genes_by_counts' }, web: {} };
  const oc = controlsOf(old);
  eq([oc.scale_1, oc.scale_2, oc.scale_color], ['linear', 'linear', 'linear'], 'older view without scales: Linear');
  const oldLog = { ...old, controls: { ...old.controls, log_axes_2: true } };
  eq(controlsOf(oldLog).scale_2, 'log', "older view with sclab's log_axes_2: Log, as it was drawn");
  const emb = { ...old, controls: { ...old.controls, data_key: 'X_umap', log_axes_1: true }, web: { scales: { x: 'log' } } };
  eq(controlsOf(emb).scale_1, 'linear', 'embeddings: always Linear');
  // 1D: the scale written out; count columns start Linear like any other (designer 2026-12-15 #2)
  const c1 = { ...c, n_dimensions: '1D', dist: { v: 'obs:total_counts', layer: null, hist: 'hist', bins: 'auto', group: null, gkind: 'violin', scale: null } };
  const s1 = specOf({ ...pin, controls: c1 }, { id: 'v2', name: 'View 2', created: '' });
  eq(s1.web.dist.scale, 'linear', '1D pin of a count column left alone: Linear written out');
  eq(S.scaleOfDist(controlsOf(JSON.parse(JSON.stringify(s1))).dist), 'linear', '1D restored on Linear');
  const s1l = specOf({ ...pin, controls: { ...c1, dist: { ...c1.dist, scale: 'log' } } }, { id: 'v3', name: 'View 3', created: '' });
  eq(S.scaleOfDist(controlsOf(JSON.parse(JSON.stringify(s1l))).dist), 'log', '1D picked Log: restored on Log');
  // a 1D view saved before the scales (no dist.scale) keeps what it showed: Log for a count column
  const { scale: _s, ...noScale } = c1.dist;
  const old1 = { ...s1, web: { ...s1.web, dist: noScale } };
  eq(S.scaleOfDist(controlsOf(JSON.parse(JSON.stringify(old1))).dist), 'log', 'older 1D view of a count column: Log, as it was drawn');
  const old1b = { ...s1, web: { ...s1.web, dist: { ...noScale, v: 'obs:pct_counts_mt' } } };
  eq(S.scaleOfDist(controlsOf(JSON.parse(JSON.stringify(old1b))).dist), 'linear', 'older 1D view of a non-count column: Linear');
  // fresh controls and a newly picked count column: Linear
  const fc = freshControls('metadata', ['total_counts', 'n_genes_by_counts']);
  eq([fc.scale_1, fc.scale_2], ['linear', 'linear'], 'count columns start Linear');
  eq(S.scaleOfDist({ v: 'obs:total_counts', scale: null }), 'linear', '1D count column starts Linear');
  eq(S.scaleOfDist(S.distOf({ ...c1, dist: { ...c1.dist, scale: undefined } })), 'linear', '1D scale unset: Linear');
  // Genes views: options without yscale are Linear
  const gv = { v: 3, id: 'g', name: 'G', created: '', source: 'genes', controls: {}, genes: { gene: 'CD3E', layer: null, x: 'leiden', split: '', o: { mark: 'violin' } } };
  eq(genesFigOf(gv).o.yscale, 'linear', 'older Genes view: Expression scale Linear');
  const gv2 = { ...gv, genes: { ...gv.genes, o: { yscale: 'log1p' } } };
  eq(genesFigOf(gv2).o.yscale, 'log1p', 'Genes view keeps its Expression scale');
  // a dataset record stored before the scales: its main plot's controls
  const { scale_1: _a, scale_2: _b, scale_color: _c, ...pre } = freshControls('metadata', ['pct_counts_mt', 'total_counts']);
  const w = S.withScales({ ...pre, log_axes_1: false, log_axes_2: true });
  eq([w.scale_1, w.scale_2, w.scale_color], ['linear', 'log', 'linear'], 'stored controls without scales: Linear, Log where log_axes said so');
  const w1 = S.withScales({ ...pre, n_dimensions: '1D', dist: { v: 'obs:total_counts', layer: null, hist: 'hist', bins: 'auto', group: null, gkind: 'violin' } });
  eq(S.scaleOfDist(w1.dist), 'log', 'stored 1D record of a count column (before the scales): Log, as it was drawn');
  section('view persistence (old views → Linear)');
}

// ---------------------------------------------------------------- pills hide the tick labels they cover (#5)
{
  // a canvas stand-in: every call a no-op, text 6 px per character
  const fakeCtx = () => {
    const o = { measureText: (t) => ({ width: String(t).length * 6 }), font: '', textAlign: 'start', textBaseline: 'alphabetic' };
    return new Proxy(o, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })), set: (t, k, v) => ((t[k] = v), true) });
  };
  const th = { fsSm: 12, font: 'sans', axis: '#000', frame: '#ccc', ink: '#000', ink2: '#333', muted: '#777', line: '#ddd', surface: '#fff', bg: '#fff', point: '#888', pointSel: '#000', na: '#bbb', overlay: '#000', halo: '#fff', accent: '#00f', cat: ['#111', '#222', '#333'], mono: 'mono', unused: '#999' };
  eq(S.textBox(20, 100, 50, 'center', 'middle', 12), { x: 90, y: 44, w: 20, h: 12 }, 'label box: centered, middle');
  eq(S.textBox(20, 100, 50, 'right', 'middle', 12), { x: 80, y: 44, w: 20, h: 12 }, 'label box: right aligned');
  eq(S.textBox(20, 100, 50, 'center', 'top', 12), { x: 90, y: 50, w: 20, h: 12 }, 'label box: top baseline');
  const rect = { l: 48, t: 0, w: 400, h: 300 };
  const marks = {
    x: [{ px: 100, label: '10' }, { px: 130, label: '', minor: true }, { px: 200, label: '100' }, { px: 300, label: '1k' }],
    y: [{ px: 50, label: '1k' }, { px: 150, label: '100' }, { px: 250, label: '10' }],
  };
  const lab = S.drawTicks(fakeCtx(), marks, rect, th, 1, { l: 0, r: 460 });
  eq([lab.x.length, lab.y.length], [3, 3], 'drawTicks returns its labels (minors have none)');
  eq(lab.x[0], { x: 94, y: 307, w: 12, h: 12 }, 'x label box under its tick (tick 4 + gap 3)');
  eq(lab.y[1], { x: 23, y: 144, w: 18, h: 12 }, 'y label box left of the axis');
  // an x pill 40 px wide at 205 covers "100" only; one between ticks covers none
  eq(S.covered(lab.x, 'x', 185, 225).map((b) => b.x), [191], 'x pill over a label: that label hidden');
  eq(S.covered(lab.x, 'x', 240, 280), [], 'x pill between labels: none hidden');
  eq(S.covered(lab.x, 'x', 95, 205).length, 2, 'a wide pill: every label it touches');
  eq(S.covered(lab.y, 'y', 143, 157).length, 1, 'y pill over a label: hidden');
  eq(S.covered(lab.y, 'y', 90, 104), [], 'y pill between labels: none');
  // 1D: the histogram's value and count labels, the violins' value labels
  const vals = Float32Array.from({ length: 400 }, (_, i) => 1 + (i % 40) / 4);
  const dm = S.distModel({ values: vals, scale: 'linear', group: null });
  const opt = { hist: 'hist', bins: '20', gkind: 'violin', highlight: [], band: null, cells: null, theme: th, right: 0 };
  const g1 = S.drawDist(fakeCtx(), dm, 500, 300, 1, opt);
  ok(g1.kind === 'h' && g1.labels.x.length >= 3 && g1.labels.y.length >= 2, `1D histogram records its labels (${g1.labels.x.length} x, ${g1.labels.y.length} y)`);
  ok(g1.labels.x.every((b) => b.y >= g1.y1), '1D value labels sit under the axis');
  const codes = Uint8Array.from({ length: 400 }, (_, i) => i % 2);
  const dg = S.distModel({ values: vals, scale: 'linear', group: { codes, categories: ['a', 'b'] } });
  const g2 = S.drawDist(fakeCtx(), dg, 500, 300, 1, opt);
  ok(g2.kind === 'g' && g2.labels.y.length >= 2 && g2.labels.y.every((b) => b.x + b.w <= g2.x0), '1D violins record their value labels left of the axis');
  // Genes: the expression axis
  const gl = S.drawAxis(fakeCtx(), { ...th, font: 'sans' }, G2(), Ys2(), 'CD3E · X', 'leiden');
  ok(gl.length >= 2 && gl.every((b) => b.x + b.w <= 88), `Genes axis records its labels (${gl.length})`);
  section('pills hide the tick labels they cover');
}

// ---------------------------------------------------------------- the caption line under the axes (#6)
{
  const { readFileSync } = await import('node:fs');
  eq(S.footNotes('120 cells ≤ 0 not shown · use Log (x+1)', '4 cells ≤ 0 shown as NA'), '120 cells ≤ 0 not shown · use Log (x+1) · 4 cells ≤ 0 shown as NA', 'both notes on the right, joined');
  eq([S.footNotes('', 'a'), S.footNotes('', '')], ['a', ''], 'empty notes left out');
  const src = readFileSync(join(root, 'src/lib/ui/plot/CellPlot.svelte'), 'utf8');
  const markup = src.slice(src.indexOf('<div class="foot"'));
  ok(src.includes('<div class="foot"') && !src.includes('class="pill"'), 'the hint left the plot: no hint pill, a caption line');
  ok(markup.indexOf('class="hint"') < markup.indexOf('class="dropped"'), 'hint on the left, notes on the right');
  const css = (sel) => {
    const i = src.indexOf(`\n  ${sel} {`);
    return i < 0 ? '' : src.slice(i, src.indexOf('}', i));
  };
  ok(/flex: 0 1 auto/.test(css('.hint')) && /min-width: 0/.test(css('.hint')) && /overflow: hidden/.test(css('.hint')), 'the hint may shrink (truncates)');
  ok(/text-overflow: ellipsis/.test(css('.hint > span')), 'the hint ends in an ellipsis');
  ok(/flex: 0 0 auto/.test(css('.foot .dropped')) && /margin-left: auto/.test(css('.foot .dropped')), 'the notes keep their width, right-aligned: the hint truncates first');
  ok(/color: var\(--sc-muted\)/.test(css('.foot')), 'the caption line is muted');
  ok(/b: \(is1 \? 40 : 28\) \+ FOOT/.test(src), 'the plot box ends above the caption line');
  section('the caption line under the axes');
}

// ---------------------------------------------------------------- 1D strips: Color by
{
  const { dataset, freshControls, distOf, specOf, controlsOf, stateKey, plots } = S;
  dataset.summary = {
    n_obs: 6,
    obs: [
      { name: 'total_counts', kind: 'numeric' },
      { name: 'leiden', kind: 'categorical' },
      { name: 'sample', kind: 'categorical' },
      { name: 'pct_counts_mt', kind: 'numeric' },
    ],
    obsm: [{ key: 'X_umap', width: 2 }],
    layers: ['counts'],
    history: [],
  };
  const d0 = { v: 'obs:total_counts', layer: null, hist: 'hist', bins: 'auto', group: 'leiden', gkind: 'strip', scale: null };
  const c0 = { ...freshControls('metadata', ['total_counts', 'pct_counts_mt']), n_dimensions: '1D', dist: d0 };
  // options and default
  eq(distOf(c0).color, 'group', 'Color by defaults to the group');
  eq(
    S.stripColorOptions(dataset.summary, distOf(c0)).map((o) => o.label),
    ['Group (leiden)', 'None', 'total_counts', 'leiden', 'sample', 'pct_counts_mt'],
    'options: Group (column), None, then the 2D color list',
  );
  eq(S.stripColorOptions(dataset.summary, { group: 'leiden', color: 'gene:CD3E' }).slice(0, 3).map((o) => [o.v, o.label]), [['group', 'Group (leiden)'], ['none', 'None'], ['gene:CD3E', 'gene']], 'a gene color listed as "gene"');
  eq(distOf({ ...c0, dist: { ...d0, color: 'obs:gone' } }).color, 'group', 'a missing column falls back to Group');
  eq(distOf({ ...c0, dist: { ...d0, color: 'junk' } }).color, 'group', 'an unknown value falls back to Group');
  eq([S.stripColorNumeric(dataset.summary, { color: 'obs:sample' }), S.stripColorNumeric(dataset.summary, { color: 'obs:pct_counts_mt' }), S.stripColorNumeric(dataset.summary, { color: 'gene:CD3E' }), S.stripColorNumeric(dataset.summary, { color: 'group' })], [false, true, true, false], 'Color scale and Colormap for numbers and genes only');
  // what is read: as the 2D plot's color request
  eq(S.distRequest({ ...c0, dist: { ...d0, color: 'obs:sample' } }).color, { column: 'sample' }, 'a column: read as the 2D color');
  eq(S.distRequest({ ...c0, dist: { ...d0, color: 'gene:CD3E', color_layer: 'counts' } }).color, { gene: 'CD3E', layer: 'counts' }, 'a gene: read in its layer');
  eq([S.distRequest(c0).color, S.distRequest({ ...c0, dist: { ...d0, color: 'none' } }).color], [null, null], 'Group and None: nothing more read');
  eq(S.distRequest({ ...c0, dist: { ...d0, gkind: 'violin', color: 'obs:sample' } }).color, null, 'violins: no color read');

  // encoding, legend kinds, category colors as on the 2D plot
  const n = 6;
  const group = { kind: 'categorical', codes: Uint8Array.from([0, 0, 0, 1, 1, 1]), categories: ['0', '1'], counts: [3, 3], na_code: 255, n_na: 0, column: 'leiden' };
  const sample = { kind: 'categorical', codes: Uint8Array.from([1, 0, 1, 0, 1, 255]), categories: ['s1', 's2'], counts: [2, 3], na_code: 255, n_na: 1, column: 'sample' };
  const mt = { kind: 'numeric', values: Float32Array.from([1, 5, 2, NaN, 4, 3]), range: [1, 5], n_nan: 1, column: 'pct_counts_mt' };
  const cd3e = { kind: 'numeric', values: Float32Array.from([0, 2, 1, 0, 3, 1]), range: [0, 3], n_nan: 0, gene: 'CD3E', layer: 'X' };
  const o = { highlight: [], colormap: null, scale: null };
  const g = S.stripColor(n, 'group', group, null, o);
  eq([g.legend, g.enc.palette.kind, Array.from(g.enc.slot)], [null, 'cat', [0, 0, 0, 1, 1, 1]], 'Group: the group colors, no legend');
  const nn = S.stripColor(n, 'none', group, null, o);
  eq([nn.legend, nn.enc.palette.kind], [null, 'point'], 'None: plain points, no legend');
  const sc = S.stripColor(n, 'obs:sample', group, sample, o);
  const enc2d = S.encode(n, sample, { highlight: [], colorscale: 'viridis', emphasize: true, gene: false });
  eq([sc.legend?.legend.kind, Array.from(sc.enc.slot)], ['categorical', Array.from(enc2d.slot)], 'a category: a legend, the same slot per value as the 2D plot');
  eq(Array.from(sc.enc.order), Array.from(enc2d.order), 'a category: the 2D plot draw order');
  const num = S.stripColor(n, 'obs:pct_counts_mt', group, mt, { ...o, scale: 'log' });
  eq([num.legend?.legend.kind, num.legend?.legend.scale, num.legend?.legend.tf], ['continuous', 'viridis', 'log'], 'a number: a color bar, viridis, its color scale');
  const gn = S.stripColor(n, 'gene:CD3E', group, cd3e, o);
  eq([gn.legend?.legend.kind, gn.legend?.legend.scale, gn.enc.size], ['continuous', 'Oryel', null], 'a gene: a color bar, Oryel, no sizes');
  eq(S.stripColor(n, 'gene:CD3E', group, cd3e, { ...o, colormap: 'viridis' }).legend.legend.scale, 'viridis', 'a gene: its colormap as picked');
  eq(S.stripColor(n, 'obs:sample', group, null, o).legend, null, 'a color not read (yet, or an error): plain points, no legend');
  const hl = S.stripColor(n, 'obs:sample', group, sample, { ...o, highlight: [1] });
  eq(Array.from(hl.enc.slot), Array.from(S.encode(n, sample, { highlight: [1], colorscale: 'viridis', emphasize: false, gene: false }).slot), 'legend highlight as on the 2D plot');

  // hover rows
  eq(S.stripRows(1, { name: 'leiden', color: group }, { name: 'total_counts', raw: Float32Array.from([10, 1234, 3, 4, 5, 6]) }, sample), [
    { label: 'leiden', value: '0' },
    { label: 'total_counts', value: '1,234' },
    { label: 'sample', value: 's1', swatch: 'var(--sc-cat-1)' },
  ], 'hover: group, value, then the color row with its swatch');
  eq(S.stripRows(5, { name: 'leiden', color: group }, { name: 'total_counts', raw: new Float32Array(6) }, sample)[2], { label: 'sample', value: 'NA', swatch: 'var(--sc-plot-na)' }, 'hover: an NA category');
  eq(S.stripRows(4, { name: 'leiden', color: group }, { name: 'v', raw: new Float32Array(6) }, cd3e)[2], { label: 'CD3E', value: '3' }, 'hover: a gene value, no swatch');
  eq(S.stripRows(0, { name: 'leiden', color: group }, { name: 'v', raw: new Float32Array(6) }, null).length, 2, 'hover with Color by Group (or None): no color row');

  // drawing: the points in the 2D draw order, deterministic; gray 9 for unselected points whatever the color
  const fills = [];
  const rec = () => {
    const t = { measureText: (x) => ({ width: String(x).length * 6 }), font: '', fillStyle: '', globalAlpha: 1 };
    return new Proxy(t, { get: (o2, k) => (k === 'arc' ? (x, y) => fills.push({ x, y, fill: null }) : k === 'fill' ? () => fills.length && fills[fills.length - 1].fill === null && (fills[fills.length - 1].fill = o2.fillStyle) : k in o2 ? o2[k] : () => ({ addColorStop() {} })), set: (o2, k, v) => ((o2[k] = v), true) });
  };
  const th = { fsSm: 12, font: 'sans', axis: '#000', frame: '#ccc', ink: '#000', ink2: '#333', muted: '#777', line: '#ddd', surface: '#fff', bg: '#fff', point: '#888', pointSel: '#000', na: '#bbb', overlay: '#000', halo: '#fff', accent: '#00f', cat: ['#c0', '#c1', '#c2'], mono: 'mono', unused: '#999' };
  const N = 4000;
  const vals = Float32Array.from({ length: N }, (_, i) => (i * 7919) % 101);
  const gcodes = Uint8Array.from({ length: N }, (_, i) => i % 2);
  const scodes = Uint8Array.from({ length: N }, (_, i) => (i >> 1) % 3);
  const sm = { kind: 'categorical', codes: scodes, categories: ['s1', 's2', 's3'], counts: [0, 0, 0], na_code: 255, n_na: 0, column: 'sample' };
  const gm = { kind: 'categorical', codes: gcodes, categories: ['a', 'b'], counts: [N / 2, N / 2], na_code: 255, n_na: 0, column: 'leiden' };
  const opt = { hist: 'hist', bins: 'auto', gkind: 'strip', highlight: [], band: null, cells: null, theme: th, right: 0 };
  const draw = (color, cells = null) => {
    fills.length = 0;
    const m = S.distModel({ values: vals, scale: 'linear', group: { codes: gcodes, categories: ['a', 'b'] } });
    const geo = S.drawDist(rec(), m, 600, 400, 1, { ...opt, color, cells });
    return { geo, dots: fills.filter((f) => f.fill !== null).slice() };
  };
  const e1 = S.stripColor(N, 'obs:sample', gm, sm, o).enc;
  const a = draw(e1);
  const b = draw(S.stripColor(N, 'obs:sample', gm, sm, o).enc);
  eq(a.geo.points.n, 1400, 'strips: 700 points per group (the cap)');
  eq(Array.from(a.geo.points.i.subarray(0, a.geo.points.n)), Array.from(b.geo.points.i.subarray(0, b.geo.points.n)), 'the same data draws in the same order');
  const rank = new Map(Array.from(e1.order, (c, j) => [c, j]));
  const first = Array.from(a.geo.points.i.subarray(0, 700));
  ok(first.every((c, j) => !j || rank.get(first[j - 1]) < rank.get(c)), 'points drawn in the 2D draw order');
  const pal = ['#c0', '#c1', '#c2'];
  ok(a.dots.length >= a.geo.points.n, 'every point drawn');
  const pointFill = (k) => a.dots[k].fill;
  ok(Array.from(a.geo.points.i.subarray(0, 50)).every((c, k) => pointFill(k) === pal[scodes[c] % 3]), 'a category: each point in its value color (as on the 2D plot)');
  // selection: unselected gray 9 (behind), selected keep their color
  const cells = Uint8Array.from({ length: N }, (_, i) => (i % 4 === 0 ? 1 : 0));
  const s = draw(e1, cells);
  const ids = Array.from(s.geo.points.i.subarray(0, s.geo.points.n));
  const unsel = ids.map((c, k) => [c, s.dots[k].fill]).filter(([c]) => !cells[c]);
  const sel = ids.map((c, k) => [c, s.dots[k].fill]).filter(([c]) => cells[c]);
  ok(unsel.length > 0 && unsel.every(([, f]) => f === '#999'), 'a selection: unselected points gray 9');
  ok(sel.length > 0 && sel.every(([c, f]) => f === pal[scodes[c] % 3]), 'a selection: selected points keep their color');
  const sn = draw(S.stripColor(N, 'none', gm, null, o).enc, cells);
  const nsel = Array.from(sn.geo.points.i.subarray(0, sn.geo.points.n)).map((c, k) => [c, sn.dots[k].fill]);
  ok(nsel.every(([c, f]) => (cells[c] ? f === '#000' : f === '#999')), 'None with a selection: selected in the selection color, the rest gray 9');
  ok(draw(S.stripColor(N, 'none', gm, null, o).enc).dots.slice(0, 1400).every((d) => d.fill === '#888'), 'None: the neutral point color');
  // hover: the point under the pointer
  const k = 1399;
  const hit = S.pointAt(a.geo, a.geo.points.x[k], a.geo.points.y[k]);
  eq(hit, a.geo.points.i[k], 'hover: the point under the pointer (the topmost)');
  eq(S.pointAt(a.geo, -100, -100), -1, 'hover: nothing far from the points');
  eq(S.pointXY(a.geo, hit), { x: a.geo.points.x[k], y: a.geo.points.y[k] }, 'hover: the ring where the point was drawn');
  const v1 = draw(null);
  eq(v1.geo.points.n, 1400, 'no Color by encoding: the group colors (older callers)');
  const vg = S.distModel({ values: vals, scale: 'linear', group: { codes: gcodes, categories: ['a', 'b'] } });
  eq(S.drawDist(rec(), vg, 600, 400, 1, { ...opt, gkind: 'violin' }).points, undefined, 'violins: no point overlay');

  // persistence: saved with the view, restored, a change is a change since pin
  const cs = { ...c0, dist: { ...d0, color: 'gene:CD3E', color_layer: 'counts', colormap: 'viridis', color_scale: 'log1p' } };
  const pin = { controls: cs, zoom: null, camera: null, size: [800, 600], markerPx: 3, layer: null };
  const spec = specOf(pin, { id: 'v9', name: 'View 9', created: '' });
  eq([spec.web.dist.color, spec.web.dist.color_layer, spec.web.dist.colormap, spec.web.dist.color_scale], ['gene:CD3E', 'counts', 'viridis', 'log1p'], 'Color by saved in the view (web.dist)');
  const back = controlsOf(JSON.parse(JSON.stringify(spec)));
  eq(distOf(back).color, 'gene:CD3E', 'restored: the same Color by');
  eq(stateKey(back, null), stateKey(cs, null), 'restored: unchanged since pin');
  ok(stateKey({ ...cs, dist: { ...cs.dist, color: 'none' } }, null) !== stateKey(cs, null), 'a Color by change is a change since pin');
  const oldv = { ...spec, web: { ...spec.web, dist: { ...d0, scale: 'linear' } } };
  eq(distOf(controlsOf(oldv)).color, 'group', 'a view saved before Color by: Group');
  // the legend highlight belongs to the Color by: another one clears it
  plots.main = c0;
  plots.current = S.MAIN;
  plots.setDist({ color: 'obs:sample' });
  plots.mainHighlight = [1];
  plots.setDist({ color: 'obs:sample', color_scale: 'log' });
  eq(plots.mainHighlight, [1], 'the same Color by keeps the highlight');
  plots.setDist({ color: 'obs:leiden' });
  eq(plots.mainHighlight, [], 'another Color by clears the highlight');
  section('1D strips: Color by');
}

// ---------------------------------------------------------------- 1D violins: Split by
{
  const { dataset, freshControls, distOf, specOf, controlsOf, stateKey, selection } = S;
  const N = 600;
  dataset.summary = {
    n_obs: N,
    obs: [
      { name: 'total_counts', kind: 'numeric' },
      { name: 'leiden', kind: 'categorical', n_categories: 2 },
      { name: 'condition', kind: 'categorical', n_categories: 2 },
      { name: 'stage', kind: 'categorical', n_categories: 12 },
      { name: 'sample', kind: 'categorical', n_categories: 3 },
      { name: 'is_doublet', kind: 'bool' },
      { name: 'big', kind: 'categorical', n_categories: 24 },
    ],
    obsm: [],
    layers: [],
    history: [],
  };
  // options and the caps (as the Genes tab)
  eq(
    S.splitOptions(dataset.summary, 'leiden').map((o) => [o.label, o.off]),
    [['None', ''], ['condition', ''], ['stage', '12 values · 8 at most'], ['sample', ''], ['is_doublet', ''], ['big', '24 values · 8 at most']],
    'Split by: None, then the categorical columns but Group by; over 8 values off with the reason',
  );
  const d0 = { v: 'obs:total_counts', layer: null, hist: 'hist', bins: 'auto', group: 'leiden', gkind: 'violin', scale: null };
  const c0 = { ...freshControls('metadata', ['total_counts', 'total_counts']), n_dimensions: '1D', dist: d0 };
  const withD = (p) => ({ ...c0, dist: { ...d0, ...p } });
  eq(distOf(c0).split, null, 'Split by defaults to None');
  eq([distOf(withD({ split: 'leiden' })).split, distOf(withD({ split: 'gone' })).split], [null, null], 'the Group by column or a missing column: None');
  eq([distOf(withD({ split: 'stage' })).split, S.distRequest(withD({ split: 'stage' }))], ['stage', { missing: '12 values · 8 at most' }], 'over 8 values: kept, the plot area says why');
  eq(S.distRequest(withD({ split: 'condition' })).split, 'condition', 'violins: the Split by column read');
  eq(S.distRequest(withD({ split: 'condition', gkind: 'strip' })).split, null, 'strips: no Split by');
  eq(S.distRequest(withD({ group: 'big', split: 'sample' })), { missing: '72 groups · 60 at most' }, 'groups × levels over 60: the Genes message in the plot area');
  eq(S.distRequest(withD({ group: 'big', split: 'condition' })).split, 'condition', '48 groups: drawn');

  // drawing: 2 levels split halves, more dodged; level colors; gaps; small sub-groups a median tick
  const vals = Float32Array.from({ length: N }, (_, i) => ((i * 37) % 97) / 10);
  const gcodes = Uint8Array.from({ length: N }, (_, i) => (i < 300 ? 0 : 1));
  // group b: level 1 has only 2 cells
  const s2 = Uint8Array.from({ length: N }, (_, i) => (i < 300 ? i % 2 : i < 302 ? 1 : 0));
  const th = { fsSm: 12, font: 'sans', axis: '#000', frame: '#ccc', ink: '#000', ink2: '#333', muted: '#777', line: '#ddd', surface: '#fff', bg: '#fff', point: '#888', pointSel: '#sel', na: '#bbb', overlay: '#000', halo: '#fff', accent: '#00f', cat: ['#c0', '#c1', '#c2'], mono: 'mono', unused: '#999' };
  const ops = [];
  const rec = () => {
    const st = { measureText: (x) => ({ width: String(x).length * 6 }), font: '', fillStyle: '', strokeStyle: '', globalAlpha: 1, path: [] };
    return new Proxy(st, {
      get: (o, k) => {
        if (k === 'beginPath') return () => (o.path = []);
        if (k === 'moveTo' || k === 'lineTo') return (x, y) => o.path.push([x, y]);
        if (k === 'fill') return () => ops.push({ op: 'fill', style: o.fillStyle, xs: o.path.map((p) => p[0]) });
        if (k === 'stroke') return () => ops.push({ op: 'stroke', style: o.strokeStyle, xs: o.path.map((p) => p[0]) });
        return k in o ? o[k] : () => ({ addColorStop() {} });
      },
      set: (o, k, v) => ((o[k] = v), true),
    });
  };
  const opt = { hist: 'hist', bins: 'auto', gkind: 'violin', highlight: [], band: null, cells: null, theme: th, right: 0 };
  const model = (scodes, cats) => S.distModel({ values: vals, scale: 'linear', group: { codes: gcodes, categories: ['a', 'b'] }, split: { codes: scodes, categories: cats } });
  ops.length = 0;
  const m2 = model(s2, ['ctrl', 'treated']);
  const g2 = S.drawDist(rec(), m2, 600, 400, 1, opt);
  eq([g2.nSplit, m2.split.units.map((u) => [u.code, u.n])], [2, [[0, 150], [1, 150], [2, 298], [3, 2]]], 'split: a sub-group per group × level with cells');
  const cxOf = (q) => g2.x0 + (q + 0.5) * g2.slot;
  const shapes = ops.filter((o) => o.op === 'fill' && (o.style === '#c0' || o.style === '#c1') && o.xs.length > 10);
  eq(shapes.length, 3, 'three shapes (the sub-group of 2 cells: a tick)');
  ok(shapes[0].style === '#c0' && shapes[0].xs.every((x) => x <= cxOf(0) + 1e-6), 'level 1: the left half, its color');
  ok(shapes[1].style === '#c1' && shapes[1].xs.every((x) => x >= cxOf(0) - 1e-6), 'level 2: the right half, its color');
  ok(shapes[0].xs.some((x) => Math.abs(x - cxOf(0)) < 1e-6) && shapes[1].xs.some((x) => Math.abs(x - cxOf(0)) < 1e-6), 'both halves on the center line');
  const tick = ops.filter((o) => o.op === 'stroke' && o.style === '#c1' && o.xs.length === 2);
  ok(tick.length === 1 && tick[0].xs.every((x) => x >= cxOf(1) - 1e-6), 'under 3 cells: a tick at the median on its side');
  // hover: the sub-group under the pointer, the tick too
  const y = (g2.rows[0].y0 + g2.rows[0].y1) / 2;
  eq([S.unitAt(g2, m2, cxOf(0) - 5, y)?.level, S.unitAt(g2, m2, cxOf(0) + 5, y)?.level], [0, 1], 'hover: the half under the pointer');
  eq(S.unitAt(g2, m2, cxOf(1) + 5, y)?.unit.n, 2, 'hover: works on a small sub-group (the tick)');
  // three levels: dodged, a gap where a combination is empty
  const s3 = Uint8Array.from({ length: N }, (_, i) => (i < 300 ? i % 3 : i % 2));
  ops.length = 0;
  const m3 = model(s3, ['x', 'y', 'z']);
  const g3 = S.drawDist(rec(), m3, 600, 400, 1, opt);
  const v3 = ops.filter((o) => o.op === 'fill' && th.cat.includes(o.style) && o.xs.length > 10);
  eq(v3.map((o) => o.style), ['#c0', '#c1', '#c2', '#c0', '#c1'], 'three levels: dodged violins in category order, a gap for the empty one');
  const mid = (xs) => (Math.min(...xs) + Math.max(...xs)) / 2;
  ok(mid(v3[0].xs) < mid(v3[1].xs) && mid(v3[1].xs) < mid(v3[2].xs), 'dodged left to right in category order');
  eq(S.unitAt(g3, m3, g3.x0 + 1.5 * g3.slot + g3.slot * 0.3, (g3.rows[0].y0 + g3.rows[0].y1) / 2), null, 'hover over the gap: no sub-group');
  // a selection: each half a gray outline with the selected share inside
  const cells = Uint8Array.from({ length: N }, (_, i) => (i % 5 === 0 ? 1 : 0));
  ops.length = 0;
  S.drawDist(rec(), model(s2, ['ctrl', 'treated']), 600, 400, 1, { ...opt, cells });
  eq(ops.filter((o) => o.op === 'stroke' && o.style === '#999' && o.xs.length > 10).length, 3, 'a selection: each shape a gray outline');
  eq(ops.filter((o) => o.op === 'fill' && o.style === '#sel').length, 3, 'a selection: the selected share inside each');

  // a legend row selects its level, with the modifiers
  const cond = { kind: 'categorical', codes: s2, categories: ['ctrl', 'treated'], counts: [0, 0], na_code: 255, n_na: 0, column: 'condition' };
  eq(S.pickTip('condition', 'treated'), 'Select condition = treated', 'legend row tooltip');
const rowLabels = (n_na) => S.encode(3, { kind: 'categorical', column: 'phase', codes: Uint8Array.from([0, 1, n_na ? 255 : 0]), categories: ['G1', 'NA'], counts: [1, 1], na_code: 255, n_na }, { highlight: [], colorscale: 'viridis', emphasize: false, gene: false }).legend.items.map((it) => it.label);
eq([rowLabels(1), rowLabels(0)], [['G1', '"NA"'], ['G1', 'NA']], 'legend rows: a category "NA" quoted beside missing values');
  const pk = S.catPick('condition', cond, 1);
  eq([pk.shape.text, pk.shape.values, pk.cells.reduce((a, b) => a + b, 0)], ['condition = treated', ['treated'], 152], 'a legend row: its level as a category shape');
  const grp = S.catPick('leiden', { ...cond, codes: gcodes, categories: ['a', 'b'], column: 'leiden' }, 0);
  selection.clear();
  selection.apply({ op: 'set', shape: pk.shape, on: 'condition', exact: true }, pk.cells);
  eq(selection.current?.count, 152, 'click: the level');
  selection.apply({ op: 'and', shape: grp.shape, on: 'leiden', exact: true }, grp.cells);
  eq(selection.current?.count, 150, 'Ctrl/⌘+click a group label: intersect');
  const lv0 = S.catPick('condition', cond, 0);
  selection.apply({ op: 'add', shape: lv0.shape, on: 'condition', exact: true }, lv0.cells);
  eq(selection.current?.count, 150 + 448, 'Shift+click: add');
  selection.apply({ op: 'sub', shape: pk.shape, on: 'condition', exact: true }, pk.cells);
  eq(selection.current?.count, 448, 'Alt+click: subtract');
  selection.clear();

  // persistence and the view code
  const cs = withD({ split: 'condition' });
  const pin = { controls: cs, zoom: null, camera: null, size: [800, 600], markerPx: 3, layer: null };
  const spec = specOf(pin, { id: 'v7', name: 'View 7', created: '' });
  eq(spec.web.dist.split, 'condition', 'Split by saved in the view');
  const back = controlsOf(JSON.parse(JSON.stringify(spec)));
  eq([distOf(back).split, stateKey(back, null) === stateKey(cs, null)], ['condition', true], 'restored: the same Split by, unchanged since pin');
  ok(stateKey(withD({ split: 'sample' }), null) !== stateKey(cs, null), 'a Split by change is a change since pin');
  const code2 = S.viewCode(spec, dataset.summary);
  ok(/px\.violin\(/.test(code2) && code2.includes('color="condition"') && code2.includes('trace.side = side') && code2.includes('violinmode="overlay"'), 'view code: split violins for 2 values');
  ok(code2.includes('df["condition"] = adata.obs["condition"]') && code2.includes('df["leiden"] = adata.obs["leiden"]'), 'view code: the group and Split by columns');
  const code3 = S.viewCode(specOf({ ...pin, controls: withD({ split: 'sample' }) }, { id: 'v8', name: 'V8', created: '' }), dataset.summary);
  ok(code3.includes('color="sample"') && !code3.includes('trace.side'), 'view code: dodged violins for more values');
  const codeS = S.viewCode(specOf({ ...pin, controls: withD({ gkind: 'strip', color: 'obs:sample' }) }, { id: 'v9', name: 'V9', created: '' }), dataset.summary);
  ok(/px\.strip\(/.test(codeS) && codeS.includes('color="sample"'), 'view code: strips with their Color by');
  const codeN = S.viewCode(specOf({ ...pin, controls: withD({ gkind: 'strip', color: 'gene:CD3E', color_layer: 'X' }) }, { id: 'v10', name: 'V10', created: '' }), dataset.summary);
  ok(/px\.scatter\(/.test(codeN) && codeN.includes('color_continuous_scale="Oryel"') && codeN.includes('adata[:, "CD3E"].X'), 'view code: strips colored by a gene');
  // a number or a gene: a scatter jittered as the app's strips (the group's code + a uniform offset, fixed seed), the
  // groups named on the x axis, so the export matches the screen
  ok(
    codeN.includes('groups = pd.Categorical(df["leiden"]).remove_unused_categories()') &&
      codeN.includes('rng = np.random.default_rng(0)') &&
      codeN.includes('df["x"] = groups.codes + rng.uniform(-0.31, 0.31, len(df))') &&
      /px\.scatter\([\s\S]*x="x"/.test(codeN) &&
      codeN.includes('ticktext=list(groups.categories)'),
    'view code: numeric strip colors jittered (fixed seed), groups on the x axis',
  );
  const codeNum = S.viewCode(specOf({ ...pin, controls: withD({ gkind: 'strip', color: 'obs:total_counts' }) }, { id: 'v12', name: 'V12', created: '' }), dataset.summary);
  ok(/px\.scatter\(/.test(codeNum) && codeNum.includes('rng.uniform(-0.31, 0.31, len(df))') && codeNum.includes('color="total_counts"'), 'view code: a numeric column color jittered too');
  ok(!codeS.includes('rng.uniform') && !codeS.includes('update_xaxes'), 'view code: categorical strip colors stay px.strip');
  const codeH = S.viewCode(specOf({ ...pin, controls: withD({ group: null }) }, { id: 'v11', name: 'V11', created: '' }), dataset.summary);
  ok(/px\.histogram\(/.test(codeH) && codeH.includes('x="total_counts"'), 'view code: a histogram');
  // VIEW_CODE_OUT=<file>: the generated code as JSON, to run in Python (plotly) by hand
  if (process.env.VIEW_CODE_OUT) (await import('node:fs')).writeFileSync(process.env.VIEW_CODE_OUT, JSON.stringify({ gene: codeN, number: codeNum, cat: codeS, split: code2, hist: codeH }));

  // the Genes tab: two Split by values draw split violins too (left half the first value), more stay dodged
  const grid = Float32Array.from({ length: 11 }, (_, j) => j * 0.5);
  const unit = (gi, si, color) => ({ label: `g${gi}`, slab: `s${si}`, gi, si, color, n: 100, pct: 0.6, q1: 0.5, med: 1.5, q3: 3, tlo: 0, thi: 5, p5: 0, p95: 4.5, dens: Float32Array.from(grid, (_, j) => 0.1 + 0.05 * Math.sin(j)), peak: 0.15, pts: [] });
  const gm = (nS) => ({ kind: 'cat', units: [0, 1].flatMap((gi) => Array.from({ length: nS }, (_, si) => unit(gi, si, th.cat[si]))), grid, wmax: 0.15, nG: 2, nS, nAll: 2, split: 'cond', splitLabels: Array.from({ length: nS }, (_, j) => `s${j}`), splitColors: th.cat.slice(0, nS), ylo: 0, yhi: 5, n: 100 });
  const gopts = { mark: 'violin', box: true, whisk: 'tukey', points: false, width: 'pct', cellsAs: 'points', band: false };
  const gth = { ink: '#000', axis: '#000', frame: '#ccc', track: '#eee', point: '#888', halo: '#fff', hover: '#f0f0f0', cat: th.cat, font: 'sans', mono: 'mono' };
  const genes = (nS) => {
    const m = gm(nS);
    const G = S.geometry(m, 600, 400);
    ops.length = 0;
    S.drawCat(rec(), gth, m, G, S.yScale(m, G), gopts, -1);
    return { G, v: ops.filter((o) => o.op === 'fill' && th.cat.includes(o.style) && o.xs.length > 10) };
  };
  const two = genes(2);
  const center = (gi) => Math.round(two.G.x0 + gi * two.G.gslot + two.G.gslot / 2);
  eq(two.v.map((o) => o.style), ['#c0', '#c1', '#c0', '#c1'], 'Genes, 2 values: a half per value');
  ok(two.v.every((o, k) => (k % 2 === 0 ? o.xs.every((x) => x <= center(k >> 1) + 1e-6) : o.xs.every((x) => x >= center(k >> 1) - 1e-6))), 'Genes, 2 values: the first value left, the second right, on the group center');
  const three = genes(3);
  ok(three.v.every((o) => o.xs.some((x) => x < mid(o.xs) - 0.5) && o.xs.some((x) => x > mid(o.xs) + 0.5)), 'Genes, 3 values: whole violins, dodged');
  ok(mid(three.v[0].xs) < mid(three.v[1].xs) && mid(three.v[1].xs) < mid(three.v[2].xs), 'Genes, 3 values: in category order');
  section('1D violins: Split by');
}

// ---------------------------------------------------------------- group labels in the app (HANDOFF 2026-12-28): the
// embed's rule in the 1D violins and strips and the Genes tab: level while every slot keeps 6 characters, else -45°, the
// band at most 30% of the plot's (row's) height, cut in the middle; the full name on hover along the slanted label
{
  const th = { fsSm: 12, font: 'sans', axis: '#000', frame: '#ccc', ink: '#000', ink2: '#333', muted: '#777', line: '#ddd', surface: '#fff', bg: '#fff', point: '#888', pointSel: '#000', na: '#bbb', overlay: '#000', halo: '#fff', accent: '#00f', cat: ['#111', '#222', '#333'], mono: 'mono', unused: '#999' };
  const texts = [];
  let rotated = 0;
  // `cw` px a character: 12 makes a 52 px slot (the 1D plot's least) keep under 6 characters
  const rec = (cw = 6) => {
    const o = { measureText: (t) => ({ width: String(t).length * cw }), font: '', textAlign: 'start', textBaseline: 'alphabetic', fillStyle: '', strokeStyle: '', globalAlpha: 1 };
    return new Proxy(o, {
      get: (t, k) => {
        if (k === 'fillText') return (s) => texts.push(String(s));
        if (k === 'rotate') return (a) => Math.abs(a + Math.PI / 4) < 1e-9 && rotated++;
        return k in t ? t[k] : () => ({ addColorStop() {} });
      },
      set: (t, k, v) => ((t[k] = v), true),
    });
  };
  const names = [1, 2, 3, 4, 5, 6, 7, 8].map((k) => `gametocyte_STAGE_HR${k}`);
  const N = 800;
  const vals = Float32Array.from({ length: N }, (_, i) => ((i * 37) % 97) / 10);
  const codes = Uint8Array.from({ length: N }, (_, i) => i % names.length);
  const opt = { hist: 'hist', bins: 'auto', gkind: 'violin', highlight: [], band: null, cells: null, theme: th, right: 0 };
  const own = (t, l) => t === l || (t.includes('…') && l.startsWith(t.slice(0, t.indexOf('…'))) && l.endsWith(t.slice(t.indexOf('…') + 1)) && t.length - t.indexOf('…') - 1 >= 4);
  for (const [tag, w, gkind] of [['1D violins', 500, 'violin'], ['1D strips', 500, 'strip']]) {
    texts.length = 0;
    rotated = 0;
    const m = S.distModel({ values: vals, scale: 'linear', group: { codes, categories: names } });
    const g = S.drawDist(rec(12), m, w, 300, 1, { ...opt, gkind });
    const labs = texts.filter((t) => names.some((n) => own(t, n)));
    ok(g.rot && rotated === names.length, `${tag}: ${names.length} look-alike labels at -45° (slot ${g.slot.toFixed(0)} px)`);
    eq(labs.length, names.length, `${tag}: every label drawn (${labs.slice(0, 2).join(', ')}, …)`);
    eq(new Set(labs).size, names.length, `${tag}: the labels stay distinct`);
    ok(labs.every((t, k) => t.endsWith(`HR${k + 1}`)), `${tag}: each keeps its end`);
    const rowH = g.rows[0].y1 + g.labH - g.rows[0].y0 + 6;
    ok(g.labH <= Math.ceil(0.3 * rowH) + 1, `${tag}: the band ${g.labH} px, at most 30% of the row (${rowH.toFixed(0)} px)`);
    // hover: on the label's start, and 20 px down along it (down-left at 45°)
    const cx = g.x0 + g.slot / 2;
    eq(S.groupAt(g, cx, g.rows[0].y1 + 10), 0, `${tag}: the first label under the pointer`);
    eq(S.groupAt(g, cx + g.slot - 20, g.rows[0].y1 + 30), 1, `${tag}: along the second label, its group`);
  }
  // 6 characters and more kept: level, cut in the middle
  {
    texts.length = 0;
    rotated = 0;
    const m = S.distModel({ values: vals, scale: 'linear', group: { codes, categories: names } });
    const g = S.drawDist(rec(), m, 500, 300, 1, opt);
    const labs = texts.filter((t) => names.some((n) => own(t, n)));
    ok(!g.rot && rotated === 0, `1D: a ${g.slot.toFixed(0)} px slot keeps 6 characters: level`);
    ok(labs.length === names.length && new Set(labs).size === names.length && labs.every((t, k) => t.includes('…') && t.endsWith(`HR${k + 1}`)), `1D level: cut in the middle, distinct (${labs[0]})`);
  }
  // short labels: level, as before
  {
    texts.length = 0;
    rotated = 0;
    const m = S.distModel({ values: vals, scale: 'linear', group: { codes: codes.map((c) => c % 3), categories: ['a', 'b', 'c'] } });
    const g = S.drawDist(rec(), m, 500, 300, 1, opt);
    ok(!g.rot && rotated === 0 && ['a', 'b', 'c'].every((l) => texts.includes(l)), '1D: short labels level and whole');
  }
  // names a middle cut makes read the same (gametocyte_…_A three times): told apart, at -45° and level
  {
    const gam = ['gametocyte_mixed_late_A', 'gametocyte_female_late_A', 'gametocyte_male_late_A'];
    const isGam = (t) => t.startsWith('g') && t.includes('…');
    for (const [tag, cw, w, h] of [['-45°', 12, 300, 600], ['level', 6, 360, 300]]) {
      texts.length = 0;
      const m = S.distModel({ values: vals, scale: 'linear', group: { codes: codes.map((c) => c % 3), categories: gam } });
      const g = S.drawDist(rec(cw), m, w, h, 1, opt);
      const labs = texts.filter(isGam);
      eq([!!g.rot, labs.length], [tag !== 'level', 3], `1D, gametocyte_…_A ${tag}: 3 cut labels (${labs.join(', ')})`);
      eq(new Set(labs).size, 3, `1D, gametocyte_…_A ${tag}: told apart (${labs.join(", ")})`);
    }
  }
  // gametocyte_STAGE_HR1/2/3_replicate_A (the browser check): told apart, each keeping its HR number, at every size
  {
    const hr = [1, 2, 3].map((k) => `gametocyte_STAGE_HR${k}_replicate_A`);
    const isHr = (t) => t.includes('…') && hr.some((n) => n.includes(t.split('…').filter(Boolean)[0] ?? '\0'));
    for (const [cw, w, h] of [[12, 300, 600], [6, 360, 300], [7, 390, 400], [7, 150, 400], [7, 200, 300]]) {
      texts.length = 0;
      const m = S.distModel({ values: vals, scale: 'linear', group: { codes: codes.map((c) => c % 3), categories: hr } });
      S.drawDist(rec(cw), m, w, h, 1, opt);
      const labs = texts.filter(isHr);
      eq(labs.length, 3, `1D, HR1/2/3_replicate_A at ${w} × ${h}: 3 cut labels (${labs.join(', ')})`);
      eq(new Set(labs).size, 3, `1D, HR1/2/3_replicate_A at ${w} × ${h}: told apart (${labs.join(', ')})`);
      ok(labs.every((t, k) => t.includes(`R${k + 1}`) || t.includes(`${k + 1}_`)), `1D, HR1/2/3_replicate_A at ${w} × ${h}: each keeps its number`);
    }
  }
  // the Genes tab (scrolling slots): -45° with room left of the first group, the band capped, hover along a label
  {
    const grid = Float32Array.from({ length: 11 }, (_, j) => j * 0.5);
    const unit = (gi) => ({ label: names[gi], slab: '', gi, si: 0, color: '#111', n: 100, pct: 0.6, q1: 0.5, med: 1.5, q3: 3, tlo: 0, thi: 5, p5: 0, p95: 4.5, dens: Float32Array.from(grid, () => 0.2), peak: 0.2, pts: [] });
    const m = { kind: 'cat', units: names.map((_, gi) => unit(gi)), grid, wmax: 0.2, nG: names.length, nS: 1, nAll: names.length, split: '', splitLabels: [], splitColors: [], ylo: 0, yhi: 5, n: 100 };
    const gth = { ink: '#000', axis: '#000', frame: '#ccc', track: '#eee', point: '#888', halo: '#fff', hover: '#f0f0f0', cat: th.cat, font: 'sans', mono: 'mono' };
    const gopts = { mark: 'violin', box: true, whisk: 'tukey', points: false, width: 'pct', cellsAs: 'points', band: false };
    const level = S.geometry(m, 300, 400);
    const G = S.labeledGeometry(rec(), gth, m, 300, 400);
    ok(G.rot && !level.rot, `Genes: look-alike labels at -45° (slot ${G.slot.toFixed(0)} px)`);
    ok(G.t0 - G.y1 - 2 <= Math.ceil(0.3 * 400) + 1, 'Genes: the band at most 30% of the height');
    ok(G.x0 >= G.rot * Math.SQRT1_2 + 4 - G.slot / 2 - 1, 'Genes: room left of the first group for its label');
    texts.length = 0;
    rotated = 0;
    S.drawCat(rec(), gth, m, G, S.yScale(m, G), gopts, -1);
    const labs = texts.filter((t) => names.some((n) => own(t, n)));
    eq(labs.length, names.length, `Genes: every label drawn (${labs[0]}, …)`);
    eq(new Set(labs).size, names.length, 'Genes: the labels stay distinct');
    eq(S.hitAt(m, G, G.x0 + G.slot * 1.5 - 20, G.lab + 4 + 20), 1, 'Genes: along the second label, its group');
    ok(S.labeledGeometry(rec(), gth, { ...m, units: m.units.map((u, k) => ({ ...u, label: 'abc'[k % 3] })) }, 300, 400).rot === undefined, 'Genes: short labels level');
  }
  section('group labels: -45°, cut in the middle, the band capped, hover along a label');
}

function G2() {
  const grid = Float32Array.from({ length: 11 }, (_, j) => j * 0.5);
  const unit = { label: 'a', slab: '', gi: 0, si: 0, color: '#000', n: 100, pct: 0.6, q1: 0.5, med: 1.5, q3: 3, tlo: 0, thi: 5, p5: 0, p95: 4.5, dens: Float32Array.from(grid, () => 0.2), peak: 0.2, pts: [0, 1, 2] };
  G2.m = { kind: 'cat', units: [unit], grid, wmax: 0.2, nG: 1, nS: 1, nAll: 1, split: '', splitLabels: [], splitColors: [], ylo: 0, yhi: 5, n: 100 };
  return S.geometry(G2.m, 600, 400);
}
function Ys2() {
  return S.yScale(G2.m, S.geometry(G2.m, 600, 400));
}

console.log(`ok · ${n} checks on axis scales and the hover readout`);
process.exit(0);
