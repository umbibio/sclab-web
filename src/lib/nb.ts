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
