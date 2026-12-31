// The Genomes page, a reference library (layouts/genomes-library-mock.md; docs/contracts/genomes.md, "Reference
// library"): the library (Add genome, ⋯ Import library… / Export library…, the empty state, one row per reference), a
// reference's detail (its name, ⋯ Duplicate / Export… / Delete, Components with Add genome ▾ and Add extra sequences…,
// Gene sets QC | Enrichment with New gene set and Import… ▾), the Add genome assistant (Species · Assembly · Release ·
// Annotation), the gene set, extra sequences and GAF file dialogs, the confirms. Rules: src/lib/references.ts; the
// store: state/references.svelte.ts (sclab's references and gene sets through the backend); the registry:
// state/genomes.svelte.ts.
import { saveText } from '../download';
import { libRef } from '../files';
import {
  annotationById,
  derivedBuildRegex,
  genomeById,
  newId,
  toSclab,
  type AnnotationEntry,
  type GenomeEntry,
  type OrganismEntry,
  type Registry,
  type ResolvedGenome,
  type Section,
  type StrainEntry,
} from '../genomes';
import type { CallOptions } from '../backend/backend';
import {
  applyLibraryImport,
  assemblyName,
  autoName,
  compTag,
  COMMON_NAMES,
  componentLabel,
  componentView,
  exportLibrary,
  fastaNames,
  fileSlug,
  isCollection,
  GCA,
  GCF,
  newRefId,
  planLibraryImport,
  QC_PRESETS,
  refGenes,
  releasePresets,
  refSets,
  refSummary,
  REF_TEXT as T,
  SHORT_LIST,
  speciesSource,
  type Component,
  type GeneCheck,
  type GeneSet,
  type LibraryImport,
  type Reference,
} from '../references';
import { datasets } from './datasets.svelte';
import { datasetsPage } from './datasetsPage.svelte';
import { files } from './files.svelte';
import { FindGenes } from './geneFind.svelte';
import { GenesView, TermsView, type LevelView } from './genesView.svelte';
import { genomeStore } from './genomes.svelte';
import { library, readAnnotation, type ReadAnnotation } from './references.svelte';
import { toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];
const taken = (s: Section) => [...(genomeStore.reg[s] as { id: string }[]).map((e) => e.id), ...Object.keys(genomeStore.user.deleted ?? {})];

// ---------------------------------------------------------------- the assistant

export type StepIndex = 0 | 1 | 2 | 3;

interface Asm {
  strain: string;
  /** a registry strain's id ('' none or a new one) */
  strainId: string;
  asm: string;
  gca: string;
  gcf: string;
}

/** Add genome: Species · Assembly · Release · Annotation. Nothing downloads before a button; a file or URL is read on
 *  Choose file… / Read into a gene table (Files). Add genome writes the registry entries (a new species, strain,
 *  assembly, release) and adds the component: a new reference (from the library) or the open one's (New genome…). */
export class Assistant {
  step = $state<StepIndex>(0);
  query = $state('');
  /** an organism's id, 'free' (the typed name), '' none */
  sp = $state('');
  free = $state('');
  taxon = $state('');
  /** a registry genome's id, 'other', '' none */
  asm = $state('');
  o = $state({ strain: '', strainText: '', more: false, taxon: '', aliases: '', name: '', gca: '', gcf: '' });
  /** a release name of the registry, 'other', '' none */
  rel = $state('');
  relText = $state('');
  ann = $state<'file' | 'url' | 'download'>('file');
  url = $state('');
  fileName = $state('');
  read = $state.raw<(ReadAnnotation & { url?: string }) | null>(null);
  busy = $state(false);
  error = $state('');
  name = $state('');
  /** the QC gene sets unticked (by name; all ticked by default) */
  qcOff = $state<string[]>([]);
  private named = false;

  constructor(readonly from: 'lib' | 'ref') {}

  private get reg(): Registry {
    return genomeStore.reg;
  }

  // ---- Species
  /** up to 5 species matching the search (name or common name); without one the user's, then the spec's short list.
   *  The picked species always stays listed (first, when the search would leave it out). */
  get matches(): { id: string; name: string; common: string }[] {
    const q = this.query.trim().toLowerCase();
    const rank = (o: { id: string; source_kind?: string }) => (o.source_kind !== 'preset' ? -1 : SHORT_LIST.includes(o.id) ? SHORT_LIST.indexOf(o.id) : SHORT_LIST.length);
    const all = this.reg.organisms.map((o) => ({ id: o.id, name: o.name, common: COMMON_NAMES[o.id] ?? '', rank: rank(o) }));
    const hits = q ? all.filter((o) => o.name.toLowerCase().includes(q) || o.common.includes(q)) : [...all].sort((a, b) => a.rank - b.rank);
    let out = hits.slice(0, 5);
    const picked = all.find((o) => o.id === this.sp);
    if (picked && !out.includes(picked)) out = [picked, ...out].slice(0, 5);
    return out.map(({ id, name, common }) => ({ id, name, common }));
  }
  get hasFree(): boolean {
    const q = this.query.trim().toLowerCase();
    return !!q && !this.reg.organisms.some((o) => o.name.toLowerCase() === q);
  }
  get speciesName(): string {
    return this.sp === 'free' ? this.free : (this.reg.organisms.find((o) => o.id === this.sp)?.name ?? '');
  }
  get source(): '' | 'VEuPathDB' | 'Ensembl' {
    return this.sp && this.sp !== 'free' ? speciesSource(this.reg, this.sp) : '';
  }
  pickSpecies(id: string) {
    if (id === this.sp) return;
    const o = this.reg.organisms.find((x) => x.id === id);
    this.sp = id;
    this.free = '';
    this.taxon = o?.taxon_id ?? '';
    this.asm = '';
    this.rel = '';
    this.relText = '';
    this.reset();
  }
  pickFree() {
    this.sp = 'free';
    this.free = this.query.trim();
    this.taxon = '';
    this.asm = 'other';
    this.rel = 'other';
    this.relText = '';
    this.reset();
  }

  // ---- Assembly
  get genomes(): ResolvedGenome[] {
    return this.sp && this.sp !== 'free' ? this.reg.genomes.filter((g) => g.organism === this.sp && !g.organism_level) : [];
  }
  /** assemblies grouped under their strain ('' no strain label) */
  get groups(): { strain: string; rows: ResolvedGenome[] }[] {
    const out: { strain: string; rows: ResolvedGenome[] }[] = [];
    for (const g of this.genomes) {
      const s = g.strain_name ?? '';
      let grp = out.find((x) => x.strain === s);
      if (!grp) out.push((grp = { strain: s, rows: [] }));
      grp.rows.push(g);
    }
    return out;
  }
  /** the species' known strains (the Other… form's Strain select) */
  get strains(): { id: string; name: string }[] {
    return this.sp && this.sp !== 'free' ? this.reg.strains.filter((s) => s.organism === this.sp).map((s) => ({ id: s.id, name: s.name })) : [];
  }
  pickAsm(id: string) {
    this.asm = id;
    this.rel = '';
    this.reset();
  }
  setO(p: Partial<Assistant['o']>) {
    this.o = { ...this.o, ...p };
    this.reset();
  }
  get gcaError(): string {
    const t = this.o.gca.trim();
    return t && !GCA.test(t) ? T.badGca : '';
  }
  get gcfError(): string {
    const t = this.o.gcf.trim();
    return t && !GCF.test(t) ? T.badGcf : '';
  }
  get chosen(): Asm | null {
    if (this.asm === 'other') {
      const newStrain = this.o.strain === 'new';
      const strainName = newStrain ? this.o.strainText.trim() : (this.strains.find((s) => s.id === this.o.strain)?.name ?? '');
      return { strain: strainName, strainId: newStrain ? '' : this.o.strain, asm: this.o.name.trim(), gca: this.o.gca.trim(), gcf: this.o.gcf.trim() };
    }
    const g = genomeById(this.reg, this.asm);
    return g ? { strain: g.strain_name ?? '', strainId: g.strain ?? '', asm: assemblyName(g), gca: g.accession ?? '', gcf: g.refseq_accession ?? '' } : null;
  }

  // ---- Release
  /** the registry's releases of the assembly, then the built-in species' preset ("ToxoDB 68"); a new species: none */
  get releases(): string[] {
    if (!this.asm || this.sp === 'free') return [];
    const known = this.asm === 'other' ? [] : this.reg.annotations.filter((a) => a.genome === this.asm).map((a) => a.release);
    return [...new Set([...known, ...releasePresets(this.sp)])];
  }
  /** the Release field's placeholder */
  get releasePlaceholder(): string {
    return T.releasePlaceholder(this.sp === 'free' ? '' : this.source);
  }
  get release(): string {
    return this.rel === 'other' || !this.releases.length ? this.relText.trim() : this.rel;
  }
  get showRelText(): boolean {
    return !this.releases.length || this.rel === 'other';
  }
  pickRel(r: string) {
    this.rel = r;
    this.reset();
  }
  setRelText(t: string) {
    this.relText = t;
    this.reset();
  }

  // ---- Annotation
  /** the rows: GFF or GTF file, URL. Download from <source> (the spec's third row) stays hidden until sclab downloads
   *  annotations. */
  get annKinds(): { kind: 'file' | 'url' | 'download'; label: string; disabled: boolean }[] {
    return [
      { kind: 'file', label: T.gffFile, disabled: false },
      { kind: 'url', label: T.url, disabled: false },
    ];
  }
  /** the built-in species' standard QC gene sets, ticked unless unticked */
  get qcSets(): { name: string; rules: string[]; on: boolean }[] {
    return (this.sp === 'free' ? [] : (QC_PRESETS[this.sp] ?? [])).map((q) => ({ ...q, on: !this.qcOff.includes(q.name) }));
  }
  toggleQc(name: string) {
    this.qcOff = this.qcOff.includes(name) ? this.qcOff.filter((x) => x !== name) : [...this.qcOff, name];
  }
  setAnn(k: 'file' | 'url' | 'download') {
    const row = this.annKinds.find((a) => a.kind === k);
    if (!row || row.disabled) return;
    this.ann = k;
    this.read = null;
    this.error = '';
  }
  async chooseFile(f: Blob & { name: string }) {
    this.fileName = f.name;
    await this.doRead({ file: f });
  }
  async readUrl() {
    const url = this.url.trim();
    if (!url) return;
    await this.doRead({ url });
  }
  private async doRead(src: { file: Blob & { name: string } } | { url: string }) {
    this.busy = true;
    this.error = '';
    this.read = null;
    try {
      const r = await readAnnotation(src);
      this.read = 'url' in src ? { ...r, url: src.url } : r;
      if (!this.named) this.name = this.autoName;
    } catch (e) {
      this.error = T.cantRead('file' in src ? src.file.name : src.url.split('/').pop() || src.url, firstLine(e));
    } finally {
      this.busy = false;
    }
  }
  setName(t: string) {
    this.name = t;
    this.named = true;
  }

  get autoName(): string {
    const a = this.chosen;
    if (!a) return '';
    const src = this.sp === 'free' ? '' : this.source;
    return autoName(this.speciesName, compTag(a.strain, a.asm, src), this.release);
  }

  /** a change before Annotation: what was read goes */
  private reset() {
    this.read = null;
    this.error = '';
    if (!this.named) this.name = '';
  }

  // ---- steps
  valid(step: number): boolean {
    if (step === 0) return this.sp === 'free' ? !!this.free.trim() : !!this.reg.organisms.find((o) => o.id === this.sp);
    if (step === 1) {
      const a = this.chosen;
      if (!a || !a.asm) return false;
      if (this.asm !== 'other') return true;
      return GCA.test(a.gca) && !this.gcfError && (this.o.strain !== 'new' || !!a.strain);
    }
    if (step === 2) return !!this.release;
    return !!this.read && !!this.name.trim() && !this.busy;
  }
  /** the stepper: current, reached (clickable), later (disabled) */
  get stepView(): { label: string; current: boolean; reachable: boolean }[] {
    return T.steps.map((label, i) => ({ label, current: i === this.step, reachable: i < this.step || (i === this.step + 1 && this.valid(this.step)) }));
  }
  /** "Toxoplasma gondii · ME49 · TGA4" under the stepper from step 2 */
  get summary(): string {
    const parts: string[] = [];
    if (this.step >= 1 && this.speciesName) parts.push(this.speciesName);
    const a = this.chosen;
    if (this.step >= 2 && a) parts.push(...[a.strain, a.asm].filter(Boolean));
    if (this.step >= 3 && this.release) parts.push(this.release);
    return parts.join(' · ');
  }
  go(step: number) {
    if (step < 0 || step > 3) return;
    if (step > this.step && !Array.from({ length: step }, (_, i) => this.valid(i)).every(Boolean)) return;
    if (step >= 1 && !this.asm) this.asm = this.genomes[0]?.id ?? 'other';
    if (step >= 2 && !this.rel) this.rel = this.releases[0] ?? 'other';
    this.step = step as StepIndex;
    if (step === 3 && !this.named) this.name = this.autoName;
  }
  next() {
    if (this.valid(this.step)) this.go(this.step + 1);
  }
  back() {
    this.go(this.step - 1);
  }

  /** Add genome: the registry entries, then the component (a new reference, or the open one's). The component, or
   *  null when nothing was added. */
  async add(): Promise<Component | null> {
    if (!this.valid(3)) return null;
    const a = this.chosen!;
    const read = this.read!;
    let org = this.sp;
    if (this.sp === 'free') {
      org = newId('organisms', this.free, taken('organisms'));
      const o: OrganismEntry = { id: org, name: this.free.trim() };
      if (/^\d+$/.test(this.taxon.trim())) o.taxon_id = this.taxon.trim();
      await genomeStore.put('organisms', o);
    }
    let genome = this.asm;
    if (this.asm === 'other') {
      let strain = a.strainId;
      if (this.o.strain === 'new') {
        strain = newId('strains', a.strain, taken('strains'));
        const s: StrainEntry = { id: strain, name: a.strain, organism: org };
        if (/^\d+$/.test(this.o.taxon.trim())) s.taxon_id = this.o.taxon.trim();
        const aliases = this.o.aliases.split(',').map((x) => x.trim()).filter(Boolean);
        if (aliases.length) s.aliases = aliases;
        await genomeStore.put('strains', s);
      }
      genome = newId('genomes', a.asm, taken('genomes'));
      const g: GenomeEntry = { id: genome, name: a.asm, organism: org, accession: a.gca, build_regex: derivedBuildRegex(a.asm) };
      if (strain) g.strain = strain;
      if (a.gcf) g.refseq_accession = a.gcf;
      await genomeStore.put('genomes', g);
    }
    const ex = genomeStore.reg.annotations.find((x) => x.genome === genome && x.release === this.release);
    const ann: AnnotationEntry = ex ? { ...toSclab('annotations', ex), table: read.path } : { id: newId('annotations', this.release, taken('annotations')), genome, release: this.release, table: read.path };
    if (read.url) ann.url = read.url;
    await genomeStore.put('annotations', ann);
    return { genome, annotation: ann.id };
  }
}

// ---------------------------------------------------------------- the gene set dialog

/** "Load gene table" (the gene set dialog's Find genes, the genes view): the chosen file (a gene table, or a GFF / GTF
 *  made into one as the assistant does) kept in Files and set as the component's release's gene table. false: not
 *  loaded (a toast says why). */
export async function loadGeneTable(c: Component | null, f: Blob & { name: string }): Promise<boolean> {
  const id = c?.annotation;
  const ann = id ? annotationById(genomeStore.reg, id) : null;
  if (!ann) return false;
  try {
    let path: string;
    if (/\.(gff3?|gtf)(\.gz)?$/i.test(f.name)) path = (await readAnnotation({ file: f })).path;
    else {
      // the check reads the table as text: a .tsv.gz is kept unzipped
      let file = f;
      if (/\.gz$/i.test(f.name)) file = new File([await new Response(f.stream().pipeThrough(new DecompressionStream('gzip'))).blob()], f.name.slice(0, -3));
      path = (await files.call('files.add', { file, name: file.name, kind: 'gene_table' })).file.path;
      await files.load();
    }
    await genomeStore.put('annotations', { ...toSclab('annotations', ann), table: path });
    return true;
  } catch (e) {
    toasts.push('error', T.cantRead(f.name, firstLine(e)));
    return false;
  }
}

const NO_CHECK: GeneCheck = { n: 0, genes: [], kept: [], missing: [], prefixes: [] };

/** New / Edit gene set. The list is checked by sclab (parse_gene_list, match against the component's gene table) as it
 *  changes; `check` is the latest answer, `checking` while one is asked. */
export class SetDraft {
  name = $state('');
  kind = $state<'qc' | 'enrichment'>('qc');
  component = $state('');
  text = $state('');
  check = $state.raw<GeneCheck>(NO_CHECK);
  checking = $state(false);
  /** "Can't read human_genes.tsv · …": the component's gene table couldn't be read ('' read, or none) */
  tableError = $state('');
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** ms between a keystroke and the check */
  static delay = 250;
  /** the Find genes section */
  readonly find: FindGenes = new FindGenes(this);
  /** "Load gene table" is reading the chosen file */
  loadingTable = $state(false);

  constructor(
    readonly mode: 'new' | 'edit',
    readonly id: string,
    init: { name?: string; kind?: 'qc' | 'enrichment'; component?: string; text?: string },
  ) {
    this.name = init.name ?? '';
    this.kind = init.kind ?? 'qc';
    this.component = init.component ?? '';
    this.text = init.text ?? '';
    void this.recheck();
  }

  setText(t: string) {
    this.text = t;
    this.schedule();
  }

  setComponent(c: string) {
    this.component = c;
    void this.recheck();
  }

  private schedule() {
    this.checking = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.recheck(), SetDraft.delay);
  }

  /** the component's gene table: its annotation's table read (null: none, or not read yet) */
  get tablePath(): string {
    const r = genomesPage.ref;
    const c = r?.components.find((x) => x.genome === this.component);
    return c ? componentView(genomeStore.reg, c).table : '';
  }

  private get componentEntry(): Component | null {
    return genomesPage.ref?.components.find((x) => x.genome === this.component) ?? null;
  }

  /** "ME49", "GRCh38": the component as Find genes names it */
  get componentName(): string {
    const c = this.componentEntry;
    return c ? componentView(genomeStore.reg, c).tag : '';
  }

  /** a gene table can be given here: the component has an annotation release to hold it */
  get canLoadTable(): boolean {
    const a = this.componentEntry?.annotation;
    return !!a && !!annotationById(genomeStore.reg, a);
  }

  /** "Load gene table": the chosen file (a gene table, or a GFF / GTF made into one as the assistant does) kept in Files
   *  and set as the component's release's gene table. */
  async loadTable(f: Blob & { name: string }) {
    if (this.loadingTable || !this.canLoadTable) return;
    this.loadingTable = true;
    try {
      if (await loadGeneTable(this.componentEntry, f)) await this.recheck();
    } finally {
      this.loadingTable = false;
    }
  }

  /** sclab's check of the list now (also what Save waits for). */
  async recheck(): Promise<GeneCheck> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const k = ++this.seq;
    this.checking = true;
    const p = this.tablePath;
    try {
      const ix = p ? await library.loadIndex(p) : null;
      const err = p && !ix ? library.indexErrors[p] : '';
      const ck = await library.checkList(this.text, ix);
      if (k === this.seq) {
        this.check = ck;
        this.tableError = err ? T.cantRead(libRef(p)?.name ?? p, err) : '';
      }
    } catch {
      if (k === this.seq) this.check = NO_CHECK;
    } finally {
      if (k === this.seq) this.checking = false;
    }
    return this.check;
  }

  get ok(): boolean {
    return !!this.name.trim() && this.check.n > 0 && !this.checking;
  }
}

// ---------------------------------------------------------------- the GAF file dialog

/** GAF file…: a GAF and the GO ontology (go.obo) chosen on this computer (nothing is downloaded), the component; Import
 *  reads them with sclab (go.obo takes a few seconds: the progress line) and stores GO · biological process, molecular
 *  function and cellular component. */
export class GafDraft {
  gaf = $state.raw<(Blob & { name: string }) | null>(null);
  obo = $state.raw<(Blob & { name: string }) | null>(null);
  component = $state('');
  busy = $state(false);
  error = $state('');
  progress = $state.raw<{ label: string; done: number; total: number } | null>(null);

  constructor(component: string) {
    this.component = component;
  }

  get ok(): boolean {
    return !!this.gaf && !!this.obo && !!this.component && !this.busy;
  }

  /** "Reading go.obo · 45%" */
  get line(): string {
    const p = this.progress;
    if (!this.busy) return '';
    if (!p || !p.total) return T.reading;
    return p.done >= p.total && !!this.gaf && p.label.endsWith(this.gaf.name) ? T.building : T.readingPct(p.label, (100 * p.done) / p.total);
  }

  get pct(): number {
    const p = this.progress;
    return p && p.total ? Math.min(100, (100 * p.done) / p.total) : 0;
  }

  readonly onEvent: NonNullable<CallOptions['onEvent']> = (ev) => {
    const e = ev as { type: string; label?: string; done?: number; total?: number | null };
    if (e.type === 'progress' && typeof e.total === 'number') this.progress = { label: e.label ?? '', done: e.done ?? 0, total: e.total };
  };
}

// ---------------------------------------------------------------- the extra sequences dialog

export class ExtraDraft {
  fasta = $state.raw<{ file: Blob & { name: string }; names: string[] } | null>(null);
  gtf = $state.raw<{ file: Blob & { name: string }; ids: string[] } | null>(null);
  name = $state('');
  marker = $state(true);
  error = $state('');
  busy = $state(false);

  async pickFasta(f: Blob & { name: string }) {
    const names = fastaNames(await f.text());
    this.error = names.length ? '' : T.noSequences;
    this.fasta = { file: f, names };
    if (!this.name.trim()) this.name = f.name.replace(/\.(fa|fasta|fna)(\.gz)?$/i, '');
  }

  /** the GTF's gene ids: sclab's gtf_gene_ids */
  async pickGtf(f: Blob & { name: string }) {
    this.busy = true;
    try {
      this.gtf = { file: f, ids: await library.gtfGeneIds(await f.text()) };
      this.error = this.fasta && !this.fasta.names.length ? T.noSequences : '';
    } catch (e) {
      this.gtf = null;
      this.error = T.cantRead(f.name, firstLine(e));
    } finally {
      this.busy = false;
    }
  }

  /** the genes: the GTF's gene ids, else the FASTA's sequence names */
  get genes(): string[] {
    return this.gtf?.ids.length ? this.gtf.ids : (this.fasta?.names ?? []);
  }

  get ok(): boolean {
    return !!this.fasta?.names.length && !!this.name.trim() && !this.busy;
  }
}

// ---------------------------------------------------------------- the page

type Menu = '' | 'lib' | 'ref' | 'add' | 'imp';

class GenomesPage {
  view = $state<'lib' | 'ref'>('lib');
  sel = $state('');
  menu = $state<Menu>('');
  tab = $state<'qc' | 'enrichment'>('qc');
  wiz = $state.raw<Assistant | null>(null);
  gs = $state.raw<SetDraft | null>(null);
  ex = $state.raw<ExtraDraft | null>(null);
  gafd = $state.raw<GafDraft | null>(null);
  confirm = $state(false);
  importing = $state.raw<LibraryImport | null>(null);
  /** the genes view (a set's, a term's, a component's genes) or a GO collection's terms, over the reference page */
  level = $state.raw<LevelView | null>(null);
  /** under a term's genes: the terms table it was opened from (Back returns to it) */
  parent = $state.raw<TermsView | null>(null);
  /** the views opened while this reference is open (their search and sort kept), by key */
  private views = new Map<string, LevelView>();
  /** "Load gene table" in the genes view is reading the chosen file */
  loadingTable = $state(false);
  /** the reference page's scroll (kept while the genes view covers it) */
  refScroll = 0;

  get reg(): Registry {
    return genomeStore.reg;
  }

  get ref(): Reference | null {
    return this.sel ? library.get(this.sel) : null;
  }

  async open() {
    await genomeStore.sync();
    void genomeStore.detect();
    if (this.view === 'ref' && !this.ref) this.view = 'lib';
  }

  /** datasets tagged with one of the reference's genomes (until Dataset info names a reference) */
  usedBy(r: Reference): number {
    const ids = new Set(r.components.map((c) => c.genome));
    return datasets.list.filter((d) => {
      const g = datasetsPage.genomes(d);
      return !g.guess && g.tags.some((t) => ids.has(t));
    }).length;
  }

  get rows() {
    return library.refs.map((r) => {
      const genes = refGenes(this.reg, r, library.doc.tables);
      const used = this.usedBy(r);
      return { id: r.id, name: r.name, summary: refSummary(this.reg, r), genes: genes != null ? genes.toLocaleString('en-US') : T.dash, sets: String(refSets(library.sets, r).length), used: T.used(used), unused: !used };
    });
  }

  // ------------------------------------------------------------ navigation

  openRef(id: string) {
    this.sel = id;
    this.view = 'ref';
    this.menu = '';
    this.tab = 'qc';
    this.refScroll = 0;
    this.closeLevels();
    const r = this.ref;
    if (r) library.loadRef(this.reg, r);
  }

  backToLib() {
    this.view = 'lib';
    this.menu = '';
    this.closeLevels();
  }

  // ------------------------------------------------------------ the genes view

  private closeLevels() {
    this.level?.leave();
    this.parent?.leave();
    this.level = null;
    this.parent = null;
    this.views.clear();
  }

  private reuse<V extends LevelView>(key: string, make: () => V): V {
    const got = this.views.get(key);
    if (got) return got as V;
    const v = make();
    this.views.set(key, v);
    return v;
  }

  private show(v: LevelView, parent: TermsView | null = null) {
    this.menu = '';
    this.level = v;
    this.parent = parent;
    v.open();
  }

  /** A gene set row: its genes; a GO collection's: its terms. */
  openSet(id: string) {
    const s = library.sets.find((x) => x.id === id);
    if (!s || !this.sel) return;
    if (isCollection(s)) this.show(this.reuse(`terms:${id}`, () => new TermsView(id, this.sel)));
    else this.show(this.reuse(`set:${id}`, () => new GenesView({ kind: 'set', set: id }, this.sel)));
  }

  /** a terms row: the term's genes (Back returns to the terms) */
  openTerm(term: string) {
    const t = this.level;
    if (!(t instanceof TermsView)) return;
    t.lastTerm = term;
    t.leave();
    this.show(this.reuse(`term:${t.coll}:${term}`, () => new GenesView({ kind: 'term', coll: t.coll, term }, this.sel)), t);
  }

  /** Components' Genes link: the component's gene table */
  openComponent(genome: string) {
    if (!this.sel) return;
    this.show(this.reuse(`component:${genome}`, () => new GenesView({ kind: 'component', genome }, this.sel)));
  }

  /** ← back: from a term to its terms, else to the reference page. The view left loses its selection. */
  levelBack() {
    const v = this.level;
    if (!v) return;
    v.leave();
    const p = this.parent;
    this.parent = null;
    this.level = p && p.alive ? p : null;
  }

  /** the set shown was deleted or replaced elsewhere (Import, another tab): back to the reference page */
  dropGone() {
    if (this.level && !this.level.alive) this.closeLevels();
  }

  /** Load gene table in the genes view */
  async loadLevelTable(f: Blob & { name: string }) {
    const v = this.level;
    if (!(v instanceof GenesView) || this.loadingTable) return;
    const c = v.ref?.components.find((x) => x.genome === v.genome) ?? null;
    this.loadingTable = true;
    try {
      if (await loadGeneTable(c, f)) v.open();
    } finally {
      this.loadingTable = false;
    }
  }

  toggleMenu(m: Menu) {
    this.menu = this.menu === m ? '' : m;
  }

  /** Escape: the open menu, then the dialog (its Find genes field's text first), then the assistant. true when something
   *  closed or cleared. */
  escape(): boolean {
    const lv = this.level;
    if (this.menu) this.menu = '';
    else if (this.gs) {
      if (!this.gs.find.escape()) this.gs = null;
    }
    else if (this.ex) this.ex = null;
    else if (this.gafd && !this.gafd.busy) this.gafd = null;
    else if (this.confirm) this.confirm = false;
    else if (this.importing) this.importing = null;
    else if (this.wiz) this.wiz = null;
    // the genes view: its menu, then its search's text; it never leaves the view
    else if (lv?.menu) {
      // the window's capture handler runs before the menu's own: the view puts the focus back on ⋯
      lv.menu = false;
      lv.focusMore++;
    }
    else if (lv && lv.search.clear()) return true;
    else return false;
    return true;
  }

  // ------------------------------------------------------------ the assistant

  openWizard(from: 'lib' | 'ref' = 'lib') {
    this.menu = '';
    this.wiz = new Assistant(from);
  }

  async addFromWizard() {
    const w = this.wiz;
    if (!w || !w.valid(3)) return;
    const name = w.name.trim();
    const r = this.ref;
    if (w.from === 'ref' && r && w.asm !== 'other' && r.components.some((x) => x.genome === w.asm)) {
      const g = genomeById(this.reg, w.asm);
      toasts.push('error', T.genomeTwice(g ? assemblyName(g) : w.asm));
      return;
    }
    let c: Component | null;
    try {
      c = await w.add();
    } catch (e) {
      toasts.push('error', firstLine(e));
      return;
    }
    if (!c) return;
    if (w.from === 'ref' && r) {
      if (!(await this.addComponents([c], []))) return;
    } else await library.putRef({ id: newRefId('reference', name, this.refIds), name, components: [c], extras: [] });
    for (const q of w.qcSets.filter((x) => x.on)) await this.addQcSet(q.name, q.rules, c.genome, w.read!.path);
    this.wiz = null;
    toasts.push('success', T.added(name));
  }

  /** A ticked QC gene set of the assistant: its prefix rules over the new gene table (as New gene set checks them);
   *  none made when the genome has a set of that name, or the rules match nothing. */
  private async addQcSet(name: string, rules: string[], genome: string, table: string) {
    if (library.sets.some((s) => s.component === genome && s.name === name)) return;
    try {
      const ck = await library.checkList(rules.join('\n'), await library.loadIndex(table));
      if (!ck.n) return;
      const set: GeneSet = { id: newRefId('gene_set', name, library.sets.map((s) => s.id)), name, kind: 'qc', component: genome, genes: ck.genes, source: { kind: 'custom' } };
      const bad = await library.putSet(set, ck.kept);
      if (bad) toasts.push('error', bad);
    } catch (e) {
      toasts.push('error', firstLine(e));
    }
  }

  /** the reference ids taken (the registry's and its tombstones) */
  private get refIds(): string[] {
    return [...library.refs.map((r) => r.id), ...Object.keys(genomeStore.user.deleted ?? {})];
  }

  /** Components and extras into the open reference, checked by sclab first (load(): a genome twice, an extra id twice
   *  or a genome's, a gene id in two extras): false refused. */
  private async addComponents(cs: Component[], xs: Reference['extras']): Promise<boolean> {
    const r = this.ref;
    if (!r) return false;
    const next: Reference = { ...r, components: [...r.components, ...cs], extras: [...r.extras, ...xs] };
    const errs = await library.check(next);
    if (errs.length) {
      toasts.push('error', errs[0]);
      return false;
    }
    await library.putRef(next);
    library.loadRef(this.reg, next);
    return true;
  }

  /** Add genome ▾ › a library entry: its components (and extras) copied in */
  async addFromLibrary(id: string) {
    this.menu = '';
    const o = library.get(id);
    const r = this.ref;
    if (!o || !r) return;
    const ids = [...r.extras.map((x) => x.id), ...r.components.map((c) => c.genome)];
    const xs = o.extras.map((x) => {
      const nid = newRefId('extra', x.name ?? x.id, ids);
      ids.push(nid);
      const f = library.doc.extra_files[x.id];
      if (f) library.setExtraFile(nid, f);
      return { ...x, id: nid, genes: [...x.genes] };
    });
    if (await this.addComponents(o.components.map((c) => ({ ...c })), xs)) toasts.push('success', T.added(o.name));
  }

  // ------------------------------------------------------------ the reference

  rename(name: string) {
    const r = this.ref;
    const t = name.trim();
    if (r && t && t !== r.name) void library.putRef({ ...r, name: t });
  }

  duplicate() {
    this.menu = '';
    const r = this.ref;
    if (!r) return;
    const name = T.copyName(r.name);
    const copy: Reference = { ...structuredClone(r), id: newRefId('reference', name, this.refIds), name };
    void library.putRef(copy);
    this.closeLevels();
    this.sel = copy.id;
    toasts.push('success', T.duplicated(name));
  }

  /** Export… (one reference): "<name>.json" */
  exportRef() {
    this.menu = '';
    const r = this.ref;
    if (!r) return;
    const file = `${fileSlug(r.name)}.json`;
    saveText(file, `${JSON.stringify(exportLibrary(library.doc, [r], genomeStore.user, library.sets), null, 2)}\n`, 'application/json');
    toasts.push('success', T.exported(file));
  }

  askDelete() {
    this.menu = '';
    if (this.ref) this.confirm = true;
  }

  doDelete() {
    const r = this.ref;
    this.confirm = false;
    if (!r) return;
    void library.removeRef(r.id);
    this.view = 'lib';
    this.sel = '';
    this.closeLevels();
    toasts.push('success', T.deleted(r.name));
  }

  // ------------------------------------------------------------ extras

  openExtra() {
    this.menu = '';
    this.ex = new ExtraDraft();
  }

  async addExtra() {
    const x = this.ex;
    const r = this.ref;
    if (!x || !r || !x.ok || !x.fasta) return;
    const name = x.name.trim();
    const id = newRefId('extra', name, [...r.extras.map((e) => e.id), ...r.components.map((c) => c.genome)]);
    x.busy = true;
    try {
      // the sequences kept in Files (sclab aligns with them later)
      const fa = (await files.call('files.add', { file: x.fasta.file, name: x.fasta.file.name, kind: 'reference' })).file;
      const gtf = x.gtf ? (await files.call('files.add', { file: x.gtf.file, name: x.gtf.file.name, kind: 'reference' })).file : null;
      if (!(await this.addComponents([], [{ id, name, flag: x.marker ? 'marker' : null, genes: [...x.genes] }]))) return;
      library.setExtraFile(id, { fasta: fa.name, gtf: gtf?.name ?? null });
      void files.load();
      this.ex = null;
      toasts.push('success', T.added(name));
    } catch (e) {
      x.error = firstLine(e);
    } finally {
      x.busy = false;
    }
  }

  // ------------------------------------------------------------ gene sets

  /** the genome components' labels (the dialog's Component select) */
  get componentOpts(): { v: string; label: string }[] {
    return (this.ref?.components ?? []).map((c) => ({ v: c.genome, label: componentLabel(componentView(this.reg, c)) }));
  }

  newSet(init: { name?: string; text?: string } = {}) {
    this.menu = '';
    this.gs = new SetDraft('new', '', { kind: this.tab, component: this.tabComponent(), ...init });
  }

  editSet(id: string) {
    const s = library.sets.find((x) => x.id === id);
    if (!s || 'sets' in s || s.source.kind !== 'custom') return;
    this.gs = new SetDraft('edit', s.id, { name: s.name, kind: s.kind, component: s.component ?? '', text: library.rule(s.id).join('\n') });
  }

  /** Gene list file…: read, then the New gene set dialog with its list */
  async pickListFile(f: Blob & { name: string }) {
    this.menu = '';
    let text: string;
    try {
      text = await f.text();
    } catch (e) {
      toasts.push('error', T.cantRead(f.name, firstLine(e)));
      return;
    }
    let genes: string[];
    try {
      genes = await library.parse(text);
    } catch (e) {
      toasts.push('error', T.cantRead(f.name, firstLine(e)));
      return;
    }
    this.newSet({ name: f.name.replace(/\.[^.]+$/, ''), text: genes.join('\n') });
  }

  /** Save / Add: the list checked by sclab once more, the set validated by sclab and stored. */
  async saveSet() {
    const d = this.gs;
    if (!d || !d.name.trim()) return;
    const ck = await d.recheck();
    if (!d.ok || this.gs !== d) return;
    const name = d.name.trim();
    const id = d.id || newRefId('gene_set', name, library.sets.map((s) => s.id));
    const set: GeneSet = { id, name, kind: d.kind, component: d.component || null, genes: ck.genes, source: { kind: 'custom' } };
    const bad = await library.putSet(set, ck.kept);
    if (bad) {
      toasts.push('error', bad);
      return;
    }
    this.gs = null;
    this.tab = d.kind;
    // the view of the set shows it saved: search and sort kept, selection cleared, the focus on its title
    const lv = this.level;
    if (d.mode === 'edit' && lv instanceof GenesView && lv.src.kind === 'set' && lv.src.set === id) {
      lv.clearSelection();
      lv.focusTitle++;
    }
    toasts.push('success', d.mode === 'edit' ? T.savedSet(name, ck.n) : T.addedSet(name, ck.n));
  }

  deleteSet() {
    const d = this.gs;
    if (!d || d.mode !== 'edit') return;
    void library.removeSet(d.id);
    this.gs = null;
    const lv = this.level;
    if (lv instanceof GenesView && lv.src.kind === 'set' && lv.src.set === d.id) this.closeLevels();
    toasts.push('success', T.deleted(d.name.trim()));
  }

  // ------------------------------------------------------------ GAF file…

  openGaf() {
    this.menu = '';
    this.gafd = new GafDraft(this.tabComponent());
  }

  /** the component a new set or GAF import starts with: the reference's first genome */
  private tabComponent(): string {
    return this.ref?.components[0]?.genome ?? '';
  }

  async importGaf() {
    const d = this.gafd;
    if (!d || !d.ok || !d.gaf || !d.obo) return;
    d.busy = true;
    d.error = '';
    d.progress = null;
    try {
      const terms = await library.importGo(d.gaf, d.obo, d.component, { onEvent: d.onEvent });
      if (this.gafd === d) this.gafd = null;
      this.tab = 'enrichment';
      toasts.push('success', T.addedGo(terms));
    } catch (e) {
      d.error = T.cantRead(d.gaf.name, firstLine(e));
    } finally {
      d.busy = false;
    }
  }

  // ------------------------------------------------------------ Import / Export library

  exportLib() {
    this.menu = '';
    saveText(T.libraryFile, `${JSON.stringify(exportLibrary(library.doc, library.refs, genomeStore.user, library.sets), null, 2)}\n`, 'application/json');
    toasts.push('success', T.exported(T.libraryFile));
  }

  /** Import library…: the file read, its entries checked by sclab, then the ask. */
  async pickImport(f: Blob & { name: string }) {
    this.menu = '';
    try {
      const plan = planLibraryImport(f.name, await f.text(), library.refs.map((r) => r.id));
      const bad = await library.importError(plan);
      if (bad) throw new Error(bad);
      this.importing = plan;
    } catch (e) {
      toasts.push('error', T.cantRead(f.name, firstLine(e)));
    }
  }

  async doImport(mode: 'skip' | 'replace') {
    const im = this.importing;
    if (!im) return;
    const r = applyLibraryImport(im, library.doc, genomeStore.user, mode, Date.now());
    this.importing = null;
    await library.replaceAll(r.doc);
    if (r.user !== genomeStore.user) await genomeStore.replaceAll(r.user);
    this.view = 'lib';
    this.closeLevels();
    toasts.push('success', T.imported(r.imported, r.skipped, r.replaced));
  }

  /** tests */
  reset() {
    this.view = 'lib';
    this.sel = '';
    this.menu = '';
    this.tab = 'qc';
    this.wiz = null;
    this.gs = null;
    this.ex = null;
    this.gafd = null;
    this.confirm = false;
    this.importing = null;
    this.closeLevels();
    this.loadingTable = false;
  }
}

export const genomesPage = new GenomesPage();
