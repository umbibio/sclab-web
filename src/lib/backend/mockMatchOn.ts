// The mock backend's "Match on" (`gene_key`, sclab dev121) for Gene Set Scores and Enrichment, as rpc's: the columns
// offered, how many of the listed genes each matches, the default ("Auto": the column most of them match) and the value
// a step holds. Synthetic data; the mock has no scType and no PCA enrichment step.
import { MATCH_PARAM } from '../matchOn';
import { matchGenes } from './mockGeneSets';
import type { PanelState } from './protocol';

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

/** Sets the panel's gene_key (options, value) and match_on, as rpc._match_panel. */
export function matchPanel(f: MatchFrame, step: string, panel: PanelState, values: Record<string, unknown>, held: { value: string | null } | undefined, split: boolean): PanelState {
  if (!panel.params[MATCH_PARAM]) return panel;
  const options: [string, unknown][] = [['var_names (index)', null], ...matchColumns(f).map((c): [string, unknown] => [c, c])];
  const genes = listedGenes(step, values);
  const auto = genes.length ? bestKey(f, genes, split) : null;
  panel.params[MATCH_PARAM] = { value: held ? held.value : bestKey(f, genes, split), visible: true, enabled: true, options };
  panel.match_on = { set: !!held, auto, total: genes.length, counts: genes.length ? options.map(([, v]) => [v as string | null, countOn(f, genes, v as string | null)]) : [] };
  return panel;
}
