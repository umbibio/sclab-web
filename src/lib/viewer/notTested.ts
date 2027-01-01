// The "not tested" lines of a viewer pseudobulk comparison (viewer-first-slice.md §2.6), in the form before Run and
// under the result's settings line: one per reason, at most 5 names (each cut at 40), the whole list in the tooltip.
import { VIEWER_TEXT as T } from './text';

const SHOWN = 5;
const MAX_NAME = 40;

export interface NotTestedLine {
  text: string;
  title: string;
}

const cut = (s: string) => (s.length > MAX_NAME ? `${s.slice(0, MAX_NAME - 1)}…` : s);

/** `items` in the Group by order; reasons: "samples", "cells", none (sclab left it out). */
export function notTestedLines(items: readonly { group: string; reason?: string | null }[]): NotTestedLine[] {
  const by = [
    { say: T.notTestedSamples, names: items.filter((i) => i.reason === 'samples').map((i) => i.group) },
    { say: T.notTestedCells, names: items.filter((i) => i.reason === 'cells').map((i) => i.group) },
    { say: T.notTested, names: items.filter((i) => i.reason !== 'samples' && i.reason !== 'cells').map((i) => i.group) },
  ];
  return by
    .filter((r) => r.names.length)
    .map((r) => ({
      text: r.say(r.names.slice(0, SHOWN).map(cut).join(', ') + (r.names.length > SHOWN ? T.andMore(r.names.length - SHOWN) : '')),
      title: r.names.join(', '),
    }));
}
