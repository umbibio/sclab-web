// Enrichment results' view state and data (layouts/enrichment-mock.md "Results view", "Inspector · Results"): per
// result its filters, sort, plot choice, expanded row and rows shown, shared by its plot tab and History & tables; the
// page and plot numbers (`enrichment.view`), the inspector's top terms (`enrichment.top`), Export TSV
// (`enrichment.table`), Copy genes and the gene chips. `openEnrichment` opens a result's tab (after a run, from the
// inspector).
import type { EnrichmentView, ResultInfo } from '../backend';
import { lineList } from '../csvSafe';
import { saveText } from '../download';
import { exportFileName, firstDesc, plural, rowId, ROWS_STEP, tsvText, type SortKey } from './enrichment';
import { plots } from './plots.svelte';
import { results } from './results.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

export interface EnrState {
  sigOnly: boolean;
  leafOnly: boolean;
  /** a list id, or 'all' */
  list: string;
  /** a collection id, or 'all' */
  coll: string;
  q: string;
  fig: 'dots' | 'bars';
  figOpen: boolean;
  sort: SortKey;
  desc: boolean;
  /** the expanded row (enrichment.ts rowId), '' none */
  open: string;
  /** rows shown (Show more adds ROWS_STEP) */
  limit: number;
}

const fresh = (): EnrState => ({ sigOnly: true, leafOnly: false, list: 'all', coll: 'all', q: '', fig: 'dots', figOpen: true, sort: 'q', desc: false, open: '', limit: ROWS_STEP });

/** Rows per `enrichment.table` call when exporting. */
const EXPORT_PAGE = 2000;

export type TopLists = { id: string; rows: { collection: string; set_id: string; set_name: string; q: number }[] }[];

const firstLine = (s: string) => s.split('\n')[0];

class EnrichmentViews {
  st = $state<Record<string, EnrState>>({});
  /** the last page of each result (`gen`: results.gen it was fetched in; `tag`: its request) */
  data = $state.raw<Record<string, { gen: number; tag: string; view: EnrichmentView }>>({});
  /** the inspector's top terms of each result */
  top = $state.raw<Record<string, { gen: number; lists: TopLists }>>({});
  /** a failed fetch, by result ('' none) */
  error = $state<Record<string, string>>({});
  exporting = $state('');
  private seq: Record<string, number> = {};

  /** A result's view state (the defaults until it has one). Doesn't write: safe in templates. */
  get(key: string): EnrState {
    return this.st[key] ?? fresh();
  }

  set(key: string, patch: Partial<EnrState>) {
    this.st[key] = { ...this.get(key), ...patch };
  }

  /** The defaults with `extra` (a list, an expanded row). */
  reset(key: string, extra: Partial<EnrState> = {}) {
    this.st[key] = { ...fresh(), ...extra };
  }

  /** A filter changed: back to the first rows. */
  filter(key: string, patch: Partial<EnrState>) {
    this.set(key, { ...patch, limit: ROWS_STEP });
  }

  /** Header click: that column, first in its own direction (counts and effects largest first), then the other way. */
  sortBy(key: string, k: SortKey) {
    const s = this.get(key);
    this.set(key, s.sort === k ? { desc: !s.desc } : { sort: k, desc: firstDesc(k) });
  }

  toggleRow(key: string, id: string) {
    this.set(key, { open: this.get(key).open === id ? '' : id });
  }

  /** Clear filters (the empty line's link): lists, collections, search and Leaf terms only. */
  clearFilters(key: string) {
    this.filter(key, { list: 'all', coll: 'all', q: '', leafOnly: false });
  }

  /** `enrichment.view`'s params for a state. */
  params(key: string, s: EnrState) {
    return {
      key,
      significant_only: s.sigOnly,
      leaf_only: s.leafOnly,
      list: s.list === 'all' ? null : s.list,
      collection: s.coll === 'all' ? null : s.coll,
      query: s.q.trim(),
      sort: s.sort,
      desc: s.desc,
      offset: 0,
      limit: s.limit,
    };
  }

  /** The page in view for a result: of this dataset's results (results.gen), possibly of the last request. */
  shown(key: string): EnrichmentView | null {
    const d = this.data[key];
    return d && d.gen === results.gen ? d.view : null;
  }

  /** Fetch the page and plot numbers for the result's state (the latest request wins). */
  async load(key: string): Promise<void> {
    const p = this.params(key, this.get(key));
    const gen = results.gen;
    const tag = JSON.stringify(p);
    const d = this.data[key];
    if (d && d.gen === gen && d.tag === tag) return;
    const n = (this.seq[key] = (this.seq[key] ?? 0) + 1);
    try {
      const view = await runtime.backend.call('enrichment.view', p);
      if (n !== this.seq[key]) return;
      this.data = { ...this.data, [key]: { gen, tag, view } };
      if (this.error[key]) this.error[key] = '';
    } catch (e) {
      const err = toErrorInfo(e);
      if (n === this.seq[key] && err.type !== 'Stopped') this.error[key] = `${err.type}: ${firstLine(err.message)}`;
    }
  }

  /** Fetch the inspector's top 5 significant terms per list. */
  async loadTop(key: string): Promise<void> {
    const gen = results.gen;
    if (this.top[key]?.gen === gen) return;
    try {
      const r = await runtime.backend.call('enrichment.top', { key, n: 5 });
      this.top = { ...this.top, [key]: { gen, lists: r.lists } };
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') this.error[key] = `${err.type}: ${firstLine(err.message)}`;
    }
  }

  topOf(key: string): TopLists | null {
    const t = this.top[key];
    return t && t.gen === results.gen ? t.lists : null;
  }

  /** Export TSV: the stored table, every row (paged through `enrichment.table`), as `<name>.tsv`. */
  async exportTsv(info: ResultInfo): Promise<void> {
    if (this.exporting) return;
    this.exporting = info.key;
    try {
      let columns: string[] = [];
      const rows: (string | number | boolean | null)[][] = [];
      for (let offset = 0; ; offset += EXPORT_PAGE) {
        const page = await runtime.backend.call('enrichment.table', { key: info.key, offset, limit: EXPORT_PAGE });
        columns = page.columns;
        rows.push(...page.rows);
        if (!page.rows.length || offset + page.rows.length >= page.total) break;
      }
      const file = exportFileName(info.name);
      saveText(file, tsvText(columns, rows), 'text/tab-separated-values');
      toasts.push('success', `Exported ${file}`);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Export failed · ${err.type}: ${firstLine(err.message)}`);
    } finally {
      this.exporting = '';
    }
  }

  /** Copy genes / Copy leading edge: one gene per line; "Copied 12 genes". */
  async copyGenes(genes: string[]): Promise<void> {
    try {
      await navigator.clipboard.writeText(lineList(genes));
      toasts.push('success', `Copied ${plural(genes.length, 'gene', 'genes')}`);
    } catch {
      toasts.push('error', "Can't copy · clipboard blocked");
    }
  }

  /** A gene chip: the gene in a Genes plot tab (the gene plot), shown; from History & tables, Analyze comes up. */
  openGene(gene: string, fromData: boolean) {
    plots.openGenes({ gene }, false);
    if (fromData) ui.section = 'analyze';
  }

  clear() {
    this.st = {};
    this.data = {};
    this.top = {};
    this.error = {};
    this.exporting = '';
    this.seq = {};
  }
}

export const enrichmentViews = new EnrichmentViews();

/** Open an Enrichment result in its plot tab (the open one is focused) and show it. With `opts` the view starts over
 *  from the defaults (Significant only, sorted by q): `list` filters to that list, `expand` opens that term's row in it
 *  (the inspector's top terms); without, the view stays as it was left. A key results.list doesn't have: nothing. */
export function openEnrichment(key: string, opts?: { list?: string; expand?: { collection: string; set_id: string } }): void {
  const info = results.list.find((r) => r.key === key && r.kind === 'enrichment');
  if (!info) return;
  if (opts) {
    const list = opts.list && info.enrichment?.lists.some((l) => l.id === opts.list) ? opts.list : 'all';
    const open = opts.expand && list !== 'all' ? rowId({ list, ...opts.expand }) : '';
    enrichmentViews.reset(key, { list, open });
  }
  plots.openEnrichment(key, info.name, results.shortTitle(info));
  // the inspector's Results tab follows
  results.pick(key);
  ui.section = 'analyze';
}
