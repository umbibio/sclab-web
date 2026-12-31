// The embed (SPEC.md §2; src/embed/, embed.html, vite.embed.config.ts, public-embed/_headers):
//   1. parameters: the fragment wins over the query, enums and bounds, a view link's payload read first, the short
//      form written back (`:`, `/`, `,` kept), the payload Explore carries;
//   2. host messages: only {sclab: 1, type} of the four host types, every field checked, nothing else (no eval, no
//      prototype tricks); the parent window only;
//   3. resolving a view against a store: defaults, names the data lacks (the note), labels-only and gene-copy
//      stores, no embedding, the gene plots (Box, Trend, Dot plot: their genes, columns and fallbacks);
//   4. the load checks and states (§2.6) against the local fixture server: address refusals without a request,
//      unreachable (no CORS), timeout, HTTP 503, not Zarr, not consolidated, not AnnData, too large;
//   5. dataset strings are text: no {@html} in the embed but its own icons; the picker and the legend rendered with
//      HTML in names (SSR) show it escaped; the waiting state renders;
//   3D embeddings (§2.11): dims and cam (parse, clamp, write-back), the view link's 3D, small-3d resolved, the switch,
//      the no-WebGL fallback, the camera's math and keys, the renderer on a fake WebGL2 context (no context, lost and
//      restored, GL objects freed across view changes, the camera kept across a resize, the embed's gestures);
//   redirects (url-args.md): followed only from a listed host, the final address checked (no bytes of a refused
//      one), refused from any other and from look-alikes, chunk reads through them, the final address in nothing shown;
//   6. the build: no Pyodide, no worker, no WebAssembly, no storage or cookies, no dev fixture mapping; embed.js a
//      classic script; the CSP headers file (script-src 'self', connect-src https:, frame-ancestors *, no COOP/COEP);
//      noindex in the page and the headers; embed.js run on a minimal page (no post to a Preview frame before its hello).
//
//   node scripts/test-embed.mjs        (fixtures: made with .venv-kernel's Python when missing)
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import vm from 'node:vm';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { corsFetch } from './cors-fetch.mjs';
import { FINAL, SIG, redirectFetch } from './redirect-fetch.mjs';
import { ensureFixtures, serveFixtures } from './zarr-fixture-server.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = resolve(process.env.SCLAB_FIXTURES ?? '/tmp/claude-1001/zarr-fixtures');
ensureFixtures(root, FIX);
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'test-embed-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  plugins: [svelte()],
  ssr: { noExternal: true },
  build: { outDir: join(tmp, 'ssr'), emptyOutDir: true, minify: false, ssr: join(root, 'scripts/test-embed.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'e.js' } } },
});
const E = await import(pathToFileURL(join(tmp, 'ssr', 'e.js')).href);
const T = E.EMBED_TEXT;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (v, what) => eq(!!v, true, what);

// ---------------------------------------------------------------- 1. parameters
{
  const r = E.readParams('#src=https://a.example.org/x.zarr&color=cell_type', '?src=https://q.example.org/y.zarr&gene=CD3E&plot=violin');
  eq(r.params.src, 'https://a.example.org/x.zarr', 'the fragment wins');
  eq([r.params.gene, r.params.plot, r.params.color], ['CD3E', 'violin', 'cell_type'], 'the query fills what the fragment lacks');
  eq(E.readParams('', '?src=https://q.example.org/y.zarr').params.src, 'https://q.example.org/y.zarr', 'query fallback');
  const c = E.cleanParams({ plot: 'pie', fit: 'spline', start: 'later', frame: 'modal', dims: '2,2', title: 'x'.repeat(200), src: 'h'.repeat(3000), bogus: 1, gene: { a: 1 }, color: 'a\u0000b\u001fc' });
  eq(c, { color: 'abc', fit: 'spline', title: `${'x'.repeat(119)}…`, frame: 'modal' }, 'enums exact, bounds, unknown names and non-strings dropped, control characters out');
  eq(E.cleanParams({ title: '  Example\n\tatlas\u0007 \u202e2 ' }), { title: 'Example atlas 2' }, 'title: trimmed, white space collapsed, control and bidi characters out');
  eq(E.cleanParams({ title: ' \n ' }), {}, 'an empty title: none');
  // Violins by group: `plot=violins`, the earlier `plot=box` read as it (link, query, host message) and written back canonical
  eq([E.cleanValue('plot', 'violins'), E.cleanValue('plot', 'box'), E.cleanValue('plot', 'Box')], ['violins', 'violins', undefined], 'plot=box: an alias of violins');
  eq(E.readParams('#src=https://d.example.org/a.zarr&plot=box&gene=CD3E', '').params.plot, 'violins', 'plot=box in a link: Violins by group');
  eq(E.serialize(E.readParams('#src=https://d.example.org/a.zarr&plot=box', '').params), 'src=https://d.example.org/a.zarr&plot=violins', 'written back as plot=violins');
  eq(T.plots.violins, 'Violins by group', 'the plot type\'s name (the app\'s "Violins by <column>")');
  eq([T.fitFew, T.tooNarrow('sample')], ['Fit needs 50 or more cells · showing bins only', 'Too narrow to split by sample · enlarge or explore in viewer'], 'the notes of step 2 (Mockups)');
  eq(E.cleanValue('dims', '3,1'), '3,1', 'dims');
  eq(E.cleanValue('dims', '0,1'), undefined, 'dims from 1');
  eq(E.cleanValue('genes', Array.from({ length: 20 }, (_, i) => `G${i}`).join(',')).split(',').length, 12, 'genes: 12 at most');
  eq(E.cleanValue('genes', 'A,,A,B'), 'A,B', 'genes: no empties, no repeats');
  eq(E.serialize({ title: 'Example atlas', src: 'https://data.example.org/atlas.zarr', color: 'a&b', genes: 'A,B' }), 'src=https://data.example.org/atlas.zarr&color=a%26b&genes=A,B&title=Example%20atlas', 'the short form: KEYS order, : / , kept');
  // a view link's payload first, the short names over it
  const frag = E.encodeFragment({ kind: 'plot', name: 'atlas.zarr', fp: '', plot: { data_key: 'X_pca', selected_axes_1: 'X_PCA 2', selected_axes_2: 'X_PCA 3', color: 'sample' } });
  const v = E.readParams(`#src=https://a.example.org/x.zarr&${frag}&color=leiden`, '');
  eq([v.params.plot, v.params.basis, v.params.dims, v.params.color], ['embedding', 'X_pca', '2,3', 'leiden'], 'payload then short names');
  const d1 = E.encodeFragment({ kind: 'plot', name: 'a', fp: '', plot: { n_dimensions: '1D', dist: { v: 'gene:CD3E', layer: null, hist: 'hist', bins: 'auto', group: 'cell_type', gkind: 'strip', split: 'sample' } } });
  const p1 = E.readParams(`#${d1}`, '').params;
  eq([p1.plot, p1.gene, p1.group, p1.split], ['strip', 'CD3E', 'cell_type', 'sample'], 'a 1D payload');
  eq(E.readParams('#src=https://a.example.org/x.zarr&v=9&view=abc', '').badLink, true, 'a newer or unreadable payload is flagged, the short names still read');
  // the view written back, and the payload Explore carries
  const shown = { plot: 'embedding', basis: 'X_umap', dims: [1, 2], color: 'cell_type', gene: null, genes: [], x: null, y: null, group: null, split: null, fit: 'loess', layer: null };
  eq(E.serialize(E.shownParams(shown, { src: 'https://a.example.org/x.zarr' })), 'src=https://a.example.org/x.zarr&plot=embedding&basis=X_umap&color=cell_type', 'shown → short form');
  const back = E.readParams(`#${E.linkFragment(shown, 'x.zarr', null)}`, '').params;
  eq([back.plot, back.basis, back.color], ['embedding', 'X_umap', 'cell_type'], 'shown → payload → the same view');
  ok(E.linkFragment(shown, 'x', null).startsWith('v=1&name=x&view='), 'the readable name= before view=');
  const named = E.linkFragment(shown, 'x', null, 'My <atlas>');
  eq([named.startsWith('v=1&name=My%20%3Catlas%3E&view='), E.readParams(`#${named}`, '').link.name], [true, 'x'], 'a title: in name=, not in the payload');
  const sel = { filters: { leiden: { type: 'in', values: ['1'] } }, shape: null };
  eq(E.shownLink(shown, 'x.zarr', { kind: 'plot', name: 'x', fp: '', sel }).sel, sel, 'Explore passes a selection on unchanged');
  eq(E.shortSays({ kind: 'plot', name: 'x', fp: '', sel }), false, 'with a selection: src + v + view');
  // the gene plots: Explore opens the app's Genes tab (kind genes); a dot plot its first gene by the same group
  const base = { ...shown, plot: 'violins', basis: null, color: null, gene: 'CD3E', group: 'cell_type', split: 'sample', layer: 'counts' };
  const lb = E.shownLink(base, 'x.zarr', null);
  eq([lb.kind, lb.genes], ['genes', { gene: 'CD3E', layer: 'counts', x: 'cell_type', split: 'sample', cells: 'all', o: { fit: 'none', period: null } }], 'box → a Genes tab by the group, split');
  const pb = E.readParams(`#${E.encodeFragment(lb)}`, '').params;
  eq([pb.plot, pb.gene, pb.x, pb.split, pb.layer], ['trend', 'CD3E', 'cell_type', 'sample', 'counts'], 'a Genes tab link read back (a box once resolved)');
  const lt = E.shownLink({ ...base, plot: 'trend', group: null, split: null, x: 'pseudotime', fit: 'none', layer: null }, 'x.zarr', null);
  eq([lt.kind, lt.genes.x, lt.genes.split, lt.genes.o], ['genes', 'pseudotime', '', { fit: 'none', period: null }], 'trend → a Genes tab along X, its fit');
  eq(E.readParams(`#${E.encodeFragment(E.shownLink({ ...base, plot: 'trend', group: null, split: null, x: 'pseudotime', fit: 'loess' }, 'x.zarr', null))}`, '').params.fit, 'loess', 'the fit read back');
  const ld = E.shownLink({ ...base, plot: 'dots', gene: null, genes: ['MS4A1', 'CD3E'], split: null }, 'x.zarr', { kind: 'plot', name: 'x', fp: '', sel });
  eq([ld.kind, ld.genes.gene, ld.genes.x, ld.genes.split, ld.sel], ['genes', 'MS4A1', 'cell_type', '', sel], 'dots → its first gene by the same group, the selection kept');
  eq(E.serialize(E.shownParams({ ...base, plot: 'dots', gene: null, genes: ['MS4A1', 'CD3E'], split: null, x: 'pseudotime' }, {})), 'plot=dots&genes=MS4A1,CD3E&group=cell_type&layer=counts', 'dots → short form: genes and group, no X');
  eq(E.serialize(E.shownParams(base, {})), 'plot=violins&gene=CD3E&group=cell_type&split=sample&layer=counts', 'box → short form');
}

// ---------------------------------------------------------------- 2. host messages
{
  eq(E.parseHostMessage({ sclab: 1, type: 'host', modal: true }), { type: 'host', modal: true }, 'host');
  eq(E.parseHostMessage({ sclab: 1, type: 'frame', state: 'modal', focus: true }), { type: 'frame', state: 'modal', focus: true }, 'frame');
  eq(E.parseHostMessage({ sclab: 1, type: 'frame', state: 'inline' }), { type: 'frame', state: 'inline', focus: false }, 'frame without focus');
  eq(E.parseHostMessage({ sclab: 1, type: 'get' }), { type: 'get' }, 'get');
  eq(E.parseHostMessage({ sclab: 1, type: 'set', params: { plot: 'violin', gene: 'CD3E', src: 'https://b.example.org/z.zarr', onload: 'alert(1)', plotx: 1 } }), { type: 'set', params: { src: 'https://b.example.org/z.zarr', plot: 'violin', gene: 'CD3E' } }, 'set: known names only, cleaned');
  const bad = [
    null,
    'string',
    [1],
    { type: 'host', modal: true },
    { sclab: '1', type: 'host', modal: true },
    { sclab: 1, type: 'host' },
    { sclab: 1, type: 'host', modal: 'true' },
    { sclab: 1, type: 'frame', state: 'big' },
    { sclab: 1, type: 'frame', state: 'modal', focus: 'yes' },
    { sclab: 1, type: 'set', params: 'src=https://x' },
    { sclab: 1, type: 'set', params: [1] },
    { sclab: 1, type: 'set' },
    { sclab: 1, type: 'eval', code: '1' },
    { sclab: 1, type: 'ready' },
    { sclab: 1, type: 'toString' },
    Object.create({ sclab: 1, type: 'get' }),
    new (class X { sclab = 1; type = 'get'; })(),
  ];
  for (const b of bad) eq(E.parseHostMessage(b), null, `refused: ${JSON.stringify(b)}`);
  const polluted = JSON.parse('{"sclab":1,"type":"set","params":{"__proto__":{"src":"https://evil.example.org/"},"constructor":{"prototype":{"x":1}},"color":"a"}}');
  const m = E.parseHostMessage(polluted);
  eq(m.params, { color: 'a' }, 'set: __proto__ and constructor ignored');
  eq({}.src, undefined, 'no prototype pollution');
  // the parent only
  const self = { parent: {} };
  ok(E.fromParent({ source: self.parent }, self), 'from the parent');
  ok(!E.fromParent({ source: {} }, self), 'not from another window');
  const top = {};
  top.parent = top;
  ok(!E.fromParent({ source: top }, top), 'not framed: no host');
  const src = readFileSync(join(root, 'src/embed/messages.ts'), 'utf8') + readFileSync(join(root, 'src/embed/Embed.svelte'), 'utf8');
  ok(!/\beval\(|new Function|setTimeout\(\s*['"`]/.test(src), 'no eval, no Function, no string timers');
}

// ---------------------------------------------------------------- 3. resolving against a store; 4. load states
const srv = await serveFixtures(FIX);
const cf = () => corsFetch({ server: srv.url });
const H = 'https://data.example.org';
async function openFx(name, limits) {
  const o = await E.openDataset(`${H}/${name}.zarr`, 'data.example.org', { blocked: [], fetch: cf(), limits });
  if (!o.ok) throw new Error(`open ${name}: ${JSON.stringify(o.fail)}`);
  return o.ds;
}
{
  const ds = await openFx('small-csc');
  const s = ds.summary;
  const gm = async (p) => {
    const m = new Map();
    for (const g of E.genesAsked(p)) m.set(g, await ds.findGene(g));
    return m;
  };
  const R = async (p) => E.resolve(s, p, await gm(p));
  let r = await R({});
  eq([r.shown.plot, r.shown.basis, r.shown.dims, r.shown.color, r.missing], ['embedding', 'X_umap', [1, 2], null, []], 'defaults: embedding of X_umap');
  r = await R({ basis: 'pca', dims: '2,3', color: 'cell_type' });
  eq([r.shown.basis, r.shown.dims, r.shown.color], ['X_pca', [2, 3], 'cell_type'], 'basis without X_, dims');
  r = await R({ basis: 'X_tsne', color: 'nope', gene: 'NOTAGENE' });
  eq([r.shown.basis, r.shown.color, r.shown.gene, r.missing], ['X_umap', null, null, ['NOTAGENE', 'X_tsne', 'nope']], 'names the data lacks: the fresh value, named in the note');
  r = await R({ gene: 'SYM7', color: 'cell_type' });
  eq([r.shown.gene, r.shown.color], ['SYM7', null], 'gene by symbol wins over color');
  r = await R({ gene: 'DUP' });
  eq([r.shown.gene, r.missing], [null, ['DUP']], 'a symbol that is not unique is not a gene');
  r = await R({ plot: 'scatter' });
  eq([r.shown.x, r.shown.y], ['total_counts', 'n_genes_by_counts'], 'scatter defaults');
  r = await R({ plot: 'violin', gene: 'gene3', split: 'sample' });
  eq([r.shown.plot, r.shown.gene, r.shown.group, r.shown.split, r.shown.x], ['violin', 'gene3', 'cell_type', 'sample', null], 'gene violin by group, split');
  r = await R({ plot: 'hist', gene: 'gene3', x: 'pseudotime' });
  eq([r.shown.x, r.shown.gene], ['pseudotime', null], 'histogram: a number column');
  r = await R({ plot: 'density', group: 'cell_type', split: 'sample' });
  eq([r.shown.group, r.shown.split], ['cell_type', null], 'density by group, no split');
  eq(E.STAND_IN, undefined, 'no stand-ins: every plot type is drawn');
  eq(E.DRAWN, ['embedding', 'scatter', 'hist', 'density', 'violin', 'violins', 'strip', 'trend', 'dots'], 'every plot type drawn');
  const RF = async (p, fresh) => {
    const m = await gm(p);
    for (const [j, g] of fresh.entries()) if (!m.has(g)) m.set(g, j);
    return E.resolve(s, p, m, fresh);
  };
  const FRESH = ['gene0', 'gene1', 'gene2', 'gene3'];
  r = await R({ plot: 'violins', gene: 'gene3' });
  eq([r.shown.plot, r.shown.gene, r.shown.group, r.shown.split, r.shown.genes], ['violins', 'gene3', 'cell_type', null, []], 'box: the gene by the first group column');
  r = await R({ plot: 'violins', gene: 'gene3', group: 'leiden', split: 'sample', layer: 'counts' });
  eq([r.shown.plot, r.shown.group, r.shown.split, r.missing], ['violins', 'leiden', 'sample', ['counts']], 'box: group, split, a layer the data lacks');
  r = await R({ plot: 'violins', gene: 'gene3', group: 'cell_type', split: 'cell_type' });
  eq(r.shown.split, null, 'box: Split by the group column is none');
  r = await RF({ plot: 'violins' }, FRESH);
  eq([r.shown.plot, r.shown.gene], ['violins', 'gene0'], 'box without a gene: the first gene');
  r = await RF({ plot: 'violins', gene: 'NOPE' }, FRESH);
  eq([r.shown.plot, r.shown.gene, r.missing], ['violins', 'gene0', ['NOPE']], 'box with an unknown gene: the first gene, the note');
  r = await R({ plot: 'violins' });
  eq([r.shown.plot, r.shown.basis], ['embedding', 'X_umap'], 'box with no gene at all: the embedding');
  r = await R({ plot: 'trend', gene: 'gene3', x: 'total_counts' });
  eq([r.shown.plot, r.shown.gene, r.shown.x, r.shown.fit, r.shown.group], ['trend', 'gene3', 'total_counts', 'loess', null], 'trend: gene along a number column, LOESS');
  r = await R({ plot: 'trend', gene: 'gene3', fit: 'none' });
  eq([r.shown.x, r.shown.fit], ['pseudotime', 'none'], 'trend: a pseudotime first, Fit None');
  r = await R({ plot: 'trend', gene: 'gene3', fit: 'spline' });
  eq(r.shown.fit, 'loess', 'trend: a spline shows LOESS');
  r = await R({ plot: 'trend', gene: 'gene3', x: 'cell_type' });
  eq([r.shown.plot, r.shown.group, r.shown.x, r.missing], ['violins', 'cell_type', null, []], 'trend along a category column (a Genes tab link): a box by it');
  r = await R({ plot: 'trend', gene: 'gene3', x: 'nope' });
  eq([r.shown.plot, r.shown.x, r.missing], ['trend', 'pseudotime', ['nope']], 'trend along a column the data lacks: the fresh X, the note');
  r = await R({ plot: 'dots', genes: 'gene1,gene2', group: 'leiden' });
  eq([r.shown.plot, r.shown.gene, r.shown.group, r.shown.genes], ['dots', null, 'leiden', ['gene1', 'gene2']], 'dots: the genes by the group');
  r = await R({ plot: 'dots', genes: 'gene1,NOPE,SYM7' });
  eq([r.shown.genes, r.shown.group, r.missing], [['gene1', 'SYM7'], 'cell_type', ['NOPE']], 'dots: unknown genes left out and named');
  r = await R({ plot: 'dots', gene: 'gene3' });
  eq(r.shown.genes, ['gene3'], 'dots from one gene');
  r = await RF({ plot: 'dots' }, FRESH);
  eq(r.shown.genes, FRESH, 'dots without genes: the first four');
  r = await RF({ plot: 'violins', genes: 'gene5,gene1' }, FRESH);
  eq([r.shown.gene, r.shown.genes], ['gene5', []], 'box from a dot plot: its first gene');
  eq(E.needsFresh(s, { plot: 'dots', genes: 'gene1' }, await gm({ genes: 'gene1' })), false, 'genes known: no fresh genes read');
  eq(E.needsFresh(s, { plot: 'trend', gene: 'NOPE' }, await gm({ gene: 'NOPE' })), true, 'no known gene: the fresh genes');
  eq(E.needsFresh(s, { plot: 'violin' }, new Map()), false, 'not a gene plot: none');
  r = await R({ gene: 'gene3', layer: 'counts' });
  eq(r.missing, ['counts'], 'a layer the data lacks');
  eq(E.plotsOf(s), ['embedding', 'scatter', 'hist', 'density', 'violin', 'violins', 'strip', 'trend', 'dots'], 'plots of a store with genes, in the menu order');
  eq(E.plotsOff(s), [], 'none off');
  // labels only
  const none = (await openFx('small-none')).summary;
  r = E.resolve(none, { gene: 'gene3', plot: 'trend' }, new Map());
  eq([r.noGenes, r.shown.plot, r.shown.gene, r.missing], [true, 'embedding', null, []], 'labels-only: the note, the default plot');
  // CSR over the gene cap
  const big = (await openFx('small-plain', { maxCellOrderedGeneBytes: 1000 })).summary;
  eq(big.genes, 'over-cap', 'CSR over the cap');
  r = E.resolve(big, { gene: 'gene3' }, new Map([['gene3', 3]]));
  eq([r.geneCopy, r.shown.gene], [true, null], 'over the cap: the gene-copy state');
  for (const plot of ['violins', 'trend', 'dots']) eq(E.resolve(big, { plot }, new Map()).geneCopy, true, `over the cap: ${plot} is the gene-copy state`);
  eq([E.plotsOf(big).filter((p) => ['violins', 'trend', 'dots'].includes(p)), E.plotsOff(big)], [[], ['violins', 'trend', 'dots']], 'over the cap: gene plots listed but off');
  eq([E.plotsOf(none).filter((p) => ['violins', 'trend', 'dots'].includes(p)), E.plotsOff(none)], [[], []], 'labels-only: no gene plots at all');
  for (const plot of ['violins', 'dots']) eq([E.resolve(none, { plot }, new Map()).shown.plot, E.resolve(none, { plot }, new Map()).noGenes], ['embedding', true], `labels-only: ${plot} is the embedding, the note`);
  // no embedding
  const noemb = (await openFx('small-noemb')).summary;
  r = E.resolve(noemb, {}, new Map());
  eq(r.noEmbedding, true, 'no embedding');
  eq(E.plotsOf(noemb).includes('embedding'), false, 'no Embedding in the menu');
  r = E.resolve(noemb, { plot: 'hist' }, new Map());
  eq([r.noEmbedding, r.shown.x], [false, 'total_counts'], 'a 1D plot without an embedding');
}
{
  const blocked = ['blocked.example.org'];
  const C = (src) => E.checkSrc(src, blocked);
  eq(C(undefined), { ok: false, fail: { code: 'no-src', host: '' } }, 'no src');
  eq(C('http://data.example.org/a.zarr').fail.code, 'not-https', 'http');
  eq(C('not a url').fail.code, 'not-https', 'not an address');
  for (const a of ['https://localhost/a.zarr', 'https://127.0.0.1/a.zarr', 'https://[::1]/a.zarr', 'https://10.0.0.2/a.zarr', 'https://192.168.1.5/a.zarr', 'https://169.254.169.254/latest', 'https://0x7f000001/a.zarr', 'https://nas.local/a.zarr', 'https://router.lan/a.zarr', 'https://intranet/a.zarr', 'https://x.blocked.example.org/a.zarr'])
    eq(C(a).fail?.code, 'blocked', `blocked: ${a}`);
  for (const a of ['https://10.0.0.1.nip.io/a.zarr', 'https://192-168-1-5.sslip.io/a.zarr', 'https://x.xip.io/a.zarr', 'https://readme.localtest.me/a.zarr', 'https://lvh.me/a.zarr', 'https://10.0.0.1.traefik.me/a.zarr', 'https://minio.data.svc/a.zarr'])
    eq(C(a).fail, { code: 'blocked', host: new URL(a).host }, `wildcard DNS: the blocked state, no request: ${a}`);
  eq(E.checkSrc('https://10.0.0.1.nip.io/a.zarr', []).fail?.code, 'blocked', 'wildcard DNS blocked without a deploy list');
  eq(E.exploreSource('https://data.example.org/a.zarr', 'https://10.0.0.1.nip.io/a.zarr', []), 'https://data.example.org/a.zarr', 'Explore never opens a wildcard DNS address');
  eq(C('https://data.example.org/atlas.h5ad').fail, { code: 'not-zarr', host: 'data.example.org', h5ad: true }, '.h5ad: not Zarr, no request');
  eq(C('https://data.example.org/atlas.h5').fail, { code: 'not-zarr', host: 'data.example.org', h5ad: false }, '.h5: not Zarr');
  eq(C('https://data.example.org:8443/a.zarr'), { ok: true, url: 'https://data.example.org:8443/a.zarr', host: 'data.example.org:8443' }, 'the host with its port');

  const O = (name, fetch, limits) => E.openDataset(`${H}/${name}`, 'data.example.org', { blocked: [], fetch: fetch ?? cf(), limits });
  eq((await O('small-csc.zarr')).ok, true, 'opens');
  eq((await O('not-anndata.zarr')).fail, { code: 'not-anndata', host: 'data.example.org' }, 'not AnnData');
  eq((await O('nothing-here.zarr')).fail, { code: 'not-zarr', host: 'data.example.org' }, 'not Zarr (404 on every key)');
  eq((await O('small-csc.zarr', undefined, { maxCells: 1000 })).fail, { code: 'too-large', host: 'data.example.org', cells: 2000 }, 'too large');
  // a v3 group without consolidated metadata
  const nc = join(tmp, 'nc');
  mkdirSync(join(nc, 'nocons.zarr'), { recursive: true });
  writeFileSync(join(nc, 'nocons.zarr', 'zarr.json'), JSON.stringify({ zarr_format: 3, node_type: 'group', attributes: { 'encoding-type': 'anndata', 'encoding-version': '0.1.0' } }));
  const srv2 = await serveFixtures(nc);
  eq((await E.openDataset(`${H}/nocons.zarr`, 'data.example.org', { blocked: [], fetch: corsFetch({ server: srv2.url }) })).fail, { code: 'not-zarr', host: 'data.example.org', consolidated: false }, 'no consolidated metadata');
  await srv2.close();
  srv.set({ status: 503 });
  eq((await O('small-csc.zarr')).fail, { code: 'http', host: 'data.example.org', status: 503 }, 'HTTP 503');
  srv.set({ status: 0, cors: 'none' });
  eq((await O('small-csc.zarr')).fail, { code: 'unreachable', host: 'data.example.org' }, 'no CORS: unreachable');
  srv.set({ cors: 'all', hang: true });
  eq((await O('small-csc.zarr', undefined, { timeoutMs: 300 })).fail, { code: 'timeout', host: 'data.example.org' }, 'timeout');
  srv.set({ hang: false });
  // the strings of each state
  eq([T.cantReach('data.example.org'), T.timeout(8), T.http(503)], ["Can't reach data.example.org", 'No answer in 8\u00a0s', 'The host answered HTTP 503'], 'state strings');
  eq(T.tooLargeWhy(2400000, 1000000), '2,400,000 cells · limit 1,000,000', 'too-large string');
  eq(T.meta('Example atlas', 12000, 20000), 'Example atlas · 12,000 × 20,000', 'attribution meta');
  eq(T.meta('Example atlas', 12000, null), 'Example atlas · 12,000 cells', 'attribution meta, labels only');
  eq(E.readFailure(new Error('x'), 'gene3').kind, 'network', 'a failed fetch mid-session: Retry');
  // a read during a view that the reader refuses (a codec, a cap): no Retry
  const evil = await openFx('evil-codec');
  const err = await evil.column('pseudotime').then(() => null, (e) => e);
  eq(E.readFailure(err, 'pseudotime').kind, 'refused', 'a refused read');
}

// ---------------------------------------------------------------- redirects (url-args.md Redirects)
{
  const HF = 'https://huggingface.co/datasets/u/r/resolve/main/';
  const store = `${HF}small-csc.zarr`;
  const via = (o = {}) => redirectFetch({ inner: cf(), from: HF, at: `${H}/`, ...o });
  const open = (url, fetch, blocked = []) => E.openDataset(url, new URL(url).host, { blocked, fetch });
  const direct = await openFx('small-csc');
  const want = await direct.gene(7);
  const wantCat = await direct.column('cell_type');

  // a listed host whose every file is on a CDN: opened, its chunks read through the redirects
  for (const [what, when] of [['every key', () => true], ['the chunks only', (k) => !k.endsWith('zarr.json')]]) {
    const f = via({ when });
    const o = await open(store, f);
    ok(o.ok, `listed host, ${what} redirected: opened`);
    const a = new E.Arrays(o.ds);
    a.view();
    eq([...(await a.gene(7, null))], [...want], `listed host, ${what}: a gene's chunks through the redirect`);
    eq((await a.column('cell_type')).categories, wantCat.categories, `listed host, ${what}: a column`);
    eq((await a.embedding('X_umap', [1, 2])).x.length, 2000, `listed host, ${what}: an embedding`);
    ok(f.calls.length > 5 && f.calls.every((c) => c.redirect === 'follow' && c.url.startsWith(store)), `listed host, ${what}: ${f.calls.length} requests under the link, followed`);
    ok(f.bodies.length > 0 && !FINAL.test(JSON.stringify(o.ds.summary)), `listed host, ${what}: the summary has the link, never the final address`);
    eq(o.ds.summary.address, store, 'the address is the link');
  }

  // redirected to a private host, to http or to a host the deploy blocks: refused, the body canceled, no bytes used
  const bad = [
    ['https://10.0.0.1', []],
    ['https://127.0.0.1.nip.io', []],
    ['https://localhost', []],
    ['http://cdn.example.net', []],
    ['https://blocked.example.org', ['blocked.example.org']],
  ];
  for (const [to, blocked] of bad) {
    const f = via({ to: () => to });
    const o = await open(store, f, blocked);
    eq(o.fail, { code: 'unreachable', host: 'huggingface.co', redirect: E.URL_ARGS_TEXT.redirectBlocked }, `redirected to ${to}: refused`);
    ok(f.calls.length === 1 && f.bodies.every((b) => b.read === 0 && b.canceled), `redirected to ${to}: one request, the body canceled, no bytes used`);
    // the metadata direct, the chunks redirected there: the read refused, nothing of it counted
    const g = via({ to: () => to, when: (k) => !k.endsWith('zarr.json') });
    const m = await open(store, g, blocked);
    ok(m.ok, 'the metadata reads');
    m.ds.newView();
    const e = await m.ds.gene(7).then(() => null, (x) => x);
    eq([e?.message, e?.code, e?.reason], [`Can't reach huggingface.co · ${E.URL_ARGS_TEXT.redirectBlocked}`, 'refused', 'redirect'], `a chunk redirected to ${to}: refused`);
    ok(g.bodies.length > 0 && g.bodies.every((b) => b.read === 0 && b.canceled) && m.ds.viewStats().bytes === 0, `a chunk redirected to ${to}: no bytes used`);
    eq(E.readFailure(e, 'gene7'), { kind: 'redirect', name: 'gene7', why: E.URL_ARGS_TEXT.redirectBlocked }, 'the band says the redirect, no Retry');
    ok(!FINAL.test(`${e.message}\n${e.stack}`) && !e.message.includes(new URL(to).host), 'the error names the link’s host only');
  }

  // an unlisted host and look-alikes of listed ones: never followed
  for (const base of ['https://data.example.org/', 'https://evilhuggingface.co/r/', 'https://huggingface.co.evil.org/r/', 'https://huggingface-co.org/r/', 'https://github.com.evil.net/r/']) {
    const f = redirectFetch({ inner: cf(), from: base, at: `${H}/` });
    const o = await open(`${base}small-csc.zarr`, f);
    eq(o.fail, { code: 'unreachable', host: new URL(base).host, redirect: E.URL_ARGS_TEXT.redirects }, `${new URL(base).host} redirects: refused`);
    eq(f.calls.map((c) => c.redirect), ['error', 'manual'], `${new URL(base).host}: asked with 'error', then 'manual' to name it`);
    ok(f.bodies.length === 0, 'nothing followed');
  }
  // an unlisted host's chunk
  {
    const base = 'https://files.example.org/r/';
    // the reader's own fetch, the redirect only past the metadata
    const inner = (u, i) => cf()(u, i);
    const f = redirectFetch({ inner, from: base, at: `${H}/`, when: (k) => !k.endsWith('zarr.json') });
    const o = await open(`${base}small-csc.zarr`, f);
    ok(o.ok, 'unlisted host, metadata direct: opened');
    const e = await o.ds.column('cell_type').then(() => null, (x) => x);
    eq(e?.message, `Can't reach files.example.org · ${E.URL_ARGS_TEXT.redirects}`, 'an unlisted host’s chunk redirect: refused in its words');
    ok(f.bodies.length === 0 && f.calls.every((c) => c.redirect !== 'follow'), 'never followed');
  }
  // a listed host's answer that isn't the browser's own: unread, a failed request
  {
    const f = via({ type: 'default' });
    eq((await open(store, f)).fail, { code: 'unreachable', host: 'huggingface.co' }, "a listed host's answer not of type cors: unreachable");
  }
  // a signed #src on a listed host: the followed reads keep it out of the answer too
  eq(E.checkSrc(`${store}?${SIG}`, []).url, store, 'the store is read at its address without the query');
  const s = readFileSync(join(root, 'src/embed/Embed.svelte'), 'utf8');
  ok(s.includes('fail.redirect ?? T.unreachable') && s.includes('!fail.redirect &&') && s.includes("readFail.kind === 'redirect'"), 'the state and the band say the redirect, without Retry');
}

// ---------------------------------------------------------------- 5. dataset strings are text
{
  for (const f of readdirSync(join(root, 'src/embed')).filter((x) => x.endsWith('.svelte'))) {
    const s = readFileSync(join(root, 'src/embed', f), 'utf8');
    for (const m of s.matchAll(/\{@html\s+([^}]+)\}/g)) ok(/^(I\.\w+|I\[[\w()]+\]|fullscreen \? I\.\w+ : I\.\w+)\s*$/.test(m[1].trim()) || /^I\[plotIcon\(curPlot\)\]$/.test(m[1].trim()), `${f}: {@html} only for the embed's icons (${m[1]})`);
    ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(s), `${f}: no HTML sinks`);
  }
  for (const f of readdirSync(join(root, 'src/embed')).filter((x) => x.endsWith('.ts'))) ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(readFileSync(join(root, 'src/embed', f), 'utf8')), `${f}: no HTML sinks`);
  const evil = '<img src=x onerror=alert(1)>';
  const html = E.render(E.Picker, { props: { label: 'Color', rows: [{ kind: 'head', text: '<b>Columns</b>' }, { kind: 'opt', value: evil, label: evil, sub: '<script>alert(2)</script>' }, { kind: 'note', text: '<i>n</i>' }], search: '"><svg onload=alert(3)>', anchor: { left: 0, top: 0, bottom: 30, width: 100, frameH: 400, bottomBar: 24 }, onpick() {}, onclose() {} } }).body;
  ok(!html.includes('<img') && !html.includes('<script') && !html.includes('<b>') && !html.includes('<i>') && !html.includes('<svg onload'), 'picker: names escaped');
  ok(html.includes('&lt;img src=x onerror=alert(1)>'), 'picker: the name shown as text');
  // gene names still loading: the Genes group says so, never "No match"
  const anchor = { left: 0, top: 0, bottom: 30, width: 100, frameH: 400, bottomBar: 24 };
  const loading = E.render(E.Picker, { props: { label: 'Color', rows: [{ kind: 'head', text: 'Genes' }, { kind: 'note', text: 'Loading' }], search: 'Search columns and genes', query: 'cd3', anchor, onpick() {}, onclose() {} } }).body;
  ok(loading.includes('Loading') && !loading.includes(E.EMBED_TEXT.noMatch), 'picker: names loading, no "No match"');
  const none = E.render(E.Picker, { props: { label: 'Color', rows: [], search: 'Search columns and genes', query: 'zzz', anchor, onpick() {}, onclose() {} } }).body;
  ok(none.includes(E.EMBED_TEXT.noMatch), 'picker: nothing found, "No match"');
  eq(E.EMBED_TEXT.typeToSearch(20000), 'Type to search 20,000 genes', 'picker: genes before typing (SPEC §4)');
  eq(E.EMBED_TEXT.notConsolidated, 'Not readable here · the store has no consolidated metadata', 'no consolidated metadata (SPEC §4)');
  // the legend, from the malicious store's categories
  const ds = await openFx('evil-html');
  const cats = await ds.column('cell_type');
  ok(cats.categories.some((c) => c.includes('<')), 'the malicious store has HTML in category names');
  const lg = E.render(E.Legend, { props: { legend: { kind: 'cat', items: cats.categories.map((label, k) => ({ label, slot: k, count: 1 })), na: 0 } } }).body;
  ok(!/<(img|script|svg|iframe|b|a)\b/i.test(lg.replace(/<(ul|li|i|span|div)\b/g, '')), 'legend: no element from a category name');
  const colName = ds.summary.obs.map((c) => c.name).find((c) => c.includes('<'));
  ok(colName, 'the malicious store has HTML in a column name');
  const lg2 = E.render(E.Legend, { props: { legend: { kind: 'num', name: colName, min: 0, max: 1, scale: 'viridis' } } }).body;
  ok(!lg2.includes('<i onmouseover'), 'legend: a column name escaped');
  const lg3 = E.render(E.Legend, { props: { legend: { kind: 'dots', name: '<img src=x onerror=alert(4)>', min: 0, max: 2.5 } } }).body;
  ok(!/<img/i.test(lg3) && lg3.includes('% expressing') && lg3.includes('2.50'), 'dot plot legend: the layer name escaped, sizes and the mean range');
  // its sizes are the plot's dots (radius dotR × √fraction), each with its %
  const lg4 = E.render(E.Legend, { props: { legend: { kind: 'dots', name: 'X', min: 0, max: 1 }, dotR: 18 } }).body;
  const px = (f) => `${2 * Math.max(0.8, 18 * Math.sqrt(f))}px`;
  ok(['20%', '50%', '100%'].every((t) => lg4.includes(t)), 'dot plot legend: 20%, 50%, 100%');
  ok([0.2, 0.5, 1].every((f) => lg4.includes(`width: ${px(f)}; height: ${px(f)}`)), `dot plot legend: dots as drawn (${[0.2, 0.5, 1].map(px).join(', ')})`);
  // the waiting state renders (SSR: no requests), with the attribution row and the badge
  globalThis.location = { hash: '#src=https://data.example.org/small-csc.zarr&title=%3Cb%3Ex%3C/b%3E', search: '', host: 'embed.example.net' };
  const page = E.render(E.Embed, { props: {} }).body;
  ok(page.includes('class="attr') && page.includes('sclab'), 'the attribution row in the waiting state');
  ok(!page.includes('<b>x</b>'), 'the title is never HTML');
  delete globalThis.location;
}
// Explore: from an address that passes the check (full, else src); .h5ad passes (the viewer opens it)
{
  const X = (src, full) => E.exploreSource(src, full, ['blocked.example.org']);
  eq(X('https://data.example.org/a.zarr', undefined), 'https://data.example.org/a.zarr', 'Explore: src');
  eq(X('https://data.example.org/a.zarr', 'https://data.example.org/full.zarr'), 'https://data.example.org/full.zarr', 'Explore: full');
  for (const bad of ['javascript:alert(1)', 'http://data.example.org/f.zarr', 'https://127.0.0.1/f.zarr', 'https://localhost/f.zarr', 'https://blocked.example.org/f.zarr', 'https://u:p@data.example.org/f.zarr', 'data:text/html,x'])
    eq(X('https://data.example.org/a.zarr', bad), 'https://data.example.org/a.zarr', `Explore: full refused (${bad}), src instead`);
  eq(X('javascript:alert(1)', 'javascript:alert(2)'), '', 'Explore: neither passes, no link');
  eq(X('https://10.0.0.1/a.zarr', undefined), '', 'Explore: a private src, no link');
  eq(X('https://data.example.org/a.h5ad', undefined), 'https://data.example.org/a.h5ad', 'Explore: an .h5ad src (the viewer opens it)');
}
// views: each show() is a view (a new budget, the last one's requests aborted); a pending read is not shared across
{
  const ds = await openFx('small-csc');
  const a = new E.Arrays(ds);
  const s1 = a.view();
  const p1 = a.column('cell_type');
  const s2 = a.view();
  ok(s1.aborted && !s2.aborted, "a new view aborts the last one's requests");
  let err = null;
  await p1.catch((e) => (err = e));
  ok(err?.code === 'aborted', 'the aborted read: aborted');
  const c = await a.column('cell_type');
  ok(c.kind === 'category', 'the new view reads it again');
  ok(ds.viewStats().requests > 0 && ds.viewStats().bytes < E.DEFAULT_LIMITS.maxViewBytes, "the view's own count");
  a.view();
  ok((await a.column('cell_type')) === c && ds.viewStats().requests === 0, 'a read done in an earlier view: kept, no request');
}
// caches across views: byte-capped, the least recently used dropped first (reads: 256 MB; shard indexes: 16 MB)
{
  eq(E.READ_CACHE_BYTES, 256_000_000, 'reads kept: 256 MB');
  eq(E.SHARD_INDEX_CACHE_BYTES, 16_000_000, 'shard indexes kept: 16 MB');
  const L = new E.ByteLru(100, (v) => v.length);
  L.set('a', 'x'.repeat(40));
  L.set('b', 'x'.repeat(40));
  L.get('a');
  L.set('c', 'x'.repeat(40));
  ok(L.has('a') && !L.has('b') && L.has('c') && L.bytes === 80, 'ByteLru: the least recently used goes, within the cap');
  L.set('d', 'x'.repeat(500));
  ok(L.count === 1 && L.has('d'), 'ByteLru: one entry over the cap stays alone until the next');
  const calls = {};
  const fake = {
    newView() {},
    column: async (name) => ((calls[name] = (calls[name] ?? 0) + 1), { kind: 'number', values: new Float32Array(100) }),
  };
  const a = new E.Arrays(fake, 1000);
  a.view();
  await a.column('a');
  await a.column('b');
  ok(a.kept.count === 2 && a.kept.bytes <= 1000, `two reads kept (${a.kept.bytes} bytes)`);
  a.view();
  await a.column('a'); // used: now the newest
  await a.column('c'); // over the cap: b goes
  await a.column('a');
  await a.column('b');
  ok(calls.a === 1 && calls.b === 2 && calls.c === 1, `the oldest read dropped, read again when asked (${JSON.stringify(calls)})`);
  ok(a.kept.bytes <= 1000, 'within the cap');
}
await srv.close();

/** The built embed.js on a minimal page (node:vm, a DOM shim): a Preview button's new frame gets no message before it
 *  says hello (a post to a frame still on about:blank: Chromium's "target origin ... does not match"), then `host`
 *  and the modal state; an inline frame's Enlarge gets the modal state at once, Escape the inline state back. */
function hostScript(code) {
  const ORIGIN = 'https://embed.example.net';
  class El {
    constructor(tag) {
      Object.assign(this, { tagName: tag.toUpperCase(), children: [], parentElement: null, style: {}, attrs: {}, inert: false, textContent: '', listeners: {} });
    }
    get parentNode() {
      return this.parentElement;
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    getAttribute(k) {
      return k in this.attrs ? this.attrs[k] : null;
    }
    appendChild(c) {
      c.remove();
      c.parentElement = this;
      this.children.push(c);
      c.attached?.();
      return c;
    }
    insertBefore(c, ref) {
      c.remove();
      c.parentElement = this;
      this.children.splice(this.children.indexOf(ref), 0, c);
      return c;
    }
    remove() {
      const p = this.parentElement;
      if (p) p.children.splice(p.children.indexOf(this), 1);
      this.parentElement = null;
    }
    contains(o) {
      for (let n = o; n; n = n.parentElement) if (n === this) return true;
      return false;
    }
    closest(sel) {
      const attr = /^\[([\w-]+)\]$/.exec(sel)?.[1];
      for (let n = this; n; n = n.parentElement) if (attr && attr in n.attrs) return n;
      return null;
    }
    addEventListener(t, f) {
      (this.listeners[t] ??= []).push(f);
    }
    focus() {
      page.focused = this;
    }
    getBoundingClientRect() {
      return { width: 640, height: 480 };
    }
    all() {
      return this.children.flatMap((c) => [c, ...c.all()]);
    }
  }
  class HTMLScriptElement extends El {}
  class HTMLIFrameElement extends El {
    // a frame in the document has a window at once: about:blank until its page loads
    attached() {
      this.contentWindow ??= { at: 'about:blank', postMessage: (data, target) => page.posts.push({ frame: this, at: this.contentWindow.at, data, target }) };
    }
    load() {
      this.contentWindow.at = new URL(this.src).origin;
    }
  }
  const page = { posts: [], focused: null };
  const winListeners = {};
  const body = new El('body');
  const docListeners = {};
  const document = {
    currentScript: { src: `${ORIGIN}/embed.js` },
    body,
    documentElement: { style: { overflow: '' } },
    createElement: (t) => (t === 'iframe' ? new HTMLIFrameElement(t) : t === 'script' ? new HTMLScriptElement(t) : new El(t)),
    querySelectorAll: (sel) => body.all().filter((e) => e.tagName === sel.toUpperCase()),
    addEventListener: (t, f) => (docListeners[t] ??= []).push(f),
  };
  const ctx = vm.createContext({
    document,
    HTMLScriptElement,
    URL,
    innerWidth: 1280,
    innerHeight: 900,
    location: { href: 'https://host.example.org/page' },
    addEventListener: (t, f) => (winListeners[t] ??= []).push(f),
  });
  ctx.window = ctx;
  vm.runInContext(code, ctx);
  const message = (frame, data) => winListeners.message.forEach((f) => f({ origin: ORIGIN, source: frame.contentWindow, data }));
  const sent = () => page.posts.splice(0).map((p) => ({ at: p.at, ...p.data, target: p.target }));

  // a Preview button
  const button = document.createElement('button');
  button.setAttribute('data-sclab-embed', 'src=https://data.example.org/a.zarr');
  button.textContent = 'Preview';
  body.appendChild(button);
  docListeners.click.forEach((f) => f({ target: button, preventDefault() {} }));
  const modal = body.children.find((c) => c instanceof HTMLIFrameElement);
  ok(modal && modal.src === `${ORIGIN}/#src=https://data.example.org/a.zarr&frame=modal`, 'embed.js: a Preview button opens a modal frame');
  eq(sent(), [], 'embed.js: nothing posted to the new frame before it loads');
  modal.load();
  message(modal, { sclab: 1, type: 'hello' });
  eq(sent(), [{ at: ORIGIN, sclab: 1, type: 'host', modal: true, target: ORIGIN }, { at: ORIGIN, sclab: 1, type: 'frame', state: 'modal', focus: true, target: ORIGIN }], 'embed.js: its hello gets host and the modal state');
  winListeners.keydown.forEach((f) => f({ key: 'Escape' }));
  ok(!body.children.includes(modal) && page.focused === button, 'embed.js: Escape removes it, the focus back on the button');
  eq(sent(), [], 'embed.js: nothing posted to the removed frame');

  // an inline frame (loaded: it asked to enlarge)
  const inline = document.createElement('iframe');
  inline.src = `${ORIGIN}/#src=https://data.example.org/a.zarr`;
  body.appendChild(inline);
  inline.load();
  message(inline, { sclab: 1, type: 'enlarge' });
  eq(sent(), [{ at: ORIGIN, sclab: 1, type: 'frame', state: 'modal', focus: true, target: ORIGIN }], 'embed.js: an inline frame enlarged gets the modal state at once');
  winListeners.keydown.forEach((f) => f({ key: 'Escape' }));
  eq(sent(), [{ at: ORIGIN, sclab: 1, type: 'frame', state: 'inline', focus: true, target: ORIGIN }], 'embed.js: Escape: the inline state');
}

// ---------------------------------------------------------------- 6. the build, the headers, the page
{
  const out = join(tmp, 'dist');
  await build({ configFile: join(root, 'vite.embed.config.ts'), root, logLevel: 'error', build: { outDir: out, emptyOutDir: true } });
  await build({ configFile: join(root, 'vite.embed.config.ts'), root, mode: 'host', logLevel: 'error', build: { outDir: out, emptyOutDir: false } });
  const files = readdirSync(join(out, 'assets'));
  const js = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(out, 'assets', f), 'utf8')).join('\n');
  eq(files.filter((f) => f.endsWith('.js')).length, 1, 'one script for the embed');
  ok(!/pyodide|loadPyodide|new Worker\(|SharedWorker|importScripts/i.test(js), 'no Pyodide, no worker');
  ok(!/WebAssembly/.test(js), "no WebAssembly (the CSP needs no 'wasm-unsafe-eval')");
  ok(!/\blocalStorage\b|\bsessionStorage\b|indexedDB|document\.cookie|caches\.open/.test(js), 'no storage, no cookies');
  ok(!js.includes('/@fixtures/') && !js.includes('data.example.org'), 'no dev fixture mapping in the build');
  ok(!/\beval\(|new Function\(/.test(js), 'no eval in the bundle');
  ok(!files.some((f) => f.endsWith('.wasm')), 'no wasm files');
  const page = readFileSync(join(out, 'index.html'), 'utf8');
  ok(/<meta name="robots" content="noindex/.test(page), 'noindex in the page');
  ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(page), 'no inline script in the page');
  ok(!/\sstyle="/.test(page), 'no inline style in the page');
  const host = readFileSync(join(out, 'embed.js'), 'utf8');
  ok(!/^\s*(import|export)\b/m.test(host), 'embed.js: a classic script');
  ok(/postMessage\([^)]*,\s*\w+\)/.test(host) && !/postMessage\([^)]*,\s*['"]\*['"]\)/.test(host), "embed.js: posts to the embed's origin only");
  hostScript(host);
  const headers = readFileSync(join(out, '_headers'), 'utf8');
  const csp = /Content-Security-Policy:\s*(.+)/.exec(headers)?.[1] ?? '';
  const dir = Object.fromEntries(csp.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k, v.join(' ')]));
  eq(dir['script-src'], "'self'", "script-src 'self'");
  eq(dir['connect-src'], 'https:', 'connect-src https:');
  eq(dir['frame-ancestors'], '*', 'frame-ancestors *');
  eq(dir['default-src'], "'none'", "default-src 'none'");
  ok(!/unsafe-inline|unsafe-eval/.test(dir['script-src'] + (dir['style-src'] ?? '')), 'no unsafe-inline or unsafe-eval');
  ok(!/Cross-Origin-(Opener|Embedder)-Policy/i.test(headers), 'no COOP/COEP');
  ok(/X-Robots-Tag:\s*noindex/.test(headers), 'X-Robots-Tag noindex');
  ok(/Referrer-Policy:\s*no-referrer/.test(headers), 'Referrer-Policy no-referrer');
  // the same policy as a meta tag (a host without _headers), before anything it governs; frame-ancestors only as a header
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(page);
  ok(meta, 'a CSP meta tag in the page');
  const metaCsp = meta[1].replace(/&#39;/g, "'");
  eq(metaCsp, csp.split(';').map((d) => d.trim()).filter((d) => d && !d.startsWith('frame-ancestors')).join('; '), "the meta CSP: the header's, minus frame-ancestors");
  ok(page.indexOf('http-equiv="Content-Security-Policy"') < page.search(/<script|<link/), 'the meta CSP comes before the script and the style sheet');
  ok(!readFileSync(join(root, 'embed.html'), 'utf8').includes('Content-Security-Policy'), 'no CSP in the dev page (the dev server injects styles)');
  ok(!existsSync(join(out, 'coi-serviceworker.min.js')) && !existsSync(join(out, 'pyodide')), "none of the app's files");
  const kb = (s) => Math.round(Buffer.byteLength(s) / 1024);
  const { gzipSync } = await import('node:zlib');
  console.log(`  embed bundle: ${kb(js)} KB, ${kb(gzipSync(js))} KB gzipped; embed.js ${kb(host)} KB`);
}

// the plot's tooltip closes on a tap outside the plot (the footer), a scroll, Escape; a tap inside keeps it
{
  const on = new Map();
  const win = {
    addEventListener: (t, f, o) => on.set(t, { f, capture: o === true }),
    removeEventListener: (t, f) => on.get(t)?.f === f && on.delete(t),
  };
  const inPlot = { name: 'canvas' };
  const plot = { contains: (n) => n === inPlot };
  let closed = 0;
  const off = E.dismissOn(win, () => plot, () => closed++);
  ok(on.get('pointerdown').capture && on.get('scroll').capture, 'tooltip: pointerdown and scroll seen first (captured)');
  on.get('pointerdown').f({ target: inPlot });
  eq(closed, 0, 'tooltip: a tap on the plot keeps it (the plot moves it)');
  on.get('pointerdown').f({ target: { name: 'footer' } });
  eq(closed, 1, 'tooltip: a tap on the footer closes it');
  on.get('scroll').f({});
  eq(closed, 2, 'tooltip: a scroll closes it');
  on.get('keydown').f({ key: 'a' });
  on.get('keydown').f({ key: 'Escape' });
  eq(closed, 3, 'tooltip: Escape closes it, other keys not');
  off();
  eq(on.size, 0, 'tooltip: the listeners go with the plot');
  const plotSrc = readFileSync(join(root, 'src/embed/Plot.svelte'), 'utf8');
  ok(/dismissOn\(window, \(\) => wrap,/.test(plotSrc), 'Plot.svelte: its tooltip uses dismissOn with the plot area');
}

// a split drawn unsplit is told after the frame (no state change inside a ResizeObserver round), once per change
{
  const queue = [];
  const got = [];
  const tell = E.changesLater((v) => got.push(v), (f) => queue.push(f));
  tell(true);
  tell(true);
  eq([got, queue.length], [[], 1], 'narrow: nothing at once, one frame asked');
  queue.shift()();
  eq(got, [true], 'narrow: told in the next frame');
  tell(true);
  eq(queue.length, 0, 'narrow: the same again asks nothing');
  tell(false);
  tell(true);
  queue.shift()();
  eq(got, [true], 'narrow: back to the told value within a frame: nothing told');
  tell(false);
  queue.shift()();
  eq(got, [true, false], 'narrow: a change told once');
  const plotSrc = readFileSync(join(root, 'src/embed/Plot.svelte'), 'utf8');
  ok(/changesLater\(\(n: boolean\) => onnarrow\?\.\(n\), \(f\) => requestAnimationFrame\(f\)\)/.test(plotSrc) && !/onnarrow\?\.\(r\./.test(plotSrc), 'Plot.svelte: onnarrow only through changesLater and requestAnimationFrame');
}

// group labels cut to their slot (cutLabel): in the middle, the start and at least 4 characters of the end kept
// (look-alike names stay distinct); the longest such cut that fits (the same as trying every length); "…" alone only
// when nothing fits; few measures for a long one
{
  const w = (t) => [...t].reduce((a, c) => a + (c === '…' ? 7 : c === 'i' ? 2 : c === 'W' ? 9 : 5.5), 0);
  let calls = 0;
  const ctx = { measureText: (t) => (calls++, { width: w(t) }) };
  /** every cut keepChars makes, longest first: the first that fits (at most length - 2 characters kept) */
  const slow = (s, max) => {
    if (s.length <= 1 || w(s) <= max) return s;
    for (let n = s.length - 2; n >= 1; n--) {
      const t = E.keepChars(s, n);
      if (w(t) <= max) return t;
    }
    return '…';
  };
  let same = true;
  let bad = '';
  const words = ['', 'a', 'ab', 'abc', 'T cell', 'Monocyte', 'Dendritic cell', 'iiiiiiiiiiiiiiiiiiiiWWWW', 'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW', 'x'.repeat(300), 'gametocyte_STAGE_HR2'];
  // up to 600 px: the Box's split groups (genesDraw) are up to 56 × 8.7 px wide
  for (const s of [...words, 'ab'.repeat(200)])
    for (let max = 0; max <= 600; max += 3) {
      const got = E.cutLabel(ctx, s, max);
      // the doubling/halving search assumes wider for more characters kept; the 'iii…WWW' label breaks that (its end
      // is wide), so there only "fits and is a keepChars cut" is checked
      const want = slow(s, max);
      if (s.startsWith('iii') ? !(w(got) <= max || got === '…') || (got !== s && got !== '…' && got !== E.keepChars(s, got.length - 1)) : got !== want) {
        same = false;
        bad ||= `${s.slice(0, 20)} @ ${max}: ${got} (want ${want})`;
      }
    }
  ok(same, `cutLabel: the longest middle cut that fits${bad ? ` · ${bad}` : ''}`);
  eq(E.keepChars('gametocyte_STAGE_HR2', 11), 'gametoc…_HR2', 'keepChars: 11 characters, the end 4 of them');
  eq(E.keepChars('gametocyte_STAGE_HR2', 21), 'gametocyte_STAGE_HR2', 'keepChars: all, uncut');
  eq(E.keepChars('gametocyte_STAGE_HR2', 4), 'game…', 'keepChars: under 5 characters, the start only');
  eq(E.keepChars('gametocyte_STAGE_HR2', 18), 'gametocyte_S…GE_HR2', 'keepChars: the end a third of them');
  const look = [1, 2, 3, 4, 5].map((k) => E.cutLabel(ctx, `gametocyte_STAGE_HR${k}`, 60));
  eq(new Set(look).size, 5, `cutLabel: look-alike names stay distinct (${look.join(', ')})`);
  ok(look.every((t, k) => t.includes('…') && t.endsWith(`_HR${k + 1}`)), 'cutLabel: each keeps at least 4 characters of its end');
  calls = 0;
  E.cutLabel(ctx, 'y'.repeat(16384), 60);
  ok(calls < 40, `cutLabel: a 16 KB label in ${calls} measures`);
  calls = 0;
  E.cutLabel(ctx, `${'y'.repeat(16380)}_HR2`, 600);
  ok(calls < 40, `cutLabel: a 16 KB label at 600 px in ${calls} measures`);
  // the slant rule: level while every slot keeps 6 characters; -45° past that, the band at most 30% of the height
  ctx.font = '';
  eq(E.slantOf(ctx, ['T cell', 'B cell'], 80, 300), null, 'slantOf: whole labels stay level');
  eq(E.slantOf(ctx, ['Monocyte', 'Dendritic cell'], 6 * 5.5 + 7, 300), null, 'slantOf: 6 characters kept, level');
  const sl = E.slantOf(ctx, ['Monocyte', 'Dendritic cell'], 4 * 5.5 + 7, 300);
  ok(sl && sl.len === w('Dendritic cell'), 'slantOf: under 6 characters, -45°, as long as the longest label');
  ok(sl && sl.h === Math.ceil(sl.len * Math.SQRT1_2) + 12, 'slantOf: the band as high as it hangs');
  const capped = E.slantOf(ctx, ['x'.repeat(200), 'y'.repeat(200)], 20, 300);
  ok(capped && capped.h <= Math.ceil(0.3 * 300) + 1, `slantOf: the band at most 30% of the height (${capped?.h} of 300 px)`);
  const tiny = E.slantOf(ctx, ['x'.repeat(200)], 20, 40);
  ok(tiny && tiny.len >= w(E.keepChars('x'.repeat(200), 6)), 'slantOf: never less than 6 characters and "…"');
  // one plot's labels told apart (cutLabels): a middle cut that makes groups read the same is split elsewhere
  {
    const mono = { measureText: (t) => ({ width: [...t].length * 7 }) };
    const gam = ['gametocyte_male_late_A', 'gametocyte_female_late_A', 'gametocyte_mixed_late_A', 'schizont'];
    const plain = gam.map((g) => E.cutLabel(mono, g, 15 * 7));
    eq(new Set(plain.slice(0, 3)).size, 1, `cutLabels: the middle cut alone reads the same three times (${plain[0]})`);
    const told = E.cutLabels(mono, gam, 15 * 7);
    eq(new Set(told).size, 4, `cutLabels: the three gametocyte_…_A told apart (${told.join(', ')})`);
    ok(told.every((t) => t.length * 7 <= 15 * 7 + 7), 'cutLabels: each within its width');
    eq(told[3], 'schizont', 'cutLabels: a label that fits stays whole');
    ok(told.slice(0, 3).every((t, k) => t.startsWith('gametocyte_') && t.endsWith('A') && t.includes('…') && gam[k].startsWith(t.slice(0, t.indexOf('…')))), 'cutLabels: still cut in the middle, the start and the end kept');
    // per-label widths (the room left of a slanted label): each to its own
    const per = E.cutLabels(mono, gam, [6 * 7, 15 * 7, 15 * 7, 15 * 7]);
    ok(per[0].length <= 6 + 1 && new Set(per.slice(1, 3)).size === 2, `cutLabels: one width per label (${per.join(', ')})`);
    // only the end can tell them apart: cut at the end, the start kept
    const endOnly = ['abcdefghXjklmnopqrst', 'abcdefghYjklmnopqrst'];
    const ends = E.cutLabels(mono, endOnly, 10 * 7);
    eq(ends, ['abcdefghX…', 'abcdefghY…'], 'cutLabels: told apart only by an end cut (the start kept, "…" at the end)');
    eq(E.keepSplit('abcdefghXjklmnopqrst', 9, 0), 'abcdefghX…', 'keepSplit: tail 0, the start only');
    eq(E.keepSplit('abcdefghXjklmnopqrst', 9, 3), 'abcdef…rst', 'keepSplit: 3 from the end');
    // no start and end tells them apart within the width: the part where they differ, '…' on both sides
    const deep = ['abcdefghijklmXnopqrstuvwxyz', 'abcdefghijklmYnopqrstuvwxyz'];
    eq(E.cutLabels(mono, deep, 9 * 7), ['…klmXnop…', '…klmYnop…'], 'cutLabels: the part where they differ when no start and end does');
    eq(E.keepWindow('gametocyte_STAGE_HR1_replicate_A', 4, 19, 1), '…HR1_…', 'keepWindow: a few characters before the difference, the rest after');
    // the case of the browser check: gametocyte_STAGE_HR1/2/3_replicate_A, every width, one or one per label
    const hr = [1, 2, 3].map((k) => `gametocyte_STAGE_HR${k}_replicate_A`);
    for (const n of [6, 8, 11, 14, 17, 20, 25]) {
      const t = E.cutLabels(mono, hr, n * 7);
      eq(new Set(t).size, 3, `cutLabels: HR1/2/3 told apart at ${n} characters (${t.join(', ')})`);
      ok(t.every((c, k) => (c.includes(`R${k + 1}`) || c.includes(`${k + 1}_`)) && c.length <= n + 1), `cutLabels: each keeps its HR number, within ${n} characters`);
    }
    // past 400 labels: still told apart where the cut reads the same (checked against those only); fast
    const lots = [...hr, ...Array.from({ length: 600 }, (_, k) => `other_group_${k}`)];
    const t0 = Date.now();
    const lotsCut = E.cutLabels(mono, lots, 11 * 7);
    eq(new Set(lotsCut.slice(0, 3)).size, 3, `cutLabels: 603 labels, HR1/2/3 told apart (${lotsCut.slice(0, 3).join(', ')})`);
    ok(Date.now() - t0 < 1000, `cutLabels: 603 labels in ${Date.now() - t0} ms`);
    const hrPer = E.cutLabels(mono, hr, [9 * 7, 20 * 7, 19 * 7]);
    eq(new Set(hrPer).size, 3, `cutLabels: one width per label, the cuts' texts differing yet reading alike, told apart (${hrPer.join(', ')})`);
    ok(hrPer.every((c, k) => c.includes(`R${k + 1}`) || c.includes(`${k + 1}_`)), 'cutLabels: one width per label: each keeps its HR number');
    // too short a room to tell male from female (female ends in male_late_A): those keep their first cut, never a
    // different-looking text that could still be either; mixed is told apart
    // (female ends in male_late_A): no start and end tells male from female; the part where they differ does
    eq(E.cutLabels(mono, gam.slice(0, 3), 11 * 7), ['…te_male_l…', '…e_female_…', 'ga…d_late_A'], 'cutLabels: male and female by the part where they differ, never a text that could be either');
    // too short for any cut to tell them apart: the first cut kept
    eq(E.cutLabels(mono, ['xx_aaaa_X_bbbb', 'xx_aaaa_Y_bbbb'], 2 * 7), ['x…', 'x…'], 'cutLabels: what no cut tells apart keeps its first cut');
    // the same name twice (two plots' rows) is not a clash; a cut equal to another label's whole name is
    eq(E.cutLabels(mono, ['abcdefghijklmnop', 'abcdefghijklmnop'], 9 * 7), ['abcd…mnop', 'abcd…mnop'], 'cutLabels: one name twice reads the same, rightly');
    const vsWhole = E.cutLabels(mono, ['abcd…mnop', 'abcdefghijklmnop'], 9 * 7);
    ok(vsWhole[0] !== vsWhole[1], `cutLabels: a cut never reads as another label's whole name (${vsWhole.join(', ')})`);
  }
}

// ---------------------------------------------------------------- 3D embeddings (SPEC §2.11)
// params: dims of 2 or 3, cam parsed, clamped and written back, intro 0 or 1; the payload's 3D; resolving against small-3d; the
// switch; the components drawn without WebGL; the camera's math and keys; the renderer (a fake WebGL2 context): no
// context, a lost and restored context, the GL objects freed across many view changes, the camera kept across Enlarge,
// the embed's gestures (and the app's left as they were).
{
  // dims: two or three distinct components from 1
  eq([E.cleanValue('dims', '1,2,3'), E.cleanValue('dims', '3,1,2'), E.cleanValue('dims', '1,2'), E.cleanValue('dims', '01,2,3')], ['1,2,3', '3,1,2', '1,2', '1,2,3'], 'dims: 2 or 3 components');
  for (const bad of ['1,1,2', '0,1,2', '1,2,3,4', '1', '1,2,', 'a,b,c', '1,-2,3', '1.5,2,3', '99999,1,2'])
    eq(E.cleanValue('dims', bad), undefined, `dims refused: ${bad}`);
  // cam: three plain numbers, clamped (azimuth wrapped, elevation ±88, zoom 0.2–20), rounded as written
  eq(E.cleanValue('cam', '30,20,1'), '30,20,1', 'cam: the default');
  eq(E.cleanValue('cam', ' 45.25, -10.04, 2.345 '), '45.3,-10,2.35', 'cam: spaces, rounding (0.1°, 0.01)');
  eq(E.cleanValue('cam', '400,95,100'), '40,88,20', 'cam: azimuth wrapped, elevation and zoom clamped');
  eq(E.cleanValue('cam', '-190,-100,0.01'), '170,-88,0.2', 'cam: negative angles, the least zoom');
  eq(E.cleanValue('cam', '180,0,1'), '-180,0,1', 'cam: azimuth in [-180, 180)');
  for (const bad of ['NaN,20,1', '30,Infinity,1', '30,20,-Infinity', '1e3,20,1', '30,20,0', '30,20,-1', '30,20', '30,20,1,4', '0x1e,20,1', '30;20;1', `${'1'.repeat(30)},20,1`, '30,20,1'.padEnd(50, ' ') + 'x', ''])
    eq(E.cleanValue('cam', bad), undefined, `cam refused: ${JSON.stringify(bad)}`);
  eq(E.cleanParams({ cam: 42, dims: ['1', '2', '3'] }), {}, 'cam and dims: strings only');
  const rp = E.readParams('#src=https://a.example.org/x.zarr&basis=umap3d&cam=60,-15,1.5', '?cam=1,2,3');
  eq([rp.params.cam, rp.params.basis], ['60,-15,1.5', 'umap3d'], 'cam read from the fragment (wins over the query)');
  eq(E.serialize({ cam: '60,-15,1.5', dims: '1,2,3', basis: 'X_umap3d', src: 'https://a.example.org/x.zarr' }), 'src=https://a.example.org/x.zarr&basis=X_umap3d&dims=1,2,3&cam=60,-15,1.5', 'cam written after dims, , kept');
  // intro: 0 or 1; 1 is the default and never written, only intro=0
  eq([E.cleanValue('intro', '0'), E.cleanValue('intro', '1')], ['0', undefined], 'intro: 0 kept, 1 (the default) not written');
  for (const bad of ['2', '00', 'no', 'false', '-0', '0.0', ' 1 x'])
    eq(E.cleanValue('intro', bad), undefined, `intro refused: ${bad}`);
  eq(E.readParams('#src=https://a.example.org/x.zarr&intro=0', '').params.intro, '0', 'intro=0 read');
  eq(E.readParams('#src=https://a.example.org/x.zarr&intro=1', '').params.intro, undefined, 'intro=1 read as the default');
  eq(E.serialize({ intro: '0', cam: '60,-15,1.5', src: 'https://a.example.org/x.zarr' }), 'src=https://a.example.org/x.zarr&cam=60,-15,1.5&intro=0', 'intro written after cam');
  // a host echoing `view` back as `set` (Embed apply: changeOf): one answer at most, then none, so no loop
  {
    const s3e = { plot: 'embedding', basis: 'X_umap3d', comps: 3, dims: [1, 2, 3], color: 'cell_type', gene: null, genes: [], x: null, y: null, group: null, split: null, fit: 'loess', layer: null };
    let cur = E.readParams('#src=https://a.example.org/x.zarr&color=cell_type&cam=60,-15,1.5', '').params;
    const posted = [];
    // the embed posts `view` after a draw; the host sends its params straight back as `set`, the embed applies them
    posted.push(E.shownParams(s3e, cur));
    for (let round = 0; round < 10 && posted.length === round + 1; round++) {
      const echo = E.parseHostMessage({ sclab: 1, type: 'set', params: posted[round] });
      const next = { ...cur, ...echo.params };
      const change = E.changeOf(next, cur);
      cur = next;
      // 'view' and 'src' draw again (then post); 'cam' posts when the camera moved; 'none' doesn't answer
      if (change === 'view' || change === 'src') posted.push(E.shownParams(s3e, cur));
    }
    ok(posted.length <= 2, `the view echoed back as set: ${posted.length} view message(s), then none (no loop)`);
    const last = E.parseHostMessage({ sclab: 1, type: 'set', params: posted[posted.length - 1] }).params;
    eq(E.changeOf({ ...cur, ...last }, cur), 'none', 'the posted view.params sent back as set: no change, no view message');
    eq([E.changeOf({ ...cur, cam: '10,10,1' }, cur), E.changeOf({ ...cur, color: 'sample' }, cur), E.changeOf({ ...cur, src: 'https://b.example.org/y.zarr' }, cur)], ['cam', 'view', 'src'], 'changeOf: the camera, the view, the source');
    const emb = readFileSync(join(root, 'src/embed/Embed.svelte'), 'utf8');
    ok(/const change = changeOf\(next, params\);\s*(\/\/[^\n]*\n\s*)*if \(change === 'none' && phase !== 'failed'\) return;/.test(emb), 'Embed apply: no answer to the view shown (before any postView)');
    ok(/const moved = next\.cam !== params\.cam;[\s\S]{0,120}if \(moved\) postView\(\);/.test(emb), 'Embed apply: a camera-only set posts only when the camera moved');
  }
  eq([E.introPlays(undefined, false, false), E.introPlays('0', false, false), E.introPlays(undefined, true, false), E.introPlays(undefined, false, true)], [true, false, false, false], 'intro plays: on by default; off with intro=0, under reduced motion, in a hidden tab');
  ok(E.parseHostMessage({ sclab: 1, type: 'set', params: { cam: '10,10,NaN', dims: '1,2,3' } }).params.cam === undefined, 'set message: a bad cam dropped');
  eq(E.parseHostMessage({ sclab: 1, type: 'set', params: { cam: '10,100,2' } }).params, { cam: '10,88,2' }, 'set message: cam clamped');

  // written back: dims only off the basis's default, cam only in 3D and off the default
  const s3 = { plot: 'embedding', basis: 'X_umap3d', dims: [1, 2, 3], comps: 3, color: 'cell_type', gene: null, genes: [], x: null, y: null, group: null, split: null, fit: 'loess', layer: null };
  const base = { src: 'https://a.example.org/x.zarr', cam: '60,-15,1.5' };
  eq(E.serialize(E.shownParams(s3, base)), 'src=https://a.example.org/x.zarr&plot=embedding&basis=X_umap3d&cam=60,-15,1.5&color=cell_type', '3D of a 3-component basis: no dims, the camera');
  eq(E.shownParams(s3, { ...base, cam: '30,20,1' }).cam, undefined, 'the default camera is not written');
  eq([E.shownParams(s3, { ...base, intro: '0' }).intro, E.shownParams(s3, { ...base, intro: '1' }).intro, E.shownParams(s3, base).intro], ['0', undefined, undefined], 'intro=0 written back (Explore, the view message), never intro=1');
  eq(E.shownParams({ ...s3, dims: [1, 2] }, base), { src: base.src, plot: 'embedding', basis: 'X_umap3d', dims: '1,2', color: 'cell_type' }, '2D of a 3-component basis: dims=1,2, no camera');
  eq(E.shownParams({ ...s3, basis: 'X_pca', comps: 20, dims: [1, 2, 3] }, base).dims, undefined, '3D of a longer basis: the default, not written');
  eq(E.shownParams({ ...s3, basis: 'X_pca', comps: 20, dims: [1, 2] }, base).dims, '1,2', '2D of a longer basis: dims=1,2');

  // the view link's payload: the app's Dimensions and Z; the camera beside it (the payload has none: view-links.md)
  const L = (plot) => E.readParams(`#${E.encodeFragment({ kind: 'plot', name: 'x', fp: '', plot })}`, '').params;
  eq(L({ data_key: 'X_umap3d', n_dimensions: '3D', selected_axes_1: 'X_UMAP3D 1', selected_axes_2: 'X_UMAP3D 2', selected_axes_3: 'X_UMAP3D 3' }).dims, '1,2,3', 'payload 3D → dims=1,2,3');
  eq(L({ data_key: 'X_pca', n_dimensions: '3D', selected_axes_1: 'X_PCA 2', selected_axes_2: 'X_PCA 3', selected_axes_3: 'X_PCA 1' }).dims, '2,3,1', 'payload 3D, other components → dims=2,3,1');
  eq(L({ data_key: 'X_umap3d', n_dimensions: '3D' }).dims, '1,2,3', "payload 3D without axes: the first three (the app's)");
  eq(L({ data_key: 'X_umap3d', selected_axes_1: 'X_UMAP3D 1', selected_axes_2: 'X_UMAP3D 2' }).dims, '1,2', 'a 2D payload of a 3-component basis stays 2D');
  eq(L({ data_key: 'X_pca', selected_axes_1: 'X_PCA 1', selected_axes_2: 'X_PCA 2' }).dims, '1,2', "a 2D payload of PCA stays 2D (the link's dims win)");
  const l3 = E.shownLink(s3, 'x', null);
  eq([l3.plot.n_dimensions, l3.plot.selected_axes_1, l3.plot.selected_axes_2, l3.plot.selected_axes_3], ['3D', 'X_UMAP3D 1', 'X_UMAP3D 2', 'X_UMAP3D 3'], "3D → the payload's Dimensions and Z");
  ok(!('camera' in l3.plot) && !('cam' in l3.plot), 'no camera in the payload');
  const back3 = E.readParams(`#src=https://a.example.org/x.zarr&cam=60,-15,1.5&${E.linkFragment(s3, 'x', null)}`, '').params;
  eq([back3.plot, back3.basis, back3.dims, back3.cam], ['embedding', 'X_umap3d', '1,2,3', '60,-15,1.5'], 'Explore with a payload: src + cam + v + view read back as the same view and camera');
  eq(E.shownLink({ ...s3, dims: [1, 2] }, 'x', null).plot.n_dimensions, undefined, "2D: no Dimensions in the payload (a fresh plot's)");
}
{
  const srv3 = await serveFixtures(FIX);
  const ds = (await E.openDataset(`${H}/small-3d.zarr`, 'data.example.org', { blocked: [], fetch: corsFetch({ server: srv3.url }) })).ds;
  const s = ds.summary;
  eq(s.embeddings.map((e) => [e.key, e.dims]), [['X_pca', 20], ['X_umap', 2], ['X_umap3d', 3]], 'small-3d: a 2D, a 3D and a 20-component basis');
  const R = (p) => E.resolve(s, p, new Map());
  const v = (p) => {
    const r = R(p).shown;
    return [r.basis, r.dims, r.comps, E.hasDimsSwitch(r)];
  };
  eq(v({}), ['X_umap', [1, 2], 2, false], 'default: X_umap, 2D, no switch');
  eq(v({ basis: 'umap3d' }), ['X_umap3d', [1, 2, 3], 3, true], 'a basis of 3 components opens in 3D, with the switch');
  eq(v({ basis: 'X_umap3d', dims: '1,2' }), ['X_umap3d', [1, 2], 3, true], 'dims=1,2: 2D');
  eq(v({ basis: 'X_umap3d', dims: '3,1,2' }), ['X_umap3d', [3, 1, 2], 3, true], 'dims=3,1,2');
  eq(v({ basis: 'X_pca' }), ['X_pca', [1, 2, 3], 20, true], 'PCA, 20 components: opens in 3D, with the switch');
  eq(v({ basis: 'X_pca', dims: '1,2' }), ['X_pca', [1, 2], 20, true], "PCA with dims=1,2: 2D (the parameter wins)");
  eq(v({ basis: 'X_pca', dims: '2,3' }), ['X_pca', [2, 3], 20, true], 'PCA with dims=2,3: 2D on those');
  eq(v({ basis: 'X_pca', dims: '2,3,4' }), ['X_pca', [2, 3, 4], 20, true], 'other components by link');
  eq(v({ basis: 'X_umap', dims: '1,2,3' }), ['X_umap', [1, 2], 2, false], 'dims past a 2-component basis: its default');
  eq(v({ basis: 'X_pca', dims: '1,2,21' }), ['X_pca', [1, 2, 3], 20, true], 'a component past the basis: the default');
  eq(E.hasDimsSwitch(R({ plot: 'scatter' }).shown), false, 'no switch off the embedding');
  eq(R({ basis: 'X_umap3d', cam: '10,10,2' }).missing, [], 'cam is no name the data could lack');
  // the switch: 3D is 1,2,3, 2D is 1,2, each left out where it is the basis's default
  const u3 = R({ basis: 'X_umap3d' }).shown;
  const pc = R({ basis: 'X_pca' }).shown;
  eq([E.dimsParam(u3, '3D'), E.dimsParam(u3, '2D'), E.dimsParam(pc, '3D'), E.dimsParam(pc, '2D')], [undefined, '1,2', undefined, '1,2'], 'the switch writes dims off the default only');
  eq([E.defaultDims(2), E.defaultDims(3), E.defaultDims(50)], [[1, 2], [1, 2, 3], [1, 2, 3]], 'the default: 3D from 3 components up');
  // no WebGL or a lost context: components 1 and 2 in 2D, the note
  eq([E.drawnDims(u3, false), E.drawnDims(u3, true), E.drawnDims(R({ basis: 'X_pca', dims: '2,3,4' }).shown, false), E.drawnDims(pc, false)], [[1, 2], [1, 2, 3], [1, 2], [1, 2]], 'no WebGL: 1 and 2 drawn');
  eq([T.no3d, T.dims2, T.dims3, T.dimensions, T.resetView, T.twoFingersTurn, T.label3d], ["3D isn't available in this browser · showing 1 and 2", '2D', '3D', 'Dimensions', 'Reset view', 'Use two fingers to turn the plot', ' · 3D'], 'the 3D strings (SPEC §4)');
  // three components through the reader and the view's budget
  const a = new E.Arrays(ds);
  a.view();
  const e3 = await a.embedding3('X_umap3d', [1, 2, 3]);
  ok(e3.x.length === 2000 && e3.y.length === 2000 && e3.z.length === 2000 && e3.z.some((x) => x !== 0), 'three components read');
  const st = ds.viewStats();
  ok(st.requests > 0 && st.bytes < E.DEFAULT_LIMITS.maxViewBytes, `in the view's budget (${st.bytes} bytes, ${st.requests} requests)`);
  ok((await a.embedding3('X_umap3d', [1, 2, 3])) === e3, 'kept: no second read');
  await a.embedding3('X_umap3d', [1, 2, 4]).then(
    () => ok(false, 'component 4 of 3'),
    (err) => ok(err.code === 'missing', 'a component past the basis: refused by the reader'),
  );
  const m = E.scatter3Model(e3.x, e3.y, e3.z, null, false, 'X_umap3d', [1, 2, 3]);
  eq([m.names, m.labels, m.key], [['UMAP3D 1', 'UMAP3D 2', 'UMAP3D 3'], ['1', '2', '3'], 'X_umap3d|1,2,3'], "the 3D model: titles, the axis marker's 1 2 3");
  await srv3.close();
}
{
  // the camera's math: az/el/zoom ↔ the renderer's turntable (yaw = az − 90°), zoom on the data's framing
  const fit = 3.2;
  const c = E.toCamera({ az: 30, el: 20, zoom: 2 }, fit);
  ok(Math.abs(c.yaw - (-60 * Math.PI) / 180) < 1e-9 && Math.abs(c.pitch - (20 * Math.PI) / 180) < 1e-9 && Math.abs(c.dist - 1.6) < 1e-9 && c.target.join() === '0,0,0', 'toCamera: yaw −60°, pitch 20°, half the distance');
  eq(E.fmtCam(E.fromCamera(c, fit)), '30,20,2', 'fromCamera ∘ toCamera');
  for (const [az, el, z] of [[-180, -88, 0.2], [179.9, 88, 20], [0, 0, 1], [-45.5, 12.3, 3.33]])
    eq(E.fmtCam(E.fromCamera(E.toCamera({ az, el, zoom: z }, fit), fit)), E.fmtCam({ az, el, zoom: z }), `round trip ${az},${el},${z}`);
  // keys: the arrows turn by 15° as a drag that way would, + and − zoom, 0 resets
  const K = (k, c0 = { az: 30, el: 20, zoom: 1 }) => {
    const r = E.keyStep(c0, k);
    return r && r !== 'reset' ? E.fmtCam(r) : r;
  };
  eq([K('ArrowLeft'), K('ArrowRight'), K('ArrowUp'), K('ArrowDown')], ['45,20,1', '15,20,1', '30,5,1', '30,35,1'], 'arrows: 15° steps');
  eq([K('+'), K('='), K('-'), K('\u2212'), K('0'), K('a'), K('Enter')], ['30,20,1.25', '30,20,1.25', '30,20,0.8', '30,20,0.8', 'reset', null, null], '+ and − zoom, 0 resets, other keys nothing');
  eq([K('ArrowLeft', { az: 170, el: 20, zoom: 1 }), K('ArrowDown', { az: 0, el: 80, zoom: 1 }), K('+', { az: 0, el: 0, zoom: 19 })], ['-175,20,1', '0,88,1', '0,0,20'], 'keys: azimuth wraps, elevation and zoom stop at their limits');
}
{
  // a fake WebGL2 context: counts what is made and freed; the canvas keeps its listeners
  const consts = new Map();
  const K = (name) => (consts.has(name) ? consts.get(name) : (consts.set(name, 0x9000 + consts.size), consts.get(name)));
  const count = { create: 0, del: 0, lose: 0, upload: 0 };
  let frames = [];
  globalThis.requestAnimationFrame = (f) => (frames.push(f), frames.length);
  globalThis.cancelAnimationFrame = () => {};
  const flush = () => {
    for (let i = 0; i < 5 && frames.length; i++) {
      const fs = frames;
      frames = [];
      fs.forEach((f) => f(performance.now()));
    }
  };
  const fakeGL = () =>
    new Proxy(
      {},
      {
        get(_, k) {
          if (typeof k !== 'string') return undefined;
          if (/^[A-Z_0-9]+$/.test(k)) return K(k);
          if (k === 'drawingBufferWidth' || k === 'drawingBufferHeight') return 100;
          if (/^create/.test(k)) return () => (count.create++, {});
          if (/^delete/.test(k)) return (o) => (o && count.del++, undefined);
          if (k === 'getShaderParameter' || k === 'getProgramParameter') return () => true;
          if (k === 'getUniformLocation') return () => ({});
          if (k === 'getParameter') return (p) => (p === K('ALIASED_POINT_SIZE_RANGE') ? [1, 64] : p === K('SAMPLES') ? 4 : 4096);
          if (k === 'getExtension') return (n) => (n === 'WEBGL_lose_context' ? { loseContext: () => count.lose++ } : null);
          if (k === 'bufferData') return () => count.upload++;
          return () => undefined;
        },
      },
    );
  const ctx2d = new Proxy({}, { get: (_, k) => (k === 'measureText' ? () => ({ width: 8 }) : () => undefined), set: () => true });
  const canvas = (gl = true) => {
    const ls = new Map();
    return {
      width: 300,
      height: 150,
      ls,
      getContext: (t) => (t === '2d' ? ctx2d : gl ? fakeGL() : null),
      addEventListener: (t, f) => ls.set(t, [...(ls.get(t) ?? []), f]),
      removeEventListener: (t, f) => ls.set(t, (ls.get(t) ?? []).filter((x) => x !== f)),
      setPointerCapture() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 720, height: 480 }),
      fire(t, ev) {
        (ls.get(t) ?? []).forEach((f) => f({ type: t, preventDefault() {}, ...ev }));
      },
    };
  };
  const pts = (n) => {
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    const z = new Float32Array(n);
    for (let i = 0; i < n; i++) [x[i], y[i], z[i]] = [Math.sin(i), Math.cos(i * 1.3), Math.sin(i * 0.7)];
    return [x, y, z];
  };
  const listeners = (cv) => [...cv.ls.values()].reduce((a, l) => a + l.length, 0);

  // no WebGL: the check says so, and the renderer can't be made (Scatter3D.svelte then calls onfail: the 2D fallback)
  globalThis.document = { createElement: () => canvas(false) };
  eq(E.webgl2Available(), false, 'no WebGL: getContext null → not available');
  globalThis.document = { createElement: () => canvas(true) };
  const was = count.lose;
  eq(E.webgl2Available(), true, 'WebGL2: available');
  ok(count.lose === was + 1, 'the check gives its context back');
  let threw = false;
  try {
    new E.Scatter3D({ canvas: canvas(false), overlay: canvas(false) });
  } catch {
    threw = true;
  }
  ok(threw, 'no context: the renderer is not made (the fallback path)');
  // WebGL2 gone at a later mount (contexts used up, then a switch to 3D): Scatter3D calls onfail (the embed's 2D and
  // its note), without its own "3D needs WebGL2" line; the app (no onfail) keeps the line
  {
    globalThis.document = { createElement: () => canvas(false) };
    const props = { x: new Float32Array(3), y: new Float32Array(3), z: new Float32Array(3), enc: { n: 3, size: null }, viewKey: 'k', label: 'Plot' };
    let fails = 0;
    const withFail = E.render(E.Scatter3DView, { props: { ...props, onfail: () => fails++ } }).body;
    await Promise.resolve();
    ok(fails === 1 && !withFail.includes('3D needs WebGL2'), 'no WebGL2 at mount: onfail called (the embed shows 2D and the note), no WebGL2 line');
    const appView = E.render(E.Scatter3DView, { props }).body;
    ok(appView.includes('3D needs WebGL2'), 'the app (no onfail): the "3D needs WebGL2" line as before');
    globalThis.document = { createElement: () => canvas(true) };
    let fine = 0;
    E.render(E.Scatter3DView, { props: { ...props, onfail: () => fine++ } });
    await Promise.resolve();
    ok(fine === 0, 'WebGL2 there: no onfail at mount');
  }

  // the embed's options: home at the starting camera, the zoom kept across a resize (Enlarge, Fullscreen)
  const start = { az: 45, el: 10, zoom: 2 };
  const make = () => {
    const cv = canvas();
    const ev = { lost: [], hover: [], one: 0 };
    let free = false;
    const r = new E.Scatter3D({
      canvas: cv,
      overlay: canvas(),
      onlost: (l) => ev.lost.push(l),
      onhover: (i) => ev.hover.push(i),
      gestures: { wheel: (e) => free || e.ctrlKey || e.metaKey, touch: () => (free ? 'one' : 'two'), onOneFinger: () => ev.one++, tap: true },
      home: (fit) => E.toCamera(start, fit.dist, fit.target),
      keepZoom: true,
    });
    r.resize(720, 480, 1);
    r.setPoints(...pts(500));
    flush();
    return { r, cv, ev, setFree: (f) => (free = f) };
  };
  const camOf = (r) => E.fmtCam(E.fromCamera(r.getCamera(), r.fitDistance()));
  const { r, cv, ev, setFree } = make();
  eq(camOf(r), '45,10,2', 'opens at the starting camera (home)');
  ok(r.atHome, 'not moved yet');
  r.setCamera(E.toCamera({ az: -100, el: 33, zoom: 3 }, r.fitDistance()));
  for (const [w, h] of [[1200, 800], [1152, 752], [390, 844], [720, 480]]) {
    r.resize(w, h, 2);
    eq(camOf(r), '-100,33,3', `the camera kept across a resize to ${w} × ${h} (Enlarge, Fullscreen, Close)`);
  }
  r.reset(false);
  eq([camOf(r), r.atHome], ['45,10,2', true], 'reset: back to the starting camera');

  // gestures, inline: a plain wheel is the page's, Ctrl/⌘ + wheel zooms; one finger the page's (the hint), two turn
  const yaw0 = r.getCamera().yaw;
  const wheelEv = (extra) => ({ deltaY: 120, deltaMode: 0, ctrlKey: false, metaKey: false, prevented: false, preventDefault() { this.prevented = true; }, ...extra });
  let we = wheelEv({});
  cv.ls.get('wheel')[0](we);
  ok(!we.prevented && r.atHome, 'inline: a plain wheel scrolls the page, no zoom');
  we = wheelEv({ ctrlKey: true });
  cv.ls.get('wheel')[0](we);
  flush();
  ok(we.prevented && !r.atHome, 'inline: Ctrl + wheel zooms');
  r.reset(false);
  const P = (t, id, x, y) => cv.fire(t, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0, shiftKey: false });
  P('pointerdown', 1, 100, 100);
  P('pointermove', 1, 100, 160);
  P('pointerup', 1, 100, 160);
  ok(ev.one === 1 && r.atHome && r.getCamera().yaw === yaw0, 'inline: one finger left to the page, "Use two fingers to turn the plot"');
  P('pointerdown', 1, 100, 100);
  P('pointerdown', 2, 200, 100);
  P('pointermove', 2, 260, 100);
  P('pointerup', 1, 100, 100);
  P('pointerup', 2, 260, 100);
  ok(r.getCamera().yaw !== yaw0 && !r.atHome, 'inline: two fingers turn');
  r.reset(false);
  // in the modal and fullscreen: a plain wheel zooms, one finger turns
  setFree(true);
  we = wheelEv({});
  cv.ls.get('wheel')[0](we);
  ok(we.prevented && !r.atHome, 'modal: a plain wheel zooms');
  r.reset(false);
  P('pointerdown', 3, 100, 100);
  P('pointermove', 3, 160, 100);
  P('pointerup', 3, 160, 100);
  ok(r.getCamera().yaw !== yaw0 && ev.one === 1, 'modal: one finger turns');
  r.reset(false);
  // a click is not a move (Reset view stays hidden); a tap shows the cell under it; a press hides the tooltip
  ev.hover.length = 0;
  const at = r.screenOf(0);
  cv.fire('pointerdown', { pointerId: 4, pointerType: 'mouse', clientX: at.x, clientY: at.y, button: 0, shiftKey: false });
  cv.fire('pointerup', { pointerId: 4, pointerType: 'mouse', clientX: at.x, clientY: at.y, button: 0 });
  ok(r.atHome, 'a click is not a move');
  P('pointerdown', 5, at.x, at.y);
  P('pointerup', 5, at.x, at.y);
  ok(ev.hover.at(-1) >= 0, 'a tap shows the front-most cell under it');
  cv.fire('pointerdown', { pointerId: 6, pointerType: 'mouse', clientX: 10, clientY: 10, button: 0, shiftKey: false });
  ok(ev.hover.at(-1) === -1, 'the tooltip hidden when the plot is pressed to turn');
  cv.fire('pointerup', { pointerId: 6, pointerType: 'mouse', clientX: 10, clientY: 10, button: 0 });

  // a lost context: told, nothing drawn meanwhile; restored: told, everything uploaded again from the CPU copies
  const lostEv = { prevented: false, preventDefault() { this.prevented = true; } };
  cv.ls.get('webglcontextlost')[0](lostEv);
  ok(lostEv.prevented && ev.lost.join() === 'true', 'context lost: preventDefault (so it can come back), onlost(true)');
  frames = [];
  r.setCamera(E.toCamera({ az: 0, el: 0, zoom: 1 }, r.fitDistance()));
  ok(frames.length === 0, 'lost: no frame asked for');
  const up = count.upload;
  cv.ls.get('webglcontextrestored')[0]({});
  flush();
  ok(ev.lost.join() === 'true,false' && count.upload >= up + 2, 'restored: onlost(false), positions and colors uploaded again');
  eq(camOf(r), '0,0,1', 'restored: the camera as it was');
  r.destroy();

  // the app's renderer (no options) as before: a resize keeps the distance, a press counts as a move
  const appCv = canvas();
  const app = new E.Scatter3D({ canvas: appCv, overlay: canvas() });
  app.resize(720, 480, 1);
  app.setPoints(...pts(100));
  flush();
  appCv.fire('pointerdown', { pointerId: 1, pointerType: 'mouse', clientX: 5, clientY: 5, button: 0, shiftKey: false });
  appCv.fire('pointerup', { pointerId: 1, pointerType: 'mouse', clientX: 5, clientY: 5, button: 0 });
  ok(!app.atHome, 'the app: a press counts as a move (as before)');
  const d0 = app.getCamera().dist;
  app.resize(1200, 800, 1);
  ok(Math.abs(app.getCamera().dist - d0) < 1e-9, 'the app: a resize keeps the distance (as before)');
  const awe = wheelEv({});
  appCv.ls.get('wheel')[0](awe);
  ok(awe.prevented, 'the app: a plain wheel zooms (as before)');
  app.destroy();

  // the intro turn (§2.11), on a fake clock: 180° of azimuth onto the starting camera over 3 s, ease-out; elevation and
  // zoom fixed; any input stops it where it is; off the screen it ends on the start; a resize keeps the end; no replay
  {
    const read = (f) => readFileSync(join(root, f), 'utf8');
    const [plot3dSrc, embedSrc, scatter3dSrc] = [read('src/embed/Plot3D.svelte'), read('src/embed/Embed.svelte'), read('src/lib/ui/plot/Scatter3D.svelte')];
    const tick = (now) => {
      for (let i = 0; i < 5 && frames.length; i++) {
        const fs = frames;
        frames = [];
        fs.forEach((f) => f(now));
      }
    };
    const az = (r) => E.fromCamera(r.getCamera(), r.fitDistance()).az;
    const turnOf = () => {
      const x = make();
      const ends = [];
      x.r.turnIn(Math.PI * (E.INTRO_DEG / 180), E.INTRO_MS, (f) => ends.push(f));
      return { ...x, ends };
    };
    eq([E.INTRO_DEG, E.INTRO_MS], [180, 3000], 'intro: 180° over 3 s');
    let t = turnOf();
    ok(t.r.turning && t.r.atHome, 'intro: turning, and no Reset view while it turns');
    tick(10_000);
    eq(Math.round(az(t.r)), 45 - 180, 'intro: starts 180° of azimuth before the start (its clock from the first frame)');
    tick(10_000 + 1500);
    eq(+az(t.r).toFixed(6), 45 - 180 * 0.125, 'intro: ease-out (half the time, 7/8 of the way)');
    const mid = E.fromCamera(t.r.getCamera(), t.r.fitDistance());
    eq([+mid.el.toFixed(6), +mid.zoom.toFixed(6)], [10, 2], 'intro: elevation and zoom stay');
    tick(10_000 + 2999);
    ok(t.r.turning && t.ends.length === 0, 'intro: still turning before 3 s');
    tick(10_000 + 3000);
    const home = E.toCamera(start, t.r.fitDistance(), t.r.getCamera().target);
    ok(!t.r.turning && t.ends.join() === 'true' && t.r.atHome, 'intro: ends at 3 s (done)');
    ok(t.r.getCamera().yaw === home.yaw && t.r.getCamera().pitch === home.pitch && t.r.getCamera().dist === home.dist, 'intro: lands exactly on cam');
    eq(camOf(t.r), '45,10,2', 'intro: on the starting camera');
    t.r.destroy();

    // a press stops it at once; the camera stays where it was (Reset view shows), and no later frame moves it
    t = turnOf();
    tick(0);
    tick(1000);
    const at = t.r.getCamera().yaw;
    t.cv.fire('pointerdown', { pointerId: 1, pointerType: 'mouse', clientX: 5, clientY: 5, button: 0, shiftKey: false });
    tick(1100);
    tick(5000);
    ok(t.ends.join() === 'false' && !t.r.turning && t.r.getCamera().yaw === at && !t.r.atHome, 'intro: a press stops it where it is');
    t.r.destroy();
    // a zooming wheel, two fingers, a key step (setCamera), Reset view: each stops it
    const stops = {
      'Ctrl + wheel': (x) => x.cv.ls.get('wheel')[0](wheelEv({ ctrlKey: true })),
      'two fingers': (x) => {
        x.cv.fire('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 5, clientY: 5, button: 0 });
        x.cv.fire('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 50, clientY: 5, button: 0 });
      },
      'a key': (x) => x.r.setCamera(E.toCamera(E.keyStep(E.fromCamera(x.r.getCamera(), x.r.fitDistance()), 'ArrowLeft'), x.r.fitDistance(), x.r.getCamera().target), true),
      'the switch or a picker (Plot3D: any input in the embed)': (x) => x.r.stopTurn(),
    };
    for (const [name, go] of Object.entries(stops)) {
      t = turnOf();
      tick(0);
      tick(800);
      go(t);
      ok(t.ends.join() === 'false' && !t.r.turning, `intro: stopped by ${name}`);
      t.r.destroy();
    }
    // Reset view: straight to the starting camera, no replay
    t = turnOf();
    tick(0);
    tick(500);
    t.r.reset(false);
    tick(600);
    tick(4000);
    ok(t.ends.join() === 'false' && !t.r.turning && camOf(t.r) === '45,10,2', 'intro: Reset view goes straight to the start, no replay');
    t.r.destroy();
    // off the screen (or a hidden tab): it jumps to the end
    t = turnOf();
    tick(0);
    tick(700);
    t.r.finishTurn();
    ok(t.ends.join() === 'true' && !t.r.turning && camOf(t.r) === '45,10,2' && t.r.atHome, 'intro: off the screen, the camera jumps to the end');
    t.r.destroy();
    // Enlarge mid-turn: it lands on the start at the new size; a resize after it doesn't replay it
    t = turnOf();
    tick(0);
    tick(1000);
    t.r.resize(1200, 800, 2);
    tick(3000);
    eq([camOf(t.r), t.ends.join()], ['45,10,2', 'true'], 'intro: a resize mid-turn (Enlarge) still lands on cam');
    t.r.resize(720, 480, 1);
    tick(3100);
    tick(9000);
    ok(!t.r.turning && t.ends.length === 1 && camOf(t.r) === '45,10,2', 'intro: Enlarge after it: no replay');
    t.r.destroy();
    // the plot's input listeners stop it: in the embed's Plot3D (any input in the frame) and in the renderer
    ok(/\['pointerdown', 'touchstart', 'wheel', 'keydown'\]/.test(plot3dSrc) && /addEventListener\(k, stop, opts\)/.test(plot3dSrc), 'Plot3D: a pointer, a touch, a wheel or a key anywhere in the embed stops the turn');
    ok(/visibilitychange/.test(plot3dSrc) && /IntersectionObserver\(\(es\) => es\.some\(\(e\) => !e\.isIntersecting\) && end\(\)\)/.test(plot3dSrc), 'Plot3D: a hidden tab or the plot off the screen ends it');
    ok(/const introOpt = untrack\(\(\) => intro\)/.test(plot3dSrc) && /onintro\?\.\(\)/.test(plot3dSrc), 'Plot3D: intro read once, taken when it mounts');
    ok(/introNow = !introSpent && !!built\.scatter3 && introPlays\(/.test(embedSrc) && /introSpent = true;/.test(embedSrc), 'Embed: the intro only with the first plot drawn, and only in 3D (not 2D to 3D, not the fallback)');
    ok(/if \(lastKey === undefined\) \{\s*const t = untrack\(\(\) => intro\);/.test(scatter3dSrc), 'Scatter3D.svelte: the turn once, when the points are first set');
  }

  // hover: the pick and the ring use each dot's drawn size (base × size bucket × depth factor, as the shader): a large
  // gene dot is picked off its centre within its drawn radius, in the app's renderer and in the embed's
  {
    const theme = { bg: '#ffffff', frame: '#dddddd', axis: '#555555', ink: '#111111', ink2: '#555555', muted: '#555555', line: '#cccccc', surface: '#ffffff', point: '#888888', pointSel: '#333333', na: '#cccccc', unused: '#888888', overlay: '#111111', halo: '#ffffff', accent: '#666666', cat: ['#ff0000'], font: 'sans-serif', mono: 'monospace', fsSm: 12 };
    const arcs = [];
    const rec = new Proxy({}, { get: (_, k) => (k === 'arc' ? (x, y, rr) => arcs.push(rr) : k === 'measureText' ? () => ({ width: 8 }) : () => undefined), set: () => true });
    // the dot at index 0 in the middle of the data; two others far out
    const P = [new Float32Array([0, 10, -10]), new Float32Array([0, 10, -10]), new Float32Array([0, -10, 10])];
    const rgba = new Uint8Array(12).fill(200);
    for (const [name, opts] of [
      ['the app', {}],
      ['the embed', { home: (fit) => E.toCamera(E.CAM_DEFAULT, fit.dist, fit.target), keepZoom: true, fitAngles: (({ yaw, pitch }) => ({ yaw, pitch }))(E.toCamera(E.CAM_DEFAULT, 1)) }],
    ]) {
      const cv = canvas();
      const r = new E.Scatter3D({ canvas: cv, overlay: { ...canvas(), getContext: () => rec }, ...opts });
      r.resize(720, 480, 1);
      r.setPoints(...P);
      r.setStyle({ size: 12, theme, labels: ['1', '2', '3'], cue: 0.4 });
      const at = r.screenOf(0);
      // drawn 12 × 1.5 (the largest bucket) × 1 (the middle depth) = 18 px: radius 18 × 1.1 / 2 + 2 = 11.9; the base
      // size alone gave 8.6, so 10.5 px off the centre missed it
      r.setColors(rgba, new Uint8Array([7, 0, 0]), null);
      eq(+r.drawnSize(0, r.getCamera().dist).toFixed(6), 18, `${name}: a large gene dot is drawn 18 px (12 × 1.5)`);
      eq(r.pick(at.x + 10.5, at.y), 0, `${name}: picked 10.5 px off its centre (within its drawn radius)`);
      eq(r.pick(at.x + 13, at.y), -1, `${name}: not picked outside it`);
      r.setColors(rgba, new Uint8Array([0, 0, 0]), null);
      eq(r.pick(at.x + 10.5, at.y), -1, `${name}: a zero (the least bucket) is not picked that far off`);
      eq(r.pick(at.x + 2, at.y), 0, `${name}: a zero is picked on it`);
      r.setColors(rgba, new Uint8Array([7, 0, 0]), null);
      arcs.length = 0;
      r.setHover(0);
      flush();
      ok(arcs.filter((a) => Math.abs(a - 11) < 1e-6).length === 2 && !arcs.includes(8), `${name}: the hover ring (halo and line) around the drawn dot: 18 / 2 + 2 = 11 px, not the base size's 8`);
      r.destroy();
    }

    // one sizing rule for the app's 3D plot and the embed's (layouts HANDOFF "App 3D scatter: smaller points"): dots
    // keep their size on screen (a zoom or a dolly moves them apart); a depth cue of 1.2× near to 0.8× far, clamped
    // there; the gene's size bucket multiplies the base, then the cue
    const mk = (opts) => {
      const r = new E.Scatter3D({ canvas: canvas(), overlay: canvas(), ...opts });
      r.resize(720, 480, 1);
      r.setPoints(...pts(500));
      r.setStyle({ size: 10, theme, labels: ['1', '2', '3'], cue: 0.4 });
      return r;
    };
    for (const [name, r] of [
      ['the app', mk({})],
      ['the embed', mk({ home: (fit) => E.toCamera(E.CAM_DEFAULT, fit.dist, fit.target), keepZoom: true })],
    ]) {
      const R = r.radius;
      const sizes = (i = 1) => {
        const d = r.getCamera().dist;
        return [d - 2 * R, d - R, d, d + R, d + 2 * R].map((w) => +r.drawnSize(i, w).toFixed(6));
      };
      eq(sizes(), [12, 12, 10, 8, 8], `${name}: nearest 1.2×, middle 1×, farthest 0.8×, clamped there`);
      for (const z of [0.25, 1 / 3, 4]) {
        r.setCamera({ ...r.getCamera(), dist: r.fitDistance() * z });
        eq(sizes(), [12, 12, 10, 8, 8], `${name}: a zoom (distance × ${+z.toFixed(3)}) doesn't grow or shrink the dots`);
      }
      const bk = new Uint8Array(500);
      bk[1] = 7;
      r.setColors(new Uint8Array(2000).fill(200), bk, null);
      eq(sizes(1), [18, 18, 15, 12, 12], `${name}: the gene's largest bucket (1.5×), then the depth cue`);
      r.destroy();
    }
    // framing: at the default camera the data's projected extent is about 85% of the short side (2D fills about as
    // much), for the app and the embed, wide and tall plots, round and clustered data; a resize keeps it
    {
      let seed = 7;
      const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
      const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
      const clusters = (n) => {
        const P = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
        const c = Array.from({ length: 8 }, () => [gauss() * 6, gauss() * 6, gauss() * 4]);
        for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) P[k][i] = c[i % 8][k] + gauss();
        return P;
      };
      const extentOf = (r, n) => {
        const xs = [];
        const ys = [];
        for (let i = 0; i < n; i++) {
          const p = r.screenOf(i);
          if (p) xs.push(p.x), ys.push(p.y);
        }
        const q = (a, f) => a.sort((u, v) => u - v)[Math.floor(f * (a.length - 1))];
        return Math.max(q(xs, 0.995) - q(xs, 0.005), q(ys, 0.995) - q(ys, 0.005));
      };
      for (const [dname, data, n] of [
        ['round data', pts(2000), 2000],
        ['clustered data', clusters(2000), 2000],
      ])
        for (const [name, opts] of [
          ['the app', {}],
          ['the embed', { home: (fit) => E.toCamera(E.CAM_DEFAULT, fit.dist, fit.target), keepZoom: true, fitAngles: (({ yaw, pitch }) => ({ yaw, pitch }))(E.toCamera(E.CAM_DEFAULT, 1)) }],
        ])
          for (const [w, h] of [
            [720, 480],
            [390, 844],
          ]) {
            const r = new E.Scatter3D({ canvas: canvas(), overlay: canvas(), ...opts });
            r.resize(w, h, 1);
            r.setPoints(...data);
            const f = extentOf(r, n) / Math.min(w, h);
            ok(f > 0.8 && f < 0.88, `${name}, ${dname}, ${w} × ${h}: the default camera fills ${(f * 100).toFixed(1)}% of the short side (about 85)`);
            r.destroy();
          }
      // at home the full drawn extent (every dot with its radius) is centred in the usable area (the view less a legend
      // kept free on the right, the app's 2D `right`, and a strip for the gizmo when the data would reach it), every
      // dot at least the pad inside it, none in the gizmo's box, and the percentile box at most about 85% (less where
      // the extent is what binds)
      const q = (a, f) => [...a].sort((u, v) => u - v)[Math.floor(f * (a.length - 1))];
      const cube = (n) => Array.from({ length: 3 }, () => Float32Array.from({ length: n }, () => rnd() * 2 - 1));
      // a square sheet facing the camera at the reference angles: its corners reach the view's corners
      const sheet = (n, ang) => {
        const { right: R, up: U, fwd: F } = E.basis({ ...ang, dist: 1, target: [0, 0, 0] });
        const P = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
        for (let i = 0; i < n; i++) {
          const a = rnd() * 2 - 1;
          const b = rnd() * 2 - 1;
          const c = (rnd() - 0.5) * 0.1;
          for (let k = 0; k < 3; k++) P[k][i] = a * R[k] + b * U[k] + c * F[k];
        }
        return P;
      };
      const embedAngles = (({ yaw, pitch }) => ({ yaw, pitch }))(E.toCamera(E.CAM_DEFAULT, 1));
      let strips = 0;
      for (const [dname, data, n] of [
        ['round data', () => pts(2000), 2000],
        ['clustered data', () => clusters(2000), 2000],
        ['cube data', () => cube(3000), 3000],
        ['a sheet facing the camera', (ang) => sheet(3000, ang), 3000],
        // more points than the fit's sample, and far outliers off it: the extent is checked on every point
        [
          '40k points with outliers off the sample',
          () => {
            const P = clusters(40_000);
            for (const i of [7, 1013, 22_221, 39_999]) for (let k = 0; k < 3; k++) P[k][i] *= 2.5;
            return P;
          },
          40_000,
        ],
      ])
        for (const [name, opts, ang] of [
          ['the app', {}, E.HOME_ANGLES],
          ['the embed', { home: (fit) => E.toCamera(E.CAM_DEFAULT, fit.dist, fit.target), keepZoom: true, fitAngles: embedAngles }, embedAngles],
        ])
          for (const [w, h, inset] of [
            [720, 480, 0],
            [1000, 760, 0],
            [1000, 760, 180],
            [1440, 900, 200],
            [600, 600, 0],
            [390, 844, 0],
          ]) {
            const r = new E.Scatter3D({ canvas: canvas(), overlay: canvas(), ...opts });
            r.resize(w, h, 1);
            r.setPoints(...data(ang));
            r.setStyle({ size: 7, theme, labels: ['UMAP1', 'UMAP2', 'UMAP3'], cue: 0.4 });
            r.setInset(inset);
            const A = r.usableArea();
            if (A.x0 > 0 || A.y1 < h) strips++;
            const W = A.x1 - A.x0;
            const H = A.y1 - A.y0;
            const short = Math.min(W, H);
            const pad = E.fitPad(short);
            const g = r.gizmoRect();
            const xs = [];
            const ys = [];
            const ext = [Infinity, -Infinity, Infinity, -Infinity];
            let lost = 0;
            let inBox = 0;
            for (let i = 0; i < n; i++) {
              const p = r.screenOf(i);
              if (!p) {
                lost++;
                continue;
              }
              xs.push(p.x);
              ys.push(p.y);
              const d = r.drawnSize(i, r.getCamera().dist) / 2;
              // the nearest a dot can be drawn: its largest radius
              const rad = r.drawnSize(i, r.getCamera().dist - r.radius) / 2;
              ext[0] = Math.min(ext[0], p.x - rad);
              ext[1] = Math.max(ext[1], p.x + rad);
              ext[2] = Math.min(ext[2], p.y - rad);
              ext[3] = Math.max(ext[3], p.y + rad);
              if (p.x + d > g.x0 && p.x - d < g.x1 && p.y + d > g.y0 && p.y - d < g.y1) inBox++;
            }
            const margins = [ext[0] - A.x0, A.x1 - ext[1], ext[2] - A.y0, A.y1 - ext[3]];
            const cx = (ext[0] + ext[1]) / 2 - (A.x0 + A.x1) / 2;
            const cy = (ext[2] + ext[3]) / 2 - (A.y0 + A.y1) / 2;
            const tag = `${name}, ${dname}, ${w} × ${h}${inset ? `, legend ${inset} px` : ''}${A.x0 ? `, gizmo strip left ${A.x0.toFixed(0)}` : ''}${A.y1 < h ? `, gizmo strip bottom ${(h - A.y1).toFixed(0)}` : ''}`;
            ok(Math.abs(cx) / W < 0.02 && Math.abs(cy) / H < 0.02, `${tag}: the full extent centred (${cx.toFixed(1)}, ${cy.toFixed(1)} px off)`);
            ok(lost === 0 && Math.min(...margins) >= pad - 0.5, `${tag}: every dot at least the pad (${pad.toFixed(1)} px) inside (margins ${margins.map((m) => m.toFixed(1)).join(' / ')})`);
            ok(inBox === 0, `${tag}: no dot in the gizmo's box (${inBox})`);
            const f = Math.max(q(xs, 0.995) - q(xs, 0.005), q(ys, 0.995) - q(ys, 0.005)) / short;
            // the extent binds: it reaches the pad on both sides of an axis (the radius taken nearest: a little more)
            const binds = (margins[0] + margins[1]) / 2 < pad + 3 || (margins[2] + margins[3]) / 2 < pad + 3;
            ok(f < 0.88 && (f > 0.8 || binds), `${tag}: fills ${(f * 100).toFixed(1)}% of the usable short side (about 85, less where the extent binds)`);
            r.destroy();
          }
      ok(strips > 0, `a gizmo strip kept free where the data would reach the gizmo (${strips} cases)`);
      // zoom 1 is the fit: cam written back and read again opens the same view; reset goes back to it
      const r = new E.Scatter3D({ canvas: canvas(), overlay: canvas(), home: (fit) => E.toCamera({ az: 120, el: -30, zoom: 1.7 }, fit.dist, fit.target), keepZoom: true, fitAngles: (({ yaw, pitch }) => ({ yaw, pitch }))(E.toCamera(E.CAM_DEFAULT, 1)) });
      r.resize(720, 480, 1);
      r.setPoints(...clusters(2000));
      eq(camOf(r), '120,-30,1.7', 'a cam of other angles: the zoom read against the same fit (written back as it came)');
      r.resize(1200, 800, 2);
      eq(camOf(r), '120,-30,1.7', 'the same after Enlarge');
      r.setCamera(E.toCamera({ az: 0, el: 0, zoom: 3 }, r.fitDistance()));
      r.reset(false);
      eq(camOf(r), '120,-30,1.7', 'Reset view: back to that camera');
      r.destroy();
    }

    // a gene's zeros (and NA): the 2D grey as it is, no depth cue and no fading; every dot at least 2.5 px
    {
      eq(E.MIN_DOT_PX, 2.5, 'the smallest dot: 2.5 CSS px');
      const r = mk({});
      r.setStyle({ size: 4, theme, labels: ['1', '2', '3'], cue: 0.4 });
      const d = r.getCamera().dist;
      const R = r.radius;
      const bk = new Uint8Array(500).fill(7);
      bk[1] = 0;
      const behind = new Uint8Array(500);
      behind[1] = 1;
      behind[2] = 1;
      bk[2] = 4;
      r.setColors(new Uint8Array(2000).fill(200), bk, behind);
      const at = (i) => [d - R, d, d + R].map((w) => +r.drawnSize(i, w).toFixed(6));
      eq(at(2), [4.2, 4.2, 4.2], 'a zero (or NA) dot: no depth cue (4 × 1.05, near or far)');
      eq(at(1), [2.5, 2.5, 2.5], 'a zero in the least bucket (4 × 0.3 = 1.2): 2.5 px, the least');
      eq(at(3), [7.2, 6, 4.8], 'a valued dot: the depth cue (4 × 1.5, 1.2× to 0.8×)');
      r.setStyle({ size: 1, theme, labels: ['1', '2', '3'], cue: 0.4 });
      eq(at(3), [2.5, 2.5, 2.5], 'a small base (1 px × 1.5 × 0.8–1.2): 2.5 px after every factor');
      // the pick and the ring use the clamped size: a 1.2 px zero is picked as the 2.5 px dot it is drawn
      const lone = new E.Scatter3D({ canvas: canvas(), overlay: { ...canvas(), getContext: () => rec }, home: (fit) => E.toCamera(E.CAM_DEFAULT, fit.dist, fit.target) });
      lone.resize(720, 480, 1);
      lone.setPoints(...P);
      lone.setStyle({ size: 4, theme, labels: ['1', '2', '3'], cue: 0.4 });
      lone.setColors(rgba, new Uint8Array([0, 0, 0]), new Uint8Array([1, 0, 0]));
      eq(+lone.drawnSize(0, lone.getCamera().dist).toFixed(6), 2.5, 'pick: the zero is drawn 2.5 px');
      arcs.length = 0;
      lone.setHover(0);
      flush();
      ok(arcs.filter((a) => Math.abs(a - (2.5 / 2 + 2)) < 1e-6).length === 2, 'the ring around the 2.5 px dot (2.5 / 2 + 2 px)');
      lone.destroy();
      r.destroy();
      const gl3dSrc = readFileSync(join(root, 'src/lib/plot/gl3d.ts'), 'utf8');
      ok(/float k = a_aux\.y > 0\.5 \? 1\.0 : mix\(/.test(gl3dSrc) && /v_rgb = mix\(a_color\.rgb, u_bg, d \* u_cue \* \(1\.0 - a_aux\.y\)\);/.test(gl3dSrc), 'shader: zeros and NA without the depth cue and without fading');
      ok(/clamp\(u_size \* u_f\[int\(a_aux\.x \+ 0\.5\)\] \* k, u_minPs, u_maxPs\)/.test(gl3dSrc), 'shader: at least u_minPs (2.5 CSS px) after every factor');
    }
    const s3dSrc = readFileSync(join(root, 'src/lib/ui/plot/Scatter3D.svelte'), 'utf8');
    ok(/: autoMarkerSize\(enc\.n, Math\.max\(w, 1\), Math\.max\(h, 1\)\) \* markerSize\);/.test(s3dSrc), "the app's 3D base size: the 2D autoMarkerSize for the cells and the area (× the plot's marker size, as 2D)");
    ok(!/sqrt\(u_dist/.test(readFileSync(join(root, 'src/lib/plot/gl3d.ts'), 'utf8')), 'the old distance scaling (sqrt(dist / w), 0.6–1.8) is gone from the shader');
    // the embed's dot: the 2D embedding's rule for the same cells and frame (Plot3D passes it to Scatter3D)
    eq(E.dotSize(2000, 720, 480), Math.min(E.markerMax(720), Math.sqrt(120_000 / 2000) * Math.sqrt(690 * 452) / 288), 'dot size: the 2D rule (cells, the plot area, markerMax)');
    eq([E.dotSize(1_000_000, 720, 480) < E.dotSize(2000, 720, 480), E.dotSize(10, 390, 300), E.dotSize(10, 720, 480)], [true, 3.2, 4.2], 'dot size: fewer cells, larger dots, up to markerMax by width');
    const draw2 = readFileSync(join(root, 'src/embed/draw.ts'), 'utf8');
    const p3 = readFileSync(join(root, 'src/embed/Plot3D.svelte'), 'utf8');
    ok(/const d = dotSize\(m\.x\.length, w, h, rect\);/.test(draw2) && /\{dotSize\}/.test(p3), 'the 2D embedding and Plot3D size dots by the same dotSize');

    // Reset view: the 450 ms glide; under prefers-reduced-motion straight to the start (and the key steps too)
    let reduce = false;
    const rr = new E.Scatter3D({ canvas: canvas(), overlay: canvas(), home: (fit) => E.toCamera(start, fit.dist, fit.target), keepZoom: true, still: () => reduce });
    rr.resize(720, 480, 1);
    rr.setPoints(...pts(100));
    flush();
    const away = E.toCamera({ az: -60, el: 40, zoom: 3 }, rr.fitDistance());
    rr.setCamera(away);
    rr.reset(true);
    ok(camOf(rr) !== '45,10,2', 'Reset view: a glide (not there at once)');
    rr.setCamera(away);
    reduce = true;
    rr.reset(true);
    eq([camOf(rr), rr.atHome], ['45,10,2', true], 'Reset view under reduced motion: straight to the start');
    rr.setCamera(E.toCamera({ az: 0, el: 0, zoom: 1 }, rr.fitDistance()), true);
    eq(camOf(rr), '0,0,1', 'a key step under reduced motion: straight there');
    rr.destroy();
    ok(/const still = \(\) => typeof matchMedia === 'function' && matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches;/.test(p3) && /\{still\}/.test(p3), 'Plot3D: reduced motion from the media query');
  }

  // many view changes: every buffer, array and program made is freed, the context given back, no listener left
  const c0 = { ...count };
  let left = 0;
  for (let i = 0; i < 50; i++) {
    const x = make();
    x.r.setPoints(...pts(200));
    flush();
    x.r.destroy();
    left += listeners(x.cv);
  }
  const made = count.create - c0.create;
  const freed = count.del - c0.del;
  ok(made > 0 && made === freed && count.lose - c0.lose === 50 && left === 0, `50 view changes: ${made} GL objects made, ${freed} freed, 50 contexts given back, ${left} listeners left`);
  delete globalThis.document;
  delete globalThis.requestAnimationFrame;
  delete globalThis.cancelAnimationFrame;
}

// group labels (HANDOFF "Group labels …": Access): the figure's accessible description lists the groups in full (50,
// then "and 12 more"); a dot plot's group label names its group (hover, and a tap: the same tooltip)
{
  const T = E.EMBED_TEXT;
  eq(T.groupNames(['a', 'b c']), 'Groups: a, b c', 'description: the names in full');
  const many = Array.from({ length: 62 }, (_, i) => `group_${i}`);
  eq(T.groupNames(many), `Groups: ${many.slice(0, 50).join(', ')} and 12 more`, 'description: 50 names, then "and 12 more"');
  eq(T.groupNames([]), '', 'description: none without groups');
  const groups = ['gametocyte_STAGE_HR1', 'gametocyte_STAGE_HR2', '<b>x</b>'];
  const data = { genes: ['G1', 'G2'], bands: null, groupby: 'stage', groups, n_cells: [], mean: new Float32Array(6).fill(1), fraction: new Float32Array(6).fill(0.5), values: 'layer' };
  const d = E.dotsData(data);
  eq(E.groupNamesOf(null, null, d), groups, "the dot plot's groups");
  eq(E.groupNamesOf(null, { res: { groups: [{ group: 'a' }, { group: 'a' }, { group: 'b' }] } }, null), ['a', 'b'], 'Violins by group: each group once (split)');
  eq(E.groupNamesOf(null, { res: { bins: {} } }, null), [], 'Trend: no groups');
  const body = E.render(E.EmbedPlot, { props: { dots: d, label: 'Plot · Dot plot' } }).body;
  const m = body.match(/aria-describedby="([^"]+)"[^>]*>\s*(?:<!--[^>]*-->)?\s*<span id="([^"]+)" class="vh[^"]*" data-groups-desc[^>]*>([^<]*)</);
  ok(m && m[1] === m[2], 'the figure names its description (aria-describedby)');
  eq(m?.[3], 'Groups: gametocyte_STAGE_HR1, gametocyte_STAGE_HR2, &lt;b>x&lt;/b>', 'the description: text, escaped');
  const ctx = { font: '', measureText: (t) => ({ width: String(t).length * 7 }) };
  const L = E.dotsLayout(ctx, d, 400, 300, { mono: 'm', font: 'f' });
  eq(E.dotsLabel(L, 4, L.gy + 1.5 * L.py), groups[1], "a group's label: its full name");
  eq(E.dotsLabel(L, L.gx + L.px / 2, L.gy + L.py / 2), null, 'a cell: not a label');
  console.log('ok group labels: the description, a dot plot label names its group');
}

console.log(`test-embed: ${n} checks passed`);
