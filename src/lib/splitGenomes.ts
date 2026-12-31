// Split genomes (docs/contracts/split-genomes.md): a reference of several genomes puts a genome prefix before each gene
// ID ("GRCh38_", "mm10___", "Pf_"). The one place the app names what it asks of sclab (the detection call, the recorded
// step, its params and columns), with the open questions' switches, the panel's strings and the prefix table's rules.
// Pure (no Svelte, no backend); state: state/splitGenomes.svelte.ts; panel: ui/workspace/SplitGenomes.svelte.
import { findGenome, genomeById, type Registry, type ResolvedGenome } from './genomes';
import { genomeCodes, genomeForCode, genomeTag } from './geneInfoGenomes';
import type { HistoryEntry } from './backend/protocol';

// ---------------------------------------------------------------- the names of sclab's (dev120)

/** the detection call (sclab.genomes.detect_prefixes over the open dataset) */
export const DETECT_PREFIXES = 'genomes.detect_prefixes';
/** the recorded step, not in the step list */
export const SPLIT_STEP = 'split_genomes';
/** the description History records for it */
export const SPLIT_STEP_TITLE = 'Split Genomes';
/** the var columns the step writes: the ID without its prefix, the gene's genome ("extra": none; NA: unassigned) */
export const GENE_ID_COL = 'gene_id';
export const GENOME_COL = 'gene_genome';
export const EXTRA = 'extra';
/** set by sclab-reads on a file's extra sequences; a split never writes it, and keeps those genes "extra" */
export const EXTRA_FLAG_COL = 'gene_extra_flag';
/** the prefix-free name column (SPLIT_OPTIONS.nameColumn) */
export const GENE_NAME_COL = 'gene_name';

/** The spec's questions as the user answered them (spec "User answers"; decision 8). */
export const SPLIT_OPTIONS: {
  /** also write a prefix-free name column (GENE_NAME_COL; sclab keeps a name column the dataset has); off: names keep
   *  their prefix until gene info is attached */
  nameColumn: boolean;
  /** a pasted gene list matches on gene_id where sclab's steps do (gene_sets.match_key); off: the dataset's IDs */
  setsByGeneId: boolean;
  /** after a split, a gene its release lacks: 'unknown' in Gene IDs, or counted with the genes in no genome */
  lackingGene: 'unknown' | 'no_genome';
} = { nameColumn: true, setsByGeneId: true, lackingGene: 'unknown' };

export type PrefixHow = 'genome column' | 'id pattern' | 'common prefix' | 'none';

/** One row of the detection: a prefix with its separator ('' : the genes without one, listed last). */
export interface PrefixRow {
  prefix: string;
  /** a registry genome id, or null */
  genome: string | null;
  n: number;
  /** up to 3 whole gene IDs */
  examples: string[];
  how: PrefixHow;
  /** a prefix to split off (false: the '' row) */
  needs_split: boolean;
  /** the var column the prefix comes from (how "genome column"), else null */
  column: string | null;
}

/** A prefix's target as the step records it: the genome and the code written in gene_genome, "extra", or null (no
 *  genome). The app sends the code alone. */
export type SplitTarget = string | { genome?: string | null; code?: string } | null;

/** The step's params: prefix ('' : no prefix) → genome code, "extra" or null. A "Not a prefix" row is left out.
 *  `genome_column`: the detection's column, when a row came from it. */
export interface SplitParams {
  prefixes: Record<string, string | null>;
  genome_column?: string | null;
  reference?: string | null;
  registry?: unknown;
  /** gene_id or gene_genome exist */
  on_conflict?: 'replace';
  /** SPLIT_OPTIONS.nameColumn: also write GENE_NAME_COL (sclab's default) */
  name_column?: boolean;
  /** sclab dev122: the var column gene_id comes from (null: the var_names); the app leaves it to sclab's "auto" */
  id_column?: string | null;
}

/** Where a split took gene_id from, other than the var_names (sclab's `id_column` and `n_id_fallback`). */
export interface IdSource {
  column: string;
  fallback: number;
}

const idsFrom = (s: IdSource | null | undefined): string => (s ? SPLIT_TEXT.idsFrom(s.column) + (s.fallback > 0 ? SPLIT_TEXT.fromNames(s.fallback) : '') : '');

// ---------------------------------------------------------------- strings (spec §8, verbatim; `// invented` otherwise)

const n = (x: number) => x.toLocaleString('en-US');
const genes = (k: number) => `${n(k)} ${k === 1 ? 'gene' : 'genes'}`;
const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

export const SPLIT_TEXT = {
  offer: "Gene IDs have genome prefixes · gene info can't match them",
  open: 'Split genomes…',
  title: 'Split genomes',
  split: 'Split genomes',
  again: 'Split again',
  cancel: 'Cancel',
  off: 'Choose a genome for a prefix',
  prefix: 'Prefix',
  genes: 'Genes',
  examples: 'Examples',
  genome: 'Genome',
  noPrefix: 'No prefix',
  genesUnit: (k: number) => (k === 1 ? 'gene' : 'genes'),
  extra: 'Extra sequences',
  notPrefix: 'Not a prefix',
  noGenome: 'No genome',
  addGenome: 'Add genome…',
  speciesGroup: (organism: string) => organism,
  fromPrefix: 'Suggested · from the prefix',
  aliasIs: (alias: string, genome: string) => ` · ${alias} is ${genome}`,
  fromColumn: 'Suggested · genome column',
  fromIds: 'Suggested · gene ID pattern',
  checkAssembly: ' · check the assembly',
  columnUnknown: (value: string) => `Genome column says ${value} · not in Genomes`,
  common: 'Common prefix · no genome found',
  unassigned: (k: number) => (k === 1 ? '1 prefix without a genome · its genes stay as they are' : `${n(k)} prefixes without a genome · their genes stay as they are`),
  // the spec gives two prefixes; three or more: "A, B and C all go to X" (invented)
  both: (prefixes: string[], genome: string) => `${andList(prefixes)} ${prefixes.length > 2 ? 'all' : 'both'} go to ${genome}`,
  repeats: (k: number) => ` · ${n(k)} gene ${k === 1 ? 'ID repeats' : 'IDs repeat'}`,
  adds: (cols: readonly string[] = [GENE_ID_COL, GENOME_COL], ids: IdSource | null = null) => `Adds ${cols.join(', ')}${idsFrom(ids)} · the dataset's gene IDs stay as they are`,
  replaces: 'Replaces the earlier split',
  // History's head fragment for the name column the split wrote (specs split-genomes.md "User answers"); none when kept
  addsName: ` · adds ${GENE_NAME_COL}`,
  // gene_id taken from a var column (sclab dev122's id_column), and the genes whose ID still came from their name;
  // both only when it happened
  idsFrom: (column: string) => ` · IDs from ${column}`,
  fromNames: (k: number) => ` · ${n(k)} ${k === 1 ? 'ID' : 'IDs'} from gene names`,
  // History's head line: "2 genomes · 4,399 + 3,105 genes · 2 extra sequences"
  historyHead: (perGenome: number[], extras: number) =>
    `${n(perGenome.length)} ${perGenome.length === 1 ? 'genome' : 'genomes'} · ${perGenome.map(n).join(' + ')} ${perGenome.reduce((s, k) => s + k, 0) === 1 ? 'gene' : 'genes'}${extras ? ` · ${n(extras)} extra ${extras === 1 ? 'sequence' : 'sequences'}` : ''}`,
  replacesFileId: `Replaces the file's ${GENE_ID_COL} column`,
  infoAttached: 'Gene info is attached · rerun Attach gene info after this',
  busy: 'Unavailable while a step runs',
  count: (label: string, k: number) => `${label} · ${genes(k)}`,
  selectName: (prefix: string) => (prefix ? `Genome for ${prefix}` : 'Genome for genes with no prefix'),
  changeName: 'Change the split',
  change: 'Change',
  byPrefix: 'split by genome prefix',
  blockByPrefix: 'by genome prefix',
  blockFromFile: 'from the file',
  extraSkipped: (k: number) => `${n(k)} extra ${k === 1 ? 'sequence' : 'sequences'} · skipped`,
  stale: 'Genomes changed since this run · rerun to update',
  toast: (inGenomes: number, genomes: number, extras: number) =>
    `Split genomes · ${genes(inGenomes)} in ${n(genomes)} ${genomes === 1 ? 'genome' : 'genomes'}${extras ? ` · ${n(extras)} extra ${extras === 1 ? 'sequence' : 'sequences'}` : ''}`,
} as const;

// ---------------------------------------------------------------- genomes

/** A genome value (the detection's, a recorded one, var gene_genome's) as a library genome: by id or code, else name or
 *  alias; null when the library doesn't know it. */
export function resolveGenome(reg: Registry, value: string | null | undefined): ResolvedGenome | null {
  if (!value || value === EXTRA) return null;
  return genomeById(reg, value) ?? genomeForCode(reg, value) ?? findGenome(reg, value);
}

/** A prefix without its separator ("mm10___" → "mm10"): what the genome column says, or a name of a genome. */
export const prefixStem = (prefix: string) => prefix.replace(/(_+|-)$/, '');

/** A detected genome as a row proposes it: a species-wide entry (the ID pattern names only the species) becomes the
 *  species' first assembly, `assumed` ("· check the assembly"). */
export function proposedGenome(reg: Registry, value: string | null): { genome: ResolvedGenome; assumed: boolean } | null {
  const g = resolveGenome(reg, value);
  if (!g) return null;
  if (!g.organism_level) return { genome: g, assumed: false };
  const named = reg.genomes.find((x) => x.organism === g.organism && !x.organism_level);
  return named ? { genome: named, assumed: true } : { genome: g, assumed: false };
}

/** A recorded or chosen genome's short label ("GRCh38", "3D7"); a genome no longer in the library as written. */
export function splitGenomeLabel(reg: Registry, value: string): string {
  const g = resolveGenome(reg, value);
  return g ? genomeTag(reg, g) : value;
}

/** The assembly a prefix names ("GRCh38_"), with `alias` when it names it another way ("mm10___", "hg38_"); null none.
 *  Under 3 characters says too little ("H-" is not the P. knowlesi genome H). */
export function prefixGenome(reg: Registry, prefix: string): { genome: ResolvedGenome; alias: string | null } | null {
  const stem = prefixStem(prefix);
  const g = stem.length < 3 ? null : resolveGenome(reg, stem);
  if (!g || g.organism_level) return null;
  const s = stem.toLowerCase();
  return { genome: g, alias: [g.name, ...genomeCodes(g)].some((x) => x.toLowerCase() === s) ? null : stem };
}

/** The genome the app suggests for a prefix, and where from: the prefix names the assembly ('prefix'), else the genome
 *  column's value ('column') or the genes' ID pattern ('ids'); null none. */
export function suggestion(reg: Registry, r: PrefixRow): { genome: ResolvedGenome; from: 'prefix' | 'column' | 'ids'; alias: string | null; assumed: boolean } | null {
  if (!r.prefix) return null;
  const found = r.how === 'genome column' || r.how === 'id pattern' ? proposedGenome(reg, r.genome) : null;
  const named = prefixGenome(reg, r.prefix);
  if (named && (!found || found.genome.organism === named.genome.organism)) return { ...named, from: 'prefix', assumed: false };
  return found && { ...found, from: r.how === 'genome column' ? 'column' : 'ids', alias: null };
}

/** The IDs without their prefix. */
export const stripPrefix = (id: string, prefix: string) => (prefix && id.startsWith(prefix) ? id.slice(prefix.length) : id);

// ---------------------------------------------------------------- the offer

/** There is something to split (the detection says so per row). */
export function needsSplit(rows: readonly PrefixRow[]): boolean {
  return rows.some((r) => r.needs_split);
}

/** The keys that open or change a closed select (Tab only passes it). */
export const opensSelect = (key: string) => key === ' ' || key === 'Enter' || key.startsWith('Arrow');

// ---------------------------------------------------------------- the table

/** A row's choice: a library genome's id, or one of these. */
export const AS_EXTRA = '__extra';
export const NOT_PREFIX = '__not';
export const NO_GENOME = '__none';
export const ADD_GENOME = '__add';

export const isGenomeChoice = (v: string) => !!v && !v.startsWith('__');

/** A row as the app proposes it. */
export const proposal = (reg: Registry, r: PrefixRow): string => suggestion(reg, r)?.genome.id ?? NO_GENOME;

/** A recorded run's choice for a detected row (Change): a detected common prefix the run left out was "Not a prefix". */
export function recordedChoice(reg: Registry, r: PrefixRow, rec: SplitRecord): string {
  const row = rec.rows.find((x) => x.prefix === r.prefix);
  if (!row) return r.prefix && r.how === 'common prefix' ? NOT_PREFIX : proposal(reg, r);
  if (row.genome === EXTRA) return AS_EXTRA;
  if (row.genome === null) return NO_GENOME;
  return (resolveGenome(reg, row.genome) ?? resolveGenome(reg, row.id))?.id ?? NO_GENOME;
}

/** The line under a row's select, for the app's suggestion or a prefix no genome matches (amber); null none. */
export function evidence(reg: Registry, r: PrefixRow): { text: string; warn: boolean } | null {
  const s = suggestion(reg, r);
  if (s?.from === 'prefix') return { text: SPLIT_TEXT.fromPrefix + (s.alias ? SPLIT_TEXT.aliasIs(s.alias, s.genome.name) : ''), warn: false };
  if (s) return { text: (s.from === 'column' ? SPLIT_TEXT.fromColumn : SPLIT_TEXT.fromIds) + (s.assumed ? SPLIT_TEXT.checkAssembly : ''), warn: false };
  if (!r.prefix || r.how === 'none') return null;
  // the column's value is the prefix without its separator
  return { text: r.how === 'genome column' ? SPLIT_TEXT.columnUnknown(prefixStem(r.prefix)) : SPLIT_TEXT.common, warn: true };
}

/** The rows as the table lists them: prefixes by gene count, high first; "No prefix" last, only when there are such
 *  genes (the genes of the "Not a prefix" rows counted there). */
export function tableRows(rows: readonly PrefixRow[], choices: (r: PrefixRow) => string): PrefixRow[] {
  const prefixed = rows.filter((r) => r.prefix !== '').sort((a, b) => b.n - a.n);
  const bare = rows.find((r) => r.prefix === '');
  const not = prefixed.filter((r) => choices(r) === NOT_PREFIX);
  const k = (bare?.n ?? 0) + not.reduce((s, r) => s + r.n, 0);
  if (!k) return prefixed;
  const examples = bare?.examples.length ? bare.examples : not.flatMap((r) => r.examples).slice(0, 3);
  return [...prefixed, { prefix: '', genome: bare?.genome ?? null, how: bare?.how ?? 'none', n: k, examples, needs_split: false, column: null }];
}

/** The step's params from the table (`rows`: tableRows; `value`: a chosen library genome as the step takes it). */
export function splitParams(rows: readonly PrefixRow[], choice: (r: PrefixRow) => string, value: (id: string) => string = (id) => id): Pick<SplitParams, 'prefixes' | 'genome_column'> {
  const prefixes: Record<string, string | null> = {};
  for (const r of rows) {
    const v = choice(r);
    if (v === NOT_PREFIX) continue;
    prefixes[r.prefix] = v === AS_EXTRA ? EXTRA : isGenomeChoice(v) ? value(v) : null;
  }
  const column = rows.find((r) => r.how === 'genome column' && r.column)?.column;
  return column ? { prefixes, genome_column: column } : { prefixes };
}

/** A row is set: a genome or Extra sequences. */
export const anySet = (rows: readonly PrefixRow[], choice: (r: PrefixRow) => string) => rows.some((r) => choice(r) === AS_EXTRA || isGenomeChoice(choice(r)));

/** The prefixes going to one genome (two or more of them), by genome id. */
export function shared(rows: readonly PrefixRow[], choice: (r: PrefixRow) => string): { genome: string; prefixes: string[] }[] {
  const by = new Map<string, string[]>();
  for (const r of rows) {
    const v = choice(r);
    if (r.prefix && isGenomeChoice(v)) by.set(v, [...(by.get(v) ?? []), r.prefix]);
  }
  return [...by].filter(([, p]) => p.length > 1).map(([genome, prefixes]) => ({ genome, prefixes }));
}

/** How many genes have an ID that repeats once these prefixes are removed, as the step's duplicates.n counts them
 *  (`ids`: the dataset's; a gene's prefix is the longest of `all` it starts with). */
export function repeatCount(ids: readonly string[], prefixes: readonly string[], all: readonly string[]): number {
  const order = [...all].filter(Boolean).sort((a, b) => b.length - a.length);
  const want = new Set(prefixes);
  const seen = new Map<string, number>();
  for (const id of ids) {
    const p = order.find((x) => id.startsWith(x));
    if (p === undefined || !want.has(p)) continue;
    const rest = id.slice(p.length);
    seen.set(rest, (seen.get(rest) ?? 0) + 1);
  }
  let k = 0;
  for (const v of seen.values()) if (v > 1) k += v;
  return k;
}

// ---------------------------------------------------------------- History

export interface SplitRecordRow {
  prefix: string;
  /** the code written in gene_genome, "extra" or null */
  genome: string | null;
  /** the registry genome id recorded with the code */
  id: string | null;
  /** the step's count (null: not recorded) */
  n: number | null;
  /** duplicates.n, on the last row of a genome two or more prefixes go to */
  repeats: number;
}
export interface SplitRecord {
  rows: SplitRecordRow[];
  /** genes per gene_genome value (null: not recorded) */
  counts: Record<string, number> | null;
  nExtra: number | null;
  /** the var columns the run wrote ([]: not recorded) */
  added: string[];
  /** the var column gene_id came from (null: the var_names, or not recorded) */
  ids: IdSource | null;
}

export const isSplit = (step: string) => String(step).trim().toLowerCase().replace(/[\s-]+/g, '_') === SPLIT_STEP;

function targetOf(t: SplitTarget | undefined): { genome: string | null; id: string | null } {
  if (typeof t === 'string') return { genome: t || null, id: null };
  return { genome: t?.code || t?.genome || null, id: t?.genome || null };
}

/** A split's recorded params: `rows` [{prefix, target, n}], `counts` {code: genes}, `n_extra` and `duplicates` {n}, as
 *  the step records its run; without `rows` (params not run yet) `prefixes`, with no counts. Rows by gene count, "no
 *  prefix" last. `added`: the var columns written. */
export function splitRecord(p: Record<string, unknown> | null | undefined): SplitRecord {
  const listed = Array.isArray(p?.rows)
    ? (p.rows as { prefix: string; target: SplitTarget; n?: number }[])
    : Object.entries((p?.prefixes && typeof p.prefixes === 'object' ? p.prefixes : {}) as Record<string, SplitTarget>).map(([prefix, target]) => ({ prefix, target, n: undefined }));
  const rows: SplitRecordRow[] = listed.map((r) => ({ prefix: r.prefix, ...targetOf(r.target), n: typeof r.n === 'number' ? r.n : null, repeats: 0 }));
  rows.sort((a, b) => Number(a.prefix === '') - Number(b.prefix === '') || (b.n ?? 0) - (a.n ?? 0));
  const repeats = (p?.duplicates as { n?: number } | undefined)?.n ?? 0;
  if (repeats > 0) {
    const shared = rows.findLast((x) => !!x.genome && x.genome !== EXTRA && rows.filter((y) => y.genome === x.genome).length > 1);
    if (shared) shared.repeats = repeats;
  }
  const counts = p?.counts && typeof p.counts === 'object' ? (p.counts as Record<string, number>) : null;
  const added = Array.isArray(p?.added) ? p.added.map(String) : [];
  // an entry not run yet may hold the parameter's "auto": nothing known
  const column = typeof p?.id_column === 'string' && p.id_column && p.id_column !== 'auto' ? p.id_column : null;
  const ids = column ? { column, fallback: typeof p?.n_id_fallback === 'number' ? p.n_id_fallback : 0 } : null;
  return { rows, counts, nExtra: typeof p?.n_extra === 'number' ? p.n_extra : null, added, ids };
}

const succeeded = (e: HistoryEntry) => (e.status ?? 'success') === 'success';

/** The latest successful split in History, and its index. */
export function lastSplit(history: readonly HistoryEntry[] | null | undefined): { index: number; record: SplitRecord } | null {
  const h = history ?? [];
  for (let i = h.length - 1; i >= 0; i--) if (isSplit(h[i].step) && succeeded(h[i])) return { index: i, record: splitRecord(h[i].params) };
  return null;
}

/** A split wrote var gene_name (sclab keeps a name column the dataset already has, and writes none). */
export function wroteNameColumn(history: readonly HistoryEntry[] | null | undefined): boolean {
  return (history ?? []).some((e) => isSplit(e.step) && succeeded(e) && splitRecord(e.params).added.includes(GENE_NAME_COL));
}

/** A change with each split, though the columns stay the same ("Split again"): "<count>:<last index>". */
export function splitMark(history: readonly HistoryEntry[] | null | undefined): string {
  let k = 0;
  let last = -1;
  (history ?? []).forEach((e, i) => {
    if (isSplit(e.step) && succeeded(e)) {
      k++;
      last = i;
    }
  });
  return `${k}:${last}`;
}

const targetLabel = (reg: Registry, r: SplitRecordRow) =>
  r.genome === EXTRA ? 'extra sequences' : splitGenomeLabel(reg, !resolveGenome(reg, r.genome) && resolveGenome(reg, r.id) ? r.id! : r.genome!);

/** A History line per row (spec §4): the prefix, the genome as its short label, the genes; "Not a prefix" rows (not
 *  recorded) and "No prefix" without a genome left out. Above them, when counts were recorded, a head line (prefix ''):
 *  "2 genomes · 4,399 + 3,105 genes · 2 extra sequences · adds gene_name" (no "adds" when an existing column was kept). */
export function historyLines(reg: Registry, record: SplitRecord): { prefix: string; text: string }[] {
  const lines = record.rows
    .filter((r) => r.prefix !== '' || r.genome !== null)
    .map((r) => {
      const count = r.n === null ? '' : ` · ${genes(r.n)}`;
      const tail = r.repeats ? SPLIT_TEXT.repeats(r.repeats) : '';
      const head = r.prefix || 'no prefix';
      if (r.genome === null) return { prefix: head, text: `${count} · no genome${tail}` };
      return { prefix: head, text: ` → ${targetLabel(reg, r)}${count}${tail}` };
    });
  if (!record.counts) return lines; // no counts recorded: the prefix lines only
  const inGenome = Object.entries(record.counts).filter(([code, k]) => code !== EXTRA && k > 0).map(([, k]) => k);
  const head = SPLIT_TEXT.historyHead(inGenome, record.nExtra ?? record.counts[EXTRA] ?? 0) + (record.added.includes(GENE_NAME_COL) ? SPLIT_TEXT.addsName : '') + idsFrom(record.ids);
  return [{ prefix: '', text: head }, ...lines];
}

/** The toast from the recorded counts. */
export function splitToast(record: SplitRecord): string {
  const sum = (ns: number[]) => ns.reduce((s, k) => s + k, 0);
  if (record.counts) {
    const inGenome = Object.entries(record.counts).filter(([code, k]) => code !== EXTRA && k > 0);
    return SPLIT_TEXT.toast(sum(inGenome.map(([, k]) => k)), inGenome.length, record.nExtra ?? record.counts[EXTRA] ?? 0);
  }
  const inGenome = record.rows.filter((r) => r.genome !== null && r.genome !== EXTRA);
  return SPLIT_TEXT.toast(sum(inGenome.map((r) => r.n ?? 0)), new Set(inGenome.map((r) => r.genome)).size, sum(record.rows.filter((r) => r.genome === EXTRA).map((r) => r.n ?? 0)));
}

/** The Workflows editor's text: "GRCh38_ → GRCh38, Pf_ → 3D7" (past 5, "and 2 more"). */
export function splitValueText(reg: Registry, prefixes: unknown): string {
  const items = splitRecord({ prefixes: prefixes as Record<string, SplitTarget> })
    .rows.filter((r) => r.genome !== null)
    .map((r) => `${r.prefix || 'no prefix'} → ${targetLabel(reg, r)}`);
  return items.length > 5 ? `${items.slice(0, 5).join(', ')} and ${items.length - 5} more` : items.join(', ');
}

// ---------------------------------------------------------------- what the dataset holds

type Held = { var_columns?: string[] | null; history?: HistoryEntry[] | null } | null | undefined;

const isAttach = (e: HistoryEntry) => String(e.step).trim().toLowerCase().replace(/[\s-]+/g, '_') === 'attach_gene_info' && succeeded(e);

/** Does an existing gene_genome say which genes are a genome's (sclab's rule for Attach gene info), rather than record
 *  Attach gene info's own tags? Yes after a split, or when no gene info run tagged genes (its provenance has no
 *  n_tagged): then it came with the file. */
export function tagsGiven(history: readonly HistoryEntry[] | null | undefined): boolean {
  if (lastSplit(history)) return true;
  return !(history ?? []).some((e) => isAttach(e) && typeof (e.params?.provenance as { n_tagged?: unknown } | undefined)?.n_tagged === 'number');
}

/** Who wrote gene_genome: the split ('split'), the file (sclab-reads: 'file'), or neither (null: no gene_id and
 *  gene_genome, or Attach gene info's own tags). */
export function splitKind(s: Held): 'split' | 'file' | null {
  const cols = s?.var_columns ?? [];
  if (!cols.includes(GENE_ID_COL) || !cols.includes(GENOME_COL) || !tagsGiven(s?.history)) return null;
  return lastSplit(s?.history) ? 'split' : 'file';
}

/** Gene info has been attached (any successful run). */
export const infoAttached = (s: Held) => (s?.history ?? []).some(isAttach);

/** A split after the last Attach gene info run: its blocks and counts are of the earlier split. */
export function splitStale(s: Held): boolean {
  const h = s?.history ?? [];
  const info = h.findLastIndex(isAttach);
  const split = lastSplit(h);
  return info >= 0 && !!split && split.index > info && splitKind(s) === 'split';
}
