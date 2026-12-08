// Last-run marker (HANDOFF "Last-run marker"): the item of the latest successful History entry that ran a step. Pure,
// from History, so it moves on every successful run (steps outside the workflow too) and back when History is
// shortened (Stop's restore, Undo, a reopened dataset). Failed and canceled runs leave it; load, merge, Keep / Drop and
// Label (data actions) do not count; neither does the hidden Combine call of Doublet Detection (the dot stays on Doublet
// Detection, which runs it).
import type { HistoryEntry } from '../backend/protocol';

/** entries that are data actions or hidden calls, not runs of a step (the same names as ranmarks.ts: Keep / Drop,
 *  Label, and the Combine calls of Doublet Detection) */
const NOT_RUNS = new Set(['filter_rows', 'apply_label', 'Combine Doublet Calls']);

export interface LastRun {
  /** the item key (a slot id, or the step's name outside the workflow) */
  key: string;
  /** clock time of the run, "HH:MM" local; '' when the entry has no time */
  at: string;
}

/** "14:03" from an ISO time; '' when absent or not a date */
export function clockAt(iso: string | null | undefined): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The last run. `keyOf` maps an entry to its item key: `undefined` when the entry is not a step (load, merge, ...:
 *  skipped), `null` for a step with no item here (its slot is not in the active workflow: no marker). */
export function lastRun(history: readonly HistoryEntry[], keyOf: (e: HistoryEntry) => string | null | undefined): LastRun | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const e = history[i];
    if ((e.status ?? 'success') !== 'success') continue;
    if (NOT_RUNS.has(e.step)) continue;
    const key = keyOf(e);
    if (key === undefined) continue;
    return key === null ? null : { key, at: clockAt(e.time) };
  }
  return null;
}

/** Tooltip part: "Last run · 14:03", or "Last run" without a time */
export const lastRunTip = (at: string) => (at ? `Last run · ${at}` : 'Last run');
