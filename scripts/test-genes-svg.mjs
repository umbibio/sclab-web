// The Genes figure as SVG (src/lib/plot/genesFigure.ts genesSvg through svgCanvas.ts) on the mock backend, in node: the file is
// well-formed XML, holds shapes and text for what the PNG draws (violins, box, strip points, trend line, band, bins,
// % expressing track, axes, Split by's legend) and no raster; the canvas-like writer's state, clip, circle and text rules.
//
//   node scripts/test-genes-svg.mjs
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'genes-svg-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/genes-svg.entry.ts'), formats: ['es'], fileName: 'genes-svg' } },
});
const { MockBackend, catModel, numModel, geometry, AXIS_W, genesSvg, genesRequest, OPTS_DEF, SvgCanvas } = await import(pathToFileURL(join(out, 'genes-svg.js')).href);

let checks = 0;
const ok = async (name, fn) => {
  await fn();
  checks++;
  console.log(`ok ${name}`);
};

/** A small well-formedness check (tags balance, attributes quoted, entities escaped); returns the element counts. */
function parse(svg) {
  const counts = {};
  const stack = [];
  const re = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>|([^<]+)/g;
  let pos = 0;
  let m;
  while ((m = re.exec(svg))) {
    assert.equal(m.index, pos, `unparsed text at ${pos}: ${svg.slice(pos, pos + 60)}`);
    pos = re.lastIndex;
    if (m[5] !== undefined) {
      assert.ok(!/&(?!(amp|lt|gt|quot|apos|#\d+);)/.test(m[5]), `bad entity in text: ${m[5].slice(0, 40)}`);
      continue;
    }
    const [, close, name, , self] = m;
    if (close) assert.equal(stack.pop(), name, `closing </${name}>`);
    else {
      counts[name] = (counts[name] ?? 0) + 1;
      if (!self) stack.push(name);
    }
  }
  assert.equal(pos, svg.length, 'trailing text');
  assert.deepEqual(stack, [], 'every element closed');
  return counts;
}

const th = { ink: '#1b1f2a', axis: '#5b6270', frame: '#dfe2e8', track: '#e9eaee', point: '#3a4150', halo: '#ffffff', hover: '#f7f8fa', cat: Array.from({ length: 10 }, (_, i) => `hsl(${i * 36} 60% 50%)`), font: 'Inter, "Helvetica Neue", sans-serif', mono: 'ui-monospace, monospace' };
const bg = '#ffffff';
const be = new MockBackend();
const H = 520;
const W = 900;
const fig = (x, o = {}, split = '') => ({ gene: 'CD3E', layer: null, x, split, o: { ...OPTS_DEF, ...o } });

async function cat(f, nPoints = 2000, width = W) {
  const r = genesRequest(f, 'cat', true, false, nPoints);
  const res = await be.call(r.m, r.p);
  assert.equal(res.state, 'ok');
  const m = catModel(res, th.cat);
  const G = geometry(m, Math.max(120, width - AXIS_W), H);
  return { res, m, G, svg: genesSvg(th, bg, m, G, f, res.layer_label, H) };
}
async function num(f, nPoints = 2000) {
  const r = genesRequest(f, 'num', false, false, nPoints);
  const res = await be.call(r.m, r.p);
  assert.equal(res.state, 'ok');
  const m = numModel(res, false);
  const G = geometry(m, W - AXIS_W, H);
  return { res, m, G, svg: genesSvg(th, bg, m, G, f, res.layer_label, H) };
}
const texts = (svg) => [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((x) => x[1]);

// ---------------------------------------------------------------- the writer
await ok('SvgCanvas: state, transform, circle runs, clip, text', () => {
  const c = new SvgCanvas();
  c.fillStyle = '#ff0000';
  c.globalAlpha = 0.5;
  for (let i = 0; i < 3; i++) {
    c.beginPath();
    c.arc(10 + i, 20, 2, 0, 6.2832);
    c.fill();
  }
  c.globalAlpha = 1;
  c.save();
  c.translate(100, 0);
  c.beginPath();
  c.rect(0, 0, 10, 10);
  c.clip();
  c.fillStyle = '#00ff00';
  c.fillRect(1, 2, 3, 4);
  c.restore();
  c.font = '600 12px Inter, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'top';
  c.fillText('a < b & "c"', 5, 5);
  c.save();
  c.translate(14, 50);
  c.rotate(-Math.PI / 2);
  c.fillText('rot', 0, 0);
  c.restore();
  c.strokeStyle = '#000';
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(5, 5);
  c.stroke();
  const svg = c.svg(200, 100);
  const n = parse(svg);
  assert.equal(n.circle, 3, 'three circles');
  assert.equal(n.g, 2, 'one group for the circle run, one for the clip');
  assert.match(svg, /<g fill="#ff0000" fill-opacity="0.5"><circle/, 'the run shares fill and opacity');
  assert.match(svg, /<clipPath id="c1"><path d="M100 0L110 0L110 10L100 10Z"\/><\/clipPath>/, 'the clip baked with the translate');
  assert.match(svg, /<rect x="101" y="2" width="3" height="4" fill="#00ff00"\/>/, 'fillRect baked');
  assert.match(svg, /text-anchor="middle"/);
  assert.match(svg, /a &lt; b &amp; &quot;c&quot;/, 'text escaped');
  assert.match(svg, /<text transform="matrix\(0 -1 1 0 14 50\)"/, 'a rotated text keeps its matrix');
  assert.match(svg, /stroke-width="2"/);
  assert.ok(!svg.includes('<image'));
});

// ---------------------------------------------------------------- by a category
const violins = await cat(fig('leiden'));
await ok('violins: well-formed, no raster, one violin per group', () => {
  const n = parse(violins.svg);
  assert.ok(!/<image|data:image|<canvas|<foreignObject/i.test(violins.svg), 'no raster or embedded HTML');
  assert.match(violins.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="\d+" height="520" viewBox="0 0 \d+ 520">/);
  const k = violins.m.units.length;
  // violin outlines: closed paths with one fill each, over the shared grid (2 x grid points)
  const outlines = [...violins.svg.matchAll(/<path d="(M[^"]*Z)" fill="([^"]+)" fill-opacity="0\.88"\/>/g)];
  assert.equal(outlines.length, violins.m.units.filter((u) => u.peak > 0).length, 'a filled outline per violin');
  assert.ok(outlines.every((o) => (o[1].match(/L/g) ?? []).length >= violins.res.n_grid * 2 - 1), 'each outline follows the grid');
  assert.ok(new Set(outlines.map((o) => o[2])).size > 1, 'group colors');
  // box (an IQR rect per group + median dot) and the % track
  assert.ok(n.rect >= k + 1, `IQR bars (${n.rect})`);
  assert.ok((violins.svg.match(/A2 2 0 0 1/g) ?? []).length >= 2 * k, 'rounded track bars');
  assert.ok(n.circle >= k, 'median dots');
  const t = texts(violins.svg);
  assert.ok(t.includes('CD3E · ' + violins.res.layer_label), 'y title');
  assert.ok(t.includes('leiden') && t.includes('% expressing'), 'x column and track labels');
  for (const g of violins.res.groups) assert.ok(t.includes(g.group), `group label ${g.group}`);
  assert.ok(t.some((x) => /^\d+%$/.test(x) || x === '&lt;1%'), 'track values');
  assert.ok(t.includes('0') && t.some((x) => /^\d+(\.\d)?$/.test(x)), 'y ticks');
  assert.ok(/transform="matrix\(0 -1 1 0 14 /.test(violins.svg), 'the y title is rotated');
  assert.ok(!t.includes('is_doublet'), 'no legend without Split by');
});

const noBox = await cat(fig('leiden', { box: false }));
await ok('Box off draws no IQR bars', () => {
  parse(noBox.svg);
  assert.ok(noBox.svg.length < violins.svg.length);
  assert.ok((noBox.svg.match(/<circle/g) ?? []).length < (violins.svg.match(/<circle/g) ?? []).length);
});

const strip = await cat(fig('leiden', { mark: 'strip' }), 300);
await ok('strip: points as circles in groups, median ticks, no violin outlines, reasonable size', () => {
  const n = parse(strip.svg);
  const pts = strip.m.units.reduce((a, u) => a + u.pts.length, 0);
  assert.ok(pts > 100 && pts <= 300 + strip.m.units.length * 2, `points ${pts}`);
  assert.ok(n.circle >= pts, `a circle per point (${n.circle} >= ${pts})`);
  assert.ok(!/fill-opacity="0\.88"/.test(strip.svg), 'no violins');
  assert.ok(strip.svg.includes('stroke-linecap="round"'), 'median ticks');
  assert.ok(strip.svg.length < 300 * 90 + 40_000, `size ${strip.svg.length}`);
  assert.ok(n.g >= 1, 'points share style groups');
});

const split = await cat(fig('leiden', {}, 'is_doublet'));
await ok('Split by: legend band with the column and one swatch + label per value, chart shifted down', () => {
  parse(split.svg);
  const t = texts(split.svg);
  assert.ok(t.includes('is_doublet'), 'the Split by column');
  for (const l of split.m.splitLabels) assert.ok(t.includes(l), `legend label ${l}`);
  for (const c of split.m.splitColors) assert.ok(split.svg.includes(`fill="${c}"`), `legend swatch ${c}`);
  const h = +/height="(\d+(?:\.\d+)?)"/.exec(split.svg)[1];
  assert.ok(h > H, `the band adds height (${h})`);
  assert.ok(violins.svg.includes('height="520"'));
  assert.ok(split.m.units.length > violins.m.units.length, 'a unit per group x split value');
});

const many = await cat(fig('leiden'), 2000, 300);
await ok('many groups: the full scrolled width is written', () => {
  parse(many.svg);
  const w = +/width="(\d+(?:\.\d+)?)"/.exec(many.svg)[1];
  assert.equal(w, AXIS_W + many.G.cw);
  assert.ok(many.G.scroll && w > W, `${w} wide`);
});

// ---------------------------------------------------------------- along a number
const trend = await num(fig('qc_score', { fit: 'loess', band: true }));
await ok('trend: points, fit line and band, bins, % track, axes', () => {
  const n = parse(trend.svg);
  assert.ok(!/<image|data:image/i.test(trend.svg));
  assert.ok(trend.m.fit, 'the mock fit');
  assert.ok(trend.svg.includes(`stroke="${th.cat[0]}" stroke-width="2"`), 'the fit line in the first palette color');
  assert.ok(trend.svg.includes(`fill="${th.cat[0]}" fill-opacity="0.16"`), 'the 95% band');
  assert.ok(n.circle >= trend.m.bins.filter((b) => b.n).length * 2 + trend.m.xs.length * 0.5, 'bins and points');
  assert.equal(n.clipPath, 1, 'the panel is clipped');
  assert.ok(/<clipPath id="c1"><path d="M[\d. ]+L/.test(trend.svg));
  const t = texts(trend.svg);
  assert.ok(t.includes('qc_score') && t.includes('% expressing') && t.includes('100%') && t.includes('50%'), 'axis labels');
  assert.ok(t.includes('CD3E · ' + trend.res.layer_label));
  assert.ok(trend.svg.includes('stroke="#1b1f2a" stroke-width="2" stroke-opacity="0.75"'), 'the bins IQR bars');
});
await ok('trend: no band, no fit', async () => {
  const a = await num(fig('qc_score', { fit: 'loess', band: false }));
  parse(a.svg);
  assert.ok(!a.svg.includes('fill-opacity="0.16"'));
  const b = await num(fig('qc_score', { fit: 'none' }));
  parse(b.svg);
  assert.ok(!b.svg.includes(`stroke="${th.cat[0]}"`));
});
const dens = await num(fig('total_counts', { cellsAs: 'density', binMode: 'quantile' }));
await ok('density: the 2D histogram as rectangles', () => {
  const n = parse(dens.svg);
  assert.ok(n.rect > 20, `${n.rect} rects`);
  assert.ok(dens.svg.length < 400_000, `size ${dens.svg.length}`);
});

console.log(`${checks} checks`);

// GENES_SVG_DIR=<dir>: write the figures there for a look
if (process.env.GENES_SVG_DIR) {
  const { writeFileSync, mkdirSync } = await import('node:fs');
  mkdirSync(process.env.GENES_SVG_DIR, { recursive: true });
  for (const [k, v] of Object.entries({ violins, strip, split, many, trend, dens })) writeFileSync(join(process.env.GENES_SVG_DIR, `${k}.svg`), v.svg);
}
