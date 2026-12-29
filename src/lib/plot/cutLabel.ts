// Labels cut to a width, for every canvas plot (dist1dDraw's groups, genesDraw's groups and X column), and the group
// labels' slant rule shared by the app and the embed (HANDOFF "Group labels in the app's violin, box and strip plots",
// embed SPEC §2.4).

type Measure = Pick<CanvasRenderingContext2D, 'measureText'>;

/** Narrowest character at the labels' fonts (11–12 px; an 'i' or a space is over 2 px): a label longer than
 *  max / MIN_CHAR_PX characters can't fit in `max` px, so it isn't measured whole. */
const MIN_CHAR_PX = 2;

/** A label cut in the middle keeps at least this many characters of its end (look-alike names stay distinct). */
export const MIN_TAIL = 4;

/** `s` keeping `n` of its characters: its start and its end around '…' (`gametoc…_HR2`), the end a third of them and
 *  MIN_TAIL at least; under MIN_TAIL + 1 characters, the start only (`gam…`). */
export function keepChars(s: string, n: number): string {
  if (n >= s.length) return s;
  if (n < MIN_TAIL + 1) return s.slice(0, Math.max(0, n)) + '…';
  const tail = Math.min(n - 1, Math.max(MIN_TAIL, Math.floor(n / 3)));
  return s.slice(0, n - tail) + '…' + s.slice(s.length - tail);
}

/** Longest cut of `s` (keepChars) that fits in `max` px: cut in the middle, the start and the end kept. At most
 *  length - 2 characters kept (a cut drops two at least); '…' alone when nothing fits (callers never draw it). Found by
 *  doubling then halving, so a long label (16 KB) costs a few short measures, not one per character. Over
 *  max(256, max / 2) characters a label is taken as wider than `max` without measuring it (MIN_CHAR_PX). */
export function cutLabel(ctx: Measure, s: string, max: number): string {
  if (s.length <= 1) return s;
  if (s.length <= Math.max(256, max / MIN_CHAR_PX) && ctx.measureText(s).width <= max) return s;
  const top = s.length - 2;
  const fits = (m: number) => ctx.measureText(keepChars(s, m)).width <= max;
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
  return keepChars(s, good);
}

/** Characters of `s` a cut (cutLabel) kept: all of an uncut label. */
export const keptChars = (s: string, t: string): number => (t === s ? s.length : t.length - 1);

/** `s` keeping `n` characters, `tail` of them from its end around '…'; `tail` 0: the start only, '…' at the end. */
export function keepSplit(s: string, n: number, tail: number): string {
  if (n >= s.length) return s;
  const t = Math.max(0, Math.min(tail, n - 1));
  return t ? s.slice(0, n - t) + '…' + s.slice(s.length - t) : s.slice(0, Math.max(0, n)) + '…';
}

/** Text `c` (a label as drawn) may be `name`: the name itself, or a cut of it (its start before '…', its end after). */
const mayRead = (c: string, name: string): boolean => {
  if (c === name) return true;
  const k = c.indexOf('…');
  if (k < 0) return false;
  const head = c.slice(0, k);
  const tail = c.slice(k + 1);
  return name.length > head.length + tail.length && name.startsWith(head) && name.endsWith(tail);
};

/** Collision groups past this size are left as cut (each candidate measures every member). */
const UNIQUE_MAX_GROUP = 64;

/**
 * One plot's labels, each cut (cutLabel) to its `max` px (one for all, or one per label), told apart: labels of
 * different names that a cut made read the same ("gametoc…te_A" three times) are cut again, at the same widths, with
 * the head and tail split elsewhere: the tail grown (or the head) until none could be another of their names
 * and none reads as the plot's other labels; failing that, cut at the end (the start kept, "gametocyte_ma…"); one
 * that no split tells apart (too short a room) keeps its first cut. '…' alone (nothing fits) stays.
 */
export function cutLabels(ctx: Measure, labels: readonly string[], max: number | readonly number[]): string[] {
  const mx = (i: number) => (typeof max === 'number' ? max : max[i]);
  const out = labels.map((l, i) => cutLabel(ctx, l, mx(i)));
  const byCut = new Map<string, number[]>();
  out.forEach((c, i) => {
    if (c === labels[i] || c === '…') return;
    const g = byCut.get(c);
    if (g) g.push(i);
    else byCut.set(c, [i]);
  });
  for (const [cut, idx] of byCut) {
    // every label reading `cut`: uncut ones of that text too (a name equal to another's cut)
    const all = out.flatMap((c, i) => (c === cut ? [i] : []));
    if (new Set(all.map((i) => labels[i])).size < 2 || all.length > UNIQUE_MAX_GROUP) continue;
    const others = new Set(out.filter((c) => c !== cut));
    const moving = idx; // the cut ones; an uncut label of that text stays as it is
    const kept = moving.map((i) => keptChars(labels[i], out[i]));
    const nMax = Math.max(...kept);
    const orig = moving.map((i) => out[i]);
    // the splits to try: tails nearest the default first (grown before shrunk), then the end cut (tail 0)
    const base = kept[0] - out[moving[0]].indexOf('…');
    const tails: number[] = [];
    for (let d = 1; d < nMax; d++) for (const t of [base + d, base - d]) if (t >= 1 && t < nMax) tails.push(t);
    tails.push(0);
    // a label told apart: its text could be no other name's in the group (a cut keeps a start and an end: no other
    // name starts and ends so), nor reads as a label outside it (the same name twice reads the same, rightly)
    const told = (i: number, c: string) => c !== '…' && !others.has(c) && all.every((j) => labels[j] === labels[i] || !mayRead(c, labels[j]));
    const score = (cand: string[]) => cand.reduce((n, c, k) => n + (told(moving[k], c) ? 1 : 0), 0);
    const candOf = (i: number, k: number, t: number) => {
      let n = kept[k];
      let c = keepSplit(labels[i], n, t);
      while (n > 1 && ctx.measureText(c).width > mx(i)) c = keepSplit(labels[i], --n, t);
      return c;
    };
    // one split for all of them, the first that tells them all apart ...
    let best = moving.map((i) => out[i]);
    let bestScore = score(best);
    for (const t of tails) {
      const cand = moving.map((i, k) => candOf(i, k, t));
      const sc = score(cand);
      if (sc > bestScore) {
        best = cand;
        bestScore = sc;
        if (sc === moving.length) break;
      }
    }
    moving.forEach((i, k) => (out[i] = best[k]));
    if (bestScore === moving.length) continue;
    // ... else one at a time (labels cut to different widths: the room left of a slanted one), each not yet told
    // apart taking the first split that tells it apart; none does: kept as cut
    for (const t of tails)
      moving.forEach((i, k) => {
        if (told(i, out[i])) return;
        const c = candOf(i, k, t);
        if (told(i, c)) out[i] = c;
      });
    // those no split tells apart: as first cut
    moving.forEach((i, k) => {
      if (!told(i, out[i])) out[i] = orig[k];
    });
  }
  return out;
}

/** A group label kept level when its slot leaves it this many characters (or all of a shorter one); else all at -45°. */
export const LEVEL_MIN_CHARS = 6;
/** The -45° labels' band: at most this share of the plot's height (past it, labels are cut to fit). */
export const BAND_MAX_FRAC = 0.3;

export interface Slant {
  /** px the -45° labels are cut to (along the text) */
  len: number;
  /** the label band's height (px) */
  h: number;
}

/** Whether group labels slant, and how far: null (level) when every label cut to its slot (`room` px) keeps
 *  LEVEL_MIN_CHARS characters (or all of a shorter one); else the -45° labels' length, the longest label's (cut to
 *  fit) up to the band's cap, BAND_MAX_FRAC of `plotH` (never less than 6 characters and '…'), and the band's
 *  height. `ctx.font` is the labels' font. */
export function slantOf(ctx: Measure, labels: readonly string[], room: number, plotH: number): Slant | null {
  const short = labels.some((l) => {
    const t = cutLabel(ctx, l, room);
    return keptChars(l, t) < Math.min(LEVEL_MIN_CHARS, l.length);
  });
  if (!short) return null;
  let six = 0;
  for (const l of labels) six = Math.max(six, ctx.measureText(keepChars(l, LEVEL_MIN_CHARS)).width);
  const cap = Math.max(six, (BAND_MAX_FRAC * plotH - 12) / Math.SQRT1_2);
  let wide = 0;
  for (const l of labels) wide = Math.max(wide, ctx.measureText(cutLabel(ctx, l, cap)).width);
  const len = Math.min(wide, cap);
  return { len, h: Math.ceil(len * Math.SQRT1_2) + 12 };
}

// ---------------------------------------------------------------- access (HANDOFF "Group labels …": Access)

/** Group names the plot's accessible description lists at most; the rest are counted. */
export const GROUPS_LISTED = 50;
/** A tapped label's full name stays this long (ms; touch has no hover). */
export const LABEL_TAP_MS = 2500;

export const GROUP_LABELS_TEXT = {
  /** the plot's accessible description: "Groups: a, b, c", past GROUPS_LISTED "… and 12 more"; '' without groups */
  groups: (names: readonly string[]) =>
    names.length ? `Groups: ${names.slice(0, GROUPS_LISTED).join(', ')}${names.length > GROUPS_LISTED ? ` and ${(names.length - GROUPS_LISTED).toLocaleString('en-US')} more` : ''}` : '',
};
