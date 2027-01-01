// The "not tested" lines of a viewer pseudobulk comparison (viewer-first-slice.md §2.6), in the form before Run and
// under the result's settings line: one per reason, at most 5 names (each cut at 40), the whole list in the tooltip.
// A fit or a test that failed: sclab's words are in the tooltip only, a row per group.
import { VIEWER_TEXT as T } from './text';

const SHOWN = 5;
const MAX_NAME = 40;

export interface NotTestedLine {
  text: string;
  title: string;
}

const cut = (s: string) => (s.length > MAX_NAME ? `${s.slice(0, MAX_NAME - 1)}…` : s);

/** The line a reason goes on: "samples", "cells", or by sclab's words "fit" ("model fit failed: …") or "test"
 *  ("test failed: …"); "none" for no reason and for any other words. */
const lineOf = (reason?: string | null) => {
  if (reason === 'samples' || reason === 'cells') return reason;
  if (reason?.startsWith('model fit failed:')) return 'fit';
  return reason?.startsWith('test failed:') ? 'test' : 'none';
};

/** `items` in the Group by order; reasons: "samples", "cells", none, or sclab's own words. */
export function notTestedLines(items: readonly { group: string; reason?: string | null }[]): NotTestedLine[] {
  const shown = (names: string[]) => names.slice(0, SHOWN).map(cut).join(', ') + (names.length > SHOWN ? T.andMore(names.length - SHOWN) : '');
  const by = [
    { line: 'samples', say: T.notTestedSamples },
    { line: 'cells', say: T.notTestedCells },
    { line: 'none', say: T.notTested },
    { line: 'fit', say: T.notTestedFit },
    { line: 'test', say: T.notTestedTest },
  ];
  return by.flatMap(({ line, say }) => {
    const of = items.filter((i) => lineOf(i.reason) === line);
    if (!of.length) return [];
    const names = of.map((i) => i.group);
    const words = line !== 'samples' && line !== 'cells' && of.some((i) => i.reason);
    const title = words ? of.map((i) => (i.reason ? T.notTestedRow(i.group, i.reason) : i.group)).join('\n') : names.join(', ');
    return [{ text: say(shown(names)), title }];
  });
}
