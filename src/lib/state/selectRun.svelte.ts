// What the Select tab does with the selection (HANDOFF "Selection UI"): Keep selected / Drop selected (sclab
// filter_rows, after a confirm dialog with sclab's dry run: "Keep 2,340 cells?" · "Removes 9,494 cells · recorded in
// History") and Label… (sclab apply_label, an inline panel: an existing categorical or boolean key or a new one, and the
// label). Each runs as a job (steps.runBasic: History, results, the dataset summary and the top bar follow); the Select
// tab is locked meanwhile. A selection that can't be recorded as code is stored first (selection.store) and passed by id.
import { fmtCount } from '../nb';
import { untrack } from 'svelte';
import { maskIndices, toFilterParams, fullText, type Selection } from '../plot/select';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { plotData } from './plotData.svelte';
import { hostLock } from './kernelLock.svelte';
import { addCat, CAT_TEXT, checkCats, firstCats, type LabelCat } from './labelCats';
import { QUEUE_TEXT } from './queueModel';
import { keptToast, ranMarks } from './ranmarks';
import { runtime, toErrorInfo } from './runtime.svelte';
import { sameChoice, selection, type SelModel } from './selection.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

export type KeepKind = 'keep' | 'drop';

/** Disabled reasons (tooltips) */
export const LOAD_FIRST_TIP = 'Load into memory first';
export const SELECT_FIRST = 'Select cells first';
export const ALL_SELECTED = 'All cells selected';
export const LOADING_TIP = 'Loading values…';
/** Invert off with every cell selected (no cell selected: SELECT_FIRST) */
export const EVERY_SELECTED = 'Every cell is selected';
/** the Label panel's errors */
export const KEY_EXISTS = 'Key already exists · choose it from the list';
export const boolLabelError = (key: string) => `'${key}' is boolean · label must be True, False or empty`;
export const NEW_KEY = '__new';

/** The confirm dialog: sclab's dry run of the selection. */
export interface KeepAsk {
  kind: KeepKind;
  /** cells selected, and cells left after it runs */
  selected: number;
  kept: number;
  total: number;
  /** filter_rows params without `n` and `drop` (a mask already stored) */
  params: Record<string, unknown>;
  /** the selection in words, for History-like texts */
  text: string;
  /** the dialog's line (Drop doublets: "Called doublet by any of scrublet · recorded in History") instead of the default */
  line?: string;
  /** the job's title instead of "Keep selected" / "Drop selected" ("Drop doublets") */
  job?: string;
}

/** The Label panel's fields. `key`: an obs column, NEW_KEY ("New key…") or '' (none chosen). */
export interface LabelForm {
  key: string;
  newKey: string;
  label: string;
  /** the existing labels list is open */
  menu: boolean;
  /** "New category…" was chosen in that list */
  newCat?: boolean;
  /** a new key's category rows, the rows Other cells and Apply to selection show (null: the default), Apply pressed */
  rows?: LabelCat[];
  other?: number | null;
  applyTo?: number | null;
  tried?: boolean;
  /** the new key being written: its column exists halfway through */
  adding?: string;
}

/** The Label panel checked: the key's name, its column (null: new), the error and where it shows. */
export interface LabelCheck {
  name: string;
  isNew: boolean;
  kind: 'categorical' | 'bool' | null;
  err: string;
  errOn: '' | 'key' | 'label';
  /** muted hint under the label: an empty label clears to missing */
  hint: string;
  canApply: boolean;
}

/** The label as sclab takes it: a boolean column's "True" / "False" as booleans, '' (clear) as is. */
export function labelValue(kind: LabelCheck['kind'], label: string): string | boolean {
  if (kind === 'bool' && /^(true|false)$/i.test(label)) return /^true$/i.test(label);
  return label;
}

/** Check the Label form against the obs columns (`kinds`: name → kind). Pure. */
export function checkLabel(f: LabelForm, kinds: Map<string, string>, canRun: boolean): LabelCheck {
  const isNew = f.key === NEW_KEY;
  const name = isNew ? f.newKey.trim() : f.key;
  const k = isNew ? undefined : kinds.get(name);
  const kind = k === 'bool' ? 'bool' : k === 'categorical' ? 'categorical' : null;
  let err = '';
  let errOn: LabelCheck['errOn'] = '';
  if (isNew && name && name !== f.adding && kinds.has(name)) {
    err = KEY_EXISTS;
    errOn = 'key';
  } else if (kind === 'bool' && f.label !== '' && !/^(true|false)$/i.test(f.label)) {
    err = boolLabelError(name);
    errOn = 'label';
  }
  // "New category…" waits for its name: only the field left empty by hand clears to missing
  const unnamed = !isNew && !!f.newCat && !f.label.trim();
  const hint = !isNew && name && !err ? (unnamed ? CAT_TEXT.nameNew : f.label === '' ? 'Empty label clears to missing' : '') : '';
  const named = isNew ? (f.rows ?? []).some((r) => r.name.trim()) : !unnamed;
  return { name, isNew, kind, err, errOn, hint, canApply: !!name && !err && named && canRun };
}

class SelectRun {
  /** the Keep / Drop confirm dialog (null: closed) */
  ask = $state.raw<KeepAsk | null>(null);
  /** the dry run before the dialog is in flight */
  asking = $state<KeepKind | ''>('');
  /** the Label panel (null: closed) */
  label = $state<LabelForm | null>(null);
  /** the existing labels of the Label panel's key */
  private labelCats = $state.raw<{ id: number; key: string; cats: string[] } | null>(null);

  /** Why an action can't run ('' = it can): view only or not loaded, nothing selected, everything selected (Keep and
   *  Drop only). */
  reason(kind: KeepKind | 'label'): string {
    const lock = hostLock();
    if (lock) return lock;
    if (ui.viewOnly || dataset.lazy) return LOAD_FIRST_TIP;
    if (selection.pending) return LOADING_TIP;
    const sel = selection.current;
    if (!sel || !sel.count) return SELECT_FIRST;
    if (kind !== 'label' && sel.count >= sel.total) return ALL_SELECTED;
    return '';
  }

  /** The action button is enabled. */
  can(kind: KeepKind | 'label'): boolean {
    return !this.reason(kind) && steps.canRunBasic && !this.asking && !selection.pending;
  }

  /** filter_rows / apply_label params of the selection: the filters, shape and "not" as code, or a stored mask's id. */
  async paramsOf(sel: Selection): Promise<Record<string, unknown>> {
    const p = toFilterParams(sel);
    if ('mask' in p) {
      const { id } = await runtime.backend.call('selection.store', { indices: maskIndices(p.mask) });
      return { mask: id };
    }
    const out: Record<string, unknown> = {};
    if (Object.keys(p.filters).length) out.filters = p.filters;
    if (p.shape) out.shape = p.shape;
    if (p.not) out.not = p.not;
    return out;
  }

  /** Keep selected / Drop selected: sclab's dry run, then the confirm dialog (a refusal toasts instead). */
  async openAsk(kind: KeepKind) {
    const sel = selection.current;
    if (!sel || !this.can(kind)) return;
    await this.openAskFor(kind, () => this.paramsOf(sel), sel.total, fullText(sel));
  }

  /** The same for cells another button names (Drop doublets): `params` are filter_rows' (filters, shape or mask), `total` the
   *  cells now, `extra` the dialog's line and the job's title. The caller checked that it can run. */
  async openAskFor(kind: KeepKind, params: () => Promise<Record<string, unknown>> | Record<string, unknown>, total: number, text: string, extra: Pick<KeepAsk, 'line' | 'job'> = {}) {
    if (this.asking || !steps.canRunBasic) return;
    this.asking = kind;
    try {
      const p = await params();
      const c = await runtime.backend.call('selection.count', { ...p, drop: kind === 'drop' } as never);
      if (c.reason) {
        toasts.push('error', `Can't ${kind} cells · ${c.reason}`);
        return;
      }
      this.ask = { kind, selected: c.selected, kept: c.kept, total, params: p, text, ...extra };
    } catch (e) {
      toasts.push('error', `Can't ${kind} cells · ${toErrorInfo(e).message.split('\n')[0]}`);
    } finally {
      this.asking = '';
    }
  }

  closeAsk() {
    this.ask = null;
  }

  /** The dialog's title and line. */
  askText(a: KeepAsk): { title: string; line: string } {
    const keep = a.kind === 'keep';
    return {
      title: `${keep ? 'Keep' : 'Drop'} ${fmtCount(a.selected, 'cell')}?`,
      line: a.line ?? (keep ? `Removes ${fmtCount(a.total - a.selected, 'cell')} · recorded in History` : 'Removes them · recorded in History'),
    };
  }

  /** Confirmed: the job "Keep selected" / "Drop selected"; then the toast (with the earlier steps now marked), the new
   *  cell count, no selection. */
  async confirm(): Promise<boolean> {
    const a = this.ask;
    if (!a) return false;
    this.ask = null;
    const drop = a.kind === 'drop';
    const before = dataset.summary?.n_obs ?? a.total;
    const ok = await steps.runBasic('filter_rows', { ...a.params, n: a.selected, ...(drop ? { drop: true } : {}) }, a.job ?? (drop ? 'Drop selected' : 'Keep selected'));
    if (!ok) return false;
    selection.clear();
    this.label = null;
    const s = dataset.summary;
    const marked = s ? ranMarks(s.history, s.n_obs).size : 0;
    toasts.push('success', keptToast(drop, a.selected, marked, before));
    return true;
  }

  // ---------------------------------------------------------------- Label…

  toggleLabel() {
    this.label = this.label ? null : { key: '', newKey: '', label: '', menu: false, ...this.noCats() };
  }

  private noCats(): Partial<LabelForm> {
    return { newCat: false, rows: firstCats(), other: null, applyTo: null, tried: false };
  }

  setLabel(p: Partial<LabelForm>) {
    if (!this.label) return;
    const other = p.key !== undefined && p.key !== this.label.key;
    this.label = { ...this.label, ...(other ? this.noCats() : {}), ...p };
    if (p.key !== undefined) void this.loadCats(p.key);
  }

  /** Keys offered: categorical and boolean obs columns. */
  get keys(): string[] {
    return (dataset.summary?.obs ?? []).filter((o) => o.kind === 'categorical' || o.kind === 'bool').map((o) => o.name);
  }

  /** The Label form checked. */
  get check(): LabelCheck | null {
    const f = this.label;
    if (!f) return null;
    const kinds = new Map((dataset.summary?.obs ?? []).map((o) => [o.name, o.kind as string]));
    return checkLabel(f, kinds, this.can('label'));
  }

  /** The key's existing labels matching what is typed (the combobox list). */
  get labels(): string[] {
    const f = this.label;
    if (!f || !f.key || f.key === NEW_KEY) return [];
    const c = this.labelCats;
    if (!c || c.id !== plotData.dataId() || c.key !== f.key) return [];
    const q = f.label.toLowerCase();
    return c.cats.filter((x) => !q || x.toLowerCase().includes(q));
  }

  private async loadCats(key: string) {
    if (!key || key === NEW_KEY) return;
    const id = plotData.dataId();
    if (!id || steps.busy) return;
    try {
      const d = await plotData.color(id, { column: key });
      if (d.kind === 'categorical') this.labelCats = { id, key, cats: d.categories };
    } catch {
      // no list: free text still works
    }
  }

  // ---------------------------------------------------------------- a new key's categories

  /** The category rows checked (null: the panel is closed). */
  get cats() {
    const f = this.label;
    return f ? checkCats(f.rows ?? [], f.other ?? null, f.applyTo ?? null, !!f.tried) : null;
  }

  /** A new empty row after row `after` (Enter), else at the end; returns its id (0: already 50). */
  addCategory(after?: number): number {
    if (!this.label) return 0;
    const r = addCat(this.label.rows ?? [], after);
    if (r.id) this.label = { ...this.label, rows: r.rows };
    return r.id;
  }

  editCategory(id: number, p: Partial<Pick<LabelCat, 'name' | 'blurred'>>) {
    if (!this.label) return;
    this.label = { ...this.label, rows: (this.label.rows ?? []).map((r) => (r.id === id ? { ...r, ...p } : r)) };
  }

  removeCategory(id: number) {
    if (!this.label) return;
    this.label = { ...this.label, rows: (this.label.rows ?? []).filter((r) => r.id !== id) };
  }

  /** Apply a new key: the column with every category (sclab add_column, the other cells' value in it), then the
   *  selection's label (apply_label). Two History entries, both "Label" jobs. */
  private async applyNew(name: string, sel: Selection): Promise<boolean> {
    const cats = this.cats!;
    if (!cats.ok || !cats.apply) {
      this.setLabel({ tried: true });
      return false;
    }
    const sent = await this.labelParams(sel);
    if (!sent) return false;
    this.setLabel({ adding: name });
    const column = { axis: 'obs', column: name, dtype: 'category', value: cats.other, categories: cats.cats.map((c) => c.name), ordered: false };
    if (!(await steps.runBasic('add_column', column, 'Label'))) {
      this.setLabel({ adding: undefined });
      return false;
    }
    const after = { follows: true, left: `${name} added · label not applied` };
    if (!(await steps.runBasic('apply_label', { column: name, label: cats.apply, ...sent.params, n: sent.n }, 'Label', after))) {
      // the column is there (unless a Stop took it back): Apply again goes to it as an existing key
      const there = dataset.summary?.obs.some((o) => o.name === name);
      this.setLabel(there ? { key: name, label: cats.apply, adding: undefined } : { adding: undefined });
      return false;
    }
    this.label = null;
    toasts.push('success', `Labeled ${fmtCount(sent.n, 'cell')} · ${name} = ${cats.apply}`);
    return true;
  }

  /** apply_label's params of the selection and the cells it takes (a refusal toasts: null). */
  private async labelParams(sel: Selection): Promise<{ params: Record<string, unknown>; n: number } | null> {
    try {
      const params = await this.paramsOf(sel);
      const c = await runtime.backend.call('selection.count', params as never);
      if (!c.selected) {
        toasts.push('error', `Can't label cells · ${c.reason ?? 'No cells left'}`);
        return null;
      }
      return { params, n: c.selected };
    } catch (e) {
      toasts.push('error', `Can't label cells · ${toErrorInfo(e).message.split('\n')[0]}`);
      return null;
    }
  }

  // ---------------------------------------------------------------- Invert

  /** The lock line while a job runs or steps wait ('' none). */
  get lockLine(): string {
    if (steps.queueHold > 0) return QUEUE_TEXT.waitQueue;
    if (!steps.busy) return '';
    const what = steps.job.export ? 'an export' : steps.job.step ? steps.label(steps.job.step) : 'a job';
    return `Locked while ${what} runs`;
  }

  /** Why Invert is off ('' = it isn't). It changes only the selection: view only and the viewer have it too. */
  invertReason(): string {
    if (this.lockLine) return this.lockLine;
    if (selection.pending) return LOADING_TIP;
    const sel = selection.current;
    if (!sel || !sel.count) return SELECT_FIRST;
    return sel.count >= sel.total ? EVERY_SELECTED : '';
  }

  /** the latest Invert's toast, while its Undo still applies: the selection as that Invert left it */
  private undoable: { id: number; after: SelModel } | null = null;

  /** Invert the selection; the toast's Undo puts it back, until the selection is changed again. */
  invert(): boolean {
    if (this.invertReason()) return false;
    const r = selection.invert();
    if (!r) return false;
    this.retireInvert();
    const after = selection.live!;
    const undo = () => {
      if (sameChoice(selection.live, after)) selection.restore(r.before);
    };
    const id = toasts.push('success', `Inverted · ${fmtCount(r.count, 'cell')}`, { label: 'Undo', run: undo });
    this.undoable = { id, after };
    return true;
  }

  /** The selection is now `m`: a change since the latest Invert ends its Undo (it would discard the change). */
  followSelection(m: SelModel | null) {
    if (this.undoable && !sameChoice(m, this.undoable.after)) this.retireInvert();
  }

  private retireInvert() {
    if (this.undoable) toasts.retire(this.undoable.id);
    this.undoable = null;
  }

  /** Apply: the job "Label"; the selection and the cell count stay. */
  async applyLabel(): Promise<boolean> {
    const f = this.label;
    const chk = this.check;
    const sel = selection.current;
    if (!f || !chk || !chk.canApply || !sel) return false;
    if (chk.isNew) return this.applyNew(chk.name, sel);
    const sent = await this.labelParams(sel);
    if (!sent) return false;
    const { params, n } = sent;
    const value = labelValue(chk.kind, f.newCat ? f.label.trim() : f.label);
    const ok = await steps.runBasic('apply_label', { column: chk.name, label: value, ...params, n }, 'Label');
    if (!ok) return false;
    this.label = null;
    const shown = typeof value === 'boolean' ? (value ? 'True' : 'False') : value;
    toasts.push('success', shown === '' ? `Cleared ${chk.name} on ${fmtCount(n, 'cell')}` : `Labeled ${fmtCount(n, 'cell')} · ${chk.name} = ${shown}`);
    return true;
  }

  /** a dataset switch or a new state: the dialog and the panel close */
  reset() {
    this.ask = null;
    this.label = null;
  }
}

export const selectRun = new SelectRun();

// another dataset: the dialog and the Label panel close
$effect.root(() => {
  $effect(() => {
    void datasets.currentId;
    untrack(() => selectRun.reset());
  });
  $effect(() => {
    const m = selection.live;
    untrack(() => selectRun.followSelection(m));
  });
});
