// "Next · <step>" in the step panel's Run row (HANDOFF "Next step button"). Pure: the next slot of the selected
// workflow's row, which button is primary, and the truncated name. Next only navigates (a guide, not a gate).

/** the part of a step item the rule reads (StepItem in steps.svelte.ts) */
export interface NextItem {
  key: string;
  label: string;
}

/** names longer than this are cut with an ellipsis (the tooltip carries the full name) */
export const NEXT_NAME_MAX = 24;

/** The item after `sel` in the row (the workflow's slots whose `when` holds, in order). None when `sel` is the last
 *  one, is not in the row (opened from All steps, or its `when` fails), or the data is view only. */
export function nextItem<T extends NextItem>(row: readonly T[], sel: string, viewOnly: boolean): T | null {
  if (viewOnly) return null;
  const at = row.findIndex((i) => i.key === sel);
  return at >= 0 ? (row[at + 1] ?? null) : null;
}

/** Run is always primary. Next is primary too only after a successful run that is current: "Last run succeeded", no
 *  "Ran on N cells" mark (`ranOn` 0) and not running. Otherwise (never run, failed, canceled, out of date) Next is
 *  secondary. */
export function nextPrimary(status: string, ranOn: number, running = false): boolean {
  return status === 'ok' && !ranOn && !running;
}

/** The name on the button: whole up to 24 characters, else the first 24 with an ellipsis. */
export function nextName(label: string): string {
  return label.length > NEXT_NAME_MAX ? `${label.slice(0, NEXT_NAME_MAX).trimEnd()}…` : label;
}

/** Tooltip: the full name, only when the button shows it cut. */
export function nextTip(label: string): string {
  return label.length > NEXT_NAME_MAX ? label : '';
}
