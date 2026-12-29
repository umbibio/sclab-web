// Keep / Drop's defaults on the Workflows page: a slot's `filters` ({column: {isin | not_in | between | ge | le |
// isna | notna}}, ANDed, an isin with na: true for the missing values too; sclab's filter_rows) as editable rows and back. Pure. A row can be incomplete while it is typed: it stays in the form
// and is left out of the filters until it is whole. The text of a filter is state/keepDrop's filterLine.
import type { ColType } from '../plot/select';

export type FilterOp = 'isin' | 'not_in' | 'between' | 'ge' | 'le' | 'isna' | 'notna';

export const FILTER_OPS: { op: FilterOp; label: string }[] = [
  { op: 'isin', label: 'In' },
  { op: 'not_in', label: 'Not in' },
  { op: 'between', label: 'Between' },
  { op: 'ge', label: '≥' },
  { op: 'le', label: '≤' },
  { op: 'isna', label: 'is NA' },
  { op: 'notna', label: 'is not NA' },
];

/** One filter as typed: `a` the values ("0, 3") or the first number, `b` the second of Between, `na` an In that takes
 *  the missing values too. */
export interface FilterRow {
  column: string;
  op: FilterOp;
  a: string;
  b: string;
  na?: boolean;
}

type Filter = Record<string, unknown>;
const text = (v: unknown) => String(v);
const list = (v: unknown) => (Array.isArray(v) ? v.map(text).join(', ') : '');

/** The rows of a slot's `filters` (anything else: none), in the order the workflow has them. */
export function rowsOf(filters: unknown): FilterRow[] {
  if (!filters || typeof filters !== 'object' || Array.isArray(filters)) return [];
  const out: FilterRow[] = [];
  for (const [column, f] of Object.entries(filters as Record<string, unknown>)) {
    if (!f || typeof f !== 'object') continue;
    const x = f as Filter;
    if (Array.isArray(x.isin)) out.push({ column, op: 'isin', a: list(x.isin), b: '', ...(x.na === true && { na: true }) });
    else if (x.isna === true) out.push({ column, op: 'isna', a: '', b: '' });
    else if (x.notna === true) out.push({ column, op: 'notna', a: '', b: '' });
    else if (Array.isArray(x.not_in)) out.push({ column, op: 'not_in', a: list(x.not_in), b: '' });
    else if (Array.isArray(x.between) && x.between.length === 2) out.push({ column, op: 'between', a: text(x.between[0]), b: text(x.between[1]) });
    else if (x.ge != null) out.push({ column, op: 'ge', a: text(x.ge), b: '' });
    else if (x.le != null) out.push({ column, op: 'le', a: text(x.le), b: '' });
  }
  return out;
}

const num = (s: string) => (s.trim() !== '' && Number.isFinite(Number(s)) ? Number(s) : null);

/** A typed value as the column holds it: booleans as true / false, numbers as numbers (a number column), else text. */
function value(s: string, t: ColType | undefined): unknown | undefined {
  if (t === 'num') return num(s) ?? undefined;
  if (t !== 'cat' && (s === 'true' || s === 'false')) return s === 'true';
  if (t === 'bool') return undefined;
  return s;
}

export interface FilterResult {
  /** the whole rows as sclab's filters; undefined: none */
  filters: Record<string, Filter> | undefined;
  /** per row: why it is left out, '' when it counts */
  errors: string[];
}

/**
 * The filters the rows make. `typeOf` names a column's type (a number column takes numbers, a boolean true / false);
 * `prev` is the slot's filters now: a row that still reads as one of them keeps its values exactly (3 stays a number).
 */
export function filtersOf(rows: FilterRow[], typeOf: (column: string) => ColType | undefined = () => undefined, prev?: unknown): FilterResult {
  const before = new Map(rowsOf(prev).map((r) => [r.column, r]));
  const prevOf = prev && typeof prev === 'object' ? (prev as Record<string, Filter>) : {};
  const out: Record<string, Filter> = {};
  const errors = rows.map((r) => {
    const col = r.column.trim();
    if (!col) return 'Column needed · pick one';
    if (col in out) return 'Column already filtered · remove one';
    const old = before.get(col);
    if (old && old.op === r.op && old.a === r.a.trim() && old.b === r.b.trim() && !old.na === !r.na) {
      out[col] = prevOf[col];
      return '';
    }
    const t = typeOf(col);
    if (r.op === 'isna' || r.op === 'notna') {
      out[col] = { [r.op]: true };
    } else if (r.op === 'isin' || r.op === 'not_in') {
      const parts = r.a.split(',').map((s) => s.trim()).filter(Boolean);
      const na = r.op === 'isin' && !!r.na;
      if (!parts.length && !na) return 'Values needed · add one or more';
      const vals = parts.map((s) => value(s, t));
      if (vals.some((v) => v === undefined)) return t === 'bool' ? 'Not a boolean · use true or false' : 'Not a number · use digits';
      out[col] = { [r.op]: vals, ...(na && { na: true }) };
    } else if (r.op === 'between') {
      const lo = num(r.a);
      const hi = num(r.b);
      if (lo == null || hi == null) return 'Numbers needed · fill both';
      if (lo > hi) return 'Min above max · swap them';
      out[col] = { between: [lo, hi] };
    } else {
      const n = num(r.a);
      if (n == null) return 'Number needed · use digits';
      out[col] = { [r.op]: n };
    }
    return '';
  });
  return { filters: Object.keys(out).length ? out : undefined, errors };
}
