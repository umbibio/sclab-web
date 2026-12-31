// The plot's Color column picker (specs/control-shortcuts.md §2, §6): the popover the plot bar's Color button and the
// "C" key open. The rows as the Select tab's + Add filter list draws them (type icon, name, meta), in the inspector's
// Color › Column select's order: "None", the columns, then Gene Set Scores' columns under "Columns" / "Gene sets".
// Typing filters (case ignored): names that start with the text, then names that contain it, each in the select's
// order; a gene set matches on its label or its column. With no column matching, the last row hands the text to the
// gene search. Pure (no DOM), for node tests.
import { fmtCount } from '../nb.ts';

export const COLOR_PICK_TEXT = {
  /** the picker's accessible name (search field, listbox) */
  name: 'Color column',
  none: 'None',
  placeholder: (n: number) => `Search ${n} columns`,
  count: (n: number, total: number) => `${n} of ${fmtCount(total, 'column')}`,
  noMatch: 'No columns match',
  genes: (q: string) => `Search genes for '${q}'`,
  colored: (col: string) => `Colored by ${col}`,
  removed: 'Color removed',
  locked: 'Locked while drawing a path · finish drawing first',
  current: 'current',
} as const;

export type PickType = 'cat' | 'num' | 'bool';
export interface PickColumn {
  name: string;
  t: PickType;
  /** distinct values (a category, a boolean) */
  n?: number | null;
  /** a Gene Set Scores column: its set's label ("% Mitochondrial") */
  label?: string;
}
export type PickRow = { kind: 'none' } | { kind: 'col'; col: PickColumn } | { kind: 'genes'; q: string };

export interface PickList {
  /** the rows in order ("None", the columns, the gene search row): what the arrows move over */
  rows: PickRow[];
  /** heads "Columns" and "Gene sets": no search text and Gene Set Scores columns there; the index in `rows` where
   *  "Gene sets" starts (else -1) */
  heads: boolean;
  setsAt: number;
  /** "38 of 126 columns" */
  count: string;
  /** search text and no column matches ("None" is not a column): "No columns match", then the gene search row */
  noMatch: boolean;
  /** the row highlighted to start: the current column (no search text), else the first row */
  start: number;
}

/** A row's key (each block's id) */
export const pickRowKey = (r: PickRow): string => (r.kind === 'col' ? `col:${r.col.name}` : r.kind);

/** The plot's current row: its color column, null for None, undefined for none of the rows (a gene colors it). */
export type PickCurrent = string | null | undefined;

/** The list for search text `q`; `cols` in the select's order (plain columns, then gene set columns). */
export function pickList(cols: readonly PickColumn[], q: string, current: PickCurrent): PickList {
  const s = q.trim().toLowerCase();
  const total = cols.length;
  if (!s) {
    const plain = cols.filter((c) => c.label === undefined);
    const sets = cols.filter((c) => c.label !== undefined);
    const rows: PickRow[] = [{ kind: 'none' }, ...plain.map((col) => ({ kind: 'col', col }) as PickRow), ...sets.map((col) => ({ kind: 'col', col }) as PickRow)];
    const at = current == null ? 0 : rows.findIndex((r) => r.kind === 'col' && r.col.name === current);
    return { rows, heads: sets.length > 0, setsAt: sets.length ? 1 + plain.length : -1, count: COLOR_PICK_TEXT.count(total, total), noMatch: false, start: Math.max(0, at) };
  }
  const names = (c: PickColumn) => [c.name, ...(c.label !== undefined ? [c.label] : [])].map((x) => x.toLowerCase());
  const starts = cols.filter((c) => names(c).some((x) => x.startsWith(s)));
  const has = cols.filter((c) => !starts.includes(c) && names(c).some((x) => x.includes(s)));
  const hits = [...starts, ...has];
  const none = 'none'.includes(s);
  const rows: PickRow[] = [...(none ? [{ kind: 'none' } as PickRow] : []), ...hits.map((col) => ({ kind: 'col', col }) as PickRow)];
  // "None" is not a column: typing "none" lists it, then "No columns match" and the gene search row
  const noMatch = !hits.length;
  if (noMatch) rows.push({ kind: 'genes', q: q.trim() });
  return { rows, heads: false, setsAt: -1, count: COLOR_PICK_TEXT.count(hits.length, total), noMatch, start: 0 };
}

/** A row's meta at the right: "12 values" for a category or a boolean, nothing for a number. */
export const pickMeta = (c: PickColumn): string => (c.t !== 'num' && c.n != null ? fmtCount(c.n, 'value') : '');
export const pickIcon = (c: PickColumn): 'hash' | 'toggle-left' | 'tags' => (c.t === 'num' ? 'hash' : c.t === 'bool' ? 'toggle-left' : 'tags');
const typeWord = (c: PickColumn) => (c.t === 'num' ? 'number' : c.t === 'bool' ? 'boolean' : 'category');

/** The row with the check: the current column (or None). */
export const pickIsCurrent = (r: PickRow, current: PickCurrent): boolean => (r.kind === 'none' ? current === null : r.kind === 'col' && r.col.name === current);

/** A row's accessible name: "leiden, category, 12 values" (as + Add filter); the current one adds ", current". */
export function pickAria(r: PickRow, current: PickCurrent): string {
  if (r.kind === 'genes') return COLOR_PICK_TEXT.genes(r.q);
  if (r.kind === 'none') return current === null ? `${COLOR_PICK_TEXT.none}, ${COLOR_PICK_TEXT.current}` : COLOR_PICK_TEXT.none;
  const c = r.col;
  const m = pickMeta(c);
  return `${c.label ?? c.name}, ${typeWord(c)}${m ? `, ${m}` : ''}${c.name === current ? `, ${COLOR_PICK_TEXT.current}` : ''}`;
}

/** A row chosen: color by a column, remove the color, nothing (the current one), or hand the text to the gene search. */
export type PickChoice = { do: 'color'; column: string | null } | { do: 'keep' } | { do: 'genes'; q: string };
export function pickChoice(r: PickRow, current: PickCurrent): PickChoice {
  if (r.kind === 'genes') return { do: 'genes', q: r.q };
  const column = r.kind === 'col' ? r.col.name : null;
  return column === current ? { do: 'keep' } : { do: 'color', column };
}

/** The live region after a choice: "Colored by leiden", "Color removed". */
export const pickSaid = (column: string | null): string => (column == null ? COLOR_PICK_TEXT.removed : COLOR_PICK_TEXT.colored(column));

/** A key in the picker's search field (§6): ↓ ↑ move the highlight (wrapping), Enter applies the highlighted row,
 *  Escape closes with no change (and stops there: the plot must not clear the selection), Tab closes with no change
 *  (focus moves on). Other keys type. */
export type PickKey = { do: 'move'; to: number } | { do: 'apply' } | { do: 'close' } | { do: 'tab' } | null;
export function pickKey(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; isComposing?: boolean }, at: number, n: number): PickKey {
  if (e.isComposing) return null;
  const k = e.key;
  if (k === 'Escape') return { do: 'close' };
  if (k === 'Tab') return { do: 'tab' };
  if (k === 'ArrowDown' || k === 'ArrowUp') return n ? { do: 'move', to: (Math.min(at, n - 1) + (k === 'ArrowDown' ? 1 : -1) + n) % n } : null;
  // Mod+Enter is the step's Run, as in any field
  if (k === 'Enter' && !e.ctrlKey && !e.metaKey) return n ? { do: 'apply' } : null;
  return null;
}

/** The popover's width (px) and its gap under the Color part (px). */
export const PICK_W = 280;
export const PICK_GAP = 4;
type Box = { left: number; right: number; top: number; bottom: number };

/** The Color part is cut off by the state text's ellipsis (not wholly in view). */
export const colorCut = (btn: Box | null | undefined, text: Box | null | undefined): boolean => !!btn && !!text && (btn.right > text.right || btn.left < text.left);

/** Where the popover goes, in the plot row's coordinates: 4 px under the Color part, left-aligned with it; when the part
 *  is cut off, under the state text, at its start. Kept inside the row (280 px wide). */
export function pickAnchor(row: Box & { width: number }, btn: Box | null | undefined, text: Box | null | undefined, w = PICK_W): { left: number; top: number } {
  const at = btn && !colorCut(btn, text) ? btn : (text ?? btn);
  const x = at ? at.left : row.left;
  const y = at ? at.bottom : row.bottom;
  return { left: Math.max(0, Math.min(x - row.left, row.width - w)), top: y - row.top + PICK_GAP };
}
