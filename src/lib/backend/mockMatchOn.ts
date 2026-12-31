// The mock backend's "Match on" (`gene_key`, sclab dev121) for Gene Set Scores and Enrichment, as rpc's: the columns
// offered, how many of the listed genes each matches, the default ("Auto": the column most of them match) and the value
// a step holds. Synthetic data; the mock has no scType and no PCA enrichment step.
import { GS_TEXT } from '../geneSetSteps';
import { merge, readDoc } from '../genomes';
import { MATCH_PARAM, MATCH_TEXT } from '../matchOn';
import { assignSummary, matchGenes } from './mockGeneSets';
import type { GenomeSkip, PanelState } from './protocol';

export interface MatchFrame {
  index: readonly unknown[];
  cols: readonly { name: string; kind: string; dtype: string; values: readonly unknown[] }[];
}

/** sclab's name columns, the first the dataset has being a candidate of the default */
const NAME_COLUMNS = ['gene_name', 'symbol', 'gene_symbols', 'Name', 'feature_name'];

const strip = (g: unknown) => String(g).replace(/\.\d+(_PAR_Y)?$/, '$1');

/** var's text and categorical columns (sclab's text_or_category_columns) */
export const matchColumns = (f: MatchFrame): string[] => f.cols.filter((c) => c.kind === 'text' && c.dtype !== 'bool').map((c) => c.name);

type Sets = { genes?: unknown[] }[];
const setGenes = (sets: unknown): string[] => (Array.isArray(sets) ? (sets as Sets).flatMap((s) => (s?.genes ?? []).map(String)) : []);

/** The genes a run with `values` (staged items resolved) lists, pooled, each once */
export function listedGenes(step: string, values: Record<string, unknown>): string[] {
  let genes: string[];
  if (step === 'gene_set_scores') genes = setGenes(values.sets);
  else {
    genes = (Array.isArray(values.collections) ? (values.collections as { sets?: unknown }[]) : []).flatMap((c) => setGenes(c?.sets));
    const lists = values.gene_lists && typeof values.gene_lists === 'object' ? Object.values(values.gene_lists) : [];
    for (const g of [...lists, values.background]) if (Array.isArray(g)) genes = genes.concat(g.map(String));
  }
  return [...new Set(genes.map(strip))];
}

/** What a run with Score each genome (a `reference`) will skip, as rpc's match_on.genome_skips (sclab dev126's rules),
 *  whether nothing matches anywhere, and the sets' genes listed; null without a reference */
export function genomeSkips(f: MatchFrame, values: Record<string, unknown>, key: string | null): { skipped: GenomeSkip[]; blocked: boolean; listed: number; noTables: boolean } | null {
  if (typeof values.reference !== 'string' || !values.registry) return null;
  const sets = (Array.isArray(values.sets) ? values.sets : []) as { id: string; component?: string | null; genes?: unknown[] }[];
  const listed = (of: typeof sets) => [...new Set(setGenes(of).map(strip))];
  const col = key === null ? null : f.cols.find((c) => c.name === key);
  const ids = f.index.map((x, i) => String(col?.values[i] ?? x));
  const matched = sets.map((s) => {
    const hit = new Set(matchGenes(listed([s]), ids).matched);
    return f.index.filter((_, i) => hit.has(ids[i])).map(String);
  });
  let rows: ReturnType<typeof assignSummary>;
  const skipped: GenomeSkip[] = [];
  try {
    const reg = merge(readDoc(values.registry));
    const assign = (names: string[]) => assignSummary(reg, values.reference as string, names, (values.gene_tables ?? null) as never);
    rows = assign(f.index.map(String));
    for (const r of rows) {
      if (r.kind !== 'genome') continue;
      const genome = r.component!;
      const mine = sets.map((s, i) => ({ s, found: matched[i] })).filter((x) => x.s.component === genome);
      const assigned = r.n_genes > 0;
      const empty = mine.filter((x) => (assigned ? !assign(x.found).some((y) => y.component === genome && y.n_genes) : !x.found.length)).map((x) => x.s);
      if (empty.length === mine.length && (mine.length || !assigned)) {
        skipped.push({ genome, total: listed(empty).length || (r.n_table ?? null), sets: empty.map((s) => s.id), column: !assigned });
        continue;
      }
      skipped.push(...empty.map((s) => ({ genome, total: listed([s]).length, sets: [s.id], column: false, partial: true })));
      if (!assigned) skipped.push({ genome, total: null, sets: [], column: true, partial: true });
    }
  } catch {
    return null;
  }
  const found = matched.some((m) => m.length) || rows.some((r) => r.kind !== null && r.n_genes > 0);
  const assigned = rows.filter((r) => r.kind === 'genome').map((r) => r.n_genes);
  const tables = Object.values((values.gene_tables ?? {}) as Record<string, unknown>).some((t) => t != null);
  return { skipped, blocked: !found, listed: listed(sets).length, noTables: !tables && !!assigned.length && assigned.every((n) => !n) };
}

/** how many of `genes` name a gene of var[key] (null: the var_names; a missing value: the var_name) */
function countOn(f: MatchFrame, genes: string[], key: string | null): number {
  const col = key === null ? null : f.cols.find((c) => c.name === key);
  const ids = f.index.map((x, i) => String(col?.values[i] ?? x));
  return genes.length - matchGenes(genes, ids).unmatched.length;
}

/** sclab's match_key of a gene list: of gene_id (sclab-reads' or a split's: `split`), the var_names, the first name
 *  column and gene_id, the one most genes match; a tie goes to the first */
export function bestKey(f: MatchFrame, genes: string[], split: boolean): string | null {
  const has = new Set(f.cols.map((c) => c.name));
  const order = [...(split ? ['gene_id'] : []), null, NAME_COLUMNS.find((c) => has.has(c)), 'gene_id'];
  const candidates = [...new Set(order)].filter((c): c is string | null => c === null || (!!c && has.has(c)));
  let best: string | null = null;
  let most = -1;
  for (const c of candidates) {
    const n = countOn(f, genes, c);
    if (n > most) [best, most] = [c, n];
  }
  return best;
}

/** The column a run with `values` matches on (`held`: the value the step holds, if any), the genes listed and matched */
export function matchRun(f: MatchFrame, step: string, values: Record<string, unknown>, held: { value: string | null } | undefined, split: boolean) {
  const genes = listedGenes(step, values);
  const key = held ? held.value : bestKey(f, genes, split);
  return { key, n_listed: genes.length, n_matched: countOn(f, genes, key) };
}

/** Why a run that finds none of its genes is refused, else null; `columns`: those "Match on" offers */
export function noMatch(f: MatchFrame, step: string, values: Record<string, unknown>, key: string | null, columns: number): string | null {
  const skips = step === 'gene_set_scores' ? genomeSkips(f, values, key) : null;
  const onlyColumn = columns <= 1;
  if (skips) return !skips.blocked ? null : skips.listed ? MATCH_TEXT.none(skips.listed, key, { onlyColumn }) : GS_TEXT.noGenomeGenes;
  const genes = listedGenes(step, values);
  return genes.length && !countOn(f, genes, key) ? MATCH_TEXT.none(genes.length, key, { onlyColumn }) : null;
}

/** Sets the panel's gene_key (options, value), match_on, genome_skips and the zero-match reason, as rpc._match_panel. */
export function matchPanel(f: MatchFrame, step: string, panel: PanelState, values: Record<string, unknown>, held: { value: string | null } | undefined, split: boolean): PanelState {
  if (!panel.params[MATCH_PARAM]) return panel;
  const options: [string, unknown][] = [['var_names (index)', null], ...matchColumns(f).map((c): [string, unknown] => [c, c])];
  const genes = listedGenes(step, values);
  const auto = genes.length ? bestKey(f, genes, split) : null;
  panel.params[MATCH_PARAM] = { value: held ? held.value : bestKey(f, genes, split), visible: true, enabled: true, options };
  panel.match_on = { set: !!held, auto, total: genes.length, counts: genes.length ? options.map(([, v]) => [v as string | null, countOn(f, genes, v as string | null)]) : [] };
  const key = panel.params[MATCH_PARAM].value as string | null;
  if (step === 'gene_set_scores') {
    const skips = genomeSkips(f, values, key);
    panel.genome_skips = skips?.skipped;
    panel.genome_no_tables = skips?.noTables;
  }
  const none = noMatch(f, step, values, key, options.length);
  if (none) {
    panel.no_match = none;
    panel.reason ||= none;
  }
  return panel;
}
