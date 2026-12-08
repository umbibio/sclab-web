// The mock backend's column editor: sclab's drop_columns, add_column and set_categories (scLab Dev, agreed 2026-12-07)
// and the reads of the Columns panel (columns.list, columns.categories), on the mock's synthetic obs and var frames.
// The checks mirror sclab's refusals (ValueError messages are assumed until sclab's come); a refusal throws a plain Error
// and nothing changes. The host (mock.ts) records the History entry, failed or not.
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
export const COLUMN_STEPS = ['drop_columns', 'add_column', 'set_categories'] as const;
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

export class MockColumns {
  /** categories of the categorical columns added or edited here, by `axis:name` */
  readonly cats = new Map<string, string[]>();
  readonly ordered = new Set<string>();
  /** which steps this sclab has (a test or `?backend=mock&columns=0`, a sclab without them, turns them off) */
  supported: Record<ColumnStep, boolean> = (() => {
    const off = typeof location !== 'undefined' && new URLSearchParams(location.search).get('columns') === '0';
    return { drop_columns: !off, add_column: !off, set_categories: !off };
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
        return item;
      }),
    };
  }

  categories(axis: Axis, name: string, h: ColumnsHost): ColumnCategories {
    const col = h.frame(axis).cols.find((c) => c.name === name);
    if (!col) throw new Error(`column '${name}' not in adata.${axis}`);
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

  /** Run one of the steps; throws Error(message) for a refusal. */
  run(step: ColumnStep, q: Record<string, any>, h: ColumnsHost) {
    if (!this.supported[step]) throw Object.assign(new Error(`No step '${step}'; see Session.steps()`), { missing: true });
    const axis = q.axis as Axis;
    if (axis !== 'obs' && axis !== 'var') throw new Error(`axis must be 'obs' or 'var', not '${String(q.axis)}'`);
    const f = h.frame(axis);
    const find = (name: string) => f.cols.find((c) => c.name === name);
    const blocked = (name: string) => {
      if (axis === 'obs' && h.batchKey && name === h.batchKey) throw new Error(`column '${name}' is the batch key · clear it first`);
    };
    if (step === 'drop_columns') {
      const names = (q.columns ?? []) as string[];
      for (const n of names) {
        if (!find(n)) throw new Error(`column '${n}' not in adata.${axis}`);
        blocked(n);
      }
      f.cols = f.cols.filter((c) => !names.includes(c.name));
      for (const n of names) {
        this.cats.delete(key(axis, n));
        this.ordered.delete(key(axis, n));
      }
      if (axis === 'obs') h.obs = h.obs.filter((o) => !names.includes(o.name));
      else h.varColumns = h.varColumns.filter((n) => !names.includes(n));
    } else if (step === 'add_column') this.add(axis, q, h, f, find);
    else this.setCategories(axis, q, h, f, find, blocked);
    this.dirty = true;
  }

  private add(axis: Axis, q: Record<string, any>, h: ColumnsHost, f: MockFrameLike, find: (n: string) => MockCol | undefined) {
    const name = String(q.column ?? '');
    const dtype = q.dtype as ColDtype;
    if (!name) throw new Error('column name required');
    if (find(name)) throw new Error(`column '${name}' already exists`);
    if (!['category', 'bool', 'int', 'float', 'string'].includes(dtype)) throw new Error(`dtype must be one of category, bool, int, float, string, not '${String(q.dtype)}'`);
    const value = q.value ?? null;
    if ((q.categories != null || q.ordered) && dtype !== 'category') throw new Error("categories and ordered need dtype 'category'");
    const n = f.index.length;
    let col: MockCol;
    let info: ObsColumn | null = null;
    if (dtype === 'category') {
      const cats: string[] = q.categories != null ? (q.categories as unknown[]).map(String) : value === null ? [] : [String(value)];
      const dup = cats.find((c, i) => cats.indexOf(c) !== i);
      if (dup !== undefined) throw new Error(`duplicate categories: '${dup}'`);
      if (value !== null && !cats.includes(String(value))) throw new Error(`value '${String(value)}' is not in categories`);
      const v = value === null ? null : String(value);
      col = { name, kind: 'text', dtype: 'category', values: new Array(n).fill(v), rank: new Array(n).fill(v === null ? -1 : cats.indexOf(v)) };
      this.cats.set(key(axis, name), cats);
      if (q.ordered) this.ordered.add(key(axis, name));
      info = { name, kind: 'categorical', dtype: 'category', n_categories: cats.length };
    } else if (dtype === 'bool') {
      const v = value === null ? null : value === true || value === 'True' ? 'True' : value === false || value === 'False' ? 'False' : undefined;
      if (v === undefined) throw new Error(`value '${String(value)}' is not a boolean`);
      col = { name, kind: 'text', dtype: 'boolean', values: new Array(n).fill(v) };
      info = { name, kind: 'bool', dtype: 'boolean' };
    } else if (dtype === 'int' || dtype === 'float') {
      const v = value === null ? null : Number(value);
      if (v !== null && (!Number.isFinite(v) || (dtype === 'int' && !Number.isInteger(v)))) throw new Error(`value '${String(value)}' is not ${dtype === 'int' ? 'an integer' : 'a number'}`);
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

  private setCategories(axis: Axis, q: Record<string, any>, h: ColumnsHost, f: MockFrameLike, find: (n: string) => MockCol | undefined, blocked: (n: string) => void) {
    const name = String(q.column ?? '');
    const col = find(name);
    if (!col) throw new Error(`column '${name}' not in adata.${axis}`);
    blocked(name);
    if (colDtype(col) !== 'category') throw new Error(`column '${name}' is not categorical`);
    const cur = this.catsOf(axis, name, h);
    const rename = (q.rename ?? {}) as Record<string, string>;
    for (const [from, to] of Object.entries(rename)) {
      if (!cur.includes(from)) throw new Error(`rename: no category '${from}'`);
      if (from !== to && cur.includes(to) && !(to in rename)) throw new Error(`rename: category '${to}' exists (no merging)`);
    }
    const renamed = cur.map((c) => rename[c] ?? c);
    const dupRen = renamed.find((c, i) => renamed.indexOf(c) !== i);
    if (dupRen !== undefined) throw new Error(`rename: category '${dupRen}' exists (no merging)`);
    const cats = ((q.categories ?? renamed) as unknown[]).map(String);
    const dup = cats.find((c, i) => cats.indexOf(c) !== i);
    if (dup !== undefined) throw new Error(`duplicate categories: '${dup}'`);
    const at = new Map(cats.map((c, i) => [c, i]));
    col.values = col.values.map((v) => {
      if (v === null) return null;
      const now = rename[String(v)] ?? String(v);
      return at.has(now) ? now : null;
    });
    col.rank = col.values.map((v) => (v === null ? -1 : at.get(String(v))!));
    this.cats.set(key(axis, name), cats);
    if (q.ordered) this.ordered.add(key(axis, name));
    else this.ordered.delete(key(axis, name));
    if (axis === 'obs') h.obs = h.obs.map((o) => (o.name === name ? { ...o, n_categories: cats.length } : o));
  }
}
