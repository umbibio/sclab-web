// Start over (docs/contracts/start-over.md): its words and the History row of the entry "Started over". Pure, so
// History (historyRows) and steps can use it; the dialog's state and the run are in startOver.svelte.ts.
import { fmtCount } from '../nb';
import { fmtInt } from './clock.svelte';

/** The History entry of a start over (sclab_web.start_over.STEP). */
export const STARTED_OVER = 'Started over';

export const SO_TEXT = {
  menu: 'Start over…',
  title: 'Start over from the original file?',
  body: (name: string, shape: [number, number]) => `${name} reopens as first opened · ${fmtInt(shape[0])} × ${fmtInt(shape[1])}`,
  columns: 'Cell columns',
  keepSome: 'Keep some',
  clearAll: 'Clear all',
  yours: 'Yours',
  steps: 'From steps',
  all: 'All',
  none: 'None',
  filter: 'Filter columns',
  noMatch: 'No matching columns',
  keeps: (n: number) => `Keeps ${fmtCount(n, 'column')}`,
  dropped: (n: number) => `${fmtInt(n)} dropped ${n === 1 ? 'cell comes' : 'cells come'} back · kept columns are empty for them`,
  note: 'You can go back from History until you unload the dataset',
  cancel: 'Cancel',
  run: 'Start over',
  job: 'Starting over',
  reopening: (file: string) => `Reopening ${file}`,
  sourceGone: (file: string) => `Can't reopen ${file} · the original file isn't available`,
  open: 'Open…',
  failed: (detail: string) => `Can't start over · ${detail}`,
  canceled: 'stopped',
  done: (kept: number) => `Started over · ${fmtCount(kept, 'column')} kept`,
  kept: (names: string[]) => `kept ${names.join(', ')}`,
  cleared: 'cleared all columns',
  before: 'Before start over',
  beforeTip: 'Not saved with the dataset',
  restore: 'Restore',
  undone: 'Start over undone',
  noSource: "The original file isn't available",
} as const;

/** Columns above this many get a filter field. */
export const SO_FILTER_ABOVE = 12;

/** The params of a "Started over" row: "kept leiden_named, condition, notes", or "cleared all columns"; null for any
 *  other step. */
export function startOverText(step: string, p: Record<string, unknown> | null | undefined): string | null {
  if (step !== STARTED_OVER) return null;
  const kept = Array.isArray(p?.kept) ? p.kept.filter((c): c is string => typeof c === 'string') : [];
  return kept.length ? SO_TEXT.kept(kept) : SO_TEXT.cleared;
}
