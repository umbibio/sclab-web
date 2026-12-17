// Export cells table (docs/contracts/feedback-2026-12-17-ui.md §2): the Cells tab's Export… dialog. Samples (a merged
// dataset: its label column's values, with their cells, and All), Columns (All / None, a filter above 12; the barcode
// always first), Barcodes Original | Merged (merged only; Original by default when the merge kept them), the file name
// ("<dataset>_cells.csv", "<sample>_cells.csv" for one sample, until edited). Python writes the CSV
// (cells.export_csv, sclab_web.cells_export); the download goes the way the Cells table's CSV does.
import type { CellsExportInfo } from '../backend';
import { baseName, saveText } from '../download';
import { fmtCount } from '../nb';
import { fmtInt } from './clock.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

export const CX_TEXT = {
  title: 'Export cells table',
  open: 'Export…',
  samples: 'Samples',
  columns: 'Columns',
  barcodes: 'Barcodes',
  all: 'All',
  none: 'None',
  barcode: 'barcode',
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
  download: 'Download',
  noSample: 'Choose at least one sample',
  busy: 'Step running',
} as const;

/** Columns above this many get a filter field. */
export const CX_FILTER_ABOVE = 12;

/** "3 of 5 samples · 8,200 cells" */
export const samplesSummary = (k: number, n: number, cells: number) => `${fmtInt(k)} of ${fmtInt(n)} ${n === 1 ? 'sample' : 'samples'} · ${fmtCount(cells, 'cell')}`;

/** A file name of a sample value (a "/" can't be in one). */
const safe = (s: string) => s.replace(/[\\/]/g, '_').trim() || 'sample';

export class CellsExportForm {
  readonly info: CellsExportInfo;
  /** chosen sample values, in the info's order */
  samples = $state<string[]>([]);
  /** chosen columns (the barcode is not one), in the info's order */
  cols = $state<string[]>([]);
  filter = $state('');
  barcodes = $state<'original' | 'merged'>('merged');
  /** the typed file name; null: follow the default */
  typed = $state<string | null>(null);
  busy = $state(false);

  constructor(info: CellsExportInfo) {
    this.info = info;
    this.samples = info.samples.map((s) => s.value);
    this.cols = [...info.columns];
    this.barcodes = info.merged && info.original ? 'original' : 'merged';
  }

  /** a merged dataset: Barcodes shows */
  get merged() {
    return this.info.merged;
  }
  /** its samples are known (the label column is there): Samples shows */
  get hasSamples() {
    return this.info.merged && this.info.samples.length > 0;
  }
  get cells() {
    return this.hasSamples ? this.info.samples.filter((s) => this.samples.includes(s.value)).reduce((t, s) => t + s.n, 0) : 0;
  }
  get summary() {
    return samplesSummary(this.samples.length, this.info.samples.length, this.cells);
  }
  get allSamples() {
    return this.samples.length === this.info.samples.length;
  }
  /** with Original and more than one sample, the label column is on and locked */
  get forced(): string | null {
    return this.hasSamples && this.barcodes === 'original' && this.samples.length > 1 && this.info.label ? this.info.label : null;
  }
  isOn(col: string) {
    return col === this.forced || this.cols.includes(col);
  }
  get showFilter() {
    return this.info.columns.length > CX_FILTER_ABOVE;
  }
  /** the columns the list shows (the filter, case-insensitive) */
  get shownCols() {
    const q = this.showFilter ? this.filter.trim().toLowerCase() : '';
    return q ? this.info.columns.filter((c) => c.toLowerCase().includes(q)) : this.info.columns;
  }
  get defaultName() {
    if (this.hasSamples && this.samples.length === 1) return `${safe(this.samples[0])}_cells.csv`;
    return `${baseName(this.info.name)}_cells.csv`;
  }
  get fileName() {
    return this.typed ?? this.defaultName;
  }
  get blocked(): string {
    if (steps.busy) return CX_TEXT.busy;
    if (this.hasSamples && !this.samples.length) return CX_TEXT.noSample;
    return '';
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

  /** what cells.export_csv gets */
  params() {
    const cols = this.info.columns.filter((c) => this.isOn(c));
    return {
      samples: this.hasSamples && !this.allSamples ? [...this.samples] : null,
      columns: cols,
      barcodes: this.merged ? this.barcodes : ('merged' as const),
    };
  }
}

class CellsExport {
  form = $state<CellsExportForm | null>(null);
  opening = $state(false);

  async open() {
    if (this.opening || this.form) return;
    this.opening = true;
    try {
      this.form = new CellsExportForm(await runtime.backend.call('cells.export_info', {}));
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Can't save the cells table · ${err.message.split('\n')[0]}`);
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
      const r = await runtime.backend.call('cells.export_csv', f.params());
      const name = f.fileName.trim() || f.defaultName;
      saveText(/\.csv$/i.test(name) ? name : `${name}.csv`, r.text, 'text/csv');
      toasts.push('info', `Cells table saved · ${fmtCount(r.rows, 'row')}`);
      if (this.form === f) this.form = null;
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', `Export failed · ${err.type}: ${err.message.split('\n')[0]}`);
    } finally {
      f.busy = false;
    }
  }
}

export const cellsExport = new CellsExport();
