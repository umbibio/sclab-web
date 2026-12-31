// The keyboard shortcuts list (docs/contracts/keyboard-shortcuts.md, the designer's final list): the one source for the
// "?" dialog, the Ctrl K catalog's "Keyboard shortcuts", Settings › Keyboard and the tooltip hints ("Run · ⌘↵").
// Keys are written in the spec's notation ("Mod+Shift+Enter", "Shift+drag", "[ / ]") and drawn per platform: on a Mac
// ⌘ ⌥ ⇧ ⌃ ↵ with no "+" ("⇧⌘↵"), elsewhere "Ctrl+Shift+Enter"; a modifier with the mouse reads "Shift + drag".
// Pure (no DOM), for node tests.
import { isMac } from './keys.ts';

/** The combos the app's tooltips name, in the spec's notation (rows below use the same strings). */
export const KEYS = {
  help: '?',
  catalog: 'Mod+K',
  geneSearch: '/',
  close: 'Esc',
  enter: 'Enter',
  run: 'Mod+Enter',
  runThen: 'Mod+Shift+Enter',
  prev: '[',
  next: ']',
  newTab: 'Mod+click',
  invert: 'I',
  color: 'C',
} as const;
export type KeyId = keyof typeof KEYS;

export interface ShortcutRow {
  action: string;
  keys: string;
}
export interface ShortcutGroup {
  id: string;
  title: string;
  /** the heading's muted note ("on a plot; also for 1D ranges, group labels and legend items") */
  note?: string;
  rows: ShortcutRow[];
  /** a line under the rows ("Note: the modifier can change during a drag.") */
  foot?: string;
}

const r = (action: string, keys: string): ShortcutRow => ({ action, keys });

/** The groups in display order, their rows in display order (verbatim from the spec). */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    id: 'general',
    title: 'General',
    rows: [
      r('Show keyboard shortcuts', KEYS.help),
      r('Open the step catalog', KEYS.catalog),
      r('Search genes', KEYS.geneSearch),
      r('Close a dialog, menu or panel', KEYS.close),
      r('Move in menus and lists', '↑ ↓ (→ ← for submenus)'),
      r('Choose', KEYS.enter),
      r('Switch tabs', '← → · Home · End'),
      r('Save a rename / cancel it', 'Enter / Esc'),
      r('Resize the inspector', '← → (on the divider)'),
    ],
  },
  {
    id: 'steps',
    title: 'Steps',
    rows: [
      r('Run or queue this step', KEYS.run),
      r('Run or queue, then open the next step', KEYS.runThen),
      r('Previous step / next step', `${KEYS.prev} / ${KEYS.next}`),
      r('Move a queued step', 'Space, then ↑ ↓, then Space'),
    ],
  },
  {
    id: 'plot',
    title: 'Plot',
    rows: [
      r('Choose the color column', KEYS.color),
      r('Zoom', 'Wheel'),
      r('Open in a new plot tab (gene shortcut, preset)', KEYS.newTab),
      r("Open a gene shortcut's menu", '↓ (on the shortcut)'),
      r('Move a gene shortcut', 'Space, then ← →, then Space'),
      r('Close a plot tab', 'Middle-click'),
      r('Finish a pseudotime path / discard it', 'Enter / Esc'),
      r('3D: rotate', 'Drag'),
      r('3D: pan', 'Shift+drag · right-drag'),
      r('3D: zoom', 'Wheel · middle-drag'),
      r('3D: reset the view', 'Double-click'),
    ],
  },
  {
    id: 'selection',
    title: 'Selection',
    note: 'on a plot; also for 1D ranges, group labels and legend items',
    rows: [
      r('Select', 'Drag · click'),
      r('Add to the selection', 'Shift+drag · Shift+click'),
      r('Remove from the selection', 'Alt+drag · Alt+click'),
      r('Keep only the overlap', 'Mod+drag · Mod+click'),
      r('Invert selection', KEYS.invert),
      r('Discard the shape being drawn, or clear the selection', KEYS.close),
    ],
    foot: 'Note: the modifier can change during a drag.',
  },
  {
    id: 'tables',
    title: 'Tables',
    rows: [
      r('Open a gene or column in a new tab', KEYS.newTab),
      r("Select a category's cells", 'Click (Shift adds · Alt removes · Mod keeps the overlap)'),
      r('Use the highlighted row (table picker)', 'Enter · double-click'),
    ],
  },
  {
    id: 'sample-editor',
    title: 'Sample editor',
    note: 'while editing a cell',
    rows: [
      r('Move', 'Arrow keys · Tab · Shift+Tab'),
      r('Extend the selection', 'Shift+arrow · Shift+click'),
      r('Edit a cell', 'Enter · start typing'),
      r('Save and move up', 'Shift+Enter'),
      r('Cancel', 'Esc'),
      r('Fill down', 'Mod+D'),
      r('Paste rows from a spreadsheet', 'Mod+V'),
    ],
  },
  {
    id: 'dialogs',
    title: 'Dialogs',
    rows: [r('Confirm a single-field dialog', 'Enter'), r('Adjust a slider', 'Arrow keys · Page Up/Down · Home · End')],
  },
  {
    id: 'workflows',
    title: 'Workflows',
    rows: [r('Move a slot or step', 'Space, then ← →, then Space')],
  },
];

/** Plain keys kept for plot controls still to come (specs/control-shortcuts.md §5), not handled yet: a plain key opens
 *  a plot control, the control's first letter where free; never Shift, Alt or Mod with a letter; digits are for plot
 *  tabs. Nothing else may take them. With "Single-key shortcuts" off (Settings › Keyboard) they will do nothing, as
 *  "C" and "I". */
export const RESERVED_KEYS: readonly { key: string; control: string }[] = [
  { key: 'E', control: 'Embedding (Basis)' },
  { key: 'D', control: 'Dimensions' },
  { key: 'S', control: 'Size (2D, 3D) · Split by (violins, Genes tabs)' },
  { key: 'B', control: 'Box select' },
  { key: 'L', control: 'Lasso select' },
  { key: '1–9', control: 'Plot tabs (1 = the main plot)' },
];

/** The list's texts (the dialog, Settings › Keyboard, the catalog item). */
export const SHORTCUTS_TEXT = {
  title: 'Keyboard shortcuts',
  filter: 'Filter shortcuts',
  none: 'No shortcuts match',
  foot: "Shortcuts don't work while typing in a field, except in the Sample editor",
  /** Settings › Keyboard: the switch for the plain-letter keys (WCAG 2.1.4) */
  singleKeys: 'Single-key shortcuts',
  close: 'Close',
  /** the Ctrl K catalog's group that holds "Keyboard shortcuts" */
  catalogGroup: 'Help',
} as const;

/** A piece of a keys cell: a key chip (`k`) or muted text between them (`t`). */
export type KeyPart = { k: string } | { t: string };

const MODS = ['Mod', 'Shift', 'Alt', 'Ctrl'] as const;
type Mod = (typeof MODS)[number];
const MAC_MOD: Record<Mod, string> = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Mod: '⌘' };
/** Apple's order: ⌃ ⌥ ⇧ ⌘ */
const MAC_ORDER: Mod[] = ['Ctrl', 'Alt', 'Shift', 'Mod'];
/** spelled-out keys and mouse actions: a modifier with them reads "Shift + drag", "⇧ + arrow" */
const MOUSE = /^(?:drag|click|right-drag|middle-drag|double-click|wheel|arrow)$/i;

// a key, a mouse action or a combo of them ("Mod+Shift+Enter", "Shift+drag"); a "/" with spaces around is a separator
const TOKEN =
  /(?:(?:Mod|Shift|Alt|Ctrl)\+)*(?:Arrow keys|Page Up\/Down|Middle-click|middle-drag|right-drag|Double-click|double-click|Mod|Shift|Alt|Ctrl|Enter|Esc|Space|Tab|Home|End|Wheel|Drag|drag|Click|click|arrow|[↑↓←→?[\]]|(?<!\s)\/(?!\s)|\b[A-Z]\b)/g;

/** One key or combo as shown: "⇧⌘↵" / "Ctrl+Shift+Enter"; with the mouse "⌘ + click" / "Ctrl + click". */
export function comboText(combo: string, mac = isMac()): string {
  const m0 = /^((?:(?:Mod|Shift|Alt|Ctrl)\+)*)(.+)$/.exec(combo);
  const mods = (m0?.[1] ?? '').split('+').filter(Boolean) as Mod[];
  const base = m0?.[2] ?? combo;
  const mouse = MOUSE.test(base) || base === 'Middle-click';
  const key = mac && base === 'Enter' ? '↵' : mac && (MODS as readonly string[]).includes(base) ? MAC_MOD[base as Mod] : base === 'Mod' ? 'Ctrl' : base;
  if (!mods.length) return key;
  if (mac) {
    const m = MAC_ORDER.filter((x) => mods.includes(x))
      .map((x) => MAC_MOD[x])
      .join('');
    return mouse ? `${m} + ${key}` : `${m}${key}`;
  }
  const m = mods.map((x) => (x === 'Mod' ? 'Ctrl' : x));
  return mouse ? `${m.join('+')} + ${key}` : [...m, key].join('+');
}

/** A keys cell as chips and the text between them ("Space, then ↑ ↓, then Space" → Space · ", then " · ↑ · ↓ · ...). */
export function keyParts(keys: string, mac = isMac()): KeyPart[] {
  const out: KeyPart[] = [];
  let at = 0;
  for (const m of keys.matchAll(TOKEN)) {
    const i = m.index ?? 0;
    if (i > at) out.push({ t: keys.slice(at, i) });
    out.push({ k: comboText(m[0], mac) });
    at = i + m[0].length;
  }
  if (at < keys.length) out.push({ t: keys.slice(at) });
  return out;
}

/** A keys cell as plain text, as drawn ("⇧⌘↵", "Ctrl+Shift+Enter", "[ / ]"). */
export const keysText = (keys: string, mac = isMac()): string => keyParts(keys, mac).map((p) => ('k' in p ? p.k : p.t)).join('');

/** A tooltip with its keys: "Run · ⌘↵" (Mac), "Run · Ctrl+Enter". */
export const withKeys = (label: string, id: KeyId, mac = isMac()): string => `${label} · ${keysText(KEYS[id], mac)}`;

/** The single-key shortcuts (plain letters) that Settings › Keyboard "Single-key shortcuts" turns off. "/", "?" and
 *  "[ ]" stay on, so their hints stay. */
export const SINGLE_KEY_IDS: readonly KeyId[] = ['invert', 'color'];

/** A tooltip's key hint as `withKeys`, but a single-key shortcut's hint drops while they are off ("Color column"). */
export const keyHint = (label: string, id: KeyId, single: boolean, mac = isMac()): string => (!single && SINGLE_KEY_IDS.includes(id) ? label : withKeys(label, id, mac));

/** The groups with the rows that match `q` (action, group, keys as drawn or as written); groups left empty drop. */
export function filterShortcuts(q: string, mac = isMac(), groups: readonly ShortcutGroup[] = SHORTCUT_GROUPS): ShortcutGroup[] {
  const s = q.trim().toLowerCase();
  if (!s) return [...groups];
  return groups
    .map((g) => {
      const inGroup = g.title.toLowerCase().includes(s);
      const rows = g.rows.filter((row) => inGroup || row.action.toLowerCase().includes(s) || keysText(row.keys, mac).toLowerCase().includes(s) || row.keys.toLowerCase().includes(s));
      return { ...g, rows };
    })
    .filter((g) => g.rows.length);
}
