// Virtual scrolling of a table view: the rows in view, with a margin, out of `n` rows of `rowH` px.

/** Rows drawn before the box is measured (and the first render). */
export const FIRST_ROWS = 40;
/** Rows drawn above and below the ones in view. */
export const OVERSCAN = 10;

/** The rows to draw [start, end) for a box `height` px tall scrolled to `top`. */
export function windowOf(n: number, top: number, height: number, rowH: number): { start: number; end: number } {
  if (height <= 0 || rowH <= 0) return { start: 0, end: Math.min(n, FIRST_ROWS) };
  const start = Math.max(0, Math.floor(top / rowH) - OVERSCAN);
  const end = Math.min(n, Math.ceil((top + height) / rowH) + OVERSCAN);
  return { start: Math.min(start, end), end };
}
