// The bounds of a plot by groups (Violin, Strip, Density by a group; Violins by group; Dot plot): checked on the columns as read,
// whatever their kind (a text column's categories are only known once read), before any gene is read or any number
// computed. Over a bound: TooMany, shown in the band ("leiden has 120 groups · 100 at most"). No DOM.
import { SPLIT_GROUPS_MAX, SPLIT_VALS_MAX } from '../lib/state/genes';
import { GENE_GROUPS_MAX } from './config';
import { EMBED_TEXT as T, type TextPart } from './text';
import type { Cats } from './genes';

/** A plot over a bound (or with nothing to draw): `text` the band's words, `column` the column that is over (the
 *  band's name when set), `parts` the words with the column names apart (shown in mono). */
export class TooMany extends Error {
  readonly text: string;
  constructor(
    textOrParts: string | TextPart[],
    readonly column = '',
  ) {
    const text = typeof textOrParts === 'string' ? textOrParts : textOrParts.map((p) => p.t).join('');
    super(text);
    this.text = text;
    this.parts = typeof textOrParts === 'string' ? null : textOrParts;
  }
  readonly parts: TextPart[] | null;
}

/** Categories with cells (codes in range): one pass, memory by the categories. */
export function usedCount(c: Cats): number {
  const nc = c.categories.length;
  const seen = new Uint8Array(nc);
  let k = 0;
  for (let i = 0; i < c.codes.length; i++) {
    const g = c.codes[i];
    if (g >= 0 && g < nc && !seen[g]) {
      seen[g] = 1;
      k++;
    }
  }
  return k;
}

/** Why groups `group` (split by `split`) are over the bounds, null when they fit: GENE_GROUPS_MAX groups with cells;
 *  with a split the app's Split by limits (8 values, 60 groups x values). */
export function overBounds(group: Cats | null, groupName: string, split: Cats | null, splitName: string): { parts: TextPart[]; column: string } | null {
  if (!group) return null;
  const ng = usedCount(group);
  if (ng > GENE_GROUPS_MAX) return { parts: T.groupsMax(groupName, ng, GENE_GROUPS_MAX), column: groupName };
  if (!split) return null;
  const ns = usedCount(split);
  if (ns > SPLIT_VALS_MAX) return { parts: T.valuesMax(splitName, ns, SPLIT_VALS_MAX), column: splitName };
  if (ng * ns > SPLIT_GROUPS_MAX) return { parts: T.combosMax(groupName, splitName, ng * ns, SPLIT_GROUPS_MAX), column: splitName };
  return null;
}

/** Throws TooMany when over the bounds (overBounds). */
export function checkGroups(group: Cats | null, groupName: string, split: Cats | null = null, splitName = '') {
  const o = overBounds(group, groupName, split, splitName);
  if (o) throw new TooMany(o.parts, o.column);
}

const GROUPED = new Set(['density', 'violin', 'strip', 'violins', 'dots']);
const SPLIT = new Set(['violin', 'strip', 'violins']);

/** A plot's group and split columns (by its kind: none for Embedding, Histogram and Trend, no split for Density and
 *  Dot plot), read and bounded (checkGroups) before the caller reads a gene or computes anything. */
export async function readGroups(
  s: { plot: string; group: string | null; split: string | null },
  cat: (name: string | null) => Promise<Cats | null>,
): Promise<[Cats | null, Cats | null]> {
  if (!GROUPED.has(s.plot) || !s.group) return [null, null];
  const split = SPLIT.has(s.plot) ? s.split : null;
  const [g, sp] = await Promise.all([cat(s.group), cat(split)]);
  checkGroups(g, s.group, sp, split ?? '');
  return [g, sp];
}
