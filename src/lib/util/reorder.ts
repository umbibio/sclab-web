// Keyboard reordering, one pattern for every list that reorders (keyboard shortcuts decision 2026-12-20; replaces
// Alt+←/→ and the queue handle's plain ↑↓): focus the item, Space picks it up, the arrows along the list move it,
// Space or Enter drops it, Esc cancels (the order as it was). Each step is announced in a polite live region
// ("UMAP, position 2 of 4"). The item moves on the drop only: meanwhile the list shows where it will land (the same
// mark as a pointer drag). Pure (no DOM): the component keeps the grab and applies the drop.
//
//   onkeydown={(e) => { const r = reorderKey(grab, e, { index, count, axis: 'x', label }); if (!r) return;
//     e.preventDefault(); grab = r.grab; live = r.say; if (r.kind === 'drop' && r.to !== r.from) move(r.from, r.to) }}

/** An item picked up: where it was and where it would land (indexes in the list). */
export interface Grab {
  from: number;
  to: number;
}

export type ReorderAxis = 'x' | 'y';

export type ReorderStep =
  | { kind: 'pickup' | 'move' | 'hold'; grab: Grab; say: string }
  | { kind: 'drop'; grab: null; from: number; to: number; say: string }
  | { kind: 'cancel'; grab: null; say: string };

/** The live region's messages ("UMAP, position 2 of 4"). */
export const REORDER_TEXT = {
  pickup: (label: string, pos: number, n: number) => `Picked up · ${label}, position ${pos} of ${n}`,
  move: (label: string, pos: number, n: number) => `${label}, position ${pos} of ${n}`,
  drop: (label: string, pos: number, n: number) => `Dropped · ${label}, position ${pos} of ${n}`,
  cancel: (label: string, pos: number, n: number) => `Move canceled · ${label}, position ${pos} of ${n}`,
} as const;

interface KeyLike {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
}

const BACK: Record<ReorderAxis, string> = { x: 'ArrowLeft', y: 'ArrowUp' };
const FWD: Record<ReorderAxis, string> = { x: 'ArrowRight', y: 'ArrowDown' };

/** What a key does to item `index` of `count` (`grab`: the item picked up, null when none). null: not this pattern's
 *  key (leave it alone); else preventDefault, keep `grab` and announce `say`. A grab of another item is dropped first
 *  (cancelled). 'hold': an arrow at the end of the list (nothing moves, nothing to say). */
export function reorderKey(grab: Grab | null, e: KeyLike, o: { index: number; count: number; axis: ReorderAxis; label: string }): ReorderStep | null {
  const mods = e.altKey || e.ctrlKey || e.metaKey || e.shiftKey;
  const n = o.count;
  if (grab && grab.from !== o.index) grab = null;
  if (!grab) {
    if (e.key !== ' ' || mods || e.repeat || n < 2 || o.index < 0 || o.index >= n) return null;
    return { kind: 'pickup', grab: { from: o.index, to: o.index }, say: REORDER_TEXT.pickup(o.label, o.index + 1, n) };
  }
  if (e.key === 'Escape') return { kind: 'cancel', grab: null, say: REORDER_TEXT.cancel(o.label, grab.from + 1, n) };
  if ((e.key === ' ' || e.key === 'Enter') && !mods) {
    if (e.repeat) return { kind: 'hold', grab, say: '' };
    return { kind: 'drop', grab: null, from: grab.from, to: grab.to, say: REORDER_TEXT.drop(o.label, grab.to + 1, n) };
  }
  if ((e.key === BACK[o.axis] || e.key === FWD[o.axis]) && !mods) {
    const to = Math.max(0, Math.min(n - 1, grab.to + (e.key === FWD[o.axis] ? 1 : -1)));
    if (to === grab.to) return { kind: 'hold', grab, say: '' };
    return { kind: 'move', grab: { from: grab.from, to }, say: REORDER_TEXT.move(o.label, to + 1, n) };
  }
  // the other arrows and Home / End stay with the grab (no scrolling, no other list's moves)
  if (/^(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/.test(e.key)) return { kind: 'hold', grab, say: '' };
  return null;
}

/** Focus left the item picked up (Tab, a click elsewhere): it goes back, announced as a cancel. */
export const reorderBlur = (grab: Grab | null, o: { count: number; label: string }): ReorderStep | null =>
  grab ? { kind: 'cancel', grab: null, say: REORDER_TEXT.cancel(o.label, grab.from + 1, o.count) } : null;

/** Where a list draws the drop mark for a grab: the slot before item `slot` (0..count); -1: none (it stays put). */
export const grabSlot = (grab: Grab | null): number => (!grab || grab.to === grab.from ? -1 : grab.to > grab.from ? grab.to + 1 : grab.to);

// ---- pointer drag: the slot the item would land in (a slot is a position between items: 0 before the first .. count
// after the last). A list draws a gap there; the drop uses the same slot.

/** The slot a pointer over item `index` points at: before it above its midpoint, after it below. `pos` and the box
 *  are on the list's axis (clientY with top / height, or clientX with left / width). */
export const slotAt = (index: number, pos: number, box: { start: number; size: number }): number => (pos < box.start + box.size / 2 ? index : index + 1);

/** The slot would not move item `from` (its own slot, or the one right after it): no gap, no drop. */
export const slotIsNoop = (from: number, slot: number): boolean => slot === from || slot === from + 1;

/** The slot to open a gap at (-1: none, a no-op or no drag). */
export const gapSlot = (from: number | null, slot: number): number => (from === null || slot < 0 || slotIsNoop(from, slot) ? -1 : slot);

/** Where item `from` ends up, as an index after the move (moveRow's `to`), when dropped at `slot`; -1: it stays. */
export const slotTarget = (from: number, slot: number): number => (slot < 0 || slotIsNoop(from, slot) ? -1 : slot > from ? slot - 1 : slot);
