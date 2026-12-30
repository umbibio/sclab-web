// The Select tab's label categories and Invert (HANDOFF "Select tab: label categories and Invert"): the pure checks of the
// category rows (plot/select's "Not" forms, state/labelCats, the "I" key), then both flows through the state objects the
// components use, against the mock backend (Vite bundles them with the Svelte plugin; select-state's entry). No DOM, no
// Python. Synthetic data only.
//
//   node scripts/test-invert-labels.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { addCat, CAT_TEXT, checkCats, countsLine, firstCats, focusAfterRemove, MAX_CATS } from '../src/lib/state/labelCats.ts';
import { categoryNames, columnEntryText } from '../src/lib/state/columns.ts';
import { notForm, notText } from '../src/lib/plot/select.ts';
import { isInvertKey } from '../src/lib/util/keys.ts';
import { KEYS, SHORTCUT_GROUPS, withKeys } from '../src/lib/util/shortcuts.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const eq = (got, want, what) => {
  assert.deepEqual(got, want, what);
  n++;
};
const NB = '\u00a0';

// ---------- the category rows ----------
const rows = (...names) => names.map((name, i) => ({ id: i + 1, name, blurred: false }));
eq(firstCats(), rows(''), 'one empty row');
eq(addCat(rows('a', 'b'), 1).rows.map((r) => r.name), ['a', '', 'b'], 'Enter: the next row, after this one');
eq(addCat(rows('a', 'b')).rows.map((r) => r.id), [1, 2, 3], 'Add category: at the end');
const full = rows(...Array.from({ length: MAX_CATS }, (_, i) => `c${i}`));
eq([addCat(full).id, addCat(full).rows.length, CAT_TEXT.max], [0, 50, '50 categories at most'], 'at most 50');
let c = checkCats(rows(''), null, null, false);
eq([c.ok, c.noneShown, c.errs, c.apply, c.other], [false, false, {}, null, null], 'just opened: nothing shows');
eq(checkCats([], null, null, false).noneShown, true, 'no row: "Add a category first"');
eq(checkCats([{ id: 1, name: ' ', blurred: true }], null, null, false).noneShown, true, 'left empty: the same');
c = checkCats(rows('B', 'T ', ''), null, null, false);
eq([c.cats.map((x) => x.name), c.apply, c.other, c.ok, c.errs], [['B', 'T'], 'T', null, false, {}], 'names trimmed; the last one added; Missing; the empty row waits for Apply');
eq(checkCats(rows('B', 'T', ''), null, null, true).errs, { 3: 'Name the category or remove the row' }, 'Apply: the empty row');
const dup = rows('B cell', ' b CELL ');
eq(checkCats(dup, null, null, false).errs, {}, 'a repeat waits for blur or Apply');
eq(checkCats([dup[0], { ...dup[1], blurred: true }], null, null, false).errs, { 2: 'Already in the list' }, 'on blur, ignoring case and spaces');
eq([checkCats(dup, null, null, true).errs, checkCats(dup, null, null, true).ok], [{ 2: 'Already in the list' }, false], 'on Apply');
// "the last one added" is by when it was added, not by place
const mid = addCat(rows('a', 'b'), 1);
mid.rows[1].name = 'mid';
eq([checkCats(mid.rows, null, null, false).apply, checkCats(mid.rows, null, 1, false).apply], ['mid', 'a'], 'the default, then the chosen one');
c = checkCats(rows('a', 'b'), 2, null, false);
eq([c.other, c.apply, c.warn, c.ok], ['b', 'b', 'Other cells and the selection get the same category', true], 'a warning, Apply stays on');
eq(checkCats(rows('a'), 7, 9, false).other, null, 'a removed row: the defaults again');
eq(countsLine(12034, 18518, 'B', null), `12,034${NB}cells get B · the other 6,484 get missing`, 'the line of counts');
eq(countsLine(1, 3, 'B', 'T'), `1${NB}cell gets B · the other 2 get T`, 'one cell');

// ---------- History names the categories ----------
eq(categoryNames(['T', 'B', 'NK']), 'T, B, NK', 'in the recorded order');
eq(categoryNames(Array.from({ length: 17 }, (_, i) => `c${i}`)), 'c0, c1, c2, c3, c4 +12', 'at most 5 names');
eq(categoryNames(['a'.repeat(40), 'b'.repeat(40), 'c']), `${'a'.repeat(40)} +2`, 'cut by length');
eq(categoryNames(['a'.repeat(80)]), 'a'.repeat(80), 'the first name shows');
eq(columnEntryText('add_column', { axis: 'obs', column: 'ct', dtype: 'category', value: 'B', categories: ['T', 'B'], ordered: false }), 'obs · ct · categorical · T, B · value=B', 'the row');
eq(columnEntryText('add_column', { axis: 'obs', column: 'ct', dtype: 'category', value: null, categories: { __summary__: 'list', len: 60, sha256: 'x' } }), 'obs · ct · categorical · 60\u00a0categories', 'a summarized list: its length');

// ---------- focus after removing a category row ----------
eq([focusAfterRemove(rows('a', 'b', 'c'), 2), focusAfterRemove(rows('a', 'b', 'c'), 3), focusAfterRemove(rows('a'), 1)], [3, 2, null], 'the next row, else the previous, else Add category');
const panel = readFileSync(join(root, 'src/lib/ui/select/LabelPanel.svelte'), 'utf8');
eq([panel.includes('focusAfterRemove(f?.rows'), panel.includes("querySelector<HTMLButtonElement>('.addcat')?.focus()"), panel.includes('onclick={() => void removeCat(row.id)}')], [true, true, true], 'the panel moves the focus');

// ---------- Not: the complement in sclab's filters ----------
const sel = (filters, shapes = []) => ({ key: '', total: 10, mask: new Uint8Array(10), count: 0, shapes, filters: filters.map(([column, filter]) => ({ column, filter, text: column })) });
const ends = () => ({ ext: [0, 10], nan: false });
const not = (filters, e = ends) => {
  const f = notForm(sel(filters), e);
  return 'why' in f ? f.why : f.form.filters;
};
eq(not([['leiden', { isin: ['0', '2'] }]]), { leiden: { not_in: ['0', '2'] } }, 'isin: not_in (the missing values in it)');
eq(not([['leiden', { not_in: ['0'] }]]), { leiden: { isin: ['0'] } }, 'not_in: isin');
eq(not([['leiden', { isna: true }]]), { leiden: { notna: true } }, 'isna: notna');
eq(not([['leiden', { notna: true }]]), { leiden: { isna: true } }, 'notna: isna');
eq(not([['leiden', { isin: ['0'], na: true }]]), 'inverted', 'isin with na: no one filter, a mask');
eq(not([['x', { ge: 4 }]]).x.le < 4, true, 'at least: below');
eq(not([['x', { le: 4 }]]).x.ge > 4, true, 'at most: above');
eq(not([['x', { between: [2, 5] }]]), 'inverted', 'a range in the middle');
eq(not([['x', { ge: 4 }]], () => ({ ext: [0, 10], nan: true })), 'inverted', 'missing values: no bound takes them');
eq(not([['x', { ge: 4 }]], () => null), 'inverted', 'ends not known: a mask');
eq(not([['a', { isin: ['0'] }], ['b', { isin: ['1'] }]]), 'inverted', 'two columns: a mask');
const box = { op: 'set', on: 'UMAP', exact: true, shape: { type: 'box', basis: 'X_umap', dims: [0, 1], x: [0, 1], y: [0, 1] } };
eq(notForm(sel([], [box]), ends), { why: 'inverted' }, 'a shape: a mask');
eq(notForm(sel([], [{ ...box, exact: false, why: 'log axes' }]), ends), { why: 'log axes' }, 'not reproducible before: its own reason');
const cats = { op: 'add', on: 'leiden', exact: true, shape: { type: 'cats', column: 'leiden', values: ['0'], text: 'leiden = 0' } };
eq(notText({ parts: [box, { ...box, op: 'add' }], filters: [{}] }), `Not (2${NB}shapes · 1${NB}filter)`, 'shapes and filters');
eq(notText({ parts: [cats], filters: [] }), 'Not leiden = 0', 'one part: named by its text');
eq(notText({ parts: [], filters: [{ text: 'leiden = 1' }] }), 'Not leiden = 1', 'one filter card');
eq(notText({ parts: [box], filters: [] }), 'Not box on UMAP', 'one shape');
eq(notText({ parts: [cats, { ...cats, op: 'add' }], filters: [] }), `Not (2${NB}filters)`, 'two parts: counted');
eq(notText({ parts: [{ op: 'set', on: '', exact: false, shape: { type: 'not', parts: [box], filters: [] } }, box], filters: [] }), `Not (2${NB}shapes)`, 'through an earlier Not');

// ---------- the key ----------
const plain = { closest: () => null };
const field = { closest: () => ({}) };
const key = (o = {}) => ({ key: 'i', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target: plain, ...o });
eq([isInvertKey(key()), isInvertKey(key({ key: 'I' }))], [true, true], 'I (Caps Lock too)');
eq(['ctrlKey', 'metaKey', 'shiftKey', 'altKey', 'repeat', 'isComposing', 'defaultPrevented'].filter((m) => isInvertKey(key({ [m]: true }))), [], 'no modifier, repeat or taken key');
eq(isInvertKey(key({ target: field })), false, 'not while typing');
eq(withKeys('Invert selection', 'invert', false), 'Invert selection · I', 'tooltip');
eq(SHORTCUT_GROUPS.flatMap((g) => g.rows).filter((r) => r.keys.toLowerCase() === KEYS.invert.toLowerCase()).map((r) => r.action), ['Invert selection'], 'I is no other action');
eq(readFileSync(join(root, 'docs/contracts/keyboard-shortcuts.md'), 'utf8').includes('| Invert selection | I |'), true, 'listed in the contract');

// ---------- the flows ----------
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'invert-labels-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/select-state.entry.ts'), formats: ['es'], fileName: 'state' } },
});
globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { selection, selectRun, NEW_KEY, dataset, runtime, steps, toasts, ui, openPending } = S;

const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what} · ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))}`);
};
const real = runtime.backend.call.bind(runtime.backend);
let onRun = null;
runtime.backend.call = (method, params, opts) => (method === 'step.run' && onRun?.(params)) || real(method, params, opts);

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const N = dataset.summary.n_obs;
const last = () => toasts.msgs[toasts.msgs.length - 1];
const history = () => dataset.summary.history;
const color = (column) => real('plot.color', { column });
const ready = async (column) => {
  selection.addFilter(column);
  await until(() => !!selection.dataOf(column), `values of ${column}`);
};

// ---------- Invert: off states ----------
eq(selectRun.invertReason(), 'Select cells first', 'nothing selected');
await ready('leiden');
eq([selectRun.invertReason(), selectRun.invert()], ['Select cells first', false], 'a card with nothing ticked');
selection.setAll('leiden', true);
eq([selection.current.count, selectRun.invertReason()], [N, 'Every cell is selected'], 'every cell');
steps.queueHold = 1;
eq(selectRun.invertReason(), 'Wait for the queue to finish', 'the lock line');
steps.queueHold = 0;
selection.clear();

// ---------- one filter: stays as code, Undo, a second Invert ----------
await ready('leiden');
selection.toggleValue('leiden', '0');
selection.toggleValue('leiden', '1');
const picked = selection.current.count;
const before = Array.from(selection.current.mask);
ui.viewOnly = true;
eq(selectRun.invert(), true, 'view only too');
ui.viewOnly = false;
eq([selection.current.count, Array.from(selection.current.mask).every((v, i) => v !== before[i])], [N - picked, true], 'the cells that were not selected');
eq(last().text, `Inverted · ${(N - picked).toLocaleString('en-US')}${NB}cells`, 'toast');
eq(last().act.label, 'Undo', 'with Undo');
eq([selection.live.cards.length, selection.live.shapes.length, S.summaryOf(selection.current)], [0, 1, 'Not leiden in 0, 1'], 'folded into one row');
eq([S.modeOf(selection.current), S.toFilterParams(selection.current).filters], ['code', { leiden: { not_in: ['0', '1'] } }], 'as code');
eq((await real('selection.count', S.toFilterParams(selection.current))).selected, N - picked, "the backend's count of the code");
toasts.act(last().id);
eq([selection.current.count, selection.live.cards.map((x) => x.values)], [picked, [['0', '1']]], 'Undo puts it back');
selectRun.invert();
selectRun.invert();
eq([selection.current.count, selection.live.cards.map((x) => x.values), selection.live.shapes.length], [picked, [['0', '1']], 0], 'twice: the rows are back');

// ---------- only the latest Invert is undoable ----------
const invertToasts = () => toasts.msgs.filter((m) => m.text.startsWith('Inverted'));
const tick = () => new Promise((r) => setTimeout(r, 30));
toasts.clear();
selection.clear();
await ready('leiden');
selection.toggleValue('leiden', '0');
selectRun.invert();
selection.toggleOpen('leiden'); // nothing to open: the card is folded in
await tick();
eq(invertToasts().map((m) => !!m.act), [true], 'still undoable');
selectRun.invert();
await tick();
eq([invertToasts().map((m) => !!m.act), toasts.shown.includes(invertToasts()[0].id)], [[false, true], false], 'a newer Invert: the older toast closes without its Undo');
selection.toggleOpen('leiden');
await tick();
eq(!!invertToasts()[1].act, true, 'folding a card is no change');
selection.toggleValue('leiden', '1');
await tick();
eq([!!invertToasts()[1].act, toasts.shown.includes(invertToasts()[1].id)], [false, false], 'another selection change ends the Undo');
eq(selection.live.cards[0].values, ['0', '1'], 'the later work stays');
selectRun.invert();
const stale = invertToasts().at(-1).act.run;
selection.clear();
stale(); // before the effect ran: still nothing to discard
eq(selection.current, null, 'a stale Undo does nothing');

// ---------- a shape and a filter: a mask; parts drawn after combine; × ----------
selection.clear();
await ready('leiden');
selection.toggleValue('leiden', '0');
const umap = await real('plot.coords', { data_key: 'X_umap', x: 0, y: 1 });
const half = (umap.x_range[0] + umap.x_range[1]) / 2;
const shape = { type: 'box', basis: 'X_umap', dims: [0, 1], x: [umap.x_range[0], half], y: umap.y_range };
selection.apply({ op: 'set', shape, on: 'UMAP', exact: true }, S.inBox(umap.x, umap.y, shape.x[0], shape.x[1], shape.y[0], shape.y[1]));
const both = selection.current.count;
selectRun.invert();
eq([selection.current.count, S.summaryOf(selection.current)], [N - both, `Not (1${NB}shape · 1${NB}filter)`], 'the parts AND the filters, inverted');
eq([S.modeOf(selection.current), S.maskReason(selection.current)], ['mask', 'inverted'], 'a cell mask');
const inNot = Array.from(selection.current.mask);
const right = S.inBox(umap.x, umap.y, half, umap.x_range[1], umap.y_range[0], umap.y_range[1]);
selection.apply({ op: 'and', shape: { ...shape, x: [half, umap.x_range[1]] }, on: 'UMAP', exact: true }, right);
eq([selection.current.count, S.summaryOf(selection.current)], [inNot.filter((v, i) => v && right[i]).length, `Not (1${NB}shape · 1${NB}filter) ∩ box on UMAP`], 'a part drawn after combines');
selection.removeShapes();
eq(selection.current, null, '× removes the row');

// ---------- a new key: categories, Other cells, the unused level ----------
await ready('leiden');
selection.toggleValue('leiden', '0');
const zero = selection.current.count;
const open = (name) => {
  if (selectRun.label) selectRun.toggleLabel();
  selectRun.toggleLabel();
  selectRun.setLabel({ key: NEW_KEY, newKey: name });
};
const type = (...names) => {
  names.forEach((name, i) => selectRun.editCategory(i ? selectRun.addCategory() : 1, { name }));
};
open('ct');
eq(selectRun.check.canApply, false, 'no category: Apply off');
type('T', 't');
let h = history().length;
eq([await selectRun.applyLabel(), selectRun.cats.errs, history().length], [false, { 2: 'Already in the list' }, h], 'a repeat: nothing runs');
open('ct');
type('T', 'B', 'NK');
eq([selectRun.check.canApply, selectRun.cats.apply, selectRun.cats.other], [true, 'NK', null], 'defaults');
selectRun.setLabel({ applyTo: 1 });
eq(await selectRun.applyLabel(), true, 'Label ran');
eq(history().slice(h).map((e) => e.step), ['add_column', 'apply_label'], 'the column, then the cells');
eq([history()[h].params.categories, history()[h].params.value, history()[h].params.dtype], [['T', 'B', 'NK'], null, 'category'], 'categories in order, the rest missing');
eq([history()[h + 1].params.label, history()[h + 1].params.filters, history()[h + 1].params.n], ['T', { leiden: { isin: ['0'] } }, zero], 'the selection, as code');
eq([last().text, selectRun.label, selection.current.count], [`Labeled ${zero.toLocaleString('en-US')}${NB}cells · ct = T`, null, zero], 'toast; panel closed; selection kept');
let col = await color('ct');
eq([col.categories, col.counts, col.n_na], [['T', 'B', 'NK'], [zero, 0, 0], N - zero], 'every category a level, unused ones too');
const histRows = S.historyRows({ entries: history(), attempts: steps.attempts, load: null, label: (st) => st, duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null });
eq(histRows.at(-2).params, 'obs · ct · categorical · T, B, NK', 'History names the categories in order');

// Other cells a category, and a step queued meanwhile: the second run still follows the first
open('ct2');
type('a', 'b');
selectRun.setLabel({ other: 2, applyTo: 1 });
h = history().length;
onRun = (p) => {
  if (p.step === 'add_column') steps.queueHold = 1;
  return null;
};
eq(await selectRun.applyLabel(), true, 'ran with a step queued meanwhile');
onRun = null;
steps.queueHold = 0;
col = await color('ct2');
eq([history()[h].params.value, col.counts, col.n_na], ['b', [zero, N - zero], 0], 'the other cells get b');

// the cells' step fails: the column is there, the panel goes to it as an existing key
open('ct3');
type('x', 'y');
onRun = (p) => (p.step === 'apply_label' ? Promise.reject(new Error('boom')) : null);
eq(await selectRun.applyLabel(), false, 'the second step failed');
onRun = null;
eq(last().text, 'Label failed · ct3 added · label not applied · Error: boom', 'the toast says what stayed');
eq([selectRun.label.key, selectRun.label.label, selectRun.check.canApply], ['ct3', 'y', true], 'Apply again labels the column');
eq(await selectRun.applyLabel(), true, 'and it does');

// "New category…" with nothing typed: Apply off, nothing is cleared
selectRun.toggleLabel();
selectRun.setLabel({ key: 'ct' });
selectRun.setLabel({ label: '', newCat: true });
h = history().length;
eq([selectRun.check.canApply, selectRun.check.hint, await selectRun.applyLabel(), history().length], [false, 'Name the category', false, h], 'waits for the name');
selectRun.setLabel({ label: '  ' });
eq(selectRun.check.canApply, false, 'spaces are no name');
selectRun.setLabel({ label: ' Mono ' });
eq(selectRun.check.canApply, true, 'named');
await selectRun.applyLabel();
eq(history().at(-1).params.label, 'Mono', 'trimmed');
// the field left empty by hand still clears to missing
selectRun.toggleLabel();
selectRun.setLabel({ key: 'ct' });
eq([selectRun.check.canApply, selectRun.check.hint], [true, 'Empty label clears to missing'], 'the explicit clear');

// an existing key: its hint and apply_label alone, as before
selectRun.setLabel({ label: 'B' });
h = history().length;
await selectRun.applyLabel();
eq(history().slice(h).map((e) => e.step), ['apply_label'], 'one entry');

console.log(`ok · ${n} checks on label categories and Invert`);
process.exit(0);
