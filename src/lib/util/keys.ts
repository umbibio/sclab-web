// Keyboard helpers shared by the app: the one Mac detector, the key labels tooltips show, which targets count as
// typing or as interactive, and the pure decisions a few key handlers make (path drawing, the step catalog's Mod+K,
// Escape in the Select tab's Label panel) so they can be tested without a DOM.

export interface PlatformNav {
  userAgentData?: { platform?: string };
  platform?: string;
  userAgent?: string;
}

/** Apple platforms: userAgentData.platform, else navigator.platform, else the user agent (first one present). iPadOS
 *  counts: it reports "MacIntel" / "Macintosh". */
export function isMac(nav: PlatformNav | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean {
  return /mac|iphone|ipad|ipod/i.test(nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '');
}

export type KeyName = 'mod' | 'alt' | 'shift';
const LABELS: Record<KeyName, [string, string]> = { mod: ['⌘', 'Ctrl'], alt: ['⌥', 'Alt'], shift: ['⇧', 'Shift'] };

/** A modifier as tooltips show it: ⌘ / ⌥ / ⇧ on a Mac, Ctrl / Alt / Shift elsewhere. */
export const keyLabel = (key: KeyName, mac = isMac()): string => LABELS[key][mac ? 0 : 1];
/** Ctrl, or ⌘ on a Mac. */
export const modLabel = (mac = isMac()): string => keyLabel('mod', mac);

type El = { closest?: (sel: string) => unknown } | null | undefined;
const TYPING = 'input, textarea, select, [contenteditable]';
const INTERACTIVE = `${TYPING}, button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="switch"], [role="option"], [role="combobox"], [role="textbox"]`;

/** Focus is in a field that takes typed text (or a select). */
export const isTypingTarget = (t: EventTarget | null | undefined): boolean => !!(t as El)?.closest?.(TYPING);
/** Focus is on anything that acts on its own keys (a field, button, link, menu item...). */
export const isInteractiveTarget = (t: EventTarget | null | undefined): boolean => !!(t as El)?.closest?.(INTERACTIVE);

interface KeyEv {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  target?: EventTarget | null;
}
const plain = (e: KeyEv) => !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;

/** Drawing a pseudotime path: Escape abandons it, a plain Enter (no modifier: Mod+Enter runs the step) finishes it once
 *  it has `min` vertices. Neither while focus is on a field (Escape) or on a field, button, link or the like (Enter). */
export function pathKey(e: KeyEv, vertices: number, min = 3): 'abandon' | 'finish' | null {
  if (e.isComposing) return null;
  if (e.key === 'Escape') return isTypingTarget(e.target) ? null : 'abandon';
  if (e.key === 'Enter' && plain(e) && vertices >= min && !isInteractiveTarget(e.target)) return 'finish';
  return null;
}

/** Mod+K (⌘ on a Mac, Ctrl elsewhere), the step catalog's toggle (StepRow and the view-only ViewCatalog share it): not a
 *  repeat or with Shift, and not while typing in a field other than the catalog's own search. */
export function isCatalogToggle(e: KeyEv, mac = isMac()): boolean {
  if (!(mac ? e.metaKey : e.ctrlKey) || (e.key !== 'k' && e.key !== 'K')) return false;
  if (e.repeat || e.shiftKey) return false;
  const t = e.target as { closest?: (sel: string) => unknown; getAttribute?: (n: string) => string | null } | null | undefined;
  return !isTypingTarget(e.target) || t?.getAttribute?.('data-catalog-input') != null;
}

/** Escape with the Select tab's Label panel open: it closes the panel, unless something else owns the key (a menu or
 *  dialog, another handler) or a lasso / box is being dragged (Escape drops that first; the next one closes the panel). */
export function labelEscape(e: { key: string; defaultPrevented?: boolean }, o: { labelOpen: boolean; dragging: boolean; catOpen: boolean; dialog: boolean }): boolean {
  return e.key === 'Escape' && o.labelOpen && !e.defaultPrevented && !o.catOpen && !o.dialog && !o.dragging;
}

/** "?" opens the keyboard shortcuts: Shift is how most layouts type it; not with Ctrl / ⌘ / Alt, not a repeat, not
 *  while typing in a field, not when another handler took the key. */
export function isHelpKey(e: KeyEv & { defaultPrevented?: boolean }): boolean {
  if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing || e.defaultPrevented) return false;
  return !isTypingTarget(e.target);
}

/** "I" inverts the selection: no modifier (Shift too; Caps Lock is fine), not a repeat, not while typing in a field, not
 *  when another handler took the key. */
export function isInvertKey(e: KeyEv & { defaultPrevented?: boolean }): boolean {
  if ((e.key !== 'i' && e.key !== 'I') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
  if (e.repeat || e.isComposing || e.defaultPrevented) return false;
  return !isTypingTarget(e.target);
}

/** A Mod+click: ⌘ on a Mac, Ctrl elsewhere. A Mac never takes Ctrl+click (it is the right click there). */
export const isModClick = (e: { ctrlKey?: boolean; metaKey?: boolean }, mac = isMac()): boolean => !!(mac ? e.metaKey : e.ctrlKey);
