// Make gene table (docs/contracts/gene-info.md §2): a GFF3 / GTF made into a gene table (one row per feature, its ID and
// the chosen attributes). File-level, not in History: it doesn't touch the dataset. The backend reads the file
// (gene_table.scan / preview / make: sclab_web.gene_info, the mock's mockGeneInfo.ts); the table is saved to the
// backend's library (files.add, kind gene_table) with its source in the file's meta (files.set_meta: name, fingerprint,
// options; the Files details popover shows it) and the source's genome tags.
//
// The dialog (ui/geneinfo/MakeGeneTableDialog.svelte) is opened through geneInfoUi.openMake (Files' ⋯ menu, Attach gene
// info's "From GFF/GTF…", Add gene info); its state is one MakeGeneTable per opening (geneTable.of).
import type { GeneTableDescription, GeneTablePreview, GeneTableScan } from '../backend/protocol';
import { mbPair, type FileMeta, type LibraryFile } from '../files';
import { GENOMES_TEXT, genomeById, genomeOfSniff, tagId, tagIds, toSclab, type AnnotationEntry, type ResolvedAnnotation, type ResolvedGenome } from '../genomes';
import { fmtInt } from './clock.svelte';
import { dataset } from './dataset.svelte';
import { files } from './files.svelte';
import { filesPanel, makeSources } from './filesPanel.svelte';
import { GenomeDraft, genomeForm, genomeStore, sniffFile } from './genomes.svelte';
export { isGffName } from './filesPanel.svelte';
import { geneInfoUi, type MakeSource } from './geneInfo.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

/** "ID from": the longest sample an option shows (characters, the ellipsis included) */
export const ID_SAMPLE_MAX = 24;

/** The dialog's strings: the spec's verbatim; "invented" where the spec gave none. */
export const GENE_TABLE_TEXT = {
  title: 'Make gene table',
  feature: 'Feature type',
  /** "gene · 8,322" */
  featureOpt: (type: string, count: number) => `${type} · ${fmtInt(count)}`,
  idFrom: 'ID from',
  /** "ID · TGME49_200010": the sample one line, cut with an ellipsis */
  idOpt: (key: string, sample: string) => {
    const one = sample.replace(/\s+/g, ' ').trim();
    return one ? `${key} · ${one.length > ID_SAMPLE_MAX ? `${one.slice(0, ID_SAMPLE_MAX - 1).trimEnd()}…` : one}` : key;
  },
  /** "1,203 repeats · the first row is kept" */
  repeats: (n: number) => `${fmtInt(n)} ${n === 1 ? 'repeat' : 'repeats'} · the first row is kept`,
  columns: 'Columns',
  /** "Name · 98%" */
  colOpt: (key: string, filled: number) => `${key} · ${Math.round(filled * 100)}%`,
  /** the normalized Description row: "Description · 76%", then muted "from description" / "from product (mRNA)" /
   *  "from gene_description" (the source as the backend reads it) */
  description: 'Description',
  descFrom: (source: string) => `from ${source}`,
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
  /** "Saved TGME49_genes.tsv · linked to ToxoDB 68" */
  savedLinked: (name: string, release: string) => `Saved ${name} · linked to ${release}`,
  // the Genome and Release fields (docs/contracts/genomes.md, "Make gene table")
  genome: 'Genome',
  noGenome: 'None', // invented (the empty choice)
  addGenome: GENOMES_TEXT.addGenomeEllipsis,
  suggestTip: 'Suggested · from the file header',
  release: 'Release',
  releaseHint: "The table becomes this release's gene table",
  /** "ToxoDB 68 already has a gene table · replace the link?" with Cancel / Replace */
  replaceConfirm: (release: string) => `${release} already has a gene table · replace the link?`,
  replace: 'Replace',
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

/** A source file's head as the sniff reads it: a library file's (a .gz one whole when small, to decompress), a server
 *  file's (plain only); null when it can't be read. */
async function headOf(src: MakeSource): Promise<(Blob & { name: string }) | null> {
  const gz = /\.gz$/i.test(src.name);
  try {
    if (src.server) {
      if (gz) return null;
      const text = await filesPanel.server?.head(src.path, 256 * 1024);
      return text == null ? null : Object.assign(new Blob([text]), { name: src.name });
    }
    if (!src.sha256) return null;
    if (gz) {
      if ((files.list.find((f) => f.sha256 === src.sha256)?.size ?? Infinity) > 32 * 1024 * 1024) return null;
      return Object.assign(new Blob([(await files.call('files.read', { sha256: src.sha256 })).bytes as BlobPart]), { name: src.name });
    }
    return Object.assign(new Blob([(await files.call('files.head', { sha256: src.sha256 })).text]), { name: src.name });
  } catch {
    return null;
  }
}

/** The normalized Description's column (gene_info.py): its key in Columns and its name in the saved table. */
export const DESCRIPTION = 'description';

/** A Columns checklist row: an attribute, or the Description (with its `source`). */
export type ColumnChoice = GeneTableScan['attributes'][string][number] & { source?: string | null };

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
  /** Genome: a registry genome's id ('' none); the suggestion from the file header (dashed until clicked) */
  genome = $state('');
  suggest = $state('');
  /** Release: the typed or chosen name */
  release = $state('');
  /** Save with a release that already has a gene table: asks first (Cancel / Replace) */
  confirm = $state.raw<{ release: string; attach: boolean } | null>(null);
  private releaseHint = '';
  private releaseTouched = false;
  private sniffed: { build: string | null } | null = null;
  private srcSeq = 0;
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    source: MakeSource | null,
    readonly fromAttach: boolean,
  ) {
    if (source) this.setSource(source);
  }

  /** The file a table is made from: its name, its genome tag (the Genome field's prefill), its header's guess. */
  private setSource(src: MakeSource) {
    this.source = src;
    this.name = defaultTableName(src.name);
    this.genome = tagIds(src.tags, genomeStore.reg).find((t) => genomeById(genomeStore.reg, t) && !genomeById(genomeStore.reg, t)!.organism_level) ?? '';
    this.suggest = '';
    this.release = '';
    this.releaseHint = '';
    this.releaseTouched = false;
    this.sniffed = null;
    this.confirm = null;
    void this.sniff(src);
  }

  /** The header's guess: sclab's sniff_annotation (the JS one without Python): the dashed Genome suggestion, the Release's prefill. */
  private async sniff(src: MakeSource) {
    const k = ++this.srcSeq;
    const head = await headOf(src);
    if (!head || k !== this.srcSeq) return;
    try {
      const { sniff } = await sniffFile(head);
      if (k !== this.srcSeq) return;
      this.sniffed = { build: sniff.build };
      this.releaseHint = sniff.release ?? '';
      if (!this.genome) this.suggest = genomeOfSniff(genomeStore.reg, sniff)?.id ?? '';
      this.prefillRelease();
    } catch {
      /* no suggestion */
    }
  }

  private prefillRelease() {
    if (this.genome && this.releaseHint && !this.release && !this.releaseTouched) this.release = this.existingNamed(this.releaseHint)?.release ?? this.releaseHint;
  }

  /** the Genome select's groups: the registry's genomes under their organisms (the user's first) */
  get genomeGroups(): { organism: string; genomes: ResolvedGenome[] }[] {
    const reg = genomeStore.reg;
    return reg.organisms.map((o) => ({ organism: o.name, genomes: reg.genomes.filter((g) => g.organism === o.id && !g.organism_level) })).filter((x) => x.genomes.length);
  }

  /** the suggested genome's name ('' none, or a genome is chosen) */
  get suggestName(): string {
    return !this.genome && this.suggest ? (genomeById(genomeStore.reg, this.suggest)?.name ?? '') : '';
  }

  /** the chosen genome's annotation releases */
  get releases(): ResolvedAnnotation[] {
    return this.genome ? genomeStore.reg.annotations.filter((a) => a.genome === this.genome) : [];
  }

  private existingNamed(name: string): ResolvedAnnotation | null {
    const low = name.trim().toLowerCase();
    return low ? (this.releases.find((a) => a.release.toLowerCase() === low) ?? null) : null;
  }

  /** the typed Release is one the genome has */
  get existingRelease(): ResolvedAnnotation | null {
    return this.existingNamed(this.release);
  }

  /** Genome chosen (the select, the suggestion, Add genome…): Release starts again (disabled with no genome). */
  setGenome(id: string) {
    this.genome = id;
    this.suggest = '';
    this.release = '';
    this.releaseTouched = false;
    this.confirm = null;
    this.prefillRelease();
  }

  setRelease(text: string) {
    this.release = text;
    this.releaseTouched = true;
    this.confirm = null;
  }

  /** "Add genome…": the genome form as a dialog; the new genome is chosen here. */
  addGenome() {
    genomeForm.open(this.sniffed?.build ?? '', (id) => this.setGenome(id));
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

  /** the attributes that feed the chosen feature type's Description (description, gene_description) */
  private get fed(): Set<string> {
    return new Set(this.scan?.description?.[this.feature]?.keys ?? []);
  }

  /** "ID from": the attributes but the ones the Description is read from */
  get idChoices(): GeneTableScan['attributes'][string] {
    const fed = this.fed;
    return this.attributes.filter((a) => !fed.has(a.key));
  }

  /** the chosen feature type's normalized Description (null: no row has one, or its attribute is the ID) */
  get description(): GeneTableDescription | null {
    const d = this.scan?.description?.[this.feature] ?? null;
    return d && this.idFrom !== DESCRIPTION ? d : null;
  }

  /** Columns: the attributes but the ID and those that feed the Description, then the Description row (key
   *  `description`, its `source`), whatever the source */
  get columnChoices(): ColumnChoice[] {
    const d = this.description;
    const fed = new Set(d?.keys ?? []);
    const attrs: ColumnChoice[] = this.attributes.filter((a) => a.key !== this.idFrom && !fed.has(a.key));
    return d ? [...attrs, { key: DESCRIPTION, filled: d.filled, sample: d.sample, source: d.source }] : attrs;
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
    this.setSource(src);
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
    const ids = this.idChoices;
    const def = this.scan?.id_default[type];
    this.idFrom = (def && ids.some((a) => a.key === def) ? def : ids[0]?.key) ?? '';
    this.columns = this.columnChoices.filter((a) => a.filled > 0.5).map((a) => a.key);
    if (refresh) this.schedule();
  }

  setIdFrom(key: string) {
    this.idFrom = key;
    this.columns = this.columns.filter((c) => c !== key);
    this.schedule();
  }

  toggleColumn(key: string) {
    this.columns = this.columns.includes(key) ? this.columns.filter((c) => c !== key) : this.columnChoices.map((a) => a.key).filter((c) => c === key || this.columns.includes(c));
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
  async save(attach = false, confirmed = false): Promise<LibraryFile | null> {
    const src = this.source;
    if (!src || !this.scan || this.busy) return null;
    const name = this.name.trim();
    if (!name) {
      this.nameError = G.nameRequired;
      return null;
    }
    // a release that already has a gene table: replace the link? (the old file stays in Files)
    const ex = this.existingRelease;
    if (!confirmed && this.genome && ex?.table) {
      this.confirm = { release: ex.release, attach };
      return null;
    }
    this.confirm = null;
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
      // the genome chosen; else the source's plain-text tags (a registry genome cleared here stays off)
      const tags = this.genome ? [this.genome] : src.tags.filter((t) => !genomeById(genomeStore.reg, tagId(t, genomeStore.reg)));
      if (tags.length && (this.genome ? file.organisms?.join() !== this.genome : !file.organisms?.length)) file = (await files.call('files.set_organisms', { sha256: file.sha256, organisms: tags })).file;
      const linked = await this.link(file.path);
      await files.load();
      if (filesPanel.browser !== files) void filesPanel.refresh();
      this.busy = null;
      toasts.push('success', linked ? G.savedLinked(file.name, linked) : G.saved(file.name));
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

  /** Release set: the table is that release's gene table (the release created when it's new, a built-in's kept as the
   *  user's entry of its id). The release's name, '' when not linked. */
  private async link(path: string): Promise<string> {
    const rel = this.release.trim();
    if (!this.genome || !rel) return '';
    const ex = this.existingRelease;
    const d = ex ? new GenomeDraft('annotations', toSclab('annotations', ex) as AnnotationEntry, false) : new GenomeDraft('annotations');
    d.genome = this.genome;
    if (!ex) d.release = rel;
    d.table = path;
    try {
      return (await d.commit()) ? (ex?.release ?? rel) : '';
    } catch {
      return '';
    }
  }

  /** Replace (the confirm) */
  confirmReplace() {
    const c = this.confirm;
    if (c) void this.save(c.attach, true);
  }

  cancelConfirm() {
    this.confirm = null;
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
