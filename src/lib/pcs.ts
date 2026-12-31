// PC subsets (docs/contracts/pca-tools.md): the embedding key sclab's select_pcs writes, how a subset reads
// everywhere (pcsText), the subset field's text, and the PCA view's strings. No app state.
import { isInternalColumn } from './internalColumns.ts';

/** select_pcs on X_pca: "X_pca_pcs_1-5_7" */
const KEY = /^X_pca_pcs_(\d+(?:-\d+)?(?:_\d+(?:-\d+)?)*)$/;

/** A key naming more (or a higher PC) is a plain embedding: its ranges are never expanded. */
const MAX_PC = 10_000;

/** The PCs (1-based) of a subset's key, null for any other key. */
export function subsetPcs(key: string): number[] | null {
  const m = KEY.exec(key);
  if (!m) return null;
  const out: number[] = [];
  for (const run of m[1].split('_')) {
    const [a, b = a] = run.split('-').map(Number);
    if (a < 1 || b < a || b > MAX_PC || out.length + (b - a + 1) > MAX_PC) return null;
    for (let i = a; i <= b; i++) out.push(i);
  }
  return out;
}

/** "1–5, 7": sorted, runs joined by an en dash, groups by a comma and a space. */
export function pcsRanges(pcs: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const pc of [...new Set(pcs)].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && pc === last[1] + 1) last[1] = pc;
    else runs.push([pc, pc]);
  }
  return runs.map(([a, b]) => (a === b ? String(a) : `${a}–${b}`)).join(', ');
}

/** "PCs 1–5, 7", one component "PC 3". */
export const pcsText = (pcs: readonly number[]): string => `${new Set(pcs).size === 1 ? 'PC' : 'PCs'} ${pcsRanges(pcs)}`;

/** A subset's name as an embedding: "PCA · PCs 1–5, 7". */
export const subsetName = (pcs: readonly number[]): string => `PCA · ${pcsText(pcs)}`;

export const PCA_TEXT = {
  tab: 'PCA · components',
  components: (n: number) => `${n} ${n === 1 ? 'component' : 'components'}`,
  pc: 'PC',
  variance: 'Variance',
  topColumn: 'Top column',
  computing: 'Computing summaries',
  // loadings
  loadings: 'Loadings',
  head: (pc: number, ratio: number | null) => (ratio === null ? `PC ${pc}` : `PC ${pc} · ${percent(ratio)} of variance`),
  plus: '+ genes',
  minus: '− genes',
  copy: 'Copy genes',
  noGenes: 'No genes',
  top: 'Top',
  noLoadings: 'No loadings in this dataset · run PCA',
  // columns
  columnsHead: 'Columns',
  grid: 'PCs × columns',
  gridPc: (pc: number) => `PC ${pc}`,
  gridFirst: 'PCs 1–10 · Expand for all',
  column: 'Column',
  type: 'Type',
  r: 'r',
  r2: 'R²',
  number: 'number',
  category: 'category',
  leftOut: (n: number) => `${n} ${n === 1 ? 'column' : 'columns'} left out`,
  // gene sets
  geneSets: 'Gene sets',
  notYet: 'No enrichment of top genes yet',
  pcs: 'PCs',
  subsetOpt: (n: number) => `Subset · ${n}`,
  allOpt: (n: number) => `All · ${n}`,
  topPerPole: 'Top genes',
  collections: 'Collections',
  alpha: 'Significance (q) below',
  enrich: 'Enrich',
  estimate: 'Under 5 s',
  running: (t: string) => `Running · ${t}`,
  stopped: (t: string) => `Stopped · ${t}`,
  open: 'Open enrichment',
  noTerms: 'No significant terms',
  termQ: (q: string) => `q ${q}`,
  termGenes: (n: number) => `${n} ${n === 1 ? 'gene' : 'genes'}`,
  term: (name: string, q: string, n: number) => `${name} · ${PCA_TEXT.termQ(q)} · ${PCA_TEXT.termGenes(n)}`,
  enriched: (n: number) => `PCA enrichment · ${n ? `${n.toLocaleString('en-US')} significant ${n === 1 ? 'term' : 'terms'}` : 'no significant terms'}`,
  // subset
  subset: 'PC subset',
  placeholder: '1–5, 7',
  none: 'none',
  of: (k: number, n: number) => `${k} of ${n}`,
  save: 'Save subset',
  newSubset: 'New subset',
  del: 'Delete',
  showAll: (n: number) => `Show all ${n}`,
  showFewer: 'Show fewer',
  choose: 'Choose',
  change: 'Change',
  notApplied: 'Not applied',
  badNumbers: (n: number) => `Use numbers and ranges from 1 to ${n}`,
  tooFew: 'Choose at least 2 PCs',
  saved: (pcs: readonly number[]) => `Saved PC subset · ${pcsText(pcs)} · choose it in Neighbors, Integration or Guided Pseudotime`,
  usedBy: (steps: readonly string[]) => `Used by ${steps.join(', ')}`,
  line: (pcs: readonly number[] | null) => `PC subset · ${pcs ? pcsText(pcs) : 'none'}`,
  all: (n: number) => `PCA · all ${n}`,
  nComponents: (k: number, n: number) => `${k} of ${n} components`,
  neighborsOn: (pcs: readonly number[]) => `Neighbors on PCA · ${pcsText(pcs)}`,
  changed: 'PC subset changed since Neighbors ran · rerun Neighbors',
  older: 'PC subset is from an older PCA · choose again',
  olderChoice: (name: string) => `${name} · older PCA`,
  busy: 'Unavailable while a step runs',
  viewOnly: 'Not available in view only',
};

/** A representation in Guided Pseudotime's lists. With subsets saved (`n`: the number of PCs), X_pca is
 *  "PCA · all 30" and comes first, then the subsets, then the rest; `name` names those, and a subset `stale` holds
 *  for is marked " · older PCA". */
export function repList(
  keys: readonly string[],
  n: number,
  saved: boolean,
  name: (key: string) => string,
  stale: (key: string) => boolean = () => false,
): { key: string; label: string }[] {
  const rank = (k: string) => (!saved ? 0 : k === 'X_pca' ? 0 : subsetPcs(k) ? 1 : 2);
  return [...keys].sort((a, b) => rank(a) - rank(b)).map((key) => {
    const label = saved && key === 'X_pca' ? PCA_TEXT.all(n) : name(key);
    return { key, label: stale(key) ? PCA_TEXT.olderChoice(label) : label };
  });
}

/** A variance ratio as "12.4%". */
export function percent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

/** The subset field's text as PCs of `n` components. Empty: no PCs and no error. */
export function parsePcs(text: string, n: number): { pcs: number[]; error: string } {
  const bad = { pcs: [] as number[], error: PCA_TEXT.badNumbers(n) };
  if (!text.trim()) return { pcs: [], error: '' };
  const found = new Set<number>();
  for (const part of text.split(',')) {
    if (!part.trim()) continue;
    const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+)\s*)?$/.exec(part);
    if (!m) return bad;
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (a < 1 || b > n || a > b) return bad;
    for (let i = a; i <= b; i++) found.add(i);
  }
  const pcs = [...found].sort((a, b) => a - b);
  return { pcs, error: pcs.length < 2 ? PCA_TEXT.tooFew : '' };
}

// ---- association with obs columns

/** 0..1: R² of a category, r² of a number. */
export const strength = (kind: 'numeric' | 'categorical', v: number | null): number => (v === null ? 0 : kind === 'numeric' ? v * v : v);

/** A Pearson's r or an R² with 2 decimals, the sign as a minus. */
export const statValue = (v: number | null): string => (v === null ? '—' : v.toFixed(2).replace(/^-(0\.00)$/, '$1').replace('-', '−'));

/** A component's strongest column, `value` as "R² 0.82" or "r −0.71"; null when none reaches |r| 0.1 or R² 0.05.
 *  The app's own columns don't count. */
export function topColumn(
  columns: readonly { key: string; kind: 'numeric' | 'categorical'; values: (number | null)[] }[],
  i: number,
): { key: string; value: string } | null {
  let best: (typeof columns)[number] | null = null;
  for (const c of columns) {
    const v = c.values[i];
    if (v === null || isInternalColumn(c.key) || (c.kind === 'numeric' ? Math.abs(v) < 0.1 : v < 0.05)) continue;
    if (!best || strength(c.kind, v) > strength(best.kind, best.values[i])) best = c;
  }
  return best ? { key: best.key, value: `${best.kind === 'numeric' ? PCA_TEXT.r : PCA_TEXT.r2} ${statValue(best.values[i])}` } : null;
}

// ---- History

type Ran = { step: string; params: Record<string, unknown>; status?: string };

const succeeded = (e: Ran): boolean => (e.status ?? 'success') === 'success';
/** `e` saved the subset of `pcs` */
const saves = (e: Ran, pcs: readonly number[]): boolean =>
  succeeded(e) && e.step === PC_STEPS.pc_subset && Array.isArray(e.params?.pcs) && pcsRanges(e.params.pcs as number[]) === pcsRanges(pcs);

/** Subsets in the order History last saved them, oldest first; those it doesn't name come first, as they were. */
export function bySaved<T extends { pcs: number[] }>(subsets: readonly T[], history: readonly Ran[]): T[] {
  const at = new Map(subsets.map((s) => [s, history.findLastIndex((e) => saves(e, s.pcs))]));
  return [...subsets].sort((a, b) => at.get(a)! - at.get(b)!);
}

/** The graph was built on the subset `key`, then PCA ran again and the subset was saved again. */
export function resavedSince(history: readonly Ran[], key: string): boolean {
  const pcs = subsetPcs(key);
  if (!pcs) return false;
  const last = (found: (e: Ran) => boolean) => history.findLastIndex((e) => succeeded(e) && found(e));
  const built = last((e) => e.step === 'Neighbors' && e.params?.use_rep === key);
  const ran = history.findIndex((e, i) => i > built && e.step === 'PCA' && succeeded(e));
  const saved = history.findLastIndex((e) => saves(e, pcs));
  return built >= 0 && ran >= 0 && saved > ran;
}

/** The hidden steps' History names by step name (a cancelled or failed run records the name). */
export const PC_STEPS: Record<string, string> = { pc_subset: 'PC subset', drop_pc_subset: 'Delete PC subset', pc_enrichment: 'PCA enrichment' };

type Params = Record<string, unknown>;

/** A collection as History says it: "GO BP (1,204 sets)"; sclab summarizes long lists in saved files. */
function collectionText(c: unknown): string {
  const coll = (c ?? {}) as { name?: unknown; source?: { kind?: unknown; namespace?: unknown }; sets?: unknown };
  const name = coll.source?.kind === 'gaf' ? `GO ${String(coll.source.namespace)}` : String(coll.name ?? '');
  const sets = coll.sets;
  const n = Array.isArray(sets) ? sets.length : Number((sets as { len?: unknown } | null)?.len ?? 0);
  return n ? `${name} (${n.toLocaleString('en-US')} ${n === 1 ? 'set' : 'sets'})` : name;
}

/** The row of a hidden PCA step ("PCs 1–5, 7 · 6 of 30", "PC 3 · top 100 · GO BP (1,204 sets)"), null for another
 *  step. `n`: the dataset's number of PCs. */
export function pcHistory(step: string, p: Params | null | undefined, n: number): string | null {
  const title = PC_STEPS[step] ?? step;
  if (!p || !Object.values(PC_STEPS).includes(title)) return null;
  const pcs = Array.isArray(p.pcs) ? (p.pcs as number[]) : null;
  if (title === PC_STEPS.pc_subset) return pcs ? [pcsText(pcs), PCA_TEXT.of(pcs.length, Number(p.of ?? n))].join(' · ') : '';
  if (title === PC_STEPS.drop_pc_subset) return pcs ? pcsText(pcs) : '';
  const collections = Array.isArray(p.collections) ? p.collections.map(collectionText) : [];
  const matched = typeof p.gene_key === 'string' && p.gene_key ? `matched on ${p.gene_key}` : '';
  return [pcs ? pcsText(pcs) : PCA_TEXT.allOpt(n), typeof p.n === 'number' ? `top ${p.n}` : '', ...collections, matched].filter(Boolean).join(' · ');
}

/** A step's params with subset keys named ("use_rep=PCA · PCs 1–5, 7") and what the subset settles left out (Neighbors'
 *  dims, pseudotime's n_dims); null when no subset is named. */
export function pcRowParams(p: Params | null | undefined): Params | null {
  const named = ['use_rep', 'order_rep'].filter((k) => typeof p?.[k] === 'string' && subsetPcs(p[k] as string));
  if (!p || !named.length) return null;
  const out: Params = {};
  for (const [k, v] of Object.entries(p)) {
    if (k === 'n_dims' || (k === 'dims' && named.includes('use_rep'))) continue;
    out[k] = named.includes(k) ? subsetName(subsetPcs(v as string)!) : v;
  }
  return out;
}
