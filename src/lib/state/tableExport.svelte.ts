// Export table (docs/contracts/table-export.md, on feedback-2026-12-17-ui.md §2): the Cells and Genes tabs' Export… dialog.
// Rows (while a search is active: Shown | All; else a muted "All N rows"; the table's sort applies to both), Samples
// (a merged dataset: its label column's values, with their cells, and All), Columns (the table's visible ones start
// ticked; All / None, a filter above 12; the barcode or gene id always first), Barcodes Original | Merged (merged cells
// only; Original by default when the merge kept them), the file name ("<dataset>_cells.csv" / "<dataset>_genes.csv",
// "<sample>_cells.csv" for one sample, until edited) and a live summary ("1,204 rows · 12 columns"). Python writes the
// CSV (table.export_csv, sclab_web.cells_export: the table's own search and sort); the download goes the way the other
// CSVs do.
import type { TableExportInfo } from '../backend';
import { baseName, saveText } from '../download';
import { fmtCount } from '../nb';
import { fmtInt } from './clock.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { tables, type Frame } from './tables.svelte';
import { toasts } from './toasts.svelte';

export const TX_TEXT = {
  titleObs: 'Export cells table',
  titleVar: 'Export genes table',
  open: 'Export…',
  tip: 'Export this table to a file',
  rows: 'Rows',
  shown: 'Shown',
  allRows: 'All',
  samples: 'Samples',
  columns: 'Columns',
  barcodes: 'Barcodes',
  all: 'All',
  none: 'None',
  barcode: 'barcode',
  gene: 'gene',
  always: 'Always included',
  original: 'Original',
  merged: 'Merged',
  originalNote: "Original: as in each sample's file",
  forced: 'Needed to tell repeated barcodes apart',
  notKept: "Original barcodes weren't kept for this merge",
  fileName: 'File name',
  filter: 'Filter columns',
  noColumns: 'No matching columns',
  cancel: 'Cancel',
  export: 'Export',
  noRows: 'No rows to export',
  noCols: 'Choose at least one column',
  busy: 'Step running',
} as const;

/** Columns above this many get a filter field. */
export const TX_FILTER_ABOVE = 12;

/** "3 of 5 samples · 8,200 cells" */
export const samplesSummary = (k: number, n: number, cells: number) => `${fmtInt(k)} of ${fmtInt(n)} ${n === 1 ? 'sample' : 'samples'} · ${fmtCount(cells, 'cell')}`;

/** A file name of a sample value (a "/" can't be in one). */
const safe = (s: string) => s.replace(/[\\/]/g, '_').trim() || 'sample';

/** What the table shows when the dialog opens: its search, sort and visible columns (null: all). */
export interface TableView {
  query: string | null;
  sort: string | null;
  desc: boolean;
  visible: string[] | null;
  /** the Genes tab's gene tag filter */
  tag?: string | null;
  /** the Genes tab's gene id status filter (specs gene-aliases.md §3) */
  status?: string | null;
}

export class TableExportForm {
  readonly table: Frame;
  readonly info: TableExportInfo;
  readonly view: TableView;
  /** Rows: the search's rows or every row (only offered while a search is active) */
  rowsChoice = $state<'shown' | 'all'>('shown');
  /** chosen sample values, in the info's order */
  samples = $state<string[]>([]);
  /** chosen columns (the index is not one), in the info's order */
  cols = $state<string[]>([]);
  filter = $state('');
  barcodes = $state<'original' | 'merged'>('merged');
  /** the typed file name; null: follow the default */
  typed = $state<string | null>(null);
  busy = $state(false);

  constructor(table: Frame, info: TableExportInfo, view: TableView = { query: null, sort: null, desc: false, visible: null }) {
    this.table = table;
    this.info = info;
    this.view = view;
    this.samples = info.samples.map((s) => s.value);
    const on = view.visible ? new Set(view.visible) : null;
    this.cols = info.columns.filter((c) => !on || on.has(c));
    this.barcodes = info.merged && info.original ? 'original' : 'merged';
  }

  get title() {
    return this.table === 'obs' ? TX_TEXT.titleObs : TX_TEXT.titleVar;
  }
  /** the index column's name in the CSV */
  get indexName() {
    return this.table === 'obs' ? TX_TEXT.barcode : TX_TEXT.gene;
  }
  /** a search or the Genes filter is active: Rows offers Shown | All */
  get searched() {
    return this.view.query !== null || !!this.view.tag || !!this.view.status;
  }
  /** a merged dataset: Barcodes shows */
  get merged() {
    return this.table === 'obs' && this.info.merged;
  }
  /** its samples are known (the label column is there): Samples shows */
  get hasSamples() {
    return this.merged && this.info.samples.length > 0;
  }
  /** the rows a Rows choice exports (the checked samples only) */
  rowsOf(choice: 'shown' | 'all') {
    const useShown = choice === 'shown' && this.searched;
    if (!this.hasSamples || this.allSamples) return useShown ? this.info.shown : this.info.rows;
    return this.info.samples.filter((s) => this.samples.includes(s.value)).reduce((t, s) => t + (useShown ? s.shown : s.n), 0);
  }
  /** the rows exported */
  get rowCount() {
    return this.rowsOf(this.searched ? this.rowsChoice : 'all');
  }
  get cells() {
    return this.hasSamples ? this.info.samples.filter((s) => this.samples.includes(s.value)).reduce((t, s) => t + s.n, 0) : 0;
  }
  get samplesSummary() {
    return samplesSummary(this.samples.length, this.info.samples.length, this.cells);
  }
  get allSamples() {
    return this.samples.length === this.info.samples.length;
  }
  /** the columns exported (the forced sample column included), in the info's order */
  get chosen() {
    return this.info.columns.filter((c) => this.isOn(c));
  }
  /** "1,204 rows · 12 columns" (the barcode / gene id column counted: the file's columns); nothing to export, or no
   *  column chosen: its reason */
  get summary() {
    if (!this.rowCount) return TX_TEXT.noRows;
    if (!this.chosen.length) return TX_TEXT.noCols;
    return `${fmtCount(this.rowCount, 'row')} · ${fmtCount(this.chosen.length + 1, 'column')}`;
  }
  /** with Original and more than one sample, the label column is on and locked */
  get forced(): string | null {
    return this.hasSamples && this.barcodes === 'original' && this.samples.length > 1 && this.info.label ? this.info.label : null;
  }
  isOn(col: string) {
    return col === this.forced || this.cols.includes(col);
  }
  get showFilter() {
    return this.info.columns.length > TX_FILTER_ABOVE;
  }
  /** the columns the list shows (the filter, case-insensitive) */
  get shownCols() {
    const q = this.showFilter ? this.filter.trim().toLowerCase() : '';
    return q ? this.info.columns.filter((c) => c.toLowerCase().includes(q)) : this.info.columns;
  }
  get defaultName() {
    const what = this.table === 'obs' ? 'cells' : 'genes';
    if (this.hasSamples && this.samples.length === 1) return `${safe(this.samples[0])}_${what}.csv`;
    return `${baseName(this.info.name)}_${what}.csv`;
  }
  get fileName() {
    return this.typed ?? this.defaultName;
  }
  /** why Export is off: a step running, nothing to export, no column */
  get blocked(): string {
    if (steps.busy) return TX_TEXT.busy;
    if (!this.rowCount) return TX_TEXT.noRows;
    if (!this.chosen.length) return TX_TEXT.noCols;
    return '';
  }

  setRows(c: 'shown' | 'all') {
    this.rowsChoice = c;
  }
  toggleSample(v: string, on: boolean) {
    const set = new Set(this.samples.filter((s) => s !== v));
    if (on) set.add(v);
    this.samples = this.info.samples.map((s) => s.value).filter((s) => set.has(s));
  }
  setAllSamples(on: boolean) {
    this.samples = on ? this.info.samples.map((s) => s.value) : [];
  }
  toggleCol(c: string, on: boolean) {
    if (c === this.forced) return;
    const set = new Set(this.cols.filter((x) => x !== c));
    if (on) set.add(c);
    this.cols = this.info.columns.filter((x) => set.has(x));
  }
  /** All / None: the shown (filtered) columns only */
  setCols(on: boolean) {
    const shown = new Set(this.shownCols);
    const set = new Set(this.cols.filter((c) => !shown.has(c)));
    if (on) for (const c of shown) set.add(c);
    this.cols = this.info.columns.filter((x) => set.has(x));
  }
  setBarcodes(b: 'original' | 'merged') {
    if (b === 'original' && !this.info.original) return;
    this.barcodes = b;
  }
  setName(v: string) {
    this.typed = v;
  }

  /** what table.export_csv gets */
  params() {
    return {
      table: this.table,
      rows: this.searched ? this.rowsChoice : ('all' as const),
      query: this.view.query,
      sort: this.view.sort,
      desc: this.view.desc,
      scope: this.view.visible,
      samples: this.hasSamples && !this.allSamples ? [...this.samples] : null,
      columns: this.chosen,
      barcodes: this.merged ? this.barcodes : ('merged' as const),
      ...(this.view.tag ? { tag: this.view.tag } : {}),
      ...(this.view.status ? { status: this.view.status } : {}),
    };
  }
}

class TableExport {
  form = $state<TableExportForm | null>(null);
  opening = $state(false);

  async open(table: Frame) {
    if (this.opening || this.form) return;
    this.opening = true;
    const v = tables.views[table];
    const tag = tables.genesTag(table);
    const status = tables.genesStatus(table);
    const filter = { ...(tag ? { tag } : {}), ...(status ? { status } : {}) };
    const view: TableView = { query: v.q.trim() || null, sort: v.sort, desc: v.desc, visible: tables.shownColumns(table), ...filter };
    try {
      this.form = new TableExportForm(table, await runtime.backend.call('table.export_info', { table, query: view.query, scope: view.visible, ...filter }), view);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Can't export the ${table === 'obs' ? 'cells' : 'genes'} table · ${err.message.split('\n')[0]}`);
    } finally {
      this.opening = false;
    }
  }

  close() {
    this.form = null;
  }

  async download() {
    const f = this.form;
    if (!f || f.busy || f.blocked) return;
    f.busy = true;
    try {
      const r = await runtime.backend.call('table.export_csv', f.params());
      const name = f.fileName.trim() || f.defaultName;
      saveText(/\.csv$/i.test(name) ? name : `${name}.csv`, r.text, 'text/csv');
      toasts.push('info', `${f.table === 'obs' ? 'Cells' : 'Genes'} table saved · ${fmtCount(r.rows, 'row')}`);
      if (this.form === f) this.form = null;
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Export failed · ${err.type}: ${err.message.split('\n')[0]}`);
    } finally {
      f.busy = false;
    }
  }
}

export const tableExport = new TableExport();
