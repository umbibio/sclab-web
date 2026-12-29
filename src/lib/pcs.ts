// PC subsets (docs/contracts/pca-tools.md): the embedding key sclab's select_pcs writes, how a subset reads
// everywhere (pcsText), the subset field's text, and the PCA view's strings. No app state.

/** select_pcs on X_pca: "X_pca_pcs_1-5_7" */
const KEY = /^X_pca_pcs_(\d+(?:-\d+)?(?:_\d+(?:-\d+)?)*)$/;

/** The PCs (1-based) of a subset's key, null for any other key. */
export function subsetPcs(key: string): number[] | null {
  const m = KEY.exec(key);
  if (!m) return null;
  const out: number[] = [];
  for (const run of m[1].split('_')) {
    const [a, b = a] = run.split('-').map(Number);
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
  topGenes: 'Top genes',
  topColumn: 'Top column',
  computing: 'Computing summaries',
  // loadings
  loadings: 'Loadings',
  head: (pc: number, ratio: number | null) => (ratio === null ? `PC ${pc}` : `PC ${pc} · ${percent(ratio)} of variance`),
  plus: '+ genes',
  minus: '− genes',
  copy: 'Copy genes',
  top: 'Top',
  noLoadings: 'No loadings in this dataset · run PCA',
  // columns
  columnsHead: 'Columns',
  grid: 'PCs × columns',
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
  term: (name: string, q: string, n: number) => `${name} · q ${q} · ${n} ${n === 1 ? 'gene' : 'genes'}`,
  enriched: (n: number) => `PCA enrichment · ${n ? `${n.toLocaleString('en-US')} significant ${n === 1 ? 'term' : 'terms'}` : 'no significant terms'}`,
  // subset
  subset: 'PC subset',
  placeholder: '1–5, 7',
  none: 'none',
  of: (k: number, n: number) => `${k} of ${n}`,
  save: 'Save subset',
  newSubset: 'New subset',
  del: 'Delete',
  choose: 'Choose',
  change: 'Change',
  notApplied: 'Not applied',
  badNumbers: (n: number) => `Use numbers and ranges from 1 to ${n}`,
  tooFew: 'Choose at least 2 PCs',
  saved: (pcs: readonly number[]) => `Saved PC subset · ${pcsText(pcs)} · choose it in Neighbors, UMAP or Guided Pseudotime`,
  usedBy: (steps: readonly string[]) => `Used by ${steps.join(', ')}`,
  line: (pcs: readonly number[] | null) => `PC subset · ${pcs ? pcsText(pcs) : 'none'}`,
  all: (n: number) => `PCA · all ${n}`,
  nComponents: (k: number, n: number) => `${k} of ${n} components`,
  neighborsOn: (pcs: readonly number[]) => `Neighbors on PCA · ${pcsText(pcs)}`,
  changed: 'PC subset changed since Neighbors ran · rerun Neighbors',
  older: 'PC subset is from an older PCA · choose again',
  busy: 'Unavailable while a step runs',
  viewOnly: 'Not available in view only',
};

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
export const statValue = (v: number | null): string => (v === null ? '—' : v.toFixed(2).replace('-', '−'));

/** A component's strongest column: "leiden · R² 0.82", "total_counts · r −0.71"; '' without columns. */
export function topColumn(columns: readonly { key: string; kind: 'numeric' | 'categorical'; values: (number | null)[] }[], i: number): string {
  let best: (typeof columns)[number] | null = null;
  for (const c of columns) if (c.values[i] !== null && (!best || strength(c.kind, c.values[i]) > strength(best.kind, best.values[i]))) best = c;
  return best ? `${best.key} · ${best.kind === 'numeric' ? PCA_TEXT.r : PCA_TEXT.r2} ${statValue(best.values[i])}` : '';
}
