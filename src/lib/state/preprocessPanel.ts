// Preprocess's panel (docs/contracts/feedback-2026-12-17-ui.md 4): the regress-out switches sit behind a collapsed
// "More options", whose header counts those set ("More options · 1 set"); "Group by" shows only when sclab's batch key
// has more than 1 value (rpc n_batches, StepPanel).

export const PREPROCESS_TEXT = { more: 'More options' } as const;

/** Preprocess params behind "More options": sclab's regress-out switches (regress_total_counts, regress_n_genes, ...) */
export const isMoreOption = (name: string): boolean => name.startsWith('regress_');

/** A value counts as set when it is on (a switch) or not empty. */
export const moreIsSet = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : v != null && v !== false && v !== '');

/** "More options", or "More options · 1 set" with something set inside. */
export const moreLabel = (n: number): string => (n > 0 ? `${PREPROCESS_TEXT.more} · ${n} set` : PREPROCESS_TEXT.more);
