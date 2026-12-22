// Which groups a DE dot plot shows as rows (the "Rows" control): all of them, the compared ones (the tested groups and
// the reference) or a list. Only the rows change: the genes stay the top ones per tested group, so the choice is applied
// to the numbers already read (`result.dotplot`). Pure; the choice itself is kept by state/results.svelte.ts.
import type { DotPlotData, DotRows, ResultInfo } from '../backend';
import { fmtCount } from '../nb';

/** The strings (designer's spec). */
export const ROWS_TEXT = {
  all: 'All',
  compared: 'Compared',
  tested: 'tested',
  reference: 'reference',
  none: 'Choose at least one group',
  hidden: 'some labels hidden',
  open: 'Open',
};

export type RowsMode = 'all' | 'compared' | 'custom';

export interface Compared {
  tested: Set<string>;
  /** null: against the rest, no reference group */
  reference: string | null;
}

/** The groups the result compared, or null when `column` isn't the result's group column. */
export function comparedOf(info: ResultInfo, column: string): Compared | null {
  if (column !== String(info.params.group_key ?? '')) return null;
  const ref = String(info.params.reference_group ?? 'rest');
  const suffix = `_vs_${ref}`;
  const tested = info.groups.filter((g) => !info.skipped.some((s) => s.group === g));
  return { tested: new Set(tested.map((g) => (g.endsWith(suffix) ? g.slice(0, -suffix.length) : g))), reference: ref === 'rest' ? null : ref };
}

/** The choice in force and the groups it shows, in the data's order. "Compared" of another column shows all. */
export function rowsOf(choice: DotRows | undefined, cmp: Compared | null, groups: string[]): { mode: RowsMode; kept: string[] } {
  if (choice?.mode === 'custom') {
    const want = new Set(choice.groups);
    return { mode: 'custom', kept: groups.filter((g) => want.has(g)) };
  }
  if (choice?.mode === 'compared' && cmp) return { mode: 'compared', kept: groups.filter((g) => cmp.tested.has(g) || g === cmp.reference) };
  return { mode: 'all', kept: groups };
}

/** The list after ticking or unticking `group`: a custom choice. */
export function toggleRow(kept: string[], groups: string[], group: string): DotRows {
  const next = new Set(kept);
  if (!next.delete(group)) next.add(group);
  return { mode: 'custom', groups: groups.filter((g) => next.has(g)) };
}

/** `d` with the rows of `kept` only. */
export function keepGroups(d: DotPlotData, kept: string[]): DotPlotData {
  if (kept.length === d.groups.length) return d;
  const want = new Set(kept);
  const at = d.groups.flatMap((g, j) => (want.has(g) ? [j] : []));
  const ng = d.groups.length;
  const pick = (from: Float32Array) => Float32Array.from({ length: d.genes.length * at.length }, (_, k) => from[Math.floor(k / at.length) * ng + at[k % at.length]]);
  return { ...d, groups: at.map((j) => d.groups[j]), n_cells: at.map((j) => d.n_cells[j]), mean: pick(d.mean), fraction: pick(d.fraction) };
}

/** The menu button: "Rows: All groups · 12", "Rows: Compared · 3", "Rows: 5 of 12". */
export function rowsButton(mode: RowsMode, shown: number, total: number): string {
  if (mode === 'all') return `Rows: All groups · ${total}`;
  if (mode === 'compared') return `Rows: Compared · ${shown}`;
  return `Rows: ${shown} of ${total}`;
}

/** The mini plot's caption: "12 groups", "5 of 12 groups", with " · some labels hidden". */
export function rowsCaption(mode: RowsMode, shown: number, total: number, hidden: boolean): string {
  const n = mode === 'all' ? fmtCount(total, 'group') : `${shown} of ${fmtCount(total, 'group')}`;
  return hidden ? `${n} · ${ROWS_TEXT.hidden}` : n;
}
