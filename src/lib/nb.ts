/** A no-break space between a number and its unit ("480 MB" never wraps between the two). The helpers that build sizes
 *  and times (fmtSize, gb, fmtDuration ...) write it themselves; this one is for messages built from many places (toasts,
 *  the job card): it runs at render time, so the stored text keeps normal spaces. */
export const nb = (t: string): string => t.replace(/(\d) (MB|GB|KB|TB|ms|s|min|h|dpi|cells|genes)(?![A-Za-z])/g, '$1 $2');
