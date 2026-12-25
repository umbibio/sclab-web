/** A no-break space between a number and its unit ("480 MB" never wraps between the two). The helpers that build sizes
 *  and times (fmtSize, gb, fmtDuration ...) write it themselves; this one is for messages built from many places (toasts,
 *  the job card): it runs at render time, so the stored text keeps normal spaces. */
export const nb = (t: string): string => t.replace(/(\d) (MB|GB|KB|TB|ms|s|min|h|dpi|cells|genes)(?![A-Za-z])/g, '$1 $2');

/** "1,234 cells" / "1 cell": a count noun joined to its number by a no-break space, so a chip, heading or tooltip never
 *  wraps between the two. The one builder for count text; `many` only for irregular plurals ("categories"). */
export const fmtCount = (n: number, one: string, many = `${one}s`): string => {
  const k = Math.round(n);
  return `${k.toLocaleString('en-US')}\u00a0${k === 1 ? one : many}`;
};

/** The bell's relative time: "Just now", "2 min ago", "3 h ago" (LayoutB agoText; no-break space before the unit). */
export const fmtAgo = (ms: number): string => {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return 'Just now';
  if (m < 60) return `${m}\u00a0min ago`;
  return `${Math.floor(m / 60)}\u00a0h ago`;
};

/** Displayed sizes are decimal everywhere (1 MB = 1,000,000 bytes, 1 GB = 10^9): one file shows one number whichever
 *  screen shows it, and the size check compares like with like. Part sizes, chunk sizes and the WebAssembly limit stay
 *  binary in the logic (2 ** 20, 2 ** 30); only what is displayed goes through these. */
export const KB = 1e3;
export const MB = 1e6;
export const GB = 1e9;

/** A raw preview cell that holds a number ("12", "-1.5e-3", "1,204", "40%"): it takes .sc-num, a text cell ("HLA-A")
 *  stays proportional. */
export const isNumberText = (v: unknown): boolean => /^\s*[-+\u2212]?(\d[\d,]*(\.\d*)?|\.\d+)([eE][-+\u2212]?\d+)?\s*%?\s*$/.test(String(v ?? ''));

/** "24 KB", "1.2 GB": decimal units, a no-break space before the unit. */
export function fmtSize(bytes: number): string {
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)}\u00a0GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB)}\u00a0MB`;
  if (bytes >= KB) return `${Math.round(bytes / KB)}\u00a0KB`;
  return `${bytes}\u00a0B`;
}

/** "120 of 240 MB" (the total's unit for both, after a no-break space). */
export function sizePair(done: number, total: number): string {
  const [u, d] = total >= GB ? ['GB', GB] : total >= MB ? ['MB', MB] : ['KB', KB];
  const f = (n: number) => (d === GB ? (n / d).toFixed(1) : String(Math.round(n / d)));
  return `${f(done)} of ${f(total)}\u00a0${u}`;
}
