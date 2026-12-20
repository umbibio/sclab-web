// Keyboard handling shared across the app (src/lib/util/keys.ts): the one Mac detector and the key labels, which targets
// count as typing / interactive, the path-drawing keys (plain Enter finishes, Mod+Enter is left to the step's Run, not
// on a button), the Mod+K guard StepRow and ViewCatalog share, and Escape in the Select tab's Label panel (a lasso drag
// goes first). Plus source checks that the fixes stay wired: one detector, the grid's synchronous preventDefault, the
// Scatter's drag flag, one Mod+K guard.
// Synthetic data only. Node strips the TypeScript types itself.
//
//   node scripts/test-keys.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCatalogToggle, isInteractiveTarget, isMac, isTypingTarget, keyLabel, labelEscape, modLabel, pathKey } from '../src/lib/util/keys.ts';
import { NAV_TEXT } from '../src/lib/state/nextStep.ts';
import { hintIdle, opOf } from '../src/lib/plot/selKeys.ts';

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

// ---- source checks: the fixes stay wired
const read = (p) => readFileSync(join(root, p), 'utf8');
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const src = walk(join(root, 'src/lib')).filter((f) => /\.(ts|svelte)$/.test(f));
const detectors = src.filter((f) => /navigator\.(platform|userAgentData)|\/Mac\|iPhone|mac\|iphone/i.test(readFileSync(f, 'utf8')) && !f.endsWith('util/keys.ts') && !f.endsWith('state/serverSetup.svelte.ts'));
eq(detectors, [], 'no other Mac detector');
ok(!/Cmd\/Ctrl\+click/.test(read('src/lib/ui/plot/CellPlot.svelte').replace(/<!--[\s\S]*?-->/, '')), 'the legend tooltip uses the helper');
const tab = read('src/lib/ui/datasets/InfoSamplesTab.svelte');
const onKey = tab.slice(tab.indexOf('function onKey'), tab.indexOf('function onPaste'));
ok(!/async function onKey/.test(onKey) && !/await/.test(onKey) && /dsInfo\.handles\(/.test(onKey) && onKey.indexOf('preventDefault') < onKey.indexOf('dsInfo.key('), 'sample grid: preventDefault is synchronous, before the async work');
ok(/setSel\(/.test(read('src/lib/ui/plot/Scatter.svelte')) && /selection\.dragging/.test(read('src/lib/ui/select/SelectPanel.svelte')), 'Scatter sets the drag flag, the Label panel reads it');
ok(!/e\.key === 'k'/.test(read('src/lib/ui/workspace/StepRow.svelte')) && !/e\.key === 'k'/.test(read('src/lib/ui/workspace/ViewCatalog.svelte')), 'Mod+K: one guard');
ok(/pathKey\(/.test(read('src/lib/ui/plot/CellPlot.svelte')), 'CellPlot drawing keys come from pathKey');

console.log(`test-keys: ${n} checks passed`);
