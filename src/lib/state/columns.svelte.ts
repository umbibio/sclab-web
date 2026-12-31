// The Column editor's state (HANDOFF "Column editor"): the Columns panel of Cells and Genes (a list with show or hide,
// select and Drop, Add column, Edit categories, Make categorical), the drop confirm and the four edits, each run as a job
// through steps.runBasic (sclab's drop_columns, add_column, set_categories, to_categorical: one History entry each). The
// names and params of that API are in columns.ts. Where sclab lacks a step the panel says so and disables it
// (`columns.list` support). Make categorical (docs/contracts/make-categorical.md) also has the hint after Attach Metadata.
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
  dropEmbeddingParams,
  editChanged,
  EMB_TEXT,
  freshAdd,
  goneText,
  HINT_LINES,
  HVG_USE,
  LOAD_FIRST,
  lockedWhile,
  madeToast,
  MAKE_BUSY,
  MAKE_CONFIRM_ABOVE,
  MAKE_VIEW_ONLY,
  makeParams,
  moveRow,
  NEED_SCLAB,
  resolveRows,
  setParams,
  STEP_ADD,
  STEP_DROP,
  STEP_DROP_EMBEDDINGS,
  STEP_MAKE,
  STEP_SET,
  updatedToast,
  writtenBy,
  writtenWarning,
} from './columns';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { basisName, plots } from './plots.svelte';
import { orderEmbeddings } from './umapPresets';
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
  /** the selected embeddings (obsm keys; Cells only) */
  emb: string[];
  add: AddForm | null;
  edit: EditForm | null;
}

const fresh = (): Panel => ({ open: false, mode: 'list', sel: [], emb: [], add: null, edit: null });

/** The drop confirm: the columns and the embeddings, each with where it is used (muted lines; an embedding other steps
 *  were built on: the amber line instead). */
export interface DropAsk {
  axis: Axis;
  names: string[];
  uses: string[][];
  embeddings: { key: string; name: string; uses: string[]; builtOn: string }[];
}

/** A row of the panel's Embeddings section. */
export interface EmbeddingRow {
  key: string;
  /** as plots name it ("UMAP · tight") */
  name: string;
  dims: number;
  by: string | null;
  selected: boolean;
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
  /** int or float: whole numbers, 50 or fewer distinct values ("looks like categories") */
  looks: boolean;
  /** int or float: distinct values (null: not a number column) */
  distinct: number | null;
}

/** The Make categorical confirm: more than 200 distinct values. */
export interface MakeAsk {
  axis: Axis;
  column: string;
  n: number;
}

type ColumnStepKey = 'drop_columns' | 'add_column' | 'set_categories' | 'to_categorical' | 'drop_embeddings';

let rowId = 0;
export const newRow = (name = '', from: string | null = null): CatRow => ({ id: ++rowId, name, from });

class ColumnEditor {
  panels = $state<Record<Axis, Panel>>({ obs: fresh(), var: fresh() });
  /** `columns.list` of each table, kept until the dataset changes (`id`: tables.dataId() it answered) */
  lists = $state.raw<Record<Axis, (ColumnList & { id: number }) | null>>({ obs: null, var: null });
  ask = $state.raw<DropAsk | null>(null);
  makeAsk = $state.raw<MakeAsk | null>(null);
  /** the hint after Attach Metadata: columns dismissed (they belong to run `id`) and the run whose "+n more" was expanded */
  dismissed = $state.raw<{ id: number; names: string[] }>({ id: 0, names: [] });
  hintOpen = $state(0);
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
      // a sclab without to_categorical (before dev86): no action, no tag
      looks: !!c.looks_categorical && !!l.support.to_categorical,
      distinct: l.support.to_categorical ? (c.n_distinct ?? null) : null,
    }));
  }

  /** The number of categories of a categorical column now (History's "Make categorical · cluster · 12 categories": the
   *  step's params don't hold it); null when unknown (a var column before its list is read). */
  categoryCount(axis: Axis, column: string): number | null {
    if (axis === 'obs') return dataset.summary?.obs.find((o) => o.name === column)?.n_categories ?? null;
    return this.lists.var?.columns.find((c) => c.name === column)?.n_categories ?? null;
  }

  /** Why edits are off ('' = on): a job runs, view only, not ready. */
  get lock(): string {
    if (steps.busy) return lockedWhile(steps.job.step ? steps.label(steps.job.step) : '');
    if (ui.viewOnly || dataset.lazy) return LOAD_FIRST;
    if (!steps.canRunBasic) return 'Not ready';
    return '';
  }

  /** Why a step of sclab is not available ('' = it is): this sclab lacks it. */
  missing(axis: Axis, step: ColumnStepKey): string {
    const l = this.lists[axis];
    return l && !l.support[step] ? NEED_SCLAB : '';
  }

  /** The tooltip of a disabled action: the lock, else sclab's lack of the step. */
  off(axis: Axis, step: ColumnStepKey): string {
    return this.lock || this.missing(axis, step);
  }

  /** Why Make categorical is off ('' = on): a step runs, view only, else as the other edits. */
  makeOff(axis: Axis): string {
    if (steps.busy) return MAKE_BUSY;
    if (ui.viewOnly || dataset.lazy) return MAKE_VIEW_ONLY;
    return this.off(axis, STEP_MAKE);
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

  // ---------------------------------------------------------------- Make categorical

  /** Make categorical pressed on a number column: above 200 distinct values the confirm asks first, else it runs. */
  async startMake(axis: Axis, column: string): Promise<boolean> {
    const row = this.rows(axis).find((r) => r.name === column);
    if (!row || row.batch || row.distinct === null || this.makeOff(axis) || this.working) return false;
    if (row.distinct > MAKE_CONFIRM_ABOVE) {
      this.makeAsk = { axis, column, n: row.distinct };
      return false;
    }
    return this.runMake(axis, column);
  }

  closeMakeAsk() {
    this.makeAsk = null;
  }

  /** The confirm's "Make categorical". */
  async confirmMake(): Promise<boolean> {
    const a = this.makeAsk;
    this.makeAsk = null;
    return a ? this.runMake(a.axis, a.column) : false;
  }

  /** The job "Make categorical", then the toast "cluster is now categorical · 12 categories"; the category editor opens on
   *  the column. */
  private async runMake(axis: Axis, column: string): Promise<boolean> {
    if (this.makeOff(axis) || this.working) return false;
    this.working = true;
    try {
      const ok = await steps.runBasic(STEP_MAKE, makeParams(axis, column), 'Make categorical');
      if (!ok) return false;
      let n = 0;
      try {
        n = (await runtime.backend.call('columns.categories', { axis, column })).categories.length;
      } catch {
        // the toast without the editor's numbers
      }
      toasts.push('success', madeToast(column, n));
      this.panels[axis] = { ...this.panels[axis], open: true, mode: 'list', add: null, edit: null, sel: [] };
      await this.ensure(axis);
      await this.startEdit(axis, column);
      return true;
    } finally {
      this.working = false;
    }
  }

  // ---------------------------------------------------------------- the hint after Attach Metadata

  /** The hint's list of obs columns is read again when the dataset changed (the panel does the same). */
  ensureHint() {
    if (steps.attached.columns.length) void this.ensure('obs');
  }

  /** The hint's lines: the columns Attach Metadata added that look like categories (and still do: one made categorical
   *  is gone from it), not dismissed; the first three, or all after "+n more". `more`: how many are folded. */
  hint(): { lines: string[]; more: number } {
    const l = this.lists.obs;
    const at = steps.attached;
    if (!l || l.id !== tables.dataId() || !l.support.to_categorical) return { lines: [], more: 0 };
    const off = this.dismissed.id === at.id ? this.dismissed.names : [];
    const live = at.columns.filter((c) => !off.includes(c) && l.columns.some((x) => x.name === c && x.looks_categorical));
    return this.hintOpen === at.id || live.length <= HINT_LINES ? { lines: live, more: 0 } : { lines: live.slice(0, HINT_LINES), more: live.length - HINT_LINES };
  }

  dismissHint(name: string) {
    const id = steps.attached.id;
    this.dismissed = { id, names: [...(this.dismissed.id === id ? this.dismissed.names : []), name] };
  }

  expandHint() {
    this.hintOpen = steps.attached.id;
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

  /** The Embeddings section's rows: every obsm key, named and ordered as the plot's pickers have them. */
  embeddingRows(): EmbeddingRow[] {
    const history = dataset.summary?.history ?? [];
    const label = (h: (typeof history)[number]) => steps.historyLabel(h.step, h.slot, h.slot_label);
    const sel = this.panels.obs.emb;
    return orderEmbeddings(dataset.summary?.obsm ?? []).map((e) => ({
      key: e.key,
      name: basisName(e.key),
      dims: e.width,
      by: writtenBy(history, 'obsm', e.key, writesOf, label),
      selected: sel.includes(e.key),
    }));
  }

  selectEmbedding(key: string, on: boolean) {
    const p = this.panels.obs;
    if (this.off('obs', STEP_DROP_EMBEDDINGS)) return;
    p.emb = on ? [...p.emb.filter((k) => k !== key), key] : p.emb.filter((k) => k !== key);
  }

  /** Where an embedding is used, for the confirm. */
  private embeddingUses(key: string): string[] {
    const out: string[] = [];
    if (plots.mainControls.data_key === key) out.push(EMB_TEXT.onPlot);
    if (selection.live?.cards.some((c) => c.column.startsWith(`obsm:${key}:`))) out.push(EMB_TEXT.filter);
    const by = this.embeddingRows().find((r) => r.key === key)?.by;
    if (by) out.push(EMB_TEXT.output(by));
    return out;
  }

  /** The confirm for `names` columns and `keys` embeddings; the steps built on each embedding are asked first. */
  private async openAsk(axis: Axis, names: string[], keys: string[]): Promise<void> {
    const uses = names.map((n) => this.usesOf(axis, n));
    if (!keys.length) {
      this.ask = { axis, names, uses, embeddings: [] };
      return;
    }
    const id = tables.dataId();
    let built: Record<string, string[]> = {};
    try {
      built = await runtime.backend.call('embeddings.dependants', { keys });
    } catch {
      // the warning only: the confirm opens without it
    }
    if (tables.dataId() !== id || this.lock) return;
    this.ask = {
      axis,
      names,
      uses,
      embeddings: keys.map((key) => ({ key, name: basisName(key), uses: this.embeddingUses(key), builtOn: built[key]?.length ? EMB_TEXT.builtOn(built[key]) : '' })),
    };
  }

  /** Drop pressed: the confirm lists the columns and embeddings with their uses. */
  askDrop(axis: Axis): Promise<void> | void {
    const names = [...this.panels[axis].sel];
    const keys = axis === 'obs' ? this.embeddingRows().filter((r) => r.selected).map((r) => r.key) : [];
    if (!names.length && !keys.length) return;
    if ((names.length && this.off(axis, STEP_DROP)) || (keys.length && this.off(axis, STEP_DROP_EMBEDDINGS))) return;
    return this.openAsk(axis, names, keys);
  }

  /** The × of one of UMAP's kept copies: the same confirm for it alone. */
  async askDropEmbedding(key: string): Promise<void> {
    if (this.lock) return;
    await this.openAsk('obs', [], [key]);
  }

  closeAsk() {
    this.ask = null;
  }

  askTitle(a: DropAsk): string {
    return a.embeddings.length ? EMB_TEXT.title(a.names.length, a.embeddings.length) : dropTitle(a.names);
  }

  /** Confirmed: the job "Drop columns", then "Drop embeddings" (each its own History entry), each with its toast. A plot
   *  colored by a dropped column moves to total_counts; one showing a dropped embedding to the main UMAP (else PCA). */
  async confirmDrop(): Promise<boolean> {
    const a = this.ask;
    if (!a || this.working) return false;
    this.ask = null;
    this.working = true;
    try {
      if (a.names.length && !(await this.dropColumns(a))) return false;
      return a.embeddings.length ? await this.dropEmbeddings(a, a.names.length > 0) : true;
    } finally {
      this.working = false;
    }
  }

  private async dropColumns(a: DropAsk): Promise<boolean> {
    const mainColor = plots.mainControls.gene ? null : plots.mainControls.color;
    const tabColors = plots.tabs.map((t) => (t.kind === 'color' && !t.controls.gene ? t.controls.color : null));
    const ok = await steps.runBasic(STEP_DROP, dropParams(a.axis, a.names), 'Drop columns');
    if (!ok) return false;
    this.panels[a.axis] = { ...this.panels[a.axis], sel: [] };
    if (a.axis === 'obs') {
      const fallback = dataset.summary?.obs.some((o) => o.name === 'total_counts') ? 'total_counts' : null;
      plots.columnsGone(a.names, fallback, mainColor, tabColors);
    }
    toasts.push('success', droppedToast(a.names));
    return true;
  }

  private async dropEmbeddings(a: DropAsk, follows: boolean): Promise<boolean> {
    const keys = a.embeddings.map((e) => e.key);
    const main = plots.mainControls.data_key;
    const tabKeys = plots.tabs.map((t) => (t.kind === 'color' ? t.controls.data_key : null));
    const ok = await steps.runBasic(STEP_DROP_EMBEDDINGS, dropEmbeddingParams(keys), EMB_TEXT.step, { follows });
    if (!ok) return false;
    this.panels.obs = { ...this.panels.obs, emb: this.panels.obs.emb.filter((k) => !keys.includes(k)) };
    const to = plots.embeddingsGone(keys, main, tabKeys);
    toasts.push('success', EMB_TEXT.toast(a.embeddings.map((e) => e.name)) + (to ? EMB_TEXT.switched(to) : ''));
    return true;
  }

  /** a dataset switch: panels and the confirm close */
  reset() {
    this.panels = { obs: fresh(), var: fresh() };
    this.lists = { obs: null, var: null };
    this.ask = null;
    this.makeAsk = null;
    this.hintOpen = 0;
    steps.attached = { id: steps.attached.id, columns: [] };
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
