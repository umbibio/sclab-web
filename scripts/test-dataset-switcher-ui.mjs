// The dataset switcher, the Datasets page and Unload / Remove (docs/contracts/dataset-switcher.md) with the mock backend
// and synthetic names only, rendered to HTML (SSR) between store calls:
//   1. the switcher: two-line rows (the current one with a check and accent text; "8,057 × 18,210 · Saved", amber
//      "Unsaved changes", "Not loaded"), the location icon, no row menu, the footer (Open dataset…, Merge datasets…, a
//      divider, Manage datasets… to the Datasets page), the arrow keys;
//   2. the Datasets page: the ⋯ order with its dividers, the details panel (primary Open / Load / none, the secondary
//      buttons, the quiet Unload and Remove), a Not loaded row ("Load it first", Memory "—"), the checkbox column and
//      the bulk bar ("2 selected", Merge datasets… needing 2, Unload, Remove, Clear selection; Merge preselects);
//   3. Unload: unsaved (Cancel / Save… / Unload), saved (no ask), the current one (switched to the next loaded, or the
//      empty state), several ("2 have unsaved changes · they're lost"; "1 has unsaved changes · 1 has no source file and
//      leaves the list"), no source ("it has no source file, so it leaves the list · save it first to keep it", "Unloaded
//      merged · removed from the list"), saved somewhere it can be read again: its source, Not loaded like any other;
//   4. Remove: always asks, unsaved adds its clause and Save…, several, the current one switches, no Undo;
//   5. a Not loaded row clicked: the size check passes (loads at once, chip "Loading pbmc-12k"), warns (the size check
//      dialog, loading into the same row), a picked file gone ("Can't load gone · source file not found", Locate file…),
//      the source-gone ask (Remove, Open…).
//
//   node scripts/test-dataset-switcher-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'ds-switcher-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.52') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/dataset-switcher-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {}, set download(v) {}, set href(v) {} }), body: { appendChild() {} } };
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, runtime, steps, toasts, ui, openPending, datasetsPage: dp, memoryPage, s3save, DS_TEXT, DS_ACT_TEXT, menuStep } = U;
const { DatasetMenu, DatasetDialog, DatasetsPage } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 20000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · cur ${datasets.current?.name} · busy ${steps.busy}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/class="svelte-[a-z0-9]+ /g, 'class="').replace(/<!--[\s\S]*?-->/g, '');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const lastToast = () => toasts.msgs.at(-1)?.text.replace(/\u00a0/g, ' ');
const section = (name) => console.log(`ok ${name}`);
const order = (t, words, what) => {
  let at = -1;
  for (const w of words) {
    const i = t.indexOf(w, at + 1);
    ok(i > at, `${what}: "${w}" after the one before`);
    at = i;
  }
};
const rec = (name) => datasets.list.find((d) => d.name === name);
const idle = () => !steps.busy && !dataset.pending;
async function open(name) {
  await dataset.prepare({ kind: 'url', url: `http://example.test/${name}.h5ad` });
  await openPending(null);
  await until(() => idle() && datasets.current?.name === name, `open ${name}`);
}
/** a stand-in record (its fields as given) next to the real ones: for the asks only, never switched to */
function stand(name, over) {
  const base = JSON.parse(JSON.stringify({ ...datasets.list[0], source: null }));
  datasets.list = [...datasets.list, { ...base, id: `s-${name}`, name, parents: null, plot: null, live: null, ...over }];
  return datasets.rec(`s-${name}`);
}
const unsave = (r) => (r.id === datasets.currentId ? (r.baseHist = -1) : (r.edit = 'Modified'));

await runtime.boot();

// pbmc-12k Not loaded (left clean), bladder in browser storage with unsaved changes, kidney current and clean
await open('pbmc-12k');
await open('bladder');
unsave(rec('bladder'));
await open('kidney');
const P = rec('pbmc-12k');
const B = rec('bladder');
const K = rec('kidney');
eq([datasets.notLoaded(P), B.copy != null, datasets.editOf(B), datasets.currentId, datasets.editOf(K)], [true, true, 'Modified', K.id, ''], 'set up: pbmc-12k Not loaded, bladder stored with unsaved changes, kidney current');

// ================================================================ 1. the switcher
{
  datasets.toggleMenu();
  const h = html(DatasetMenu);
  const t = text(h);
  eq((h.match(/role="menuitemradio"/g) ?? []).length, 3, 'three rows');
  ok(/aria-checked="true" aria-disabled="false" title="http:\/\/example.test\/kidney.h5ad"/.test(h), 'the current row is checked, its source the tooltip');
  has(h, '<span class="name cur">kidney</span>', 'the current name in accent text');
  eq((h.match(/class="name cur"/g) ?? []).length, 1, 'only the current one');
  const [kn, kg] = datasets.shapeOf(K);
  const fmt = (x) => x.toLocaleString('en-US');
  has(t, `kidney ${fmt(kn)} × ${fmt(kg)} · Saved`, 'line 2: "8,057 × 18,210 · Saved"');
  has(h, '<span class="amber">Unsaved changes</span>', 'line 2: amber "Unsaved changes"');
  has(t, 'pbmc-12k Not loaded', 'line 2: "Not loaded"');
  eq(datasets.rowLine(P), { shape: '', status: 'Not loaded', amber: false }, 'Not loaded: just that (never "History kept")');
  eq((h.match(/data-loc="browser"/g) ?? []).length, 3, 'a location icon on each row: this browser');
  has(h, `title="${DS_TEXT.inBrowser}"`, 'its tooltip');
  hasnt(h, 'Actions for', 'no row menu');
  hasnt(h, 'aria-haspopup', 'no ⋯');
  order(t, ['kidney', 'Open dataset…', 'Merge datasets…', 'Manage datasets…'], 'the footer');
  eq((h.match(/role="separator"/g) ?? []).length, 2, 'a divider before the footer and one before Manage datasets…');
  eq((h.match(/data-ds-item/g) ?? []).length, 6, 'the arrow keys go through the rows and the footer');
  // ↑↓ around the ends, Home, End; nothing focused yet: ↓ the first, ↑ the last; other keys are not the menu's
  eq([menuStep(0, 6, 'ArrowDown'), menuStep(5, 6, 'ArrowDown'), menuStep(0, 6, 'ArrowUp'), menuStep(3, 6, 'ArrowUp')], [1, 0, 5, 2], '↓ and ↑, around the ends');
  eq([menuStep(-1, 6, 'ArrowDown'), menuStep(-1, 6, 'ArrowUp'), menuStep(3, 6, 'Home'), menuStep(3, 6, 'End')], [0, 5, 0, 5], 'from nothing; Home and End');
  eq([menuStep(2, 6, 'Enter'), menuStep(2, 6, 'a'), menuStep(0, 0, 'ArrowDown')], [null, null, null], 'Enter is the button\'s own; an empty menu');
  // Manage datasets…: the Datasets page, the menu closes
  datasets.manage();
  eq([ui.section, datasets.menu], ['datasets', false], 'Manage datasets…: the Datasets page');
  // a click on the current row closes the menu
  datasets.toggleMenu();
  datasets.pick(K.id);
  eq(datasets.menu, false, 'the current row: closes');
  section('switcher');
}

// ================================================================ 2. the Datasets page
{
  const labels = (r) => dp.menuItems(r).map((a) => (a === 'sep' ? '—' : a.label));
  eq(labels(K), ['Open', 'Rename', 'Duplicate', '—', 'Save…', 'Export…', '—', 'Start over…', '—', 'Unload', 'Remove'], 'the ⋯ order with its dividers');
  eq(labels(P), ['Load and open', 'Rename', 'Duplicate', '—', 'Save…', 'Export…', '—', 'Start over…', '—', 'Unload', 'Remove'], 'Not loaded: "Load and open"');
  const dis = (r) => Object.fromEntries(dp.actions(r).map((a) => [a.label, a.dis]));
  const pd = dis(P);
  eq([pd.Duplicate, pd['Save…'], pd['Export…'], pd['Start over…'], pd['Load and open'], pd.Rename, pd.Remove], ['Load it first', 'Load it first', 'Load it first', 'Load it first', '', '', ''], 'Not loaded: Duplicate, Save, Export, Start over off, "Load it first"');
  eq(pd.Unload, 'Already unloaded', 'Unload off: nothing stored');
  eq([dis(K).Open, dis(K).Unload, dis(K).Remove], ['Already open', '', ''], 'the current one: Unload and Remove on');
  ok(dp.actions(K).find((a) => a.label === 'Remove').danger, 'Remove: danger');
  // the details panel (selected-state redesign): the bar and the ⋯; what doesn't apply is hidden, not disabled
  const det = (r) => {
    const d = dp.details(r);
    return [d.primary?.label ?? null, d.secondary.map((a) => a.label), d.menu.map((a) => (a === 'sep' ? '—' : a.label))];
  };
  eq(det(K), [null, ['Save…', 'Export…'], ['Duplicate', 'Start over…', '—', 'Unload', 'Remove']], 'current, clean: no Open; Save… secondary, Export…; ⋯ Duplicate, Start over…, Unload, Remove');
  const kBase = K.baseHist;
  K.baseHist = -1;
  eq(det(K), ['Save…', ['Export…'], ['Duplicate', 'Start over…', '—', 'Unload', 'Remove']], 'current, unsaved changes: Save… is the primary');
  K.baseHist = kBase;
  eq(det(B), ['Open', ['Save…', 'Export…'], ['Duplicate', '—', 'Unload', 'Remove']], 'other loaded: Open (primary), Save…, Export…; ⋯ has no Start over…');
  eq(det(P), ['Load', [], ['Remove']], 'Not loaded: Load, and a ⋯ with only Remove (Duplicate, Start over…, Unload, Save…, Export… hidden)');
  const dd = (r) => {
    const d = dp.details(r);
    return [d.primary, ...d.secondary, ...d.menu].filter((a) => a && a !== 'sep' && a.dis).map((a) => a.label);
  };
  eq([dd(K), dd(B), dd(P)], [[], [], []], 'nothing shown disabled in any of the three states');
  dp.select(P.id);
  let h = html(DatasetsPage);
  has(h, 'data-sc="btn-primary" data-ds-primary="">Load<', 'Load shown as the primary');
  hasnt(h, 'data-ds-quiet', 'no quiet links any more');
  hasnt(h, 'Load it first', 'no "Load it first" in the panel');
  eq((h.match(/data-ds-actions/g) ?? []).length, 1, 'one action bar');
  hasnt(text(h.slice(h.indexOf('data-ds-actions'))), 'Start over…', 'Not loaded: no Start over… in the panel');
  eq((h.match(/data-ds-panel-more/g) ?? []).length, 1, 'the panel ⋯');
  eq(dp.status(P), [{ text: 'Not loaded', warn: false }], 'Not loaded: the status line is just "Not loaded"');
  ok(text(h).includes(`${P.name} `) && /<td class="num" title="Not in memory">—<\/td>/.test(h), 'Memory "—"');
  // the panel ⋯ opens in place
  dp.toggleMenu(`panel:${P.id}`);
  h = html(DatasetsPage);
  has(h, `role="menu" aria-label="${DS_TEXT.rowMenu(P.name)}"`, 'the panel ⋯ menu');
  eq((h.match(/role="menuitem"/g) ?? []).length, 1, 'Not loaded: one item');
  has(h, '<button type="button" role="menuitem" class="danger">Remove</button>', 'Remove in danger');
  dp.menu = null;
  dp.select(K.id);
  dp.toggleMenu(`panel:${K.id}`);
  h = html(DatasetsPage);
  eq((h.match(/role="menuitem"/g) ?? []).length, 4, 'current: Duplicate, Start over…, Unload, Remove');
  eq((h.match(/role="separator" class="msep"/g) ?? []).length, 1, 'one divider (before Unload)');
  order(text(h), ['Duplicate', 'Start over…', 'Unload', 'Remove'], 'the panel ⋯ order');
  dp.menu = null;
  dp.select(P.id);
  dp.toggleMenu(P.id);
  h = html(DatasetsPage);
  has(h, '<button type="button" role="menuitem" class="danger">Remove</button>', 'the ⋯ Remove in danger');
  eq((h.match(/role="separator" class="msep"/g) ?? []).length, 3, 'three dividers');
  dp.menu = null;

  // bulk: the checkbox column, the header checkbox, the bar
  h = html(DatasetsPage);
  has(h, `aria-label="${DS_TEXT.selectAll}"`, 'the header checkbox');
  eq((h.match(/name="datasets-page-check"/g) ?? []).length, 3, 'a checkbox per row');
  has(h, 'data-ds-memory', 'nothing checked: the memory line');
  dp.toggleCheck(P.id);
  h = html(DatasetsPage);
  has(h, 'data-ds-bulk', 'a row checked: the bulk bar');
  hasnt(h, 'data-ds-memory=', 'it replaces the memory line');
  has(h, 'disabled="" title="Select 2 or more">Merge datasets…<', 'Merge needs 2 or more');
  dp.toggleCheck(B.id);
  h = html(DatasetsPage);
  order(text(h), ['2 selected', 'Merge datasets…', 'Unload', 'Remove', 'Clear selection'], 'the bar: "2 selected" · Merge datasets… · Unload · Remove · Clear selection');
  eq(dp.bulkBlock, { merge: '', unload: '', remove: '' }, 'two checked: all on');
  // the bar and the summary panel (selected-state redesign)
  has(h, 'class="bar bulkbar"', 'the header bar turns into the bulk bar');
  hasnt(h, '<h1>', 'the title gives way to the bar');
  has(h, 'data-sc="btn-secondary">Merge datasets…<', 'Merge datasets…: a secondary button, not ghost');
  has(h, 'class="btn btn-sm danger" data-sc="btn-secondary">Remove<', 'Remove: secondary with danger ink');
  has(h, 'class="link clear" data-sc="link">Clear selection<', 'Clear selection: a link');
  hasnt(h, 'btn-ghost', 'no ghost buttons in the bar');
  has(h, 'data-ds-summary', 'the panel is the summary');
  // the layout rules from the browser review, read from the page's CSS (no browser here)
  {
    const src = readFileSync(join(root, 'src/lib/ui/datasets/DatasetsPage.svelte'), 'utf8');
    const css = src.slice(src.indexOf('<style>'));
    const rule = (sel) => css.match(new RegExp(`(?:^|\\n)  ${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? '';
    ok(/height: 44px/.test(rule('.bar')), 'the header bar is 44 px');
    eq((css.match(/(?:^|\n)  \.bar \{/g) ?? []).length, 1, 'one .bar rule only (the meter fill once reused .bar: a green 100 % band, the table shifting in bulk mode)');
    ok(/height: 100%/.test(rule('.track .fill')), 'the memory meter fill has its own class');
    hasnt(h.slice(h.indexOf('<header')), '<h1>', 'bulk: no title, the bar alone');
    ok(/min-height: 24px/.test(rule('.link')) && /inline-flex/.test(rule('.link')), 'text links: a 24 px hit area');
    ok(/width: 28px/.test(rule('.more')) && /height: 28px/.test(rule('.more')) && /border: 0/.test(rule('.more')), 'row ⋯: quiet, borderless, 28 px');
    ok(/opacity: 0/.test(rule('.more')), 'row ⋯ hidden at rest');
    ok(/tbody tr:hover \.more,\s*tbody tr:focus-within \.more,\s*tbody tr\.on \.more/.test(css), 'row ⋯ shown on hover, focus within and the selected row');
    ok(/@media \(hover: none\) \{\s*\.more \{\s*opacity: 1/.test(css), 'row ⋯ always shown without hover');
    ok(/width: 16px/.test(rule('.chk input')) && /width: 24px/.test(rule('.chk')) && /height: 24px/.test(rule('.chk')), 'checkboxes 16 px in a 24 px hit area');
    ok(/flex-wrap: nowrap/.test(rule('.bar-acts')), 'the panel action bar is one row');
    hasnt(src.slice(0, src.indexOf('<style>')), 'class="field', 'no panel class collides with base.css .field');
    hasnt(src.slice(0, src.indexOf('<style>')), '<fieldset', 'no fieldset boxes');
    ok(/\.ds-sec \{[^}]*border-top: 1px solid var\(--sc-line-soft\)/.test(css) && !/\.ds-sec \{[^}]*border: /.test(css), 'sections: hairline separators only');
    has(html(DatasetsPage), 'class="chk"', 'a label around each checkbox');
  }
  eq(dp.bulkSummary.names, ['pbmc-12k', 'bladder'], 'summary: the names in list order');
  ok(/^2 datasets( · [\d.]+ (GB|MB))?$/.test(text(h).match(/2 datasets[^a-z]*/)?.[0].trim() ?? ''), `summary line "2 datasets · size" · ${dp.bulkSummary.line}`);
  has(text(html(DatasetsPage)), 'pbmc-12k bladder', 'the names listed');
  for (const w of ['Recent steps', 'Dataset info', 'Source', 'Open History']) hasnt(text(h.slice(h.indexOf('data-ds-summary'))), w, `no per-dataset sections: ${w}`);
  hasnt(h, 'data-ds-actions', 'no action bar in the summary');
  dp.toggleAll();
  eq([dp.checkedRecs.length, dp.allChecked], [3, true], 'the header checkbox: all');
  ok(/^3 datasets · \d+(\.\d+)?\u00a0(GB|MB)$/.test(dp.bulkSummary.line), `with a loaded one: "3 datasets · 2.1 GB" shape · ${dp.bulkSummary.line}`);
  has(html(DatasetsPage), 'name="datasets-page-check-all" checked=""', 'shown checked');
  dp.toggleAll();
  eq(dp.checkedRecs.length, 0, 'again: none');
  dp.toggleCheck(P.id);
  dp.toggleCheck(B.id);
  dp.bulkMerge();
  eq(Object.keys(datasets.merge.sel).filter((id) => datasets.merge.sel[id]).sort(), [P.id, B.id].sort(), 'Merge datasets…: the merge flow with those preselected (a Not loaded one too)');
  datasets.closeMerge();
  dp.toggleCheck(B.id);
  eq(dp.bulkBlock.unload, 'Already unloaded', 'bulk Unload of only Not loaded rows: off');
  dp.clearSelection();
  has(html(DatasetsPage), 'data-ds-memory', 'Clear selection: the memory line again');
  has(html(DatasetsPage), '<div class="bar">', 'not bulk: the same bar, untinted (44 px in both modes)');
  section('Datasets page');
}

// ================================================================ 3. Unload
{
  // unsaved: Cancel / Save… / Unload
  dp.act(B, 'Unload');
  eq(datasets.askView, { kind: 'unload', title: 'Unload bladder?', line: 'unsaved changes are lost', note: '', save: B.id }, 'unsaved: the ask');
  let h = html(DatasetDialog);
  has(text(h), 'Unload bladder? unsaved changes are lost', 'its words');
  order(text(h), ['Cancel', 'Save…', 'Unload'], 'Cancel / Save… / Unload');
  has(h, 'data-sc="btn-danger">Unload<', 'Unload in danger');
  await datasets.saveFromAsk(B.id);
  eq([datasets.dialog, s3save.form?.id], [null, B.id], 'Save…: the Save dialog on it, the ask closes');
  s3save.close();
  datasets.unload(B.id);
  datasets.closeDialog();
  eq([datasets.dialog, B.copy != null], [null, true], 'Cancel: nothing changes');
  datasets.unload(B.id);
  await datasets.doUnload();
  eq([datasets.notLoaded(B), B.copy, datasets.editOf(B), datasets.currentId], [true, null, '', K.id], 'unloaded: Not loaded, the copy gone, the current one stays');
  ok(/^Unloaded bladder · [\d.]+ (GB|MB) freed$/.test(lastToast()), `toast "Unloaded bladder · 0.4 GB freed" · ${lastToast()}`);
  // saved: no ask; the current one: the next loaded one becomes current
  await open('liver'); // kidney left clean: Not loaded
  unsave(rec('liver'));
  await open('lung'); // liver stored with unsaved changes
  const L = rec('liver');
  const G = rec('lung');
  eq(datasets.unload(G.id) instanceof Promise, true, 'saved: no ask');
  await until(() => idle() && datasets.currentId === L.id, 'switched to liver');
  ok(/^Unloaded lung · [\d.]+ (GB|MB) freed · switched to liver$/.test(lastToast()), `toast " · switched to liver" · ${lastToast()}`);
  eq(datasets.notLoaded(G), true, 'lung Not loaded');
  // the current one, none loaded left: the empty state
  ui.goto('datasets');
  datasets.unload(L.id);
  eq(datasets.askView.line, 'unsaved changes are lost', 'liver asks');
  await datasets.doUnload();
  eq([datasets.none, datasets.loader, datasets.notLoaded(L), ui.section], [true, true, true, 'datasets'], 'none loaded left: the empty state (the page stays)');
  ok(/^Unloaded liver · [\d.]+ (GB|MB) freed$/.test(lastToast()), `no "switched to" · ${lastToast()}`);

  // several: unsaved only
  await open('ileum');
  unsave(rec('ileum'));
  await open('colon');
  unsave(rec('colon'));
  await open('heart');
  const three = ['ileum', 'colon', 'heart'].map((x) => rec(x).id);
  datasets.unload(three);
  eq(datasets.askView, { kind: 'unload', title: 'Unload 3 datasets?', line: "2 have unsaved changes · they're lost", note: '', save: null }, 'several: "Unload 3 datasets? · 2 have unsaved changes · they\'re lost"');
  h = html(DatasetDialog);
  order(text(h), ['Cancel', 'Unload'], 'Cancel / Unload');
  hasnt(text(h), 'Save…', 'no Save… for several');
  await datasets.doUnload();
  ok(/^Unloaded 3 datasets · [\d.]+ (GB|MB) freed$/.test(lastToast()), `toast "Unloaded 3 datasets · 2.1 GB freed" · ${lastToast()}`);
  eq([datasets.none, three.every((id) => datasets.notLoaded(datasets.rec(id)))], [true, true], 'all three Not loaded; none loaded: the empty state');

  // a merged dataset (no source): its own ask, it leaves the list
  datasets.pick(P.id);
  await until(() => idle() && datasets.currentId === P.id, 'pbmc-12k loaded');
  P.bytes = 0.2e9;
  K.bytes = 0.2e9;
  datasets.openMerge([P.id, K.id]);
  datasets.setMerge({ vals: { [P.id]: 'A', [K.id]: 'B' }, name: 'merged-1' });
  await datasets.previewMerge();
  await datasets.createMerge();
  await until(() => idle() && datasets.current?.name === 'merged-1', 'merged-1');
  const M = datasets.current;
  datasets.unload(M.id);
  eq(datasets.askView, { kind: 'unload', title: 'Unload merged-1?', line: 'it has no source file, so it leaves the list · save it first to keep it', note: '', save: M.id }, 'no source: the ask, Save… offered');
  order(text(html(DatasetDialog)), ['Cancel', 'Save…', 'Unload'], 'Cancel / Save… / Unload');
  // several with no source among them: counted, only the clauses that apply
  const X = stand('x-unsaved', { source: { kind: 'url', url: 'http://example.test/x.h5ad' }, copy: 1e8, edit: 'Modified' });
  const Y = stand('y-saved', { source: { kind: 'url', url: 'http://example.test/y.h5ad' }, copy: 1e8, edit: 'Saved' });
  datasets.unload([M.id, X.id, Y.id]);
  eq([datasets.askView.title, datasets.askView.line], ['Unload 3 datasets?', '1 has unsaved changes · 1 has no source file and leaves the list'], 'several: "1 has unsaved changes · 1 has no source file and leaves the list"');
  datasets.unload([M.id, Y.id]);
  eq(datasets.askView.line, '1 has no source file and leaves the list', 'no unsaved among them: that clause only');
  datasets.unload([X.id, Y.id]);
  eq(datasets.askView.line, "1 has unsaved changes · they're lost", 'no source-less among them: the unsaved clause');
  eq(datasets.unload([Y.id]) instanceof Promise, true, 'saved only: no ask');
  await until(() => datasets.notLoaded(Y), 'y unloaded');
  datasets.list = datasets.list.filter((d) => d !== X && d !== Y);
  // a single one: "Unloaded merged-1 · removed from the list"
  datasets.unload(M.id);
  await datasets.doUnload();
  eq([datasets.list.includes(M), lastToast()], [false, 'Unloaded merged-1 · removed from the list'], 'merged-1 left the list, its toast');
  section('Unload');
}

// ================================================================ 3b. saved where it reads again: the file is its source
{
  datasets.pick(P.id);
  await until(() => idle() && datasets.currentId === P.id, 'pbmc-12k loaded');
  P.bytes = 0.2e9;
  datasets.openMerge([P.id, K.id]);
  datasets.setMerge({ vals: { [P.id]: 'A', [K.id]: 'B' }, name: 'merged-2' });
  await datasets.previewMerge();
  await datasets.createMerge();
  await until(() => idle() && datasets.current?.name === 'merged-2', 'merged-2');
  const M = datasets.current;
  // the S3 save's success path: Saved (the export hooks), then the saved file is its source
  for (const hk of steps.exportedHooks) hk();
  const src = { kind: 'url', url: 'http://s3.test/bucket/out/merged-2.h5ad', name: 'merged-2.h5ad' };
  datasets.savedAs(M.id, src);
  eq([M.source?.url, dataset.source?.url, datasets.editOf(M)], [src.url, src.url, 'Saved'], 'Save sets the source (the record and the open dataset), Saved');
  datasets.savedAs(M.id, { kind: 'url', url: 'http://s3.test/other.h5ad' });
  eq(M.source.url, src.url, 'a dataset with a source keeps its own');
  eq(datasets.unload(M.id) instanceof Promise, true, 'saved, a source: no ask');
  await until(() => idle() && datasets.notLoaded(M), 'merged-2 unloaded');
  eq([datasets.list.includes(M), datasets.rowLine(M).status], [true, 'Not loaded'], 'it stays listed, Not loaded like any other');
  section('Save sets the source');
}

// ================================================================ 4. Remove
{
  datasets.pick(P.id);
  await until(() => idle() && datasets.currentId === P.id, 'pbmc-12k current');
  await open('spleen');
  unsave(rec('spleen')); // stored when left: loaded
  await open('thymus');
  const S = rec('spleen');
  const T = rec('thymus');
  // clean: Cancel / Remove
  S.edit = '';
  datasets.remove(S.id);
  eq(datasets.askView, { kind: 'remove', title: 'Remove spleen?', line: "its History and restore points go too · the file itself isn't touched", note: '', save: null }, 'Remove: always asks');
  let h = html(DatasetDialog);
  order(text(h), ['Cancel', 'Remove'], 'Cancel / Remove');
  hasnt(text(h), 'Save…', 'no Save… without unsaved changes');
  has(h, 'data-sc="btn-danger">Remove<', 'Remove in danger');
  datasets.closeDialog();
  eq(datasets.list.includes(S), true, 'Cancel: still listed');
  // unsaved: its clause and Save…
  unsave(T);
  datasets.remove(T.id);
  eq(datasets.askView.line, "its History and restore points go too · the file itself isn't touched · unsaved changes are lost", 'unsaved: " · unsaved changes are lost"');
  order(text(html(DatasetDialog)), ['Cancel', 'Save…', 'Remove'], 'Cancel / Save… / Remove');
  // the current one: switches as in Unload (the next loaded after it, around the end)
  await datasets.doRemove();
  await until(() => idle() && !datasets.list.includes(T), 'thymus removed');
  eq([datasets.current?.name, lastToast(), toasts.msgs.at(-1).act ?? null], ['spleen', 'Removed thymus · switched to spleen', null], 'switched to the next loaded; no Undo');
  // several
  const ids = ['spleen', 'ileum', 'colon'].map((x) => rec(x).id);
  datasets.remove(ids);
  eq(datasets.askView, { kind: 'remove', title: 'Remove 3 datasets?', line: "their History and restore points go too · the files aren't touched", note: '', save: null }, 'several: the ask');
  await datasets.doRemove();
  await until(() => idle() && !datasets.list.some((d) => ids.includes(d.id)), 'three removed');
  ok(/^Removed 3 datasets( · switched to .+)?$/.test(lastToast()), `toast "Removed 3 datasets" · ${lastToast()}`);
  section('Remove');
}

// ================================================================ 5. a Not loaded row clicked
{
  // passes: loads at once, chip "Loading pbmc-12k"
  await open('marrow');
  eq([datasets.notLoaded(P), datasets.sizeLevel(P)], [true, 'ok'], 'pbmc-12k Not loaded, its size check passes');
  const chips = [];
  const tick = setInterval(() => steps.job.dataset?.chip && chips.push(steps.job.dataset.chip), 2);
  datasets.pick(P.id);
  eq(datasets.dialog, null, 'no ask');
  await until(() => idle() && datasets.currentId === P.id, 'pbmc-12k loaded');
  clearInterval(tick);
  eq([chips.includes('Loading pbmc-12k'), lastToast()], [true, 'Switched to pbmc-12k'], 'chip "Loading pbmc-12k", then switched');

  // warns: the size check dialog as on first open, then it loads into the same row
  await open('near');
  const N = rec('near');
  await open('marrow2');
  eq([datasets.notLoaded(N), datasets.sizeLevel(N)], [true, 'warn'], 'near: Not loaded, its size check warns');
  datasets.pick(N.id);
  await until(() => dataset.pending?.phase === 'check', 'the size check');
  eq([datasets.loaderOpen, dataset.pending.source.url, datasets.currentId === N.id], [true, 'http://example.test/near.h5ad', false], 'the size check dialog over the loader, nothing loaded yet');
  await openPending(null);
  await until(() => idle() && datasets.current?.name === 'near', 'near opened');
  eq([datasets.currentId, datasets.list.filter((d) => d.name.startsWith('near')).length], [N.id, 1], 'loaded into the same row');

  // a picked file gone: "Can't load gone · source file not found" with "Locate file…"
  const gone = { name: 'gone.h5ad', size: 10, lastModified: 0, slice: () => ({ arrayBuffer: () => Promise.reject(new Error('NotFoundError')) }) };
  const Z = stand('gone', { source: { kind: 'file', file: gone }, copy: null, edit: '', info: null, bytes: 1e8 });
  datasets.toggleMenu();
  datasets.pick(Z.id);
  await until(() => toasts.msgs.at(-1)?.act?.label === 'Locate file…', 'the source-gone error');
  eq([lastToast(), datasets.dialog, datasets.menu, datasets.stateOf(Z)], ["Can't load gone · source file not found", null, false, 'source-missing'], 'the error names the dataset; its row is marked');
  // a URL whose load finds nothing keeps the ask: the original file isn't available, Remove and Open…
  const Y = stand('away', { source: { kind: 'url', url: 'http://example.test/away.h5ad' }, copy: null, edit: '', info: null, bytes: 1e8 });
  datasets.dialog = { kind: 'gone', id: Y.id };
  eq([datasets.askView.title, datasets.askView.line], ["Can't load away", "the original file isn't available · Remove also drops its History"], 'the source-gone ask');
  order(text(html(DatasetDialog)), ["Can't load away", "the original file isn't available · Remove also drops its History", 'Cancel', 'Remove', 'Open…'], 'Cancel, Remove and Open…');
  datasets.goneOpen();
  eq([datasets.dialog, datasets.loaderOpen], [null, true], 'Open…: the loader');
  datasets.loaderOpen = false;
  datasets.dialog = { kind: 'gone', id: Y.id };
  await datasets.doRemove();
  eq([datasets.list.includes(Y), lastToast()], [false, 'Removed away'], 'Remove: it leaves the list');
  section('Not loaded clicked');
}

void memoryPage;
console.log(`\n${n} checks passed`);
process.exit(0);
