// Make gene table (docs/contracts/gene-info.md §2): a GFF3 / GTF made into a gene table (one row per feature, its ID and
// the chosen attributes). File-level, not in History: it doesn't touch the dataset. The backend reads the file
// (gene_table.scan / preview / make: sclab_web.gene_info, the mock's mockGeneInfo.ts); the table is saved to the
// backend's library (files.add, kind gene_table) with its source in the file's meta (files.set_meta: name, fingerprint,
// options; the Files details popover shows it) and the source's genome tags.
//
// The dialog (ui/geneinfo/MakeGeneTableDialog.svelte) is opened through geneInfoUi.openMake (Files' ⋯ menu, Attach gene
// info's "From GFF/GTF…", Add gene info); its state is one MakeGeneTable per opening (geneTable.of).
import type { GeneTablePreview, GeneTableScan } from '../backend/protocol';
import { mbPair, type FileMeta, type LibraryFile } from '../files';
import { fmtInt } from './clock.svelte';
import { dataset } from './dataset.svelte';
import { files } from './files.svelte';
import { filesPanel, makeSources } from './filesPanel.svelte';
export { isGffName } from './filesPanel.svelte';
import { geneInfoUi, type MakeSource } from './geneInfo.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

/** The dialog's strings: the spec's verbatim; "invented" where the spec gave none. */
export const GENE_TABLE_TEXT = {
  title: 'Make gene table',
  feature: 'Feature type',
  /** "gene · 8,322" */
  featureOpt: (type: string, count: number) => `${type} · ${fmtInt(count)}`,
  idFrom: 'ID from',
  /** "ID · TGME49_200010" */
  idOpt: (key: string, sample: string) => (sample ? `${key} · ${sample}` : key),
  /** "1,203 repeats · the first row is kept" */
  repeats: (n: number) => `${fmtInt(n)} ${n === 1 ? 'repeat' : 'repeats'} · the first row is kept`,
  columns: 'Columns',
  /** "Name · 98%" */
  colOpt: (key: string, filled: number) => `${key} · ${Math.round(filled * 100)}%`,
  location: 'Location',
  locationTip: 'seqid, start, end, strand', // invented (the spec's parenthesis)
  preview: 'Preview', // invented
  /** "8,322 rows" under the preview */
  rows: (n: number) => `${fmtInt(n)} ${n === 1 ? 'row' : 'rows'}`, // invented
  noRows: 'No rows · try another feature type or ID', // invented
  fileName: 'File name', // invented
  nameRequired: 'Name required', // invented (as Files' rename)
  cancel: 'Cancel',
  save: 'Save table',
  saveAttach: 'Save and attach',
  /** "Reading 120 of 340 MB" */
  reading: (done: number, total: number) => `Reading ${mbPair(done, total)}`,
  readingLabel: 'Reading',
  /** "Can't read toxo.gff · <detail>" */
  cantRead: (name: string, detail: string) => `Can't read ${name} · ${detail}`,
  cantSave: (name: string, detail: string) => `Can't save ${name} · ${detail}`, // invented
  saved: (name: string) => `Saved ${name}`, // invented
  // no source given: choose one (invented)
  pick: 'GFF/GTF file', // invented
  noSources: 'No GFF/GTF files · add one in Files', // invented
  close: 'Close', // invented
  // Files: the ⋯ menu, the details popover
  menu: 'Make gene table…',
  madeFrom: 'Made from', // invented: the popover's label of a gene table's source
  /** "gene · ID from ID · Name, description · Location" */
  sourceOpts: (s: NonNullable<FileMeta['source']>) => [s.feature, `ID from ${s.id_from}`, s.columns.join(', '), s.location ? 'Location' : ''].filter(Boolean).join(' · '), // invented
  hostedFrom: 'Source', // invented: the popover's label of a hosted table
  /** "ToxoDB 68 · ME49" */
  hostedName: (h: NonNullable<FileMeta['hosted']>) => h.name || `${h.source} ${h.release} · ${h.genome}`,
};
const G = GENE_TABLE_TEXT;

const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];
const MB = 1024 * 1024;

/** Tests: the size from which "Reading …" shows (small files are read at once) */
export const GENE_TABLE_LIMITS = { reading: 4 * MB, debounceMs: 150 };

export class MakeGeneTable {
  source = $state.raw<MakeSource | null>(null);
  scan = $state.raw<GeneTableScan | null>(null);
  feature = $state('');
  idFrom = $state('');
  columns = $state.raw<string[]>([]);
  location = $state(false);
  preview = $state.raw<GeneTablePreview | null>(null);
  name = $state('');
  /** what's running: reading the file (scan), the preview, the table (Save) */
  busy = $state<'scan' | 'preview' | 'make' | 'save' | null>(null);
  progress = $state.raw<{ done: number; total: number } | null>(null);
  error = $state('');
  nameError = $state('');
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    source: MakeSource | null,
    readonly fromAttach: boolean,
  ) {
    this.source = source;
    if (source) this.name = defaultTableName(source.name);
  }

  /** no source given: the GFF / GTF files the backend can read */
  get choices(): MakeSource[] {
    return makeSources();
  }

  /** the feature types, the most first */
  get features(): GeneTableScan['features'] {
    return this.scan?.features ?? [];
  }

  /** the chosen feature type's attributes */
  get attributes(): GeneTableScan['attributes'][string] {
    return this.scan?.attributes[this.feature] ?? [];
  }

  /** Columns: the attributes but the ID */
  get columnChoices(): GeneTableScan['attributes'][string] {
    return this.attributes.filter((a) => a.key !== this.idFrom);
  }

  /** Save and attach: only with a dataset open */
  get canAttach(): boolean {
    return !!dataset.summary;
  }

  get canSave(): boolean {
    return !!this.source && !!this.scan && !!this.idFrom && !this.busy && !this.error && !!this.preview?.n_rows;
  }

  /** "Reading 120 of 340 MB": a large file being read */
  get reading(): string {
    const p = this.progress;
    return this.busy && this.busy !== 'save' && p && p.total >= GENE_TABLE_LIMITS.reading ? G.reading(p.done, p.total) : '';
  }

  get readingPct(): number {
    const p = this.progress;
    return p && p.total ? (100 * p.done) / p.total : 0;
  }

  /** the amber repeats line */
  get repeats(): string {
    return this.preview?.repeats ? G.repeats(this.preview.repeats) : '';
  }

  private onEvent = (ev: { type: string; done?: number; total?: number }) => {
    if (ev.type === 'progress' && typeof ev.total === 'number') this.progress = { done: ev.done ?? 0, total: ev.total };
  };

  private fail(e: unknown) {
    this.error = G.cantRead(this.source?.name ?? '', firstLine(e));
  }

  /** Read the source: its feature types and attributes; the defaults; the preview. */
  async start() {
    const src = this.source;
    if (!src) return;
    const k = ++this.seq;
    this.error = '';
    this.scan = null;
    this.preview = null;
    this.busy = 'scan';
    this.progress = null;
    try {
      const s = await runtime.backend.call('gene_table.scan', { path: src.path }, { onEvent: this.onEvent });
      if (k !== this.seq) return;
      this.scan = s;
      this.setFeature(s.default_feature, false);
      await this.runPreview(k);
    } catch (e) {
      if (k === this.seq) {
        this.fail(e);
        this.busy = null;
      }
    }
  }

  /** The picker: read this file. */
  pick(src: MakeSource) {
    this.source = src;
    this.name = defaultTableName(src.name);
    this.nameError = '';
    void this.start();
  }

  /** Feature type: its default ID, its columns filled in over half the rows. A type the scan has no attributes for yet
   *  (a real backend reads them per type) is asked for first. */
  setFeature(type: string, refresh = true) {
    this.feature = type;
    if (this.scan && !this.scan.attributes[type]) {
      void this.loadAttributes(type, refresh);
      return;
    }
    this.applyFeature(type, refresh);
  }

  private async loadAttributes(type: string, refresh: boolean) {
    const src = this.source;
    if (!src) return;
    const k = ++this.seq;
    clearTimeout(this.timer);
    this.error = '';
    this.preview = null;
    this.busy = 'scan';
    this.progress = null;
    try {
      const s = await runtime.backend.call('gene_table.scan', { path: src.path, feature: type }, { onEvent: this.onEvent });
      if (k !== this.seq) return;
      this.scan = s;
      this.applyFeature(type, false);
      if (refresh) await this.runPreview(k);
      else this.busy = null;
    } catch (e) {
      if (k === this.seq) {
        this.fail(e);
        this.busy = null;
      }
    }
  }

  private applyFeature(type: string, refresh: boolean) {
    const attrs = this.scan?.attributes[type] ?? [];
    this.idFrom = this.scan?.id_default[type] ?? attrs[0]?.key ?? '';
    this.columns = attrs.filter((a) => a.key !== this.idFrom && a.filled > 0.5).map((a) => a.key);
    if (refresh) this.schedule();
  }

  setIdFrom(key: string) {
    this.idFrom = key;
    this.columns = this.columns.filter((c) => c !== key);
    this.schedule();
  }

  toggleColumn(key: string) {
    this.columns = this.columns.includes(key) ? this.columns.filter((c) => c !== key) : this.attributes.map((a) => a.key).filter((c) => c === key || this.columns.includes(c));
    this.schedule();
  }

  setLocation(on: boolean) {
    this.location = on;
    this.schedule();
  }

  setName(name: string) {
    this.name = name;
    this.nameError = '';
  }

  private get options() {
    return { path: this.source!.path, feature: this.feature, id_from: this.idFrom, columns: [...this.columns], location: this.location };
  }

  /** the preview again, after a pause (a newer change wins) */
  schedule() {
    clearTimeout(this.timer);
    const k = ++this.seq;
    this.timer = setTimeout(() => void this.runPreview(k), GENE_TABLE_LIMITS.debounceMs);
  }

  private async runPreview(k: number) {
    if (!this.source || !this.scan) return;
    this.busy = 'preview';
    this.error = '';
    try {
      const p = await runtime.backend.call('gene_table.preview', this.options, { onEvent: this.onEvent });
      if (k !== this.seq) return;
      this.preview = p;
    } catch (e) {
      if (k !== this.seq) return;
      this.preview = null;
      this.fail(e);
    }
    this.busy = null;
  }

  /** Save table (and attach: Attach gene info opens with it picked). The table, its source, the source's tags. */
  async save(attach = false): Promise<LibraryFile | null> {
    const src = this.source;
    if (!src || !this.scan || this.busy) return null;
    const name = this.name.trim();
    if (!name) {
      this.nameError = G.nameRequired;
      return null;
    }
    clearTimeout(this.timer);
    const k = ++this.seq;
    const opts = this.options;
    this.busy = 'make';
    this.error = '';
    this.progress = null;
    let text: string;
    try {
      text = (await runtime.backend.call('gene_table.make', opts, { onEvent: this.onEvent })).text;
    } catch (e) {
      if (k === this.seq) {
        this.fail(e);
        this.busy = null;
      }
      return null;
    }
    this.busy = 'save';
    try {
      let file = (await files.call('files.add', { file: new File([text], name, { type: 'text/tab-separated-values' }), name, kind: 'gene_table' })).file;
      const meta: FileMeta = { ...(file.meta ?? {}), source: { name: src.name, sha256: src.sha256, feature: opts.feature, id_from: opts.id_from, columns: opts.columns, location: opts.location } };
      file = (await files.call('files.set_meta', { sha256: file.sha256, meta })).file;
      if (src.tags.length && !file.organisms?.length) file = (await files.call('files.set_organisms', { sha256: file.sha256, organisms: [...src.tags] })).file;
      await files.load();
      if (filesPanel.browser !== files) void filesPanel.refresh();
      this.busy = null;
      toasts.push('success', G.saved(file.name));
      // opened from a field that takes the table (the Genomes page's Gene table)
      geneInfoUi.make?.onMade?.(file.path);
      if (attach) geneInfoUi.openAttach(file.path);
      else {
        if (this.fromAttach) geneInfoUi.pickTable(file.path);
        geneInfoUi.closeMake();
      }
      return file;
    } catch (e) {
      this.busy = null;
      this.error = G.cantSave(name, firstLine(e));
      return null;
    }
  }

  /** Cancel, Escape */
  close() {
    clearTimeout(this.timer);
    this.seq++;
    geneInfoUi.closeMake();
  }
}

/** "<source>_genes.tsv" (toxo.gff3.gz → toxo_genes.tsv) */
export const defaultTableName = (source: string) => `${source.replace(/\.gz$/i, '').replace(/\.(gff3?|gtf)$/i, '') || 'genes'}_genes.tsv`;

class GeneTableDialogs {
  private open = new WeakMap<object, MakeGeneTable>();

  /** The dialog's state for this opening of Make gene table (geneInfoUi.make); read on the first call. */
  of(make: { source: MakeSource | null; fromAttach: boolean }): MakeGeneTable {
    let d = this.open.get(make);
    if (!d) {
      d = new MakeGeneTable(make.source, make.fromAttach);
      this.open.set(make, d);
      const started = d;
      if (make.source) queueMicrotask(() => void started.start());
    }
    return d;
  }
}

export const geneTable = new GeneTableDialogs();
