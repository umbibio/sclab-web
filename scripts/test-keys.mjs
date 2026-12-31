// Keyboard handling shared across the app (src/lib/util/keys.ts): the one Mac detector and the key labels, which targets
// count as typing / interactive, the path-drawing keys (plain Enter finishes, Mod+Enter is left to the step's Run, not
// on a button), the Mod+K guard StepRow and ViewCatalog share, and Escape in the Select tab's Label panel (a lasso drag
// goes first). Plus source checks that the fixes stay wired: one detector, the grid's synchronous preventDefault, the
// Scatter's drag flag, one Mod+K guard.
// The keyboard shortcuts list (src/lib/util/shortcuts.ts, docs/contracts/keyboard-shortcuts.md): its groups and rows,
// the keys on a Mac and elsewhere, the filter and the tooltip hints; the ? key; the one Mod+click rule (opens / intersects,
// never Ctrl on a Mac); the legend's click with the modifiers and the selection mode; the 3D drag (no Mod+drag zoom) and
// the pinch; the keyboard reorder pattern and its messages (util/reorder.ts). Source checks keep the surfaces wired.
// Synthetic data only. Node strips the TypeScript types itself.
//
//   node scripts/test-keys.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { colorKeyOk, isCatalogToggle, isColorKey, isGeneSearchKey, isHelpKey, isInteractiveTarget, isInvertKey, isMac, isModClick, isPlainKey, isTypingTarget, keyLabel, labelEscape, modLabel, overlayOpen, pathKey, plotKeyBlocked } from '../src/lib/util/keys.ts';
import { filterShortcuts, keyHint, KEYS, keyParts, keysText, RESERVED_KEYS, SINGLE_KEY_IDS, SHORTCUT_GROUPS, SHORTCUTS_TEXT, withKeys } from '../src/lib/util/shortcuts.ts';
import { COLOR_PICK_TEXT, colorCut, PICK_GAP, PICK_W, pickAnchor, pickAria, pickChoice, pickIsCurrent, pickKey, pickList, pickMeta, pickSaid } from '../src/lib/plot/colorPick.ts';
import { gapSlot, grabSlot, REORDER_TEXT, reorderBlur, reorderKey, slotAt, slotIsNoop, slotTarget } from '../src/lib/util/reorder.ts';
import { moveRow } from '../src/lib/state/columns.ts';
import { dragMode, wheelZoom } from '../src/lib/plot/camera3d.ts';
import { NAV_TEXT } from '../src/lib/state/nextStep.ts';
import { hintIdle, legendPick, modeLabel, opOf, SEL_MODE_TEXT, SEL_MODES } from '../src/lib/plot/selKeys.ts';
import { NA_CAT } from '../src/lib/plot/scaleText.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const eq = (a, b, m) => (assert.deepEqual(a, b, m), n++);
const ok = (c, m) => (assert.ok(c, m), n++);

// ---- one Mac detector: userAgentData.platform, then platform, then userAgent (the first one present)
eq(isMac({ platform: 'MacIntel' }), true, 'MacIntel');
eq(isMac({ userAgentData: { platform: 'macOS' }, platform: '' }), true, 'userAgentData first');
eq(isMac({ userAgentData: { platform: 'Windows' }, platform: 'MacIntel' }), false, 'userAgentData wins over platform');
eq(isMac({ platform: 'Linux x86_64' }), false, 'Linux');
eq(isMac({ platform: 'Win32' }), false, 'Windows');
eq(isMac({ platform: 'iPhone' }), true, 'iPhone');
eq(isMac({ platform: 'iPad' }), true, 'iPad');
eq(isMac({ platform: '', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15' }), true, 'iPadOS 13+ (desktop UA): Macintosh');
eq(isMac({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/120.0' }), false, 'user agent: Linux');
eq(isMac(undefined), false, 'no navigator: not a Mac');
eq([isMac({ platform: 'MacIntel' }), isMac({ platform: 'Linux x86_64' })].map((m) => modLabel(m)), ['⌘', 'Ctrl'], 'modLabel');
eq([true, false].map((m) => [keyLabel('mod', m), keyLabel('alt', m), keyLabel('shift', m)].join(' ')), ['⌘ ⌥ ⇧', 'Ctrl Alt Shift'], 'key labels');
eq([NAV_TEXT.runKeys(isMac({ platform: 'MacIntel' })), NAV_TEXT.runKeys(isMac({ platform: 'Win32' }))], ['⌘↵', 'Ctrl+Enter'], 'the step panel\'s Run tooltips use it');
eq([hintIdle(true), hintIdle(false)], ['Drag to select · ⇧ add · ⌥ subtract · ⌘ intersect', 'Drag to select · Shift add · Alt subtract · Ctrl intersect'], 'the selection hint uses it');
eq([opOf({ shiftKey: false, altKey: false, ctrlKey: false, metaKey: true }, true), opOf({ shiftKey: false, altKey: false, ctrlKey: true, metaKey: false }, false)], ['and', 'and'], 'intersect: ⌘ on a Mac, Ctrl elsewhere');

// ---- targets (fake elements: closest() answers for the selectors of their own kind)
const el = (...kinds) => ({ closest: (sel) => (sel.split(',').map((s) => s.trim()).some((s) => kinds.includes(s)) ? {} : null), getAttribute: () => null });
const input = el('input');
const button = el('button');
const link = el('a[href]');
const plot = el();
eq([input, button, link, plot].map(isTypingTarget), [true, false, false, false], 'typing: fields only');
eq([input, button, link, plot].map(isInteractiveTarget), [true, true, true, false], 'interactive: fields, buttons, links');
eq([isTypingTarget(null), isInteractiveTarget(undefined)], [false, false], 'no target');

// ---- path drawing
const key = (k, o = {}) => ({ key: k, target: plot, ...o });
eq(pathKey(key('Enter'), 3), 'finish', 'plain Enter finishes');
eq(pathKey(key('Enter'), 2), null, 'under 3 vertices: nothing');
eq(pathKey(key('Enter', { ctrlKey: true }), 5), null, 'Ctrl+Enter is the step\'s Run, not the path\'s');
eq(pathKey(key('Enter', { metaKey: true }), 5), null, 'Cmd+Enter likewise');
eq(pathKey(key('Enter', { ctrlKey: true, shiftKey: true }), 5), null, 'Mod+Shift+Enter likewise');
eq(pathKey(key('Enter', { shiftKey: true }), 5), null, 'Shift+Enter: not plain');
eq(pathKey(key('Enter', { altKey: true }), 5), null, 'Alt+Enter: not plain');
eq(pathKey(key('Enter', { target: button }), 5), null, 'Enter on a button is the button\'s');
eq(pathKey(key('Enter', { target: link }), 5), null, 'Enter on a link is the link\'s');
eq(pathKey(key('Enter', { target: input }), 5), null, 'Enter in a field is the field\'s');
eq(pathKey(key('Enter', { isComposing: true }), 5), null, 'IME composition');
eq(pathKey(key('Escape'), 0), 'abandon', 'Escape abandons');
eq(pathKey(key('Escape', { target: button }), 0), 'abandon', 'Escape on a button still abandons');
eq(pathKey(key('Escape', { target: input }), 0), null, 'Escape in a field is the field\'s');
eq(pathKey(key('a'), 5), null, 'other keys');

// ---- Mod+K, StepRow and ViewCatalog's one guard
const k = (o = {}) => ({ key: 'k', ctrlKey: true, target: plot, ...o });
eq(isCatalogToggle(k()), true, 'Ctrl+K');
eq(isCatalogToggle(k({ ctrlKey: false, metaKey: true, key: 'K' }), true), true, 'Cmd+K on a Mac');
eq(isCatalogToggle(k(), true), false, 'Ctrl+K on a Mac: not Mod');
eq(isCatalogToggle(k({ ctrlKey: false, metaKey: true })), false, 'the Windows key + K elsewhere: not Mod');
eq(isCatalogToggle(k({ ctrlKey: false })), false, 'K alone');
eq(isCatalogToggle(k({ repeat: true })), false, 'not a repeat');
eq(isCatalogToggle(k({ shiftKey: true })), false, 'not with Shift');
eq(isCatalogToggle(k({ target: input })), false, 'not while typing elsewhere');
eq(isCatalogToggle(k({ target: { ...input, getAttribute: (a) => (a === 'data-catalog-input' ? '1' : null) } })), true, 'in the catalog\'s own search: yes');
eq(isCatalogToggle(k({ target: button })), true, 'on a button: yes');

// ---- Escape and the Label panel
const open = { labelOpen: true, dragging: false, catOpen: false, dialog: false };
eq(labelEscape({ key: 'Escape' }, open), true, 'closes the panel');
eq(labelEscape({ key: 'Escape' }, { ...open, dragging: true }), false, 'a lasso being dragged: Escape drops that first');
eq(labelEscape({ key: 'Escape' }, { ...open, dragging: false }), true, 'the next Escape closes the panel');
eq(labelEscape({ key: 'Escape' }, { ...open, labelOpen: false }), false, 'panel closed');
eq(labelEscape({ key: 'Escape', defaultPrevented: true }, open), false, 'already handled');
eq(labelEscape({ key: 'Escape' }, { ...open, catOpen: true }), false, 'the catalog takes it');
eq(labelEscape({ key: 'Escape' }, { ...open, dialog: true }), false, 'a dialog takes it');
eq(labelEscape({ key: 'Enter' }, open), false, 'other keys');

// ---- the shortcuts list: the spec's groups and rows, in order, verbatim
const spec = readFileSync(join(root, 'docs/contracts/keyboard-shortcuts.md'), 'utf8');
const specGroups = [...spec.split('\n## ').slice(1)].map((b) => {
  const [head, ...lines] = b.split('\n');
  const rows = lines.filter((l) => l.startsWith('| ') && !l.startsWith('| Action') && !l.startsWith('| ---')).map((l) => l.slice(2, -2).split(' | '));
  return { head, rows };
}).filter((g) => g.rows.length);
eq(SHORTCUT_GROUPS.map((g) => (g.note ? `${g.title} (${g.note})` : g.title)), specGroups.map((g) => g.head), 'groups: the spec\'s, in order, with their notes');
eq(SHORTCUT_GROUPS.map((g) => g.rows.map((r) => [r.action, r.keys])), specGroups.map((g) => g.rows), 'rows: the spec\'s actions and keys, in order, verbatim');
eq(SHORTCUT_GROUPS.find((g) => g.id === 'selection').foot, 'Note: the modifier can change during a drag.', 'Selection: its note');
eq(SHORTCUTS_TEXT.foot, "Shortcuts don't work while typing in a field, except in the Sample editor", 'the footer line');
const row = (action) => SHORTCUT_GROUPS.flatMap((g) => g.rows).find((r) => r.action === action).keys;
// Mac: ⌘ ⌥ ⇧ ⌃ ↵, no "+" between keys; elsewhere Ctrl+Shift+Enter; a modifier with the mouse "Shift + drag"
eq([true, false].map((m) => keysText(row('Run or queue this step'), m)), ['⌘↵', 'Ctrl+Enter'], 'keys: Mod+Enter');
eq([true, false].map((m) => keysText(row('Run or queue, then open the next step'), m)), ['⇧⌘↵', 'Ctrl+Shift+Enter'], 'keys: Mod+Shift+Enter');
eq([true, false].map((m) => keysText(row('Open the step catalog'), m)), ['⌘K', 'Ctrl+K'], 'keys: Mod+K');
eq([true, false].map((m) => keysText(row('Add to the selection'), m)), ['⇧ + drag · ⇧ + click', 'Shift + drag · Shift + click'], 'keys: mouse with a modifier');
eq([true, false].map((m) => keysText(row('Remove from the selection'), m)), ['⌥ + drag · ⌥ + click', 'Alt + drag · Alt + click'], 'keys: Alt');
eq([true, false].map((m) => keysText(row('Keep only the overlap'), m)), ['⌘ + drag · ⌘ + click', 'Ctrl + drag · Ctrl + click'], 'keys: Mod with the mouse');
eq([true, false].map((m) => keysText(row('Choose'), m)), ['↵', 'Enter'], 'keys: Enter');
eq(keysText(row('Previous step / next step'), true), '[ / ]', 'keys: [ and ], the "/" between them a separator');
eq(keysText(row('Search genes'), false), '/', 'keys: the / key itself');
eq(keyParts(row('Move a queued step'), false), [{ k: 'Space' }, { t: ', then ' }, { k: '↑' }, { t: ' ' }, { k: '↓' }, { t: ', then ' }, { k: 'Space' }], 'parts: chips and the text between them');
eq(keyParts(row("Select a category's cells"), true).filter((p) => 'k' in p).map((p) => p.k), ['Click', '⇧', '⌥', '⌘'], 'parts: the modifiers inside a note are chips too');
const allMac = SHORTCUT_GROUPS.flatMap((g) => g.rows.map((r) => keysText(r.keys, true))).join(' ');
ok(!/Ctrl|\bMod\b|Enter\b/.test(allMac), 'Mac: no Ctrl (never Ctrl+click), no "Mod", Enter as ↵');
ok(/⌘ \+ click/.test(allMac) && !/⌃/.test(allMac), 'Mac: Mod+click is ⌘ + click');
const allPc = SHORTCUT_GROUPS.flatMap((g) => g.rows.map((r) => keysText(r.keys, false))).join(' ');
ok(!/[⌘⌥⇧⌃↵]|\bMod\b/.test(allPc), 'elsewhere: words, no Mac symbols, no "Mod"');
// the filter: actions and keys as drawn
eq(filterShortcuts('zoom', false).map((g) => [g.id, g.rows.map((r) => r.action)]), [['plot', ['Zoom', '3D: zoom']]], 'filter: an action');
eq(filterShortcuts('⌘K', true).flatMap((g) => g.rows.map((r) => r.action)), ['Open the step catalog'], 'filter: keys as drawn on a Mac');
eq(filterShortcuts('ctrl+k', false).flatMap((g) => g.rows.map((r) => r.action)), ['Open the step catalog'], 'filter: keys as drawn elsewhere');
eq(filterShortcuts('workflows', false).map((g) => g.id), ['workflows'], 'filter: a group\'s name keeps its rows');
eq(filterShortcuts('nothing like this', false), [], 'filter: no match (the dialog says "No shortcuts match")');
eq(filterShortcuts('  ', false).length, SHORTCUT_GROUPS.length, 'filter: empty shows all');
// tooltip hints: label · keys, from the same data
eq([withKeys('Run', 'run', true), withKeys('Run', 'run', false)], ['Run · ⌘↵', 'Run · Ctrl+Enter'], 'hint: "Run · ⌘↵"');
eq([withKeys('Clear selection', 'close', true), withKeys('Search genes', 'geneSearch', false)], ['Clear selection · Esc', 'Search genes · /'], 'hint: Esc, /');
eq(KEYS.help, row('Show keyboard shortcuts'), 'the hints and the list share the keys');

// ---- the ? key: not while typing, not with Ctrl / ⌘ / Alt
eq(isHelpKey({ key: '?', shiftKey: true, target: plot }), true, '? opens the list');
eq(isHelpKey({ key: '?', shiftKey: true, target: button }), true, '? on a button too');
eq(isHelpKey({ key: '?', target: input }), false, '? in a field types');
eq([isHelpKey({ key: '?', ctrlKey: true, target: plot }), isHelpKey({ key: '?', metaKey: true, target: plot }), isHelpKey({ key: '?', altKey: true, target: plot })], [false, false, false], '? with Ctrl / ⌘ / Alt: not ours');
eq([isHelpKey({ key: '?', repeat: true, target: plot }), isHelpKey({ key: '/', target: plot }), isHelpKey({ key: '?', defaultPrevented: true, target: plot })], [false, false, false], 'a repeat, /, a key taken: no');

// ---- one Mod+click rule: ⌘ on a Mac (Ctrl+click is a right click there), Ctrl elsewhere
eq([isModClick({ metaKey: true }, true), isModClick({ ctrlKey: true }, true)], [true, false], 'Mac: ⌘+click, never Ctrl+click');
eq([isModClick({ ctrlKey: true }, false), isModClick({ metaKey: true }, false)], [true, false], 'elsewhere: Ctrl+click');
const none = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };
eq([opOf({ ...none, ctrlKey: true }, true), opOf({ ...none, metaKey: true }, false)], ['set', 'set'], 'intersect: no Ctrl on a Mac, no ⌘ elsewhere');

// ---- the legend: a click selects the category's cells, Shift adds, Alt removes, Mod keeps the overlap
const leiden = { kind: 'categorical', column: 'leiden', codes: Uint8Array.from([0, 1, 1, 2, 0, 1]), categories: ['0', '1', '2'], counts: [2, 3, 1], na_code: 255, n_na: 0 };
const lp = (o, mac = false, mode) => legendPick('leiden', leiden, 1, { ...none, ...o }, { mac, mode });
eq(Array.from(lp({}).cells), [0, 1, 1, 0, 0, 1], 'legend: the category\'s cells');
eq([lp({}).shape.type, lp({}).shape.column, lp({}).shape.values], ['cats', 'leiden', ['1']], 'legend: as a category of the column (as code: isin)');
eq([lp({}).op, lp({ shiftKey: true }).op, lp({ altKey: true }).op, lp({ ctrlKey: true }).op], ['set', 'add', 'sub', 'and'], 'legend: click / Shift / Alt / Ctrl elsewhere');
eq([lp({ metaKey: true }, true).op, lp({ ctrlKey: true }, true).op], ['and', 'set'], 'legend on a Mac: ⌘ keeps the overlap, Ctrl does nothing');
eq(legendPick('leiden', leiden, 7, none), null, 'legend: no such category');

// the NA row (code NA_CAT): the cells without a value, as a category row; a category named "NA" is another row
const gaps = { kind: 'categorical', column: 'phase', codes: Uint8Array.from([0, 255, 1, 255, 0, 1]), categories: ['G1', 'NA'], counts: [2, 2], na_code: 255, n_na: 2 };
const na = (o, mac = false, mode, bool) => legendPick('phase', gaps, NA_CAT, { ...none, ...o }, { mac, mode, bool });
eq(Array.from(na({}).cells), [0, 1, 0, 1, 0, 0], 'NA row: the cells without a value');
eq([na({}).shape.column, na({}).shape.values, na({}).shape.missing, na({}).shape.text], ['phase', [], true, 'phase is NA'], 'NA row: a missing shape, no value');
eq([na({}).op, na({ shiftKey: true }).op, na({ altKey: true }).op, na({ ctrlKey: true }).op, na({}, false, 'sub').op], ['set', 'add', 'sub', 'and', 'sub'], 'NA row: the modifiers and the mode');
const lit = legendPick('phase', gaps, 1, none);
eq([lit.shape.values, lit.shape.missing, lit.shape.text, Array.from(lit.cells)], [['NA'], undefined, 'phase = "NA"', [0, 0, 1, 0, 0, 1]], 'a category named "NA" beside missing values: a value, quoted');
eq(legendPick('phase', { ...gaps, codes: Uint8Array.from([0, 1, 1, 0, 0, 1]), n_na: 0 }, 1, none).shape.text, 'phase = NA', 'no missing value in the column: "NA" is a value like any');
const flag = legendPick('is_doublet', { ...gaps, categories: ['False', 'True'] }, NA_CAT, none, { bool: true });
eq([flag.shape.bool, flag.shape.values, flag.shape.missing, Array.from(flag.cells)], [true, [], true, [0, 1, 0, 1, 0, 0]], 'a boolean column: the same');

// ---- the selection mode menu: Replace / Add / Remove / Overlap, the keys still override
eq(SEL_MODES.map((m) => [m.op, m.label]), [['set', 'Replace'], ['add', 'Add'], ['sub', 'Remove'], ['and', 'Overlap']], 'mode menu: its choices');
eq(['set', 'add', 'sub', 'and'].map((m) => opOf(none, false, m)), ['set', 'add', 'sub', 'and'], 'mode: no key held, the mode');
eq([opOf({ ...none, altKey: true }, false, 'add'), opOf({ ...none, shiftKey: true }, false, 'sub'), opOf({ ...none, ctrlKey: true }, false, 'add')], ['sub', 'add', 'and'], 'mode: the keys override it');
eq([lp({}, false, 'sub').op, lp({ shiftKey: true }, false, 'sub').op], ['sub', 'add'], 'mode: the legend takes it too');
eq([SEL_MODE_TEXT.tip('set'), SEL_MODE_TEXT.tip('and'), modeLabel('sub')], ['Selection mode', 'Mode: Overlap · next drag only', 'Remove'], 'mode: tooltip and label');

// ---- 3D: no Mod+drag zoom; zoom is the wheel, middle-drag, a pinch (a ctrlKey wheel)
const btn = (button, o = {}) => ({ button, shiftKey: false, ctrlKey: false, metaKey: false, ...o });
eq([dragMode(btn(0)), dragMode(btn(0, { ctrlKey: true })), dragMode(btn(0, { metaKey: true }))], ['orbit', 'orbit', 'orbit'], '3D: Ctrl / ⌘+drag rotates (no zoom)');
eq([dragMode(btn(1)), dragMode(btn(2)), dragMode(btn(0, { shiftKey: true }))], ['zoom', 'pan', 'pan'], '3D: middle-drag zooms, right- or Shift+drag pans');
const wz = (deltaY, ctrlKey = false, deltaMode = 0) => wheelZoom({ deltaY, deltaMode, ctrlKey });
ok(wz(100) > 1 && wz(-100) < 1, '3D: the wheel zooms (down: out)');
ok(wz(4, true) > 1 && wz(-4, true) < 1 && Math.abs(Math.log(wz(4, true))) > Math.abs(Math.log(wz(4))), '3D: a pinch (ctrlKey wheel) zooms, stronger per delta');
eq([wz(0.2), wz(0)], [null, null], '3D: a sub-pixel wheel is no zoom step');

// ---- keyboard reorder: focus, Space picks up, arrows move, Space / Enter drops, Esc cancels; announced
const K = (key, o = {}) => ({ key, ...o });
const at = (index, axis = 'x') => ({ index, count: 4, axis, label: 'UMAP' });
let r = reorderKey(null, K(' '), at(1));
eq([r.kind, r.grab, r.say], ['pickup', { from: 1, to: 1 }, 'Picked up · UMAP, position 2 of 4'], 'Space picks up');
eq(reorderKey(null, K('ArrowRight'), at(1)), null, 'an arrow without a grab: not ours (no Alt+arrow move)');
eq(reorderKey(null, K('ArrowRight', { altKey: true }), at(1)), null, 'Alt+→: nothing any more');
eq(reorderKey(null, K(' ', { shiftKey: true }), at(1)), null, 'Shift+Space: not a pick-up');
eq(reorderKey(null, K(' '), { ...at(0), count: 1 }), null, 'one item: nothing to move');
r = reorderKey(r.grab, K('ArrowRight'), at(1));
eq([r.kind, r.grab, r.say], ['move', { from: 1, to: 2 }, 'UMAP, position 3 of 4'], '→ moves: "UMAP, position 3 of 4"');
r = reorderKey(r.grab, K('ArrowRight'), at(1));
eq([r.grab, r.say], [{ from: 1, to: 3 }, 'UMAP, position 4 of 4'], '→ again');
const end = reorderKey(r.grab, K('ArrowRight'), at(1));
eq([end.kind, end.grab, end.say], ['hold', { from: 1, to: 3 }, ''], 'at the end: stays, nothing said');
eq(reorderKey(r.grab, K('ArrowDown'), at(1)).kind, 'hold', 'the other axis is held while picked up (no menu, no scroll)');
eq(grabSlot(r.grab), 4, 'the drop mark: after the last');
eq([grabSlot({ from: 2, to: 0 }), grabSlot({ from: 1, to: 1 }), grabSlot(null)], [0, -1, -1], 'the drop mark: before, none');
const dr = reorderKey(r.grab, K(' '), at(1));
eq([dr.kind, dr.grab, dr.from, dr.to, dr.say], ['drop', null, 1, 3, 'Dropped · UMAP, position 4 of 4'], 'Space drops');
eq(reorderKey({ from: 1, to: 0 }, K('Enter'), at(1)).say, 'Dropped · UMAP, position 1 of 4', 'Enter drops too');
const cx = reorderKey({ from: 1, to: 3 }, K('Escape'), at(1));
eq([cx.kind, cx.grab, cx.say], ['cancel', null, 'Move canceled · UMAP, position 2 of 4'], 'Esc cancels: back where it was');
eq(reorderBlur({ from: 1, to: 3 }, { count: 4, label: 'UMAP' }).say, 'Move canceled · UMAP, position 2 of 4', 'focus leaving cancels');
eq(reorderBlur(null, { count: 4, label: 'UMAP' }), null, 'focus leaving with nothing picked up: nothing');
const y = reorderKey({ from: 2, to: 2 }, K('ArrowUp'), at(2, 'y'));
eq([y.kind, y.grab], ['move', { from: 2, to: 1 }], 'a vertical list (the queue): ↑ ↓');
eq(reorderKey({ from: 0, to: 0 }, K(' '), at(2)).kind, 'pickup', 'another item\'s Space: that grab goes, this one is picked up');
eq(REORDER_TEXT.move('Neighbors', 1, 3), 'Neighbors, position 1 of 3', 'the move message');

// ---- pointer drag reorder (the Columns panel's category list): the slot from the pointer, no-op slots, the drop
const box = { start: 100, size: 30 };
eq([slotAt(2, 100, box), slotAt(2, 114, box), slotAt(2, 115, box), slotAt(2, 129, box)], [2, 2, 3, 3], 'drag: above the midpoint, the slot before the row; at or below it, after');
eq([0, 1, 2, 3, 4].map((s) => slotIsNoop(1, s)), [false, true, true, false, false], 'drag: the item\'s own slot and the one after are no-ops');
eq([0, 1, 2, 3, 4].map((s) => gapSlot(1, s)), [0, -1, -1, 3, 4], 'drag: no gap at a no-op slot');
eq([gapSlot(null, 3), gapSlot(1, -1)], [-1, -1], 'drag: no gap with no drag or no target');
eq([0, 1, 2, 3, 4].map((s) => slotTarget(1, s)), [0, -1, -1, 2, 3], 'drag: the drop index after the move (the slot after the removal)');
{
  const rows = ['a', 'b', 'c', 'd'];
  for (let from = 0; from < rows.length; from++)
    for (let slot = 0; slot <= rows.length; slot++) {
      const to = slotTarget(from, slot);
      const got = to < 0 ? rows : moveRow(rows, from, to);
      // the gap shows between the rows around `slot`: the item lands exactly there
      const rest = rows.filter((_, i) => i !== from);
      const at = slot > from ? slot - 1 : slot;
      const want = slotIsNoop(from, slot) ? rows : [...rest.slice(0, at), rows[from], ...rest.slice(at)];
      eq(got, want, `drag: drop of ${from} at slot ${slot} lands where the gap was`);
    }
}
{
  // source: the panel drops at the slot shown, clears on dragend, leaving the list and Esc
  const cp = readFileSync(join(root, 'src/lib/ui/history/ColumnsPanel.svelte'), 'utf8');
  ok(/slotTarget\(f, dragSlot\)/.test(cp) && /moveCat\(frame, f, to\)/.test(cp), 'drag: the drop uses the shown slot');
  ok(/ondragend=\{dragClear\}/.test(cp), 'drag: dragend clears');
  ok(/ondragleave=[\s\S]{0,120}dragSlot = -1/.test(cp), 'drag: leaving the list clears the slot');
  ok(/svelte:window onkeydown=\{[^}]*Escape[^}]*dragClear/.test(cp), 'drag: Esc clears');
  ok(/\.cat\.dragging \{\s*opacity/.test(cp) && /var\(--sc-dur-2\)/.test(cp), 'drag: the dragged row dims, the gap animates with the tokens');
}

// ---- source checks: the fixes stay wired
const read = (p) => readFileSync(join(root, p), 'utf8');
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const src = walk(join(root, 'src/lib')).filter((f) => /\.(ts|svelte)$/.test(f));
const detectors = src.filter((f) => /navigator\.(platform|userAgentData)|\/Mac\|iPhone|mac\|iphone/i.test(readFileSync(f, 'utf8')) && !f.endsWith('util/keys.ts') && !f.endsWith('state/serverSetup.svelte.ts'));
eq(detectors, [], 'no other Mac detector');
ok(!/Cmd\/Ctrl\+click/.test(read('src/lib/ui/plot/CellPlot.svelte').replace(/<!--[\s\S]*?-->/, '')), 'the legend tooltip uses the helper');
ok(/setSel\(/.test(read('src/lib/ui/plot/Scatter.svelte')) && /selection\.dragging/.test(read('src/lib/ui/select/SelectPanel.svelte')), 'Scatter sets the drag flag, the Label panel reads it');
ok(!/e\.key === 'k'/.test(read('src/lib/ui/workspace/StepRow.svelte')) && !/e\.key === 'k'/.test(read('src/lib/ui/workspace/ViewCatalog.svelte')), 'Mod+K: one guard');
ok(/pathKey\(/.test(read('src/lib/ui/plot/CellPlot.svelte')), 'CellPlot drawing keys come from pathKey');

// the Mod+click rule on every surface: one helper, no ctrlKey || metaKey on a click
for (const f of ['src/lib/ui/history/FrameTab.svelte', 'src/lib/ui/results/ResultTable.svelte', 'src/lib/ui/results/Volcano.svelte', 'src/lib/ui/results/DotPlot.svelte', 'src/lib/ui/plot/GeneShortcuts.svelte', 'src/lib/state/plotPresets.svelte.ts'])
  ok(/isModClick\(/.test(read(f)) && !/ctrlKey \|\| e\.metaKey|metaKey \|\| e\.ctrlKey/.test(read(f)), `${f}: a click that opens takes Mod (isModClick)`);
for (const f of ['src/lib/ui/plot/Dist1D.svelte', 'src/lib/ui/results/ResultView.svelte']) ok(/opOf\(/.test(read(f)), `${f}: a click that selects takes the modifiers (opOf)`);
const cp = read('src/lib/ui/plot/CellPlot.svelte');
ok(/legendPick\(/.test(cp) && /onpointerenter=\{\(\) => hoverRow\(k\)\}/.test(cp) && /onfocus=\{\(\) => hoverRow\(k\)\}/.test(cp) && /legendRow\(NA_CAT, NA_VALUE, legend\.na/.test(cp) && !/toggleHighlight/.test(cp + read('src/lib/state/plots.svelte.ts')), 'legend: hover highlights, click selects; the old Mod+click highlight is gone');
ok(!/Click: highlight|\+click: add|\+click: toggle/.test(cp), 'legend: the old tooltip text is gone');
ok(/naNotDrawn = \$derived\(grouped && !strip\)/.test(cp) && /if \(k !== NA_CAT \|\| !naNotDrawn\) hoverCat = k/.test(cp) && /k === NA_CAT && naNotDrawn \? NA_VIOLINS_TIP/.test(cp), 'violins: the NA row highlights nothing, its tooltip says why');
ok(/this\.mode = dragMode\(e\)/.test(read('src/lib/plot/gl3d.ts')) && /wheelZoom\(e\)/.test(read('src/lib/plot/gl3d.ts')), '3D: the drag and wheel come from dragMode / wheelZoom');
ok(!/\+drag or scroll to zoom/.test(cp), '3D hint: no Mod+drag zoom');
ok(!/altKey/.test(read('src/lib/ui/workflows/WorkflowsPage.svelte')) && !/e\.altKey \|\| \(e\.key/.test(read('src/lib/ui/plot/GeneShortcuts.svelte')), 'no Alt+←/→ reorder');
ok(!/ArrowUp' && e\.key !== 'ArrowDown/.test(read('src/lib/ui/workspace/JobTray.svelte')) && /queue\.reorderKey\(/.test(read('src/lib/ui/workspace/JobTray.svelte')), 'the queue handle: the shared reorder, not plain ↑↓');
ok(/editor\.reorderKey\(/.test(read('src/lib/ui/workflows/SlotStrip.svelte')) && /geneShortcuts\.reorderKey\(/.test(read('src/lib/ui/plot/GeneShortcuts.svelte')), 'slots and gene shortcuts: the shared reorder');

// ---- "C" (and "I"): plain letters with the same guards (specs/control-shortcuts.md §1)
const C = (o = {}) => ({ key: 'c', code: 'KeyC', target: plot, ...o });
eq([isColorKey(C()), isColorKey(C({ key: 'C' }))], [true, true], 'C (Caps Lock too)');
eq(['ctrlKey', 'metaKey', 'shiftKey', 'altKey', 'repeat', 'isComposing', 'defaultPrevented'].filter((m) => isColorKey(C({ [m]: true }))), [], 'C: no modifier (Ctrl/⌘+C copies), repeat, IME or taken key');
eq([isColorKey(C({ target: input })), isColorKey(C({ target: el('textarea') })), isColorKey(C({ target: el('select') })), isColorKey(C({ target: el('[contenteditable]') }))], [false, false, false, false], 'C: not while focus is in a field (input, textarea, select, editable text)');
eq(isColorKey(C({ target: button })), true, 'C: on a button, yes');
eq([isColorKey(C({ key: 'с' })), isColorKey(C({ key: 'с', code: 'KeyX' }))], [true, false], 'C: a non-Latin layout ("с") falls back to the physical key (KeyC)');
eq([isColorKey(C({ key: 'c', code: 'KeyI' })), isInvertKey(C({ key: 'c', code: 'KeyI' }))], [true, false], 'a Latin layout (Dvorak): the letter typed counts, not the key\'s place');
eq([isInvertKey({ key: 'ш', code: 'KeyI', target: plot }), isPlainKey({ key: 'x', code: 'KeyX', target: plot }, 'c')], [true, false], 'I: the same fallback; another letter: no');
const g0 = { single: true, overlay: false, catOpen: false, dragging: false, drawing: false };
eq(plotKeyBlocked(g0), false, 'guards: nothing open');
eq(['single', 'overlay', 'catOpen', 'dragging', 'drawing'].map((k) => plotKeyBlocked({ ...g0, [k]: k === 'single' ? false : true })), [true, true, true, true, true], 'guards: Single-key shortcuts off, a menu/listbox/dialog, the catalog, a drag, a path each block');
const cOk = (o = {}, e = C()) => colorKeyOk(e, { ...g0, colorable: true, ...o });
eq(cOk(), true, 'C opens the picker on a 2D / 3D cell plot');
eq([cOk({ overlay: true }), cOk({ catOpen: true }), cOk({ dragging: true }), cOk({ drawing: true }), cOk({ single: false })], [false, false, false, false, false], 'C: not with a dialog or menu open, the catalog, a drag, a path, or Single-key shortcuts off');
eq([cOk({ colorable: false }), cOk({ embed: true })], [false, false], 'C: not where there is no Color (1D, Genes tab, figure), not in the embed');
eq(cOk({}, C({ target: input })), false, 'C: not in a text field (the open picker\'s own search types it)');
const fakeDoc = (hit) => ({ querySelector: (sel) => (sel.split(',').map((x) => x.trim()).includes(hit) ? {} : null) });
eq(['[role="menu"]', '[role="listbox"]', '[role="dialog"]', 'dialog[open]', '[role="tooltip"]'].map((h) => overlayOpen(fakeDoc(h))), [true, true, true, true, false], 'overlay: a menu, listbox, dialog (role or <dialog open>)');
eq(overlayOpen(undefined), false, 'overlay: no document');

// ---- "/": the gene search; the same guards (the fix: not behind an open dialog or menu), Shift allowed
const slash = (o = {}) => ({ key: '/', target: plot, ...o });
const sOk = (e, o = {}) => isGeneSearchKey(e, { overlay: false, locked: false, ...o });
eq([sOk(slash()), sOk(slash({ shiftKey: true })), sOk(slash({ target: button }))], [true, true, true], '/ focuses the gene search (Shift too, on a button too)');
eq(sOk(slash({ target: button }), { overlay: true }), false, '/ with a dialog or menu open and focus on its button: not moved to the search behind it');
eq([sOk(slash({ ctrlKey: true })), sOk(slash({ metaKey: true })), sOk(slash({ altKey: true })), sOk(slash({ repeat: true })), sOk(slash({ isComposing: true })), sOk(slash({ defaultPrevented: true }))], [false, false, false, false, false, false], '/: no Ctrl/⌘/Alt, repeat, IME or taken key');
eq([sOk(slash({ target: input })), sOk(slash(), { locked: true }), sOk({ key: '?', target: plot })], [false, false, false], '/: not in a field, not while a path is drawn; other keys no');
const gsSrc = read('src/lib/ui/plot/GeneSearch.svelte');
ok(/function docKey\(e: KeyboardEvent\) \{\s*if \(e\.key !== '\/' \|\| !isGeneSearchKey\(e, \{ overlay: overlayOpen\(\), locked \}\)\) return;/.test(gsSrc), 'GeneSearch: "/" goes through isGeneSearchKey with the overlay check');

// ---- the shortcuts list: C, reserved keys
eq([KEYS.color, row('Choose the color column')], ['C', 'C'], 'C in the list');
eq(SHORTCUT_GROUPS.find((g) => g.id === 'plot').rows[0], { action: 'Choose the color column', keys: 'C' }, 'Plot: the first row');
eq([withKeys('Color column', 'color', true), withKeys('Color column', 'color', false)], ['Color column · C', 'Color column · C'], 'tooltip: "Color column · C" on a Mac and elsewhere');
eq(filterShortcuts('color', false).flatMap((g) => g.rows.map((r) => r.action)), ['Choose the color column'], 'filter "color" finds the row');
eq(keyParts('C', false), [{ k: 'C' }], 'C draws as a key chip');
eq(RESERVED_KEYS.map((r) => r.key), ['E', 'D', 'S', 'B', 'L', '1–9'], 'reserved: E D S B L 1–9');
const listed = new Set(SHORTCUT_GROUPS.flatMap((g) => g.rows.flatMap((r) => keyParts(r.keys, false).filter((p) => 'k' in p).map((p) => p.k))));
ok(['E', 'D', 'S', 'B', 'L', ...'123456789'].every((k) => !listed.has(k)), 'no reserved key is in use');
eq(SHORTCUTS_TEXT.singleKeys, 'Single-key shortcuts', 'Settings: the switch\'s label');
eq(SINGLE_KEY_IDS, ['invert', 'color'], 'the single-key hints: I and C');
eq([keyHint('Color column', 'color', true, false), keyHint('Color column', 'color', false, false), keyHint('Invert selection', 'invert', false, true)], ['Color column · C', 'Color column', 'Invert selection'], 'switch off: the single-key hints drop their key');
eq([keyHint('Search genes', 'geneSearch', false, false), keyHint('Keyboard shortcuts', 'help', false, false), keyHint('Run', 'run', false, true)], ['Search genes · /', 'Keyboard shortcuts · ?', 'Run · ⌘↵'], 'switch off: "/", "?" and combos keep theirs');
eq(COLOR_PICK_TEXT.locked, 'Locked while drawing a path · finish drawing first', 'locked: the reason, then what to do');
ok(/keyHint\(COLOR_PICK_TEXT\.name, 'color', keyPrefs\.single\)/.test(read('src/lib/ui/workspace/PlotArea.svelte')) && /keyHint\('Invert selection', 'invert', keyPrefs\.single\)/.test(read('src/lib/ui/select/SelectPanel.svelte')), 'Color and Invert take the switch into their hints');
ok(/\.count \{[^}]*border-top: 1px solid var\(--sc-line-soft\);\s*background: var\(--sc-surface\);/.test(read('src/lib/ui/plot/ColorPicker.svelte')), 'the picker\'s count line: a hairline above, on the surface');
const pa = read('src/lib/ui/workspace/PlotArea.svelte');
ok(/const guards = \(\) => \(\{ single: keyPrefs\.single, overlay: overlayOpen\(\), catOpen: ui\.catOpen, dragging: selection\.dragging, drawing: !!pseudotime\.drawing \}\)/.test(pa), 'PlotArea: one set of guards, with the Single-key switch');
ok(/function invertKey[^]*?plotKeyBlocked\(guards\(\)\)/.test(pa) && /function colorKey[^]*?colorKeyOk\(e, \{ \.\.\.guards\(\), colorable: colorOn, embed: compact \}\)[^]*?openPick\(document\.activeElement/.test(pa), 'PlotArea: I and C take the guards; C opens the picker, focus to return to');

// ---- the Color column picker's list (plot/colorPick.ts)
const cols = [
  { name: 'cell_type', t: 'cat', n: 12 },
  { name: 'n_genes', t: 'num', n: null },
  { name: 'leiden', t: 'cat', n: 9 },
  { name: 'is_cell', t: 'bool', n: 2 },
  { name: 'total_cell_counts', t: 'num', n: null },
  { name: 'pct_counts_gene_set_Mitochondrial', t: 'num', n: null, label: '% Mitochondrial' },
];
const names = (l) => l.rows.map((r) => (r.kind === 'col' ? r.col.name : r.kind === 'genes' ? `genes:${r.q}` : 'None'));
let L = pickList(cols, '', 'leiden');
eq(names(L), ['None', 'cell_type', 'n_genes', 'leiden', 'is_cell', 'total_cell_counts', 'pct_counts_gene_set_Mitochondrial'], 'no search: None, the columns in order, gene sets last');
eq([L.heads, L.setsAt, L.start, L.count, L.noMatch], [true, 6, 3, '6 of 6\u00a0columns', false], 'heads Columns / Gene sets; the highlight starts on the current column');
eq(pickList(cols.slice(0, 5), '', null).heads, false, 'no gene set columns: no heads');
eq([pickList(cols, '', null).start, pickList(cols, '', undefined).start], [0, 0], 'None current, or a gene colors: the highlight starts on the first row');
L = pickList(cols, 'cell', 'leiden');
eq(names(L), ['cell_type', 'is_cell', 'total_cell_counts'], 'typing "cell": starts-with first, then contains, each in order');
eq([L.count, L.start, L.heads], ['3 of 6\u00a0columns', 0, false], '"3 of 6 columns", the first row highlighted, no heads');
eq(names(pickList(cols, 'CELL', null)), ['cell_type', 'is_cell', 'total_cell_counts'], 'case ignored');
eq(names(pickList(cols, 'mito', null)), ['pct_counts_gene_set_Mitochondrial'], 'a gene set matches on its label');
eq(names(pickList(cols, 'pct_', null)), ['pct_counts_gene_set_Mitochondrial'], '... or its column name');
L = pickList(cols, 'none', 'leiden');
eq([names(L), L.noMatch, L.count, L.start], [['None', 'genes:none'], true, '0 of 6\u00a0columns', 0], '"none": None (not a column: "0 of 6 columns"), then "No columns match" and the gene search row; the highlight on None');
L = pickList(cols, 'CD3E', 'leiden');
eq([names(L), L.noMatch, L.count, L.start], [["genes:CD3E"], true, '0 of 6\u00a0columns', 0], 'no column matches: "No columns match", then the gene search row, highlighted');
eq(names(pickList(cols, 'gen', null)), ['n_genes', 'pct_counts_gene_set_Mitochondrial'], 'a column matches: no gene search row');
eq([COLOR_PICK_TEXT.genes('CD3E'), COLOR_PICK_TEXT.noMatch, COLOR_PICK_TEXT.placeholder(126), COLOR_PICK_TEXT.name], ["Search genes for 'CD3E'", 'No columns match', 'Search 126 columns', 'Color column'], 'strings');
eq([pickMeta(cols[0]), pickMeta(cols[1]), pickMeta(cols[3])], ['12\u00a0values', '', '2\u00a0values'], 'meta: "12 values" for a category, nothing for a number');
const colRow = (i) => ({ kind: 'col', col: cols[i] });
eq([pickAria(colRow(2), 'leiden'), pickAria(colRow(0), 'leiden'), pickAria(colRow(1), null), pickAria({ kind: 'none' }, null)], ['leiden, category, 9\u00a0values, current', 'cell_type, category, 12\u00a0values', 'n_genes, number', 'None, current'], 'accessible names');
eq([pickIsCurrent(colRow(2), 'leiden'), pickIsCurrent({ kind: 'none' }, null), pickIsCurrent({ kind: 'none' }, undefined), pickIsCurrent(colRow(2), undefined)], [true, true, false, false], 'the check: the current column (or None); none while a gene colors');
eq([pickChoice(colRow(0), 'leiden'), pickChoice({ kind: 'none' }, 'leiden'), pickChoice(colRow(2), 'leiden'), pickChoice(colRow(2), undefined), pickChoice({ kind: 'genes', q: 'CD3E' }, 'leiden')], [{ do: 'color', column: 'cell_type' }, { do: 'color', column: null }, { do: 'keep' }, { do: 'color', column: 'leiden' }, { do: 'genes', q: 'CD3E' }], 'choosing: a column, None, the current one (no change), the gene search');
eq([pickSaid('leiden'), pickSaid(null)], ['Colored by leiden', 'Color removed'], 'the live region');
eq([pickKey({ key: 'ArrowDown' }, 0, 3), pickKey({ key: 'ArrowDown' }, 2, 3), pickKey({ key: 'ArrowUp' }, 0, 3)], [{ do: 'move', to: 1 }, { do: 'move', to: 0 }, { do: 'move', to: 2 }], '↓ ↑ move, wrapping');
eq([pickKey({ key: 'Enter' }, 0, 3), pickKey({ key: 'Escape' }, 0, 3), pickKey({ key: 'Tab' }, 0, 3)], [{ do: 'apply' }, { do: 'close' }, { do: 'tab' }], 'Enter applies, Escape and Tab close');
eq([pickKey({ key: 'Enter', ctrlKey: true }, 0, 3), pickKey({ key: 'Enter', isComposing: true }, 0, 3), pickKey({ key: 'c' }, 0, 3)], [null, null, null], 'Mod+Enter is the step\'s, IME Enter and letters type');
const picker = read('src/lib/ui/plot/ColorPicker.svelte');
ok(/if \(a\.do === 'close'\) \{[^}]*e\.preventDefault\(\);\s*e\.stopPropagation\(\);\s*colorPick\.close\(true\);/.test(picker), 'the picker: Escape stops there (the plot keeps its selection, a peeking inspector stays)');

// ---- where the popover goes (pickAnchor): 4 px under the Color part, or under the state text's start when cut off
const rowB = { left: 100, right: 1300, top: 50, bottom: 82, width: 1200 };
const textB = { left: 281, right: 560, top: 57, bottom: 75 };
eq([PICK_W, PICK_GAP], [280, 4], '280 px wide, 4 px gap');
eq(pickAnchor(rowB, { left: 420, right: 520, top: 57, bottom: 75 }, textB), { left: 320, top: 29 }, 'in view: left-aligned with the button, 4 px under the button (not under the row)');
eq(colorCut({ left: 524, right: 640, top: 57, bottom: 75 }, textB), true, 'the button starts in the text but overflows its end: cut');
eq(pickAnchor(rowB, { left: 524, right: 640, top: 57, bottom: 75 }, textB), { left: 181, top: 29 }, 'cut (starts inside, hidden by the ellipsis): at the state text\'s start');
eq(pickAnchor(rowB, { left: 600, right: 700, top: 57, bottom: 75 }, textB), { left: 181, top: 29 }, 'wholly past the end: at the state text\'s start');
eq(pickAnchor(rowB, { left: 1250, right: 1290, top: 57, bottom: 75 }, { ...textB, right: 1295 }), { left: 920, top: 29 }, 'kept inside the row (its right edge)');
eq(pickAnchor({ ...rowB, width: 200 }, { left: 150, right: 200, top: 57, bottom: 75 }, textB), { left: 0, top: 29 }, 'a row narrower than the popover: at its left edge');
const paSrc = read('src/lib/ui/workspace/PlotArea.svelte');
ok(/pickAnchor\(row, colorBtn\?\.getBoundingClientRect\(\), pstateEl\?\.getBoundingClientRect\(\)\)/.test(paSrc) && /pickPlace = `left:\$\{a\.left\}px;top:\$\{a\.top\}px;`/.test(paSrc), 'PlotArea places the popover with pickAnchor (left and top)');
ok(!/top: calc\(100%/.test(read('src/lib/ui/plot/ColorPicker.svelte')), 'the popover takes its top from pickAnchor, not under the whole row');
ok(/\.psbtn:focus-visible \{\s*outline-offset: -2px;/.test(paSrc) && /\.pstate\.cutfocus \{\s*outline: 2px solid var\(--sc-focus\);/.test(paSrc) && /onfocus=\{colorFocus\}/.test(paSrc), 'the focus ring: inside the button (the state text clips), around the state text when the part is cut off');
ok(/\.psbtn:not\(\[aria-disabled='true'\]\):hover/.test(paSrc) && /\.psbtn\[aria-disabled='true'\] strong \{\s*color: var\(--sc-faint\);/.test(paSrc), 'locked: faint, no hover');

console.log(`test-keys: ${n} checks passed`);
