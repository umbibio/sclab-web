// QC's guard: filters that would leave no cells. The rpc's panel_state gives QC the reason QC_NO_CELLS (`qc_kept` 0),
// which blocks Run and "Run, then" (StepPanel: the line under Run); step.run refuses such filters (ValueError with the
// same text) and fails a QC run that left 0 cells. A "Run, then" that opened the next step while such a run failed
// (the panel not yet refreshed) goes back to QC: the chain doesn't advance past a QC that left no cells. Pure.

/** the panel's reason and the run's error (rpc QC_NO_CELLS, mock the same) */
export const QC_NO_CELLS = 'No cells left · loosen the filters';

/** A run record (steps.runs) that failed because QC would leave, or left, no cells. */
export function noCellsLeft(run: { st: string; error?: { message?: string } | null } | null | undefined): boolean {
  return !!run && run.st === 'failed' && (run.error?.message ?? '').split('\n')[0].includes(QC_NO_CELLS);
}

/** After a "Run, then" that opened `to` while `from` ran: the step to open again (`from`) when the run failed with
 *  QC_NO_CELLS and the user is still on `to`; else null (it went well, failed otherwise, or the user moved on). */
export function chainBack(
  o: { ok: boolean; from: string; to: string; sel: string; run: Parameters<typeof noCellsLeft>[0] },
): string | null {
  return !o.ok && o.sel === o.to && noCellsLeft(o.run) ? o.from : null;
}
