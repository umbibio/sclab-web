// Labels cut to a width, for every canvas plot (dist1dDraw's groups, genesDraw's groups and X column).

/** Narrowest character at the labels' fonts (11–12 px; an 'i' or a space is over 2 px): a label longer than
 *  max / MIN_CHAR_PX characters can't fit in `max` px, so it isn't measured whole. */
const MIN_CHAR_PX = 2;

/** Longest characters of `s` that fit in `max` px. The same result as cutting two characters at a time and adding '…'
 *  (the largest prefix of at most length - 2 characters, plus '…', that fits; '…' at least), found by doubling then
 *  halving, so a long label (16 KB) costs a few short measures, not one per character. Over max(256, max / 2)
 *  characters a label is taken as wider than `max` without measuring it (MIN_CHAR_PX). */
export function cutLabel(ctx: Pick<CanvasRenderingContext2D, 'measureText'>, s: string, max: number): string {
  if (s.length <= 1) return s;
  if (s.length <= Math.max(256, max / MIN_CHAR_PX) && ctx.measureText(s).width <= max) return s;
  const top = s.length - 2;
  const fits = (m: number) => ctx.measureText(s.slice(0, m) + '…').width <= max;
  let good = 0;
  let bad = top + 1;
  for (let m = Math.min(top, 8); ; m = Math.min(top, m * 2)) {
    if (!fits(m)) {
      bad = m;
      break;
    }
    good = m;
    if (m === top) break;
  }
  while (bad - good > 1) {
    const mid = (good + bad) >> 1;
    if (fits(mid)) good = mid;
    else bad = mid;
  }
  return s.slice(0, good) + '…';
}
