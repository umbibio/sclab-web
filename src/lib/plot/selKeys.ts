// Selection modifiers (HANDOFF "Selection UI" · Selection modifiers): how a drag or a group click combines with the
// selection, from the keys held. Plain = replace, Shift = add, Alt/⌥ = subtract, Ctrl = intersect (⌘ on Mac only:
// Ctrl+click is a right click there). Alt wins over Ctrl/⌘, which wins over Shift. They count once the pointer moved
// MOD_MOVE_PX (a Ctrl/⌘+click keeps its own meaning). Also the texts the plot shows for them: the hint line, the
// pointer badge's glyph and the live message after a release.
import { fmtCount } from '../nb.ts';
import { isMac, keyLabel } from '../util/keys.ts';
import type { PlotColor } from '../backend/protocol';
import { catPick, type CatsShape, type SelOp } from './select.ts';

/** modifiers count once the pointer moved this far from where it went down */
export const MOD_MOVE_PX = 4;

export interface ModKeys {
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

/** The op the keys held ask for (`mac`: ⌘ intersects, Ctrl does nothing); with no modifier, the toolbar's selection
 *  mode (`mode`, Replace by default): keys held override it. */
export function opOf(e: ModKeys, mac = isMac(), mode: SelOp = 'set'): SelOp {
  if (e.altKey) return 'sub';
  if (mac ? e.metaKey : e.ctrlKey) return 'and';
  if (e.shiftKey) return 'add';
  return mode;
}

/** The plot toolbar's selection mode menu (the Alt-free way to combine): its choices in order. One selection action
 *  (a drag, a 1D range, a group label or legend click) takes it, then it goes back to Replace. */
export const SEL_MODES: readonly { op: SelOp; label: string }[] = [
  { op: 'set', label: 'Replace' },
  { op: 'add', label: 'Add' },
  { op: 'sub', label: 'Remove' },
  { op: 'and', label: 'Overlap' },
];
export const SEL_MODE_TEXT = {
  /** the toolbar button's name */
  button: 'Selection mode',
  /** its tooltip: "Mode: Add · next drag only" */
  tip: (op: SelOp) => (op === 'set' ? 'Selection mode' : `Mode: ${modeLabel(op)} · next drag only`),
} as const;
export const modeLabel = (op: SelOp): string => SEL_MODES.find((m) => m.op === op)?.label ?? 'Replace';

/** The hint line while nothing is held (with a selection tool on, and on 1D plots). */
export const hintIdle = (mac = isMac()) => `Drag to select · ${keyLabel('shift', mac)} add · ${keyLabel('alt', mac)} subtract · ${keyLabel('mod', mac)} intersect`;

/** The hint line while a modifier is held (ink, medium). */
export const HINT_HELD: Record<Exclude<SelOp, 'set'>, string> = {
  add: 'Add to selection',
  sub: 'Subtract from selection',
  and: 'Intersect with selection',
};

/** Subtract or intersect with nothing selected: the hint briefly reads this. */
export const NO_SEL_TO_CHANGE = 'No selection to change';

/** The pointer badge's glyph (none for replace). */
export const BADGE: Record<SelOp, string> = { set: '', add: '+', sub: '−', and: '∩' };

/** The live message after a release: "Added 340 cells · 2,680 selected", "Removed 120 cells · 2,560 selected", "Kept
 *  900 cells · 900 selected"; '' for replace. */
export function liveText(op: SelOp, before: number, after: number): string {
  const sel = `${after.toLocaleString('en-US')} selected`;
  if (op === 'add') return `Added ${fmtCount(Math.max(0, after - before), 'cell')} · ${sel}`;
  if (op === 'sub') return `Removed ${fmtCount(Math.max(0, before - after), 'cell')} · ${sel}`;
  if (op === 'and') return `Kept ${fmtCount(after, 'cell')} · ${sel}`;
  return '';
}

/** A categorical legend row clicked (with or without Split by; keyboard shortcuts 2026-12-20): category `code` of
 *  `column` (its codes `c`; NA_CAT: the NA row, the cells without a value), combined as a drag would (Shift adds, Alt
 *  removes, Mod keeps the overlap; no modifier: the selection mode, Replace by default). null: no such category. */
export function legendPick(
  column: string,
  c: Extract<PlotColor, { kind: 'categorical' }>,
  code: number,
  e: ModKeys,
  o: { mac?: boolean; mode?: SelOp; bool?: boolean } = {},
): { op: SelOp; shape: CatsShape; cells: Uint8Array } | null {
  const p = catPick(column, c, code, o.bool);
  return p ? { op: opOf(e, o.mac ?? isMac(), o.mode ?? 'set'), ...p } : null;
}
