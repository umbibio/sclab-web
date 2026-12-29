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

/** `s` keeping `n` characters around where a group's names differ (from `d`, `r` characters: their common start and
 *  end left out), '…' on each side cut (`…HR1_…`, `…R1_replicate_A`): a few characters before the difference, the
 *  rest after. */
export function keepWindow(s: string, n: number, d: number, r: number): string {
  if (n >= s.length) return s;
  const a = Math.max(0, Math.min(s.length - n, d - Math.ceil(Math.max(0, n - r) / 2)));
  return (a > 0 ? '…' : '') + s.slice(a, a + n) + (a + n < s.length ? '…' : '');
}

/** Text `c` (a label as drawn) may be `name`: the name itself, or a cut of it (its start before the first '…', its end
 *  after the last, the parts between found in that order in between). */
const mayRead = (c: string, name: string): boolean => {
  if (c === name) return true;
  const parts = c.split('…');
  if (parts.length < 2) return false;
  const head = parts[0];
  const tail = parts[parts.length - 1];
  if (!name.startsWith(head) || !name.endsWith(tail)) return false;
  let pos = head.length;
  const end = name.length - tail.length;
  if (end < pos) return false;
  for (const p of parts.slice(1, -1)) {
    const k = name.indexOf(p, pos);
    if (k < 0 || k + p.length > end) return false;
    pos = k + p.length;
  }
  return name.length > parts.reduce((n, p) => n + p.length, 0);
};

/** Collision groups past this size are left as cut (each candidate measures every member). */
const UNIQUE_MAX_GROUP = 64;
/** Past this many labels, a cut is checked only against the labels cut to the same text (not every name). */
const UNIQUE_MAX_LABELS = 400;

/**
 * One plot's labels, each cut (cutLabel) to its `max` px (one for all, or one per label), told apart: labels of
 * different names that a cut made read the same ("gametoc…te_A" three times) are cut again, at the same widths, with
 * the head and tail split elsewhere: the tail grown (or the head) until none could be another of their names
 * and none reads as the plot's other labels; failing that, the end alone ("…R1_replicate_A"), the start alone
 * ("gametocyte_ma…"), then the part where they differ ("…HR1_…"); one that no cut tells apart (too short a room)
 * keeps its first cut. Labels group by what their cut may read as, not by equal text (cut to different widths, two
 * may differ and still read as each other's names). '…' alone (nothing fits) stays.
 */
export function cutLabels(ctx: Measure, labels: readonly string[], max: number | readonly number[]): string[] {
  const mx = (i: number) => (typeof max === 'number' ? max : max[i]);
  const out = labels.map((l, i) => cutLabel(ctx, l, mx(i)));
  // labels whose cut could be another label's name, grouped with those names (a cut of each width: the room left of a
  // slanted label differs, so their texts may differ and still read as each other's)
  // (past UNIQUE_MAX_LABELS: by equal text only, each against the labels cut alike)
  const many = labels.length > UNIQUE_MAX_LABELS;
  const sameCut = new Map<string, number[]>();
  out.forEach((c, i) => sameCut.set(c, [...(sameCut.get(c) ?? []), i]));
  const peers = (i: number) => (many ? sameCut.get(out[i])! : labels.map((_, j) => j));
  const up = labels.map((_, i) => i);
  const find = (i: number): number => (up[i] === i ? i : (up[i] = find(up[i])));
  const clash = new Set<number>();
  out.forEach((c, i) => {
    if (c === labels[i] || c === '…') return;
    for (const j of peers(i))
      if (labels[j] !== labels[i] && mayRead(c, labels[j])) {
        clash.add(i);
        up[find(i)] = find(j);
      }
  });
  const groups = new Map<number, number[]>();
  labels.forEach((_, i) => {
    if (!clash.has(i) && !labels.some((_, j) => clash.has(j) && find(j) === find(i))) return;
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(i);
    else groups.set(r, [i]);
  });
  for (const all of groups.values()) {
    if (new Set(all.map((i) => labels[i])).size < 2 || all.length > UNIQUE_MAX_GROUP) continue;
    const inGroup = new Set(all);
    const others = new Set(out.filter((_, i) => !inGroup.has(i)));
    const moving = all.filter((i) => out[i] !== labels[i] && out[i] !== '…'); // the cut ones; uncut ones stay
    if (!moving.length) continue;
    const kept = moving.map((i) => keptChars(labels[i], out[i]));
    const nMax = Math.max(...kept);
    const orig = moving.map((i) => out[i]);
    // the splits to try: tails nearest the default first (grown before shrunk)
    const base = kept[0] - out[moving[0]].indexOf('…');
    const tails: number[] = [];
    for (let j = 1; j < nMax; j++) for (const t of [base + j, base - j]) if (t >= 1 && t < nMax) tails.push(t);
    // a label told apart: its text could be no other label's name (a cut keeps a start and an end: no other name
    // starts and ends so), nor reads as a label outside its group (the same name twice reads the same, rightly)
    const told = (i: number, c: string) => c !== '…' && !others.has(c) && (many ? all.map((j) => labels[j]) : labels).every((l) => l === labels[i] || !mayRead(c, l));
    const score = (cand: string[]) => cand.reduce((n, c, k) => n + (told(moving[k], c) ? 1 : 0), 0);
    // where the names differ: their common start (`d` characters) and end (`e`) left out
    const names = [...new Set(all.map((i) => labels[i]))];
    let d = 0;
    while (names.every((n) => d < n.length && n[d] === names[0][d])) d++;
    let e = 0;
    while (names.every((n) => e < n.length - d && n[n.length - 1 - e] === names[0][names[0].length - 1 - e])) e++;
    // the cuts to try, in order: start and end around '…' (tails nearest the default first), the end alone
    // ('…R1_replicate_A'), the start alone ('gametocyte_ma…'), the part where they differ ('…HR1_…')
    type Make = (s: string, n: number) => string;
    const splits = tails.map((t): Make => (s, n) => keepSplit(s, n, t));
    const makes: Make[] = [
      ...splits,
      (s, n) => (n >= s.length ? s : '…' + s.slice(s.length - n)),
      (s, n) => keepSplit(s, n, 0),
      (s, n) => keepWindow(s, n, d, Math.max(1, s.length - d - e)),
    ];
    const candOf = (i: number, k: number, make: Make) => {
      let n = kept[k];
      let c = make(labels[i], n);
      while (n > 1 && ctx.measureText(c).width > mx(i)) c = make(labels[i], --n);
      return ctx.measureText(c).width > mx(i) ? '…' : c; // too wide still ('…X…' in 2 characters): no candidate
    };
    // one split for all of them (start and end), the first that tells them all apart, else the one telling most ...
    let best = moving.map((i) => out[i]);
    let bestScore = score(best);
    for (const t of splits) {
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
    // ... else one at a time (labels cut to different widths: the room left of a slanted one; a room too short for a
    // start and an end), each not yet told apart taking the first cut that tells it apart; none does: kept as cut
    for (const t of makes)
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
