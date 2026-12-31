// Earlier steps after Keep / Drop (HANDOFF "Selection UI", decided 2026-12-06 option a): results of steps that already
// ran are kept (subset to the remaining cells) and marked "Ran on N cells · rerun to update". A step is marked when a
// successful filter_rows ran after its last successful run; N is the cell count its last run produced (shape_after, the
// cells its results describe; a second Keep keeps the older count). Rerunning the step clears it. Pure, from history.
import { fmtCount } from '../nb.ts';
import type { HistoryEntry } from '../backend/protocol';

/** steps that select or label cells, and the column editor's (they keep every cell): never marked themselves */
const SELECTION_STEPS = new Set(['filter_rows', 'apply_label', 'drop_columns', 'add_column', 'set_categories', 'to_categorical', 'drop_embeddings']);
/** hidden steps (the Combine calls area of Doublet Detection): no chip to mark, and not counted in the toast's "N earlier
 *  steps"; Doublet Detection itself is marked */
const HIDDEN_STEPS = new Set(['Combine Doublet Calls']);

/** key of a step's run: the step name, and its workflow slot when not the step's first ("pca|pca_2") */
export function runKey(e: Pick<HistoryEntry, 'step' | 'slot'>): string {
  return e.slot ? `${e.step}|${e.slot}` : e.step;
}

/** The marked steps: run key → the cell count its last run saw. Only steps whose last successful run came before a
 *  successful filter_rows (and only when the current count differs). */
export function ranMarks(history: readonly HistoryEntry[], nObs: number): Map<string, number> {
  const last = new Map<string, { i: number; n: number | null }>();
  let lastFilter = -1;
  history.forEach((e, i) => {
    if ((e.status ?? 'success') !== 'success') return;
    if (e.step === 'filter_rows') lastFilter = i;
    if (SELECTION_STEPS.has(e.step) || HIDDEN_STEPS.has(e.step)) return;
    last.set(runKey(e), { i, n: e.shape_after?.[0] ?? e.shape_before?.[0] ?? null });
  });
  const marks = new Map<string, number>();
  for (const [k, { i, n }] of last) if (i < lastFilter && n != null && n !== nObs) marks.set(k, n);
  return marks;
}

/** The Layer roles and Transform layer steps (state/expression ROLES_STEP, TRANSFORM_STEP; not imported: this module
 *  stays free of others). */
const ROLES = 'set_layer_roles';
const TRANSFORM = 'transform_layer';

/** A run that changed what the steps read: Layer roles, or a Transform layer that made a Raw counts layer or the matrix
 *  to analyze. */
const changesRoles = (e: HistoryEntry) =>
  e.step === ROLES || (e.step === TRANSFORM && !!e.params && (e.params.role === 'counts' || e.params.analyze === true));

/** Steps marked after the layer roles changed: run keys whose last successful run came before the last successful run
 *  that changed them (those steps themselves, selection and column steps and hidden steps never; a rerun clears). */
export function exprMarks(history: readonly HistoryEntry[]): Set<string> {
  const last = new Map<string, number>();
  let lastExpr = -1;
  history.forEach((e, i) => {
    if ((e.status ?? 'success') !== 'success') return;
    if (changesRoles(e)) lastExpr = i;
    if (e.step === ROLES || e.step === TRANSFORM || SELECTION_STEPS.has(e.step) || HIDDEN_STEPS.has(e.step)) return;
    last.set(runKey(e), i);
  });
  return new Set([...last].filter(([, i]) => i < lastExpr).map(([k]) => k));
}

/** "Ran on 11,834 cells" (muted line of a result of a marked step) */
export const ranOnText = (n: number) => `Ran on ${fmtCount(n, 'cell')}`;
/** "Ran on 11,834 cells · rerun to update" (step chip tooltip) */
export const ranTip = (n: number) => `Ran on ${fmtCount(n, 'cell')} · rerun to update`;
/** "Ran on 11,834 cells · now 2,340 · rerun to update" (step panel) */
export const ranLine = (n: number, now: number) =>
  `Ran on ${fmtCount(n, 'cell')} · now ${now.toLocaleString('en-US')} · rerun to update`;
/** "Kept 2,340 cells · 7 earlier steps ran on 11,834 cells" (toast after Keep; Drop: "Dropped 9,494 cells · …").
 *  `before`: the cell count before the filter. */
export function keptToast(drop: boolean, changed: number, marked: number, before: number): string {
  const head = `${drop ? 'Dropped' : 'Kept'} ${fmtCount(changed, 'cell')}`;
  if (!marked) return head;
  return `${head} · ${fmtCount(marked, 'earlier step')} ran on ${fmtCount(before, 'cell')}`;
}
