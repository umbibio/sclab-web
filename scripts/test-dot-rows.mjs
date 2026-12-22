// The DE dot plot's "Rows" control with the mock backend, rendered to HTML (SSR) between store calls:
//   1. the rules: All, Compared (tested groups and the reference), a custom list; the button and caption strings;
//   2. the popover's list: the segments, every group with its cells, "tested" / "reference";
//   3. the plot: default All, "Choose at least one group", the mini caption and its Open;
//   4. persistence: saved in the dataset (result.dot_rows), back after the dataset's results are read anew;
//   5. labels thinned in the mini plot.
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
const { dotLayout, dotMatrix, labelsHidden, rowLabelShown, DotPlot, DotRowsList, DotRowsMenu } = U;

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
  const history = historyBefore();
  results.setRows(key, column, { mode: 'compared' });
  eq(button(), `Rows: Compared · ${tested}`, 'button: compared');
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

console.log(`dot rows: ${n} checks passed`);
process.exit(0);
