// Gene search shortcuts and Genes tabs (HANDOFF "Gene search in the plot area", "Genes plot tab"), in node on the mock
// backend: the pure rules of genes.ts (the saved list made safe, persistence, reorder, the 6 limit, a submenu choice, the
// 8-value Split by limit, matching and the tooltip, "+N" fitting, the gene search ranking, a trend's starting fit), then
// the stores: a shortcut on a cell plot opens a Genes tab; on a Genes tab it switches the tab in place, focuses an open
// tab that already shows it, does nothing when pressed; Cmd/Ctrl+click opens a new tab; a gene on a Genes tab changes
// its gene; tab identity; a missing column; the edit menu's choices plot (in place, one plot for quick picks, Remove
// does not, Trend at once).
//
//   node scripts/test-gene-shortcuts.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-shortcuts-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/gene-shortcuts.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const saved = new Map();
const fakeStore = () => {
  const m = new Map();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)), removeItem: (k) => saved.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const { G, geneShortcuts, plots, MAIN, dataset, runtime, steps, openPending, views, genesFigOf, genesCodeParams, genesRequest } = await import(pathToFileURL(join(out, 'state.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};
const sc = (id, kind, col, split = '') => ({ id, kind, col, split });
const ids = (l) => l.map((x) => x.id);

// ================================================================ the default shortcut on data without leiden
{
  const both = G.SC_DEF;
  eq(G.scShown(both, ['leiden', 'sample'], ['sample', 'leiden']), both, 'data with leiden: the defaults as they are');
  eq(G.scShown(both, ['sample', 'stage'], ['stage', 'sample']), [sc('s1', 'violin', 'stage'), both[1]], 'no leiden: the first categorical column');
  eq(G.scShown(both, ['total_counts'], []), [both[1]], 'no categorical column: no "by" shortcut');
  const mine = [sc('s1', 'strip', 'leiden'), sc('s3', 'violin', 'leiden'), sc('s1', 'violin', 'leiden', 'condition')];
  eq(G.scShown(mine, ['stage'], ['stage']), mine, 'shortcuts of your own stay as they are (dimmed)');
}

// ================================================================ the saved list
eq(G.scLoad(null), G.SC_DEF, 'nothing saved: Violins by leiden, Along pseudotime');
{
  const st = fakeStore();
  st.setItem(G.SC_KEY, '{not json');
  eq(G.scLoad(st), G.SC_DEF, 'unreadable: the defaults');
  st.setItem(G.SC_KEY, '[]');
  eq(G.scLoad(st), [], 'an empty list stays empty');
  const l = [sc('s1', 'strip', 'sample'), sc('s4', 'violin', 'leiden', 'condition')];
  G.scSave(st, l);
  eq(JSON.parse(st.m.get('sclab.geneShortcuts')), l, 'saved under sclab.geneShortcuts as { id, kind, col, split }');
  eq(G.scLoad(st), l, 'loaded back as saved');
  const bad = [sc('a', 'violin', 'leiden'), sc('a', 'strip', 'x'), { id: 'b', kind: 'pie', col: 'c' }, sc('c', 'trend', 'pt', 'leiden'), sc('d', 'violin', 'leiden', 'leiden'), sc('e', 'violin', ''), ...[1, 2, 3, 4, 5].map((i) => sc(`z${i}`, 'violin', 'leiden'))];
  eq(
    G.scClean(bad).map((x) => [x.id, x.split]),
    [['a', ''], ['c', ''], ['d', ''], ['z1', ''], ['z2', ''], ['z3', '']],
    'made safe: no duplicate ids or unknown kinds or empty columns; a trend and a column split by itself lose Split by; 6 at most',
  );
}

// ================================================================ reorder, add, edit
{
  const l = [sc('s1', 'violin', 'leiden'), sc('s2', 'trend', 'pseudotime'), sc('s3', 'strip', 'sample'), sc('s4', 'violin', 'stage')];
  eq(ids(G.scMove(l, 's1', 2)), ['s2', 's3', 's1', 's4'], 'move to index 2');
  eq(G.scMove(l, 's1', 0), null, 'no move in place');
  eq(G.scMove(l, 's4', 4), null, 'no move past the end');
  eq([G.scDropIndex(l, 's1', 3), G.scDropIndex(l, 's1', 0), G.scDropIndex(l, 's1', 1), G.scDropIndex(l, 's4', 0), G.scDropIndex(l, 's2', 4)], [2, null, null, 0, 3], 'a drop slot as the index it ends at (beside itself: none)');
  eq(G.scNewId(l), 's5', 'the next id');

  const nv = (c) => ({ leiden: 12, condition: 3, stage: 9, sample: 2 })[c] ?? null;
  let r = G.scPick(l, '', 'violin', 'split', 'condition', 'leiden', nv);
  eq([r.list.length, r.list[4], r.live], [5, sc('s5', 'violin', 'leiden', 'condition'), 'Shortcut added'], 'the + menu: the first choice adds one (Group by the default)');
  eq(G.scPick(l, 's1', 'violin', 'split', 'stage', 'leiden', nv), null, 'Split by over 8 values refused');
  r = G.scPick(l, 's1', 'violin', 'split', 'condition', 'leiden', nv);
  eq([r.list[0], r.id, r.live], [sc('s1', 'violin', 'leiden', 'condition'), 's1', ''], 'Split by on an existing shortcut, in place');
  r = G.scPick(r.list, 's1', 'violin', 'col', 'condition', 'leiden', nv);
  eq(r.list[0], sc('s1', 'violin', 'condition', ''), 'Group by the Split by column drops Split by');
  r = G.scPick(l, 's3', 'violin', 'col', 'stage', 'leiden', nv);
  eq(r.list[2], sc('s3', 'violin', 'stage', ''), 'Strip to Violin starts from the default Group by, then the choice');
  r = G.scPick(G.scPick(l, 's1', 'violin', 'split', 'sample', 'leiden', nv).list, 's1', 'trend', 'col', 'pseudotime', 'leiden', nv);
  eq(r.list[0], sc('s1', 'trend', 'pseudotime', ''), 'Trend drops Split by');
  const six = [...l, sc('s5', 'trend', 'x'), sc('s6', 'trend', 'y')];
  eq(G.scPick(six, '', 'trend', 'col', 'z', 'leiden', nv), null, '6 shortcuts at most');
}

// ================================================================ labels, matching, tooltip, fit
{
  const v = sc('s1', 'violin', 'leiden', 'condition');
  eq([G.scShort(v), G.scLabel(v), G.scLabel(sc('a', 'strip', 'sample')), G.scLabel(sc('a', 'trend', 'pseudotime'))], ['leiden × condition', 'Violins by leiden × condition', 'Strip by sample', 'Along pseudotime'], 'button text: the columns; full label');
  const tab = { x: 'leiden', split: 'condition', o: { mark: 'violin' } };
  eq([G.scMatches(v, tab), G.scMatches(v, { ...tab, o: { mark: 'strip' } }), G.scMatches(v, { ...tab, split: '' }), G.scMatches(sc('t', 'trend', 'leiden'), tab)], [true, false, false, true], 'matching: X, Split by and marks (Trend: X)');
  eq(G.scTitle(sc('a', 'violin', 'leiden'), '', 'CD3E', 'Ctrl'), 'Violin of CD3E by leiden · Ctrl+click opens a new tab', 'tooltip: kind, gene, columns');
  eq(G.scTitle(sc('a', 'violin', 'leiden'), '', 'CD3E', '⌘'), 'Violin of CD3E by leiden · ⌘+click opens a new tab', 'tooltip, Mac');
  eq(G.scTitle(v, '', 'CD3E', 'Ctrl'), 'Violin of CD3E by leiden × condition · Ctrl+click opens a new tab', 'tooltip: the columns as the label shows them');
  eq([G.scTitle(sc('a', 'strip', 'sample'), '', 'CD3E', 'Ctrl'), G.scTitle(sc('a', 'trend', 'pseudotime'), '', 'CD3E', 'Ctrl')], ['Strip of CD3E by sample · Ctrl+click opens a new tab', 'Trend of CD3E by pseudotime · Ctrl+click opens a new tab'], 'tooltip: Strip, Trend');
  eq(G.scTitle(v, 'condition', 'CD3E', 'Ctrl'), "No column 'condition' in this dataset", 'tooltip of a missing column');
  eq([G.scMissing(v, ['leiden']), G.scMissing(v, ['condition']), G.scMissing(v, ['leiden', 'condition'])], ['condition', 'leiden', ''], 'the first missing column');
  eq([G.scFit([80, 80, 80], Infinity), G.scFit([80, 80, 80], 300), G.scFit([80, 80, 80], 200), G.scFit([80, 80, 80], 60)], [3, 3, 1, 0], 'how many fit before "+N"');
  // the plot row's folding order: state text to 120 px (flex), shortcuts into "+N" (last first), lead-in hides, search
  // 200 -> 140, chip count only
  {
    const base = { chipFull: 300, chipCount: 120, widths: [100, 100, 100], leadW: 60, group: true };
    const fit = (rowW, o = {}) => G.plotRowFit({ ...base, rowW, ...o });
    eq([G.GS_W, G.GS_W_MIN, G.STATE_MIN, G.ROW_GAP, G.SC_SEARCH_GAP], [200, 140, 120, 12, 8], 'row constants: search 200 / 140, state min 120, gaps 12 and 8');
    eq(fit(1300), { n: 3, lead: true, gsW: 200, chipCount: false }, 'wide: everything shows');
    eq([fit(1100).n, fit(1000).n, fit(900).n], [3, 2, 1], 'step 2: shortcuts fold into +N, last ones first');
    eq([fit(1000).lead, fit(900).lead, fit(900).gsW, fit(900).chipCount], [true, true, 200, false], 'step 2 leaves the lead-in, the search and the chip alone');
    eq(fit(880), { n: 1, lead: false, gsW: 200, chipCount: false }, 'step 3: the lead-in hides');
    eq(fit(800), { n: 1, lead: false, gsW: 140, chipCount: false }, 'step 4: the search shrinks to 140');
    eq(fit(700), { n: 1, lead: false, gsW: 140, chipCount: true }, 'step 5: the chip shows only its count');
    eq(fit(300), { n: 0, lead: false, gsW: 140, chipCount: true }, 'nothing more to fold: only "+N" and "+" are left');
    eq(fit(1300, { widths: [] }), { n: 0, lead: false, gsW: 200, chipCount: false }, 'no shortcuts: no lead-in');
    const none = (rowW) => G.plotRowFit({ ...base, rowW, group: false, widths: [] });
    eq([none(900), none(600), none(500), none(300)].map((x) => [x.gsW, x.chipCount]), [[200, false], [140, false], [140, true], [140, true]], 'no shortcuts group: search 140 then the chip count');
    // every step's measure only shrinks as the row narrows: shortcuts shown, lead-in, search width, chip with its summary
    const mono = [1300, 1100, 1000, 900, 880, 800, 700, 600].map((w) => fit(w)).map((x) => [x.n, +x.lead, x.gsW, +!x.chipCount]);
    eq(mono.every((x, i) => i === 0 || x.every((v, k) => v <= mono[i - 1][k])), true, 'a narrower row never unfolds a step');
  }
  eq([G.tooManyGroups(32, 3), G.tooManyGroups(12, 5), G.splitOff(12), G.splitOff(8)], ['96 groups · 60 at most', '', '12 values · 8 at most', ''], 'the limits\' wording');
}

// ================================================================ gene search recent, a trend's fit
{
  // the ranking itself: scripts/test-gene-labels.mjs
  eq(G.gsRecent(['A', 'B', 'C', 'D', 'E'], 'C'), ['C', 'A', 'B', 'D', 'E'], 'recent: newest first, no duplicates');
  eq(G.gsRecent(['A', 'B', 'C', 'D', 'E'], 'F'), ['F', 'A', 'B', 'C', 'D'], 'recent: 5 at most');
  const skew = (c) => c === 'total_counts';
  eq([G.trendFit('total_counts', null, skew), G.trendFit('pseudotime', 1, skew), G.trendFit('dpt_pseudotime', null, skew)], [{ fit: 'loess', period: null }, { fit: 'spline', period: 1 }, { fit: 'spline', period: null }], 'a trend starts with LOESS for counts, a spline with a period for a cyclic pseudotime, else a spline');
  eq(G.changesData({ o: { mark: 'strip', box: false } }), false, 'marks change no data');
  eq([G.changesData({ x: 'a' }), G.changesData({ o: { roughness: 2 } }), G.changesData({ o: { period: 1 } })], [true, true, true], 'X, roughness, period change the data');
}

// ================================================================ the stores, on the mock data
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
for (let t = 0; !(dataset.summary && !dataset.pending && !steps.busy); t += 20) {
  if (t > 60000) throw new Error('timed out: open');
  await new Promise((r) => setTimeout(r, 20));
}
const base = dataset.summary;
dataset.summary = { ...base, obs: [...base.obs, { name: 'condition', kind: 'categorical', dtype: 'category', n_categories: 3 }] };
const genesTabs = () => plots.tabs.filter((t) => t.kind === 'genes');
const cur = () => plots.active;

// the shortcuts store: defaults, persisted on change
geneShortcuts.reload();
eq(ids(geneShortcuts.list), ['s1', 's2'], 'store: the defaults when nothing is saved');
eq(geneShortcuts.missing(geneShortcuts.list[1]), 'pseudotime', 'Along pseudotime is missing without a pseudotime column');
const added = geneShortcuts.pick('', 'trend', 'col', 'total_counts');
eq([added, geneShortcuts.live, JSON.parse(saved.get('sclab.geneShortcuts')).length], ['s3', 'Shortcut added', 3], 'added and saved');
eq(geneShortcuts.pick('s1', 'violin', 'split', 'stage'), null, 'Split by stage (9 values) refused');
eq(geneShortcuts.pick('s1', 'violin', 'split', 'condition'), 's1', 'Split by condition');
eq(geneShortcuts.move('s3', 0), true, 'moved');
eq([ids(geneShortcuts.list), geneShortcuts.live], [['s3', 's1', 's2'], 'Moved to position 1 of 3'], 'the live message');
// the keyboard reorder on a body (util/reorder; Alt+←/→ is gone): Space, ← →, Space / Enter, Esc cancels
{
  const K = (key, o = {}) => ({ key, ...o });
  eq(geneShortcuts.reorderKey('s1', K('ArrowLeft', { altKey: true })), false, 'keys: Alt+← moves nothing any more');
  eq(geneShortcuts.reorderKey('s1', K('ArrowRight')), false, 'keys: an arrow before Space is not ours');
  eq([geneShortcuts.reorderKey('s1', K(' ')), geneShortcuts.live], [true, 'Picked up · Violins by leiden × condition, position 2 of 3'], 'keys: Space picks it up');
  eq([geneShortcuts.reorderKey('s1', K('ArrowRight')), geneShortcuts.live, geneShortcuts.kbd.slot], [true, 'Violins by leiden × condition, position 3 of 3', 3], 'keys: → "…, position 3 of 3"; the drop mark after the last');
  eq(geneShortcuts.reorderKey('s1', K('ArrowDown')), true, 'keys: ↓ held while picked up (no menu)');
  eq(ids(geneShortcuts.list), ['s3', 's1', 's2'], 'keys: nothing moved yet');
  eq([geneShortcuts.reorderKey('s1', K(' ')), ids(geneShortcuts.list), geneShortcuts.live], [true, ['s3', 's2', 's1'], 'Dropped · Violins by leiden × condition, position 3 of 3'], 'keys: Space drops it there');
  geneShortcuts.reorderKey('s1', K(' '));
  geneShortcuts.reorderKey('s1', K('ArrowLeft'));
  geneShortcuts.reorderKey('s1', K('ArrowLeft'));
  eq([geneShortcuts.reorderKey('s1', K('Escape')), ids(geneShortcuts.list), geneShortcuts.live], [true, ['s3', 's2', 's1'], 'Move canceled · Violins by leiden × condition, position 3 of 3'], 'keys: Esc cancels');
  geneShortcuts.reorderKey('s1', K(' '));
  geneShortcuts.reorderKey('s1', K('ArrowLeft'));
  eq([geneShortcuts.reorderKey('s1', K('Enter')), ids(geneShortcuts.list)], [true, ['s3', 's1', 's2']], 'keys: Enter drops; back as it was');
}
geneShortcuts.remove('s2');
eq([ids(geneShortcuts.list), geneShortcuts.live, JSON.parse(saved.get('sclab.geneShortcuts')).map((x) => x.id)], [['s3', 's1'], 'Shortcut removed', ['s3', 's1']], 'removed and saved');
geneShortcuts.pick('s1', 'violin', 'split', '');
plots.reset();
plots.update({ color: 'leiden' });
eq(geneShortcuts.defCat(), 'leiden', 'a new violin groups by the plot\'s color column when it is a category');
plots.update({ color: 'total_counts' });
eq(geneShortcuts.defCat(), G.catColumns(dataset.summary)[0], 'else by the first category');

// on the cell plot: a shortcut opens a Genes tab in the foreground; none pressed there
plots.reset();
plots.pickGene('CD3E');
eq([plots.current, plots.geneNow], [MAIN, 'CD3E'], 'the main plot colored by CD3E');
const [sT, sV] = [geneShortcuts.list[0], geneShortcuts.list[1]];
eq(geneShortcuts.list.map((x) => geneShortcuts.pressed(x)), [false, false], 'on a cell plot none is pressed');
eq(geneShortcuts.title(sV, false), 'Violin of CD3E by leiden · Ctrl+click opens a new tab', 'tooltip on the cell plot');
const a = geneShortcuts.go(sV, false);
eq([plots.current, cur().kind, cur().gene, cur().x, cur().split, cur().o.mark, plots.label(cur())], [a, 'genes', 'CD3E', 'leiden', '', 'violin', 'CD3E · by leiden'], 'Violins by leiden: a Genes tab, in view');
eq([geneShortcuts.pressed(sV), geneShortcuts.pressed(sT)], [true, false], 'the matching shortcut is pressed');
eq(geneShortcuts.title(sV, true), 'Violin of CD3E by leiden · ⌘+click opens a new tab', 'tooltip on the Genes tab, Mac');
const load0 = cur().load;
eq(geneShortcuts.go(sV, false), a, 'the pressed shortcut does nothing');
eq([genesTabs().length, cur().load], [1, load0], 'no new tab, no reload');

// on the Genes tab: Trend switches the tab in place (X follows, Split by cleared, gene / layer / Cells / display stay)
plots.genesSet(a, { split: 'condition', layer: 'counts', cells: 'all', o: { box: false } });
const load1 = cur().load;
eq(geneShortcuts.go(sT, false), a, 'Along total_counts: the same tab');
eq([cur().x, cur().split, cur().gene, cur().layer, cur().o.box, cur().o.fit, cur().load > load1, plots.label(cur())], ['total_counts', '', 'CD3E', 'counts', false, 'loess', true, 'CD3E · along total_counts'], 'in place: X, Split by cleared, LOESS along counts; gene, layer and display stay; reloads; renamed');
eq([geneShortcuts.pressed(sT), geneShortcuts.pressed(sV)], [true, false], 'pressed follows');

// Ctrl/Cmd+click: a new tab in the foreground with the current layer
const b = geneShortcuts.go(sV, true);
eq([b !== a, plots.current, cur().x, cur().layer, genesTabs().length], [true, b, 'leiden', 'counts', 2], 'Ctrl+click: a new Genes tab, in view, with the current layer');
// a shortcut whose tab is already open elsewhere: focus it (it takes the marks)
eq(geneShortcuts.go(sT, false), a, 'Along total_counts from the other tab: the open one is focused');
eq([plots.current, genesTabs().length, plots.tabs.find((t) => t.id === b).x], [a, 2, 'leiden'], 'focused, nothing changed in place');
plots.focus(b);
const sS = sc('x1', 'strip', 'leiden');
const load2 = cur().load;
eq(geneShortcuts.go(sS, false), b, 'Strip by leiden on the violins: in place');
eq([cur().o.mark, cur().load], ['strip', load2], 'marks follow, no reload');
plots.focus(a);
plots.genesSet(a, { x: 'is_doublet' });
eq(geneShortcuts.go(sV, false), b, 'Violins by leiden: the open tab focused and takes the marks');
eq([plots.current, cur().o.mark], [b, 'violin'], 'violins again');
// Ctrl/Cmd+click on the same identity from a cell plot focuses the open tab
plots.focus(MAIN);
plots.pickGene('CD3E');
plots.update({ gene: { gene: 'CD3E', layer: 'counts', colorscale: null } });
eq(geneShortcuts.go(sV, true), b, 'from the cell plot (layer counts): the open tab with that identity');

// a missing column: nothing opens
const sM = sc('m', 'violin', 'leiden', 'treatment');
eq([geneShortcuts.missing(sM), geneShortcuts.go(sM, false), geneShortcuts.title(sM)], ['treatment', null, "No column 'treatment' in this dataset"], 'missing column: muted, does nothing');

// a gene on a Genes tab changes its gene; Cmd/Ctrl+click on a gene opens a Genes tab in the background
plots.focus(b);
plots.pickGene('GNLY');
eq([plots.current, cur().gene, plots.label(cur())], [b, 'GNLY', 'GNLY · by leiden'], 'a gene on a Genes tab: its gene');
const before = genesTabs().length;
const t2 = plots.pickGene('MS4A1', true);
eq([t2.kind, t2.gene, plots.current, genesTabs().length], ['genes', 'MS4A1', b, before + 1], 'Ctrl+click on a gene: a Genes tab in the background');
eq(plots.pickGene('MS4A1', true).id, t2.id, 'the same again: the same tab');
plots.clearGeneNow();
eq([cur().gene, plots.label(cur())], ['', 'Gene plot'], '× on a Genes tab: Choose a gene');

// the strip's + → Gene plot: the main plot's gene with X to choose, else empty
plots.reset();
plots.addGenePlot();
eq([cur().gene, cur().x, plots.label(cur())], ['', 'leiden', 'Gene plot'], '+ → Gene plot: an empty tab (X the default category)');
plots.focus(MAIN);
plots.update({ color: 'is_doublet' });
plots.addGenePlot();
eq(cur().x, 'is_doublet', "+ → Gene plot: X the cell plot's color column when it is a category");
plots.focus(MAIN);
plots.update({ color: 'total_counts' });
plots.addGenePlot();
eq(cur().x, G.catColumns(dataset.summary)[0], '+ → Gene plot: else the first category (no leiden preference)');
eq(geneShortcuts.defCat(), plots.defaultCat(), 'a new shortcut and an empty Gene plot share the rule');
plots.focus(MAIN);
plots.update({ color: 'leiden' });
plots.focus(MAIN);
plots.pickGene('CD3E');
plots.addGenePlot();
eq([cur().gene, cur().x, plots.label(cur())], ['CD3E', '', 'CD3E'], '+ → Gene plot with the main plot\'s gene: X to choose');

// a trend's fit: a closed path's pseudotime gets a spline with period 1; another X takes its default unless Fit was
// picked by hand on this tab and still works there (LOESS can't wrap around)
const was = plots.periodOf;
plots.periodOf = (x) => (x === 'qc_score' ? 1 : null);
const p = plots.openGenes({ gene: 'CD3E', x: 'qc_score' });
eq([cur().id, cur().o.fit, cur().o.period, cur().fitHand], [p, 'spline', 1, false], 'cyclic: spline + period');
plots.genesSet(p, { x: 'total_counts' });
eq([cur().o.fit, cur().o.period], ['loess', null], 'X to a count column: LOESS, no period');
plots.genesSet(p, { x: 'barcode_rank', o: { fit: 'none' } });
eq([cur().o.fit, cur().fitHand], ['none', true], 'a fit chosen with X stays, by hand');
plots.genesSet(p, { x: 'total_counts' });
eq(cur().o.fit, 'none', 'a hand-picked None stays on another X');
plots.genesSet(p, { o: { fit: 'loess' } });
plots.genesSet(p, { x: 'barcode_rank' });
eq([cur().o.fit, cur().o.period], ['loess', null], 'a hand-picked LOESS stays on another plain X');
plots.genesSet(p, { x: 'qc_score' });
eq([cur().o.fit, cur().o.period], ['spline', 1], "a hand-picked LOESS on a cyclic X: the default (spline + period)");
plots.genesSet(p, { o: { fit: 'spline' } });
plots.genesSet(p, { x: 'total_counts' });
eq([cur().o.fit, cur().o.period], ['spline', null], 'a hand-picked spline stays on a count column, no period');
const q = plots.openGenes({ gene: 'CD3E', x: 'barcode_rank' });
plots.genesSet(q, { x: 'total_counts' });
eq([cur().o.fit, cur().fitHand], ['loess', false], 'not picked by hand: each X its default');

// one Smoothness slider: the spline's roughness inverted on a log scale, roughness 1 in the middle
eq([G.splineSmooth(1), G.splineSmooth(10), G.splineSmooth(0.1), G.splineSmooth(1000)], [0.5, 0, 1, 0], 'spline Smoothness of roughness 1, 10, 0.1 (clamped)');
eq([G.smoothRough(0.5), G.smoothRough(0), G.smoothRough(1), G.smoothRough(0.75)], [1, 10, 0.1, 0.32], 'roughness of Smoothness 0.5, 0, 1, 0.75');
eq(G.splineSmooth(G.smoothRough(0.3)).toFixed(2), '0.30', 'round trip (the 2-digit roughness)');
eq(G.LOESS_CYCLIC, "LOESS can't wrap around · choose Spline", 'the Cyclic disabled reason');

// ================================================================ the edit menu plots (edit: pick + the body's action)
{
  geneShortcuts.plotDelay = 30;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const calls = [];
  const goReal = plots.goShortcut.bind(plots);
  plots.goShortcut = (scx, gene, newTab, m) => (calls.push([scx.kind, scx.col, scx.split, newTab]), goReal(scx, gene, newTab, m));
  const reset = () => {
    geneShortcuts.flushPlot();
    calls.length = 0;
    plots.reset();
    plots.pickGene('CD3E');
  };
  geneShortcuts.list = [sc('s1', 'violin', 'leiden'), sc('s2', 'strip', 'is_doublet'), sc('s3', 'trend', 'total_counts')];

  // a Violin / Strip pick on a cell plot: a Genes tab opens after the delay, with the new setting, never as a new tab
  reset();
  eq(geneShortcuts.edit('s1', 'violin', 'split', 'condition'), 's1', 'edit: the shortcut changes');
  eq([geneShortcuts.list[0].split, calls.length, genesTabs().length], ['condition', 0, 0], 'edit: nothing plots until the delay passes');
  await wait(80);
  eq([calls, genesTabs().length, cur().kind, cur().x, cur().split, cur().o.mark], [[['violin', 'leiden', 'condition', false]], 1, 'genes', 'leiden', 'condition', 'violin'], 'edit on a cell plot: the Genes tab of the new setting, in view');

  // on a Genes tab: the tab changes in place
  const tab = cur().id;
  calls.length = 0;
  geneShortcuts.edit('s1', 'violin', 'col', 'stage');
  await wait(80);
  eq([calls.length, calls[0][3], genesTabs().length, cur().id, cur().x, cur().split], [1, false, 1, tab, 'stage', 'condition'], 'edit on a Genes tab: switched in place, no new tab');
  calls.length = 0;
  geneShortcuts.edit('s2', 'violin', 'col', 'is_doublet');
  await wait(80);
  eq([cur().id, cur().x, cur().split, cur().o.mark, plots.label(cur())], [tab, 'is_doublet', '', 'violin', 'CD3E · by is_doublet'], 'a changed kind: the marks follow in place');

  // rapid picks: one plot, the last setting; a pick during the wait restarts it
  calls.length = 0;
  const load0 = cur().load;
  for (const c of ['leiden', 'stage', 'is_doublet', 'condition', 'leiden']) {
    geneShortcuts.edit('s1', 'violin', 'col', c);
    await wait(5);
  }
  eq(calls.length, 0, 'rapid picks: nothing plots while they keep coming');
  await wait(80);
  eq([calls, cur().x, cur().load - load0, genesTabs().length], [[['violin', 'leiden', '', false]], 'leiden', 1, 1], 'rapid picks: one plot, the last setting, one reload');
  // Group by then Split by, quickly: the pair plots once
  calls.length = 0;
  geneShortcuts.edit('s1', 'violin', 'col', 'stage');
  geneShortcuts.edit('s1', 'violin', 'split', 'condition');
  await wait(80);
  eq([calls, cur().x, cur().split], [[['violin', 'stage', 'condition', false]], 'stage', 'condition'], 'Group by and Split by in a row: one plot with both');

  // Remove does not plot; a pending pick of a removed shortcut plots nothing
  calls.length = 0;
  geneShortcuts.remove('s2');
  await wait(80);
  eq([calls.length, ids(geneShortcuts.list)], [0, ['s1', 's3']], 'Remove does not plot');
  geneShortcuts.edit('s1', 'violin', 'col', 'leiden');
  geneShortcuts.remove('s1');
  await wait(80);
  eq([calls.length, ids(geneShortcuts.list)], [0, ['s3']], 'a pick then Remove: nothing plots');

  // Trend: apply and close plots once, at once, along the picked column
  geneShortcuts.list = [sc('s1', 'violin', 'leiden'), sc('s3', 'trend', 'total_counts')];
  reset();
  geneShortcuts.edit('s3', 'trend', 'col', 'barcode_rank', true);
  eq([calls, genesTabs().length, cur().x], [[['trend', 'barcode_rank', '', false]], 1, 'barcode_rank'], 'Trend: plotted at once with the picked numbers');
  await wait(80);
  eq([calls.length, genesTabs().length], [1, 1], 'Trend: plotted once (no later plot)');

  // a missing column or no gene: the same as a body click, nothing opens
  reset();
  plots.clearGene();
  geneShortcuts.edit('s1', 'violin', 'col', 'leiden');
  await wait(80);
  eq(genesTabs().length, 0, 'no gene on the cell plot: nothing opens (as a body click)');
  plots.goShortcut = goReal;
  geneShortcuts.plotDelay = 200;
}

// ================================================================ Pin and Code of a Genes tab (a Genes view)
views.items = [];
const v1t = plots.openGenes({ gene: 'CD3E', x: 'leiden' });
const tv = () => plots.tabs.find((t) => t.id === v1t);
const v1 = views.pinGenes(tv(), [800, 500]);
eq([v1.spec.source, v1.spec.genes.gene, v1.spec.genes.x, v1.spec.genes.split, v1.spec.web.size], ['genes', 'CD3E', 'leiden', '', [800, 500]], 'Pin: a Genes view with the tab\'s settings and size');
eq([tv().view?.id, plots.label(tv()), plots.tip(tv())], [v1.id, 'CD3E · by leiden', `CD3E · by leiden · ${v1.spec.name}`], 'the tab is bound to it, keeps its descriptive name; the tooltip names the view');
eq(/^View \d+$/.test(v1.spec.name), true, 'the view has the default name');
eq(tv().view.base, G.genesState(tv()), 'Same as the view while unchanged');
eq(views.summary(v1), 'Genes · CD3E by leiden', 'summary');
eq([views.blocked(v1), views.badges(v1).map((b) => b.text)], ['', []], 'not blocked, no badges');
plots.genesSet(v1t, { o: { box: false } });
eq(tv().view.base === G.genesState(tv()), false, 'a display option changed: Pin offers Update / New view');
const v1u = views.pinGenes(tv(), [800, 500], true);
eq([v1u.id, views.items.length, v1u.spec.genes.o.box, tv().view.base === G.genesState(tv())], [v1.id, 1, false, true], 'Update: the same view, the new settings');
plots.genesSet(v1t, { split: 'condition' });
const v2 = views.pinGenes(tv(), [800, 500]);
eq([views.items.length, tv().view.id, views.summary(v2)], [2, v2.id, 'Genes · CD3E by leiden × condition'], 'New view: bound to the new one; summary with Split by');
dataset.summary = { ...dataset.summary, obs: dataset.summary.obs.filter((o) => o.name !== 'condition') };
eq(views.badges(v2).map((b) => b.text), ["column 'condition' missing"], 'a missing Split by column: a badge');
dataset.summary = { ...dataset.summary, obs: [...dataset.summary.obs, { name: 'condition', kind: 'categorical', dtype: 'category', n_categories: 3 }] };

// Restore: a Genes tab bound to the view, focused when open
plots.close(v1t);
const r1 = (views.restore(v1.id), plots.current);
eq([cur().kind, cur().gene, cur().x, cur().split, cur().o.box, cur().view?.id, plots.label(cur())], ['genes', 'CD3E', 'leiden', '', false, v1.id, 'CD3E · by leiden'], 'Restore: a Genes tab with the view\'s settings, bound; a default view name shows the descriptive name');
plots.focus(MAIN);
views.restore(v1.id);
eq([plots.current, genesTabs().filter((t) => t.view?.id === v1.id).length], [r1, 1], 'Restore again: the bound tab focused');
views.rename(v1.id, 'CD3E violins');
eq([plots.label(cur()), plots.tip(cur())], ['CD3E violins', 'CD3E violins'], 'a view renamed by hand names the tab (no repeat in the tooltip)');

// Code: the sclab calls with the same params (genes.code)
const c1 = await views.codeOf(v1.id);
eq([c1.includes('sclab.tools.expression_by_group(adata, "CD3E", "leiden"'), c1.includes('split_by')], [true, false], 'Code of violins: expression_by_group');
const c2 = await views.codeOf(v2.id);
eq(c2.includes('split_by="condition"'), true, 'Code with Split by: split_by');
plots.genesSet(r1, { o: { mark: 'strip' } });
const v3 = views.pinGenes(cur(), [800, 500], false);
eq(genesCodeParams(genesFigOf(v3.spec), 'cat', true), { kind: 'by_group', params: { gene: 'CD3E', groupby: 'leiden', n_points: 200 } }, 'a strip: its sample in the call (n_points 200)');
eq((await views.codeOf(v3.id)).includes('n_points=200'), true, 'Code of a strip: n_points=200');
plots.periodOf = (x) => (x === 'qc_score' ? 1 : null);
const t4 = plots.openGenes({ gene: 'GNLY', x: 'qc_score' });
plots.genesSet(t4, { o: { roughness: 2 } });
const v4 = views.pinGenes(cur(), [800, 500]);
eq(views.summary(v4), 'Genes · GNLY along qc_score', 'summary of a trend');
eq(genesCodeParams(genesFigOf(v4.spec), 'num', true), { kind: 'trend', params: { gene: 'GNLY', x_key: 'qc_score', bins: 20, binning: 'width', fit: 'spline', roughness: 2, period: 1 } }, 'trend params: bins, binning, fit, roughness, period');
const c4 = await views.codeOf(v4.id);
eq(['sclab.tools.expression_trend(adata, "GNLY", "qc_score"', 'fit="spline"', 'roughness=2', 'period=1'].map((x) => c4.includes(x)), [true, true, true, true], 'Code of a cyclic spline trend');
plots.genesSet(t4, { o: { fit: 'loess', smooth: 0.4 } });
const p5 = genesCodeParams({ ...genesFigOf(v4.spec), o: cur().o }, 'num', true).params;
eq([p5.fit, p5.frac, 'period' in p5, 'roughness' in p5], ['loess', 0.4, false, false], 'LOESS: frac, no period (it waits)');
eq(genesRequest(cur(), 'num', true, true, 100).p.x_log, true, 'a count-like X without a period: log x in the tab request');
plots.periodOf = was;

// the dataset keeps Genes views (views.save / views.load)
const all = views.items.map((v) => v.spec);
await runtime.backend.call('views.save', { views: all });
const back = (await runtime.backend.call('views.load', {})).views;
eq([back.length, back.filter((v) => v.source === 'genes').length, back.map((v) => v.id)], [all.length, all.length, all.map((v) => v.id)], 'saved and loaded with their order');

// a dataset without leiden: the default shortcut shows its first category; the saved list keeps "leiden"
{
  saved.clear();
  geneShortcuts.reload();
  const full = dataset.summary;
  dataset.summary = { ...full, obs: full.obs.filter((o) => o.name !== 'leiden') };
  const first = G.catColumns(dataset.summary)[0];
  eq([geneShortcuts.shown.map((x) => x.col), geneShortcuts.list.map((x) => x.col), geneShortcuts.missing(geneShortcuts.shown[0])], [[first, 'pseudotime'], ['leiden', 'pseudotime'], ''], 'shown with the first category, not missing');
  geneShortcuts.pick('s2', 'trend', 'col', 'total_counts');
  eq(geneShortcuts.list.map((x) => x.col), ['leiden', 'total_counts'], 'editing another shortcut leaves the default as saved');
  geneShortcuts.pick('s1', 'strip', 'col', first);
  eq(geneShortcuts.list[0], sc('s1', 'strip', first), 'editing the default saves what it shows');
  saved.clear();
  geneShortcuts.reload();
  dataset.summary = { ...full, obs: full.obs.filter((o) => o.kind !== 'categorical' && o.kind !== 'bool') };
  eq(ids(geneShortcuts.shown), ['s2'], 'no categorical column: only the trend');
  eq([geneShortcuts.pick('', 'trend', 'col', 'total_counts'), ids(geneShortcuts.list)], ['s3', ['s1', 's2', 's3']], 'an added one: a new id, the hidden default kept');
  eq([geneShortcuts.move('s3', 0), ids(geneShortcuts.list), ids(geneShortcuts.shown)], [true, ['s1', 's3', 's2'], ['s3', 's2']], 'moved among those shown');
  dataset.summary = full;
}

console.log(`\n${n} checks passed`);
process.exit(0);
