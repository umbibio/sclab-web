// The keyboard shortcuts (docs/contracts/keyboard-shortcuts.md) in the app, over the mock backend, in node: Vite bundles
// the stores and the components as a server (SSR) build; the components render to HTML with them. No DOM, no Python.
// The "?" dialog (open, filter, "No shortcuts match", the footer) on Linux and on a Mac; the rail's keyboard icon; the
// step catalog's "Keyboard shortcuts" item; Settings › Keyboard; tooltip hints; the selection mode menu's button (the
// mode shown while not Replace, back to Replace after one selection action); the legend's click with the modifiers on
// the selection; the Workflows slot strip's keyboard reorder with its live region.
//
//   node scripts/test-shortcuts-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'shortcuts-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/shortcuts-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const platform = (p) => Object.defineProperty(globalThis, 'navigator', { value: { platform: p, userAgent: 'node', onLine: true }, configurable: true });
platform('Linux x86_64');

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, steps, ui, openPending, workflows, editor, plots, MAIN, selection, selMode, plotData } = U;
const { shortcutsDialog, openShortcuts, SHORTCUTS_TEXT, legendPick, SEL_MODE_TEXT } = U;
const { ShortcutsDialog, SettingsPage, StepCatalog, CellPlot, SelectionChip, SlotStrip, Rail } = U;
const { SelectPanel } = U;
const { PlotArea, colorPick, plotColorable, keyPrefs, SINGLE_KEYS_OFF, geneSearch, pseudotime, colorKeyOk, isInvertKey, plotKeyBlocked, pickKey } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const decode = (h) => h.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const html = (C, props = {}) => decode(render(C, { props }).body.replace(/<!--[^>]*-->/g, ''));
const text = (h) => decode(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const kbds = (h) => [...h.matchAll(/<kbd[^>]*>([^<]*)<\/kbd>/g)].map((m) => m[1]);
const attr = (h, mark, name) => new RegExp(`<[^>]*${mark}[^>]*\\s${name}="([^"]*)"`).exec(h)?.[1] ?? null;
const tagAttr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const rows = (h) => [...h.matchAll(/<dt[^>]*>([^<]*)<\/dt>/g)].map((m) => m[1]);
const src = (p) => readFileSync(join(root, p), 'utf8');

// ================================================================ the "?" dialog
eq(html(ShortcutsDialog), '', 'closed: nothing');
openShortcuts();
let h = html(ShortcutsDialog);
ok(/role="dialog"[^>]*aria-modal="true"/.test(h) && h.includes('data-shortcuts-dialog'), 'open: a modal dialog');
ok(/<h2[^>]*>Keyboard shortcuts<\/h2>/.test(h), 'title "Keyboard shortcuts"');
eq(attr(h, 'name="shortcuts-filter"', 'placeholder'), 'Filter shortcuts', 'the filter "Filter shortcuts"');
eq([...h.matchAll(/data-shortcuts-group="([^"]+)"/g)].map((m) => m[1]), ['general', 'steps', 'plot', 'selection', 'tables', 'sample-editor', 'dialogs', 'workflows'], 'the groups in order');
ok(/column-count: 2/.test(h), 'two columns');
ok(text(h).includes('Selection (on a plot; also for 1D ranges, group labels and legend items)') && text(h).includes('Sample editor (while editing a cell)'), 'group notes');
ok(text(h).includes('Note: the modifier can change during a drag.'), 'the Selection note');
ok(text(h).includes(SHORTCUTS_TEXT.foot), 'the footer line');
let k = kbds(h);
ok(['Ctrl+Enter', 'Ctrl+Shift+Enter', 'Ctrl+K', 'Ctrl + click', 'Shift + drag'].every((x) => k.includes(x)), 'Linux: Ctrl+Enter, Ctrl+Shift+Enter, Ctrl+K, Ctrl + click, Shift + drag');
ok(!k.some((x) => /[⌘⌥⇧⌃↵]/.test(x)), 'Linux: no Mac symbols');
ok(/<dt[^>]*>Run or queue this step<\/dt>\s*<dd[^>]*><kbd[^>]*>Ctrl\+Enter<\/kbd><\/dd>/.test(h), 'a row: the action, then its keys');
ok(/<dt[^>]*>Move a queued step<\/dt>\s*<dd[^>]*><kbd[^>]*>Space<\/kbd><span class="sep[^"]*">, then <\/span><kbd[^>]*>↑<\/kbd>/.test(h), 'text between chips is muted text');
ok(/data-shortcuts-group="plot"[^]*?<dt[^>]*>Choose the color column<\/dt>\s*<dd[^>]*><kbd[^>]*>C<\/kbd><\/dd>/.test(h), 'Plot: "Choose the color column" · C');
eq(rows(h.slice(h.indexOf('data-shortcuts-group="plot"')))[0], 'Choose the color column', 'Plot: the first row');
shortcutsDialog.query = 'color';
eq(rows(html(ShortcutsDialog)), ['Choose the color column'], 'filter "color": the row');
shortcutsDialog.query = 'zoom';
eq(rows(html(ShortcutsDialog)), ['Zoom', '3D: zoom'], 'filter: the rows that match');
shortcutsDialog.query = 'ctrl+d';
eq(rows(html(ShortcutsDialog)), ['Fill down'], 'filter: by keys');
shortcutsDialog.query = 'qwertyuiop';
h = html(ShortcutsDialog);
ok(text(h).includes('No shortcuts match') && !rows(h).length, 'filter: "No shortcuts match"');
shortcutsDialog.close();
eq(html(ShortcutsDialog), '', 'closed again');
openShortcuts();
eq(shortcutsDialog.query, '', 'opening again: the filter empty');
platform('MacIntel');
h = html(ShortcutsDialog);
ok(/<dt[^>]*>Choose the color column<\/dt>\s*<dd[^>]*><kbd[^>]*>C<\/kbd><\/dd>/.test(h), 'Mac: "Choose the color column" · C');
k = kbds(h);
ok(['⌘↵', '⇧⌘↵', '⌘K', '⌘ + click', '⇧ + drag', '⌥ + click'].every((x) => k.includes(x)), 'Mac: ⌘↵, ⇧⌘↵, ⌘K, ⌘ + click, ⇧ + drag, ⌥ + click');
ok(!k.some((x) => /Ctrl|Enter|\+Shift/.test(x)), 'Mac: no Ctrl (never Ctrl+click), no "Enter", no "+" between keys');
shortcutsDialog.close();
platform('Linux x86_64');
const dlg = src('src/lib/ui/common/ShortcutsDialog.svelte');
ok(/isHelpKey\(e\)/.test(dlg) && /e\.key === 'Escape'/.test(dlg) && /onkeydowncapture=\{winKey\}/.test(dlg), 'the dialog: ? opens it (isHelpKey), Esc closes it');
ok(/<ShortcutsDialog \/>/.test(src('src/App.svelte')), 'mounted once for the whole app (every screen)');

// ================================================================ the rail's keyboard icon
h = html(Rail);
ok(/data-rail-keys[^>]*aria-label="Keyboard shortcuts"/.test(h) && attr(h, 'data-rail-keys', 'title') === 'Keyboard shortcuts · ?', 'rail: a keyboard icon "Keyboard shortcuts · ?"');
ok(h.indexOf('data-rail-keys') < h.indexOf('data-version') && h.indexOf('data-nav="settings"') < h.indexOf('data-rail-keys'), 'rail: in the footer, after Settings, before the version');
ok(/onclick=\{openShortcuts\}/.test(src('src/lib/ui/workspace/Rail.svelte')), 'rail: it opens the dialog');

// ================================================================ the step catalog's item
const catProps = { focusOnMount: false, onenter: () => {}, onleave: () => {}, onpin: () => {} };
ui.catQuery = '';
h = html(StepCatalog, catProps);
ok(/role="group" aria-label="Help"/.test(h) && /data-catalog-keys[^>]*>[\s\S]*?Keyboard shortcuts[\s\S]*?<kbd[^>]*>\?<\/kbd>/.test(h), 'Ctrl K catalog: "Keyboard shortcuts" under Help, with its key');
ui.catQuery = 'keyboard';
ok(html(StepCatalog, catProps).includes('data-catalog-keys'), 'catalog: found by "keyboard"');
ui.catQuery = 'zzzz';
h = html(StepCatalog, catProps);
ok(!h.includes('data-catalog-keys') && text(h).includes('No steps match'), 'catalog: filtered out like a step');
ui.catQuery = '';
ok(/if \(name === KEYS_ROW\) \{\s*ui\.closeCatalog\(\);\s*openShortcuts\(\);/.test(src('src/lib/ui/workspace/StepCatalog.svelte')), 'catalog: choosing it (click or Enter) closes the catalog and opens the dialog');

// ================================================================ Settings › Keyboard
ui.setSec = 'keyboard';
h = html(SettingsPage);
ok(/id="setnav-keyboard"[^>]*>Keyboard<\/button>/.test(h), 'Settings: a Keyboard section in the nav');
ok(h.includes('data-settings-keyboard') && /<h3 id="set-keyboard"[^>]*>Keyboard<\/h3>/.test(h), 'Settings › Keyboard');
eq([...h.matchAll(/data-shortcuts-group="([^"]+)"/g)].length, 8, 'the same list inline');
ok(text(h).includes(SHORTCUTS_TEXT.foot) && kbds(h).includes('Ctrl+Enter'), 'its keys and footer line');
// "Single-key shortcuts" (WCAG 2.1.4): on by default; off, C and I do nothing; kept in browser storage
const sw = () => /<button[^>]*role="switch"[^>]*data-single-keys[^>]*>/.exec(html(SettingsPage))?.[0] ?? '';
ok(sw() && text(html(SettingsPage)).includes('Single-key shortcuts'), 'Settings › Keyboard: a "Single-key shortcuts" switch');
ok(h.indexOf('data-single-keys') < h.indexOf('data-shortcuts-group'), 'the switch before the list');
eq([keyPrefs.single, tagAttr(sw(), 'aria-checked')], [true, 'true'], 'on by default');
keyPrefs.setSingle(false);
eq([tagAttr(sw(), 'aria-checked'), store.get(SINGLE_KEYS_OFF)], ['false', '1'], 'off: the switch, and browser storage');
keyPrefs.single = true;
keyPrefs.loadStored();
eq(keyPrefs.single, false, 'off: kept (read back from storage)');
const guardsNow = (o = {}) => ({ single: keyPrefs.single, overlay: false, catOpen: false, dragging: false, drawing: false, ...o });
const keyC = { key: 'c', code: 'KeyC', target: null };
eq([colorKeyOk(keyC, { ...guardsNow(), colorable: true }), isInvertKey({ key: 'i', target: null }) && !plotKeyBlocked(guardsNow())], [false, false], 'off: C and I do nothing');
keyPrefs.setSingle(true);
eq([store.has(SINGLE_KEYS_OFF), colorKeyOk(keyC, { ...guardsNow(), colorable: true }), isInvertKey({ key: 'i', target: null }) && !plotKeyBlocked(guardsNow())], [false, true, true], 'on again: C and I work');
const kb = src('src/lib/ui/settings/KeyboardSection.svelte');
ok(/onclick=\{\(\) => keyPrefs\.setSingle\(!keyPrefs\.single\)\}/.test(kb), 'the switch toggles it'); 

// ================================================================ a dataset, the plot
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
ui.screen = 'workspace';
plots.reset();
plots.update({ color: 'leiden' });
const cellProps = () => ({ tabId: MAIN, controls: plots.mainControls, highlight: [], name: 'UMAP' });
const leiden = await plotData.color(plotData.dataId(), { column: 'leiden' });
eq(leiden.kind, 'categorical', 'leiden is a category');
const cells = (code) => Uint8Array.from(leiden.codes, (c) => (c === code ? 1 : 0));
const size = (code) => cells(code).reduce((a, b) => a + b, 0);

// tooltip hints come from the list
ok(selection.apply({ op: 'set', shape: { type: 'cats', column: 'leiden', values: [leiden.categories[0]], text: 'leiden = 0' }, on: 'leiden', exact: true }, cells(0)), 'a selection');
eq(attr(html(SelectionChip), 'aria-label="Clear selection"', 'title'), 'Clear selection · Esc', 'hint: "Clear selection · Esc"');
selection.clear();

// ================================================================ the legend: click selects, Shift adds, Alt removes, Mod keeps the overlap
const none = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };
const click = (code, o = {}, mac = false) => {
  const p = legendPick('leiden', leiden, code, { ...none, ...o }, { mac, mode: selMode.mode });
  selection.apply({ op: p.op, shape: p.shape, on: 'leiden', exact: true }, p.cells);
  selMode.done();
  return selection.current?.count ?? 0;
};
eq(click(1), size(1), 'click: the category\'s cells');
eq(click(2, { shiftKey: true }), size(1) + size(2), 'Shift+click: adds');
eq(click(1, { altKey: true }), size(2), 'Alt+click: removes');
click(1, { shiftKey: true });
eq(click(1, { ctrlKey: true }), size(1), 'Ctrl+click (elsewhere): keeps the overlap');
click(2, { shiftKey: true });
eq(click(2, { ctrlKey: true }, true), size(2), 'Ctrl+click on a Mac: not Mod, a plain click (replace)');
click(1, { shiftKey: true });
eq(click(1, { metaKey: true }, true), size(1), '⌘+click on a Mac: keeps the overlap');
selection.clear();
const cp = src('src/lib/ui/plot/CellPlot.svelte');
ok(/function legendClick[\s\S]*?legendPick\(l\.column, l\.g, code, e, \{ mode: selMode\.mode, bool \}\)[\s\S]*?applied\(selection\.apply/.test(cp), 'CellPlot: the legend click goes through legendPick and the selection');
ok(/if \(splitC && dist\.split\) return \{ column: dist\.split, g: splitC \}/.test(cp) && /c\?\.kind === 'categorical' && c\.column/.test(cp), 'with or without Split by: the levels, the groups or the 2D color');
ok(!/Click: highlight|\+click: add|\+click: toggle/.test(html(CellPlot, cellProps())), 'no old legend tooltip');

// ================================================================ the selection mode menu
h = html(CellPlot, cellProps());
eq([attr(h, 'data-sel-mode=', 'aria-label'), attr(h, 'data-sel-mode=', 'title'), attr(h, 'data-sel-mode=', 'aria-haspopup')], ['Selection mode', 'Selection mode', 'menu'], 'mode menu: a toolbar button; Replace shows no label');
ok(/data-sel-mode="set"/.test(h), 'mode: Replace');
selMode.set('add');
h = html(CellPlot, cellProps());
ok(/<button[^>]*class="tb[^"]*\btext\b[^"]*"[^>]*data-sel-mode="add"[^>]*>[\s\S]*?Add\s*<\/button>/.test(h), 'mode Add: the toolbar names it ("Add")');
eq([attr(h, 'data-sel-mode=', 'aria-label'), attr(h, 'data-sel-mode=', 'title')], ['Selection mode · Add', SEL_MODE_TEXT.tip('add')], 'mode Add: its name and tooltip');
ok(/function applied\(r: Applied \| null, op: SelOp\): boolean \{\s*\/\/ the selection mode is for one action\s*selMode\.done\(\);/.test(cp), 'the plot\'s one sink for selection actions (drags, 1D ranges, group labels, legend) resets the mode');
eq(click(1), size(1), 'mode Add: the legend click adds');
eq(selMode.mode, 'set', 'after one action: back to Replace');
ok(/data-sel-mode="set"/.test(html(CellPlot, cellProps())), 'the toolbar shows nothing again');
selMode.set('sub');
eq([click(2, { shiftKey: true }), selMode.mode], [size(1) + size(2), 'set'], 'the keys override the mode (Shift adds while the mode is Remove), then Replace');
selection.clear();
for (const f of ['src/lib/ui/plot/Scatter.svelte', 'src/lib/ui/plot/Dist1D.svelte']) ok((src(f).match(/opOf\(e[^)]*selMode\.mode\)/g) ?? []).length >= 2, `${f}: drags and clicks take the mode`);
ok(/role="menuitemradio"/.test(cp) && /SEL_MODES as m/.test(cp), 'the menu: Replace / Add / Remove / Overlap as radio items');

// ================================================================ "C": the Color button and the Color column picker
plots.reset();
plots.update({ color: 'leiden' });
const area = () => html(PlotArea);
const cbtn = (hh) => /<button[^>]*data-color-btn[^>]*>[^]*?<\/button>/.exec(hh)?.[0] ?? '';
h = area();
let b = cbtn(h);
ok(b, 'the plot bar: the Color part is a button');
ok(/>Color <strong class="[^"]*\bmono\b[^"]*">leiden<\/strong><\/button>/.test(b), 'it reads "Color leiden", as the state text did');
eq([attr(b, 'data-color-btn', 'title'), attr(b, 'data-color-btn', 'aria-haspopup'), attr(b, 'data-color-btn', 'aria-expanded'), attr(b, 'data-color-btn', 'aria-keyshortcuts')], ['Color column · C', 'listbox', 'false', 'C'], 'tooltip "Color column · C", a listbox popup, C');
platform('MacIntel');
eq(attr(cbtn(area()), 'data-color-btn', 'title'), 'Color column · C', 'Mac: "Color column · C"');
platform('Linux x86_64');
// Single-key shortcuts off: the single-key hints drop their key (Color, Invert); "/" keeps its hint
const invBtn = () => /<button[^>]*>Invert<\/button>/.exec(html(SelectPanel))?.[0] ?? '';
selection.apply({ op: 'set', shape: { type: 'cats', column: 'leiden', values: [leiden.categories[0]], text: 'leiden = 0' }, on: 'leiden', exact: true }, cells(0));
eq(tagAttr(invBtn(), 'title'), 'Invert selection · I', 'on: "Invert selection · I"');
keyPrefs.setSingle(false);
h = area();
eq([attr(cbtn(h), 'data-color-btn', 'title'), attr(cbtn(h), 'data-color-btn', 'aria-keyshortcuts'), tagAttr(invBtn(), 'title')], ['Color column', null, 'Invert selection'], 'off: "Color column", no aria-keyshortcuts, "Invert selection"');
ok(/<kbd title="Search genes · \/"/.test(h), 'off: the gene search keeps "Search genes · /"');
keyPrefs.setSingle(true);
eq([attr(cbtn(area()), 'data-color-btn', 'title'), tagAttr(invBtn(), 'title')], ['Color column · C', 'Invert selection · I'], 'on again: the keys are back');
selection.clear();
ok(!/data-color-picker/.test(h), 'closed: no popover');
ok(/<span class="ps[ "][^>]*>Data /.test(h) && /<span class="ps[ "][^>]*>Size /.test(h) && !/<button[^>]*>Data /.test(h), 'Data, Dimensions and Size stay text');

// C opens the picker with the search focused and empty, the highlight and check on the current column
eq(colorKeyOk(keyC, { ...guardsNow(), colorable: plotColorable(plots.shownControls, dataset.summary) }), true, 'C on the main plot (2D): opens');
const pa = src('src/lib/ui/workspace/PlotArea.svelte');
ok(/function colorKey\(e: KeyboardEvent\) \{[^]*?e\.preventDefault\(\);\s*openPick\(document\.activeElement/.test(pa) && /function openPick[^]*?colorPick\.show\(from\)/.test(pa), 'C: openPick (focus to return to: where it was)');
const cpick = src('src/lib/ui/plot/ColorPicker.svelte');
ok(/\$effect\(\(\) => \{\s*input\?\.focus\(\);\s*\}\);/.test(cpick), 'the search takes focus when the picker opens');
colorPick.show(null);
h = area();
const pop = h.slice(h.indexOf('data-color-picker'));
ok(pop.length > 100 && attr(cbtn(h), 'data-color-btn', 'aria-expanded') === 'true', 'open: the popover, the button expanded');
const search = /<input[^>]*name="plot-color-pick"[^>]*>/.exec(pop)?.[0] ?? '';
eq([attr(search, 'name="plot-color-pick"', 'role'), attr(search, 'name="plot-color-pick"', 'aria-label'), attr(search, 'name="plot-color-pick"', 'value') ?? '', attr(search, 'name="plot-color-pick"', 'placeholder')], ['combobox', 'Color column', '', `Search ${dataset.summary.obs.length} columns`], 'the search: a combobox "Color column", empty, "Search N columns"');
const opts = (hh) => [...hh.matchAll(/<button[^>]*role="option"[^>]*>/g)].map((m) => m[0]);
const optName = (o) => attr(o, 'role="option"', 'aria-label');
let os = opts(pop);
eq(optName(os[0]), 'None', 'None first');
eq(os.slice(1).map((o) => attr(o, 'role="option"', 'data-pick')), dataset.summary.obs.map((o) => `col:${o.name}`), 'then the columns in the select\'s order');
const hot = (hh) => optName(opts(hh).find((o) => /aria-selected="true"/.test(o)) ?? '');
ok(/^leiden, category, \d+\u00a0values, current$/.test(hot(pop)), `the highlight starts on the current column (${hot(pop)})`);
ok(/data-pick="col:leiden"[^]*?<span class="check[ "]/.test(pop) && (pop.match(/class="check[ "]/g) ?? []).length === 1, 'the current column has the check');
ok(text(pop).includes(`${dataset.summary.obs.length} of ${dataset.summary.obs.length} columns`), 'the count line');

// filtering, then Enter applies
const numCol = dataset.summary.obs.find((o) => o.kind === 'numeric' && o.name !== 'leiden').name;
colorPick.type(numCol);
h = area();
os = opts(h.slice(h.indexOf('data-color-picker')));
ok(os.length >= 1 && attr(os[0], 'role="option"', 'data-pick') === `col:${numCol}` && /aria-selected="true"/.test(os[0]), `typing "${numCol}": it first, highlighted`);
ok(!/class="head[ "]/.test(h.slice(h.indexOf('data-color-picker'))), 'searching: no heads');
const sel = { op: 'set', shape: { type: 'cats', column: 'leiden', values: [leiden.categories[0]], text: 'leiden = 0' }, on: 'leiden', exact: true };
selection.apply(sel, cells(0));
eq(pickKey({ key: 'Enter' }, 0, colorPick.list.rows.length), { do: 'apply' }, 'Enter applies');
colorPick.choose(colorPick.list.rows[0]);
eq([plots.shownControls.color, plots.shownControls.gene, colorPick.open, colorPick.said], [numCol, null, false, `Colored by ${numCol}`], 'the plot is colored by it, the picker closed, "Colored by …" said');
h = area();
ok(/data-color-live[^>]*>Colored by /.test(h) && /aria-live="polite"[^>]*data-color-live/.test(h), 'the polite live region');
ok(/>Color <strong class="[^"]*\bmono\b[^"]*">/.test(cbtn(h)) && cbtn(h).includes(`>${numCol}</strong>`), 'the button reads the new column');

// Escape closes with no change and keeps the selection
colorPick.show(null);
colorPick.type('lei');
eq(pickKey({ key: 'Escape' }, 0, colorPick.list.rows.length), { do: 'close' }, 'Escape: close');
colorPick.close(true);
eq([colorPick.open, plots.shownControls.color, selection.current?.count], [false, numCol, size(0)], 'Escape: closed, no change, the selection kept');
ok(/if \(a\.do === 'close'\) \{[^}]*e\.preventDefault\(\);\s*e\.stopPropagation\(\);/.test(cpick), 'Escape stops in the picker (the plot\'s Escape would clear the selection)');
selection.clear();

// the gene search row
colorPick.show(null);
colorPick.type('CD3E');
h = area();
const popG = h.slice(h.indexOf('data-color-picker'));
os = opts(popG);
ok(text(popG).includes('No columns match') && os.length === 1 && optName(os[0]) === "Search genes for 'CD3E'" && /aria-selected="true"/.test(os[0]), "no column matches: \"No columns match\", then \"Search genes for 'CD3E'\", highlighted");
ok(/class="hair[ "]/.test(popG), 'after a hairline');
// "none": None is a row, not a column
colorPick.type('none');
h = area();
const popN = h.slice(h.indexOf('data-color-picker'));
eq(opts(popN).map(optName), ['None', "Search genes for 'none'"], '"none": None, then the gene search row');
ok(text(popN).includes('No columns match') && text(popN).includes(`0 of ${dataset.summary.obs.length} columns`), '"none": "No columns match", "0 of N columns"');
colorPick.type('CD3E');
colorPick.choose(colorPick.list.rows[0]);
eq([colorPick.open, geneSearch.asked?.q, plots.shownControls.color], [false, 'CD3E', numCol], 'Enter: the picker closes, the gene search takes the text, the color unchanged');
const gsrc = src('src/lib/ui/plot/GeneSearch.svelte');
ok(/const a = geneSearch\.asked;[^]*?input\?\.focus\(\);\s*type\(a\.q\);/.test(gsrc), 'the gene search: focus, the text, its matches');
geneSearch.asked = null;
// None removes the color
colorPick.show(null);
colorPick.choose({ kind: 'none' });
eq([plots.shownControls.color, colorPick.said], [null, 'Color removed'], 'None: "Color removed"');
plots.update({ color: 'leiden' });

// the guards: a text field, a dialog or menu, the catalog, a drag, a path (pure: test-keys.mjs has each)
const okNow = (o = {}, e = keyC) => colorKeyOk(e, { ...guardsNow(o), colorable: plotColorable(plots.shownControls, dataset.summary) });
eq(okNow({}, { ...keyC, target: { closest: (s) => (s.includes('input') ? {} : null) } }), false, 'guard: focus in a text field');
eq([okNow({ overlay: true }), okNow({ catOpen: true }), okNow({ dragging: true })], [false, false, false], 'guard: a dialog or menu open, the catalog, a drag');
ok(/const guards = \(\) => \(\{ single: keyPrefs\.single, overlay: overlayOpen\(\)/.test(pa), 'PlotArea asks the page for an open menu, listbox or dialog');
// drawing a path: the button off, "Locked while drawing a path"; C nothing
pseudotime.drawing = { key: 'pt', basis: plots.mainControls.data_key, dims: [0, 1], strokes: [], prev: null };
b = cbtn(area());
eq([attr(b, 'data-color-btn', 'aria-disabled'), attr(b, 'data-color-btn', 'title')], ['true', 'Locked while drawing a path · finish drawing first'], 'drawing: the button off, "Locked while drawing a path · finish drawing first"');
eq(okNow({ drawing: !!pseudotime.drawing }), false, 'drawing: C does nothing');
pseudotime.drawing = null;
// 1D, a Genes tab, a figure: no button, C does nothing
plots.update({ n_dimensions: '1D' });
eq([plotColorable(plots.shownControls, dataset.summary), okNow(), cbtn(area())], [false, false, ''], '1D: no Color button, C does nothing');
plots.update({ n_dimensions: '2D' });
eq([plotColorable(plots.shownControls, dataset.summary), okNow()], [true, true], '2D again: C opens');
const gid = plots.addGenePlot();
eq([plots.active?.kind, plotColorable(plots.shownControls, dataset.summary), okNow()], ['genes', false, false], 'a Genes tab: C does nothing');
ok(!/data-color-btn/.test(area()), 'a Genes tab: no Color button');
plots.close(gid);
plots.open({ kind: 'volcano', key: 'de', group: 'leiden', identity: null, gene: null }, false);
eq([plots.active?.kind, plotColorable(plots.shownControls, dataset.summary), okNow()], ['volcano', false, false], 'a figure tab: C does nothing');
plots.close(plots.active.id);
eq([plots.active, okNow()], [null, true], 'back on the main plot: C opens');

// ================================================================ Workflows: the slot strip's keyboard reorder
await workflows.load();
await editor.openNew();
for (const s of ['pca', 'neighbors', 'umap']) await editor.add(s);
await editor.idle();
const labels = () => editor.draft.steps.map((_, i) => editor.slotLabel(i));
const cnt = editor.draft.steps.length;
ok(cnt >= 3, `slots: ${labels().join(', ')}`);
const K = (key, o = {}) => ({ key, ...o });
const last = cnt - 1;
const name = labels()[last];
eq(editor.reorderKey(last, K('ArrowLeft', { altKey: true })), false, 'Alt+← moves nothing any more');
eq([editor.reorderKey(last, K(' ')), editor.kbd.live], [true, `Picked up · ${name}, position ${cnt} of ${cnt}`], 'Space picks the slot up');
eq([editor.reorderKey(last, K('ArrowLeft')), editor.kbd.live], [true, `${name}, position ${cnt - 1} of ${cnt}`], `← "${name}, position ${cnt - 1} of ${cnt}"`);
h = html(SlotStrip);
ok(h.includes('data-reorder-live') && text(h).includes(`${name}, position ${cnt - 1} of ${cnt}`), 'the strip\'s live region says it');
ok(/<span class="drop/.test(h) && /class="[^"]*\bdragged\b/.test(h), 'the strip marks where it lands, the slot dimmed');
eq([editor.reorderKey(last, K(' ')), editor.kbd.live], [true, `Dropped · ${name}, position ${cnt - 1} of ${cnt}`], 'Space drops');
await editor.idle();
eq(labels()[cnt - 2], name, 'the slot moved');
editor.reorderKey(cnt - 2, K(' '));
editor.reorderKey(cnt - 2, K('ArrowRight'));
eq([editor.reorderKey(cnt - 2, K('Escape')), editor.kbd.live], [true, `Move canceled · ${name}, position ${cnt - 1} of ${cnt}`], 'Esc cancels');
await editor.idle();
eq(labels()[cnt - 2], name, 'nothing moved');
const wp = src('src/lib/ui/workflows/WorkflowsPage.svelte');
ok(!/altKey/.test(wp) && wp.includes("keysText('Space, then ← →')"), 'the page: no Alt+←/→; its hint names the new keys');

console.log(`test-shortcuts-ui: ${n} checks passed`);
process.exit(0);
