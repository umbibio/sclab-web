// View links' format (src/lib/state/viewLink.ts; docs/contracts/view-links.md) in node, no app state. Synthetic values
// only. Checks: encode/decode round trip (plot and Genes state, every filter kind, a box and a lasso, a unicode name);
// a selection's "not"; the version (2 with a "not", else 1; above 2: newer; 0, missing or not a number: unreadable; no `view=`: not a link); junk (not base64url,
// not JSON, wrong kinds, wrong types, a malformed selection, a URL as the name); the size (a typical link, a long
// selection, long gene and column names); nothing path- or URL-like in a link (the name without its folder, the
// address without kernel / token / old fragment, unknown keys dropped); the diffs a copy puts in; the fingerprint's input.
//
//   node scripts/test-view-links.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'view-links-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/view-links.entry.ts'), formats: ['es'], fileName: 'links' } },
});
const L = await import(pathToFileURL(join(out, 'links.js')).href);
const { LINK_V, LINK_MAX, VIEW_LINK_TEXT: T, encodeFragment, decodeFragment, isLinkFragment, linkUrl, cleanAddress, linkName, sameName, plotDiff, genesOptsDiff, fingerprintInput, sha256Hex } = L;

let n = 0;
/** JSON with object keys sorted: key order is not part of the format */
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));
const eq = (got, want, what) => {
  n++;
  const a = canon(got);
  const b = canon(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64url');
const payloadOf = (frag) => JSON.parse(Buffer.from(new URLSearchParams(frag).get('view'), 'base64url').toString('utf8'));
const frag = (p, v = 1) => `v=${v}&view=${b64(typeof p === 'string' ? p : JSON.stringify(p))}`;

// ================================================================ round trip
eq(LINK_V, 2, 'the newest version: 2');
const plot = {
  kind: 'plot',
  name: 'pbmc3k',
  fp: '3f2a9c1d',
  plot: {
    data_key: 'X_umap',
    selected_axes_1: 'X_UMAP 1',
    selected_axes_2: 'X_UMAP 2',
    color: 'leiden',
    gene: { gene: 'CD3E', layer: 'counts_log1p', colorscale: 'viridis' },
    n_dimensions: '1D',
    dist: { v: 'gene:CD3E', layer: null, hist: 'density', bins: '50', group: 'leiden', gkind: 'violin', scale: 'log1p', split: 'stage' },
    marker_size: 1.5,
    marker_opacity: 0.6,
    aspect_equal: true,
    scale_color: 'log',
    colorscale: 'Oryel',
  },
  sel: {
    filters: {
      leiden: { isin: ['0', '1', '2', '3'] },
      is_doublet: { isin: [false] },
      stage: { not_in: ['S1'] },
      total_counts: { between: [1200, 3400.0000000000005] },
      pct: { ge: 0.25 },
      n_genes: { le: 8 },
      phase: { isna: true },
      sample: { notna: true },
      batch: { isin: ['b1', 'NA'], na: true },
    },
    shape: { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: [[1.234567891, -3.4], [5.6, 7.8], [2.1, 9.9]] },
  },
};
let f = encodeFragment(plot);
ok(f.startsWith('v=1&name=pbmc3k&view='), `the fragment: v=1&name=…&view=… (${f.slice(0, 32)})`);
ok(/^v=1&name=pbmc3k&view=[A-Za-z0-9_-]+$/.test(f), 'URL-safe: base64url, no padding, no "?", "#", "+", "/"');
let d = decodeFragment(`#${f}`);
eq(d.ok, true, 'decodes');
eq(d.link.kind, 'plot', 'kind');
eq([d.link.name, d.link.fp], ['pbmc3k', '3f2a9c1d'], 'name and fingerprint');
eq(d.link.plot.color, 'leiden', 'Color by');
eq(d.link.plot.gene, { gene: 'CD3E', layer: 'counts_log1p', colorscale: 'viridis' }, 'the gene');
eq(d.link.plot.dist, { layer: null, hist: 'density', bins: '50', group: 'leiden', gkind: 'violin', v: 'gene:CD3E', scale: 'log1p', split: 'stage' }, '1D options (Group by, Split by)');
eq([d.link.plot.n_dimensions, d.link.plot.marker_size, d.link.plot.marker_opacity, d.link.plot.aspect_equal, d.link.plot.scale_color, d.link.plot.colorscale], ['1D', 1.5, 0.6, true, 'log', 'Oryel'], 'mode and options');
eq(d.link.sel.filters, plot.sel.filters, 'every filter kind, numbers exact');
eq(d.link.sel.shape, { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: [[1.234568, -3.4], [5.6, 7.8], [2.1, 9.9]] }, 'the lasso: 7 significant digits');
// a box on metadata axes, and a sel without filters
f = encodeFragment({ kind: 'plot', name: 'x', fp: '', plot: {}, sel: { filters: {}, shape: { type: 'box', dims: ['total_counts', 'n_genes'], x: [1, 2], y: [3, 4] } } });
d = decodeFragment(f);
eq(d.link.sel, { filters: {}, shape: { type: 'box', dims: ['total_counts', 'n_genes'], x: [1, 2], y: [3, 4] } }, 'a box on two columns');
eq(d.link.fp, '', 'no fingerprint: none');
eq(payloadOf(f).d, { n: 'x' }, 'no fingerprint: d.f left out');
// genes
const genes = { kind: 'genes', name: 'Ünïcode · 数据', fp: 'deadbeef', genes: { gene: 'MS4A1', layer: null, x: 'pseudotime', split: '', cells: 'selection', o: { fit: 'spline', period: 1, mark: 'strip', bins: 30 } } };
d = decodeFragment(encodeFragment(genes));
eq(d.link, { kind: 'genes', name: 'Ünïcode · 数据', fp: 'deadbeef', genes: genes.genes }, 'a Genes tab, a unicode name');
eq(decodeFragment(encodeFragment({ ...genes, genes: { ...genes.genes, x: '', cells: 'all', o: { fit: 'none', period: null } } })).link.genes, { gene: 'MS4A1', layer: null, x: '', split: '', cells: 'all', o: { fit: 'none', period: null } }, 'X to choose, no fit');
eq(decodeFragment(encodeFragment({ kind: 'plot', name: 'a', fp: '', plot: {} })).link, { kind: 'plot', name: 'a', fp: '', plot: {} }, 'a fresh plot: empty state');
eq(decodeFragment(encodeFragment({ kind: 'plot', name: 'a', fp: '0123456789abcdef', plot: {} })).link.fp, '01234567', 'the fingerprint: 8 hex characters');

// ================================================================ the readable name= (for people: never read back)
{
  const link = (name, label) => encodeFragment({ kind: 'plot', name, fp: '', plot: {}, ...(label !== undefined ? { label } : {}) });
  const named = (fr) => new URLSearchParams(fr).get('name');
  ok(link('PBMC 3k').startsWith('v=1&name=PBMC%203k&view='), 'URL-encoded, before view=');
  eq(named(link('a & b=c#d+e/f?g', 'a & b=c#d+e/f?g')), 'a & b=c#d+e/f?g', 'what would end a parameter is encoded');
  eq(link('pbmc (2)').split('&')[1], 'name=pbmc', 'the name the payload has');
  const long = 'n'.repeat(100);
  eq([named(link(long)), payloadOf(link(long)).d.n], [`${'n'.repeat(59)}…`, long], 'capped at 60 (the payload keeps the whole name)');
  eq([...named(link('🧬'.repeat(80)))].length, 60, 'by characters');
  const shown = link('pbmc3k', 'PBMC 3k · healthy');
  eq([named(shown), payloadOf(shown).d.n, decodeFragment(shown).link.name], ['PBMC 3k · healthy', 'pbmc3k', 'pbmc3k'], 'the name as shown in name= only');
  const xss = link('a', '<img src=x onerror=alert(1)>');
  ok(!/[<>" ]/.test(xss), 'markup in a title: encoded');
  eq(decodeFragment(xss).ok, true, 'and the link reads');
  eq([named(link('a', 'see https://example.test/x')), named(link('a', '  '))], [null, null], 'an address or nothing: no name=');
  eq(named(link('a', 'x\ud800y\n z')), 'xy z', 'a lone surrogate and control characters: out, no throw');
  // old links, without name=, decode; a changed name= changes nothing
  const old = frag({ k: 'plot', d: { n: 'pbmc3k' }, s: { color: 'leiden' } });
  eq(decodeFragment(old).link, { kind: 'plot', name: 'pbmc3k', fp: '', plot: { color: 'leiden' } }, 'a link without name= decodes');
  eq(decodeFragment(old.replace('&view=', '&name=Something%20else%E0%A4%A&view=')).link, decodeFragment(old).link, 'name= is ignored, the payload is what counts');
  eq(L.besideSrc('src=https://d.example.test/a.zarr&title=A', 'v=1&name=A&view=xyz'), 'src=https://d.example.test/a.zarr&title=A&name=A&v=1&view=xyz', 'the viewer tier: src first, then name, v, view');
  eq([L.besideSrc('src=a', 'v=1&view=x'), L.besideSrc('', 'v=1&name=a&view=x')], ['src=a&v=1&view=x', 'v=1&name=a&view=x'], 'without a name or without src');
}

// ================================================================ the version
eq(decodeFragment(frag({ k: 'plot', d: { n: 'a' }, s: {} }, 3)), { ok: false, why: 'newer' }, 'v=3: newer');
// "not": the selection left out, nested; version 2, so a reader without it refuses the link; without one, version 1
const view = (sel) => ({ kind: 'plot', name: 'a', fp: '', plot: {}, sel });
const lasso = { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: [[0, 0], [1, 0], [1, 1]] };
const negated = { filters: {}, shape: null, not: { filters: { leiden: { isin: ['0'] } }, not: { shape: lasso } } };
eq([encodeFragment(view(negated)).startsWith('v=2&'), encodeFragment(view({ filters: { leiden: { isin: ['0'] } }, shape: null })).startsWith('v=1&')], [true, true], 'the version a link says');
eq(decodeFragment(encodeFragment(view(negated))).link.sel, negated, '"not" round trip');
for (const [bad, what] of [[{ not: {} }, 'an empty "not"'], [{ not: 'leiden' }, 'not an object'], [{ not: { f: { a: { nope: 1 } } } }, 'an unknown op inside'], [{ f: { a: { isna: true } }, not: { f: {} } }, 'an empty one beside filters']])
  eq(decodeFragment(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: bad }, 2)), { ok: false, why: 'bad' }, what);
let deep = { f: { a: { isna: true } } };
for (let i = 0; i < 40; i++) deep = { not: deep };
eq(decodeFragment(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: deep }, 2)), { ok: false, why: 'bad' }, 'nested too deep');
eq(decodeFragment('v=99&view=!!!'), { ok: false, why: 'newer' }, 'a newer version wins over an unreadable payload');
eq(decodeFragment(frag({ k: 'plot', d: { n: 'a' }, s: {} }, 0)), { ok: false, why: 'bad' }, 'v=0: unreadable');
eq(decodeFragment(`view=${b64('{"k":"plot","d":{"n":"a"},"s":{}}')}`), { ok: false, why: 'bad' }, 'no v: unreadable');
eq(decodeFragment(frag({ k: 'plot', d: { n: 'a' }, s: {} }, 'x')), { ok: false, why: 'bad' }, 'v=x: unreadable');
eq(decodeFragment(frag({ k: 'plot', d: { n: 'a' }, s: {} }, '1.5')), { ok: false, why: 'bad' }, 'v=1.5: unreadable');
eq(decodeFragment(''), null, 'no fragment: not a link');
eq(decodeFragment('#'), null, '"#": not a link');
eq(decodeFragment('#notices'), null, 'another fragment: not a link');
eq(decodeFragment('#v=1'), null, 'v alone: not a link');
eq([isLinkFragment('#v=1&view=abc'), isLinkFragment('view='), isLinkFragment('#top')], [true, true, false], 'isLinkFragment');

// ================================================================ junk
const bad = (h, what) => eq(decodeFragment(h), { ok: false, why: 'bad' }, `junk: ${what}`);
bad('v=1&view=', 'empty payload');
bad('v=1&view=%%%', 'not base64url');
bad('v=1&view=abc+def', 'base64 (not url)');
bad(`v=1&view=${b64('not json')}`, 'not JSON');
bad(`v=1&view=${Buffer.from([0xff, 0xfe, 0x7b]).toString('base64url')}`, 'not UTF-8');
bad(frag('[]'), 'an array');
bad(frag('null'), 'null');
bad(frag({ k: 'table', d: { n: 'a' }, s: {} }), 'an unknown kind');
bad(frag({ k: 'plot', s: {} }), 'no dataset');
bad(frag({ k: 'plot', d: { n: '' }, s: {} }), 'an empty name');
bad(frag({ k: 'plot', d: { n: 42 }, s: {} }), 'a number as the name');
bad(frag({ k: 'plot', d: { n: 'https://example.test/data/pbmc.h5ad' }, s: {} }), 'a URL as the name');
bad(frag({ k: 'plot', d: { n: 'a' }, s: 'x' }), 'the state not an object');
bad(frag({ k: 'genes', d: { n: 'a' }, s: { gene: 1 } }), 'a Genes state of the wrong types');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { f: { leiden: { isin: [{}] } } } }), 'a filter value not a literal');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { f: { leiden: { isin: ['1'], le: 3 } } } }), 'a filter with two ops');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { f: { x: { between: [1] } } } }), 'between with one bound');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { f: { x: { regex: '.*' } } } }), 'an unknown op');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { sh: { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: [[0, 0], [1, 1]] } } }), 'a lasso of 2 points');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { sh: { type: 'box', basis: 'X_umap', dims: ['a', 'b'], x: [0, 1], y: [0, 1] } } }), 'a basis with column dims');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { sh: { type: 'circle', dims: ['a', 'b'] } } }), 'an unknown shape');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: {} }), 'an empty selection');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { f: { x: { isna: false } } } }), 'isna takes only true');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { f: { x: { isin: ['1'], na: 'yes' } } } }), 'na not a boolean');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { f: { x: { not_in: ['1'], na: true } } } }), 'na is isin’s alone');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { f: { x: { na: true } } } }), 'na alone');
eq(decodeFragment(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { f: { x: { isin: ['1'], na: false } } } })).link.sel.filters, { x: { isin: ['1'] } }, 'na false is as absent');
bad(frag({ k: 'plot', d: { n: 'a' }, s: {}, sel: { f: { x: { ge: 'NaN' } } } }), 'a bound not a number');
// wrong types in the state: that key is left out, the rest kept
d = decodeFragment(frag({ k: 'plot', d: { n: 'a', f: 'XYZ' }, s: { color: 5, data_key: 'X_pca', n_dimensions: '4D', marker_size: 99, scale_1: 'sqrt', gene: { gene: '' }, dist: { v: 3 } } }));
eq(d.link, { kind: 'plot', name: 'a', fp: '', plot: { data_key: 'X_pca' } }, 'wrong types in the state are left out (a bad fingerprint too)');
d = decodeFragment(frag({ k: 'genes', d: { n: 'a' }, s: { gene: 'CD3E', layer: null, x: 'leiden', split: '', cells: 'x', o: { fit: 'cubic', bins: -1, box: false, junk: 1 } } }));
eq(d.link.genes, { gene: 'CD3E', layer: null, x: 'leiden', split: '', cells: 'all', o: { box: false } }, 'Genes options checked one by one');
// random bytes never throw
for (let i = 0; i < 300; i++) {
  const bytes = Buffer.from(Array.from({ length: 1 + (i % 60) }, () => Math.floor(Math.random() * 256)));
  const r = decodeFragment(`v=1&view=${bytes.toString('base64url')}`);
  ok(r && r.ok === false && r.why === 'bad', 'random bytes: unreadable');
}

// ================================================================ size
const typical = encodeFragment({ kind: 'plot', name: 'pbmc3k', fp: '3f2a9c1d', plot: { data_key: 'X_umap', selected_axes_1: 'X_UMAP 1', selected_axes_2: 'X_UMAP 2', color: 'leiden' } });
ok(typical.length < 300, `a typical link: ${typical.length} characters`);
const longGenes = { kind: 'plot', name: 'a', fp: '', plot: { gene: { gene: 'ENSG00000167286-CD3E-long-gene-symbol-x'.repeat(3), layer: 'counts_log1p', colorscale: null }, dist: { v: `gene:${'ENSMUSG00000002033-Cd3g'.repeat(4)}`, layer: null, hist: 'hist', bins: 'auto', group: 'cell_type_annotation_level_3_fine', gkind: 'strip', color: `gene:${'LONGGENE'.repeat(10)}` } } };
const lg = encodeFragment(longGenes);
ok(lg.length < 1200, `long gene and column names: ${lg.length} characters`);
eq(decodeFragment(lg).link.plot.dist.color, `gene:${'LONGGENE'.repeat(10)}`, 'long names round-trip');
const values = Array.from({ length: 200 }, (_, i) => `cell_type_${i}_annotation_long_label`);
const poly = Array.from({ length: 500 }, (_, i) => [Math.cos(i / 80) * 12.3456789123, Math.sin(i / 80) * -7.654321987]);
const big = encodeFragment({ kind: 'genes', name: 'a', fp: 'deadbeef', genes: { gene: 'CD3E', layer: null, x: 'leiden', split: '', cells: 'selection', o: { fit: 'none', period: null } }, sel: { filters: { cell_type: { isin: values } }, shape: { type: 'lasso', basis: 'X_umap', dims: [0, 1], polygon: poly } } });
ok(big.length < LINK_MAX, `a 500-vertex lasso and 200 long categories: ${big.length} < ${LINK_MAX}`);
eq(decodeFragment(big).link.sel.filters.cell_type.isin.length, 200, 'all 200 values back');
const huge = encodeFragment({ kind: 'plot', name: 'a', fp: '', plot: {}, sel: { filters: { barcode: { isin: Array.from({ length: 5000 }, (_, i) => `AAACCTGAGAAACCAT-${i}`) } }, shape: null } });
ok(huge.length > LINK_MAX, `5,000 barcodes: over the limit (${huge.length}; the copy leaves the selection out)`);
ok(decodeFragment(huge).ok, 'a long link still reads');

// ================================================================ nothing path- or URL-like
eq([linkName('/data/runs/pbmc3k.h5ad'), linkName('C:\\data\\pbmc'), linkName('pbmc (2)'), linkName('pbmc (v2)')], ['pbmc3k.h5ad', 'pbmc', 'pbmc', 'pbmc (v2)'], 'the name: no folder, no " (2)"');
eq([sameName('pbmc (2)', 'pbmc'), sameName('pbmc', 'pbmc'), sameName('pbmc2', 'pbmc')], [true, true, false], 'sameName');
f = encodeFragment({ kind: 'plot', name: '/home/user/data/pbmc3k', fp: '', plot: {} });
eq(payloadOf(f).d.n, 'pbmc3k', 'a path as the name: only its last part');
const p0 = payloadOf(encodeFragment(plot));
eq(Object.keys(p0).sort(), ['d', 'k', 's', 'sel'], 'the payload: k, d, s, sel only');
eq(Object.keys(p0.d).sort(), ['f', 'n'], 'd: n and f only');
ok(!/:\/\/|\bpath\b|\burl\b|"source"|"server"/i.test(JSON.stringify(p0)), 'no URL or path field in the payload');
// unknown keys (a path, a URL) are dropped when read
d = decodeFragment(frag({ k: 'plot', d: { n: 'a', path: '/x/y' }, s: { data_key: 'X_pca', url: 'https://example.test/x', path: '/x' }, source: { kind: 'url' } }));
eq(d.link, { kind: 'plot', name: 'a', fp: '', plot: { data_key: 'X_pca' } }, 'unknown keys (path, url, source) dropped');
// the address
eq(linkUrl('http://localhost:5173/?backend=mock#old', 'v=1&view=abc'), 'http://localhost:5173/?backend=mock#v=1&view=abc', 'the address as it is, the old fragment replaced');
eq(linkUrl('https://app.example.test/pages-v0.1.0-dev.42/', 'v=1&view=abc'), 'https://app.example.test/pages-v0.1.0-dev.42/#v=1&view=abc', 'a pinned address stays pinned');
eq(linkUrl('http://localhost:5173/?backend=kernel&kernel=http%3A%2F%2Flocalhost%3A8888%2F&token=s3cr3t', 'v=1&view=abc'), 'http://localhost:5173/?backend=kernel#v=1&view=abc', 'no kernel address, no token');
ok(!linkUrl('http://localhost:5173/', f).includes('?'), 'no "?" added: the view is in the fragment');
eq(cleanAddress({ pathname: '/pages-v1/', search: '?backend=mock' }), '/pages-v1/?backend=mock', 'the cleaned address: path and query');

// ================================================================ what a copy puts in
const fresh = { data_key: 'metadata', n_dimensions: '2D', selected_axes_1: '', selected_axes_2: '', selected_axes_3: '', scale_1: 'linear', scale_2: 'linear', log_axes_3: false, dist: null, color: null, gene: null, marker_size: 1, marker_opacity: 1, aspect_equal: false, enable_hover_info: true, emphasize_values: true, colorscale: null, scale_color: 'linear' };
eq(plotDiff(fresh, fresh), {}, 'a fresh plot: nothing');
eq(plotDiff({ ...fresh, data_key: 'X_umap', color: 'leiden', log_axes_3: true, dist: { v: 'obs:x', scale: undefined } }, fresh), { data_key: 'X_umap', dist: { v: 'obs:x' }, color: 'leiden' }, 'what differs (log_axes_3 never, undefined dropped)');
const OPTS = { mark: 'violin', box: true, whisk: 'tukey', points: false, width: 'pct', cellsAs: 'points', bins: 20, binMode: 'width', fit: 'none', smooth: 0.3, roughness: 1, period: null, band: true, yscale: 'linear' };
eq(genesOptsDiff(OPTS, OPTS), { fit: 'none', period: null }, 'Genes options: fit and period always');
eq(genesOptsDiff({ ...OPTS, points: true, yscale: 'log' }, OPTS), { points: true, fit: 'none', period: null, yscale: 'log' }, 'Genes options: what differs');

// ================================================================ the fingerprint's input
const H = [{ step: 'QC', params: { a: 1 }, time: '2026-12-01T10:00:00' }, { step: 'PCA', params: {}, time: null }, { step: 'UMAP', params: {} }];
eq(fingerprintInput(1234, [100, 50], H, 2), JSON.stringify({ bytes: 1234, shape: [100, 50], history: [['QC', '2026-12-01T10:00:00'], ['PCA', null]] }), 'size, shape and the History opened with (step, time)');
eq(fingerprintInput(1234, [100, 50], H, 2), fingerprintInput(1234, [100, 50], [...H, { step: 'Cluster', params: {} }], 2), 'steps run since: the same');
eq([fingerprintInput(null, [1, 1], [], 0), fingerprintInput(1, null, [], 0)], [null, null], 'unknown size or shape: none');
ok((await sha256Hex(fingerprintInput(1234, [100, 50], H, 2))).slice(0, 8) !== (await sha256Hex(fingerprintInput(1235, [100, 50], H, 2))).slice(0, 8), 'another size: another fingerprint');

// ================================================================ the words
eq([T.copy, T.copied, T.copiedMask, T.blocked, T.opened, T.newer, T.bad], ['Copy link to this view', 'Link copied', 'Link copied · selection left out (cell mask)', "Can't copy · clipboard blocked", 'Opened linked view', 'This link needs a newer sclab-web · reload to update', "Can't read this link"], 'the strings');
eq([T.bannerNone('pbmc'), T.bannerOther('pbmc'), T.missing(['CD3E', 'X_tsne'])], ['Link to a view of pbmc · open it to apply', 'Link to a view of pbmc · a different dataset is open', 'not in this dataset: CD3E, X_tsne'], 'the banner and the missing fields');

console.log(`test-view-links: ${n} checks passed`);
