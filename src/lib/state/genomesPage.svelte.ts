// The Genomes page, a reference library (layouts/genomes-library-mock.md; docs/contracts/genomes.md, "Reference
// library"): the library (Add genome, ⋯ Import library… / Export library…, the empty state, one row per reference), a
// reference's detail (its name, ⋯ Duplicate / Export… / Delete, Components with Add genome ▾ and Add extra sequences…,
// Gene sets QC | Enrichment with New gene set and Import… ▾), the Add genome assistant (Species · Assembly · Release ·
// Annotation), the gene set and extra sequences dialogs, the confirms. Rules: src/lib/references.ts; the store:
// state/references.svelte.ts (stand-ins for sclab's references and gene sets); the registry: state/genomes.svelte.ts.
import { saveText } from '../download';
import {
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
import {
  applyLibraryImport,
  autoName,
  checkGenes,
  compTag,
  COMMON_NAMES,
  componentLabel,
  componentView,
  exportLibrary,
  fastaNames,
  fileSlug,
  GCA,
  GCF,
  gtfGeneIds,
  newRefId,
  parseGeneList,
  planLibraryImport,
  refGenes,
  refSets,
  refSummary,
  REF_TEXT as T,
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
  private named = false;

  constructor(readonly from: 'lib' | 'ref') {}

  private get reg(): Registry {
    return genomeStore.reg;
  }

  // ---- Species
  /** up to 5 species matching the search (name or common name); the user's first, as the registry orders them */
  get matches(): { id: string; name: string; common: string }[] {
    const q = this.query.trim().toLowerCase();
    return this.reg.organisms
      .map((o) => ({ id: o.id, name: o.name, common: COMMON_NAMES[o.id] ?? '' }))
      .filter((o) => !q || o.name.toLowerCase().includes(q) || o.common.includes(q))
      .slice(0, 5);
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
    return g ? { strain: g.strain_name ?? '', strainId: g.strain ?? '', asm: g.name, gca: g.accession ?? '', gcf: g.refseq_accession ?? '' } : null;
  }

  // ---- Release
  get releases(): string[] {
    if (!this.asm || this.asm === 'other') return [];
    return [...new Set(this.reg.annotations.filter((a) => a.genome === this.asm).map((a) => a.release))];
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
  /** the rows: GFF or GTF file, URL, and Download from <source> for a known species (disabled: no download source yet) */
  get annKinds(): { kind: 'file' | 'url' | 'download'; label: string; disabled: boolean }[] {
    const out: { kind: 'file' | 'url' | 'download'; label: string; disabled: boolean }[] = [
      { kind: 'file', label: T.gffFile, disabled: false },
      { kind: 'url', label: T.url, disabled: false },
    ];
    if (this.source) out.push({ kind: 'download', label: T.downloadFrom(this.source), disabled: true });
    return out;
  }
  setAnn(k: 'file' | 'url' | 'download') {
    if (this.annKinds.find((a) => a.kind === k)?.disabled) return;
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
    if (step === 3 && !this.named && this.read) this.name = this.autoName;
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

export class SetDraft {
  name = $state('');
  kind = $state<'qc' | 'enrichment'>('qc');
  component = $state('');
  text = $state('');

  constructor(
    readonly mode: 'new' | 'edit',
    readonly id: string,
    init: { name?: string; kind?: 'qc' | 'enrichment'; component?: string; text?: string },
  ) {
    this.name = init.name ?? '';
    this.kind = init.kind ?? 'qc';
    this.component = init.component ?? '';
    this.text = init.text ?? '';
  }

  get entries(): string[] {
    return parseGeneList(this.text);
  }

  /** the component's gene table: its annotation's table read (null: none, or not read yet) */
  get tablePath(): string {
    const r = genomesPage.ref;
    const c = r?.components.find((x) => x.genome === this.component);
    return c ? componentView(genomeStore.reg, c).table : '';
  }

  get check(): GeneCheck {
    const p = this.tablePath;
    if (p) void library.loadIndex(p);
    return checkGenes(this.entries, p ? (library.indexes[p] ?? null) : null);
  }

  get ok(): boolean {
    return !!this.name.trim() && this.check.n > 0;
  }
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

  async pickGtf(f: Blob & { name: string }) {
    this.gtf = { file: f, ids: gtfGeneIds(await f.text()) };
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
  confirm = $state(false);
  importing = $state.raw<LibraryImport | null>(null);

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
    const r = this.ref;
    if (r) library.loadRef(this.reg, r);
  }

  backToLib() {
    this.view = 'lib';
    this.menu = '';
  }

  toggleMenu(m: Menu) {
    this.menu = this.menu === m ? '' : m;
  }

  /** Escape: the open menu, then the dialog, then the assistant. true when something closed. */
  escape(): boolean {
    if (this.menu) this.menu = '';
    else if (this.gs) this.gs = null;
    else if (this.ex) this.ex = null;
    else if (this.confirm) this.confirm = false;
    else if (this.importing) this.importing = null;
    else if (this.wiz) this.wiz = null;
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
      toasts.push('error', T.genomeTwice(genomeById(this.reg, w.asm)?.name ?? w.asm));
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
      if (!this.addComponents([c], [])) return;
    } else library.putRef({ id: newRefId('reference', name, library.refs.map((r) => r.id)), name, components: [c], extras: [] });
    this.wiz = null;
    toasts.push('success', T.added(name));
  }

  /** Components and extras into the open reference, checked first (a genome twice, a gene id twice): false refused. */
  private addComponents(cs: Component[], xs: Reference['extras']): boolean {
    const r = this.ref;
    if (!r) return false;
    const next: Reference = { ...r, components: [...r.components, ...cs], extras: [...r.extras, ...xs] };
    const errs = library.check(this.reg, next);
    if (errs.length) {
      toasts.push('error', errs[0]);
      return false;
    }
    library.putRef(next);
    library.loadRef(this.reg, next);
    return true;
  }

  /** Add genome ▾ › a library entry: its components (and extras) copied in */
  addFromLibrary(id: string) {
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
    if (this.addComponents(o.components.map((c) => ({ ...c })), xs)) toasts.push('success', T.added(o.name));
  }

  // ------------------------------------------------------------ the reference

  rename(name: string) {
    const r = this.ref;
    const t = name.trim();
    if (r && t && t !== r.name) library.putRef({ ...r, name: t });
  }

  duplicate() {
    this.menu = '';
    const r = this.ref;
    if (!r) return;
    const name = T.copyName(r.name);
    const copy: Reference = { ...structuredClone(r), id: newRefId('reference', name, library.refs.map((x) => x.id)), name };
    library.putRef(copy);
    this.sel = copy.id;
    toasts.push('success', T.duplicated(name));
  }

  /** Export… (one reference): "<name>.json" */
  exportRef() {
    this.menu = '';
    const r = this.ref;
    if (!r) return;
    const file = `${fileSlug(r.name)}.json`;
    saveText(file, `${JSON.stringify(exportLibrary(library.doc, [r], genomeStore.user), null, 2)}\n`, 'application/json');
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
    library.removeRef(r.id);
    this.view = 'lib';
    this.sel = '';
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
      if (!this.addComponents([], [{ id, name, flag: x.marker ? 'marker' : null, genes: [...x.genes] }])) return;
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
    this.gs = new SetDraft('new', '', { kind: this.tab, component: this.ref?.components[0]?.genome ?? '', ...init });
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
    this.newSet({ name: f.name.replace(/\.[^.]+$/, ''), text: parseGeneList(text).join('\n') });
  }

  saveSet() {
    const d = this.gs;
    if (!d || !d.ok) return;
    const ck = d.check;
    const name = d.name.trim();
    const id = d.id || newRefId('gene_set', name, library.sets.map((s) => s.id));
    const set: GeneSet = { id, name, kind: d.kind, component: d.component || null, genes: ck.genes, source: { kind: 'custom' } };
    library.putSet(set, ck.kept);
    this.gs = null;
    this.tab = d.kind;
    toasts.push('success', d.mode === 'edit' ? T.savedSet(name, ck.n) : T.addedSet(name, ck.n));
  }

  deleteSet() {
    const d = this.gs;
    if (!d || d.mode !== 'edit') return;
    library.removeSet(d.id);
    this.gs = null;
    toasts.push('success', T.deleted(d.name.trim()));
  }

  // ------------------------------------------------------------ Import / Export library

  exportLib() {
    this.menu = '';
    saveText(T.libraryFile, `${JSON.stringify(exportLibrary(library.doc, library.refs, genomeStore.user), null, 2)}\n`, 'application/json');
    toasts.push('success', T.exported(T.libraryFile));
  }

  async pickImport(f: Blob & { name: string }) {
    this.menu = '';
    try {
      this.importing = planLibraryImport(f.name, await f.text(), library.doc);
    } catch (e) {
      toasts.push('error', T.cantRead(f.name, firstLine(e)));
    }
  }

  async doImport(mode: 'skip' | 'replace') {
    const im = this.importing;
    if (!im) return;
    const r = applyLibraryImport(im, library.doc, genomeStore.user, mode, Date.now());
    this.importing = null;
    library.replaceAll(r.doc);
    if (r.user !== genomeStore.user) await genomeStore.replaceAll(r.user);
    this.view = 'lib';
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
    this.confirm = false;
    this.importing = null;
  }
}

export const genomesPage = new GenomesPage();
