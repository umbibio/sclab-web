// Cells and Genes of History & tables (Secondary.dc.html): paged views of adata.obs and adata.var
// (`obs.table`, `var.table`). Per table: sort, search, page and hidden columns, plus the last page fetched, so the tab
// shows it at once (and while a step runs) and fetches again only when the request or the dataset changed. The
// dataset counts as changed whenever `dataset.summary` is replaced: after a step run, a restore or an open.
// Hidden columns are the user's choice for the session: they outlast dataset refreshes and opens (`reset` keeps them);
// a column that no longer exists is dropped from the choice (`prune`, after each load).
import type { FrameTable } from '../backend';
import { dataset } from './dataset.svelte';
import { PAGE } from './results.svelte';
import { runtime } from './runtime.svelte';
import { ui } from './ui.svelte';
import type { IdChange } from './geneLabels';

export type Frame = 'obs' | 'var';

export interface FrameView {
  /** column to sort by (the index included); null = the data's own order */
  sort: string | null;
  desc: boolean;
  /** search text */
  q: string;
  offset: number;
  /** Genes only: the gene tag the rows are limited to (the tab's Genes filter); null: all */
  genes: string | null;
  /** Genes only: the gene id status the rows are limited to (the Genes filter's Renamed / Ambiguous / Unknown IDs,
   *  specs gene-aliases.md §3); null: none. One Genes filter: a tag or a status, not both. */
  status: IdChange | null;
}

const fresh = (): FrameView => ({ sort: null, desc: false, q: '', offset: 0, genes: null, status: null });

/** sclab's var column of gene id statuses (Attach gene info with an alias table) */
export const STATUS_COL = 'gene_id_status';

class Tables {
  views = $state<Record<Frame, FrameView>>({ obs: fresh(), var: fresh() });
  /** Columns left out of each table (Columns menu), kept for the session. */
  hidden = $state<Record<Frame, string[]>>({ obs: [], var: [] });
  /** The last page each table fetched and the request it answered. */
  last = $state.raw<Record<Frame, (FrameTable & { tag: string }) | null>>({ obs: null, var: null });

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
    return JSON.stringify([this.dataId(), v.sort, v.desc, v.q.trim(), v.offset, this.shownColumns(f), this.genesTag(f), this.genesStatus(f)]);
  }

  /** The Genes filter in effect: the chosen tag while the dataset has it (with genes), else null (all). */
  genesTag(f: Frame): string | null {
    const g = f === 'var' ? this.views[f].genes : null;
    return g !== null && dataset.summary?.gene_tags?.some((t) => t.column === g && t.n > 0) ? g : null;
  }

  /** The status filter in effect: the chosen status while the dataset has gene_id_status, else null. */
  genesStatus(f: Frame): IdChange | null {
    const st = f === 'var' ? this.views[f].status : null;
    return st !== null && !!dataset.summary?.var_columns.includes(STATUS_COL) ? st : null;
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
      ...(this.genesTag(f) !== null ? { tag: this.genesTag(f) } : {}),
      ...(this.genesStatus(f) !== null ? { status: this.genesStatus(f) } : {}),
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

  setGenes(f: Frame, genes: string | null) {
    const v = this.views[f];
    if (v.genes !== genes || v.status !== null) Object.assign(v, { genes, status: null, offset: 0 });
  }

  /** The Genes filter on a gene id status (null: all genes). */
  setStatus(f: Frame, status: IdChange | null) {
    const v = this.views[f];
    if (v.status !== status || v.genes !== null) Object.assign(v, { genes: null, status, offset: 0 });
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
  }
}

export const tables = new Tables();

/** History & tables › Genes with the Genes filter on a gene id status (the panel's count links, the toast's "Show
 *  genes"; specs gene-aliases.md §3). `genome`: limit to that genome's genes when sclab records each gene's genome; it
 *  doesn't yet (0.5.0.dev113), so the status alone. */
export function showGenesWithStatus(status: IdChange, genome?: string | null) {
  void genome;
  tables.setStatus('var', status);
  ui.closeCatalog();
  ui.closePeek();
  ui.goto('data');
  ui.secTab = 'genes';
}
