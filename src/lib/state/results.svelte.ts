// Results of the open dataset (`results.list`), the one selected, and each result's view state (group, sort, search,
// page), shared by the compact view (inspector) and the full one (History & tables). The list reloads after each
// successful step run, restore, or dataset open (steps.load, steps.run). Table pages and volcano points are fetched by
// the views (`result.table`, `result.volcano`); only the lookup here changes when sclab's registry lands.
import type { DotPlotData, DotRows, PeriodicPeaks, PeriodicProfile, ResultInfo, ResultTable } from '../backend';
import { PE_TEXT } from '../periodic';
import { csvSafe, lineList } from '../csvSafe';
import { baseName, saveText } from '../download';
import { nameEnrichmentResults, shortTitle, speciesName, type ShortName } from '../enrichmentNames';
import { dataset } from './dataset.svelte';
import { genomeStore } from './genomes.svelte';
import { plots } from './plots.svelte';
import { plotPresets } from './plotPresets.svelte';
import { resultViews } from './resultViews.svelte';
import { groupLabel, groupParts, kindOf, type ColumnSpec, type FigureSpec } from './resultKinds';
import { SvelteMap } from 'svelte/reactivity';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';
import { geneLabels } from './geneLabels.svelte';
import { geneCsvCols, geneCsvVals } from './geneLabels';
import { viewerMode } from '../viewer/mode';
import { pickedLayer } from './layerPick';

/** The gene label columns a result table adds after Gene (docs/contracts/gene-names.md §6), by name: ID (names from a
 *  column; shown until hidden) and Description (off until shown). Not the result's own columns. */
export const GENE_ID_COL = '__gene_id';
export const GENE_DESC_COL = '__gene_desc';
/** the Columns menu's "Current ID" (specs gene-aliases.md §4): a renamed gene's current id */
export const GENE_CUR_COL = '__gene_current';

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
  /** adjusted p-value cut-off of the table and the volcano's threshold; null = none ("All", or the method gives no p-values) */
  padj: number | null;
  /** the figure shown (the kind's figures: volcano, dot plot) */
  fig: FigureSpec['id'];
  /** the dot plot's Rows choice by obs column (no entry: all groups); saved in the dataset */
  rows: Record<string, DotRows>;
  /** Periodic genes: the peak time range dragged on Peak times ([lo, hi], lo > hi wraps over the cycle's end); it
   *  filters the table */
  peak: [number, number] | null;
  /** Periodic genes: the gene Profile draws (null: the first row's) */
  gene: string | null;
}

/** The method as a temporary table's file name says it */
const FILE_METHODS: Record<string, string> = { pseudobulk_limma: 'limma', pseudobulk_edger: 'edgeR', pseudobulk_deseq2: 'DESeq2' };

/** The viewer tier's temporary DE table (viewer-first-slice.md §3): `<dataset>-de-<column>-<group>-vs-<reference>-
 *  <method>-temporary.csv`, a selection `<dataset>-de-selection-vs-rest-…`; the temporary key is never in it. */
export function temporaryCsvName(datasetName: string, info: Pick<ResultInfo, 'params'>, group: string): string {
  const { cnd, ref } = groupParts(group);
  const col = String(info.params.group_key ?? '');
  const method = String(info.params.method ?? '');
  const who = col === 'Selection' && cnd === 'Selection' ? ['selection', 'vs', ref] : [col, cnd, 'vs', ref];
  const clean = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '-').replace(/-+/g, '-');
  return `${[datasetName, 'de', ...who, FILE_METHODS[method] ?? method, 'temporary'].map(clean).join('-').replace(/-+/g, '-')}.csv`;
}

/** The genes of a dot plot: the top N per contrast among those passing the result's adj. p cut-off (`padj`; null: no
 *  limit), or a list. */
export type DotGenes = { top: number; padj: number | null } | { custom: string[] };

/** Identity of a dot plot's numbers (cache and "last shown" key). */
export const dotTag = (key: string, identity: string | null, groupby: string | null, genes: DotGenes) =>
  [key, identity ?? '', groupby ?? '', 'top' in genes ? `top${genes.top}@${genes.padj ?? 'all'}` : `c:${genes.custom.join(',')}`, pickedLayer(null) ?? ''].join('|');

/** A dot plot's groups (all with cells, before any Rows choice) and their cells: by result, identity and column. */
export const dotGroupsTag = (key: string, identity: string | null, column: string) => `${key}|${identity ?? ''}|${column}`;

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
  /** points whose logFC stands for an infinite one (a mean of 0 in one group): on the frame, out of the range */
  off?: number[];
}

/** The contrasts that have rows (the others were skipped, e.g. too few cells). */
export const testedGroups = (info: ResultInfo) => info.groups.filter((g) => !info.skipped.some((s) => s.group === g));

const firstLine = (s: string) => s.split('\n')[0];

/** Table order of two cells: numbers, else text; nulls last. */
const cmpCell = (a: string | number | null, b: string | number | null) => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return typeof a === 'string' || typeof b === 'string' ? String(a).localeCompare(String(b)) : a - b;
};

const csvCell = (v: string | number | null) => {
  if (v === null) return '';
  const s = String(csvSafe(v));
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

  /** Columns left out of each result's table (Columns menu), by uns key: the user's choice for the session, kept
   *  through reloads and dataset opens; a column the result no longer has is dropped (apply). */
  hidden = $state<Record<string, string[]>>({});
  /** The gene label columns per result (GENE_ID_COL, GENE_DESC_COL, GENE_CUR_COL): ID on, Description and Current ID
   *  off until the Columns menu says otherwise. */
  geneCols = $state<Record<string, { id: boolean; desc: boolean; cur: boolean }>>({});

  geneColsOf(key: string): { id: boolean; desc: boolean; cur: boolean } {
    return this.geneCols[key] ?? { id: true, desc: false, cur: false };
  }

  /** The last table page each result showed: a view mounted while Python is busy shows it until it can fetch; the
   *  Export menu reads its row count. */
  lastTable = new SvelteMap<string, ResultTable & { tag: string }>();
  /** The last volcano points of each group, likewise. */
  lastVolcano = new Map<string, VolcanoData & { tag: string }>();
  /** The last dot plot numbers of each request (dotTag), likewise. */
  lastDot = new Map<string, DotPlotData>();
  /** The groups each dot plot came with (dotGroupsTag): what the Rows menu lists. */
  dotGroups = new SvelteMap<string, { groups: string[]; n_cells: number[] }>();

  private seq = 0;
  private allCache = new Map<string, Promise<{ columns: string[]; rows: (string | number | null)[][] }>>();
  private sizeCache = new Map<string, Promise<number>>();
  private volcanoCache = new Map<string, Promise<VolcanoData>>();
  private dotCache = new Map<string, Promise<DotPlotData>>();
  private profileCache = new Map<string, Promise<PeriodicProfile>>();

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
    return this.timeText(info.time ?? (info.history_id === null ? null : dataset.summary?.history[info.history_id]?.time));
  }

  /** History entry `i`'s time ("14:09"), '' when unknown (a Results entry of views). */
  entryTime(i: number): string {
    return this.timeText(dataset.summary?.history[i]?.time);
  }

  private timeText(t: string | null | undefined): string {
    if (!t) return '';
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  }

  // ---------------------------------------------------------------- loading

  /** Fetch the list, and with it the results' views and the plot presets (sclab dev76: they follow the data too). Never
   *  throws: a failed call is in the log, the list stays as it was. */
  async reload() {
    await this.reloadList();
    await resultViews.reload();
    await plotPresets.reload();
  }

  private async reloadList() {
    const n = ++this.seq;
    try {
      const list = await runtime.backend.call('results.list', {});
      if (n !== this.seq) return;
      this.apply(list);
    } catch {
      // the failed call is in the log; the list stays as it was
    }
  }

  private apply(raw: ResultInfo[]) {
    // Enrichment results without a Name: named as enrichmentNames does (species when collections collide, " (2)")
    const list = nameEnrichmentResults(raw, (id) => speciesName(genomeStore.reg, id));
    const views: Record<string, ResultViewState> = {};
    for (const r of list) {
      const old = this.views[r.key];
      const group = old && testedGroups(r).includes(old.group) ? old.group : (testedGroups(r)[0] ?? '');
      const identity = old && old.identity !== null && r.identities.includes(old.identity) ? old.identity : (r.identities[0] ?? null);
      const kind = kindOf(r);
      // a cut-off the user set stays, "All" (null) included
      const padj = kind.padj && kind.hasPValues(r) ? (old ? old.padj : kind.padj[0]) : null;
      // a kind without figures (scType) keeps the first figure id unused
      const fig = old && kind.figures.some((f) => f.id === old.fig) ? old.fig : (kind.figures[0]?.id ?? 'volcano');
      // the open dataset's Rows choices are the app's (written back below when the data lost them, as after a restore)
      const rows = old ? old.rows : (r.dot_rows ?? {});
      views[r.key] =
        old && group === old.group && identity === old.identity
          ? Object.assign(old, { padj, fig })
          : { group, identity, sort: null, desc: false, q: '', offset: 0, padj, fig, rows, peak: null, gene: null };
    }
    this.brushes = {};
    this.allCache.clear();
    this.sizeCache.clear();
    // column choices: of results still here, the columns they still have
    const hidden: Record<string, string[]> = {};
    for (const r of list) {
      const h = (this.hidden[r.key] ?? []).filter((c) => r.columns.some((x) => x.name === c));
      if (h.length) hidden[r.key] = h;
    }
    this.hidden = hidden;
    this.views = views;
    this.list = list;
    for (const r of list) {
      if (r.kind === 'de' && JSON.stringify(this.views[r.key].rows) !== JSON.stringify(r.dot_rows ?? {})) this.saveRows(r.key);
    }
    this.gen++;
    this.volcanoCache.clear();
    this.dotCache.clear();
    this.profileCache.clear();
    if (!list.some((r) => r.key === this.sel)) this.sel = list[0]?.key ?? '';
    // plot tabs of results, groups or identities that are gone
    plots.keepOnly((t) => {
      if (t.kind === 'volcano') return list.some((r) => r.key === t.key && testedGroups(r).includes(t.group));
      if (t.kind === 'dot') return list.some((r) => r.key === t.key && (t.identity === null || r.identities.includes(t.identity)));
      if (t.kind === 'enrichment') return list.some((r) => r.key === t.key && r.kind === 'enrichment');
      if (t.kind === 'profile' || t.kind === 'peaks') return list.some((r) => r.key === t.key && r.kind === 'periodic_genes');
      if (t.kind === 'pca') return list.some((r) => r.kind === 'pca');
      return true;
    });
    // an Enrichment tab is named after its result
    for (const t of plots.tabs) {
      const info = t.kind === 'enrichment' ? list.find((r) => r.key === t.key) : undefined;
      if (t.kind !== 'enrichment' || !info) continue;
      const short = this.shortTitle(info);
      if (t.name !== info.name) t.name = info.name;
      if (JSON.stringify(t.short) !== JSON.stringify(short)) t.short = short;
    }
  }

  /** An Enrichment result's counted title, for its tab and heading; null: its name. */
  shortTitle(info: ResultInfo): ShortName | null {
    return shortTitle(info, (id) => speciesName(genomeStore.reg, id));
  }

  reset() {
    resultViews.clear();
    plotPresets.clear();
    this.seq++;
    this.list = [];
    this.sel = '';
    this.views = {};
    this.exporting = '';
    this.brushes = {};
    this.hoverGene = null;
    this.gen++;
    this.volcanoCache.clear();
    this.dotCache.clear();
    this.profileCache.clear();
    this.allCache.clear();
    this.sizeCache.clear();
    this.lastTable.clear();
    this.lastVolcano.clear();
    this.lastDot.clear();
    this.dotGroups.clear();
  }

  pick(key: string) {
    if (!this.list.some((r) => r.key === key)) return;
    this.sel = key;
    resultViews.sel = null;
  }

  // ---------------------------------------------------------------- view state

  setGroup(key: string, group: string) {
    const v = this.views[key];
    if (v) Object.assign(v, { group, offset: 0 });
    this.dropGene(key);
  }

  /** Periodic genes: a Periodic list with no genes keeps none picked (Profile and its tab's name). */
  private dropGene(key: string) {
    const v = this.views[key];
    if (v?.group === 'periodic' && this.list.find((r) => r.key === key)?.periodic?.n_periodic === 0) v.gene = null;
  }

  /** The figure the result view shows. */
  setFig(key: string, fig: FigureSpec['id']) {
    const v = this.views[key];
    if (v) v.fig = fig;
  }

  /** The dot plot's Rows choice for `column` (null: all groups), kept in the dataset. */
  setRows(key: string, column: string, choice: DotRows | null) {
    const v = this.views[key];
    if (!v) return;
    const rows = { ...v.rows };
    if (choice) rows[column] = choice;
    else delete rows[column];
    v.rows = rows;
    this.saveRows(key);
  }

  /** Write a result's Rows choices to the dataset (not in the viewer: it writes nothing to the file). */
  private saveRows(key: string) {
    const v = this.views[key];
    if (!v || viewerMode.on) return;
    runtime.backend.call('result.dot_rows', { key, rows: $state.snapshot(v.rows) }).catch((e) => {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Can't save rows · ${firstLine(err.message)}`);
    });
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

  /** null: no cut-off ("All") */
  setPadj(key: string, padj: number | null) {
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

  setPeak(key: string, peak: [number, number] | null) {
    const v = this.views[key];
    if (v) Object.assign(v, { peak, offset: 0 });
  }

  setGene(key: string, gene: string) {
    const v = this.views[key];
    if (v) v.gene = gene;
  }

  setQuery(key: string, q: string) {
    const v = this.views[key];
    if (v && v.q !== q) Object.assign(v, { q, offset: 0 });
  }

  setOffset(key: string, offset: number) {
    const v = this.views[key];
    if (v) v.offset = Math.max(0, offset);
  }

  /** The column whose value a row stands for (entity type other than number/text: "gene"), if any. */
  entityColumn(info: ResultInfo): string | null {
    return info.columns.find((c) => c.kind !== 'number' && c.kind !== 'text')?.name ?? null;
  }

  /** The registry's columns the table shows, in order: the ones the result has, minus those the user hid (never the
   *  entity column), and in the inspector ("compact") only the narrow set. */
  visibleColumns(info: ResultInfo, size: 'compact' | 'full'): ColumnSpec[] {
    const h = this.hidden[info.key] ?? [];
    const ent = this.entityColumn(info);
    return kindOf(info).columns.filter(
      (c) => info.columns.some((x) => x.name === c.name) && (size === 'full' || !c.full) && (c.name === ent || !h.includes(c.name)),
    );
  }

  /** Columns menu: hide or show one column of a result's table. */
  setHidden(key: string, column: string, hide: boolean) {
    if (column === GENE_ID_COL || column === GENE_DESC_COL || column === GENE_CUR_COL) {
      this.geneCols[key] = { ...this.geneColsOf(key), [column === GENE_ID_COL ? 'id' : column === GENE_DESC_COL ? 'desc' : 'cur']: !hide };
      return;
    }
    const h = (this.hidden[key] ?? []).filter((c) => c !== column);
    this.hidden[key] = hide ? [...h, column] : h;
    const v = this.views[key];
    if (hide && v?.sort === column) Object.assign(v, { sort: null, desc: false, offset: 0 });
  }

  showAll(key: string) {
    this.hidden[key] = [];
    this.geneCols[key] = { id: true, desc: true, cur: true };
  }

  // ---------------------------------------------------------------- data

  /** One page of the table (`result.table`): the view's group, sort, search and padj cut-off unless `o` says otherwise. */
  table(
    info: ResultInfo,
    v: ResultViewState,
    o: { offset?: number; limit?: number; query?: string | null; padj?: number | null; peak?: [number, number] | null } = {},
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
      label_cols: [geneLabels.cols.names, geneLabels.cols.descs].filter((c): c is string => !!c),
      ...(info.kind === 'periodic_genes' ? { peak: 'peak' in o ? o.peak : v.peak } : {}),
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

  /** The rows inside a box drawn on the volcano: every row of the group (no cut-off), searched (entity substring) and
   *  sorted here, in the method's order without a sort. The server has no gene list to filter by. */
  async boxRows(info: ResultInfo, v: ResultViewState, b: Brush) {
    const [vol, all] = await Promise.all([this.volcano(info.key, v.group, v.identity), this.allRows(info, v)]);
    const inside = new Set<string>();
    for (let i = 0; i < vol.genes.length; i++) {
      if (vol.logfc[i] >= b.x0 && vol.logfc[i] <= b.x1 && vol.neglog10_padj[i] >= b.y0 && vol.neglog10_padj[i] <= b.y1) inside.add(vol.genes[i]);
    }
    const g = all.columns.indexOf(this.entityColumn(info) ?? 'gene');
    const q = v.q.trim().toLowerCase();
    const match = (id: string) => {
      if (id.toLowerCase().includes(q)) return true;
      const l = geneLabels.label(id);
      return !!(l.symbol?.toLowerCase().includes(q) || l.description?.toLowerCase().includes(q));
    };
    let rows = all.rows.filter((r) => inside.has(String(r[g])) && (!q || match(String(r[g]))));
    const si = v.sort ? all.columns.indexOf(v.sort) : -1;
    if (si >= 0) {
      const sign = v.desc ? -1 : 1;
      rows = [...rows].sort((x, y) => sign * cmpCell(x[si], y[si]) || 0);
    }
    return { columns: all.columns, rows };
  }

  /** Rows in the group before any cut-off or search ("12 of 2,000 genes"). */
  groupSize(info: ResultInfo, v: ResultViewState): Promise<number> {
    const id = `${info.key}|${v.group}|${v.identity ?? ''}`;
    let p = this.sizeCache.get(id);
    if (!p) {
      p = this.table(info, v, { offset: 0, limit: 1, query: null, padj: null, peak: null }).then((t) => t.total);
      this.sizeCache.set(id, p);
      p.catch(() => this.sizeCache.delete(id));
    }
    return p;
  }

  /** Rows of the group the view's search matches without the cut-off: one `result.table` call with no rows. */
  matchesAll(info: ResultInfo, v: ResultViewState): Promise<number> {
    return this.table(info, v, { offset: 0, limit: 0, padj: null }).then((t) => t.total);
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

  /** Dot plot numbers (`result.dotplot`): per group of `groupby` (null: the result's group column), the genes' mean and
   *  fraction expressing; cached until the list reloads. */
  dotplot(key: string, identity: string | null, groupby: string | null, genes: DotGenes): Promise<DotPlotData> {
    const id = dotTag(key, identity, groupby, genes);
    let p = this.dotCache.get(id);
    if (!p) {
      const layer = pickedLayer(null); // the viewer's Layers pick
      p = runtime.backend.call('result.dotplot', { key, identity, groupby, ...(layer ? { layer } : {}), ...('top' in genes ? { top: genes.top, max_padj: genes.padj } : { genes: genes.custom }) });
      this.dotCache.set(id, p);
      p.catch(() => this.dotCache.delete(id));
    }
    return p;
  }

  // ---------------------------------------------------------------- header actions

  /** The rows the table shows (search, cut-off or box applied), null until a page came back for the current group. */
  shownRows(info: ResultInfo): number | null {
    const v = this.views[info.key];
    const last = this.lastTable.get(info.key);
    return v && last && last.tag === `${info.key}|${v.group}|${v.identity ?? ''}` ? last.total : null;
  }

  /** The current group as CSV, as the table shows it: the visible columns in order, the sort, and the search, the
   *  adj. p cut-off and the box unless `all` (then every row of the group). Pages through `result.table` (a contrast
   *  is at most a few thousand rows); with a box, the rows come from the box filter (`boxRows`). */
  async exportCsv(info: ResultInfo, all = false) {
    const v = this.views[info.key];
    if (!v || this.exporting) return;
    this.exporting = info.key;
    try {
      const brush = all ? null : this.brushOf(info.key, v.group, v.identity);
      let columns: string[] = [];
      let rows: (string | number | null)[][] = [];
      if (brush) ({ columns, rows } = await this.boxRows(info, $state.snapshot(v), brush));
      else {
        const o = all ? { query: null, padj: null, peak: null } : {};
        for (let offset = 0; ; offset += EXPORT_PAGE) {
          const page = await this.table(info, v, { ...o, offset, limit: EXPORT_PAGE });
          columns = page.columns;
          rows.push(...page.rows);
          if (!page.rows.length || offset + page.rows.length >= page.total) break;
        }
      }
      const keep = this.visibleColumns(info, 'full').map((c) => c.name).filter((c) => columns.includes(c));
      const at = keep.map((c) => columns.indexOf(c));
      rows = rows.map((r) => at.map((i) => r[i]));
      // a gene column: gene_id and symbol (and description when the dataset has them) in its place (gene-names.md §6)
      const ent = this.entityColumn(info);
      const gi = ent && info.columns.find((c) => c.name === ent)?.kind === 'gene' ? keep.indexOf(ent) : -1;
      let head: string[] = keep;
      if (gi >= 0) {
        const hasDesc = geneLabels.hasDesc;
        const hasStatus = geneLabels.hasStatus; // gene_id_current, gene_id_status after symbol (specs gene-aliases.md §4)
        head = [...keep.slice(0, gi), ...geneCsvCols(hasDesc, hasStatus), ...keep.slice(gi + 1)];
        rows = rows.map((r) => {
          const id = String(r[gi] ?? '');
          return [...r.slice(0, gi), ...geneCsvVals(geneLabels.label(id), hasDesc, geneLabels.symbols, hasStatus ? geneLabels.rawStatus(id) : undefined), ...r.slice(gi + 1)];
        });
      }
      const text = [head.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n') + '\n';
      const part = [info.key, v.group, v.identity].filter((x) => x !== null && x !== '').join('.');
      const name = baseName(dataset.summary?.name);
      saveText(info.temporary ? temporaryCsvName(name, info, v.group) : `${name}.${part}.csv`, text, 'text/csv');
      toasts.push('info', `Exported ${groupLabel(v.group)} · ${rows.length.toLocaleString('en-US')} ${rows.length === 1 ? 'row' : 'rows'}`);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Export failed · ${err.type}: ${firstLine(err.message)}`);
    } finally {
      this.exporting = '';
    }
  }

  /** Copy genes: the rows the table shows (group, search, peak range), in its order, one gene per line. */
  async copyGenes(info: ResultInfo) {
    const v = this.views[info.key];
    if (!v) return;
    try {
      const genes: string[] = [];
      for (let offset = 0; ; offset += EXPORT_PAGE) {
        const page = await this.table(info, v, { offset, limit: EXPORT_PAGE });
        const at = page.columns.indexOf('gene');
        genes.push(...page.rows.map((r) => String(r[at])));
        if (!page.rows.length || offset + page.rows.length >= page.total) break;
      }
      await navigator.clipboard.writeText(lineList(genes));
      toasts.push('success', PE_TEXT.copied(genes.length));
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', "Can't copy · clipboard blocked");
    }
  }

  /** Periodic genes: one gene's binned values and fit, cached until the list reloads. */
  profile(gene: string): Promise<PeriodicProfile> {
    let p = this.profileCache.get(gene);
    if (!p) {
      p = runtime.backend.call('periodic.profile', { gene });
      this.profileCache.set(gene, p);
      p.catch(() => this.profileCache.delete(gene));
    }
    return p;
  }

  /** Periodic genes: the peak times of the shown genes (group and search, not the dragged range). */
  peaks(group: string, q: string): Promise<PeriodicPeaks> {
    return runtime.backend.call('periodic.peaks', {
      group,
      query: q.trim() || null,
      label_cols: [geneLabels.cols.names, geneLabels.cols.descs].filter((c): c is string => !!c),
    });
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
    plots.keepOnly((t) => t.kind === 'color' || t.kind === 'expr' || t.kind === 'fitpreview' || t.kind === 'start' || t.kind === 'variance' || t.kind === 'genes' || t.kind === 'pca' || t.key !== info.key);
    toasts.push('info', `${info.name} deleted`);
    await this.reload();
  }
}

export const results = new Results();
// a Profile plot tab is named after the gene it draws
plots.profileGene = (key) => results.view(key)?.gene ?? null;
