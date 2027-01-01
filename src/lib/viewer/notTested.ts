// The "not tested" lines of a viewer pseudobulk comparison (viewer-first-slice.md §2.6), in the form before Run and
// under the result's settings line: one per reason, at most 5 names (each cut at 40), the whole list in the tooltip.
import { VIEWER_TEXT as T } from './text';

const SHOWN = 5;
const MAX_NAME = 40;
const MAX_REASON = 80;

export interface NotTestedLine {
  text: string;
  title: string;
}

const cut = (s: string) => (s.length > MAX_NAME ? `${s.slice(0, MAX_NAME - 1)}…` : s);

/** sclab's words as the start of a line ("Model fit failed: …"), cut; the whole of them is in the tooltip. */
const words = (s: string) => {
  const w = s.charAt(0).toUpperCase() + s.slice(1);
  return w.length > MAX_REASON ? `${w.slice(0, MAX_REASON - 1)}…` : w;
};

/** `items` in the Group by order; reasons: "samples", "cells", none, or sclab's own words (a line per reason). */
export function notTestedLines(items: readonly { group: string; reason?: string | null }[]): NotTestedLine[] {
  const shown = (names: string[]) => names.slice(0, SHOWN).map(cut).join(', ') + (names.length > SHOWN ? T.andMore(names.length - SHOWN) : '');
  const known = (r?: string | null) => (r === 'samples' || r === 'cells' ? r : '');
  const others = [...new Set(items.map((i) => (known(i.reason) ? '' : (i.reason ?? ''))).filter(Boolean))];
  const by = [
    { say: T.notTestedSamples, names: items.filter((i) => i.reason === 'samples').map((i) => i.group), why: '' },
    { say: T.notTestedCells, names: items.filter((i) => i.reason === 'cells').map((i) => i.group), why: '' },
    { say: T.notTested, names: items.filter((i) => !i.reason).map((i) => i.group), why: '' },
    ...others.map((why) => ({ say: (names: string) => T.notTestedWhy(words(why), names), names: items.filter((i) => i.reason === why).map((i) => i.group), why })),
  ];
  return by
    .filter((r) => r.names.length)
    .map((r) => ({ text: r.say(shown(r.names)), title: r.why ? T.notTestedWhy(r.why, r.names.join(', ')) : r.names.join(', ') }));
}
