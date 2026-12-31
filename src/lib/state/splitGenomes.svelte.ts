// Split genomes (docs/contracts/split-genomes.md): the detection of genome prefixes (once per dataset version, when the
// Attach gene info panel opens), the prefix table's choices, the run, and what gene_genome holds afterwards (from the
// split, or from the file) for the panel's blocks. Panel: ui/workspace/SplitGenomes.svelte; rules: splitGenomes.ts.
import type { FrameTable } from '../backend';
import { genomeById } from '../genomes';
import { genomeCodes } from '../geneInfoGenomes';
import {
  ADD_GENOME,
  anySet,
  DETECT_PREFIXES,
  EXTRA,
  GENE_ID_COL,
  GENE_NAME_COL,
  GENOME_COL,
  type IdSource,
  lastSplit,
  needsSplit,
  NO_GENOME,
  NOT_PREFIX,
  proposal,
  recordedChoice,
  repeatCount,
  shared,
  SPLIT_OPTIONS,
  SPLIT_STEP,
  SPLIT_TEXT as T,
  splitToast,
  splitKind,
  splitMark,
  splitParams,
  tableRows,
  isGenomeChoice,
  wroteNameColumn,
  type PrefixRow,
  type SplitParams,
} from '../splitGenomes';
import { dataset } from './dataset.svelte';
import { dsInfo } from './datasetInfo.svelte';
import { genomeForm, genomeStore } from './genomes.svelte';
import { runtime } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

/** genes of a kind: how many, the first 10 IDs (the tooltip) */
export interface IdList {
  n: number;
  ids: string[];
}

/** What gene_genome holds, from the split or the file: the genomes in block order with their genes, the extra
 *  sequences, the genes in no genome. */
export interface Holding {
  kind: 'split' | 'file';
  genomes: { value: string; n: number }[];
  extra: IdList;
  none: IdList;
}

class SplitGenomesPanel {
  /** the detection's rows ([]: nothing to split, not asked yet, or a backend without it) */
  rows = $state.raw<PrefixRow[]>([]);
  /** what the run would do about a name column, as sclab says (detect_prefixes' `name_column`): "gene_name" (it
   *  writes it), "kept existing <column>"; null: not asked yet */
  nameColumn = $state.raw<string | null>(null);
  /** where the run would take gene_id from, when not the var_names (detect_prefixes' `id_column`) */
  private idPreview = $state.raw<IdSource | null>(null);
  open = $state(false);
  /** the user's choice per prefix */
  picked = $state<Record<string, string>>({});
  /** proposed rows opened and left: no longer "Suggested" */
  seen = $state<Record<string, boolean>>({});
  held = $state.raw<Holding | null>(null);
  /** the dataset's gene IDs, read when two prefixes go to one genome */
  ids = $state.raw<string[] | null>(null);
  /** "No prefix · 5,722 genes", after Not a prefix */
  announce = $state('');
  /** where focus goes next: `Change` after a split, the button that opened the section after Cancel, the first
   *  select when `Change` opens the table */
  focus = $state<'change' | 'open' | 'first' | null>(null);
  /** the click that moves focus to `Change` came from a pointer: no ring around it */
  quiet = false;
  /** the row whose select gets focus back when Add genome…'s dialog closes (its prefix) */
  returnTo = $state<string | null>(null);
  private dataKey = '';
  private detectKey = '';
  private heldKey = '';
  /** gene info's `genes` column: the genomes' genes are counted within it */
  private mask = $state<string | null>(null);
  private idsKey = '';
  private seq = 0;
  private heldSeq = 0;

  private get kind() {
    return splitKind(dataset.summary);
  }

  /** Detection and gene_genome's values, once per dataset version. */
  ensure() {
    const s = dataset.summary;
    if (!s) return;
    const mark = splitMark(s.history);
    const data = JSON.stringify([s.name, s.n_vars, s.live_id ?? '', mark]);
    if (data !== this.dataKey) {
      this.dataKey = data;
      this.cancel();
      this.held = null; // another dataset's (or an earlier split's) blocks never show
      this.heldKey = '';
      this.ids = null;
      this.idsKey = '';
    }
    const kind = this.kind;
    const reference = typeof dsInfo.info.reference === 'string' && dsInfo.info.reference ? dsInfo.info.reference : null;
    // var_columns: a name column since (Attach gene info's symbol) changes what the split would write
    const detect = JSON.stringify([data, kind, reference, genomeStore.user.genomes, genomeStore.user.references ?? [], s.var_columns]);
    if (detect !== this.detectKey) {
      this.detectKey = detect;
      // a file with its genomes in gene_genome (sclab-reads) has nothing to split
      if (kind === 'file') [this.rows, this.idPreview] = [[], null];
      else void this.detect(reference);
    }
    const held = JSON.stringify([data, kind, s.var_columns, this.mask]);
    if (held !== this.heldKey) {
      this.heldKey = held;
      const seq = ++this.heldSeq;
      if (!kind) this.held = null;
      else void this.readHeld(kind, seq);
    }
  }

  setMask(mask: string | null) {
    this.mask = mask;
  }

  private async detect(reference: string | null) {
    const seq = ++this.seq;
    let rows: PrefixRow[] = [];
    let nameColumn: string | null = null;
    let ids: IdSource | null = null;
    try {
      const r = await runtime.backend.call(DETECT_PREFIXES, { registry: genomeStore.forBackend, reference });
      rows = r.rows ?? [];
      nameColumn = r.name_column ?? null;
      ids = r.id_column ? { column: r.id_column, fallback: r.n_id_fallback ?? 0 } : null;
    } catch {
      rows = []; // a backend without the detection: nothing shows
    }
    if (seq !== this.seq) return;
    this.rows = rows;
    this.nameColumn = nameColumn;
    this.idPreview = ids;
  }

  /** where gene_id comes from, when not the var_names: the split's record, once split; else what a split would do */
  get idSource(): IdSource | null {
    return this.changing ? (lastSplit(dataset.summary?.history)?.record.ids ?? null) : this.idPreview;
  }

  /** the var columns the run writes (the line under the table) */
  get adds(): string[] {
    return [GENE_ID_COL, GENOME_COL, ...(SPLIT_OPTIONS.nameColumn && this.nameColumn === GENE_NAME_COL ? [GENE_NAME_COL] : [])];
  }

  /** adata.var's `names` (none: any one), a row per gene: its ID, then the columns */
  private async column(...names: string[]): Promise<FrameTable> {
    const s = dataset.summary!;
    const columns = names.length ? names : (s.var_columns ?? []).slice(0, 1);
    return await runtime.backend.call('var.table', { offset: 0, limit: s.n_vars, columns });
  }

  private async readHeld(kind: 'split' | 'file', seq: number) {
    try {
      const mask = this.mask;
      const t = await this.column(GENOME_COL, ...(mask ? [mask] : []));
      if (seq !== this.heldSeq) return;
      const at = t.columns.findIndex((c) => c.name === GENOME_COL);
      const within = mask ? t.columns.findIndex((c) => c.name === mask) : -1;
      const inMask = (v: unknown) => v === 'True' || v === 1;
      const counts = new Map<string, number>();
      const extra: IdList = { n: 0, ids: [] };
      const none: IdList = { n: 0, ids: [] };
      const list = (l: IdList, id: unknown) => {
        if (l.ids.length < 10) l.ids.push(String(id));
        l.n++;
      };
      for (const row of t.rows) {
        const v = row[at];
        if (v === null || v === '') list(none, row[0]);
        else if (v === EXTRA) list(extra, row[0]);
        else counts.set(String(v), (counts.get(String(v)) ?? 0) + (within < 0 || inMask(row[within]) ? 1 : 0));
      }
      // the split's table order (its record's), then by genes
      const record = kind === 'split' ? (lastSplit(dataset.summary?.history)?.record.rows ?? []) : [];
      const order = record.map((r) => r.genome);
      const rank = (v: string) => (order.indexOf(v) < 0 ? order.length : order.indexOf(v));
      const genomes = [...counts].map(([value, n]) => ({ value, n })).sort((a, b) => rank(a.value) - rank(b.value) || b.n - a.n);
      this.held = { kind, genomes, extra, none };
    } catch {
      if (seq === this.heldSeq) this.held = null;
    }
  }

  // ---------------------------------------------------------------- the offer and the table

  /** not split yet and something to split: the folded line */
  get offer(): boolean {
    return !this.kind && needsSplit(this.rows);
  }

  /** split already: `Change` opens the run's choices */
  get changing(): boolean {
    return this.kind === 'split';
  }

  get shown(): boolean {
    return this.open && (this.offer || this.changing);
  }

  /** the detection's rows, with those only the last run knows (Change) */
  private get detected(): PrefixRow[] {
    const rec = this.changing ? lastSplit(dataset.summary?.history)?.record : null;
    if (!rec) return this.rows;
    const extra = rec.rows
      .filter((r) => !this.rows.some((x) => x.prefix === r.prefix))
      .map((r): PrefixRow => ({ prefix: r.prefix, genome: r.genome === EXTRA ? null : r.genome, n: r.n ?? 0, examples: [], how: 'none', needs_split: r.prefix !== '', column: null }));
    return [...this.rows, ...extra];
  }

  /** the row's choice: the user's, else the last run's (Change), else the proposal */
  choice = (r: PrefixRow): string => {
    const own = this.picked[r.prefix];
    if (own !== undefined && (!isGenomeChoice(own) || genomeById(genomeStore.reg, own))) return own;
    const rec = this.changing ? lastSplit(dataset.summary?.history)?.record : null;
    return rec ? recordedChoice(genomeStore.reg, r, rec) : proposal(genomeStore.reg, r);
  };

  /** the choice the app proposes (decides which options a row has) */
  proposed(r: PrefixRow): string {
    return proposal(genomeStore.reg, r);
  }

  get table(): PrefixRow[] {
    return tableRows(this.detected, this.choice);
  }

  /** the row still shows the app's proposal, or is a prefix no genome matches that the user has not set */
  hasEvidence(r: PrefixRow): boolean {
    const own = this.picked[r.prefix] !== undefined;
    if (!own && !this.seen[r.prefix] && !this.changing) return true;
    return !own && !!r.prefix && this.choice(r) === NO_GENOME && this.proposed(r) === NO_GENOME;
  }

  markSeen(prefix: string) {
    if (!this.seen[prefix]) this.seen = { ...this.seen, [prefix]: true };
  }

  set(r: PrefixRow, v: string) {
    if (v === ADD_GENOME) {
      this.returnTo = r.prefix;
      genomeForm.open('', (id) => this.set(r, id));
      return;
    }
    const was = this.choice(r);
    this.picked = { ...this.picked, [r.prefix]: v };
    this.announce = '';
    if (v === NOT_PREFIX && was !== v) {
      const bare = this.table.find((x) => x.prefix === '');
      if (bare) this.announce = T.count(T.noPrefix, bare.n);
    }
  }

  get canSplit(): boolean {
    return anySet(this.table, this.choice);
  }

  /** prefix rows that will stay without a genome */
  /** the file's own var gene_id, with no gene_genome beside it: the split writes over it */
  get replacesFileId(): boolean {
    const cols = dataset.summary?.var_columns ?? [];
    return cols.includes(GENE_ID_COL) && !cols.includes(GENOME_COL);
  }

  get unassigned(): number {
    return this.table.filter((r) => r.prefix && this.choice(r) === NO_GENOME).length;
  }

  /** two prefixes on one genome, and how many gene IDs then repeat (read once needed) */
  get same(): { genome: string; prefixes: string[]; repeats: number }[] {
    const rows = this.table;
    const list = shared(rows, this.choice);
    if (list.length && this.ids === null && this.idsKey !== this.dataKey) {
      this.idsKey = this.dataKey;
      queueMicrotask(() => void this.readIds());
    }
    const all = this.detected.map((r) => r.prefix);
    return list.map((x) => ({ ...x, repeats: this.ids ? repeatCount(this.ids, x.prefixes, all) : 0 }));
  }

  private async readIds() {
    const key = this.idsKey;
    try {
      const t = await this.column();
      if (key === this.dataKey) this.ids = t.rows.map((r) => String(r[0]));
    } catch {
      if (key === this.dataKey) this.ids = [];
    }
  }

  toggle() {
    if (this.open) this.cancel();
    else {
      this.open = true;
      if (this.changing) this.focus = 'first';
    }
  }

  /** fold and drop the edits */
  cancel() {
    this.open = false;
    this.picked = {};
    this.seen = {};
    this.announce = '';
    this.returnTo = null;
    if (this.focus === 'first') this.focus = null;
  }

  // ---------------------------------------------------------------- the run

  params(): SplitParams {
    const s = dataset.summary;
    // as Attach gene info tags genes: the code of the genome's hosted tables, else (a species-wide entry has none) its id
    const value = (id: string) => ((g) => (g && !g.organism_level ? genomeCodes(g)[0] || g.id : id))(genomeById(genomeStore.reg, id));
    const out: SplitParams = { ...splitParams(this.table, this.choice, value), registry: genomeStore.forBackend };
    const reference = dsInfo.info.reference;
    if (typeof reference === 'string' && reference) out.reference = reference;
    // an earlier split's gene_name is replaced too (a file's own is kept by sclab)
    const ours = [GENE_ID_COL, GENOME_COL, ...(wroteNameColumn(s?.history) ? [GENE_NAME_COL] : [])];
    if (ours.some((c) => (s?.var_columns ?? []).includes(c))) out.on_conflict = 'replace';
    if (SPLIT_OPTIONS.nameColumn) out.name_column = true;
    return out;
  }

  async run(): Promise<boolean> {
    if (!this.canSplit || steps.busy) return false;
    if (!(await steps.runBasic(SPLIT_STEP, this.params() as unknown as Record<string, unknown>, T.title))) return false;
    this.cancel();
    this.focus = 'change';
    const record = lastSplit(dataset.summary?.history)?.record;
    if (record) toasts.push('success', splitToast(record));
    return true;
  }

  /** tests */
  reset() {
    this.cancel();
    this.rows = [];
    this.nameColumn = null;
    this.idPreview = null;
    this.held = null;
    this.ids = null;
    this.focus = null;
    this.returnTo = null;
    this.dataKey = this.detectKey = this.heldKey = this.idsKey = '';
  }
}

export const splitGenomes = new SplitGenomesPanel();
