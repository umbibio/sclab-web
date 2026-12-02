// Results of the open dataset (`results.list`), the one selected, and each result's view state (group, sort, search,
// page), shared by the compact view (inspector) and the full one (History & tables). The list reloads after each
// successful step run, restore, or dataset open (steps.load, steps.run). Table pages and volcano points are fetched by
// the views (`result.table`, `result.volcano`); only the lookup here changes when sclab's registry lands.
import type { ResultInfo, ResultTable } from '../backend';
import { baseName, saveText } from '../download';
import { dataset } from './dataset.svelte';
import { plots } from './plots.svelte';
import { groupLabel, kindOf } from './resultKinds';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

/** Rows a page of the table holds. */
export const PAGE = 250;
/** Rows per request when exporting. */
const EXPORT_PAGE = 2000;

export interface ResultViewState {
  group: string;
  identity: string | null;
  /** column to sort by; null = the method's own order */
  sort: string | null;
  desc: boolean;
  /** search text (gene substring) */
  q: string;
  offset: number;
  /** adjusted p-value cut-off of the table and the volcano's threshold; null = none (no p-values) */
  padj: number | null;
}

/** A box drawn on the volcano, in data coordinates: logFC from x0 to x1, -log10 adj. p from y0 to y1. */
export interface Brush {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface VolcanoData {
  genes: string[];
  logfc: number[];
  /** y: -log10 adj. p, or the score where the method gives no p-values */
  neglog10_padj: number[];
  y_kind: 'padj' | 'score';
}

/** The contrasts that have rows (the others were skipped, e.g. too few cells). */
export const testedGroups = (info: ResultInfo) => info.groups.filter((g) => !info.skipped.some((s) => s.group === g));

const firstLine = (s: string) => s.split('\n')[0];

const csvCell = (v: string | number | null) => {
  if (v === null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

class Results {
  list = $state.raw<ResultInfo[]>([]);
  /** uns key of the selected result */
  sel = $state('');
  /** Bumped on every reload: views fetch again. */
  gen = $state(0);
  views = $state<Record<string, ResultViewState>>({});
  /** Export in progress (uns key), '' when none. */
  exporting = $state('');
  /** Boxes drawn on volcanoes, by result, group and identity: they filter the table. */
  brushes = $state<Record<string, Brush>>({});
  /** The gene under the pointer in the table or the volcano (the other highlights it). */
  hoverGene = $state<string | null>(null);

  /** The last table page each result showed: a view mounted while Python is busy shows it until it can fetch. */
  lastTable = new Map<string, ResultTable & { tag: string }>();
  /** The last volcano points of each group, likewise. */
  lastVolcano = new Map<string, VolcanoData & { tag: string }>();

  private seq = 0;
  private allCache = new Map<string, Promise<{ columns: string[]; rows: (string | number | null)[][] }>>();
  private sizeCache = new Map<string, Promise<number>>();
  private volcanoCache = new Map<string, Promise<VolcanoData>>();

  get has(): boolean {
    return this.list.length > 0;
  }

  get current(): ResultInfo | undefined {
    return this.list.find((r) => r.key === this.sel) ?? this.list[0];
  }

  view(key: string): ResultViewState | undefined {
    return this.views[key];
  }

  /** The history entry's time ("14:09") when the result's step is known. */
  created(info: ResultInfo): string {
    const t = info.time ?? (info.history_id === null ? null : dataset.summary?.history[info.history_id]?.time);
    if (!t) return '';
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  // ---------------------------------------------------------------- loading

  /** Fetch the list. Never throws: a failed call is in the log, the list stays as it was. */
  async reload() {
    const n = ++this.seq;
    try {
      const list = await runtime.backend.call('results.list', {});
      if (n !== this.seq) return;
      this.apply(list);
    } catch {
      // the failed call is in the log; the list stays as it was
    }
  }

  private apply(list: ResultInfo[]) {
    const views: Record<string, ResultViewState> = {};
    for (const r of list) {
      const old = this.views[r.key];
      const group = old && testedGroups(r).includes(old.group) ? old.group : (testedGroups(r)[0] ?? '');
      const identity = old && old.identity !== null && r.identities.includes(old.identity) ? old.identity : (r.identities[0] ?? null);
      const kind = kindOf(r);
      const padj = kind.padj && kind.hasPValues(r) ? (old?.padj ?? kind.padj[0]) : null;
      views[r.key] = old && group === old.group && identity === old.identity ? Object.assign(old, { padj }) : { group, identity, sort: null, desc: false, q: '', offset: 0, padj };
    }
    this.brushes = {};
    this.allCache.clear();
    this.sizeCache.clear();
    this.views = views;
    this.list = list;
    this.gen++;
    this.volcanoCache.clear();
    if (!list.some((r) => r.key === this.sel)) this.sel = list[0]?.key ?? '';
    // plot tabs of results or groups that are gone
    plots.keepOnly((t) => t.kind !== 'volcano' || list.some((r) => r.key === t.key && testedGroups(r).includes(t.group)));
  }

  reset() {
    this.seq++;
    this.list = [];
    this.sel = '';
    this.views = {};
    this.exporting = '';
    this.brushes = {};
    this.hoverGene = null;
    this.gen++;
    this.volcanoCache.clear();
    this.allCache.clear();
    this.sizeCache.clear();
    this.lastTable.clear();
    this.lastVolcano.clear();
  }

  pick(key: string) {
    if (this.list.some((r) => r.key === key)) this.sel = key;
  }

  // ---------------------------------------------------------------- view state

  setGroup(key: string, group: string) {
    const v = this.views[key];
    if (v) Object.assign(v, { group, offset: 0 });
  }

  setIdentity(key: string, identity: string) {
    const v = this.views[key];
    if (v) Object.assign(v, { identity, offset: 0 });
  }

  /** Header click: sort by the column, first in its own direction, then the other way. */
  sortBy(key: string, column: string, first: 'asc' | 'desc', base?: { column: string; desc: boolean }) {
    const v = this.views[key];
    if (!v) return;
    if (v.sort === null && base?.column === column) Object.assign(v, { sort: column, desc: !base.desc }); // the default order, reversed
    else if (v.sort === column) v.desc = !v.desc;
    else Object.assign(v, { sort: column, desc: first === 'desc' });
    v.offset = 0;
  }

  setPadj(key: string, padj: number) {
    const v = this.views[key];
    if (v) Object.assign(v, { padj, offset: 0 });
  }

  brushOf(key: string, group: string, identity: string | null): Brush | null {
    return this.brushes[`${key}|${group}|${identity ?? ''}`] ?? null;
  }

  setBrush(key: string, group: string, identity: string | null, b: Brush | null) {
    const id = `${key}|${group}|${identity ?? ''}`;
    if (b) this.brushes[id] = b;
    else delete this.brushes[id];
    const v = this.views[key];
    if (v) v.offset = 0;
  }

  setQuery(key: string, q: string) {
    const v = this.views[key];
    if (v && v.q !== q) Object.assign(v, { q, offset: 0 });
  }

  setOffset(key: string, offset: number) {
    const v = this.views[key];
    if (v) v.offset = Math.max(0, offset);
  }

  // ---------------------------------------------------------------- data

  /** One page of the table (`result.table`): the view's group, sort, search and padj cut-off unless `o` says otherwise. */
  table(
    info: ResultInfo,
    v: ResultViewState,
    o: { offset?: number; limit?: number; query?: string | null; padj?: number | null } = {},
  ): Promise<ResultTable> {
    return runtime.backend.call('result.table', {
      key: info.key,
      group: v.group,
      identity: v.identity,
      offset: o.offset ?? v.offset,
      limit: o.limit ?? PAGE,
      sort: v.sort,
      desc: v.desc,
      query: 'query' in o ? o.query : v.q.trim() || null,
      max_padj: 'padj' in o ? o.padj : v.padj,
    });
  }

  /** Every row of the group, unfiltered and in the method's order (for the volcano box), cached until the list reloads. */
  allRows(info: ResultInfo, v: ResultViewState) {
    const id = `${info.key}|${v.group}|${v.identity ?? ''}`;
    let p = this.allCache.get(id);
    if (!p) {
      p = (async () => {
        let columns: string[] = [];
        const rows: (string | number | null)[][] = [];
        const plain = { ...v, sort: null, desc: false };
        for (let offset = 0; ; offset += EXPORT_PAGE) {
          const page = await this.table(info, plain, { offset, limit: EXPORT_PAGE, query: null, padj: null });
          columns = page.columns;
          rows.push(...page.rows);
          if (!page.rows.length || offset + page.rows.length >= page.total) break;
        }
        return { columns, rows };
      })();
      this.allCache.set(id, p);
      p.catch(() => this.allCache.delete(id));
    }
    return p;
  }

  /** Rows in the group before any cut-off or search ("12 of 2,000 genes"). */
  groupSize(info: ResultInfo, v: ResultViewState): Promise<number> {
    const id = `${info.key}|${v.group}|${v.identity ?? ''}`;
    let p = this.sizeCache.get(id);
    if (!p) {
      p = this.table(info, v, { offset: 0, limit: 1, query: null, padj: null }).then((t) => t.total);
      this.sizeCache.set(id, p);
      p.catch(() => this.sizeCache.delete(id));
    }
    return p;
  }

  /** Volcano points of one group, cached until the list reloads. */
  volcano(key: string, group: string, identity: string | null): Promise<VolcanoData> {
    const id = `${key}|${group}|${identity ?? ''}`;
    let p = this.volcanoCache.get(id);
    if (!p) {
      p = runtime.backend.call('result.volcano', { key, group, identity });
      this.volcanoCache.set(id, p);
      p.catch(() => this.volcanoCache.delete(id));
    }
    return p;
  }

  // ---------------------------------------------------------------- header actions

  /** Download the current group as CSV: every page of `result.table`, the view's sort, no search. */
  async exportCsv(info: ResultInfo) {
    const v = this.views[info.key];
    if (!v || this.exporting) return;
    this.exporting = info.key;
    try {
      let columns: string[] = [];
      const rows: (string | number | null)[][] = [];
      for (let offset = 0; ; offset += EXPORT_PAGE) {
        const page = await this.table(info, v, { offset, limit: EXPORT_PAGE, query: null, padj: null });
        columns = page.columns;
        rows.push(...page.rows);
        if (!page.rows.length || offset + page.rows.length >= page.total) break;
      }
      const text = [columns.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n';
      const part = [info.key, v.group, v.identity].filter((x) => x !== null && x !== '').join('.');
      saveText(`${baseName(dataset.summary?.name)}.${part}.csv`, text, 'text/csv');
      toasts.push('info', `Exported ${groupLabel(v.group)} · ${rows.length.toLocaleString('en-US')} ${rows.length === 1 ? 'row' : 'rows'}`);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Export failed · ${err.type}: ${firstLine(err.message)}`);
    } finally {
      this.exporting = '';
    }
  }

  /** Copy the Python that reads the current group. */
  async copyCode(info: ResultInfo) {
    const v = this.views[info.key];
    if (!v) return;
    try {
      await navigator.clipboard.writeText(kindOf(info).code(info, v.group, v.identity));
      toasts.push('info', 'Code copied');
    } catch {
      toasts.push('error', "Can't copy · clipboard blocked");
    }
  }

  /** Delete the result from the dataset (`result.delete`), then reload. Its plot tabs close with it. */
  async remove(info: ResultInfo) {
    try {
      await runtime.backend.call('result.delete', { key: info.key });
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Can't delete · ${err.type}: ${firstLine(err.message)}`);
      return;
    }
    plots.keepOnly((t) => t.kind !== 'volcano' || t.key !== info.key);
    toasts.push('info', `${info.name} deleted`);
    await this.reload();
  }
}

export const results = new Results();
