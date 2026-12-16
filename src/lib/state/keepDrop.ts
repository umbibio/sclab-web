// Keep / Drop as a workflow slot (sclab dev70: the built-in filter_rows listed as a step while the workflow has such a
// slot; each slot its own panel). The panel has no editable params: the slot's filters as muted lines, the count, Show
// on plot (the preview), the button with sclab's run_label (Drop: danger) and the reason. Every string of it is here
// (designer's spec 2026-12-15). Pure: the panel state and History entries in, text out.
import type { HistoryEntry, PanelState } from '../backend/protocol';
import { fmtCount } from '../nb.ts';

/** sclab's step name (History records it as is) */
export const KEEP_DROP_STEP = 'filter_rows';

export const KD = {
  /** muted line above the filters, with 2 or more */
  allMatch: 'All filters must match',
  /** the preview's toggle */
  showOnPlot: 'Show on plot',
  /** the reasons the app adds (they block the button) */
  nothingToKeep: (n: number) => `Nothing to keep · all ${fmtCount(n, 'cell')} match`,
  nothingToDrop: 'Nothing to drop · no cells match',
} as const;

type Filter = Record<string, unknown>;

/** "1,234", "0.25", "−0.62" (en-US, a true minus, up to 3 decimals) */
const num = (v: unknown) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 }).replace('-', '−');
const lit = (v: unknown) => (typeof v === 'boolean' ? String(v) : typeof v === 'number' ? num(v) : String(v));
const isBool1 = (a: unknown[]) => a.length === 1 && typeof a[0] === 'boolean';

/** One filter as the panel and History write it: "leiden = 0, 3", "in_bam_qc is true", "sample is not s1, s2",
 *  "total_counts 500–900", "total_counts ≥ 500", "pct_mt ≤ 20". The column's full name. */
export function filterLine(column: string, f: Filter): string {
  if (Array.isArray(f.isin)) return isBool1(f.isin) ? `${column} is ${f.isin[0]}` : `${column} = ${f.isin.map(lit).join(', ')}`;
  if (Array.isArray(f.not_in)) return `${column} is not ${f.not_in.map(lit).join(', ')}`;
  if (Array.isArray(f.between) && f.between.length === 2) {
    const [a, b] = f.between.map(Number);
    return `${column} ${a < 0 ? `${num(a)} to ${num(b)}` : `${num(a)}–${num(b)}`}`;
  }
  if (f.ge != null) return `${column} ≥ ${num(f.ge)}`;
  if (f.le != null) return `${column} ≤ ${num(f.le)}`;
  return column;
}

/** The slot's filters, one line each, and its shape ("lasso on UMAP"; `basisName` names an obsm key). */
export function filterLines(filters: unknown, shape: unknown, basisName: (b: string) => string): string[] {
  const out: string[] = [];
  if (filters && typeof filters === 'object') for (const [c, f] of Object.entries(filters)) if (f && typeof f === 'object') out.push(filterLine(c, f as Filter));
  const sh = shape as { type?: string; basis?: string; dims?: unknown[] } | null | undefined;
  if (sh && typeof sh === 'object' && sh.type) out.push(`${sh.type} on ${sh.basis ? basisName(sh.basis) : (sh.dims ?? []).join(' × ')}`);
  return out;
}

/** What the slot panel shows from its panel_state. */
export interface KeepDropView {
  drop: boolean;
  /** muted: "All filters must match" with 2 or more, '' otherwise */
  head: string;
  lines: string[];
  /** ink, tabular figures: "Keeps 71 of 300 cells", "Drops 229 of 300 cells" */
  count: string;
  /** sclab's run_label: "Keep", "Drop" */
  run: string;
}

const dropOf = (p: PanelState) => (p.run_label ? p.run_label === 'Drop' : p.params.drop?.value === true);

export function keepDropView(p: PanelState, basisName: (b: string) => string): KeepDropView {
  const drop = dropOf(p);
  const lines = filterLines(p.params.filters?.value, p.params.shape?.value, basisName);
  const n = p.n_obs ?? 0;
  const sel = p.selected ?? 0;
  const count = `${drop ? 'Drops' : 'Keeps'} ${sel.toLocaleString('en-US')} of ${fmtCount(n, 'cell')}`;
  return { drop, head: lines.length >= 2 ? KD.allMatch : '', lines, count, run: p.run_label || (drop ? 'Drop' : 'Keep') };
}

/** The app's own reason (after sclab's, which comes first): nothing would change. null: it can run. */
export function keepDropBlock(p: PanelState | undefined): string | null {
  if (!p || p.reason || p.selected == null || p.n_obs == null) return null;
  const drop = dropOf(p);
  if (!drop && p.selected >= p.n_obs) return KD.nothingToKeep(p.n_obs);
  if (drop && p.selected === 0) return KD.nothingToDrop;
  return null;
}

/** "Kept 71 of 300 cells" / "Dropped 229 of 300 cells": the toast after a slot ran, and the panel's line once it has. */
export function keepDropDone(e: Pick<HistoryEntry, 'params' | 'shape_before' | 'shape_after'>): string {
  const drop = e.params?.drop === true;
  const before = e.shape_before?.[0];
  const after = e.shape_after?.[0];
  const n = typeof e.params?.n === 'number' ? e.params.n : before != null && after != null ? (drop ? before - after : after) : 0;
  return `${drop ? 'Dropped' : 'Kept'} ${n.toLocaleString('en-US')} of ${before != null ? fmtCount(before, 'cell') : fmtCount(n, 'cell')}`;
}

/** The plot's hint while previewing: "Preview · 71 cells stay" */
export const previewHint = (kept: number) => `Preview · ${fmtCount(kept, 'cell')} ${kept === 1 ? 'stays' : 'stay'}`;

/** History params of a slot's run: "in_bam_qc is true · 71 of 300 cells" (the step column has the slot's label);
 *  an attempt without its count: the filters only. */
export function keepDropEntryText(params: Record<string, unknown> | null | undefined, before: number | null | undefined, basisName: (b: string) => string): string {
  const p = params ?? {};
  const parts = filterLines(p.filters, p.shape, basisName);
  if (typeof p.n === 'number') parts.push(before != null ? `${p.n.toLocaleString('en-US')} of ${fmtCount(before, 'cell')}` : fmtCount(p.n, 'cell'));
  return parts.join(' · ');
}
