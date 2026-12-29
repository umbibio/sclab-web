// Range filters on embedding coordinates (docs/contracts/range-filters.md) over the mock backend, in node: Vite bundles
// the stores and the components as a server (SSR) build; the flows run through the stores the plot and the panels call,
// and the components render to HTML with them. No DOM, no Python. Checks:
//   1. a 2D box on an embedding → two range filters (obsm:<key>:0 / :1, between), ends rounded to 3 significant figures
//      of the axis span; the cells as an independent count; sclab's filters (selection.count) the same; as code; the chip text;
//   2. an axis-margin drag → one range filter; Ctrl/⌘ narrows (meets a range on the same coordinate, adds another
//      coordinate's), with nothing selected it does nothing; a plain drag replaces the drawn parts (not the obs cards);
//   3. Shift / Alt after ranges: they become one box part, so the union is a cell mask ("union of selections");
//   4. the Select tab: the card "UMAP 1" (raw key in the tooltip only), the range slider, number inputs, "keeps N", Reset
//      once moved and back to the drag's ends, the out-of-range field error, "Remove filter";
//   5. Add filter: the "Embeddings" group after the cell columns, one entry per dimension, the same range control as a
//      number column, "added" once used; searching by label or key;
//   6. Keep selected through sclab's dry run and the job: the filters go as given, History's text "UMAP 1 2.1–5.4";
//   7. the Keep / Drop slot: embedding dims as ranges (label "UMAP 1", raw key in the tooltip, slider and fields), the out-of-range
//      field error;
//   9. an axis-margin drag on a 2D plot of obs columns: a range on that column (Ctrl narrows, Shift adds, Alt removes),
//      on a log axis the ends taken back to values; a gene on an axis is a mask; an embedding band is unchanged.
//   8. a missing embedding: the slot's values read-only with "Needs UMAP · run it first" in place of sclab's reason (the
//      Run reason), the Select card dimmed with "X_umap is gone · rerun UMAP or remove this filter" and not counted; back
//      when the embedding is back.
//
//   node scripts/test-embed-range-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'embed-range-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/embed-range-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, addEventListener() {}, removeEventListener() {}, querySelector: () => null };

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, plotData, selection, selectRun, fieldErrors, dataset, runtime, steps, toasts, ui, openPending, MOCK_SUMMARY, historyRows } = U;
const { SelectPanel, FilterCardView, AddFilter, KeepDropFilters, SelectionChip } = U;
const { andMask, bandRange, countMask, inBox, inRange, toFilterParams, modeOf, maskReason, summaryOf } = U;
const { columnLabel, embedColumn, needsEmbedding, embeddingGone, outOfRange, typedError, controlOf, embeddingReason, filterLine } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const has = (h, s, what) => {
  n++;
  if (!h.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${h.slice(0, 5000)}`);
};
const hasnt = (h, s, what) => {
  n++;
  if (h.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const text = (h) =>
  h
    .replace(/<!--[^>]*-->/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
const html = (C, props = {}) => render(C, { props }).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');
const section = (s) => console.log(`ok ${s}`);

await runtime.boot();
const call = (m, p = {}) => runtime.backend.call(m, p);
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const N = dataset.summary.n_obs;
const C0 = embedColumn('X_umap', 0);
const C1 = embedColumn('X_umap', 1);

const umap = await call('plot.coords', { data_key: 'X_umap', x: 0, y: 1 });
const ext = { x: umap.x_range, y: umap.y_range };
const [x0, x1] = ext.x;
const [y0, y1] = ext.y;
const dp = Math.max(0, 2 - Math.floor(Math.log10(x1 - x0)));
const r = (v) => +v.toFixed(dp);
const countRanges = (a, b, c, d) => {
  let k = 0;
  for (let i = 0; i < N; i++) if ((a == null || (umap.x[i] >= a && umap.x[i] <= b)) && (c == null || (umap.y[i] >= c && umap.y[i] <= d))) k++;
  return k;
};
// the store's own effect (values of the cards' columns) doesn't run in an SSR build: ask for them as it would
const ready = (...cols) => {
  selection.fetch(plotData.dataId(), cols.filter((c) => !selection.gone(c)));
  return until(() => cols.every((c) => !!selection.dataOf(c)), `values of ${cols}`);
};

// ---------- 1. a box → two range filters ----------
const bx = [x0 + 0.2 * (x1 - x0), x0 + 0.6 * (x1 - x0)];
const by = [y0 + 0.1 * (y1 - y0), y0 + 0.7 * (y1 - y0)];
const boxCells = inBox(umap.x, umap.y, bx[0], bx[1], by[0], by[1]);
let a = selection.applyRanges('X_umap', [0, 1], { x: bx, y: by }, ext, boxCells, 'set');
eq([a.op, a.before], ['set', 0], 'applied as a plain drag');
eq(selection.live.cards.map((c) => [c.column, c.t, c.lo, c.hi]), [[C0, 't_num_', r(bx[0]), r(bx[1])], [C1, 't_num_', r(by[0]), r(by[1])]].map(([c, , lo, hi]) => [c, 'num', lo, hi]), 'two cards, ends rounded to 3 significant figures of the span');
eq(selection.live.shapes, [], 'no shape part: ranges, not a box');
await ready(C0, C1);
const want1 = countRanges(r(bx[0]), r(bx[1]), r(by[0]), r(by[1]));
eq(selection.current.count, want1, `the box's cells = an independent count (${want1})`);
eq([modeOf(selection.current), maskReason(selection.current)], ['code', ''], 'as code');
const fp = toFilterParams(selection.current);
eq([fp.filters, fp.shape], [{ [C0]: { between: [r(bx[0]), r(bx[1])] }, [C1]: { between: [r(by[0]), r(by[1])] } }, null], 'sclab filters: between on obsm:X_umap:0 and :1');
eq((await call('selection.count', { filters: fp.filters })).selected, want1, "sclab's selection.count (the mock's) counts the same cells");
const fmt = (v) => v.toFixed(dp).replace(/^-/, '−');
eq(selection.current.filters.map((f) => f.text), [`UMAP 1 ${fmt(r(bx[0]))}–${fmt(r(bx[1]))}`, `UMAP 2 ${fmt(r(by[0]))}–${fmt(r(by[1]))}`], 'the cards\' texts: UMAP 1, UMAP 2, counting from 1');
eq(summaryOf(selection.current), `UMAP 1 ${fmt(r(bx[0]))}–${fmt(r(bx[1]))} + 1 filter`, 'the chip');
// a box with no cells in it clears the selection
a = selection.applyRanges('X_umap', [0, 1], { x: [x1 + 5, x1 + 6], y: [y1 + 5, y1 + 6] }, ext, new Uint8Array(N), 'set');
eq([a.after, selection.live], [0, null], 'a box over no cells: no selection');
section('1 · a box is two range filters');

// ---------- 2. an axis-margin drag: one range ----------
selection.clear();
a = selection.applyRanges('X_umap', [0, 1], { x: bx, y: null }, ext, inRange(umap.x, bx[0], bx[1]), 'set');
eq(selection.live.cards.map((c) => c.column), [C0], 'an axis drag: one card');
await ready(C0);
eq(selection.current.count, countRanges(r(bx[0]), r(bx[1])), 'its cells');
eq(Object.keys(toFilterParams(selection.current).filters), [C0], 'one filter');
// Ctrl: a range on the other coordinate joins (AND)
a = selection.applyRanges('X_umap', [0, 1], { x: null, y: by }, ext, inRange(umap.y, by[0], by[1]), 'and');
eq([a.op, a.before, selection.live.cards.map((c) => c.column)], ['and', countRanges(r(bx[0]), r(bx[1])), [C0, C1]], 'Ctrl: the other coordinate joins the filters');
await ready(C0, C1);
eq(selection.current.count, want1, 'both ranges AND');
// Ctrl on the same coordinate: meets (the narrower ends)
const nx = [r(bx[0] + 0.3 * (bx[1] - bx[0])), r(bx[1] + 0.5 * (x1 - bx[1]))];
selection.applyRanges('X_umap', [0, 1], { x: nx, y: null }, ext, inRange(umap.x, nx[0], nx[1]), 'and');
const c0 = selection.live.cards.find((c) => c.column === C0);
eq([c0.lo, c0.hi], [nx[0], r(bx[1])], 'Ctrl on the same coordinate: the ranges meet');
// plain: replaces the drawn ranges, keeps the obs cards
selection.addFilter('leiden');
selection.applyRanges('X_umap', [0, 1], { x: null, y: by }, ext, inRange(umap.y, by[0], by[1]), 'set');
eq(selection.live.cards.map((c) => c.column), ['leiden', C1], 'a plain drag replaces the drawn ranges and keeps the obs cards');
selection.clear();
eq(selection.applyRanges('X_umap', [0, 1], { x: bx, y: null }, ext, inRange(umap.x, bx[0], bx[1]), 'and'), null, 'Ctrl with nothing selected: nothing');
section('2 · an axis drag is one range filter');

// ---------- 3. Shift / Alt: a box part, so a cell mask ----------
selection.applyRanges('X_umap', [0, 1], { x: bx, y: by }, ext, boxCells, 'set');
await ready(C0, C1);
const rb = selection.rangeBox('X_umap', [0, 1], ext);
eq(rb, { x: [r(bx[0]), r(bx[1])], y: [r(by[0]), r(by[1])] }, 'the ranges as the box they make');
const part = { op: 'set', shape: { type: 'box', basis: 'X_umap', dims: [0, 1], x: rb.x, y: rb.y }, on: 'UMAP', exact: true };
ok(selection.foldRanges('X_umap', [0, 1], part, inBox(umap.x, umap.y, rb.x[0], rb.x[1], rb.y[0], rb.y[1])), 'folded');
eq([selection.live.cards.length, selection.live.shapes.length], [0, 1], 'the ranges became one box part');
const nb = { ...part.shape, x: [x0, r(bx[0])], y: [y0, y1] };
selection.apply({ op: 'add', shape: nb, on: 'UMAP', exact: true }, inBox(umap.x, umap.y, nb.x[0], nb.x[1], nb.y[0], nb.y[1]));
eq([modeOf(selection.current), maskReason(selection.current)], ['mask', 'union of selections'], 'Shift: recorded as a cell mask · union of selections');
eq(html(SelectionChip).includes('Mask only'), true, 'the chip tags it');
selection.clear();
// Alt on a selection of ranges
selection.applyRanges('X_umap', [0, 1], { x: bx, y: by }, ext, boxCells, 'set');
await ready(C0, C1);
selection.foldRanges('X_umap', [0, 1], part, boxCells);
selection.apply({ op: 'sub', shape: nb, on: 'UMAP', exact: true }, inBox(umap.x, umap.y, nb.x[0], nb.x[1], nb.y[0], nb.y[1]));
eq(maskReason(selection.current), 'subtraction', 'Alt: subtraction');
selection.clear();
// a card with no bounds (just added, or restored switched off on Resume) is no range: Shift and Alt don't fold it
selection.addFilter(C0);
eq(selection.rangeBox('X_umap', [0, 1], ext), null, 'a card with no bounds: no box');
selection.clear();
section('3 · Shift and Alt need a mask');

// ---------- 4. the Select tab's card ----------
selection.applyRanges('X_umap', [0, 1], { x: bx, y: by }, ext, boxCells, 'set');
await ready(C0, C1);
let h = html(SelectPanel);
has(h, `aria-label="UMAP 1"`, 'card 1 by its label');
has(h, `aria-label="UMAP 2"`, 'card 2');
has(h, `title="${C0}"`, 'the raw key in the tooltip');
hasnt(text(h), 'obsm:', 'the raw key is nowhere else');
has(text(h), `UMAP 1 ${fmt(r(bx[0]))}–${fmt(r(bx[1]))}`.replace('UMAP 1 ', '') , 'the range as the card\'s summary');
has(h, `name="select-min-${C0}"`, 'number input: min');
has(h, `name="select-max-${C0}"`, 'number input: max');
has(h, `aria-label="Minimum UMAP 1"`, 'its label');
has(text(h), `keeps ${selection.dataOf(C0) && (() => { let k = 0; const v = selection.dataOf(C0).values; for (let i = 0; i < v.length; i++) if (v[i] >= r(bx[0]) && v[i] <= r(bx[1])) k++; return k.toLocaleString('en-US'); })()}`, 'the count: keeps N');
hasnt(h, '>Reset<', 'no Reset before an edit');
has(text(h), 'All filters must match', 'two cards: all must match');
selection.setBound(C0, 'hi', r(bx[1]) - 1);
h = html(SelectPanel);
has(h, '>Reset<', 'Reset once moved');
selection.resetBound(C0);
const rc = selection.live.cards.find((c) => c.column === C0);
eq([rc.lo, rc.hi, selection.edited(rc)], [r(bx[0]), r(bx[1]), false], 'Reset: back to the drag\'s ends');
// out of range: a field error, nothing applied
const msg = outOfRange('UMAP 1', Math.min(...[x0, x1]), x1, 1) && selection.typeBound(C0, 'hi', x1 + 100);
eq(msg, `UMAP 1 runs from ${fmt(r(x0)).replace(/^(−?)/, '$1')} to ${fmt(r(x1))}`, 'out of range: "UMAP 1 runs from … to …"');
eq(selection.live.cards.find((c) => c.column === C0).hi, r(bx[1]), 'not applied');
h = html(SelectPanel);
has(h, `UMAP 1 runs from`, 'the field error shows under the fields');
has(h, 'aria-invalid="true"', 'the field is marked invalid');
eq(selection.typeBound(C0, 'hi', r(bx[1]) - 0.5), '', 'a value within the axis applies');
eq(fieldErrors.get(`select:${C0}`), '', 'and clears the error');
section('4 · the Select tab\'s range cards');

// ---------- 5. Add filter ----------
selection.clear();
h = html(AddFilter, { onclose() {} });
const ht = text(h);
const obsLast = MOCK_SUMMARY.obs.map((o) => o.name).sort((p, q) => p.toLowerCase().localeCompare(q.toLowerCase())).at(-1);
ok(ht.indexOf('Embeddings') > ht.lastIndexOf(obsLast), '"Embeddings" comes after the cell columns');
has(h, 'aria-label="UMAP 1, number', 'an entry per dimension: UMAP 1');
has(h, 'aria-label="UMAP 2, number', 'UMAP 2');
has(h, 'aria-label="PC 1, number', 'PC 1');
has(h, 'aria-label="PC 30, number', 'PC 30 (every dimension)');
hasnt(h, 'aria-label="UMAP 3', 'only the dimensions there are');
hasnt(h, 'aria-label="PC 31', 'PC 31: no such dimension');
has(h, `title="obsm:X_pca:0"`, 'the raw key in the entry\'s tooltip');
hasnt(h, 'is one of', 'no "is one of"');
eq(selection.embeddingColumns.length, 32, 'embeddingColumns: 30 PCs and 2 UMAP');
selection.addFilter(C1);
eq(selection.live.cards.map((c) => [c.column, c.t, c.lo, c.hi]), [[C1, 'num', null, null]], 'added as a number card, nothing narrowed');
await ready(C1);
h = html(SelectPanel);
has(h, `name="select-min-${C1}"`, 'the same range control as a number column');
hasnt(h, 'ticked', 'no values to tick');
has(text(h), 'All values', 'inactive until moved');
has(html(AddFilter, { onclose() {} }), 'added', 'an entry already used: "added"');
selection.removeFilter(C1);
selection.clear();
section('5 · Add filter: Embeddings');

// ---------- 6. Keep selected: sclab's dry run, the job, History ----------
selection.applyRanges('X_umap', [0, 1], { x: bx, y: null }, ext, inRange(umap.x, bx[0], bx[1]), 'set');
await ready(C0);
const want6 = selection.current.count;
await selectRun.openAsk('keep');
ok(selectRun.ask, 'the dry run answered');
eq([selectRun.ask.selected, selectRun.ask.params], [want6, { filters: { [C0]: { between: [r(bx[0]), r(bx[1])] } } }], 'the dialog: the count, the filters as given');
ok(await selectRun.confirm(), 'Keep ran');
eq(dataset.summary.n_obs, want6, 'the cells kept');
const hist = dataset.summary.history.at(-1);
eq([hist.step, hist.params.filters, hist.params.n], ['filter_rows', { [C0]: { between: [r(bx[0]), r(bx[1])] } }, want6], 'History carries the filters');
const row = historyRows({ entries: dataset.summary.history, attempts: steps.attempts, load: null, label: (s, slot, sl) => steps.historyLabel(s, slot, sl), duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null }).at(-1);
eq(row.params, `keep · ${want6.toLocaleString("en-US")}\u00a0cells · UMAP 1 ${fmt(r(bx[0]))}–${fmt(r(bx[1]))}`, "History's row text: UMAP 1 2.1–5.4");
section('6 · Keep selected through sclab');

// ---------- 7. the Keep / Drop slot ----------
const TOML = `sclab_workflow = 1
name = "Embedding ranges"

[[steps]]
step = "filter_rows"
id = "box"
label = "Keep a box"
defaults = { filters = { "obsm:X_umap:0" = { between = [-1.0, 1.0] }, "obsm:X_umap:1" = { ge = 0.0 } } }
`;
const res = await steps.setWorkflow({ toml: TOML });
eq(res.warnings, [], 'the workflow with embedding ranges imports');
const key = steps.slotted.find((i) => i.slot === 'box').key;
await until(() => steps.panels[key]?.columns?.length === 2, 'the slot panel');
let P = steps.panels[key];
const um = await call('plot.coords', { data_key: 'X_umap', x: 0, y: 1 });
eq(P.columns.map((c) => [c.column, c.op, c.value, c.default, c.min, c.max]), [[C0, 'between', [-1, 1], [-1, 1], um.x_range[0], um.x_range[1]], [C1, 'ge', 0, 0, um.y_range[0], um.y_range[1]]], 'panel_state columns: {column, op, value, default, min, max}');
eq(P.columns.map(controlOf), ['range', 'bound'], 'rendered as ranges: two handles for between, one for ge');
h = html(KeepDropFilters, { name: key, panel: P });
has(h, '>UMAP 1<', 'the label row: UMAP 1');
has(h, '>UMAP 2<', 'UMAP 2');
has(h, `title="${C0}"`, 'the raw key in the tooltip');
hasnt(text(h), 'obsm:', 'the raw key is nowhere else');
has(text(h), 'between', 'muted test: between');
has(text(h), 'at least', 'muted test: at least');
has(h, 'aria-label="Minimum UMAP 1"', 'range: number inputs');
has(h, 'aria-label="UMAP 2 at least"', 'one handle and one input');
eq(typedError(P.columns[0], um.x_range[1] + 50), outOfRange('UMAP 1', um.x_range[0], um.x_range[1]), 'out of range: the field error');
eq(typedError(P.columns[0], 0), '', 'within the axis: none');
fieldErrors.set(`kd:${key}:${C0}`, typedError(P.columns[0], um.x_range[1] + 50));
h = html(KeepDropFilters, { name: key, panel: P });
has(text(h), 'UMAP 1 runs from', 'the error shows under the fields');
fieldErrors.set(`kd:${key}:${C0}`, '');
eq(filterLine(C0, { between: [-1, 1] }), 'UMAP 1 −1–1', "the slot's line");
section('7 · the Keep / Drop slot');

// ---------- 8. a missing embedding ----------
const obsmNow = MOCK_SUMMARY.obsm;
const noUmap = obsmNow.filter((o) => o.key !== 'X_umap');
const setObsm = (list) => {
  MOCK_SUMMARY.obsm = list;
  dataset.summary = { ...dataset.summary, obsm: list };
};
setObsm(noUmap);
await steps.refreshPanel(key);
P = steps.panels[key];
eq(P.columns.map((c) => [c.column, c.min, c.max]), [[C0, null, null], [C1, null, null]], 'min and max are null while the embedding is missing');
ok(P.reason && /Embedding 'X_umap' not found/.test(P.reason), "sclab's reason is there");
eq(embeddingReason(P), 'Needs UMAP · run it first', 'replaced by "Needs UMAP · run it first"');
eq(steps.reasons(key).blocked, 'Needs UMAP · run it first', 'the reason that blocks Run');
eq([steps.canRun(key), await steps.run(key)], [false, false], 'Run is disabled');
h = html(KeepDropFilters, { name: key, panel: P });
has(text(h), 'Needs UMAP · run it first', 'the muted line in the slot');
has(text(h), '−1.0–1.0', 'the values read-only');
hasnt(h, 'type="number"', 'no controls to edit');
hasnt(text(h), 'not found', "sclab's text is not shown");
// the Select card: dimmed, kept, not counted
selection.clear();
// (the Keep above changed the cells: the positions again)
const bx8 = [um.x_range[0] + 0.2 * (um.x_range[1] - um.x_range[0]), um.x_range[0] + 0.6 * (um.x_range[1] - um.x_range[0])];
ok(selection.applyRanges('X_umap', [0, 1], { x: bx8, y: null }, { x: um.x_range, y: um.y_range }, inRange(um.x, bx8[0], bx8[1]), 'set'), 'a range on the embedding');
selection.addFilter('leiden');
ok(selection.gone(C0), 'the card\'s embedding is gone');
h = html(SelectPanel);
has(text(h), 'X_umap is gone · rerun UMAP or remove this filter', 'the dimmed card says what to do');
has(h, 'class="card ghost"', 'dimmed');
has(h, 'aria-label="Remove filter UMAP 1"', 'it can be removed');
eq(selection.current, null, 'a gone embedding card does not narrow the selection');
// the embedding is back: the slot and the card work again
setObsm(obsmNow);
await steps.refreshPanel(key);
P = steps.panels[key];
eq([P.columns[0].min, embeddingReason(P)], [um.x_range[0], null], 'the embedding is back: ranges again');
ok(!selection.gone(C0), 'and the card counts again');
selection.clear();
section('8 · a missing embedding');

// ---------- 9. an axis-margin drag on a plot of obs columns (or a gene) ----------
selection.clear();
const MX = 'total_counts';
const MY = 'n_genes';
const meta = await call('plot.coords', { data_key: 'metadata', x: MX, y: MY });
ok(meta.x_range && meta.y_range, 'the metadata plot has ranges');
const mx = meta.x_range;
const q = (f) => mx[0] + f * (mx[1] - mx[0]);
const count = (v, lo, hi) => {
  let k = 0;
  for (let i = 0; i < N; i++) if (v[i] >= lo && v[i] <= hi) k++;
  return k;
};
const raw = { x: meta.x, y: meta.y };
// what CellPlot's onBand does for a plot of obs columns
const band = (axis, lo, hi, op, scale = 'linear') => {
  const b = bandRange({ column: axis === 'x' ? MX : MY, name: axis === 'x' ? MX : MY, scale, lo, hi, raw: axis === 'x' ? raw.x : raw.y });
  return { b, a: selection.apply({ op, shape: b.shape, on: `${MX} × ${MY}`, exact: true }, b.cells) };
};
let r9 = band('x', q(0.2), q(0.6), 'set');
const want9 = count(meta.x, q(0.2), q(0.6));
ok(want9 > 0, 'cells in the band');
eq([r9.a.op, r9.a.after, selection.current.count], ['set', want9, want9], 'a band on the x axis selects the cells in range');
eq(selection.live.shapes.map((s) => [s.shape.type, s.shape.column, s.shape.lo, s.shape.hi]), [['range', MX, q(0.2), q(0.6)]], 'recorded as a range on the obs column');
eq([modeOf(selection.current), maskReason(selection.current)], ['code', ''], 'as code (sclab between on the column)');
eq(toFilterParams(selection.current).filters, { [MX]: { between: [q(0.2), q(0.6)] } }, 'sclab filter: between on the column');
// Ctrl narrows: the cells in both
r9 = band('x', q(0.4), q(0.9), 'and');
eq(selection.current.count, count(meta.x, q(0.4), q(0.6)), 'Ctrl: the overlap of the two ranges');
// a band on the other axis, Ctrl: both columns
r9 = band('y', meta.y_range[0], meta.y_range[0] + 0.5 * (meta.y_range[1] - meta.y_range[0]), 'and');
let both = 0;
for (let i = 0; i < N; i++) if (meta.x[i] >= q(0.4) && meta.x[i] <= q(0.6) && meta.y[i] >= meta.y_range[0] && meta.y[i] <= meta.y_range[0] + 0.5 * (meta.y_range[1] - meta.y_range[0])) both++;
eq(selection.current.count, both, 'Ctrl on the y axis: both ranges');
// Shift adds
selection.clear();
band('x', q(0.1), q(0.3), 'set');
r9 = band('x', q(0.6), q(0.8), 'add');
eq(selection.current.count, count(meta.x, q(0.1), q(0.3)) + count(meta.x, q(0.6), q(0.8)), 'Shift: the union');
eq(selection.live.shapes.length, 2, 'two parts');
// Alt removes
r9 = band('x', q(0.2), q(0.7), 'sub');
const keep = [];
for (let i = 0; i < N; i++) {
  const v = meta.x[i];
  const inn = (v >= q(0.1) && v <= q(0.3)) || (v >= q(0.6) && v <= q(0.8));
  if (inn && !(v >= q(0.2) && v <= q(0.7))) keep.push(i);
}
eq(selection.current.count, keep.length, 'Alt: the band taken away');
// Alt with nothing selected does nothing
selection.clear();
eq(band('x', q(0.2), q(0.7), 'sub').a, null, 'Alt with nothing selected: nothing');
eq(band('x', q(0.2), q(0.7), 'and').a, null, 'Ctrl with nothing selected: nothing');
// a log axis: the ends are log10 units, the range goes back to values
selection.clear();
const pos = [...raw.x].filter((v) => v > 0);
const lmin = Math.log10(Math.min(...pos));
const lmax = Math.log10(Math.max(...pos));
const l0 = lmin + 0.3 * (lmax - lmin);
const l1 = lmin + 0.7 * (lmax - lmin);
r9 = band('x', l1, l0, 'set', 'log');
eq([r9.b.shape.lo, r9.b.shape.hi], [Math.pow(10, l0), Math.pow(10, l1)], 'log axis: ends back in values (either drag direction)');
eq(selection.current.count, count(meta.x, Math.pow(10, l0), Math.pow(10, l1)), 'log axis: the cells in the values range');
eq(toFilterParams(selection.current).filters, { [MX]: { between: [Math.pow(10, l0), Math.pow(10, l1)] } }, 'log axis: sclab between in values');
ok(/total_counts .*–/.test(r9.b.shape.text), `the text names the column: ${r9.b.shape.text}`);
// a gene on an axis: a mask (no column)
selection.clear();
const g = bandRange({ column: null, name: 'CD3E', scale: 'linear', lo: q(0.2), hi: q(0.6), raw: raw.x });
eq([g.shape.column, countMask(g.cells)], [null, want9], 'a gene band: no column, its cells');
a = selection.apply({ op: 'set', shape: g.shape, on: 'CD3E vs total_counts', exact: false, why: 'gene on an axis' }, g.cells);
eq([modeOf(selection.current), maskReason(selection.current)], ['mask', 'gene on an axis'], 'a gene band is recorded as a mask');
// an embedding band is unchanged: range filters on its coordinates
selection.clear();
ok(selection.applyRanges('X_umap', [0, 1], { x: bx8, y: null }, { x: um.x_range, y: um.y_range }, inRange(um.x, bx8[0], bx8[1]), 'set'), 'an embedding band');
eq(selection.live.cards.map((c) => c.column), [C0], 'embedding band: still a range card on the coordinate');
eq(selection.live.shapes, [], 'embedding band: no shape');
selection.clear();
section('9 · axis bands on obs columns and genes');

console.log(`ok · ${n} checks`);
process.exit(0);
