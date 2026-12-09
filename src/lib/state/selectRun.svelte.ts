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
import { keptToast, ranMarks } from './ranmarks';
import { runtime, toErrorInfo } from './runtime.svelte';
import { selection } from './selection.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

export type KeepKind = 'keep' | 'drop';

/** Disabled reasons (tooltips) */
export const LOAD_FIRST_TIP = 'Load into memory first';
export const SELECT_FIRST = 'Select cells first';
export const ALL_SELECTED = 'All cells selected';
export const LOADING_TIP = 'Loading values…';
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
  if (isNew && name && kinds.has(name)) {
    err = KEY_EXISTS;
    errOn = 'key';
  } else if (kind === 'bool' && f.label !== '' && !/^(true|false)$/i.test(f.label)) {
    err = boolLabelError(name);
    errOn = 'label';
  }
  const hint = name && f.label === '' && !err ? 'Empty label clears to missing' : '';
  return { name, isNew, kind, err, errOn, hint, canApply: !!name && !err && canRun };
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

  /** filter_rows / apply_label params of the selection: the filters and shape as code, or a stored mask's id. */
  async paramsOf(sel: Selection): Promise<Record<string, unknown>> {
    const p = toFilterParams(sel);
    if ('mask' in p) {
      const { id } = await runtime.backend.call('selection.store', { indices: maskIndices(p.mask) });
      return { mask: id };
    }
    const out: Record<string, unknown> = {};
    if (Object.keys(p.filters).length) out.filters = p.filters;
    if (p.shape) out.shape = p.shape;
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
    this.label = this.label ? null : { key: '', newKey: '', label: '', menu: false };
  }

  setLabel(p: Partial<LabelForm>) {
    if (!this.label) return;
    this.label = { ...this.label, ...p };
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

  /** Apply: the job "Label"; the selection and the cell count stay. */
  async applyLabel(): Promise<boolean> {
    const f = this.label;
    const chk = this.check;
    const sel = selection.current;
    if (!f || !chk || !chk.canApply || !sel) return false;
    let params: Record<string, unknown>;
    let n: number;
    try {
      params = await this.paramsOf(sel);
      const c = await runtime.backend.call('selection.count', params as never);
      if (!c.selected) {
        toasts.push('error', `Can't label cells · ${c.reason ?? 'No cells left'}`);
        return false;
      }
      n = c.selected;
    } catch (e) {
      toasts.push('error', `Can't label cells · ${toErrorInfo(e).message.split('\n')[0]}`);
      return false;
    }
    const value = labelValue(chk.kind, f.label);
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
});
