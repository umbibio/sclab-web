// Results viewers (sclab dev76 `Session.result_views`; docs/contracts/sclab-dev76-ui.md §3): how a step's results are
// shown, sclab's or a plugin's: a table, a plotly figure, markdown, or a group of them. Each History entry with views is a
// Results entry, listed by label with the plugin muted. The list reloads with the results (results.reload: after a
// dataset open, a run, a restore). Tables come with at most MAX_ROWS rows; "Download all" fetches the full table as
// CSV (`results.table`), a complete one downloads what it has ("Download CSV").
import type { ResultView, ResultViewEntry } from '../backend';
import { csvSafe } from '../csvSafe';
import { saveText } from '../download';
import { fmtCount } from '../nb';
import { log } from './log.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

/** Rows of a table the list carries (results.views max_rows) */
export const MAX_ROWS = 1000;

export type TableView = Extract<ResultView, { type: 'table' }>;

/** The strings (spec 2026-12-16; "invented" where the spec gave none). */
export const VIEWS_TEXT = {
  /** "1,000 of 24,512 rows" (cut off), else "24,512 rows" */
  rows: (v: TableView) => (v.rows.length < v.total_rows ? `${v.rows.length.toLocaleString('en-US')} of ${fmtCount(v.total_rows, 'row')}` : fmtCount(v.total_rows, 'row')),
  downloadAll: 'Download all',
  downloadCsv: 'Download CSV',
  viewResults: 'View results',
  historyLink: 'Results',
  cantDownload: (why: string) => `Can't download the table · ${why}`, // invented
};

/** A view's place in its entry: the indexes into its groups ([]: the view itself). */
export type ViewPath = number[];

/** A Results entry: a History entry's views, in the order sclab lists them. */
export interface ResultsEntry {
  /** the History entry's index */
  entry: number;
  views: ResultViewEntry[];
}

/** A view as sections (spec: a group's children stack as sections with headings, in order; a nested group gets smaller
 *  headings; deeper than 2 levels is flattened): leaves (`view`) and the headings of nested groups (`view` null), each
 *  with its heading level and path. A group at level 2 or deeper adds its title as a level-2 heading and its children at
 *  level 2. A view that isn't a group is one section. */
export interface Section {
  title: string | null;
  level: 1 | 2;
  /** null: a nested group's heading */
  view: Exclude<ResultView, { type: 'group' }> | null;
  path: ViewPath;
}
export function sections(view: ResultView): Section[] {
  const titleOf = (v: ResultView) => ('title' in v ? v.title : null);
  if (view.type !== 'group') return [{ title: titleOf(view), level: 1, view, path: [] }];
  const out: Section[] = [];
  const walk = (views: ResultView[], path: ViewPath, level: 1 | 2) =>
    views.forEach((v, i) => {
      const at = [...path, i];
      if (v.type === 'group') {
        if (v.title) out.push({ title: v.title, level, view: null, path: at });
        walk(v.views, at, 2);
      } else out.push({ title: titleOf(v), level, view: v, path: at });
    });
  walk(view.views, [], 1);
  return out;
}

/** The view at `path` in `view`, or null. */
export function viewAt(view: ResultView, path: ViewPath): ResultView | null {
  let v: ResultView | undefined = view;
  for (const i of path) v = v?.type === 'group' ? v.views[i] : undefined;
  return v ?? null;
}

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(csvSafe(v));
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** A table's rows as CSV (header first). */
export const tableCsv = (v: TableView) => [v.columns, ...v.rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';

/** The file name a table downloads as: its download name (or title), with .csv. */
export const csvName = (v: TableView, label = 'table') => {
  const n = (v.download_name || v.title || label).replace(/[\\/]/g, '_');
  return /\.csv$/i.test(n) ? n : `${n}.csv`;
};

class ResultViews {
  /** every view, in History order */
  list = $state.raw<ResultViewEntry[]>([]);
  /** bumped on every reload */
  gen = $state(0);
  /** the key (`viewKey`) of a table whose full download runs, '' when none */
  downloading = $state('');
  /** the Results tab shows this History entry's views (null: a result of results.list, or the newest entry) */
  sel = $state<number | null>(null);
  private seq = 0;

  /** The Results entries: one per History entry with views, in History order. */
  get entries(): ResultsEntry[] {
    const by = new Map<number, ResultViewEntry[]>();
    for (const v of this.list) by.set(v.entry_index, [...(by.get(v.entry_index) ?? []), v]);
    return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([entry, views]) => ({ entry, views }));
  }

  /** The views of History entry `i` ([] without). */
  forEntry(i: number): ResultViewEntry[] {
    return this.list.filter((v) => v.entry_index === i);
  }

  /** History entry `i` has views (its row's "Results" link, the step's "View results"). */
  has(i: number): boolean {
    return this.list.some((v) => v.entry_index === i);
  }

  /** Show History entry `i`'s views in the Results tab (its row's "Results" link, the step's "View results"). */
  pick(i: number) {
    if (this.has(i)) this.sel = i;
  }

  /** Fetch the views. Never throws: a failed call is in the log, the list stays as it was ([] before sclab dev76). */
  async reload() {
    const n = ++this.seq;
    try {
      const list = await runtime.backend.call('results.views', { max_rows: MAX_ROWS });
      if (n !== this.seq) return;
      this.list = list;
      this.gen++;
    } catch {
      // logged; the list stays
    }
  }

  /** Forget the views (the dataset closed). */
  clear() {
    this.seq++;
    this.list = [];
    this.sel = null;
    this.gen++;
  }

  viewKey(e: ResultViewEntry, path: ViewPath = []) {
    return `${e.result}\u0000${e.viewer}\u0000${path.join('.')}`;
  }

  /** The table at `path` of `e` cut off (more rows than it carries): "Download all", else "Download CSV". */
  cut(e: ResultViewEntry, path: ViewPath = []): boolean {
    const v = viewAt(e.view, path);
    return v?.type === 'table' && v.rows.length < v.total_rows;
  }

  /** "Download all" / "Download CSV": the table at `path` of `e` as CSV, under its download name. A cut-off table is
   *  fetched in full (results.table); a complete one is saved as it is. False when it failed (a toast says why). */
  async download(e: ResultViewEntry, path: ViewPath = []): Promise<boolean> {
    const v = viewAt(e.view, path);
    if (v?.type !== 'table') return false;
    if (!this.cut(e, path)) {
      saveText(csvName(v, e.label), tableCsv(v), 'text/csv');
      return true;
    }
    const key = this.viewKey(e, path);
    this.downloading = key;
    try {
      const r = await runtime.backend.call('results.table', { result: e.result, viewer: e.viewer, path, format: 'csv' });
      if (!('text' in r)) return false;
      saveText(r.filename, r.text, 'text/csv');
      log.event(`Downloaded ${r.filename} · ${fmtCount(r.rows, 'row')}`);
      return true;
    } catch (err) {
      toasts.push('error', VIEWS_TEXT.cantDownload(toErrorInfo(err).message.split('\n')[0]));
      return false;
    } finally {
      if (this.downloading === key) this.downloading = '';
    }
  }
}

export const resultViews = new ResultViews();
