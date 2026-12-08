// Cells and Genes of History & tables (Secondary.dc.html): paged views of adata.obs and adata.var
// (`obs.table`, `var.table`). Per table: sort, search, page and hidden columns, plus the last page fetched, so the tab
// shows it at once (and while a step runs) and fetches again only when the request or the dataset changed. The
// dataset counts as changed whenever `dataset.summary` is replaced: after a step run, a restore or an open.
// Hidden columns are the user's choice for the session: they outlast dataset refreshes and opens (`reset` keeps them);
// a column that no longer exists is dropped from the choice (`prune`, after each load).
import type { FrameTable } from '../backend';
import { baseName, saveText } from '../download';
import { dataset } from './dataset.svelte';
import { PAGE } from './results.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

export type Frame = 'obs' | 'var';

export interface FrameView {
  /** column to sort by (the index included); null = the data's own order */
  sort: string | null;
  desc: boolean;
  /** search text */
  q: string;
  offset: number;
}

const fresh = (): FrameView => ({ sort: null, desc: false, q: '', offset: 0 });

const fmtRows = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'row' : 'rows'}`;

class Tables {
  views = $state<Record<Frame, FrameView>>({ obs: fresh(), var: fresh() });
  /** Columns left out of each table (Columns menu), kept for the session. */
  hidden = $state<Record<Frame, string[]>>({ obs: [], var: [] });
  /** The last page each table fetched and the request it answered. */
  last = $state.raw<Record<Frame, (FrameTable & { tag: string }) | null>>({ obs: null, var: null });
  /** Export in progress, '' when none. */
  exporting = $state<Frame | ''>('');

  private ids = new WeakMap<object, number>();
  private next = 0;

  /** An id per dataset state (`dataset.summary` object); reading it subscribes to it. */
  dataId(): number {
    const s = dataset.summary;
    if (!s) return 0;
    let id = this.ids.get(s);
    if (id === undefined) this.ids.set(s, (id = ++this.next));
    return id;
  }

  /** Every column of the frame after the index, from the dataset summary. */
  allColumns(f: Frame): string[] {
    const s = dataset.summary;
    if (!s) return [];
    return f === 'obs' ? s.obs.map((c) => c.name) : s.var_columns;
  }

  /** The columns to request: null (all) unless some are hidden. */
  shownColumns(f: Frame): string[] | null {
    const h = this.hidden[f];
    if (!h.length) return null;
    return this.allColumns(f).filter((c) => !h.includes(c));
  }

  /** What a page request depends on: the dataset and the view. */
  tag(f: Frame): string {
    const v = this.views[f];
    return JSON.stringify([this.dataId(), v.sort, v.desc, v.q.trim(), v.offset, this.shownColumns(f)]);
  }

  /** One page as the view asks. */
  page(f: Frame, o: { offset?: number; limit?: number } = {}): Promise<FrameTable> {
    const v = this.views[f];
    return runtime.backend.call(f === 'obs' ? 'obs.table' : 'var.table', {
      offset: o.offset ?? v.offset,
      limit: o.limit ?? PAGE,
      sort: v.sort,
      desc: v.desc,
      query: v.q.trim() || null,
      columns: this.shownColumns(f),
    });
  }

  /** Keep a fetched page and the request (`tag`) it answered. The server moves the offset back when the data shrank
   *  under it: the view follows, and the page counts as the answer to that offset. */
  keep(f: Frame, d: FrameTable, tag: string) {
    const v = this.views[f];
    if (d.offset !== v.offset) {
      const t = JSON.parse(tag);
      if (t[4] === v.offset) {
        t[4] = d.offset;
        tag = JSON.stringify(t);
        v.offset = d.offset;
      }
    }
    this.last = { ...this.last, [f]: { ...d, tag } };
  }

  // ---------------------------------------------------------------- view state

  /** Header click: sort by the column, first in its own direction (numbers high to low), then the other way. */
  sortBy(f: Frame, column: string, firstDesc: boolean) {
    const v = this.views[f];
    if (v.sort === column) v.desc = !v.desc;
    else Object.assign(v, { sort: column, desc: firstDesc });
    v.offset = 0;
  }

  setQuery(f: Frame, q: string) {
    const v = this.views[f];
    if (v.q !== q) Object.assign(v, { q, offset: 0 });
  }

  setOffset(f: Frame, offset: number) {
    this.views[f].offset = Math.max(0, offset);
  }

  setHidden(f: Frame, column: string, hide: boolean) {
    const h = this.hidden[f].filter((c) => c !== column);
    this.hidden[f] = hide ? [...h, column] : h;
    const v = this.views[f];
    if (hide && v.sort === column) Object.assign(v, { sort: null, desc: false, offset: 0 });
  }

  showAll(f: Frame) {
    this.hidden[f] = [];
  }

  /** Drop hidden columns the open dataset no longer has (after a step run, restore or open). */
  prune() {
    if (!dataset.summary) return;
    for (const f of ['obs', 'var'] as const) {
      const all = this.allColumns(f);
      const h = this.hidden[f].filter((c) => all.includes(c));
      if (h.length !== this.hidden[f].length) this.hidden[f] = h;
      // a table sorted by a dropped column goes back to the data's order
      const v = this.views[f];
      if (v.sort !== null && v.sort !== (f === 'obs' ? 'cell' : 'gene') && !all.includes(v.sort)) Object.assign(v, { sort: null, desc: false, offset: 0 });
    }
  }

  /** A new dataset: sort, search and page start over; the column choice stays. */
  reset() {
    this.views = { obs: fresh(), var: fresh() };
    this.last = { obs: null, var: null };
    this.exporting = '';
  }

  // ---------------------------------------------------------------- export

  /** Rows the table shows (search included), null until a page came back. */
  shownRows(f: Frame): number | null {
    const l = this.last[f];
    return l ? l.total : null;
  }

  /** Rows of the frame, unsearched. */
  allRows(f: Frame): number {
    const s = dataset.summary;
    return s ? (f === 'obs' ? s.n_obs : s.n_vars) : 0;
  }

  /** Download the table as CSV: its columns and sort, and its search unless `all`. Python writes the text in one
   *  pass (`obs.csv`, `var.csv`). */
  async exportCsv(f: Frame, all = false) {
    if (this.exporting) return;
    this.exporting = f;
    const v = this.views[f];
    try {
      const r = await runtime.backend.call(f === 'obs' ? 'obs.csv' : 'var.csv', {
        sort: v.sort,
        desc: v.desc,
        query: all ? null : v.q.trim() || null,
        columns: this.shownColumns(f),
      });
      saveText(`${baseName(dataset.summary?.name)}.${f}.csv`, r.text, 'text/csv');
      toasts.push('info', `Exported ${f === 'obs' ? 'cells' : 'genes'} · ${fmtRows(r.rows)}`);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Export failed · ${err.type}: ${err.message.split('\n')[0]}`);
    } finally {
      this.exporting = '';
    }
  }
}

export const tables = new Tables();
