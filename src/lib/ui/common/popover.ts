// Shared helpers for a menu that opens from a button but must not live inside the button's scroll container or stacking
// context: `portal` moves it to the end of <body>, `popoverPlace` gives it a fixed position anchored to the button
// (below when there's room, else above, kept inside the viewport), `closeOnScroll` closes it when anything behind it
// scrolls (a fixed menu would detach from its button).

export type Rect = { left: number; right: number; top: number; bottom: number };

/** Fixed-position CSS for a menu `width` wide anchored to `r` (the button's rect): right edge on the button's, 8 px inside
 *  the viewport, below the button when `want` px fit there (or there's more room below than above), else above; the
 *  height is capped to the room on the chosen side. */
export function popoverPlace(r: Rect, vw: number, vh: number, width: number, want = 80): string {
  const below = vh - r.bottom - 12;
  const above = r.top - 12;
  const down = below >= want || below >= above;
  const left = Math.max(8, Math.min(r.right - width, vw - width - 8));
  const room = Math.max(60, down ? below : above);
  return `left:${left}px;max-height:${room}px;` + (down ? `top:${r.bottom + 4}px;` : `bottom:${vh - r.top + 4}px;`);
}

/** The visible viewport (window.visualViewport: its size and where it sits in the layout viewport, CSS px). */
export type VisualBox = { offsetLeft: number; offsetTop: number; width: number; height: number };

/** Fixed-position CSS that covers the visible viewport `v`, for a modal's scrim: on a phone the layout viewport is the
 *  app's min-width (1280 px), so `inset: 0` and 100vw would centre a dialog off screen. Its size also as --vv-w and
 *  --vv-h (the dialog's caps). */
export function visualBoxStyle(v: VisualBox): string {
  const px = (n: number) => `${Math.round(n)}px`;
  return `left:${px(v.offsetLeft)};top:${px(v.offsetTop)};width:${px(v.width)};height:${px(v.height)};right:auto;bottom:auto;--vv-w:${px(v.width)};--vv-h:${px(v.height)}`;
}

/** Svelte action: render the node at the end of <body>. */
export function portal(node: HTMLElement) {
  document.body.appendChild(node);
  return { destroy: () => node.remove() };
}

/** Call `close` on any scroll outside `menuSelector` (capture phase, so it sees scrolls of any container); returns the
 *  unsubscribe. */
export function closeOnScroll(menuSelector: string, close: () => void): () => void {
  const onScroll = (e: Event) => {
    const t = e.target as Element | null;
    if (!(t instanceof Element && t.closest(menuSelector))) close();
  };
  document.addEventListener('scroll', onScroll, true);
  return () => document.removeEventListener('scroll', onScroll, true);
}
