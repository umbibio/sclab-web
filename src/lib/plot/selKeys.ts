// Selection modifiers (HANDOFF "Selection UI" · Selection modifiers): how a drag or a group click combines with the
// selection, from the keys held. Plain = replace, Shift = add, Alt/⌥ = subtract, Ctrl = intersect (⌘ on Mac only:
// Ctrl+click is a right click there). Alt wins over Ctrl/⌘, which wins over Shift. They count once the pointer moved
// MOD_MOVE_PX (a Ctrl/⌘+click keeps its own meaning). Also the texts the plot shows for them: the hint line, the
// pointer badge's glyph and the live message after a release.
import { fmtCount } from '../nb.ts';
import type { SelOp } from './select';

/** Apple platforms: ⌘ intersects, the hint names ⇧ ⌥ ⌘ */
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** modifiers count once the pointer moved this far from where it went down */
export const MOD_MOVE_PX = 4;

export interface ModKeys {
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

/** The op the keys held ask for (`mac`: ⌘ intersects, Ctrl does nothing). */
export function opOf(e: ModKeys, mac = IS_MAC): SelOp {
  if (e.altKey) return 'sub';
  if (mac ? e.metaKey : e.ctrlKey) return 'and';
  if (e.shiftKey) return 'add';
  return 'set';
}

/** The hint line while nothing is held (with a selection tool on, and on 1D plots). */
export const hintIdle = (mac = IS_MAC) => (mac ? 'Drag to select · ⇧ add · ⌥ subtract · ⌘ intersect' : 'Drag to select · Shift add · Alt subtract · Ctrl intersect');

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
