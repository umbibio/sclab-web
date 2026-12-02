// Observations and Genes of History & tables (Secondary.dc.html): paged views of adata.obs and adata.var
// (`obs.table`, `var.table`). Per table: sort, search, page and hidden columns, plus the last page fetched, so the tab
// shows it at once (and while a step runs) and fetches again only when the request or the dataset changed. The
// dataset counts as changed whenever `dataset.summary` is replaced: after a step run, a restore or an open.
import type { FrameTable } from '../backend';
import { baseName, saveText } from '../download';
import { dataset } from './dataset.svelte';
import { PAGE } from './results.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

export type Frame = 'obs' | 'var';

/** Rows per request when exporting. */
const EXPORT_PAGE = 5000;

export interface FrameView {
  /** column to sort by (the index included); null = the data's own order */
  sort: string | null;
  desc: boolean;
  /** search text */
  q: string;
  offset: number;
  /** columns left out of the table (Columns menu) */
  hidden: string[];
}

const fresh = (): FrameView => ({ sort: null, desc: false, q: '', offset: 0, hidden: [] });

const csvCell = (v: string | number | null) => {
  if (v === null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

class Tables {
  views = $state<Record<Frame, FrameView>>({ obs: fresh(), var: fresh() });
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
    const v = this.views[f];
    if (!v.hidden.length) return null;
    return this.allColumns(f).filter((c) => !v.hidden.includes(c));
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

  setHidden(f: Frame, column: string, hidden: boolean) {
    const v = this.views[f];
    v.hidden = hidden ? [...v.hidden.filter((c) => c !== column), column] : v.hidden.filter((c) => c !== column);
    if (hidden && v.sort === column) Object.assign(v, { sort: null, desc: false, offset: 0 });
  }

  showAll(f: Frame) {
    this.views[f].hidden = [];
  }

  reset() {
    this.views = { obs: fresh(), var: fresh() };
    this.last = { obs: null, var: null };
    this.exporting = '';
  }

  // ---------------------------------------------------------------- export

  /** Download the table as CSV: every page, the view's columns, search and sort. */
  async exportCsv(f: Frame) {
    if (this.exporting) return;
    this.exporting = f;
    try {
      let columns: string[] = [];
      const rows: (string | number | null)[][] = [];
      for (let offset = 0; ; offset += EXPORT_PAGE) {
        const page = await this.page(f, { offset, limit: EXPORT_PAGE });
        if (page.offset !== offset) break; // past the end
        columns = page.columns.map((c) => c.name);
        rows.push(...page.rows);
        if (!page.rows.length || offset + page.rows.length >= page.total) break;
      }
      const text = [columns.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n';
      saveText(`${baseName(dataset.summary?.name)}.${f}.csv`, text, 'text/csv');
      toasts.push('info', `Exported ${f === 'obs' ? 'observations' : 'genes'} · ${rows.length.toLocaleString('en-US')} ${rows.length === 1 ? 'row' : 'rows'}`);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Export failed · ${err.type}: ${err.message.split('\n')[0]}`);
    } finally {
      this.exporting = '';
    }
  }
}

export const tables = new Tables();
