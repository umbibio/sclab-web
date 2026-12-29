// The DE dot plot's "Rows" control with the mock backend, rendered to HTML (SSR) between store calls:
//   1. the rules: All, Compared (tested groups and the reference), a custom list; the button and caption strings;
//   2. the popover's list: the segments, every group with its cells, "tested" / "reference";
//   3. the plot: default All, "Choose at least one group", the mini caption and its Open;
//   4. persistence: saved in the dataset (result.dot_rows), back after the dataset's results are read anew;
//   5. labels thinned in the mini plot;
//   6. group labels: groups across (swapped) level or -45°, cut in the middle, the band capped, a label's group along it;
//      gene names keep theirs; the accessible description ("Groups: …", 50 then "and 12 more").
//
//   node scripts/test-dot-rows.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'dot-rows-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/dot-rows.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, steps, toasts, openPending, results, dotGroupsTag, dotTag, comparedOf, keepGroups, rowsButton, rowsCaption, rowsOf, toggleRow, ROWS_TEXT: R } = U;
const { dotLayout, dotMatrix, dotTarget, drawDot, labelsHidden, rowLabelShown, GROUP_LABELS_TEXT, DotPlot, DotRowsList, DotRowsMenu } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 10000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what}`);
};
const clean = (h) => h.replace(/<!--[\s\S]*?-->/g, '').replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');
const html = (C, props) => clean(render(C, { props }).body);
const text = (h) => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
// counts keep their noun on the line (nb.ts)
const cap = (...a) => rowsCaption(...a).replace(/\u00a0/g, ' ');
const section = (name) => console.log(`ok ${name}`);

// ================================================================ 1. rules and strings
{
  const groups = ['a', 'b', 'c', 'd', 'e'];
  const info = { params: { group_key: 'grp', reference_group: 'a' }, groups: ['b_vs_a', 'c_vs_a', 'd_vs_a'], skipped: [{ group: 'd_vs_a', reason: null }] };
  const cmp = comparedOf(info, 'grp');
  eq([[...cmp.tested], cmp.reference], [['b', 'c'], 'a'], 'tested (skipped left out) and reference');
  eq(comparedOf(info, 'other'), null, 'another column: nothing compared');
  const rest = comparedOf({ params: { group_key: 'grp', reference_group: 'rest' }, groups: ['type_vs_x_vs_rest'], skipped: [] }, 'grp');
  eq([[...rest.tested], rest.reference], [['type_vs_x'], null], 'against the rest: no reference; the name keeps its own "_vs_"');
  eq(rowsOf(undefined, cmp, groups), { mode: 'all', kept: groups }, 'default: all');
  eq(rowsOf({ mode: 'compared' }, cmp, groups), { mode: 'compared', kept: ['a', 'b', 'c'] }, 'compared: tested and reference, in category order');
  eq(rowsOf({ mode: 'compared' }, null, groups).mode, 'all', 'compared on another column: all');
  eq(toggleRow(['a', 'b', 'c'], groups, 'e'), { mode: 'custom', groups: ['a', 'b', 'c', 'e'] }, 'tick: a custom list');
  eq(toggleRow(groups, groups, 'b'), { mode: 'custom', groups: ['a', 'c', 'd', 'e'] }, 'untick from all');
  eq(rowsOf({ mode: 'custom', groups: ['e', 'a', 'gone'] }, cmp, groups), { mode: 'custom', kept: ['a', 'e'] }, 'custom: the data order, unknown names ignored');
  eq(rowsButton('all', 12, 12), 'Rows: All groups · 12', 'button: all');
  eq(rowsButton('compared', 3, 12), 'Rows: Compared · 3', 'button: compared');
  eq(rowsButton('custom', 5, 12), 'Rows: 5 of 12', 'button: custom');
  eq(cap('all', 12, 12, false), '12 groups', 'caption');
  eq(cap('all', 12, 12, true), '12 groups · some labels hidden', 'caption: thinned');
  eq(cap('custom', 5, 12, false), '5 of 12 groups', 'caption: a choice');
  eq(cap('compared', 3, 12, true), '3 of 12 groups · some labels hidden', 'caption: a choice, thinned');
  const d = { genes: ['g1', 'g2'], groups: ['a', 'b', 'c'], n_cells: [1, 2, 3], mean: Float32Array.from([1, 2, 3, 4, 5, 6]), fraction: Float32Array.from([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]) };
  const k = keepGroups(d, ['a', 'c']);
  eq([k.groups, k.n_cells, [...k.mean], k.genes], [['a', 'c'], [1, 3], [1, 3, 4, 6], ['g1', 'g2']], 'rows kept, genes as they were');
  ok(keepGroups(d, d.groups) === d, 'all kept: the same data');
  section('rules, strings');
}

// ================================================================ 2. the popover's list
{
  const groups = ['a', 'b', 'c'];
  const compared = { tested: new Set(['b']), reference: 'a' };
  const list = (choice, c = compared) => html(DotRowsList, { groups, cells: [1200, 30, 4], choice, compared: c, onchoose: () => {} });
  let h = list(undefined);
  ok(/aria-checked="true"[^>]*>All</.test(h), 'All on by default');
  ok(/aria-checked="false"[^>]*>\s*Compared/.test(h), 'Compared off');
  eq((h.match(/type="checkbox"[^>]*checked/g) ?? []).length, 3, 'all ticked');
  ok(h.includes('>reference<') && h.includes('>tested<'), 'tags');
  ok(h.indexOf('>reference<') < h.indexOf('>tested<'), 'reference on a, tested on b');
  ok(h.includes('1,200'), 'cell counts');
  h = list({ mode: 'compared' });
  ok(/aria-checked="true"[^>]*>\s*Compared/.test(h), 'Compared on');
  eq((h.match(/type="checkbox"[^>]*checked/g) ?? []).length, 2, 'compared ticked');
  h = list({ mode: 'custom', groups: ['c'] });
  eq((h.match(/aria-checked="true"/g) ?? []).length, 0, 'custom: neither segment');
  eq((h.match(/type="checkbox"[^>]*checked/g) ?? []).length, 1, 'custom ticked');
  h = list(undefined, null);
  ok(/disabled[^>]*>\s*Compared/.test(h) && !h.includes('>tested<'), 'another column: Compared disabled, no tags');
  section('popover list');
}

// ================================================================ a DE result on the mock
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const historyBefore = () => U.MOCK_SUMMARY.history.length;
ok(await steps.run(steps.items.find((i) => i.step.name === 'differential_expression').key), 'DE ran on the mock');
await results.reload();
const info = () => results.list.find((r) => r.kind === 'de');
const key = info().key;
const column = String(info().params.group_key);
const genes = { top: 1, padj: results.view(key).padj };
const tag = () => dotTag(key, results.view(key).identity, null, genes);
const data = await results.dotplot(key, results.view(key).identity, null, genes);
results.lastDot.set(tag(), data);
results.dotGroups.set(dotGroupsTag(key, results.view(key).identity, column), data);
const total = data.groups.length;
const tested = comparedOf(info(), column).tested.size;
ok(total > tested && tested > 1, `the mock has groups not compared (${tested} of ${total})`);
const plot = (size = 'mini') => html(DotPlot, { resultKey: key, identity: results.view(key).identity, genes, size, onpick: () => {}, ongroup: () => {}, onopen: () => {} });
const button = () => text(html(DotRowsMenu, { info: info(), identity: results.view(key).identity, column }));

// ================================================================ 3. the plot and its caption
{
  eq(results.view(key).rows, {}, 'default: no choice');
  eq(button(), `Rows: All groups · ${total}`, 'button: all groups');
  let h = plot();
  ok(h.includes('data-dot-caption'), 'mini: a caption');
  eq(text(h.slice(h.indexOf('data-dot-caption')).replace(/^[^>]*>/, '').split('</p>')[0]), `${total} groups · Open`, 'caption: N groups · Open');
  ok(!plot('full').includes('data-dot-caption'), 'full: no caption');
  // the accessible description: the groups drawn, in full
  const desc = (hh) => hh.match(/<span id="([^"]+)" class="visually-hidden" data-groups-desc[^>]*>([^<]*)</);
  const d0 = desc(h);
  eq(d0?.[2], `Groups: ${data.groups.join(', ')}`, 'the accessible description lists the groups');
  ok(h.includes(`aria-describedby="${d0?.[1]}"`), "the canvas's aria-describedby names it");
  const history = historyBefore();
  results.setRows(key, column, { mode: 'compared' });
  eq(button(), `Rows: Compared · ${tested}`, 'button: compared');
  eq((desc(plot())?.[2] ?? '').split(', ').length, tested, 'the description follows the rows shown');
  ok(text(plot()).includes(`${tested} of ${total} groups · Open`), 'caption: n of N groups');
  results.setRows(key, column, toggleRow(data.groups.slice(0, tested), data.groups, data.groups[0]));
  eq(button(), `Rows: ${tested - 1} of ${total}`, 'button: the custom count');
  results.setRows(key, column, { mode: 'custom', groups: [] });
  eq(button(), `Rows: 0 of ${total}`, 'button: none ticked');
  h = plot();
  ok(h.includes('Choose at least one group'), 'none ticked: the plot says so');
  ok(text(h).includes(`0 of ${total} groups`), 'none ticked: the caption counts');
  ok(plot('full').includes('Choose at least one group'), 'none ticked, full plot too');
  eq(historyBefore(), history, 'no History step');
  section('plot, caption');
}

// ================================================================ 4. persistence
{
  const choice = { mode: 'custom', groups: data.groups.slice(1, 4) };
  results.setRows(key, column, choice);
  await until(() => true, 'queued');
  await new Promise((r) => setTimeout(r, 50));
  const listed = await runtime.backend.call('results.list', {});
  eq(listed.find((r) => r.key === key).dot_rows, { [column]: choice }, 'saved in the dataset');
  results.reset(); // as when the dataset is opened again
  eq(results.view(key), undefined, 'forgotten in the app');
  await results.reload();
  eq(results.view(key).rows, { [column]: choice }, 'back from the dataset');
  results.lastDot.set(tag(), data);
  results.dotGroups.set(dotGroupsTag(key, results.view(key).identity, column), data);
  eq(button(), `Rows: 3 of ${total}`, 'the button shows it again');
  // the data lost it (a restore of an older copy): the app's choice is written back on reload
  await runtime.backend.call('result.dot_rows', { key, rows: {} });
  await results.reload();
  await new Promise((r) => setTimeout(r, 50));
  eq((await runtime.backend.call('results.list', {})).find((r) => r.key === key).dot_rows, { [column]: choice }, 'written back');
  results.setRows(key, column, null);
  await new Promise((r) => setTimeout(r, 50));
  eq((await runtime.backend.call('results.list', {})).find((r) => r.key === key).dot_rows, {}, 'All: nothing kept');
  eq(toasts.msgs.filter((m) => m.type === 'error').length, 0, 'no errors');
  section('persistence');
}

// ================================================================ 5. thinned labels
{
  const theme = { mono: 'm', font: 'f' };
  const ctx = { font: '', measureText: (s) => ({ width: s.length * 7 }) };
  const many = (ng) => ({ genes: ['GENE_A', 'GENE_B'], bands: null, groupby: column, groups: Array.from({ length: ng }, (_, i) => `g${i}`), n_cells: [], mean: new Float32Array(2 * ng), fraction: new Float32Array(2 * ng), values: 'layer' });
  const few = dotLayout(ctx, dotMatrix(many(4)), 300, 160, true, false, theme);
  ok(!labelsHidden(few, null, []), '4 groups in 160 px: every label');
  const lots = dotLayout(ctx, dotMatrix(many(12)), 300, 160, true, false, theme);
  ok(labelsHidden(lots, null, []), '12 groups in 160 px: thinned');
  eq(rowLabelShown(lots, null, []).filter(Boolean).length, 6, 'every other one');
  eq(rowLabelShown(lots, null, ['g3']).slice(0, 5), [true, false, false, true, false], 'a highlighted one shows, its neighbors give way');
  ok(!labelsHidden(dotLayout(ctx, dotMatrix(many(12)), 300, 160, false, false, theme), null, []), 'full: all');
  eq(R.none, 'Choose at least one group', 'the string');
  section('thinned labels');
}

// ================================================================ 6. group labels (HANDOFF "Group labels …": Dot plot, Access)
{
  const theme = { mono: 'm', font: 'f', axis: '#000', ink: '#000', ink2: '#333', frame: '#ccc', line: '#ddd', halo: '#fff', muted: '#777', bg: '#fff' };
  const texts = [];
  const angles = [];
  const rec = () => {
    const o = { font: '', textAlign: 'start', textBaseline: 'alphabetic', fillStyle: '', strokeStyle: '', lineWidth: 1, measureText: (s) => ({ width: String(s).length * 7 }) };
    return new Proxy(o, {
      get: (t, k) => {
        if (k === 'fillText') return (s) => texts.push(String(s));
        if (k === 'rotate') return (a) => angles.push(a);
        return k in t ? t[k] : () => ({ addColorStop() {} });
      },
      set: (t, k, v) => ((t[k] = v), true),
    });
  };
  const names = [1, 2, 3, 4, 5, 6].map((k) => `gametocyte_STAGE_HR${k}`);
  const dm = (groups, genes = ['GENE_A', 'GENE_B', 'GENE_C']) => ({ genes, bands: null, groupby: 'stage', groups, n_cells: [], mean: new Float32Array(genes.length * groups.length).fill(1), fraction: new Float32Array(genes.length * groups.length).fill(0.5), values: 'layer' });
  const own = (t, l) => t === l || (t.includes('…') && l.startsWith(t.slice(0, t.indexOf('…'))) && l.endsWith(t.slice(t.indexOf('…') + 1)) && t.length - t.indexOf('…') - 1 >= 4);
  for (const mini of [false, true]) {
    const tag = mini ? 'mini' : 'full';
    const M = dotMatrix(dm(names));
    const L = dotLayout(rec(), M, 400, 300, mini, true, theme);
    ok(L.colSlant > 0 && L.colRot && !L.genesOnX, `${tag}, groups across: look-alike group labels at -45° (slot ${L.px.toFixed(0)} px)`);
    const plotH = mini ? 300 : Math.max(300, (L.rows.length * L.py) / 0.7);
    ok(L.colLabH <= Math.ceil(0.3 * plotH) + 3, `${tag}: the band ${L.colLabH} px, at most 30% of the plot (${plotH.toFixed(0)} px)`);
    texts.length = 0;
    angles.length = 0;
    drawDot(rec(), 1, { w: L.W, h: L.H, L, M, scale: false, selGene: null, selGroups: [], hover: null, legend: false, theme });
    const labs = texts.filter((t) => names.some((n) => own(t, n)));
    eq(labs.length, names.length, `${tag}: every group label drawn (${labs[0]}, …)`);
    eq(new Set(labs).size, names.length, `${tag}: the labels stay distinct`);
    ok(labs.every((t, k) => t.endsWith(`HR${k + 1}`)), `${tag}: each keeps its end`);
    ok(angles.length === names.length && angles.every((a) => Math.abs(a + Math.PI / 4) < 1e-9), `${tag}: all at -45°`);
    // hover and tap along a label: 20 px down along the second, its group
    const gh = L.rows.length * L.py;
    const t = dotTarget(L, L.gx + 1.5 * L.px - 20, L.gy + gh + 6 + 20);
    eq(t && [t.kind, t.name], ['group', names[1]], `${tag}: along the second label, its group (its full name)`);
  }
  // short group names across: level and whole
  {
    const M = dotMatrix(dm(['a', 'b', 'c']));
    const L = dotLayout(rec(), M, 400, 300, false, true, theme);
    texts.length = 0;
    angles.length = 0;
    drawDot(rec(), 1, { w: L.W, h: L.H, L, M, scale: false, selGene: null, selGroups: [], hover: null, legend: false, theme });
    ok(!L.colRot && !L.colSlant && angles.length === 0 && ['a', 'b', 'c'].every((g) => texts.includes(g)), 'short group names across: level and whole');
  }
  // genes across (the default): gene names keep their treatment (-60°, whole), groups down the left, whole
  {
    const genesLong = ['ENSG00000141510_TP53', 'ENSG00000012048_BRCA1'];
    const M = dotMatrix(dm(names, genesLong));
    const L = dotLayout(rec(), M, 400, 300, false, false, theme);
    texts.length = 0;
    angles.length = 0;
    drawDot(rec(), 1, { w: L.W, h: L.H, L, M, scale: false, selGene: null, selGroups: [], hover: null, legend: false, theme });
    ok(L.colSlant === undefined && L.colRot && angles.every((a) => Math.abs(a + Math.PI / 3) < 1e-9), 'genes across: their names at -60° as before');
    ok(genesLong.every((g) => texts.includes(g)) && names.every((g) => texts.includes(g)), 'genes across: gene and group names whole');
  }
  // the app's 1D violins and strips: the canvas's description lists the groups
  {
    const N = 60;
    const input = { values: Float32Array.from({ length: N }, (_, i) => i % 7), scale: 'linear', group: { codes: Uint8Array.from({ length: N }, (_, i) => i % 3), categories: ['T <cells>', 'B cells', 'NK'] } };
    const hh = render(U.Dist1D, { props: { input, hist: 'hist', bins: 'auto', gkind: 'violin', highlight: [], label: 'Violins of x by leiden' } }).body;
    const m = hh.match(/aria-describedby="([^"]+)"/);
    ok(m && hh.includes(`<span id="${m[1]}" class="visually-hidden" data-groups-desc="">Groups: T &lt;cells>, B cells, NK</span>`), '1D violins: the canvas names its description, the groups in full (escaped)');
    const one = render(U.Dist1D, { props: { input: { ...input, group: null }, hist: 'hist', bins: 'auto', gkind: 'violin', highlight: [], label: 'x' } }).body;
    ok(!one.includes('data-groups-desc') && !one.includes('aria-describedby'), '1D ungrouped: no description');
  }
  // the Genes tab (its chart needs data, not rendered here) and touch (no pointer events in SSR): in the source
  {
    const { readFileSync } = await import('node:fs');
    const src = (f) => readFileSync(join(root, f), 'utf8');
    const gp = src('src/lib/ui/plot/GenesPlot.svelte');
    ok(/aria-describedby=\{groupsText \?/.test(gp) && /GROUP_LABELS_TEXT\.groups\(/.test(gp), 'Genes tab: the chart names its description, the groups');
    ok(/onpointerdown=\{\(e\) => e\.pointerType === 'touch' && move\(e\)\}/.test(gp) && /LABEL_TAP_MS/.test(gp), "Genes tab: a tap shows the tooltip (a label's full name) a moment");
    const d1 = src('src/lib/ui/plot/Dist1D.svelte');
    ok(/if \(e\.pointerType === 'touch'\) showName\(c\.code, p\)/.test(d1) && /LABEL_TAP_MS/.test(d1), "1D: a tap on a label shows its full name a moment");
    const dp = src('src/lib/ui/results/DotPlot.svelte');
    ok(/onpointerdown=\{\(e\) => e\.pointerType === 'touch' && move\(e\)\}/.test(dp) && /LABEL_TAP_MS/.test(dp), "dot plot: a tap on a group's label names it a moment");
    const ep = src('src/embed/Plot.svelte');
    ok(/dotsLabel\(/.test(ep), "embed dot plot: a group's label names it (hover, tap)");
  }
  // the accessible description's text
  eq(GROUP_LABELS_TEXT.groups(['a', 'b']), 'Groups: a, b', 'description: every name');
  const sixty = Array.from({ length: 62 }, (_, i) => `g${i}`);
  eq(GROUP_LABELS_TEXT.groups(sixty), `Groups: ${sixty.slice(0, 50).join(', ')} and 12 more`, 'description: 50 names, then "and 12 more"');
  eq(GROUP_LABELS_TEXT.groups([]), '', 'description: none without groups');
  section('group labels: groups across follow the rule, gene names keep theirs; the description');
}

// ================================================================ 7. group labels: told apart, the brackets' names clear, the overhang capped
{
  const theme = { mono: 'm', font: 'f', axis: '#000', ink: '#000', ink2: '#333', frame: '#ccc', line: '#ddd', halo: '#fff', muted: '#777', bg: '#fff' };
  // a recorder: each text with where it was drawn (translate + rotate), its alignment and width (7 px a character)
  const draws = [];
  const rec = () => {
    let at = [0, 0];
    let rot = 0;
    const o = { font: '', textAlign: 'start', textBaseline: 'alphabetic', fillStyle: '', strokeStyle: '', lineWidth: 1, measureText: (s) => ({ width: String(s).length * 7 }) };
    return new Proxy(o, {
      get: (t, k) => {
        if (k === 'fillText') return (s, x, y) => draws.push({ s: String(s), x: at[0] + x, y: at[1] + y, rot, align: t.textAlign, w: String(s).length * 7 });
        if (k === 'translate') return (x, y) => (at = [x, y]);
        if (k === 'rotate') return (a) => (rot = a);
        if (k === 'restore') return () => ((at = [0, 0]), (rot = 0));
        return k in t ? t[k] : () => ({ addColorStop() {} });
      },
      set: (t, k, v) => ((t[k] = v), true),
    });
  };
  const gam = ['gametocyte_mixed_late_A', 'gametocyte_female_late_A', 'gametocyte_male_late_A'];
  const dm = (groups, genes, bands = null) => ({ genes, bands, groupby: 'stage', groups, n_cells: [], mean: new Float32Array(genes.length * groups.length).fill(1), fraction: new Float32Array(genes.length * groups.length).fill(0.5), values: 'layer' });
  const draw = (M, L) => {
    draws.length = 0;
    drawDot(rec(), 1, { w: L.W, h: L.H, L, M, scale: false, selGene: null, selGroups: [], hover: null, legend: false, theme });
    return draws.slice();
  };
  // groups across (swapped): the middle cut makes them read the same; told apart, mini and full
  for (const mini of [false, true]) {
    const M = dotMatrix(dm(gam, ['GENE_A', 'GENE_B']));
    const L = dotLayout(rec(), M, 300, 400, mini, true, theme);
    const labs = draw(M, L).filter((d) => d.s.includes('…') && d.s.startsWith('g')).map((d) => d.s);
    eq(labs.length, 3, `${mini ? 'mini' : 'full'}, gametocyte_…_A across: 3 cut labels (${labs.join(', ')})`);
    eq(new Set(labs).size, 3, `${mini ? "mini" : "full"}, gametocyte_…_A across: told apart (${labs.join(", ")})`);
  }
  // groups across, long names: the room left of the grid for them at most 30% of the plot's width
  {
    const long = Array.from({ length: 10 }, (_, k) => `gametocyte_female_late_stage_${k}`);
    const M = dotMatrix(dm(long, ['GENE_A', 'GENE_B']));
    for (const [w, mini] of [[390, true], [390, false]]) {
      const L = dotLayout(rec(), M, w, 600, mini, true, theme);
      const plotW = Math.max(w, L.gx + L.cols.length * L.px);
      ok(L.colSlant && L.gx <= Math.max(Math.ceil(Math.max(...['GENE_A', 'GENE_B'].map((g) => g.length * 7))) + 10, Math.floor(0.3 * plotW)), `${mini ? 'mini' : 'full'} at ${w} px: the grid ${L.gx} px in, at most 30% of ${plotW} px`);
      const lefts = draw(M, L).filter((d) => d.rot && d.s.startsWith('g')).map((d) => d.x - d.w * Math.SQRT1_2);
      ok(lefts.length > 0 && Math.min(...lefts) >= 0, `${mini ? 'mini' : 'full'} at ${w} px: every slanted label on the canvas`);
    }
  }
  // gametocyte_STAGE_HR1/2/3_replicate_A (the browser check: "gam…te_A" three times over the brackets): told apart,
  // each keeping its HR number; over the brackets (genes across, full, several sizes) and across (groups across)
  {
    const hr = [1, 2, 3].map((k) => `gametocyte_STAGE_HR${k}_replicate_A`);
    const isHr = (t) => t.includes('…') && hr.some((n) => t.split('…').filter(Boolean).every((p) => n.includes(p)));
    const keeps = (labs) => labs.every((t, k) => t.includes(`R${k + 1}`) || t.includes(`${k + 1}_`));
    const genes = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'];
    let cutSeen = 0;
    for (const [w, h, spans] of [[400, 300, [1, 2, 3]], [400, 200, [1, 2, 3]], [390, 844, [2, 2, 2]], [800, 300, [2, 2, 2]], [300, 160, [1, 1, 4]]]) {
      let at = 0;
      const bands = hr.map((label, k) => ({ label, start: at, end: (at += spans[k]) }));
      const M = dotMatrix(dm(hr, genes, bands));
      const L = dotLayout(rec(), M, w, h, false, false, theme);
      const labs = draw(M, L).filter((d) => d.y < L.gy && (isHr(d.s) || hr.includes(d.s))).map((d) => d.s);
      eq(labs.length, 3, `brackets, HR1/2/3_replicate_A at ${w} × ${h}: a name over each (${labs.join(', ')})`);
      eq(new Set(labs).size, 3, `brackets, HR1/2/3_replicate_A at ${w} × ${h}: told apart (${labs.join(', ')})`);
      ok(keeps(labs), `brackets, HR1/2/3_replicate_A at ${w} × ${h}: each keeps its number (${labs.join(', ')})`);
      cutSeen += labs.filter((t) => t.includes('…')).length;
    }
    ok(cutSeen >= 9, `brackets, HR1/2/3_replicate_A: cut at most sizes (${cutSeen} cut names)`);
    for (const [w, mini] of [[390, true], [390, false], [300, false]]) {
      const M = dotMatrix(dm(hr, ['GENE_A', 'GENE_B']));
      const L = dotLayout(rec(), M, w, 400, mini, true, theme);
      const labs = draw(M, L).filter((d) => isHr(d.s)).map((d) => d.s);
      eq(labs.length, 3, `${mini ? 'mini' : 'full'} at ${w}, HR1/2/3_replicate_A across: 3 cut labels (${labs.join(', ')})`);
      eq(new Set(labs).size, 3, `${mini ? 'mini' : 'full'} at ${w}, HR1/2/3_replicate_A across: told apart (${labs.join(', ')})`);
      ok(keeps(labs), `${mini ? 'mini' : 'full'} at ${w}, HR1/2/3_replicate_A across: each keeps its number`);
    }
  }
  // genes across, full: the gene blocks' group names over their brackets: long names over narrow blocks at -45°,
  // up-right from the block's center, above the bracket and on the canvas, told apart; short names level, each within
  // its bracket (neighbours never overlap)
  {
    const genes = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6'];
    const bands = [
      { label: gam[0], start: 0, end: 1 },
      { label: gam[1], start: 1, end: 3 },
      { label: gam[2], start: 3, end: 6 },
    ];
    const M = dotMatrix(dm(gam, genes, bands));
    const L = dotLayout(rec(), M, 400, 300, false, false, theme);
    const out = draw(M, L).filter((d) => gam.some((g) => d.s !== g && (d.s.startsWith(g.slice(0, 1)) && d.s.includes('…'))) && d.y < L.gy);
    ok(L.bandRot, 'brackets, long names over 1–3 genes: at -45°');
    eq(out.length, 3, `brackets: a name over each (${out.map((d) => d.s).join(', ')})`);
    eq(new Set(out.map((d) => d.s)).size, 3, 'brackets: the names told apart');
    const bracketY = L.gy - 6;
    ok(out.every((d) => Math.abs(d.rot + Math.PI / 4) < 1e-9 && d.align === 'left' && d.y < bracketY), 'brackets: each up-right from above its bracket');
    ok(out.every((d) => d.y - d.w * Math.SQRT1_2 >= 0), `brackets: each on the canvas (top at ${Math.min(...out.map((d) => d.y - d.w * Math.SQRT1_2)).toFixed(1)} px)`);
    ok(out.every((d) => d.x + d.w * Math.SQRT1_2 <= L.cw), 'brackets: the last runs no further than the figure');
    const xs = out.map((d) => d.x);
    ok(xs.every((x, k) => k === 0 || x - xs[k - 1] >= L.px), 'brackets: neighbours a cell apart (parallel, never crossing)');
    ok(L.colLabH > 0 && L.gy >= Math.ceil(Math.max(...out.map((d) => d.w)) * Math.SQRT1_2), 'brackets: the band above the grid as high as they rise');
    // short names: level, whole, each within its bracket
    const shortB = [
      { label: 'early', start: 0, end: 2 },
      { label: 'mid', start: 2, end: 4 },
      { label: 'late', start: 4, end: 6 },
    ];
    const M2 = dotMatrix(dm(['early', 'mid', 'late'], genes, shortB));
    const L2 = dotLayout(rec(), M2, 400, 300, false, false, theme);
    const lv = draw(M2, L2).filter((d) => d.y < L2.gy && ['early', 'mid', 'late'].includes(d.s));
    ok(!L2.bandRot && lv.length === 3 && lv.every((d) => !d.rot), 'brackets, short names: level and whole');
    ok(lv.every((d, k) => d.w <= (shortB[k].end - shortB[k].start) * L2.px - 6), 'brackets, short names: each within its bracket');
    // level names a bracket would cut under 6 characters: -45° (the overlap D5 showed: names wider than their block)
    const mid = [
      { label: 'stage_alpha', start: 0, end: 2 },
      { label: 'stage_beta', start: 2, end: 4 },
      { label: 'stage_gamma', start: 4, end: 6 },
    ];
    const L3 = dotLayout(rec(), dotMatrix(dm(['a', 'b', 'c'], genes, mid)), 400, 300, false, false, theme);
    const d3 = draw(dotMatrix(dm(['a', 'b', 'c'], genes, mid)), L3).filter((d) => d.y < L3.gy && d.s.startsWith('st'));
    ok(L3.bandRot || d3.every((d, k) => d.w <= (mid[k].end - mid[k].start) * L3.px - 6), `brackets, names wider than 2 cells: never wider than their bracket when level (${d3.map((d) => d.s).join(', ')})`);
  }
  section('group labels told apart; the brackets\' names clear; the overhang capped');
}

console.log(`dot rows: ${n} checks passed`);
process.exit(0);
