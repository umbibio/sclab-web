// The mock backend's column editor: sclab's drop_columns, add_column, set_categories (sclab 0.5.0.dev57) and to_categorical (dev86) and the reads
// of the Columns panel (columns.list, columns.categories), on the mock's synthetic obs and var frames.
// The checks mirror sclab's refusals: a ValueError with the message as Python writes it, raised before anything changes
// and before anything is recorded (Session.run, as for filter_rows). Here a refusal throws a plain Error; the host
// (mock.ts) makes it a ValueError and records the History entry only of a run that went through.
import type { ColDtype, ColumnCategories, ColumnList, ObsColumn } from './protocol';

type Cell = string | number | null;

export interface MockCol {
  name: string;
  kind: 'number' | 'text' | 'gene';
  dtype: string;
  values: Cell[];
  rank?: number[];
}
export interface MockFrameLike {
  index: string[];
  cols: MockCol[];
}

/** What the column steps read and write of the mock. */
export interface ColumnsHost {
  frame(axis: Axis): MockFrameLike;
  obs: ObsColumn[];
  varColumns: string[];
  /** an obs categorical's categories as the plot codes them (the mock's own rules for the file's columns) */
  obsCats(name: string): string[];
  batchKey: string | null;
}

export type Axis = 'obs' | 'var';
export const COLUMN_STEPS = ['drop_columns', 'add_column', 'set_categories', 'to_categorical'] as const;
export type ColumnStep = (typeof COLUMN_STEPS)[number];

/** A column's dtype as add_column names it, from the mock's dtype text. */
export function colDtype(c: { dtype: string }): ColDtype {
  const d = c.dtype;
  if (d === 'category') return 'category';
  if (/bool/i.test(d)) return 'bool';
  if (/int/i.test(d)) return 'int';
  if (/float/i.test(d)) return 'float';
  return 'string';
}

const key = (axis: Axis, name: string) => `${axis}:${name}`;

/** sclab's `numeric_to_categorical` text of a number: whole numbers without decimals ("1.0" is "1"), else the shortest text. */
const numText = (x: number) => String(x);

/** The distinct non-missing numbers of a number column, ascending. */
function distinctNumbers(col: { values: Cell[] }): number[] {
  return [...new Set(col.values.filter((v): v is number => v !== null && v !== '' && Number.isFinite(Number(v))).map(Number))].sort((a, b) => a - b);
}

/** sclab's `looks_categorical` (dev86): whole numbers, 1 to 50 distinct values. */
export const looksCategorical = (nums: number[]) => nums.length >= 1 && nums.length <= 50 && nums.every(Number.isInteger);

/** Python's repr of a value, as sclab's messages show it: 'a', "it's", ['a', 'b'], {'a': 'b'}, None, True, 3. */
export function pyRepr(v: unknown): string {
  if (v === null || v === undefined) return 'None';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') return v.includes("'") && !v.includes('"') ? `"${v}"` : `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (Array.isArray(v)) return `[${v.map(pyRepr).join(', ')}]`;
  if (typeof v === 'object') return `{${Object.entries(v as Record<string, unknown>).map(([k, x]) => `${pyRepr(k)}: ${pyRepr(x)}`).join(', ')}}`;
  return String(v);
}
const DTYPES = ['category', 'bool', 'int', 'float', 'string'];

/** What pandas makes of a value for an int or float column (Python's int() / float() of text, True as 1), or sclab's refusal. */
function toNumber(dtype: 'int' | 'float', value: unknown): number | null {
  const fail = (why: string): never => {
    throw new Error(`cannot make ${pyRepr(value)} a ${dtype}: ${why}`);
  };
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return dtype === 'int' && !Number.isInteger(value) ? fail('cannot safely cast non-equivalent object to int64') : value;
  const text = String(value);
  if (dtype === 'int') return /^\s*[+-]?\d+(_\d+)*\s*$/.test(text) ? Number(text.replace(/_/g, '')) : fail(`invalid literal for int() with base 10: np.str_(${pyRepr(text)})`);
  if (/^\s*[+-]?(nan|inf|infinity)\s*$/i.test(text)) return null;
  return /^\s*[+-]?(\d+(_\d+)*(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*$/.test(text) ? Number(text.replace(/_/g, '')) : fail(`could not convert string to float: ${pyRepr(text)}`);
}

export class MockColumns {
  /** categories of the categorical columns added or edited here, by `axis:name` */
  readonly cats = new Map<string, string[]>();
  readonly ordered = new Set<string>();
  /** which steps this sclab has (a test or `?backend=mock&columns=0`, a sclab without them, turns them off); the
   *  Columns panel's Embeddings drop too (mock.ts) */
  supported: Record<ColumnStep | 'drop_embeddings', boolean> = (() => {
    const off = typeof location !== 'undefined' && new URLSearchParams(location.search).get('columns') === '0';
    return { drop_columns: !off, add_column: !off, set_categories: !off, to_categorical: !off, drop_embeddings: !off };
  })();
  /** a step ran: the next open builds the frames again */
  dirty = false;

  reset() {
    this.cats.clear();
    this.ordered.clear();
    this.dirty = false;
  }

  private catsOf(axis: Axis, name: string, h: ColumnsHost): string[] {
    return this.cats.get(key(axis, name)) ?? (axis === 'obs' ? h.obsCats(name) : []);
  }

  list(axis: Axis, h: ColumnsHost): ColumnList {
    const f = h.frame(axis);
    return {
      axis,
      total: f.index.length,
      batch_key: axis === 'obs' ? h.batchKey : null,
      support: { ...this.supported },
      columns: f.cols.map((c) => {
        const dtype = colDtype(c);
        const item: ColumnList['columns'][number] = { name: c.name, dtype, ordered: dtype === 'category' && this.ordered.has(key(axis, c.name)) };
        if (dtype === 'category') item.n_categories = this.catsOf(axis, c.name, h).length;
        else if (dtype === 'int' || dtype === 'float') {
          const nums = distinctNumbers(c);
          item.n_distinct = nums.length;
          item.looks_categorical = looksCategorical(nums);
        }
        return item;
      }),
    };
  }

  categories(axis: Axis, name: string, h: ColumnsHost): ColumnCategories {
    const col = h.frame(axis).cols.find((c) => c.name === name);
    if (!col) throw new Error(pyRepr(`column '${name}' not in adata.${axis}`)); // a KeyError's message is the repr of its text
    if (colDtype(col) !== 'category') throw new Error(`column '${name}' is not categorical`);
    const cats = this.catsOf(axis, name, h);
    const n = new Map<string, number>();
    let missing = 0;
    for (const v of col.values) {
      if (v === null) missing++;
      else n.set(String(v), (n.get(String(v)) ?? 0) + 1);
    }
    return { categories: cats.map((c) => ({ name: c, n: n.get(c) ?? 0 })), ordered: this.ordered.has(key(axis, name)), n_missing: missing };
  }

  /** Run one of the steps; throws Error(message) for a refusal (sclab's ValueError, before anything changes). */
  run(step: ColumnStep, q: Record<string, any>, h: ColumnsHost) {
    if (!this.supported[step]) throw Object.assign(new Error(`No step '${step}'; see Session.steps()`), { missing: true });
    const axis = q.axis as Axis;
    if (axis !== 'obs' && axis !== 'var') throw new Error(`axis must be 'obs' or 'var', not ${pyRepr(q.axis)}`);
    const f = h.frame(axis);
    const find = (name: string) => f.cols.find((c) => c.name === name);
    // the obs batch key can't be dropped or have its categories set (add_column is not checked); this comes first
    if (axis === 'obs' && h.batchKey && step !== 'add_column') {
      const targets: unknown[] = step === 'drop_columns' ? (q.columns ?? []) : [q.column];
      if (targets.includes(h.batchKey)) throw new Error(`${pyRepr(h.batchKey)} is the batch key: clear the batch key first`);
    }
    if (step === 'drop_columns') {
      const names = (q.columns ?? []) as string[];
      const unknown = names.filter((n) => !find(n));
      if (unknown.length) throw new Error(`unknown columns: ${pyRepr(unknown)}`);
      f.cols = f.cols.filter((c) => !names.includes(c.name));
      for (const n of names) {
        this.cats.delete(key(axis, n));
        this.ordered.delete(key(axis, n));
      }
      if (axis === 'obs') h.obs = h.obs.filter((o) => !names.includes(o.name));
      else h.varColumns = h.varColumns.filter((n) => !names.includes(n));
    } else if (step === 'add_column') this.add(axis, q, h, f, find);
    else if (step === 'to_categorical') this.toCategorical(axis, q, h, find);
    else this.setCategories(axis, q, h, f, find);
    this.dirty = true;
  }

  private add(axis: Axis, q: Record<string, any>, h: ColumnsHost, f: MockFrameLike, find: (n: string) => MockCol | undefined) {
    const name = String(q.column ?? '');
    const dtype = q.dtype as ColDtype;
    if (find(name)) throw new Error(`column ${pyRepr(name)} already exists`);
    if (!DTYPES.includes(dtype)) throw new Error(`dtype must be one of ${pyRepr(DTYPES)}, not ${pyRepr(q.dtype)}`);
    const value = q.value ?? null;
    if (value !== null && typeof value === 'object') throw new Error(`value must be a single value, not ${pyRepr(value)}`);
    if (dtype !== 'category' && (q.categories != null || q.ordered)) throw new Error("categories and ordered are for dtype 'category' only");
    const n = f.index.length;
    let col: MockCol;
    let info: ObsColumn | null = null;
    if (dtype === 'category') {
      // the check compares the values as sent (Python: 3 is not '3'); the column holds them as text
      const given: unknown[] = q.categories != null ? (q.categories as unknown[]) : value === null ? [] : [value];
      if (new Set(given).size < given.length) throw new Error(`duplicate categories in ${pyRepr(given)}`);
      if (value !== null && !given.includes(value)) throw new Error(`value ${pyRepr(value)} is not one of the categories ${pyRepr(given)}`);
      const cats = given.map(String);
      const v = value === null ? null : String(value);
      col = { name, kind: 'text', dtype: 'category', values: new Array(n).fill(v), rank: new Array(n).fill(v === null ? -1 : cats.indexOf(v)) };
      this.cats.set(key(axis, name), cats);
      if (q.ordered) this.ordered.add(key(axis, name));
      info = { name, kind: 'categorical', dtype: 'category', n_categories: cats.length };
    } else if (dtype === 'bool') {
      // JSON true / false (and 1 / 0); the text 'True' is not bool-like to pandas
      const v = value === null ? null : value === true || value === 1 ? 'True' : value === false || value === 0 ? 'False' : undefined;
      if (v === undefined) throw new Error(`cannot make ${pyRepr(value)} a bool: Need to pass bool-like values`);
      col = { name, kind: 'text', dtype: 'boolean', values: new Array(n).fill(v) };
      info = { name, kind: 'bool', dtype: 'boolean' };
    } else if (dtype === 'int' || dtype === 'float') {
      const v = value === null ? null : toNumber(dtype, value);
      col = { name, kind: 'number', dtype: dtype === 'int' ? 'Int64' : 'float64', values: new Array(n).fill(v) };
      info = { name, kind: 'numeric', dtype: col.dtype };
    } else {
      col = { name, kind: 'text', dtype: 'string', values: new Array(n).fill(value === null ? null : String(value)) };
      info = { name, kind: 'text', dtype: 'string' };
    }
    f.cols.push(col);
    if (axis === 'obs') h.obs = [...h.obs, info];
    else h.varColumns = [...h.varColumns, name];
  }

  /** to_categorical: a number column becomes an unordered categorical of its values as text in numeric order; missing stays
   *  missing; the column keeps its name and position. */
  private toCategorical(axis: Axis, q: Record<string, any>, h: ColumnsHost, find: (n: string) => MockCol | undefined) {
    const name = String(q.column ?? '');
    const col = find(name);
    if (!col) throw new Error(`unknown column ${pyRepr(name)}`);
    const dtype = colDtype(col);
    if (dtype !== 'int' && dtype !== 'float') throw new Error(`column ${pyRepr(name)} is ${col.dtype}, not numeric`);
    const nums = distinctNumbers(col);
    const cats = nums.map(numText);
    if (new Set(cats).size < cats.length) throw new Error(`values of ${pyRepr(name)} would share a text: ${pyRepr(cats)}`);
    const at = new Map(nums.map((x, i) => [x, i]));
    const rank = col.values.map((v) => (v === null || v === '' || !Number.isFinite(Number(v)) ? -1 : at.get(Number(v))!));
    col.values = col.values.map((v, i) => (rank[i] < 0 ? null : cats[rank[i]]));
    col.rank = rank;
    col.kind = 'text';
    col.dtype = 'category';
    this.cats.set(key(axis, name), cats);
    this.ordered.delete(key(axis, name));
    if (axis === 'obs') h.obs = h.obs.map((o) => (o.name === name ? { name, kind: 'categorical', dtype: 'category', n_categories: cats.length } : o));
  }

  private setCategories(axis: Axis, q: Record<string, any>, h: ColumnsHost, f: MockFrameLike, find: (n: string) => MockCol | undefined) {
    const name = String(q.column ?? '');
    const col = find(name);
    if (!col) throw new Error(`unknown column ${pyRepr(name)}`);
    if (colDtype(col) !== 'category') throw new Error(`column ${pyRepr(name)} is ${col.dtype}, not categorical`);
    const cur = this.catsOf(axis, name, h);
    const rename = (q.rename ?? {}) as Record<string, string>;
    const unknown = Object.keys(rename).filter((k) => !cur.includes(k));
    if (unknown.length) throw new Error(`cannot rename ${pyRepr(unknown)}: not categories of ${pyRepr(name)}`);
    // all at once: a swap {a: b, b: a} is a rename, a merge is not
    const renamed = cur.map((c) => (c in rename ? rename[c] : c));
    if (new Set(renamed).size < renamed.length) throw new Error(`renaming ${pyRepr(rename)} would make duplicate categories`);
    const cats = ((q.categories ?? renamed) as unknown[]).map(String);
    if (new Set(cats).size < cats.length) throw new Error(`duplicate categories in ${pyRepr(cats)}`);
    const at = new Map(cats.map((c, i) => [c, i]));
    col.values = col.values.map((v) => {
      if (v === null) return null;
      const now = String(v) in rename ? rename[String(v)] : String(v);
      return at.has(now) ? now : null;
    });
    col.rank = col.values.map((v) => (v === null ? -1 : at.get(String(v))!));
    this.cats.set(key(axis, name), cats);
    if (q.ordered) this.ordered.add(key(axis, name));
    else this.ordered.delete(key(axis, name));
    if (axis === 'obs') h.obs = h.obs.map((o) => (o.name === name ? { ...o, n_categories: cats.length } : o));
  }
}
