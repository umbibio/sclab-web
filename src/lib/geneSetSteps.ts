// Gene sets (sclab's gene_set_scores), QC's gene set Filters and Enrichment's panel (docs/contracts/enrichment.md;
// the mock: sclab-web-mockups layouts/enrichment-mock.md). Pure: strings, sclab's score column names, the field
// checks, Run's reasons, the estimate line, the violin. No Svelte, no backend (scripts/test-gene-set-steps.mjs).

const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;
const NB = '\u00a0';

export const GS_TEXT = {
  lead: (ref: string) => `Reference · ${ref}`,
  sets: 'Gene sets',
  of: (n: number, m: number) => `${fmt(n)} of ${fmt(m)}`,
  setMeta: (rule: string, n: number) => `${rule} · ${plural(n, 'gene')}`,
  noRef: 'This dataset has no reference',
  noQc: (ref: string) => `No QC gene sets in ${ref} · add them on the Genomes page`,
  openGenomes: 'Open Genomes',
  genome: 'Score each genome',
  genomeHint: 'Adds % of counts per genome and extra sequence',
  needsRef: 'Needs a reference',
  writes: 'Writes',
  /** Score each genome: what a run will skip as empty, under Match on */
  skipped: (genome: string, total: number | null) => `${genome} · ${total ? `0 of ${fmt(total)}` : '0'} genes found · skipped`,
  /** a genome's "%" column skipped though its sets are written */
  percentSkipped: (genome: string) => `${genome} · % column skipped · none of its genes found`,
  /** under Writes: no gene table, and no gene in any genome */
  noTables: 'No % columns · they need a gene table per genome',
  /** History, in place of the "%" lines when there was no gene table at all */
  noTablesRun: 'No % columns · no gene tables',
  /** History: what the run skipped */
  percentSkippedRun: (genome: string) => `${genome} · % column skipped`,
  skippedRun: (genome: string, total: number | null) => (total ? `${genome} skipped · 0 of ${fmt(total)} genes found` : `${genome} skipped`),
  /** Run is off: nothing matches in any genome and there is no gene set to count */
  noGenomeGenes: 'No genes found in any genome · check the gene IDs or the reference',
  replaces: 'replaces',
  replacesTip: 'This column exists · Run overwrites it',
  noneSet: 'Nothing · choose a gene set',
  noneRef: 'Nothing · needs a reference',
  chooseSet: 'Choose a gene set or Score each genome',
  tag: 'gene set',
  colorGroup: 'Gene sets',
  columnsGroup: 'Columns',
} as const;

export const QC_TEXT = {
  filters: 'Filters',
  count: (n: number) => plural(n, 'filter'),
  none: 'No gene set columns yet · run',
  noneLink: 'Gene sets',
  add: '+ Add filter',
  addHead: 'Gene sets',
  noLimit: 'No limit',
  over: (n: number) => `${plural(n, 'cell')} over`,
  bad: 'Use a number from 0 to 100',
  remove: (label: string) => `Remove the ${label} filter`,
  atMost: (label: string) => `${label} at most`,
  check: 'Check the Filters',
  axis: (label: string, top: string) => `${label} per cell, 0 to ${top} %`,
} as const;

export const EN_TEXT = {
  method: 'Method',
  methods: [
    ['ora', 'ORA'],
    ['gsea', 'GSEA'],
  ] as [string, string][],
  from: 'Genes from',
  fromDe: 'DE result',
  fromLists: 'Gene lists',
  gseaLists: 'GSEA needs a ranked DE result',
  deResult: 'DE result',
  contrasts: 'Contrasts',
  direction: 'Direction',
  directions: [
    ['up', 'Up'],
    ['down', 'Down'],
    ['both', 'Both'],
  ] as [string, string][],
  lists: 'Lists',
  listsHint: 'Your gene sets from the Genomes page',
  paste: 'Paste genes',
  optional: 'optional',
  pastePh: 'One gene per line · IDs or names',
  found: (found: number, n: number) => `${fmt(found)} of ${plural(n, 'gene')} found`,
  pasted: 'Pasted genes',
  collections: 'Collections',
  noColl: (ref: string) => `No collections in ${ref} · add them on the Genomes page`,
  padj: 'Adjusted p below',
  logfc: '|log2 fold change| above',
  test: 'Test',
  tests: [
    ['greater', 'One-sided'],
    ['two-sided', 'Two-sided'],
  ] as [string, string][],
  rankBy: 'Rank by',
  ranks: [
    ['signed_p', 'Signed p'],
    ['logFC', 'log2 fold change'],
    ['score', 'Score'],
  ] as [string, string][],
  nperm: 'Permutations',
  seed: 'Seed',
  size: 'Set size',
  min: 'min',
  max: 'max',
  minAria: 'Smallest set size',
  maxAria: 'Largest set size',
  sizeHint: 'Genes of the set found in the dataset',
  alpha: 'Significance (q) below',
  alphaHint: 'Adjusted across every list and collection',
  more: 'More options',
  moreSet: (n: number) => (n ? `· ${n} set` : ''),
  ontology: 'Ontology file',
  ontologyHint: 'Used to mark leaf terms · GO uses go-basic.obo from the collection',
  name: 'Name',
  errProb: 'Use a number above 0, up to 1',
  errNonneg: 'Use 0 or more',
  errPerm: 'Use a whole number from 100',
  errWhole: 'Use a whole number',
  errSize: 'Use whole numbers from 1 · max at least min',
  chooseContrast: 'Choose a contrast',
  chooseList: 'Choose a list or paste genes',
  noCollShort: 'No collections · add them on the Genomes page',
  chooseColl: 'Choose a collection',
  check: (field: string) => `Check ${field}`,
  under5: `Under 5${NB}s`,
  slow: (about: string, browser: boolean) => `${about}${browser ? ' in the browser' : ''} · fewer permutations or a server is faster`,
  est: (about: string, n: number, perms: number, browser: boolean) =>
    [about, `${plural(n, 'contrast')} × ${plural(perms, 'permutation')}`, browser ? 'in the browser' : ''].filter(Boolean).join(' · '),
  auto: (method: string, shorts: string[]) => `Enrichment · ${method === 'gsea' ? 'GSEA' : 'ORA'} · ${shorts.join(' + ')}`,
} as const;

// ---------------------------------------------------------------- column names (sclab score_columns)

/** sclab's `score_columns(ids)`: "pct_counts_" + the id with every character outside [A-Za-z0-9_] as "_"; "_2", "_3"
 *  on a repeat. */
export function scoreColumns(ids: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return ids.map((id) => {
    const base = `pct_counts_${id.replace(/[^A-Za-z0-9_]/g, '_')}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}_${n}`;
  });
}

/** One line of Writes: "% Mitochondrial · pct_counts_gene_set_Mitochondrial", `rep` when the column exists. */
export interface WriteLine {
  id: string;
  label: string;
  col: string;
  rep: boolean;
}

/** What a run writes: the sets ticked, then (Score each genome) the reference's genomes and extra sequences, in sclab's
 *  order (set ids, then assign_components: component genome ids, then extra ids). */
export function writesOf(
  sets: readonly { id: string; label: string }[],
  genomes: readonly { id: string; label: string }[] | null,
  existing: ReadonlySet<string>,
): WriteLine[] {
  const items = [...sets, ...(genomes ?? [])];
  const cols = scoreColumns(items.map((x) => x.id));
  return items.map((x, i) => ({ id: x.id, label: x.label, col: cols[i], rep: existing.has(cols[i]) }));
}

/** "% " + a name */
export const pctLabel = (name: string) => `% ${name}`;

// ---------------------------------------------------------------- field checks

export const num = (v: unknown): number => {
  const t = String(v ?? '')
    .trim()
    .replace(/,/g, '');
  return t === '' ? NaN : Number(t);
};
const whole = (v: number, lo: number) => Number.isFinite(v) && Math.floor(v) === v && v >= lo;

/** a probability field (Adjusted p, q): above 0, up to 1 */
export const probErr = (raw: string) => (num(raw) > 0 && num(raw) <= 1 ? '' : EN_TEXT.errProb);
export const nonnegErr = (raw: string) => (num(raw) >= 0 ? '' : EN_TEXT.errNonneg);
export const permErr = (raw: string) => (whole(num(raw), 100) ? '' : EN_TEXT.errPerm);
export const seedErr = (raw: string) => (whole(num(raw), 0) ? '' : EN_TEXT.errWhole);
/** Set size: min a whole number from 1; max empty (no maximum) or a whole number at least min */
export function sizeErr(min: string, max: string): string {
  const mn = num(min);
  if (!whole(mn, 1)) return EN_TEXT.errSize;
  if (String(max).trim() === '') return '';
  const mx = num(max);
  return whole(mx, 1) && mx >= mn ? '' : EN_TEXT.errSize;
}

/** a QC filter's ≤ value: '' no limit (ok), a number from 0 to 100, else bad */
export function qcValue(raw: string): { has: boolean; ok: boolean; value: number | null } {
  const has = String(raw ?? '').trim() !== '';
  const v = num(raw);
  const ok = has && v >= 0 && v <= 100;
  return { has, ok: !has || ok, value: ok ? v : null };
}

/** Method switch: sclab's set size defaults (ORA 3 and no maximum, GSEA 15–500) */
export const sizeDefaults = (method: string): { min: string; max: string } => (method === 'gsea' ? { min: '15', max: '500' } : { min: '3', max: '' });

export interface EnrichFields {
  method: string;
  fromDe: boolean;
  padj: string;
  logfc: string;
  nperm: string;
  seed: string;
  min: string;
  max: string;
  alpha: string;
}

/** The fields' errors by label, in the panel's order. */
export function fieldErrors(f: EnrichFields): [string, string][] {
  const out: [string, string][] = [];
  const add = (label: string, err: string) => err && out.push([label, err]);
  if (f.method !== 'gsea') {
    if (f.fromDe) {
      add(EN_TEXT.padj, probErr(f.padj));
      add(EN_TEXT.logfc, nonnegErr(f.logfc));
    }
  } else {
    add(EN_TEXT.nperm, permErr(f.nperm));
    add(EN_TEXT.seed, seedErr(f.seed));
  }
  add(EN_TEXT.size, sizeErr(f.min, f.max));
  add(EN_TEXT.alpha, probErr(f.alpha));
  return out;
}

/** Enrichment's Run reason (the mock's order); '' none. */
export function enrichReason(o: { fromDe: boolean; lists: number; hasColl: boolean; collOn: number; errors: [string, string][] }): string {
  if (o.fromDe && o.lists === 0) return EN_TEXT.chooseContrast;
  if (!o.fromDe && o.lists === 0) return EN_TEXT.chooseList;
  if (!o.hasColl) return EN_TEXT.noCollShort;
  if (o.collOn === 0) return EN_TEXT.chooseColl;
  if (o.errors.length) return EN_TEXT.check(o.errors[0][0]);
  return '';
}

// ---------------------------------------------------------------- the estimate line

/** "About 8 s" under 45 s, else whole minutes ("About 3 min") */
export function aboutTime(secs: number): string {
  return secs < 45 ? `About ${Math.max(1, Math.round(secs))}${NB}s` : `About ${Math.max(1, Math.round(secs / 60))}${NB}min`;
}

/** The browser's GSEA time when sclab gives none: 2.7 s + 1.8 ms per contrast × permutation (measured, the mock's) */
export const gseaSecs = (contrasts: number, perms: number) => 2.7 + 0.0018 * contrasts * perms;

/** The line above Run: ORA "Under 5 s"; GSEA "About 1 min · 3 contrasts × 10,000 permutations · in the browser",
 *  amber over 2 min "About 3 min in the browser · fewer permutations or a server is faster". `seconds` sclab's hint
 *  (null: the model). `browser` false on a kernel. */
export function estimateLine(o: { method: string; contrasts: number; perms: number; seconds: number | null; browser: boolean }): { text: string; warn: boolean } | null {
  if (o.method !== 'gsea') {
    if (o.seconds != null && o.seconds >= 5) return { text: aboutTime(o.seconds), warn: o.seconds > 120 };
    return { text: EN_TEXT.under5, warn: false };
  }
  if (!(o.contrasts > 0) || !whole(o.perms, 100)) return null;
  const t = o.seconds ?? gseaSecs(o.contrasts, o.perms);
  if (t > 120) return { text: EN_TEXT.slow(aboutTime(t), o.browser), warn: true };
  return { text: EN_TEXT.est(aboutTime(t), o.contrasts, o.perms, o.browser), warn: false };
}

// ---------------------------------------------------------------- DE results and their contrasts

/** "DE · leiden · 3 groups vs rest" (every contrast against the rest), else the result's name */
export function deLabel(r: { name: string; groups: readonly string[]; params: Record<string, unknown> }): string {
  const key = String(r.params.group_key ?? r.params.groupby ?? '');
  if (key && r.groups.length && r.groups.every((g) => g.endsWith('_vs_rest'))) return `DE · ${key} · ${plural(r.groups.length, 'group')} vs rest`;
  return r.name;
}

/** "leiden 2 vs rest" */
export const contrastLabel = (groupKey: string, g: string) => [groupKey, g.replace('_vs_', ' vs ')].filter(Boolean).join(' ');

/** A collection's short name in result names: "GO BP" for a GO collection, else its name */
export const collShort = (c: { name: string; source?: { kind: string; namespace?: string } }) =>
  c.source?.kind === 'gaf' && c.source.namespace ? `GO ${c.source.namespace}` : c.name;

/** Enrichment · ORA · GO BP + Bradyzoite markers (unique shorts, in order) */
export const autoName = (method: string, shorts: readonly string[]) => EN_TEXT.auto(method, [...new Set(shorts)]);

// ---------------------------------------------------------------- the QC filter card

/** The violin of a column: 40 counts from 0 to its axis end, mirrored about the middle of a 300 × 36 box. */
export function violinPath(bins: readonly number[], w = 300, h = 36): string {
  const n = bins.length;
  const top = Math.max(1, ...bins);
  if (!n) return '';
  const mid = h / 2;
  const half = (c: number) => (c > 0 ? Math.max(1, (c / top) * (mid - 1)) : 0);
  const xs = bins.map((_, i) => ((i + 0.5) / n) * w);
  const up = xs.map((x, i) => `${x.toFixed(1)} ${(mid - half(bins[i])).toFixed(1)}`);
  const down = xs.map((x, i) => `${x.toFixed(1)} ${(mid + half(bins[i])).toFixed(1)}`).reverse();
  return `M0 ${mid} L${up.join(' L')} L${w} ${mid} L${down.join(' L')} Z`;
}

/** The axis end as text: "40 %" */
export const axisEnd = (top: number) => `${fmt(top)}${NB}%`;

// ------------------------------------------------------------ History

/** A gene list's size: an array's length, or sclab's history summary of a long list ({"__summary__": "list", "len": 60}). */
function geneCount(g: unknown): number | null {
  if (Array.isArray(g)) return g.length;
  if (g && typeof g === 'object' && typeof (g as { len?: unknown }).len === 'number') return (g as { len: number }).len;
  return null;
}
/** A recorded gene table's genes, as geneCount takes them: sclab dev97's reference {source, n, sha} as its row count;
 *  an inlined one (dev96) its ids (a list, or a {column: values} table's first column). */
function tableGenes(t: unknown): unknown {
  if (Array.isArray(t)) return t;
  if (!t || typeof t !== 'object') return null;
  const o = t as Record<string, unknown>;
  if (typeof o.sha === 'string' && typeof o.n === 'number') return { len: o.n };
  if ('len' in o) return o;
  return Object.values(o)[0];
}
const nameOf = (x: Record<string, unknown>) => String(x.name ?? x.id ?? '?');
const setText = (s: unknown) => {
  if (!s || typeof s !== 'object') return String(s);
  const n = geneCount((s as Record<string, unknown>).genes);
  return n === null ? nameOf(s as Record<string, unknown>) : `${nameOf(s as Record<string, unknown>)} (${plural(n, 'gene')})`;
};
/** A collection: its name, " · <species>" when another collection of the run has the same name, its set count. */
const collText = (c: unknown, all: unknown[], genome: (id: string) => string) => {
  if (!c || typeof c !== 'object') return String(c);
  const o = c as Record<string, unknown>;
  const comp = o.component ?? o.genome;
  const shared = all.some((d) => d !== c && !!d && typeof d === 'object' && nameOf(d as Record<string, unknown>) === nameOf(o));
  const name = shared && typeof comp === 'string' && comp ? `${nameOf(o)} · ${genome(comp)}` : nameOf(o);
  return Array.isArray(o.sets) ? `${name} (${plural(o.sets.length, 'set')})` : name;
};

/** History's lines for what Score each genome skipped (a Gene Set Scores entry's `skipped`, sclab dev126): a genome
 *  none of whose sets got a column (without sets: whose "%" didn't) as "ME49 skipped · 0 of 40 genes found" (its sets'
 *  genes, else its recorded gene table's), else a line per skipped set, and "ME49 · % column skipped". With no gene table
 *  and no genome's "%" written, one line stands for the "%" ones: "No % columns · no gene tables". */
export function skippedLines(p: Record<string, unknown> | null | undefined, genome: (id: string) => string = (id) => id): string[] {
  const skipped = (Array.isArray(p?.skipped) ? p.skipped : []) as { genome: string; set: string | null }[];
  const sets = (Array.isArray(p?.sets) ? p.sets : []) as { id?: string; name?: string; component?: string | null; genes?: unknown }[];
  const count = (of: typeof sets) => new Set(of.flatMap((s) => (Array.isArray(s.genes) ? s.genes.map((g) => String(g).replace(/\.\d+(_PAR_Y)?$/, '$1')) : []))).size;
  const table = (id: string) => (p?.gene_tables as Record<string, { n?: unknown } | null> | undefined)?.[id]?.n;
  const written = Object.values((p?.columns ?? {}) as Record<string, unknown>).map(String);
  const noTables =
    skipped.some((s) => s.set === null) && !Object.values((p?.gene_tables ?? {}) as Record<string, unknown>).some(Boolean) && !written.some((c) => /^(builtin|genome):/.test(c));
  const byGenome = [...new Set(skipped.map((s) => s.genome))].flatMap((id) => {
    const gone = new Set(skipped.filter((s) => s.genome === id).map((s) => s.set));
    const mine = sets.filter((s) => s.component === id);
    const out = mine.filter((s) => gone.has(s.id ?? null));
    if (mine.length ? out.length === mine.length : gone.has(null)) {
      if (noTables && !mine.length) return []; // its "%" alone
      const n = count(out) || table(id);
      return [GS_TEXT.skippedRun(genome(id), typeof n === 'number' ? n : null)];
    }
    const lines = out.map((s) => GS_TEXT.skippedRun(`${genome(id)} · ${s.name ?? s.id}`, count([s]) || null));
    return gone.has(null) && !noTables ? [...lines, GS_TEXT.percentSkippedRun(genome(id))] : lines;
  });
  return noTables ? [...byGenome, GS_TEXT.noTablesRun] : byGenome;
}

/** Gene sets' and Enrichment's History params as History shows them (the entry keeps them whole): sets, collections and
 *  gene lists as names and counts ("Mitochondrial (12 genes)", "GO BP (1,204 sets)"; two collections of one name with
 *  their species: "GO · biological process · Human (1,204 sets)"), the written columns by name, the
 *  genome library left out. Other steps: null. */
export function geneSetHistoryParams(step: string, p: Record<string, unknown> | null | undefined, genome: (id: string) => string = (id) => id): Record<string, unknown> | null {
  const k = step.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!p || (k !== 'gene_set_scores' && k !== 'gene_sets' && k !== 'enrichment')) return null;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(p)) {
    // gene_key ("Match on"): the column recorded, nothing for the var_names (None); n_listed, n_matched: what the run
    // found, sclab's own record, not a setting
    // skipped (sclab dev126) has lines of its own (skippedLines)
    if (key === 'registry' || key === 'n_listed' || key === 'n_matched' || key === 'skipped' || (key === 'gene_key' && v == null)) continue;
    if (key === 'sets' && Array.isArray(v)) out[key] = v.map(setText);
    else if (key === 'collections' && Array.isArray(v)) out[key] = v.map((c) => collText(c, v, genome));
    else if (key === 'gene_lists' && Array.isArray(v)) out[key] = v.map(setText);
    else if (key === 'gene_lists' && v && typeof v === 'object') out[key] = Object.entries(v).map(([n, g]) => setText({ name: n, genes: g }));
    else if (key === 'columns' && v && typeof v === 'object' && !Array.isArray(v)) out[key] = Object.keys(v);
    // the components' gene tables: each genome's name and its table's genes ("Human (62,700 genes)"), not the lists;
    // sclab dev97 records a table by reference ({source, n, sha}), an older one inlined it
    else if (key === 'gene_tables' && v && typeof v === 'object' && !Array.isArray(v)) out[key] = Object.entries(v).map(([g, t]) => setText({ name: genome(g), genes: tableGenes(t) }));
    else out[key] = v;
  }
  return out;
}
