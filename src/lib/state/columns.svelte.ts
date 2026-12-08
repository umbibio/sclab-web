// The Column editor's state (HANDOFF "Column editor"): the Columns panel of Cells and Genes (a list with show or hide,
// select and Drop, Add column, Edit categories), the drop confirm and the three edits, each run as a job through
// steps.runBasic (sclab's drop_columns, add_column, set_categories: one History entry each). The names and params of
// that API are in columns.ts. Where sclab lacks a step the panel says so and disables it (`columns.list` support).
import { untrack } from 'svelte';
import type { ColDtype, ColumnCategories, ColumnList } from '../backend';
import { runtime, toErrorInfo } from './runtime.svelte';
import {
  addedToast,
  addParams,
  BATCH_TIP,
  catErrors,
  checkAdd,
  type AddCheck,
  type AddForm,
  type Axis,
  type CatRow,
  COLORS_PLOT,
  droppedToast,
  dropParams,
  dropTitle,
  editChanged,
  freshAdd,
  goneText,
  HVG_USE,
  LOAD_FIRST,
  lockedWhile,
  moveRow,
  NEED_SCLAB,
  resolveRows,
  setParams,
  STEP_ADD,
  STEP_DROP,
  STEP_SET,
  updatedToast,
  writtenBy,
  writtenWarning,
} from './columns';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { plots } from './plots.svelte';
import { selection } from './selection.svelte';
import { steps } from './steps.svelte';
import { tables } from './tables.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { writesOf } from './views.svelte';

export type { Axis } from './columns';

/** The category editor of Edit categories: the rows, Ordered, and the column's categories as they were. */
export interface EditForm {
  column: string;
  rows: CatRow[];
  ordered: boolean;
  /** the column as sclab has it (null while it loads) */
  prev: ColumnCategories | null;
}

export interface Panel {
  open: boolean;
  mode: 'list' | 'add' | 'edit';
  sel: string[];
  add: AddForm | null;
  edit: EditForm | null;
}

const fresh = (): Panel => ({ open: false, mode: 'list', sel: [], add: null, edit: null });

/** The drop confirm: the columns, each with where it is used (muted lines). */
export interface DropAsk {
  axis: Axis;
  names: string[];
  uses: string[][];
}

/** A row of the panel's list. */
export interface ColumnRow {
  name: string;
  dtype: ColDtype;
  ordered: boolean;
  /** the step that wrote it */
  by: string | null;
  batch: boolean;
  selected: boolean;
  shown: boolean;
  /** the last shown column can't be hidden */
  lastShown: boolean;
}

let rowId = 0;
export const newRow = (name = '', from: string | null = null): CatRow => ({ id: ++rowId, name, from });

class ColumnEditor {
  panels = $state<Record<Axis, Panel>>({ obs: fresh(), var: fresh() });
  /** `columns.list` of each table, kept until the dataset changes (`id`: tables.dataId() it answered) */
  lists = $state.raw<Record<Axis, (ColumnList & { id: number }) | null>>({ obs: null, var: null });
  ask = $state.raw<DropAsk | null>(null);
  /** a column step is in flight (Apply pressed): the panel waits */
  working = $state(false);

  // ---------------------------------------------------------------- reads

  /** `columns.list` again when the dataset changed (after a step, an open or a restore); not while a step runs. */
  async ensure(axis: Axis) {
    const id = tables.dataId();
    if (!id || steps.busy || runtime.status !== 'ready') return;
    const have = this.lists[axis];
    if (have && have.id === id) return;
    try {
      const r = await runtime.backend.call('columns.list', { axis });
      if (tables.dataId() === id) this.lists = { ...this.lists, [axis]: { ...r, id } };
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Columns failed · ${err.type}: ${err.message.split('\n')[0]}`);
    }
  }

  list(axis: Axis): ColumnList | null {
    return this.lists[axis];
  }

  /** The columns the table shows by the user's choice (Show or hide). */
  private shownSet(axis: Axis): Set<string> {
    const hidden = new Set(tables.hidden[axis]);
    return new Set(tables.allColumns(axis).filter((c) => !hidden.has(c)));
  }

  /** The panel's list: each column of `columns.list` with its step, selection and visibility. */
  rows(axis: Axis): ColumnRow[] {
    const l = this.lists[axis];
    if (!l) return [];
    const p = this.panels[axis];
    const shown = this.shownSet(axis);
    const history = dataset.summary?.history ?? [];
    const label = (h: (typeof history)[number]) => steps.historyLabel(h.step, h.slot, h.slot_label);
    return l.columns.map((c) => ({
      name: c.name,
      dtype: c.dtype,
      ordered: c.ordered,
      by: writtenBy(history, axis, c.name, writesOf, label),
      batch: axis === 'obs' && c.name === l.batch_key,
      selected: p.sel.includes(c.name),
      shown: shown.has(c.name),
      lastShown: shown.has(c.name) && shown.size === 1,
    }));
  }

  /** Why edits are off ('' = on): a job runs, view only, not ready. */
  get lock(): string {
    if (steps.busy) return lockedWhile(steps.job.step ? steps.label(steps.job.step) : '');
    if (ui.viewOnly || dataset.lazy) return LOAD_FIRST;
    if (!steps.canRunBasic) return 'Not ready';
    return '';
  }

  /** Why a step of sclab is not available ('' = it is): this sclab lacks it. */
  missing(axis: Axis, step: 'drop_columns' | 'add_column' | 'set_categories'): string {
    const l = this.lists[axis];
    return l && !l.support[step] ? NEED_SCLAB : '';
  }

  /** The tooltip of a disabled action: the lock, else sclab's lack of the step. */
  off(axis: Axis, step: 'drop_columns' | 'add_column' | 'set_categories'): string {
    return this.lock || this.missing(axis, step);
  }

  // ---------------------------------------------------------------- panel

  panel(axis: Axis): Panel {
    return this.panels[axis];
  }

  toggle(axis: Axis) {
    this.panels[axis] = this.panels[axis].open ? { ...fresh() } : { ...fresh(), open: true };
    if (this.panels[axis].open) void this.ensure(axis);
  }

  close(axis: Axis) {
    this.panels[axis] = fresh();
  }

  back(axis: Axis) {
    Object.assign(this.panels[axis], { mode: 'list', add: null, edit: null });
  }

  select(axis: Axis, name: string, on: boolean) {
    const p = this.panels[axis];
    const row = this.rows(axis).find((r) => r.name === name);
    if (!row || row.batch || this.off(axis, STEP_DROP)) return;
    p.sel = on ? [...p.sel.filter((x) => x !== name), name] : p.sel.filter((x) => x !== name);
  }

  setShown(axis: Axis, name: string, show: boolean) {
    tables.setHidden(axis, name, !show);
  }

  // ---------------------------------------------------------------- Add column

  startAdd(axis: Axis) {
    if (this.off(axis, STEP_ADD)) return;
    Object.assign(this.panels[axis], { mode: 'add', add: freshAdd() });
  }

  patchAdd(axis: Axis, patch: Partial<AddForm>) {
    const p = this.panels[axis];
    if (p.add) p.add = { ...p.add, ...patch };
  }

  setType(axis: Axis, dt: ColDtype) {
    this.patchAdd(axis, { dt, init: '' });
  }

  /** The add form checked against the columns now. */
  checkAdd(axis: Axis): AddCheck | null {
    const f = this.panels[axis].add;
    return f ? checkAdd(f, this.lists[axis]?.columns.map((c) => c.name) ?? []) : null;
  }

  /** Add: press with a missing name shows it; else the job "Add column", then the toast. */
  async applyAdd(axis: Axis): Promise<boolean> {
    const f = this.panels[axis].add;
    const chk = this.checkAdd(axis);
    if (!f || !chk || this.off(axis, STEP_ADD) || this.working) return false;
    if (!chk.ok) {
      this.patchAdd(axis, { tried: true });
      return false;
    }
    this.working = true;
    try {
      const ok = await steps.runBasic(STEP_ADD, addParams(axis, f), 'Add column');
      if (!ok) return false;
      this.panels[axis] = { ...this.panels[axis], mode: 'list', add: null, edit: null, sel: [] };
      toasts.push('success', addedToast(f.name.trim()));
      return true;
    } finally {
      this.working = false;
    }
  }

  // ---------------------------------------------------------------- category rows (Add column and Edit categories)

  /** The rows the category editor shows (Add: the new column's; Edit: the column's), null in the list. */
  catRows(axis: Axis): CatRow[] | null {
    const p = this.panels[axis];
    if (p.mode === 'add' && p.add?.dt === 'category') return p.add.cats;
    if (p.mode === 'edit' && p.edit) return p.edit.rows;
    return null;
  }

  private setRows(axis: Axis, rows: CatRow[], extra: Partial<AddForm> = {}) {
    const p = this.panels[axis];
    if (p.mode === 'add' && p.add) p.add = { ...p.add, ...extra, cats: rows };
    else if (p.mode === 'edit' && p.edit) p.edit = { ...p.edit, rows };
  }

  renameRow(axis: Axis, i: number, name: string) {
    const rows = this.catRows(axis);
    if (!rows || this.lock || !rows[i]) return;
    const was = rows[i].name;
    const extra: Partial<AddForm> = {};
    const add = this.panels[axis].add;
    if (this.panels[axis].mode === 'add' && add && add.init === was) extra.init = name; // the initial value follows its category
    this.setRows(axis, rows.map((r, j) => (j === i ? { ...r, name } : r)), extra);
  }

  moveCat(axis: Axis, from: number, to: number) {
    const rows = this.catRows(axis);
    if (rows && !this.lock) this.setRows(axis, moveRow(rows, from, to));
  }

  removeRow(axis: Axis, i: number) {
    const rows = this.catRows(axis);
    if (!rows || this.lock || !rows[i]) return;
    const extra: Partial<AddForm> = {};
    const add = this.panels[axis].add;
    if (this.panels[axis].mode === 'add' && add && add.init === rows[i].name) extra.init = '';
    this.setRows(axis, rows.filter((_, j) => j !== i), extra);
  }

  addRow(axis: Axis) {
    const rows = this.catRows(axis);
    if (rows && !this.lock) this.setRows(axis, [...rows, newRow()]);
  }

  setOrdered(axis: Axis, on: boolean) {
    const p = this.panels[axis];
    if (this.lock) return;
    if (p.mode === 'add' && p.add) p.add = { ...p.add, ordered: on };
    else if (p.mode === 'edit' && p.edit) p.edit = { ...p.edit, ordered: on };
  }

  // ---------------------------------------------------------------- Edit categories

  /** Open the editor of a categorical column: its categories and cells come from sclab. */
  async startEdit(axis: Axis, column: string) {
    const row = this.rows(axis).find((r) => r.name === column);
    if (!row || row.dtype !== 'category' || row.batch || this.off(axis, STEP_SET)) return;
    this.panels[axis] = { ...this.panels[axis], mode: 'edit', add: null, edit: { column, rows: [], ordered: row.ordered, prev: null } };
    try {
      const prev = await runtime.backend.call('columns.categories', { axis, column });
      const e = this.panels[axis].edit;
      if (this.panels[axis].mode !== 'edit' || !e || e.column !== column) return;
      this.panels[axis].edit = { column, rows: prev.categories.map((c) => newRow(c.name, c.name)), ordered: prev.ordered, prev };
    } catch (e) {
      this.back(axis);
      toasts.push('error', `Can't edit ${column} · ${toErrorInfo(e).message.split('\n')[0]}`);
    }
  }

  /** The edit form checked: row errors, the removed categories' text, whether it changed. */
  checkEdit(axis: Axis): { errs: string[]; gone: string; changed: boolean; counts: number[]; rows: CatRow[] } | null {
    const e = this.panels[axis].edit;
    if (!e || !e.prev) return null;
    const prevNames = e.prev.categories.map((c) => c.name);
    const rows = resolveRows(e.rows, prevNames);
    const n = new Map(e.prev.categories.map((c) => [c.name, c.n]));
    return {
      errs: catErrors(rows),
      gone: goneText(axis, rows, e.prev.categories),
      changed: editChanged(rows, e.ordered, prevNames, e.prev.ordered),
      counts: rows.map((r) => (r.from !== null ? (n.get(r.from) ?? 0) : 0)),
      rows,
    };
  }

  /** Counts of the Add form's category rows: the initial value's category holds every row. */
  addCounts(axis: Axis): number[] {
    const f = this.panels[axis].add;
    const total = this.lists[axis]?.total ?? 0;
    return f ? f.cats.map((c) => (f.init !== '' && c.name === f.init ? total : 0)) : [];
  }

  /** Apply: the job "Edit categories", then the toast; the plot's legend follows the new order with the data. */
  async applyEdit(axis: Axis): Promise<boolean> {
    const e = this.panels[axis].edit;
    const chk = this.checkEdit(axis);
    if (!e || !chk || this.off(axis, STEP_SET) || this.working || !chk.changed || chk.errs.some(Boolean)) return false;
    this.working = true;
    try {
      const ok = await steps.runBasic(STEP_SET, setParams(axis, e.column, chk.rows, e.ordered), 'Edit categories');
      if (!ok) return false;
      this.panels[axis] = { ...this.panels[axis], mode: 'list', add: null, edit: null, sel: [] };
      toasts.push('success', updatedToast(e.column));
      return true;
    } finally {
      this.working = false;
    }
  }

  /** The warning of the open editor: the step that wrote the column ("Cluster output · rerunning Cluster replaces it"). */
  editWarning(axis: Axis): string {
    const e = this.panels[axis].edit;
    const by = e ? this.rows(axis).find((r) => r.name === e.column)?.by : null;
    return by ? writtenWarning(by) : '';
  }

  /** The open editor's column colors the plot. */
  editColorsPlot(axis: Axis): string {
    const e = this.panels[axis].edit;
    return axis === 'obs' && e && plots.shownColor?.column === e.column ? COLORS_PLOT : '';
  }

  // ---------------------------------------------------------------- Drop

  /** Where a column is used: one muted line per use. */
  usesOf(axis: Axis, name: string): string[] {
    const out: string[] = [];
    if (axis === 'obs' && plots.shownColor?.column === name) out.push('colors the plot');
    if (axis === 'obs' && selection.live?.cards.some((c) => c.column === name)) out.push('selection filter');
    for (const it of steps.items) {
      const v = steps.values[it.key] ?? {};
      if (Object.values(v).some((y) => y === name || (Array.isArray(y) && y.includes(name)))) out.push(`${it.label} input`);
    }
    const by = this.rows(axis).find((r) => r.name === name)?.by;
    if (by) out.push(`${by} output`);
    if (axis === 'var' && name === 'highly_variable') out.push(HVG_USE);
    return out;
  }

  /** Drop pressed: the confirm lists the columns with their uses. */
  askDrop(axis: Axis) {
    const names = this.panels[axis].sel;
    if (!names.length || this.off(axis, STEP_DROP)) return;
    this.ask = { axis, names: [...names], uses: names.map((n) => this.usesOf(axis, n)) };
  }

  closeAsk() {
    this.ask = null;
  }

  askTitle(a: DropAsk): string {
    return dropTitle(a.names);
  }

  /** Confirmed: the job "Drop columns", then the toast. A plot colored by a dropped column moves to total_counts. */
  async confirmDrop(): Promise<boolean> {
    const a = this.ask;
    if (!a || this.working) return false;
    this.ask = null;
    const mainColor = plots.mainControls.gene ? null : plots.mainControls.color;
    const tabColors = plots.tabs.map((t) => (t.kind === 'color' && !t.controls.gene ? t.controls.color : null));
    this.working = true;
    try {
      const ok = await steps.runBasic(STEP_DROP, dropParams(a.axis, a.names), 'Drop columns');
      if (!ok) return false;
      this.panels[a.axis] = { ...this.panels[a.axis], sel: [] };
      if (a.axis === 'obs') {
        const fallback = dataset.summary?.obs.some((o) => o.name === 'total_counts') ? 'total_counts' : null;
        plots.columnsGone(a.names, fallback, mainColor, tabColors);
      }
      toasts.push('success', droppedToast(a.names));
      return true;
    } finally {
      this.working = false;
    }
  }

  /** a dataset switch: panels and the confirm close */
  reset() {
    this.panels = { obs: fresh(), var: fresh() };
    this.lists = { obs: null, var: null };
    this.ask = null;
  }
}

export const columns = new ColumnEditor();

// another dataset: the panels close
$effect.root(() => {
  $effect(() => {
    void datasets.currentId;
    untrack(() => columns.reset());
  });
});
