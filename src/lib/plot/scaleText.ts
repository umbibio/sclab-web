// The words of axis scales and the hover readout, in one place (Mockups 2026-12-15 spec; the ones marked "invented"
// are the app's own until design words them).
import type { AxisScale } from './scale';

/** The segmented control's options. */
export const SCALE_LABEL: Record<AxisScale, string> = { linear: 'Linear', log: 'Log', log1p: 'Log (x+1)' };

/** The control's label per place. */
export const SCALE_FIELD = {
  x: 'X scale',
  y: 'Y scale',
  color: 'Color scale',
  /** the Genes tab's options (violins, box plots, trends) */
  genes: 'Expression scale',
  /** the 1D plot (histograms, distributions) */
  dist: 'Scale',
} as const;

/** The colormap select (viridis, Oryel): it was "Color scale" before the scale control took that name (invented). */
export const COLORMAP_FIELD = 'Colormap';

/** Axis title suffix: "total_counts (log)", "CD3E (log x+1)". */
export const scaleSuffix = (s: AxisScale): string => (s === 'log' ? ' (log)' : s === 'log1p' ? ' (log x+1)' : '');

const count = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'cell' : 'cells'}`;

/** The muted caption note of the cells a scale leaves out: "120 cells ≤ 0 not shown · use Log (x+1)"; on Log (x+1)
 *  "3 cells ≤ −1 not shown" (invented). '' for none. */
export function droppedNote(n: number, s: AxisScale): string {
  if (!(n > 0)) return '';
  return s === 'log1p' ? `${count(n)} ≤ −1 not shown` : `${count(n)} ≤ 0 not shown · use ${SCALE_LABEL.log1p}`;
}

/** The muted caption note of the cells a color scale leaves out (drawn NA grey): "120 cells ≤ 0 shown as NA"; on
 *  Log (x+1) "3 cells ≤ −1 shown as NA". '' for none. */
export function colorNaNote(n: number, s: AxisScale): string {
  if (!(n > 0) || s === 'linear') return '';
  return `${count(n)} ${s === 'log1p' ? '≤ −1' : '≤ 0'} shown as NA`;
}

/** The caption line's right side: the notes joined with " · " ('' for none). */
export const footNotes = (...notes: string[]): string => notes.filter(Boolean).join(' · ');

/** A histogram bin under the pointer: "1,000–1,250 · 312 cells" (a negative start: "−3.2 to −1.1 · 12 cells"). */
export function binTip(lo: string, hi: string, n: number): string {
  return `${lo}${lo.startsWith('−') ? ' to ' : '–'}${hi} · ${count(n)}`;
}

/** A group under the pointer (violins, strips): "leiden 3 · median 2.41 · n 1,180". */
export function groupReadout(column: string, group: string, median: string, n: number): string {
  return `${column} ${group} · median ${median} · n ${n.toLocaleString('en-US')}`;
}

/** The tooltip's color row value for a cell without one (invented). */
export const NA_VALUE = 'NA';
/** A category's name where the missing values are named too: in a column with both, a category "NA" is quoted, so the
 *  two don't look alike. */
export const catLabel = (value: string, hasMissing: boolean): string => (hasMissing && value === NA_VALUE ? `"${value}"` : value);

/** A categorical legend's NA row as a category code: the cells without a value (highlight and pick). */
export const NA_CAT = -1;

/** The NA row's tooltip in violins, which draw no cell without a value. */
export const NA_VIOLINS_TIP = "Missing values aren't drawn in violins";
