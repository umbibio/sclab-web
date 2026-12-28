// The embed's own timings and sizes (SPEC.md §2; "Still loading" after 5 s confirmed by the user on 2026-12-27), and
// the deploy's addresses. The reader's caps (cells, bytes, the gene cap, the request timeout) are in
// packages/anndata-zarr/src/limits.ts.

/** "Still loading · <host> is slow" after this long (ms) */
export const STILL_LOADING_MS = 5_000;
/** lazy start: requests begin when the frame is within this many px of the viewport (ignored by browsers in a
 *  cross-origin frame, where the frame's own loading="lazy" does the distance part) */
export const LAZY_MARGIN_PX = 200;
/** a host that can enlarge answers `hello` within this long (ms) */
export const HELLO_WAIT_MS = 500;
/** the zoom and two-finger hints stay this long (ms) */
export const HINT_MS = 1_500;
/** genes of a dot plot at most */
export const GENES_MAX = 12;
/** characters of `title` */
export const TITLE_MAX = 80;
/** a picker with less room than this under its field opens from the top of the frame (px) */
export const PICKER_MIN_BELOW = 150;
/** a phone: a coarse pointer and a screen under this on its short side (px) */
export const PHONE_SHORT_SIDE = 600;
/** the smallest frame with a plot (px) */
export const MIN_W = 320;
export const MIN_H = 200;
/** under this height the legend is behind Legend at any width (px) */
export const LEGEND_MIN_H = 280;
/** genes listed in a picker for a search (the rest: type more) */
export const PICKER_GENES = 50;

const env = import.meta.env as Record<string, string | undefined>;

/** The viewer's address (Explore in viewer ↗), e.g. https://view.example.org/; empty: no Explore. */
export const VIEWER_URL = (env.VITE_SCLAB_VIEWER_URL ?? '').trim();
/** The sclab site the badge links to; empty: the badge is not a link. */
export const SITE_URL = (env.VITE_SCLAB_SITE_URL ?? '').trim();
/** Hosts the deploy blocks, comma-separated (exact, or a parent domain). */
export const BLOCKED_HOSTS: readonly string[] = (env.VITE_SCLAB_EMBED_BLOCKED ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

/** An address from the deploy's environment, if it is an absolute https one. */
export function httpsOrEmpty(v: string): string {
  try {
    return new URL(v).protocol === 'https:' ? v : '';
  } catch {
    return '';
  }
}
