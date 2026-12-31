// The Column editor (HANDOFF "Column editor", Secondary.dc.html / LayoutB.dc.html colOp, colApply): what the Columns panel
// of Cells and Genes shows and sends to sclab. Pure: the state is in columns.svelte.ts. The edits are sclab's basic steps
// drop_columns, add_column and set_categories (scLab Dev, agreed 2026-12-07), run with step.run like filter_rows; each is
// one History entry. This file holds every name and param of that API in one place (the seam: STEP_*, the *Params
// builders and `columnEntryText`).
import type { ColDtype, HistoryEntry } from '../backend/protocol';

export type Axis = 'obs' | 'var';

// ---------------------------------------------------------------- the API (sclab's step names and params)

export const STEP_DROP = 'drop_columns';
/** sclab dev123's recorded drop of obsm keys (the Columns panel's Embeddings, UMAP's Kept copies). */
export const STEP_DROP_EMBEDDINGS = 'drop_embeddings';
export const STEP_ADD = 'add_column';
export const STEP_SET = 'set_categories';
export const STEP_MAKE = 'to_categorical';
export const COLUMN_STEP_NAMES: readonly string[] = [STEP_DROP, STEP_ADD, STEP_SET, STEP_MAKE];
export type ColumnStepName = typeof STEP_DROP | typeof STEP_ADD | typeof STEP_SET | typeof STEP_MAKE;

export const isColumnStep = (step: string) => COLUMN_STEP_NAMES.includes(step);

/** drop_embeddings(keys) */
export const dropEmbeddingParams = (keys: string[]) => ({ keys });

// ---------------------------------------------------------------- Embeddings (the Columns panel of Cells; HANDOFF "Drop embeddings")

const embeddingCount = (m: number) => `${m}${NB}${m === 1 ? 'embedding' : 'embeddings'}`;

export const EMB_TEXT = {
  section: 'Embeddings',
  none: 'No embeddings yet',
  writtenBy: (step: string) => `Written by ${step}`,
  /** the panel's one Drop button, both kinds counted */
  button: (cols: number, embs: number) => {
    const columns = `${cols}${NB}${cols === 1 ? 'column' : 'columns'}`;
    return !cols && !embs ? 'Drop' : !embs ? `Drop ${columns}` : !cols ? `Drop ${embeddingCount(embs)}` : `Drop ${columns} · ${embeddingCount(embs)}`;
  },
  title: (cols: number, embs: number) => (cols ? `Drop ${cols}${NB}${cols === 1 ? 'column' : 'columns'} and ${embeddingCount(embs)}?` : `Drop ${embeddingCount(embs)}?`),
  onPlot: 'shown in the plot',
  filter: 'selection filter',
  output: (step: string) => `${step} output`,
  /** the amber line: the steps built on it */
  builtOn: (steps: string[]) =>
    steps.length > 1
      ? `${steps.slice(0, -1).join(', ')} and ${steps.at(-1)} were built on it · they stay as they are`
      : `${steps[0]} was built on it · it stays as it is`,
  toast: (names: string[]) => `Dropped ${names.length === 1 ? names[0] : `${names.length}${NB}embeddings`}`,
  switched: (name: string) => ` · plot now shows ${name}`,
  step: 'Drop embeddings',
};

/** drop_columns(axis, columns) */
export const dropParams = (axis: Axis, columns: string[]) => ({ axis, columns });

/** to_categorical(axis, column) (sclab 0.5.0.dev86): a number column becomes an unordered categorical, values as text in numeric order */
export const makeParams = (axis: Axis, column: string) => ({ axis, column });

/** set_categories(axis, column, categories, ordered, rename): `categories` the final order, `rename` old → new (only
 *  when something is renamed) */
export function setParams(axis: Axis, column: string, rows: CatRow[], ordered: boolean): Record<string, unknown> {
  const rename: Record<string, string> = {};
  for (const r of rows) if (r.from !== null && r.from !== r.name) rename[r.from] = r.name;
  return { axis, column, categories: rows.map((r) => r.name), ordered, ...(Object.keys(rename).length ? { rename } : {}) };
}

/** add_column(axis, column, dtype, value=None, categories=None, ordered=False): categories and ordered for "category"
 *  only (a categorical is one History entry); value null leaves every row missing */
export function addParams(axis: Axis, f: AddForm): Record<string, unknown> {
  const p: Record<string, unknown> = { axis, column: f.name.trim(), dtype: f.dt, value: addValue(f) };
  if (f.dt === 'category') {
    if (f.cats.length) p.categories = f.cats.map((c) => c.name);
    if (f.ordered) p.ordered = true;
  }
  return p;
}

// ---------------------------------------------------------------- words

/** dtype tags (the panel's, History's) */
export const DT_TAG: Record<ColDtype, string> = { category: 'categorical', bool: 'boolean', int: 'integer', float: 'float', string: 'text' };
export const DT_OPTS: [ColDtype, string][] = [
  ['category', 'Categorical'],
  ['bool', 'Boolean'],
  ['int', 'Integer'],
  ['float', 'Float'],
  ['string', 'Text'],
];
/** An ordered categorical's tag reads "ordered". */
export const dtTag = (dt: ColDtype, ordered: boolean) => (dt === 'category' && ordered ? 'ordered' : DT_TAG[dt]);

export const BATCH_TIP = 'Batch key · clear it first';
export const NEED_SCLAB = 'Not in this sclab version';
export const LOAD_FIRST = 'Load into memory first';
export const NAME_REQUIRED = 'Name required';
export const NAME_EXISTS = 'Name already exists';
export const CAT_EXISTS = 'Category exists';
export const NOT_INT = 'Not an integer';
export const NOT_NUMBER = 'Not a number';
export const COLORS_PLOT = 'Colors the plot · legend follows this order';
export const HVG_USE = 'PCA on HVGs fails until Preprocess runs again';

const fmtInt = (n: number) => n.toLocaleString('en-US');
const NB = ' ';

/** "1,240 cells" / "1 gene" with a no-break space */
export function unitText(axis: Axis, n: number): string {
  const word = axis === 'obs' ? (n === 1 ? 'cell' : 'cells') : n === 1 ? 'gene' : 'genes';
  return `${fmtInt(n)}${NB}${word}`;
}

/** "Cluster output · rerunning Cluster replaces it" */
export const writtenWarning = (by: string) => `${by} output · rerunning ${by} replaces it`;

/** the lock text while a job runs: "Locked while UMAP runs." */
export const lockedWhile = (what: string) => `Locked while ${what || 'a job'} runs`;

export const droppedToast = (names: string[]) => `Dropped ${names.length === 1 ? names[0] : `${names.length}${NB}columns`}`;
export const addedToast = (name: string) => `Added ${name}`;
export const updatedToast = (name: string) => `Updated ${name} categories`;

// Make categorical (docs/contracts/make-categorical.md)
export const MAKE_LABEL = 'Make categorical';
/** the action's tooltips when it is off */
export const MAKE_BUSY = 'Unavailable while a step runs';
export const MAKE_VIEW_ONLY = 'Not available in view only';
/** the small tag beside a number column's type that holds whole numbers, few values */
export const LOOKS_TAG = 'looks like categories';
/** more distinct values than this: the confirm asks first */
export const MAKE_CONFIRM_ABOVE = 200;
/** "cluster is now categorical · 12 categories" */
export const madeToast = (name: string, n: number) => `${name} is now categorical · ${n}${NB}${n === 1 ? 'category' : 'categories'}`;
/** the confirm: "cluster has 1,204 distinct values · make it categorical anyway?" */
export const makeAsk = (name: string, n: number) => `${name} has ${fmtInt(n)} distinct values · make it categorical anyway?`;
/** the hint line after Attach Metadata (the action is its inline link) */
export const hintLine = (name: string) => `${name} looks like categories`;
/** "+2 more" */
export const hintMore = (n: number) => `+${n} more`;
export const HINT_DISMISS = 'Dismiss';
/** the hint shows this many lines before "+n more" */
export const HINT_LINES = 3;

export function dropTitle(names: string[]): string {
  return names.length === 1 ? `Drop ${names[0]}?` : `Drop ${names.length}${NB}columns?`;
}

// ---------------------------------------------------------------- the category editor

/** A row of the category editor: `from` is the category it was (null: new), `id` a stable key for the list. */
export interface CatRow {
  id: number;
  name: string;
  from: string | null;
}

/** A new row named like a category that no row keeps keeps that category (it is not removed and made again). */
export function resolveRows(rows: CatRow[], prev: string[]): CatRow[] {
  const kept = new Set(rows.map((r) => r.from).filter((x): x is string => x !== null));
  const seen = new Set<string>();
  return rows.map((r) => {
    if (r.from !== null || !prev.includes(r.name) || kept.has(r.name) || seen.has(r.name)) return r;
    seen.add(r.name);
    return { ...r, from: r.name };
  });
}

/** Each row's error: "Name required" (blank) or "Category exists" (a name another row above has). */
export function catErrors(rows: CatRow[]): string[] {
  const seen = new Set<string>();
  return rows.map((r) => {
    const err = !r.name.trim() ? NAME_REQUIRED : seen.has(r.name) ? CAT_EXISTS : '';
    seen.add(r.name);
    return err;
  });
}

/** "Removed 11 · 534 cells become empty": the categories no row keeps and the cells they hold; '' when none. */
export function goneText(axis: Axis, rows: CatRow[], prev: { name: string; n: number }[]): string {
  const kept = new Set(rows.map((r) => r.from).filter((x): x is string => x !== null));
  const gone = prev.filter((p) => !kept.has(p.name));
  if (!gone.length) return '';
  const cells = gone.reduce((a, p) => a + p.n, 0);
  const head = gone.length === 1 ? `Removed ${gone[0].name}` : `Removed ${gone.length}${NB}categories`;
  return `${head} · ${cells ? `${unitText(axis, cells)} become empty` : `no ${axis === 'obs' ? 'cells' : 'genes'} affected`}`;
}

/** The editor differs from the column: another order, names, categories or Ordered. */
export function editChanged(rows: CatRow[], ordered: boolean, prev: string[], prevOrdered: boolean): boolean {
  return ordered !== prevOrdered || JSON.stringify(rows.map((r) => [r.name, r.from])) !== JSON.stringify(prev.map((n) => [n, n]));
}

export function moveRow<T>(rows: T[], from: number, to: number): T[] {
  if (to < 0 || to >= rows.length || from === to || from < 0 || from >= rows.length) return rows;
  const a = rows.slice();
  a.splice(to, 0, a.splice(from, 1)[0]);
  return a;
}

// ---------------------------------------------------------------- the Add column form

export interface AddForm {
  name: string;
  /** the name field was left: "Name required" shows */
  touched: boolean;
  dt: ColDtype;
  /** the initial value as typed or chosen ('' = Empty) */
  init: string;
  cats: CatRow[];
  ordered: boolean;
  /** Add was pressed: the missing name shows */
  tried: boolean;
}

export const freshAdd = (): AddForm => ({ name: '', touched: false, dt: 'category', init: '', cats: [], ordered: false, tried: false });

export interface AddCheck {
  nameErr: string;
  initErr: string;
  catErrs: string[];
  /** options of the initial value when it is a list (Categorical: Empty and the categories; Boolean: Empty, False, True) */
  initOpts: { v: string; label: string }[] | null;
  /** the form can be applied */
  ok: boolean;
}

/** Check the form against the existing columns. Pure. */
export function checkAdd(f: AddForm, existing: string[]): AddCheck {
  const nm = f.name.trim();
  let nameErr = '';
  if (!nm && (f.touched || f.tried)) nameErr = NAME_REQUIRED;
  else if (nm && existing.includes(nm)) nameErr = NAME_EXISTS;
  let initOpts: AddCheck['initOpts'] = null;
  if (f.dt === 'category') initOpts = [{ v: '', label: 'Empty (NaN)' }, ...f.cats.filter((c) => c.name.trim()).map((c) => ({ v: c.name, label: c.name }))];
  else if (f.dt === 'bool') initOpts = [{ v: '', label: 'Empty (<NA>)' }, { v: 'False', label: 'False' }, { v: 'True', label: 'True' }];
  const iv = f.init.trim();
  let initErr = '';
  if (iv && f.dt === 'int' && !/^-?\d+$/.test(iv)) initErr = NOT_INT;
  if (iv && f.dt === 'float' && !Number.isFinite(Number(iv))) initErr = NOT_NUMBER;
  const catErrs = f.dt === 'category' ? catErrors(f.cats) : [];
  return { nameErr, initErr, catErrs, initOpts, ok: !!nm && !nameErr && !initErr && !catErrs.some(Boolean) };
}

/** The value sent: null for Empty, else typed as the dtype (True / False as booleans, numbers as numbers). */
export function addValue(f: AddForm): string | number | boolean | null {
  const iv = f.dt === 'category' || f.dt === 'bool' ? f.init : f.init.trim();
  if (iv === '') return null;
  if (f.dt === 'bool') return iv === 'True';
  if (f.dt === 'int' || f.dt === 'float') return Number(iv);
  return iv;
}

// ---------------------------------------------------------------- History rows

const catCount = (n: number) => `${n}${NB}${n === 1 ? 'category' : 'categories'}`;
/** A list the History copy in a saved h5ad summarized (sclab: lists over 50 items become {"__summary__": "list", "len",
 *  "sha256"}): shown by its length, not replayable. */
const summaryLen = (v: unknown): number | null => (v && typeof v === 'object' && (v as Record<string, unknown>).__summary__ === 'list' ? Number((v as Record<string, unknown>).len) : null);
/** how many items a recorded list has (null: not a list) */
const listCount = (v: unknown): number | null => (Array.isArray(v) ? v.length : summaryLen(v));
const litText = (v: unknown) => (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v));
/** how many names a History row shows, and their length together */
const NAMES_MAX = 5;
const NAMES_CHARS = 60;
/** "T, B, NK" in the recorded order, a long list cut: "T, B +12" (the first name shows whatever its length) */
export function categoryNames(names: readonly unknown[]): string {
  const shown: string[] = [];
  for (const v of names.slice(0, NAMES_MAX)) {
    const next = [...shown, litText(v)];
    if (shown.length && next.join(', ').length > NAMES_CHARS) break;
    shown.push(litText(v));
  }
  const rest = names.length - shown.length;
  return `${shown.join(', ')}${rest ? ` +${rest}` : ''}`;
}

/** The params text of a column step's History row (the mock's): "obs · tmp_flag, leiden" (drop), "obs · celltype ·
 *  categorical · T, B, NK · ordered · value=T" (add; "obs · score · boolean · empty"), "obs · leiden · 12
 *  categories · 2 renamed · ordered" (set: from the recorded params, which hold the result, not what changed),
 *  "cluster · 12 categories" (Make categorical, the label "Make categorical" before it; var: "var · n_hits · ..."; the
 *  count is not in the params: `made`, what the column has now, else left out). null for other steps. */
export function columnEntryText(step: string, p: Record<string, unknown> | null | undefined, made?: number | null): string | null {
  if (!p || !isColumnStep(step)) return null;
  const axis = String(p.axis ?? 'obs');
  if (step === STEP_MAKE) return [...(axis === 'obs' ? [] : [axis]), String(p.column), ...(made == null ? [] : [catCount(made)])].join(' · ');
  if (step === STEP_DROP) return [axis, Array.isArray(p.columns) ? p.columns.join(', ') : summaryLen(p.columns) !== null ? `${summaryLen(p.columns)}${NB}columns` : ''].join(' · ');
  const noValue = p.value === null || p.value === undefined;
  if (step === STEP_ADD) {
    const dt = String(p.dtype ?? '') as ColDtype;
    const parts = [axis, String(p.column), DT_TAG[dt] ?? String(p.dtype)];
    if (dt === 'category') {
      // the recorded names in order; without them (none given, or summarized in a saved h5ad) how many there are
      const names = Array.isArray(p.categories) && p.categories.length ? p.categories : null;
      parts.push(names ? categoryNames(names) : catCount(listCount(p.categories) ?? (noValue ? 0 : 1)));
      if (p.ordered) parts.push('ordered');
      if (!noValue) parts.push(`value=${litText(p.value)}`);
    } else parts.push(noValue ? 'empty' : `value=${litText(p.value)}`);
    return parts.join(' · ');
  }
  const parts = [axis, String(p.column)];
  const nCats = listCount(p.categories);
  if (nCats !== null) parts.push(catCount(nCats));
  const renamed = p.rename && typeof p.rename === 'object' ? Object.keys(p.rename).length : 0;
  if (renamed) parts.push(`${renamed} renamed`);
  if (p.ordered) parts.push('ordered');
  return parts.join(' · ');
}

// ---------------------------------------------------------------- where a column comes from and where it is used

/** The step that last wrote `<axis>:<column>`, by what the steps declare they write (views WRITES; a step that writes
 *  "everything" is not named). `writes` lists the keys of a history entry, `label` names its step. A column the column
 *  steps made or edited last is the user's own: no step is named. */
export function writtenBy(history: readonly HistoryEntry[], axis: Axis | 'obsm', column: string, writes: (h: HistoryEntry) => string[], label: (h: HistoryEntry) => string): string | null {
  const want = `${axis}:${column}`;
  let by: string | null = null;
  for (const h of history) {
    if (h.status && h.status !== 'success') continue;
    for (const w of writes(h)) {
      const hit = w === want || (w.endsWith('*') && w.length > axis.length + 2 && want.startsWith(w.slice(0, -1)));
      if (hit) by = isColumnStep(h.step) || h.step === STEP_DROP_EMBEDDINGS ? null : label(h);
    }
  }
  return by;
}

/** A column dropped by drop_columns, set by set_categories or made by add_column, as the keys a view reads (views
 *  WRITES: a pinned view colored by it is "changed since pin"). */
export function columnWrites(step: string, p: Record<string, unknown> | null | undefined): string[] {
  if (!p || !isColumnStep(step)) return [];
  const axis = String(p.axis ?? 'obs');
  const names = step === STEP_DROP ? (Array.isArray(p.columns) ? p.columns : []) : [p.column]; // a summarized list names nothing
  return names.filter((n): n is string => typeof n === 'string').map((n) => `${axis}:${n}`);
}
