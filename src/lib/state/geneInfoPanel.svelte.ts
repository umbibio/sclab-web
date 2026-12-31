// Attach gene info's per-genome sources (specs gene-aliases.md §1, §2, §5, §6): one block per genome of the dataset's
// reference (else the gene-ID guess, else "All genes"), each with its `Gene info` select (the hosted releases, the
// tables in Files, File…, None), the drop zone of File…, its match line; Run's reasons and estimate; the job's
// downloads (inside the job, before the runs) and its runs, one sclab run per genome (sclab 0.5.0.dev114: `genome=`
// handles the genes its tables have and tags them in var gene_genome; the second and later runs replace); the toast;
// the Gene IDs block. Each block's genes are counted before Run by table membership (gene_info.members): a hosted
// release's two tables are fetched on select into memory (not over 20 MB together; saved to Files at Run).
// Strings: GI_TEXT (geneInfoStep.ts). The panel: ui/workspace/GeneInfoFields.svelte.
// After Split genomes, or with a file that has gene_id and gene_genome (docs/contracts/split-genomes.md): a block per
// genome of gene_genome, matched on gene_id, the extra sequences and the genes in no genome skipped.
import { BackendError, type GeneInfoMembers, type GeneInfoSniff } from '../backend';
import { FILES_TEXT, resourceSize, type LibraryFile } from '../files';
import { GENE_OFFER_TEXT } from '../geneCatalog';
import { genomeCodes, genomeForCode, genomeShort, genomeTag, veupathDownloads, veupathLinks, veupathOf } from '../geneInfoGenomes';
import { downloadHosted, fetchIndex, fetchMeta, geneInfoHost, geneInfoUrl, hostedFor, indexWhy, type HostedGenome, type HostedIndex, type HostedRelease } from '../geneIndex';
import { genomeById, type ResolvedGenome } from '../genomes';
import { GENE_ID_COL, resolveGenome, SPLIT_OPTIONS, SPLIT_TEXT, splitKind, splitStale } from '../splitGenomes';
import { TABLE_ID_COLUMNS } from '../geneIds';
import { componentView, groupTitle } from '../references';
import { URL_ARGS_TEXT } from '../urlArgs';
import { dataset } from './dataset.svelte';
import { dsInfo } from './datasetInfo.svelte';
import { LOAD_KERNEL_TEXT } from './datasets.svelte';
import { files } from './files.svelte';
import { geneInfoUi } from './geneInfo.svelte';
import { GENE_INFO_STEP, GI_TEXT as T, geneInfoMark, isGeneInfo } from './geneInfoStep';
import { replayDownloaders, type ReplayMissing } from './replayDownload';
import { geneInfoRuns, latestByGenome, releaseLabel, runRelease, stemParts, type GeneInfoRun, type IdStatus, ID_CHANGED } from './geneInfoRecords';
import { genomeStore } from './genomes.svelte';
import { datasetOrg } from './organism.svelte';
import { library } from './references.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { splitGenomes, type Holding } from './splitGenomes.svelte';
import { steps, type RunPart } from './steps.svelte';
import { showGenesWithStatus } from './tables.svelte';

const n = (x: number) => x.toLocaleString('en-US');
const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];
/** the run's bookkeeping columns (not counted as attached) */
const STATUS_COLS = ['gene_id_current', 'gene_id_status', 'gene_id_targets', 'gene_genome'];
/** what a hosted genes table holds besides its id (gene_id, name, description, biotype) */
const HOSTED_COLS = ['name', 'description', 'biotype'];
/** what sclab's step attaches from a GFF / GTF by default */
const GFF_COLS = ['symbol', 'biotype', 'description'];

/** A genome's block. `key`: the genome id ('' : All genes). */
export interface Block {
  key: string;
  genome: ResolvedGenome | null;
  /** "Homo sapiens · GRCh38" | "All genes" */
  title: string;
  /** "GRCh38" | "All genes" */
  short: string;
  /** the dataset's genes in this genome (null: not known yet) */
  nGenes: number | null;
  /** the annotation release of the reference's component ("Ensembl 110"; '' not set; null: no reference row) */
  aligned: string | null;
  /** the step's `genes` (a boolean var column narrowing the table match), null: none */
  mask: string | null;
  /** the run's `genome=` and var gene_genome's value: the genome's code ("Pfalciparum3D7"; '' All genes) */
  tag: string;
  hosted: HostedGenome | null;
  /** VEuPathDB's site and organism code (null: not a VEuPathDB genome) */
  veupath: { site: string; code: string } | null;
}

export interface DropFile {
  path: string;
  sha256: string;
  name: string;
  role: 'gene_info' | 'aliases';
  format: GeneInfoSniff['format'];
  n: number;
  /** "PlasmoDB 72" ('' none) */
  release: string;
  /** the table's header (a gene table: its columns) */
  columns?: string[];
}

export interface DropState {
  gene: DropFile | null;
  aliases: DropFile | null;
  /** "Reading 120 of 340 MB" while a file goes in */
  reading: string;
  error: { text: string; useFor: string | null; file: DropFile | null } | null;
  /** the Release combo's text (null: its default) */
  release: string | null;
  match: { matched: number; total: number } | null;
  /** announced after a drop ("<file> · Gene info · 5,812 genes") */
  status: string;
}

const emptyDrop = (): DropState => ({ gene: null, aliases: null, reading: '', error: null, release: null, match: null, status: '' });

export type IndexState = { st: 'loading' | 'ok' | 'down' | 'offline' | 'none'; data: HostedIndex | null; line: string };

export interface Option {
  value: string;
  label: string;
}
export interface OptionGroup {
  label: string;
  options: Option[];
}

/** a hosted release fetched before Run, by stem: its bytes (sha256 checked) and their ids */
interface Fetched {
  genes: Uint8Array<ArrayBuffer>;
  aliases: Uint8Array<ArrayBuffer> | null;
  geneIds: string[];
  aliasRows: { alias: string[]; gene_id: string[] };
}
/** over this, a hosted release's two tables together are counted at Run, not fetched on select */
export const FETCH_MAX = 20 * 1024 * 1024;

/** a block's membership source for gene_info.members (null: nothing to count) */
type CountSource = { genome: string; path?: string; aliases?: string | null; id_column?: string | null; stem?: string; genes: string | null };

/** The text of a (gzipped) TSV. */
async function tsvText(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

/** a hosted genes table's ids and aliases table's rows (alias, gene_id) */
export async function hostedIds(genes: Uint8Array<ArrayBuffer>, aliases: Uint8Array<ArrayBuffer> | null): Promise<Pick<Fetched, 'geneIds' | 'aliasRows'>> {
  const rows = (t: string) => t.replace(/^\ufeff/, '').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.split('\t'));
  const g = rows(await tsvText(genes));
  const gi = Math.max(0, ['gene_id', 'id', 'ID'].map((c) => g[0]?.indexOf(c) ?? -1).find((i) => i >= 0) ?? 0);
  const geneIds = g.slice(1).map((r) => (r[gi] ?? '').trim()).filter(Boolean);
  const aliasRows = { alias: [] as string[], gene_id: [] as string[] };
  if (aliases) {
    const a = rows(await tsvText(aliases));
    const ai = a[0]?.indexOf('alias') ?? -1;
    const ii = a[0]?.indexOf('gene_id') ?? -1;
    if (ai >= 0 && ii >= 0) {
      for (const r of a.slice(1)) if (r[ai]?.trim() && r[ii]?.trim()) aliasRows.alias.push(r[ai].trim()), aliasRows.gene_id.push(r[ii].trim());
    } else {
      // VEuPathDB's form: a current id, then its past ids
      for (const [id, ...rest] of a) for (const x of rest) if (id?.trim() && x.trim()) aliasRows.alias.push(x.trim()), aliasRows.gene_id.push(id.trim());
    }
  }
  return { geneIds, aliasRows };
}

/** The files a run reads: gene info and the alias table (null: none). */
interface Resolved {
  gene: string;
  aliases: string | null;
  format: 'gff' | 'table';
  columns: string[];
  idColumn: string | null;
}

class GeneInfoPanel {
  index = $state.raw<IndexState>({ st: 'loading', data: null, line: '' });
  /** gene_info.members of the blocks' sources (per block: its genes and conflicts; the genes of no genome, of two) */
  counts = $state.raw<{ key: string; members: GeneInfoMembers | null; blocks: string[]; all: boolean } | null>(null);
  /** hosted releases fetched on select (by stem): 'loading', 'failed' (can't reach), 'big' (over FETCH_MAX), 'ok' */
  fetches = $state<Record<string, 'loading' | 'failed' | 'big' | 'ok'>>({});
  private fetched = new Map<string, Fetched>();
  /** the user's choice per block (by `${dataset}|${block}`) */
  choice = $state<Record<string, string>>({});
  drops = $state<Record<string, DropState>>({});
  /** columns unticked (by dataset) */
  unticked = $state<Record<string, string[]>>({});
  /** hosted releases with their meta.json read (by stem; 'failed': not readable, the index's entry is used) */
  metas = $state<Record<string, HostedRelease | 'loading' | 'failed'>>({});
  /** datasets whose `Match on` the user chose (split: else preset to gene_id) */
  private keyChosen = $state<Record<string, boolean>>({});
  private asked = '';
  private indexAsked = false;
  private seq = 0;
  /** the files the job's runs read, by block (filled by prepare) */
  private resolved: Record<string, Resolved> = {};
  /** opens the Genes table on a status (History & tables › Genes' Genes filter; per genome: not yet, sclab dev113
   *  records no genome per gene) */
  showStatus: (status: Exclude<IdStatus, 'same'>, genome: string | null) => void = (s, g) => showGenesWithStatus(s, g);

  /** the split's or the file's genomes (null: neither, or not read yet) */
  get held(): Holding | null {
    const kind = splitKind(dataset.summary);
    return kind && splitGenomes.held?.kind === kind ? splitGenomes.held : null;
  }

  /** `Match on`: the step's `key`; with the split's columns gene_id until the user chooses */
  get matchKey(): string | null {
    const own = (steps.values[this.stepKey]?.key as string | null | undefined) ?? null;
    return this.held && !this.keyChosen[this.ds] ? GENE_ID_COL : own;
  }
  setMatchKey(key: string, value: unknown) {
    this.keyChosen[this.ds] = true;
    steps.setValue(key, 'key', value);
  }

  /** a split after the last Attach gene info run */
  get stale(): string {
    return splitStale(dataset.summary) ? SPLIT_TEXT.stale : '';
  }

  private get ds(): string {
    return dataset.summary?.name ?? '';
  }
  private k(b: Block | string): string {
    return `${this.ds}|${typeof b === 'string' ? b : b.key}`;
  }

  // ---------------------------------------------------------------- loading

  /** The index (once per page; Retry asks again), the hosted releases chosen (fetched on select), the genes per
   *  genome block (gene_info.members, again when a source or the dataset changes). */
  ensure() {
    if (!this.indexAsked) {
      this.indexAsked = true;
      void this.loadIndex();
    }
    const s = dataset.summary;
    if (!s) return;
    // the blocks come from Info › Alignment › Reference: read the dataset's info (once per dataset; the blocks follow)
    void dsInfo.ensure();
    void datasetOrg.refresh();
    const genes = steps.values[this.stepKey]?.genes;
    splitGenomes.setMask(typeof genes === 'string' && genes ? genes : null);
    const blocks = this.blocks.filter((b) => b.tag && this.value(b) !== 'none');
    const srcs = blocks.map((b) => this.countSource(b));
    const key = JSON.stringify([s.name, s.n_vars, s.live_id ?? '', s.var_columns, geneInfoMark(s.history), this.matchKey, srcs]);
    if (key === this.asked) return;
    this.asked = key;
    const ready = srcs.filter((x): x is CountSource => !!x);
    if (!ready.length) {
      this.counts = { key, members: null, blocks: [], all: false };
      return;
    }
    const seq = ++this.seq;
    void (async () => {
      let members: GeneInfoMembers | null = null;
      try {
        members = await runtime.backend.call('gene_info.members', {
          blocks: ready.map((x) => {
            const f = x.stem ? this.fetched.get(x.stem) : null;
            return { genome: x.genome, path: x.path ?? null, aliases: x.aliases ?? null, id_column: x.id_column ?? null, genes: x.genes, gene_ids: f ? f.geneIds : null, alias_rows: f ? f.aliasRows : null };
          }),
          key: this.matchKey,
        });
      } catch {
        members = null;
      }
      if (seq === this.seq) this.counts = { key, members, blocks: ready.map((x) => x.genome), all: ready.length === srcs.length };
    })();
  }

  /** a block's tables to count by (null: none yet, or a hosted release not fetched: counting, failed, over 20 MB) */
  private countSource(b: Block): CountSource | null {
    const v = this.value(b);
    const base = { genome: b.tag, genes: b.mask };
    const r = this.release(b, v);
    if (r) {
      const have = this.inFiles(r.stem);
      if (have.gene) return { ...base, path: have.gene.path, aliases: have.aliases?.path ?? null, id_column: 'gene_id' };
      const st = this.fetches[r.stem];
      if (st === undefined) queueMicrotask(() => void this.prefetch(r));
      return st === 'ok' ? { ...base, stem: r.stem } : null;
    }
    if (v.startsWith('files:')) {
      const path = v.slice(6);
      const f = files.list.find((x) => x.path === path);
      const gff = !!f && /\.(gff3?|gtf)(\.gz)?$/i.test(f.name);
      return { ...base, path, aliases: this.aliasesFor(b, path)?.path ?? null, id_column: gff ? null : f?.meta?.gene_info?.stem ? 'gene_id' : this.idColumn(path) };
    }
    if (v === 'file') {
      const d = this.drop(b);
      if (!d.gene) return null;
      return { ...base, path: d.gene.path, aliases: d.aliases?.path ?? null, id_column: d.gene.format === 'gff' ? null : this.idColumn(d.gene.path) };
    }
    return null;
  }

  /** A hosted release's genes and aliases tables, fetched on select (sha256 checked) and kept here until Run saves
   *  them to Files; not over FETCH_MAX together (by their HEAD sizes). */
  async prefetch(r0: HostedRelease) {
    if (this.fetches[r0.stem] !== undefined) return;
    this.fetches[r0.stem] = 'loading';
    const r = await this.withMeta(r0);
    const size = (r.genes.size ?? 0) + (r.aliases?.size ?? 0);
    if (size > FETCH_MAX) {
      this.fetches[r.stem] = 'big';
      return;
    }
    try {
      const genes = await downloadHosted(r.genes, GENE_OFFER_TEXT.mismatch);
      const aliases = r.aliases ? await downloadHosted(r.aliases, GENE_OFFER_TEXT.mismatch) : null;
      this.fetched.set(r.stem, { genes, aliases, ...(await hostedIds(genes, aliases)) });
      this.fetches[r.stem] = 'ok';
    } catch {
      this.fetches[r.stem] = 'failed';
    }
  }

  async loadIndex() {
    if (!geneInfoUrl()) {
      this.index = { st: 'none', data: null, line: '' };
      return;
    }
    this.index = { st: 'loading', data: this.index.data, line: '' };
    try {
      const data = await fetchIndex();
      this.index = data ? { st: 'ok', data, line: '' } : { st: 'none', data: null, line: '' };
    } catch (e) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      this.index = offline ? { st: 'offline', data: null, line: T.offline } : { st: 'down', data: null, line: URL_ARGS_TEXT.cantReach(geneInfoHost(), indexWhy(e, URL_ARGS_TEXT.blocked)) };
    }
  }

  retry() {
    void this.loadIndex();
  }

  // ---------------------------------------------------------------- blocks

  private get reference() {
    const id = dsInfo.info.reference;
    return typeof id === 'string' && id ? library.get(id) : null;
  }

  /** "from Human + P. falciparum" | "guessed from gene IDs" | '' */
  get heading(): { text: string; full: string } {
    if (this.held?.kind === 'split') return { text: SPLIT_TEXT.byPrefix, full: SPLIT_TEXT.byPrefix };
    const ref = this.reference;
    if (ref) return { text: T.fromRef(ref.name), full: ref.name };
    return this.guessedGenome ? { text: T.guessed, full: T.guessed } : { text: '', full: '' };
  }

  private get guessedGenome(): ResolvedGenome | null {
    const reg = genomeStore.reg;
    for (const id of datasetOrg.genomes) {
      const g = genomeById(reg, id);
      if (g) return g;
    }
    return null;
  }

  get blocks(): Block[] {
    const reg = genomeStore.reg;
    const ref = this.reference;
    const idx = this.index.data;
    const genes = steps.values[this.stepKey]?.genes;
    const mask = typeof genes === 'string' && genes ? genes : null;
    // the genome's code; an earlier run's spelling of it ("HsapiensGRCh38") is kept, as gene_genome holds it
    const runs = geneInfoRuns(dataset.summary?.history);
    const tagOf = (g: ResolvedGenome) => {
      const codes = genomeCodes(g);
      return runs.findLast((r) => r.only && codes.includes(r.only))?.only ?? (codes[0] || g.id);
    };
    const make = (g: ResolvedGenome, aligned: string | null): Block => {
      const hosted = hostedFor(idx, reg, g.id);
      return {
        key: g.id,
        genome: g,
        title: groupTitle(componentView(reg, { genome: g.id, annotation: null })),
        short: genomeTag(reg, g),
        nGenes: null,
        aligned,
        mask,
        tag: tagOf(g),
        hosted,
        veupath: veupathOf(reg, g, hosted?.site ? { site: hosted.site, code: hosted.code } : undefined),
      };
    };
    const held = this.held;
    if (held) {
      // a block per genome of gene_genome; the reference only says what it was aligned to
      const used = new Set<string>();
      return held.genomes.map(({ value, n }): Block => {
        const g = resolveGenome(reg, value);
        const comp = g ? ref?.components.find((c) => c.genome === g.id) : undefined;
        const b: Block = g && !used.has(g.id)
          ? make(g, comp ? componentView(reg, comp).release : '')
          : { key: value, genome: g, title: value, short: value, nGenes: null, aligned: null, mask, tag: '', hosted: null, veupath: null };
        if (g) used.add(g.id);
        return { ...b, tag: value, nGenes: n };
      });
    }
    if (ref) {
      const out: Block[] = [];
      for (const c of ref.components) {
        const g = genomeById(reg, c.genome);
        if (g) out.push(make(g, componentView(reg, c).release));
      }
      if (out.length) return out;
    }
    const g = this.guessedGenome;
    // a guessed genome: no reference, so `Aligned to` is Not set (· Set in Info)
    if (g) return [make(g, '')];
    return [{ key: '', genome: null, title: T.allGenes, short: T.allGenes, nGenes: dataset.summary?.n_vars ?? null, aligned: null, mask, tag: '', hosted: null, veupath: null }];
  }

  /** a genome block's genes by table membership (null: not counted) */
  private counted(b: Block): { n: number; conflicts: number } | null {
    const c = this.counts;
    if (!b.tag || !c?.members || c.key !== this.asked) return null;
    const i = c.blocks.indexOf(b.tag);
    const r = i < 0 ? null : c.members.blocks[i];
    return r && r.n_genes != null ? { n: r.n_genes, conflicts: r.n_conflict } : null;
  }

  /** a block's genes (null: not known yet) */
  genes(b: Block): number | null {
    if (this.held) return b.nGenes;
    return b.genome ? (this.counted(b)?.n ?? null) : b.nGenes;
  }

  /** a block heading's muted line: "5,720 genes · by gene table" (" · within <column>" with a `genes` mask);
   *  a hosted release not fetched: "Counting…", "Counted at Run · can't reach <host>", "… · 24 MB to download" */
  genesLine(b: Block): string {
    // split, or from the file: known at once, whatever the source
    const held = this.held;
    if (held) return [`${n(b.nGenes ?? 0)} ${b.nGenes === 1 ? 'gene' : 'genes'}`, held.kind === 'split' ? SPLIT_TEXT.blockByPrefix : SPLIT_TEXT.blockFromFile, b.mask ? T.within(b.mask) : ''].filter(Boolean).join(' · ');
    const v = this.value(b);
    if (v === 'none') return '';
    const waiting = this.waiting(b, v);
    if (waiting) return waiting;
    const k = this.genes(b);
    if (k == null) return '';
    const count = `${n(k)} ${k === 1 ? 'gene' : 'genes'}`;
    if (!b.genome) return count;
    return [count, T.byTable, b.mask ? T.within(b.mask) : ''].filter(Boolean).join(' · ');
  }

  /** a hosted release not fetched: "Counting…" or "Counted at Run · …" ('': counted by its tables) */
  private waiting(b: Block, v = this.value(b)): string {
    const r = this.release(b, v);
    if (!r || this.inFiles(r.stem).gene) return '';
    const st = this.fetches[r.stem];
    if (st === 'loading' || st === undefined) return T.counting;
    if (st === 'failed') return `${T.countedAtRun} · ${T.cantReachHost(geneInfoHost())}`;
    if (st !== 'big') return '';
    const m = this.metas[r.stem];
    const full = typeof m === 'object' ? m : r;
    return `${T.countedAtRun} · ${T.toDownload(resourceSize((full.genes.size ?? 0) + (full.aliases?.size ?? 0)))}`;
  }

  /** the IDs tooltip: at most 10, then "+ 302 more" */
  private idsTip(m: { n: number; ids: string[] }): string {
    return [...m.ids, ...(m.n > m.ids.length ? [T.more(m.n - m.ids.length)] : [])].join('\n');
  }

  /** genes in no genome's table: "312 genes in no genome · skipped", the IDs as its tooltip (every block counted) */
  get noGenome(): { text: string; ids: string } | null {
    const held = this.held;
    if (held) {
      // SPLIT_OPTIONS.lackingGene 'no_genome': the genes a release lacks are counted here too
      const lacking = SPLIT_OPTIONS.lackingGene === 'no_genome' ? this.blocks.reduce((k, b) => k + Math.max(0, (b.nGenes ?? 0) - (this.counted(b)?.n ?? b.nGenes ?? 0)), 0) : 0;
      const k = held.none.n + lacking;
      return k ? { text: T.noGenome(k), ids: this.idsTip({ n: k, ids: held.none.ids }) } : null;
    }
    const c = this.counts;
    if (!c?.members || !c.all || c.key !== this.asked || !c.members.none.n) return null;
    return { text: T.noGenome(c.members.none.n), ids: this.idsTip(c.members.none) };
  }

  /** after a split: "2 extra sequences · skipped" */
  get extra(): { text: string; ids: string } | null {
    const e = this.held?.extra;
    return e?.n ? { text: SPLIT_TEXT.extraSkipped(e.n), ids: this.idsTip(e) } : null;
  }

  /** genes two genomes have (sclab's conflicts): "4 genes in 2 genomes · first match kept", the IDs as its tooltip */
  get multi(): { text: string; ids: string } | null {
    if (this.held) return null;
    const c = this.counts;
    const m = c?.key === this.asked ? c.members?.multi : null;
    if (!m?.n) return null;
    return { text: T.multi(m.n), ids: this.idsTip(m) };
  }

  /** a genome given 0 genes: the block's blocker ("No genes match 3D7", "… · check the file" under a file) */
  noGenes(b: Block): string | null {
    if (!b.tag || this.counted(b)?.n !== 0 || (this.held && !b.nGenes)) return null;
    const v = this.value(b);
    return v === 'file' || v.startsWith('files:') ? `${T.noGenes(b.short)} · ${T.checkFile}` : T.noGenes(b.short);
  }

  // ---------------------------------------------------------------- the select

  /** Files' gene info tables of this genome (not hosted ones listed under Hosted) */
  private filesOf(b: Block): LibraryFile[] {
    return files.list.filter((f) => f.kind === 'gene_table' && f.meta?.gene_info?.role !== 'aliases' && !!b.genome && (f.meta?.gene_info?.genome === b.genome.id || (f.organisms ?? []).includes(b.genome.id)));
  }

  /** a hosted release's tables already in Files */
  inFiles(stem: string): { gene: LibraryFile | null; aliases: LibraryFile | null } {
    const of = (role: string, suffix: string) => files.list.find((f) => (f.meta?.gene_info?.stem === stem && f.meta?.gene_info?.role === role) || f.name === `${stem}.${suffix}`) ?? null;
    return { gene: of('gene_info', 'genes.tsv.gz'), aliases: of('aliases', 'aliases.tsv.gz') };
  }

  private fileLabel(f: LibraryFile): string {
    return f.meta?.gene_info?.release || releaseLabel(f.name) || f.name;
  }

  /** the chosen option's text (the select's tooltip: a narrow select cuts it) */
  optionLabel(b: Block, value: string): string {
    for (const g of this.options(b)) for (const o of g.options) if (o.value === value) return o.label;
    return '';
  }

  options(b: Block): OptionGroup[] {
    const reg = genomeStore.reg;
    const groups: OptionGroup[] = [];
    const hostedStems = new Set<string>();
    if (this.index.st === 'ok') {
      const items: Option[] = [];
      if (b.hosted) {
        for (const r of b.hosted.releases) {
          hostedStems.add(r.stem);
          const tags = [r.stem === b.hosted.latest ? T.latest : '', b.aligned && r.label.toLowerCase() === b.aligned.toLowerCase() ? T.asAligned : '', this.inFiles(r.stem).gene ? T.inFilesTag : ''];
          items.push({ value: `hosted:${r.stem}`, label: r.label + tags.join('') });
        }
      }
      if (items.length) groups.push({ label: T.hosted, options: items });
    }
    const own = this.filesOf(b).filter((f) => !(f.meta?.gene_info?.stem && hostedStems.has(f.meta.gene_info.stem)));
    if (own.length) groups.push({ label: T.inFiles, options: own.map((f) => ({ value: `files:${f.path}`, label: this.fileLabel(f) + T.inFilesTag })) });
    groups.push({ label: '', options: [{ value: 'file', label: T.file }, { value: 'none', label: T.none }] });
    return groups;
  }

  private defaultValue(b: Block): string {
    if (b.hosted) return `hosted:${b.hosted.latest}`;
    return 'file';
  }

  /** the select's value: the user's, while it is still offered; else the default */
  value(b: Block): string {
    const v = this.choice[this.k(b)];
    if (v && this.options(b).some((g) => g.options.some((o) => o.value === v))) return v;
    return this.defaultValue(b);
  }

  set(b: Block, v: string) {
    this.choice[this.k(b)] = v;
    const f = v.startsWith('files:') ? v.slice(6) : '';
    if (f) void this.checkFiles(b, f);
  }

  /** the hosted release a value names, with its meta once read (asked for here, read after this call) */
  release(b: Block, v = this.value(b)): HostedRelease | null {
    if (!v.startsWith('hosted:')) return null;
    const stem = v.slice(7);
    const idx = this.index.data;
    const r = b.hosted?.releases.find((x) => x.stem === stem) ?? idx?.genomes.flatMap((g) => g.releases).find((x) => x.stem === stem) ?? null;
    if (!r) return null;
    const m = this.metas[stem];
    if (m === undefined) queueMicrotask(() => void this.withMeta(r));
    return typeof m === 'object' ? m : r;
  }

  /** a release with its meta.json and sizes (the index's entry when the meta can't be read: no checksum, no counts) */
  async withMeta(r: HostedRelease): Promise<HostedRelease> {
    const m = this.metas[r.stem];
    if (typeof m === 'object') return m;
    if (m === 'failed') return r;
    if (m === 'loading') {
      for (let i = 0; i < 600 && this.metas[r.stem] === 'loading'; i++) await new Promise((ok) => setTimeout(ok, 50));
      const x = this.metas[r.stem];
      return typeof x === 'object' ? x : r;
    }
    this.metas[r.stem] = 'loading';
    try {
      const full = await fetchMeta(r);
      this.metas[r.stem] = full;
      return full;
    } catch {
      this.metas[r.stem] = 'failed';
      return r;
    }
  }

  /** the muted / amber lines under the select */
  lines(b: Block): { text: string; warn?: boolean; mono?: boolean }[] {
    const out: { text: string; warn?: boolean }[] = [];
    const v = this.value(b);
    const r = this.release(b, v);
    if (r) {
      if (!this.inFiles(r.stem).gene) {
        const parts = [r.genes.n != null ? `${n(r.genes.n)} ${r.genes.n === 1 ? 'gene' : 'genes'}` : '', r.genes.size != null ? resourceSize(r.genes.size + (r.aliases?.size ?? 0)) : '', r.license].filter(Boolean);
        if (parts.length) out.push({ text: parts.join(' · ') });
      }
      if (r.meta && (!r.aliases || r.oldIds === false)) out.push({ text: T.noAliases, warn: true });
    } else if (this.index.st === 'ok' && b.genome && !b.hosted) out.push({ text: T.notHosted(b.short) });
    else if (this.index.st === 'ok' && !b.genome && v === 'file') out.push({ text: GENE_OFFER_TEXT.none });
    if (v.startsWith('files:') && !this.aliasesFor(b, v.slice(6))) out.push({ text: T.noAliases });
    const last = this.lastRun(b);
    if (last && v !== 'none') out.push({ text: T.attached(runRelease(last)) });
    return out;
  }

  /** this genome's latest run in History */
  lastRun(b: Block): GeneInfoRun | null {
    const runs = latestByGenome(dataset.summary?.history);
    if (!b.genome) return runs.find((r) => !r.genes) ?? null;
    const codes = genomeCodes(b.genome).map((c) => c.toLowerCase());
    return runs.find((r) => codes.includes(r.genome.toLowerCase())) ?? null;
  }

  /** an In Files table's alias table: one of the same genome and release */
  private aliasesFor(b: Block, path: string): LibraryFile | null {
    const f = files.list.find((x) => x.path === path);
    const rel = f ? this.fileLabel(f) : '';
    return files.list.find((x) => x.meta?.gene_info?.role === 'aliases' && x.meta.gene_info.genome === b.genome?.id && (x.meta.gene_info.release || '') === (f?.meta?.gene_info?.release || rel)) ?? null;
  }

  // ---------------------------------------------------------------- File…: the release, the links, the drop zone

  drop(b: Block): DropState {
    return this.drops[this.k(b)] ?? emptyDrop();
  }
  private patch(b: Block | string, p: Partial<DropState>) {
    const k = this.k(b);
    this.drops[k] = { ...(this.drops[k] ?? emptyDrop()), ...p };
  }

  /** the Release combo's choices: the index's releases for the genome, then the registry's */
  releaseChoices(b: Block): string[] {
    const reg = genomeStore.reg;
    const out = [...(b.hosted?.releases.map((r) => r.label) ?? [])];
    for (const a of reg.annotations) if (b.genome && a.genome === b.genome.id && a.release && !out.includes(a.release)) out.push(a.release);
    return out;
  }

  /** the Release: typed, else a dropped file's (when it is of the genome's own source: another source's release
   *  describes only that file, never this genome's links), else the site's latest, else Aligned to */
  releaseText(b: Block): string {
    const d = this.drop(b);
    if (d.release != null) return d.release;
    const fromFile = [d.gene?.release, d.aliases?.release].find((r) => !!r && this.ownSource(b, r));
    if (fromFile) return fromFile;
    const latest = b.hosted?.releases.find((r) => r.stem === b.hosted?.latest);
    return latest?.label ?? b.aligned ?? '';
  }

  /** a release ("Ensembl 116") is of the block's genome's source (its VEuPathDB site or hosted source); true when
   *  either is unknown */
  private ownSource(b: Block, release: string): boolean {
    const own = b.veupath?.site || b.hosted?.source || '';
    const m = /^(\D+?)\s*\d/.exec(release.trim());
    return !own || !m || m[1].trim().toLowerCase() === own.toLowerCase();
  }

  setRelease(b: Block, text: string) {
    this.patch(b, { release: text });
  }

  /** VEuPathDB's two links for the Release (null: not a VEuPathDB genome; `downloads` only: no organism code) */
  links(b: Block): { site: string; files: { name: string; url: string }[]; downloads: string | null } | null {
    if (!b.veupath?.site) return null;
    const l = veupathLinks(b.veupath.site, this.releaseText(b), b.veupath.code);
    return { site: b.veupath.site, files: l ? [l.aliases, l.gff] : [], downloads: l ? null : veupathDownloads(b.veupath.site) };
  }

  /** Files dropped or chosen in a block: each saved to Files › Gene info, its role read from its content. */
  async addFiles(b: Block, list: (Blob & { name: string })[]) {
    for (const file of list) await this.addOne(b, file);
  }

  private async addOne(b: Block, file: Blob & { name: string }) {
    const name = file.name;
    this.patch(b, { error: null, reading: T.reading(resourceSize(0) + ' of ' + resourceSize(file.size)), status: '' });
    let lf: LibraryFile;
    let existed = false;
    try {
      const r = await files.call('files.add', { file, name, kind: 'gene_table' }, {
        onEvent: (e) => {
          if (e.type === 'progress' && e.total) this.patch(b, { reading: runtime.backend.kind === 'kernel' ? LOAD_KERNEL_TEXT.uploading(e.done ?? 0, e.total) : T.reading(`${resourceSize(e.done ?? 0)} of ${resourceSize(e.total)}`) });
        },
      });
      lf = r.file;
      existed = !!r.existing;
    } catch (e) {
      this.patch(b, { reading: '', error: { text: T.cantRead(name, firstLine(e)), useFor: null, file: null } });
      return;
    }
    await this.takeFile(b, lf, existed, name);
  }

  /** Server files… (a kernel) or a URL from the Choose a table dialog: added to Files, then read as a dropped file. */
  async addSource(b: Block, c: { kind: 'server'; path: string; name: string } | { kind: 'url'; url: string; name: string }) {
    const name = c.name || (c.kind === 'url' ? (c.url.split(/[?#]/)[0].split('/').pop() ?? c.url) : c.path.split('/').pop()!);
    this.patch(b, { error: null, reading: T.reading(name) });
    try {
      const r = await files.call('files.add', c.kind === 'server' ? { server: c.path, name, kind: 'gene_table' } : { url: c.url, name, kind: 'gene_table' });
      await this.takeFile(b, r.file, !!r.existing, name);
    } catch (e) {
      this.patch(b, { reading: '', error: { text: T.cantRead(name, firstLine(e)), useFor: null, file: null } });
    }
  }

  /** A library file (dropped, made from a GFF, a server file) as this block's: its role and counts, the genome check. */
  async takeFile(b: Block, lf: LibraryFile, existed = true, given?: string) {
    // the name as dropped (Files may have renamed a second copy): its stem and _GeneAliases.txt ending tell the role
    const name = given || lf.name;
    this.patch(b, { reading: T.reading(name), error: null });
    let s: GeneInfoSniff;
    try {
      s = await runtime.backend.call('gene_info.sniff', { path: lf.path, name });
    } catch (e) {
      s = { role: null, format: null, n: null, source: '', release: '', genome: '', error: firstLine(e) };
    }
    if (!s.role || s.n == null) {
      if (!existed) await files.call('files.remove', { sha256: lf.sha256, force: true }).catch(() => {});
      await files.load().catch(() => {});
      this.patch(b, { reading: '', error: { text: s.error && s.error !== 'not gene info' ? T.cantRead(name, s.error) : T.notGeneInfo, useFor: null, file: null } });
      return;
    }
    const release = s.source && s.release ? `${s.source} ${s.release}` : '';
    const df: DropFile = { path: lf.path, sha256: lf.sha256, name, role: s.role, format: s.format, n: s.n, release };
    // the file name's genome another block has: refused here, offered there
    const reg = genomeStore.reg;
    const named = s.genome ? genomeForCode(reg, s.genome) : null;
    if (named && b.genome && named.id !== b.genome.id) {
      const other = this.blocks.find((x) => x.genome?.id === named.id);
      await files.load().catch(() => {});
      this.patch(b, { reading: '', error: { text: T.wrongGenome(name, genomeTag(reg, named)), useFor: other ? other.key : null, file: df } });
      return;
    }
    await this.tag(df, b);
    // a custom gene table: its ID column and Preview are the step panel's (the table is the step's path)
    if (df.role === 'gene_info' && df.format === 'table' && !/\.genes\.tsv(\.gz)?$/i.test(df.name)) geneInfoUi.pickTable(df.path);
    this.patch(b, { reading: '', [df.role === 'gene_info' ? 'gene' : 'aliases']: df, status: `${name} · ${df.role === 'gene_info' ? T.roleGene(df.n) : T.roleAliases(df.n)}` });
    await this.recheck(b);
  }

  /** Files: the genome and release tags of a dropped file */
  private async tag(df: DropFile, b: Block) {
    if (!b.genome) return;
    const f = files.list.find((x) => x.sha256 === df.sha256);
    const meta = { ...(f?.meta ?? {}), gene_info: { role: df.role, genome: b.genome.id, release: df.release, stem: stemParts(df.name) ? df.name.replace(/(_GeneAliases\.txt|\.(gff3?|gtf|genes\.tsv|aliases\.tsv))(\.gz)?$/i, '') : '' } };
    await files.call('files.set_meta', { sha256: df.sha256, meta }).catch(() => {});
    await files.call('files.set_organisms', { sha256: df.sha256, organisms: [b.genome.id] }).catch(() => {});
    await files.load().catch(() => {});
  }

  /** "Use for ME49": the refused file goes to that block */
  async useFor(from: Block, to: string) {
    const d = this.drop(from);
    const target = this.blocks.find((x) => x.key === to);
    if (!d.error?.file || !target) return;
    const lf = files.list.find((x) => x.sha256 === d.error!.file!.sha256);
    this.patch(from, { error: null });
    this.set(target, 'file');
    if (lf) await this.takeFile(target, lf);
  }

  /** ×: the file leaves the block (it stays in Files) */
  removeFile(b: Block, role: 'gene_info' | 'aliases') {
    this.patch(b, role === 'gene_info' ? { gene: null, match: null, status: '' } : { aliases: null, status: '' });
    void this.recheck(b);
  }

  /** the match line (one genome): sclab's dry run of the block's files on the dataset's genes */
  async recheck(b: Block) {
    const d = this.drop(b);
    if (!d.gene) {
      this.patch(b, { match: null });
      return;
    }
    await this.checkPaths(b, d.gene.path, d.aliases?.path ?? null, d.gene.format === 'table');
  }

  private async checkFiles(b: Block, path: string) {
    await this.checkPaths(b, path, this.aliasesFor(b, path)?.path ?? null, false);
  }

  private async checkPaths(b: Block, gene: string, aliases: string | null, table: boolean) {
    // several genomes: each block's heading counts its genes (gene_info.members); the match line is one genome's
    // (split: each block's match line counts by gene_info.members)
    if (this.held || this.blocks.length > 1) {
      this.patch(b, { match: null });
      return;
    }
    try {
      // on the genome's genes (its tables', as the run): "6,100 of 6,105 genes matched", not of the whole dataset
      const idc = table ? this.idColumn(gene) : null;
      const args = { path: gene, aliases, key: this.matchKey, id_column: idc };
      const genome = this.genomeArg(b, gene, idc, aliases) || null;
      let r = await runtime.backend.call('gene_info.check', { ...args, genome });
      // a custom table whose ID column isn't known yet: as its run will (genomeArg), on all genes
      if (genome && r.error && /genome= needs a gene table/.test(r.error) && this.blocks.length === 1) r = await runtime.backend.call('gene_info.check', { ...args, genome: null });
      if (r.error) {
        this.patch(b, { match: null, error: { text: T.cantRead(gene.split('/').pop() ?? gene, r.error), useFor: null, file: null } });
        return;
      }
      if (!r.matched) {
        this.patch(b, { match: null, error: { text: table && !aliases ? T.noMatch : T.noMatchGenome, useFor: null, file: null } });
        return;
      }
      this.patch(b, { match: { matched: r.matched, total: r.total } });
    } catch {
      this.patch(b, { match: null });
    }
  }

  /** A run's (and dry run's) `genome=`: the block's code; '' for All genes, and for the one block of a custom table
   *  whose ID column is none of the gene ID columns, without an alias table (sclab: "genome= needs a gene table with a
   *  gene_id column"; it runs on all genes, as before genome=) */
  private genomeArg(b: Block, path: string, idColumn: string | null | undefined, aliases: string | null | undefined): string {
    if (!b.tag || aliases || this.held || this.blocks.length > 1) return b.tag;
    const ids = TABLE_ID_COLUMNS as readonly string[];
    const d = this.drop(b).gene;
    const header = d?.path === path && d.format === 'table' ? (d.columns ?? null) : null;
    const custom = idColumn ? !ids.includes(idColumn) : !!header && !header.some((c) => ids.includes(c));
    return custom ? '' : b.tag;
  }

  /** "5,691 of 5,720 genes matched", amber under half with "· check the genome and release" */
  matchLine(b: Block): { text: string; warn: boolean } | null {
    const held = !!this.held;
    let m = this.drop(b).match;
    if (held) {
      // every block: the genes of its genome that its tables have
      const v = this.value(b);
      if (v === 'none') return null;
      const waiting = this.waiting(b, v);
      if (waiting) return { text: waiting, warn: false };
      const c = this.counted(b);
      m = c && b.nGenes ? { matched: Math.min(c.n, b.nGenes), total: b.nGenes } : null;
    }
    if (!m || !m.total) return null;
    const warn = m.matched / m.total < 0.5;
    return { text: T.matched(m.matched, m.total) + (warn ? T.checkGenome : ''), warn };
  }

  /** `Match on`'s choices without what gene info itself wrote (gene_id_current / _status / _targets, gene_genome and
   *  every column a run attached: biotype, description, …): matching on a run's output is matching on itself */
  matchOptions<T>(opts: readonly T[]): T[] {
    const out = new Set([...STATUS_COLS, ...geneInfoRuns(dataset.summary?.history).flatMap((r) => r.added)]);
    const own = (c: string) => out.has(c) || STATUS_COLS.some((x) => new RegExp(`^${x}_\\d+$`).test(c));
    return opts.filter((o) => {
      const v: unknown = Array.isArray(o) ? o[1] : o;
      return typeof v !== 'string' || !own(v);
    });
  }

  // ---------------------------------------------------------------- columns

  private sourceCols(b: Block): string[] {
    const v = this.value(b);
    if (v === 'none') return [];
    if (v.startsWith('hosted:')) return HOSTED_COLS;
    if (v.startsWith('files:')) {
      const f = files.list.find((x) => x.path === v.slice(6));
      return f && /\.(gff3?|gtf)(\.gz)?$/i.test(f.name) ? GFF_COLS : f?.meta?.gene_info?.stem ? HOSTED_COLS : this.tableCols(f?.path ?? '');
    }
    const g = this.drop(b).gene;
    if (!g) return [];
    return g.format === 'gff' ? GFF_COLS : this.tableCols(g.path);
  }

  /** a custom table's columns: the step's panel (its table picked as the step's path), else the hosted form */
  private tableCols(path: string): string[] {
    const p = steps.panels[this.stepKey];
    if (p?.params?.path?.value === path && p.params.columns?.options) return p.params.columns.options.map(([, v]) => String(v));
    return HOSTED_COLS.filter((c) => !(TABLE_ID_COLUMNS as readonly string[]).includes(c));
  }

  /** the Columns checklist: every chosen source's columns, in block order */
  get columns(): string[] {
    const out: string[] = [];
    for (const b of this.blocks) for (const c of this.sourceCols(b)) if (!out.includes(c)) out.push(c);
    return out;
  }
  ticked(c: string): boolean {
    return !(this.unticked[this.ds] ?? []).includes(c);
  }
  tick(c: string, on: boolean) {
    const cur = new Set(this.unticked[this.ds] ?? []);
    if (on) cur.delete(c);
    else cur.add(c);
    this.unticked[this.ds] = [...cur];
  }
  setAll(on: boolean) {
    this.unticked[this.ds] = on ? [] : [...this.columns];
  }
  get exists(): Set<string> {
    return new Set(dataset.summary?.var_columns ?? []);
  }

  // ---------------------------------------------------------------- Run

  get stepKey(): string {
    return steps.items.find((i) => i.step.name === GENE_INFO_STEP)?.key ?? '';
  }

  /** blocks that attach on Run */
  private get active(): Block[] {
    return this.blocks.filter((b) => this.value(b) !== 'none');
  }

  /** Run's reason (null: Run is on) */
  reason(): string | null {
    const act = this.active;
    if (!act.length) return T.chooseSource;
    for (const b of act) {
      if (this.value(b) !== 'file') continue;
      const d = this.drop(b);
      if (!d.gene) return d.aliases ? T.needsGeneInfo(b.short) : T.addFile(b.short);
    }
    for (const b of act) {
      const no = this.noGenes(b);
      if (no) return no;
    }
    if (!this.columns.some((c) => this.ticked(c))) return T.chooseColumns;
    return null;
  }

  /** bytes to download on Run: the hosted tables not in Files (null: a size not known, HEAD gave none) */
  get downloadBytes(): number | null {
    let sum = 0;
    for (const b of this.active) {
      const r = this.release(b);
      if (!r) continue;
      const have = this.inFiles(r.stem);
      if (this.fetched.has(r.stem)) continue;
      const todo = [have.gene ? null : r.genes, r.aliases && !have.aliases ? r.aliases : null].filter((f) => !!f);
      for (const f of todo) {
        if (f.size == null) return null;
        sum += f.size;
      }
    }
    return sum;
  }

  /** above Run: "Downloads 2.5 MB", else "Under 5 s"; '' when a download's size is not known */
  get estimateText(): string {
    const b = this.downloadBytes;
    return b == null ? '' : b > 0 ? T.downloads(resourceSize(b)) : T.under5;
  }

  /** In the job, before the runs: the hosted tables downloaded (sha256 checked) and saved to Files (on a kernel,
   *  uploaded); the files each run reads. A failure fails the step, nothing written; tables that arrived stay. */
  async prepare(_key: string, job: { line: (t: string) => void; signal: AbortSignal }) {
    this.resolved = {};
    for (const b of this.active) {
      const v = this.value(b);
      const hosted = this.release(b, v);
      const r = hosted ? await this.withMeta(hosted) : null;
      if (r) {
        const have = this.inFiles(r.stem);
        const gene = have.gene ?? (await this.download(b, r, 'gene_info', job));
        const ali = r.aliases ? (have.aliases ?? (await this.download(b, r, 'aliases', job))) : null;
        this.resolved[b.key] = { gene: gene.path, aliases: ali?.path ?? null, format: 'table', columns: HOSTED_COLS, idColumn: 'gene_id' };
      } else if (v.startsWith('files:')) {
        const path = v.slice(6);
        const f = files.list.find((x) => x.path === path);
        const gff = !!f && /\.(gff3?|gtf)(\.gz)?$/i.test(f.name);
        this.resolved[b.key] = { gene: path, aliases: this.aliasesFor(b, path)?.path ?? null, format: gff ? 'gff' : 'table', columns: this.sourceCols(b), idColumn: gff ? null : f?.meta?.gene_info?.stem ? 'gene_id' : this.idColumn(path) };
      } else if (v === 'file') {
        const d = this.drop(b);
        if (!d.gene) continue;
        this.resolved[b.key] = { gene: d.gene.path, aliases: d.aliases?.path ?? null, format: d.gene.format === 'gff' ? 'gff' : 'table', columns: this.sourceCols(b), idColumn: d.gene.format === 'gff' ? null : this.idColumn(d.gene.path) };
      }
    }
  }

  private idColumn(path: string): string | null {
    const k = this.stepKey;
    const p = steps.panels[k];
    if (p?.params?.path?.value === path) return (steps.values[k]?.id_column as string | undefined) ?? (p.params.id_column?.value as string | null) ?? null;
    return null;
  }

  /** A replay stopped by a hosted table missing from Files (replayDownload.ts): its release in the index, by the file
   *  name's stem, with the same sha256 as recorded; null when not hosted (any more). */
  async replayDownload(m: ReplayMissing): Promise<(() => Promise<void>) | null> {
    const hit = /^(.+)\.(genes|aliases)\.tsv\.gz$/.exec(m.name);
    if (!hit) return null;
    if (this.index.st !== 'ok') await this.loadIndex();
    const entry = this.index.data?.genomes.flatMap((g) => g.releases).find((x) => x.stem === hit[1]);
    const r = entry ? await this.withMeta(entry) : null;
    const f = hit[2] === 'genes' ? r?.genes : r?.aliases;
    if (!r || !f || (m.sha256 && f.sha256 && f.sha256 !== m.sha256)) return null;
    const role = hit[2] === 'genes' ? 'gene_info' : 'aliases';
    return async () => {
      const g = genomeForCode(genomeStore.reg, r.genome);
      const block = { key: g?.id ?? '', genome: g } as Block;
      await this.download(block, r, role, { line: () => {}, signal: new AbortController().signal });
    };
  }

  private async download(b: Block, r: HostedRelease, role: 'gene_info' | 'aliases', job: { line: (t: string) => void; signal: AbortSignal }): Promise<LibraryFile> {
    const f = role === 'gene_info' ? r.genes : r.aliases!;
    const name = `${r.stem}.${role === 'gene_info' ? 'genes' : 'aliases'}.tsv.gz`;
    // fetched on select (sha256 checked then): no second download
    const got = this.fetched.get(r.stem);
    let bytes: Uint8Array<ArrayBuffer>;
    if (got && (role === 'gene_info' ? got.genes : got.aliases)) bytes = (role === 'gene_info' ? got.genes : got.aliases)!;
    else {
      try {
        bytes = await downloadHosted(f, GENE_OFFER_TEXT.mismatch, (done, total) => job.line(FILES_TEXT.downloading(r.label, done, total)), job.signal);
      } catch (e) {
        if (job.signal.aborted) throw e;
        throw new BackendError({ type: 'DownloadError', message: FILES_TEXT.cantDownload(r.label, firstLine(e)) });
      }
    }
    const added = await files.call('files.add', { file: new Blob([bytes]), name, kind: 'gene_table' }, {
      onEvent: (e) => {
        if (e.type === 'progress' && e.total && runtime.backend.kind === 'kernel') job.line(LOAD_KERNEL_TEXT.uploading(e.done ?? 0, e.total));
      },
    });
    const sha = added.file.sha256;
    const hosted = { id: r.stem, name: r.label, source: r.source, release: r.release, genome: r.genome, organism: b.genome?.organism_name ?? '', license: r.license, citation: r.citation, url: f.url };
    await files.call('files.set_meta', { sha256: sha, meta: { ...(added.file.meta ?? {}), hosted, gene_info: { role, genome: b.genome?.id ?? '', release: r.label, stem: r.stem } } });
    if (b.genome) await files.call('files.set_organisms', { sha256: sha, organisms: [b.genome.id] });
    await files.load();
    return files.list.find((x) => x.sha256 === sha) ?? added.file;
  }

  /** One sclab run per genome with a source, in the reference's order ("Attaching 3D7"); the later ones replace. */
  plan(key: string): RunPart[] {
    const values = steps.values[key] ?? {};
    const conflict = (values.on_conflict as string | undefined) ?? 'replace';
    const ticked = this.columns.filter((c) => this.ticked(c));
    const parts: RunPart[] = [];
    let i = 0;
    for (const b of this.active) {
      const r = this.resolved[b.key];
      if (!r) continue;
      const over: Record<string, unknown> = {
        path: r.gene,
        columns: ticked.filter((c) => r.columns.includes(c)),
        on_conflict: i ? 'replace' : conflict,
        // every param given: a session keeps the last run's values (a second genome's aliases: '', not the first's)
        aliases: r.aliases ?? '',
        alignment_release: b.aligned ?? '',
        genes: b.mask,
        genome: this.genomeArg(b, r.gene, r.idColumn, r.aliases),
        id_column: r.idColumn,
        ...(this.held ? { key: this.matchKey } : {}),
      };
      parts.push({ tag: b.short, over, line: T.attaching(b.short), chip: '', independent: false });
      i++;
    }
    return parts;
  }

  /** The toast: "Attached 3 columns to 65,532 genes · 413 renamed · 13 ambiguous · 61 unknown" with Show genes. */
  doneToast(landed: number): { text: string; act: { label: string; run: () => void } | null } | null {
    const h = dataset.summary?.history ?? [];
    // the job's runs (with or without an alias table; the bookkeeping columns not counted)
    const runs = h.slice(h.length - landed).filter((e) => isGeneInfo(e.step) && e.status !== 'failed');
    if (!runs.length) return null;
    const cols = new Set<string>();
    let genes = 0;
    const counts: Record<Exclude<IdStatus, 'same'>, number> = { renamed: 0, ambiguous: 0, unknown: 0 };
    for (const e of runs) {
      const p = e.params ?? {};
      for (const c of Array.isArray(p.added) ? p.added.map(String) : []) if (!STATUS_COLS.includes(c)) cols.add(c);
      const sc = (p.provenance as { status_counts?: Record<string, number> } | undefined)?.status_counts;
      if (sc) {
        genes += typeof p.matched === 'number' ? p.matched : (sc.same ?? 0) + (sc.renamed ?? 0);
        for (const s of ID_CHANGED) counts[s] += sc[s] ?? 0;
      } else if (typeof p.matched === 'number') genes += p.matched;
    }
    const tail = ID_CHANGED.filter((s) => counts[s] > 0).map((s) => `${n(counts[s])} ${s}`);
    const text = T.attachedToast(cols.size, genes) + (tail.length ? ` · ${tail.join(' · ')}` : '');
    const firstStatus = ID_CHANGED.find((s) => counts[s] > 0);
    return { text, act: firstStatus ? { label: T.showGenes, run: () => this.showStatus(firstStatus, null) } : null };
  }

  /** The Gene IDs block: the last run per genome with status counts (an alias table), in block order ("All genes"
   *  for a run on all genes). */
  get summaryRows(): { key: string; label: string; counts: Record<IdStatus, number>; low: string }[] {
    const reg = genomeStore.reg;
    const runs = latestByGenome(dataset.summary?.history).filter((r) => r.counts);
    const order = this.blocks.map((b) => [b.tag, ...(b.genome ? genomeCodes(b.genome) : [])].map((c) => c.toLowerCase()));
    const at = (r: GeneInfoRun) => {
      const i = order.findIndex((codes) => codes.includes(r.genome.toLowerCase()));
      return i < 0 ? order.length : i;
    };
    return [...runs]
      .sort((a, b) => at(a) - at(b))
      .map((r) => {
        const label = genomeShort(reg, r.genome) || (runs.length === 1 && this.blocks.length === 1 && this.blocks[0].genome ? this.blocks[0].short : T.allGenes);
        const low = r.matched != null && r.total ? (r.matched / r.total < 0.5 ? T.lowMatch(label, r.matched, r.total) : '') : '';
        return { key: `${r.index}`, label, counts: r.counts!, low };
      });
  }

  /** tests */
  reset() {
    this.index = { st: 'loading', data: null, line: '' };
    this.indexAsked = false;
    this.counts = null;
    this.fetches = {};
    this.fetched.clear();
    this.seq++;
    this.asked = '';
    this.choice = {};
    this.drops = {};
    this.unticked = {};
    this.metas = {};
    this.resolved = {};
    this.keyChosen = {};
  }
}

export const geneInfoPanel = new GeneInfoPanel();

// the step's hooks: Run's reason (the panel's own is not used), the job's downloads and runs, the toast
steps.ownReasons.add(GENE_INFO_STEP);
steps.blockers[GENE_INFO_STEP] = () => geneInfoPanel.reason();
steps.prepares[GENE_INFO_STEP] = (key, job) => geneInfoPanel.prepare(key, job);
steps.plans[GENE_INFO_STEP] = (key) => geneInfoPanel.plan(key);
steps.doneToasts[GENE_INFO_STEP] = (_key, landed) => geneInfoPanel.doneToast(landed);
replayDownloaders[GENE_INFO_STEP] = (m) => geneInfoPanel.replayDownload(m);
