// Last-run marker (HANDOFF "Last-run marker"): the item of the latest successful History entry that ran a step. Pure,
// from History, so it moves on every successful run (steps outside the workflow too) and back when History is
// shortened (Stop's restore, Undo, a reopened dataset). Failed and canceled runs leave it; load, merge, Keep / Drop and
// Label (data actions), the column edits (drop_columns, add_column, set_categories, to_categorical) and Drop embeddings do not count; neither does the Combine call Doublet Detection runs after each detection (the
// dot stays on Doublet Detection). The user's own Combine and Drop doublets (Combine calls area) mark Doublet Detection.
import type { HistoryEntry } from '../backend/protocol';

/** entries that are data actions or hidden calls, not runs of a step (the same names as ranmarks.ts: Keep / Drop, the column edits,
 *  Label, and the Combine calls of Doublet Detection) */
const COMBINE = 'Combine Doublet Calls';
/** Doublet Detection's History name (sclab records the step description) */
const DETECTION = 'Doublet Detection';
const NOT_RUNS = new Set(['filter_rows', 'apply_label', 'drop_columns', 'add_column', 'set_categories', 'to_categorical', 'drop_embeddings', COMBINE]); // the column edits: state/columns COLUMN_STEP_NAMES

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
export function lastRun(
  history: readonly HistoryEntry[],
  keyOf: (e: HistoryEntry) => string | null | undefined,
  detection = DETECTION,
): LastRun | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const e = history[i];
    if ((e.status ?? 'success') !== 'success') continue;
    let owner: HistoryEntry = e;
    if (NOT_RUNS.has(e.step)) {
      // the Combine calls area's own Combine / Drop doublets: Doublet Detection's run, at this entry's time
      const det = combineAreaAction(history, i, detection) ? detectionBefore(history, i, detection) : null;
      if (!det) continue;
      owner = det;
    }
    const key = keyOf(owner);
    if (key === undefined) continue;
    return key === null ? null : { key, at: clockAt(e.time) };
  }
  return null;
}

const ok = (e: HistoryEntry | undefined) => !!e && (e.status ?? 'success') === 'success';
/** sclab's own Combine call: the one right after a successful detection run */
const autoCombine = (h: readonly HistoryEntry[], i: number, det: string) => ok(h[i - 1]) && h[i - 1].step === det;

/** Entry i is the user's Combine (not the one after a detection) or Drop doublets (a drop by doublet_label only) */
function combineAreaAction(h: readonly HistoryEntry[], i: number, det: string): boolean {
  const e = h[i];
  if (e.step === COMBINE) return !autoCombine(h, i, det);
  if (e.step !== 'filter_rows') return false;
  const f = (e.params?.filters ?? {}) as Record<string, unknown>;
  return e.params?.drop === true && Object.keys(f).length === 1 && 'doublet_label' in f;
}

/** The latest detection run before entry i: the entry its own Combine call follows */
function detectionBefore(h: readonly HistoryEntry[], i: number, det: string): HistoryEntry | null {
  for (let j = i - 1; j >= 0; j--) if (h[j].step === det && ok(h[j])) return h[j];
  return null;
}

/** Tooltip part: "Last run · 14:03", or "Last run" without a time */
export const lastRunTip = (at: string) => (at ? `Last run · ${at}` : 'Last run');
