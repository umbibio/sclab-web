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

// ---------------------------------------------------------------- Previous / Next and "Run, then PCA" (designer spec
// 2026-12-17): the header's chevrons only navigate the row ("[" and "]" when focus isn't in a field); the button beside
// Run runs (or queues) this step, then opens the next one. Steps not in the row get neither: only Run / Queue.

/** The item before `sel` in the row, null for the first one or a step not in the row. */
export function prevItem<T extends NextItem>(row: readonly T[], sel: string): T | null {
  const at = row.findIndex((i) => i.key === sel);
  return at > 0 ? row[at - 1] : null;
}

/** The modifier as the tooltips show it: "⌘+" on a Mac, "Ctrl+" elsewhere ("⌘+Enter", "Ctrl+Enter"). */
export function modKey(platform = typeof navigator !== 'undefined' ? navigator.platform || navigator.userAgent : ''): string {
  return /Mac|iPhone|iPad/i.test(platform) ? '⌘+' : 'Ctrl+';
}

export const NAV_TEXT = {
  prev: (label: string) => `Previous: ${label} · [`,
  next: (label: string) => `Next: ${label} · ]`,
  first: 'First step',
  last: 'Last step',
  runKeys: (mod: string) => `${mod}Enter`,
  thenKeys: (mod: string) => `${mod}Shift+Enter`,
} as const;

/** The header's chevrons: shown for a step in the row; each disabled at its end with its tooltip. */
export function navButtons<T extends NextItem>(row: readonly T[], sel: string): { prev: { item: T | null; tip: string }; next: { item: T | null; tip: string } } | null {
  if (!row.some((i) => i.key === sel)) return null;
  const p = prevItem(row, sel);
  const n = nextItem(row, sel, false);
  return { prev: { item: p, tip: p ? NAV_TEXT.prev(p.label) : NAV_TEXT.first }, next: { item: n, tip: n ? NAV_TEXT.next(n.label) : NAV_TEXT.last } };
}

/** The button beside Run: null on the last step and outside the row. Plain navigation ("Next · PCA") once this step is
 *  done with unchanged settings; else "Run, then PCA" (idle) or "Queue, then PCA" (busy): it runs or queues this step,
 *  then opens the next one (never runs it). */
export function thenButton(next: NextItem | null, o: { done: boolean; changed: boolean; queue: boolean; mod: string }): { label: string; tip: string; run: boolean } | null {
  if (!next) return null;
  const name = nextName(next.label);
  const keys = NAV_TEXT.thenKeys(o.mod);
  if (o.done && !o.changed) return { label: `Next · ${name}`, tip: nextTip(next.label), run: false };
  return o.queue
    ? { label: `Queue, then ${name}`, tip: `Queues this step and opens ${next.label} · ${keys}`, run: true }
    : { label: `Run, then ${name}`, tip: `Runs this step and opens ${next.label} · ${keys}`, run: true };
}

/** What a key press in the step tab does: Ctrl/⌘+Enter Run or Queue (`primary`), Ctrl/⌘+Shift+Enter Run or Queue, then
 *  the next step (`then`); "[" and "]" Previous and Next when focus isn't in a field. No plain Shift+Enter. */
export function keyAction(e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }, inField: boolean): 'primary' | 'then' | 'prev' | 'next' | null {
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'Enter') return mod && !e.altKey ? (e.shiftKey ? 'then' : 'primary') : null;
  if ((e.key === '[' || e.key === ']') && !mod && !e.altKey && !inField) return e.key === '[' ? 'prev' : 'next';
  return null;
}
