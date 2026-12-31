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

/** A plain letter key (`letter` lower case): no modifier (Shift too; Caps Lock is fine), not a repeat, not while
 *  composing (IME), not when another handler took the key, not while typing in a field. Matched on `e.key`; where the
 *  layout types no Latin letter there (`e.key` not a-z), on the physical key (`e.code`, "KeyC"). */
export function isPlainKey(e: KeyEv & { code?: string; defaultPrevented?: boolean }, letter: string): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat || e.isComposing || e.defaultPrevented) return false;
  const k = (e.key ?? '').toLowerCase();
  const hit = /^[a-z]$/.test(k) ? k === letter : e.code === `Key${letter.toUpperCase()}`;
  return hit && !isTypingTarget(e.target);
}

/** "I" inverts the selection: no modifier (Shift too; Caps Lock is fine), not a repeat, not while typing in a field, not
 *  when another handler took the key. */
export const isInvertKey = (e: KeyEv & { code?: string; defaultPrevented?: boolean }): boolean => isPlainKey(e, 'i');

/** "C" opens the plot's Color column picker: the same rules as "I". */
export const isColorKey = (e: KeyEv & { code?: string; defaultPrevented?: boolean }): boolean => isPlainKey(e, 'c');

/** What is open in the page that owns the keys: a menu, a listbox, a dialog. */
export const OVERLAY = '[role="menu"], [role="listbox"], [role="dialog"], dialog[open]';
/** A menu, listbox or dialog is open in `doc`. */
export const overlayOpen = (doc: { querySelector?: (sel: string) => unknown } | null | undefined = typeof document === 'undefined' ? undefined : document): boolean =>
  !!doc?.querySelector?.(OVERLAY);

/** Where a plot key ("I", "C") does nothing: single-key shortcuts off (Settings › Keyboard), a menu, listbox or dialog
 *  open, the step catalog open, a lasso, box or range being dragged, a pseudotime path being drawn. */
export interface PlotKeyGuards {
  /** Settings › Keyboard "Single-key shortcuts" */
  single: boolean;
  overlay: boolean;
  catOpen: boolean;
  dragging: boolean;
  drawing: boolean;
}
export const plotKeyBlocked = (o: PlotKeyGuards): boolean => !o.single || o.overlay || o.catOpen || o.dragging || o.drawing;

/** "C": the key, its guards, and a plot in view with a Color (a 2D or 3D cell plot; not 1D, a Genes tab or a figure;
 *  not in the embed, where the host page owns the keyboard). */
export function colorKeyOk(e: KeyEv & { code?: string; defaultPrevented?: boolean }, o: PlotKeyGuards & { colorable: boolean; embed?: boolean }): boolean {
  return isColorKey(e) && o.colorable && !o.embed && !plotKeyBlocked(o);
}

/** "/" focuses the gene search: Shift allowed (some layouts type "/" with it), no Ctrl / ⌘ / Alt, not a repeat or while
 *  composing, not when another handler took the key, not while typing in a field, not with a menu, listbox or dialog
 *  open (focus on its button would move to the search behind it), not while a path is drawn (the search is locked). */
export function isGeneSearchKey(e: KeyEv & { defaultPrevented?: boolean }, o: { overlay: boolean; locked: boolean }): boolean {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.isComposing || e.defaultPrevented) return false;
  return !o.locked && !o.overlay && !isTypingTarget(e.target);
}

/** A Mod+click: ⌘ on a Mac, Ctrl elsewhere. A Mac never takes Ctrl+click (it is the right click there). */
export const isModClick = (e: { ctrlKey?: boolean; metaKey?: boolean }, mac = isMac()): boolean => !!(mac ? e.metaKey : e.ctrlKey);
