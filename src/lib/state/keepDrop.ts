// Keep / Drop as a workflow slot (sclab dev70: the built-in filter_rows listed as a step while the workflow has such a
// slot; each slot its own panel): a block per filtered column to edit its values (sclab dev75 panel_state `columns`;
// designer's spec 2026-12-16: the column in monospace, the test muted, the Select tab's controls), the count, Show on
// plot (the preview), the button with sclab's run_label (Drop: danger) and the reason. Every string of it is here
// (designer's specs 2026-12-15 and 2026-12-16). Pure: the panel state and History entries in, text out.
import type { HistoryEntry, KeepDropColumn, PanelState } from '../backend/protocol';
import { fmtCount } from '../nb.ts';
import { catLabel } from '../plot/scaleText.ts';
import { columnLabel, filterRangeText, isEmbedColumn, needsEmbedding, parseEmbedColumn, rangeError } from '../plot/embedRange.ts';
import { negationText } from '../plot/select.ts';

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
  /** the test after a column's name */
  ops: { isin: 'is one of', not_in: 'is not', between: 'between', ge: 'at least', le: 'at most', isna: 'is NA', notna: 'is not NA' },
  /** after the values of an isin that selects the missing ones too */
  orNa: 'or NA',
  /** under a value shown read-only (a column of more than 100 values) */
  tooMany: 'Too many values to edit here',
  /** back to the workflow's values, and its tooltip */
  reset: 'Reset',
  resetTip: "Back to the workflow's values",
  /** the bool control's two sides */
  bools: ['True', 'False'],
} as const;

type Filter = Record<string, unknown>;

/** "1,234", "0.25", "−0.62" (en-US, a true minus, up to 3 decimals) */
const num = (v: unknown) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 }).replace('-', '−');
const lit = (v: unknown) => (typeof v === 'boolean' ? String(v) : typeof v === 'number' ? num(v) : String(v));
const isBool1 = (a: unknown[]) => a.length === 1 && typeof a[0] === 'boolean';

/** One filter as the panel and History write it: "leiden is one of 0, 3", "in_bam_qc is true", "sample is not s1, s2",
 *  "total_counts 500–900", "total_counts ≥ 500", "pct_mt ≤ 20", "leiden is NA", "leiden is one of 1, 3 or NA". The
 *  column's full name. */
export function filterLine(column: string, f: Filter): string {
  if (isEmbedColumn(column)) {
    const t = filterRangeText(column, f);
    if (t) return t;
  }
  if (f.isna === true || (f.na === true && Array.isArray(f.isin) && !f.isin.length)) return `${column} ${KD.ops.isna}`;
  if (f.notna === true) return `${column} ${KD.ops.notna}`;
  if (Array.isArray(f.isin)) {
    const line = isBool1(f.isin) ? `${column} is ${f.isin[0]}` : `${column} is one of ${f.isin.map((v) => catLabel(lit(v), f.na === true)).join(', ')}`;
    return f.na === true ? `${line} ${KD.orNa}` : line;
  }
  if (Array.isArray(f.not_in)) return `${column} is not ${f.not_in.map(lit).join(', ')}`;
  if (Array.isArray(f.between) && f.between.length === 2) {
    const [a, b] = f.between.map(Number);
    return `${column} ${a < 0 ? `${num(a)} to ${num(b)}` : `${num(a)}–${num(b)}`}`;
  }
  if (f.ge != null) return `${column} ≥ ${num(f.ge)}`;
  if (f.le != null) return `${column} ≤ ${num(f.le)}`;
  return column;
}

/** The slot's filters, one line each, its shape ("lasso on UMAP"; `basisName` names an obsm key) and the selection it
 *  leaves out, as sclab writes it ("not (leiden = 3)"; no controls for it). */
export function filterLines(filters: unknown, shape: unknown, basisName: (b: string) => string, not?: unknown): string[] {
  const out: string[] = [];
  if (filters && typeof filters === 'object') for (const [c, f] of Object.entries(filters)) if (f && typeof f === 'object') out.push(filterLine(c, f as Filter));
  const sh = shape as { type?: string; basis?: string; dims?: unknown[] } | null | undefined;
  if (sh && typeof sh === 'object' && sh.type) out.push(`${sh.type} on ${sh.basis ? basisName(sh.basis) : (sh.dims ?? []).join(' × ')}`);
  const left = negationText(not);
  if (left) out.push(left);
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
  const lines = filterLines(p.params.filters?.value, p.params.shape?.value, basisName, p.params.not?.value);
  const n = p.n_obs ?? 0;
  const sel = p.selected ?? 0;
  const count = `${drop ? 'Drops' : 'Keeps'} ${sel.toLocaleString('en-US')} of ${fmtCount(n, 'cell')}`;
  return { drop, head: lines.length >= 2 ? KD.allMatch : '', lines, count, run: p.run_label || (drop ? 'Drop' : 'Keep') };
}

/** The field error of a value typed for a slot's column: an embedding coordinate outside its axis ("UMAP 1 runs from −8.2 to
 *  12.4"); '' for anything else. */
export function typedError(c: KeepDropColumn, x: number): string {
  return isEmbedColumn(c.column) ? rangeError(columnLabel(c.column), x, c.min ?? null, c.max ?? null) : '';
}

/** The reason of a slot whose embedding filters have no embedding yet: "Needs UMAP · run it first" in place of sclab's
 *  "Embedding 'X_umap' not found…" (one per embedding). null: no such reason (sclab's own stays). */
export function embeddingReason(p: PanelState | undefined): string | null {
  if (!p?.reason) return null;
  const keys: string[] = [];
  for (const c of p.columns ?? []) {
    const e = parseEmbedColumn(c.column);
    if (e && (c.min == null || c.max == null) && !keys.includes(e.key)) keys.push(e.key);
  }
  return keys.length ? keys.map(needsEmbedding).join(' · ') : null;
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
  const parts = filterLines(p.filters, p.shape, basisName, p.not);
  if (typeof p.n === 'number') parts.push(before != null ? `${p.n.toLocaleString('en-US')} of ${fmtCount(before, 'cell')}` : fmtCount(p.n, 'cell'));
  return parts.join(' · ');
}

// ---------------------------------------------------------------- editing the slot's values (sclab dev75)

type Op = KeepDropColumn['op'];

/** A column's current value: the local edit (`filters`, what the panel sends) over the panel's. */
export function columnValue(c: KeepDropColumn, filters: unknown): unknown {
  const f = filters && typeof filters === 'object' ? (filters as Record<string, Filter | undefined>)[c.column] : undefined;
  return f && c.op in f ? f[c.op] : c.value;
}

/** The whole `filters` to send after an edit of one column (sclab keeps what it is sent: every column, as it is now). */
export function editedFilters(columns: KeepDropColumn[], filters: unknown, column: string, value: unknown): Record<string, Filter> {
  const out: Record<string, Filter> = {};
  for (const c of columns) out[c.column] = { [c.op]: c.column === column ? value : columnValue(c, filters), ...(c.na && { na: true }) };
  return out;
}

const sameSet = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x) => b.some((y) => same(x, y)));
const same = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => same(x, b[i])) : typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 : a === b;
const isList = (op: Op) => op === 'isin' || op === 'not_in';

/** Whether a column's value differs from the workflow's (`default`; a column the workflow has none for: `first`, its value
 *  when the panel first loaded). The values of a list in any order. */
export function columnEdited(c: KeepDropColumn, value: unknown, first?: unknown): boolean {
  const base = c.default ?? first;
  if (base === undefined || base === null) return false;
  if (isList(c.op) && Array.isArray(value) && Array.isArray(base)) return !sameSet(value, base);
  return !same(value, base);
}

/** Reset shows: some column's value differs from the workflow's. */
export function kdEdited(columns: KeepDropColumn[], filters: unknown, first: Record<string, unknown> = {}): boolean {
  return columns.some((c) => columnEdited(c, columnValue(c, filters), first[c.column]));
}

/** A value shown read-only: "s1, s2, s3" and "+12" for the rest (`more`), with the full list (`full`, the tooltip). */
export function readOnlyValue(value: unknown, shown = 3): { text: string; more: string; full: string } {
  const all = (Array.isArray(value) ? value : value == null ? [] : [value]).map(lit);
  const rest = all.length - shown;
  return { text: all.slice(0, shown).join(', '), more: rest > 0 ? `+${rest}` : '', full: all.join(', ') };
}

/** The control a column gets: chips (isin / not_in), a True | False switch (a bool column's), a two-handle range
 *  (between), one handle (ge, le), else its value read-only (no options: too many values or the column not there yet;
 *  no range: not numeric). isna, notna: none, the test says it all. */
export function controlOf(c: KeepDropColumn): 'chips' | 'bool' | 'range' | 'bound' | 'readonly' | 'none' {
  if (c.op === 'isna' || c.op === 'notna') return 'none';
  if (isList(c.op)) {
    if (!Array.isArray(c.options)) return 'readonly';
    const o = c.options;
    return o.length === 2 && o.includes(true) && o.includes(false) && c.op === 'isin' ? 'bool' : 'chips';
  }
  if (typeof c.min !== 'number' || typeof c.max !== 'number') return 'readonly';
  return c.op === 'between' ? 'range' : 'bound';
}

/** A value of a column's options as its chip shows it ("true" for a bool). */
export const optionText = (v: unknown) => lit(v);
