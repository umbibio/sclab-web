// "All · None" and the "3 of 12" count of the checkbox groups, in node, no DOM: the rules (src/lib/checkAll.ts), then
// ParamField's multi-choice chips and CheckGroups' headings rendered: from 4 options, the count, the buttons off when
// they would change nothing (aria-disabled, their click a no-op), disabled options, the accessible names; then Guided
// Pseudotime's Categories and Fit categories over the mock backend. The bulk changes of the Gene sets and Enrichment
// state are in test-gene-set-steps.mjs. Synthetic data only.
//
//   node scripts/test-check-all.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'check-all-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/check-all.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const sess = new Map();
globalThis.sessionStorage = { getItem: (k) => sess.get(k) ?? null, setItem: (k, v) => sess.set(k, String(v)), removeItem: (k) => sess.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true }, configurable: true });
const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, C, ParamField, CheckGroups, PseudotimeSections, pseudotime, GP, dataset, runtime, steps, openPending } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const html = (Comp, props) => render(Comp, { props }).body.replace(/<!--[^>]*-->/g, '');
/** the "All · None" buttons as drawn: [accessible name, text, off]; off is aria-disabled, never the native attribute */
const buttons = (h) =>
  [...h.matchAll(/<button[^>]*aria-label="((?:Select all|Clear) [^"]*)"[^>]*>([^<]*)<\/button>/g)].map((m) => {
    eq(/\sdisabled/.test(m[0]), false, `${m[1]}: focusable (no disabled attribute)`);
    return [m[1], m[2], /\saria-disabled="true"/.test(m[0])];
  });
const counts = (h) => [...h.matchAll(/>(\d+ of \d+)</g)].map((m) => m[1]);
const boxes = (h) => [...h.matchAll(/<input type="checkbox"[^>]*>/g)].map((m) => [/\schecked/.test(m[0]), /\sdisabled/.test(m[0])]);

// ---------------------------------------------------------------- the rules
const mixed = [{ on: true, disabled: true }, { on: false }, { on: false, disabled: true }, { on: true }];
eq(C.setAll(mixed, true), [true, true, false, true], 'All: every enabled option, the disabled keep their state');
eq(C.setAll(mixed, false), [true, false, false, false], 'None: the same');
eq([C.canSetAll(mixed, true), C.canSetAll(mixed, false)], [true, true], 'both would change something');
eq(C.canSetAll([{ on: true }, { on: false, disabled: true }], true), false, 'All off: every enabled option checked');
eq(C.canSetAll([{ on: false }, { on: true, disabled: true }], false), false, 'None off: no enabled option checked');
eq([C.canSetAll([{ on: false, disabled: true }], true), C.canSetAll([{ on: true, disabled: true }], false)], [false, false], 'all disabled: both off');
eq(C.CHECK_ALL_FROM, 4, 'from 4 options');
const pressed = [];
C.pressAll([{ on: true }, { on: true }], true, (on) => pressed.push(on));
C.pressAll([{ on: false, disabled: true }], true, (on) => pressed.push(on));
eq(pressed, [], 'a click on a button shown off does nothing');
C.pressAll([{ on: true }, { on: true }], false, (on) => pressed.push(on));
eq(pressed, [false], 'on a live one: once');

// ---------------------------------------------------------------- ParamField
const COLS = Array.from({ length: 12 }, (_, i) => `col_${i + 1}`);
const field = (options, value, more = {}) =>
  html(ParamField, {
    step: 'attach',
    p: { type: 'Choice', name: 'columns', label: 'Columns', multiple: true },
    ps: { visible: true, enabled: true, options, value },
    value,
    locked: false,
    onchange: () => {},
    ...more,
  });

let h = field(COLS.slice(0, 3), ['col_1']);
eq([buttons(h), counts(h)], [[], []], '3 options: no buttons, no count');
h = field(COLS.slice(0, 4), ['col_1']);
eq(buttons(h), [['Select all Columns', 'All', false], ['Clear Columns', 'None', false]], '4 options: the two buttons and their names');
eq(counts(h), ['1 of 4'], 'and the count');
eq(/Columns\s*<\/span>\s*<span class="count[^"]*">1 of 4<\/span>/.test(h.replace(/<span class="help[\s\S]*?<\/span>/g, '')), true, 'the count right after the label, outside the name of the group');
eq(/<span aria-hidden="true">·<\/span>/.test(h), true, 'the · is text, not a button');
h = field(COLS, COLS.slice(0, 3));
eq(counts(h), ['3 of 12'], '"3 of 12"');
h = field(COLS, COLS);
eq(buttons(h).map((b) => b[2]), [true, false], 'all checked: All off');
h = field(COLS, []);
eq([buttons(h).map((b) => b[2]), counts(h)], [[false, true], ['0 of 12']], 'none checked: None off');
h = field(COLS, ['col_1'], { locked: true });
eq([buttons(h).map((b) => b[2]), counts(h)], [[true, true], ['1 of 12']], 'locked: both off, the count stays');
// options held off keep their state: every other one checked leaves All nothing to do
const off = { col_1: 'Not here', col_4: 'Not here' };
h = field(COLS.slice(0, 4), ['col_1', 'col_2', 'col_3'], { offOptions: off });
eq([buttons(h).map((b) => b[2]), counts(h)], [[true, false], ['3 of 4']], 'disabled options are counted, and All ignores the unchecked one');
eq(boxes(h), [[true, true], [true, false], [true, false], [false, true]], 'the held-off chips are disabled');
h = field(COLS.slice(0, 4), ['col_1'], { offOptions: off });
eq(buttons(h).map((b) => b[2]), [false, true], 'only a disabled one checked: None off');
h = html(ParamField, { step: 's', p: { type: 'Choice', name: 'm', label: 'Method', options: COLS }, ps: { visible: true, enabled: true }, value: 'col_1', locked: false, onchange: () => {} });
eq([buttons(h), counts(h)], [[], []], 'a single choice: neither');

// ---------------------------------------------------------------- CheckGroups
const rows = (p, m, on = 0) => Array.from({ length: m }, (_, i) => ({ id: `${p}${i}`, name: `${p}${i}`, on: i < on }));
const list = (label, groups, more = {}) => html(CheckGroups, { id: 'g', label, groups, ontoggle: () => {}, onset: () => {}, ...more });

h = list('Gene sets', [{ head: 'Human · GRCh38', rows: rows('a', 5, 5) }, { head: 'T. gondii · ME49', rows: rows('b', 3, 1) }], { count: '6 of 8' });
eq(buttons(h), [['Select all Human · GRCh38', 'All', true], ['Clear Human · GRCh38', 'None', false]], 'a heading of 4 or more: its buttons; the small group has none');
eq(counts(h), ['6 of 8', '5 of 5'], "the field's count, then the large group's");
h = list('Contrasts', [{ head: null, rows: rows('c', 9, 9) }]);
eq([buttons(h), counts(h)], [[['Select all Contrasts', 'All', true], ['Clear Contrasts', 'None', false]], ['9 of 9']], "no head: on the field's label line");
h = list('Contrasts', [{ head: null, rows: rows('c', 3, 3) }]);
eq([buttons(h), counts(h)], [[], []], 'below 4: neither');
h = list('Lists', [{ head: 'Human', rows: rows('d', 4) }], { locked: true });
eq([buttons(h).map((b) => b[2]), counts(h)], [[true, true], ['0 of 4']], 'locked: both off');
const held = rows('e', 4, 1).map((r, i) => ({ ...r, disabled: i === 0 || i === 3 }));
h = list('Lists', [{ head: 'Human', rows: held }]);
eq([buttons(h).map((b) => b[2]), counts(h)], [[false, true], ['1 of 4']], 'disabled rows: counted; only one checked, None off');
eq(boxes(h).map((b) => b[1]), [true, false, false, true], 'and drawn disabled');

// ---------------------------------------------------------------- Guided Pseudotime's categories
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
/** the panel answered for the values set (the debounced refresh) */
const settle = async () => {
  await new Promise((r) => setTimeout(r, 400));
  await until(() => !steps.busy, 'idle');
};
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const key = steps.items.find((i) => i.step.name === GP).key;
steps.pick(key);
await until(() => !!steps.panels[key], 'GP panel');
const gp = () => html(PseudotimeSections, { key });
const catsOf = (name) => (steps.panels[key].params[name]?.options ?? []).map(([, v]) => v);

pseudotime.setCellsKey(key, 'leiden');
await settle();
const all = catsOf('cells_values');
const N = all.length;
eq(N >= 4, true, `leiden has ${N} categories`);
h = gp();
eq(buttons(h), [['Select all Categories', 'All', true], ['Clear Categories', 'None', false]], 'Categories: the shared buttons, All off by default');
eq(counts(h), [`${N} of ${N}`], 'and the count');
eq(/<span aria-hidden="true">·<\/span>/.test(h), true, 'the · between them');
pseudotime.setCellsAll(key, false);
await settle();
h = gp();
eq([steps.values[key].cells_values, buttons(h).map((b) => b[2]), counts(h)], [[], [false, true], [`0 of ${N}`]], 'None');
pseudotime.setCellsAll(key, true);
await settle();
eq([steps.values[key].cells_values, counts(gp())], [all, [`${N} of ${N}`]], 'All: every category, in order');

// fewer than 4 categories: neither (the mock's columns all have more, so the panel's options are cut)
const panel = steps.panels[key];
const cut = (m) => ({ ...panel, params: { ...panel.params, cells_values: { ...panel.params.cells_values, options: panel.params.cells_values.options.slice(0, m) } } });
steps.panels[key] = cut(3);
h = gp();
eq([/>Categories</.test(h), (h.match(/name="gp-cat-/g) ?? []).length, buttons(h), counts(h)], [true, 3, [], []], '3 categories: neither');
steps.panels[key] = cut(4);
h = gp();
eq([buttons(h).length, counts(h)], [2, ['4 of 4']], '4: both');
steps.panels[key] = panel;
pseudotime.setCellsKey(key, null);

// Principal curve's Fit categories
pseudotime.setMode(key, 'auto');
pseudotime.setOrderRep(key, 'X_umap');
await settle();
pseudotime.setAutoMethod(key, 'principal');
await settle();
pseudotime.setSubsetKey(key, 'order_fit', 'leiden');
await settle();
h = gp();
eq(buttons(h), [['Select all Fit categories', 'All', true], ['Clear Fit categories', 'None', false]], 'Fit categories: the same');
eq(counts(h), [`${N} of ${N}`], 'their count');
pseudotime.setSubsetAll(key, 'order_fit', false, []);
await settle();
eq([buttons(gp()).map((b) => b[2]), counts(gp())], [[false, true], [`0 of ${N}`]], 'Fit categories: None');

console.log(`test-check-all: ${n} checks passed`);
process.exit(0);
