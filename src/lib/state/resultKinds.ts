// Result kinds (HANDOFF "Results are generic, not DE-specific"). Web-side registry shaped like the one sclab will
// get: per kind a layout (the blocks of a result view), the figures it can expand into a plot tab, and a spec per
// column. The entity type of a column (what a click acts on) comes with the result (ResultInfo.columns[].kind), so
// when sclab's registry lands only the lookup (results.list) changes, not this file's consumers.
import type { ResultInfo } from '../backend';
import type { IconName } from '../ui/icons';
import { historyFile } from './files.svelte';
import { SCTYPE_TITLE, sctypeText } from './sctype';
import { enrichmentSummary } from './enrichment';
import type { CellFormat } from './cellText';
import { PE_TEXT, PERIODIC_TITLE, summaryText } from '../periodic';
import { PCA_TEXT } from '../pcs';

export type { CellFormat };
export type Block = 'header' | 'selectors' | 'figure' | 'table';

/** "3_vs_rest" -> the condition "3" and the reference "rest". */
export interface GroupParts {
  cnd: string;
  ref: string;
}

export interface ColumnSpec {
  /** backend column name */
  name: string;
  label: (g: GroupParts) => string;
  /** header in the inspector, where width is short */
  short?: string;
  title?: string;
  format: CellFormat;
  /** direction of the first click on the header */
  firstSort: 'asc' | 'desc';
  /** grid width in the inspector / in History & tables */
  w: string;
  wf?: string;
  /** shown in History & tables only */
  full?: boolean;
}

export interface FigureSpec {
  id: 'volcano' | 'dot' | 'profile' | 'peaks';
  label: string;
}

export interface KindSpec {
  label: string;
  unit: [string, string];
  icon: IconName;
  layout: Block[];
  figures: FigureSpec[];
  /** null: no search (a short table) */
  searchPlaceholder: string | null;
  /** the header's Export menu and Delete (scType's labels are data columns: neither) */
  exportable: boolean;
  deletable: boolean;
  /** Adjusted p-value cut-offs of the "padj ≤" selector (the first is the default); the cut-off filters the table and
   *  sets the volcano's threshold line. null: no such selector. */
  padj: number[] | null;
  /** The result has p-values (logreg gives none): without them there is no padj selector and no cut-off. */
  hasPValues(info: ResultInfo): boolean;
  /** The column the method's own row order follows (shown as the sort arrow until a header is clicked). */
  defaultSort(info: ResultInfo): { column: string; desc: boolean };
  /** in column order; columns the result does not have are left out, extra columns of the method are not shown */
  columns: ColumnSpec[];
  /** one-line parameter summary of the header */
  summary(info: ResultInfo): string;
  /** how to read the result in Python */
  code(info: ResultInfo, group: string, identity: string | null): string;
}

export function groupParts(group: string): GroupParts {
  const i = group.indexOf('_vs_');
  return i < 0 ? { cnd: group, ref: 'rest' } : { cnd: group.slice(0, i), ref: group.slice(i + 4) };
}

/** "3_vs_rest" -> "3 vs rest" */
export const groupLabel = (group: string) => group.replace('_vs_', ' vs ');

const q = (s: string) => JSON.stringify(s);

/** `differential_expression(...)` as a temporary result ran it (method, layer and, pseudobulk, the Samples column). */
function deCall(info: ResultInfo): string[] {
  const p = info.params;
  const lit = (v: unknown) => (v === null || v === undefined ? 'None' : Array.isArray(v) ? `[${v.map((x) => q(String(x))).join(', ')}]` : q(String(v)));
  const ref = p.reference_group === 'rest' ? null : p.reference_group;
  const args = [
    'adata',
    q(String(p.group_key)),
    `method=${lit(p.method)}`,
    ...(p.layer ? [`layer=${lit(p.layer)}`] : []),
    ...(p.sample_key ? [`sample_key=${lit(p.sample_key)}`] : []),
    `condition_group=${lit(p.condition_group)}`,
    `reference_group=${lit(ref)}`,
    'key_added="de"',
  ];
  return [
    'from sclab.tools.differential_expression import differential_expression',
    '',
    // adata.raw, offered as a layer: the data has none of that name
    ...(p.from_raw ? [`adata.layers[${lit(p.layer)}] = adata.raw[:, adata.var_names].X`] : []),
    ...(p.group_key === 'Selection' ? ['# adata.obs["Selection"]: "Selection" for the selected cells, "rest" for the others'] : []),
    `differential_expression(${args.join(', ')})`,
  ];
}

const DE: KindSpec = {
  label: 'Differential expression',
  unit: ['gene', 'genes'],
  icon: 'chart-scatter',
  layout: ['header', 'selectors', 'figure', 'table'],
  figures: [
    { id: 'volcano', label: 'Volcano' },
    { id: 'dot', label: 'Dot plot' },
  ],
  searchPlaceholder: 'Search genes',
  exportable: true,
  deletable: true,
  padj: [0.05, 0.01, 0.1],
  hasPValues: (info) => info.params.method !== 'logreg',
  // cell-level methods rank by score; pseudobulk methods (pseudobulk_edger, pseudobulk_limma) by p-value
  defaultSort: (info) => (String(info.params.method ?? '').startsWith('pseudobulk') ? { column: 'pval', desc: false } : { column: 'score', desc: true }),
  columns: [
    { name: 'gene', label: () => 'gene', format: 'text', firstSort: 'asc', w: 'minmax(0,1fr)', wf: 'minmax(112px,1fr)' },
    { name: 'score', label: () => 'score', format: 'num', firstSort: 'desc', w: '52px', wf: '72px' },
    { name: 'logFC', label: () => 'logFC', format: 'num', firstSort: 'desc', w: '52px', wf: '72px' },
    { name: 'pval', label: () => 'p-value', short: 'p', format: 'p', firstSort: 'asc', w: '72px', wf: '80px' },
    { name: 'padj', label: () => 'adj. p-value', short: 'adj. p', format: 'p', firstSort: 'asc', w: '72px', wf: '96px' },
    { name: 'pct_cnd', label: () => '% in group', format: 'pct', firstSort: 'desc', w: '72px', wf: '88px', full: true },
    { name: 'pct_ref', label: (g) => (g.ref === 'rest' ? '% in rest' : `% in ${g.ref}`), format: 'pct', firstSort: 'desc', w: '72px', wf: '88px', full: true },
    { name: 'mean_cnd', label: () => 'Mean in group', format: 'num', firstSort: 'desc', w: '80px', wf: '96px', full: true },
    { name: 'mean_ref', label: (g) => (g.ref === 'rest' ? 'Mean in rest' : `Mean in ${g.ref}`), format: 'num', firstSort: 'desc', w: '80px', wf: '96px', full: true },
  ],
  summary(info) {
    const p = info.params;
    const parts = [
      p.group_key ? String(p.group_key) : '',
      `vs ${p.reference_group ?? 'rest'}`,
      p.method ? String(p.method) : '',
      p.layer ? String(p.layer) : '',
      p.cell_identity_key ? `by ${p.cell_identity_key}` : '',
    ];
    return parts.filter(Boolean).join(' · ');
  },
  code(info, group, identity) {
    // the viewer's temporary result is in no dataset: the call that computes it, then its table
    const rows = info.temporary ? [...deCall(info), `df = adata.uns["de"]["table"]`] : [`df = adata.uns[${q(info.key)}]["table"]`];
    rows.push(`df = df[df["contrast"] == ${q(group)}]`);
    if (identity !== null) rows.push(`df = df[df["cell_identity"] == ${q(identity)}]`);
    return rows.join('\n') + '\n';
  },
};

/** scType (designer spec 2026-12-15): "scType · sctype", a table of Cell type, Cells and Median score (saved scores
 *  only), by Cells, Unknown last (rpc _sctype_table); a click on a cell type selects its cells (actions.selectCategory).
 *  The summary is History's line of the run. */
const SCTYPE: KindSpec = {
  label: SCTYPE_TITLE,
  unit: ['cell type', 'cell types'],
  icon: 'tags',
  layout: ['header', 'table'],
  figures: [],
  searchPlaceholder: null,
  exportable: false,
  deletable: false,
  padj: null,
  hasPValues: () => false,
  defaultSort: () => ({ column: 'cells', desc: true }),
  columns: [
    { name: 'cell_type', label: () => 'Cell type', format: 'text', firstSort: 'asc', w: 'minmax(0,1fr)', wf: 'minmax(112px,1fr)' },
    { name: 'cells', label: () => 'Cells', format: 'int', firstSort: 'desc', w: '64px', wf: '80px' },
    { name: 'median_score', label: () => 'Median score', format: 'num', firstSort: 'desc', w: '96px', wf: '112px' },
  ],
  summary: (info) => sctypeText(info.params, historyFile(info.params.markers_path)),
  code(info) {
    const col = q(String(info.params.key_added ?? info.key));
    return `adata.obs[${col}].value_counts(dropna=False)\n`;
  },
};

/** Enrichment (layouts/enrichment-mock.md): its own view (EnrichmentView in a plot tab and History & tables,
 *  EnrichmentCompact in the inspector); this entry gives the name, icon, summary and code the generic parts use. */
const ENRICHMENT: KindSpec = {
  label: 'Enrichment',
  unit: ['term', 'terms'],
  icon: 'table',
  layout: ['header', 'table'],
  figures: [],
  searchPlaceholder: 'Filter terms',
  exportable: true,
  deletable: true,
  padj: null,
  hasPValues: () => false,
  defaultSort: () => ({ column: 'q', desc: false }),
  columns: [],
  summary: (info) => enrichmentSummary(info, null),
  code: (info) => `df = adata.uns[${q(info.key)}]["table"]\n`,
};

/** Periodic genes (docs/contracts/periodic-genes.md): the groups are "periodic" and "all" (a segmented selector),
 *  Profile and Peak times its figures; no cut-off selector (the run's adj. p is in the summary). */
const PERIODIC: KindSpec = {
  label: PERIODIC_TITLE,
  unit: ['gene', 'genes'],
  icon: 'chart-column',
  layout: ['header', 'selectors', 'figure', 'table'],
  figures: [
    { id: 'profile', label: PE_TEXT.profile },
    { id: 'peaks', label: PE_TEXT.peaks },
  ],
  searchPlaceholder: PE_TEXT.search,
  exportable: true,
  deletable: false,
  padj: null,
  hasPValues: () => false,
  defaultSort: () => ({ column: 'cosinor_padj', desc: false }),
  columns: [
    { name: 'gene', label: () => 'Gene', format: 'text', firstSort: 'asc', w: 'minmax(0,1fr)', wf: 'minmax(112px,1fr)' },
    { name: 'cosinor_amplitude', label: () => 'Amplitude', format: 'num', firstSort: 'desc', w: '72px', wf: '96px' },
    // one of the two is in a result: the full curve's peak, else (before sclab dev107) the first harmonic's
    { name: 'cosinor_curve_peak_time', label: () => 'Peak time', format: 'time', firstSort: 'asc', w: '72px', wf: '96px' },
    { name: 'cosinor_peak_time', label: () => 'Peak time', format: 'time', firstSort: 'asc', w: '72px', wf: '96px' },
    { name: 'cosinor_padj', label: () => 'adj. p-value', short: 'adj. p', format: 'p', firstSort: 'asc', w: '72px', wf: '96px' },
    { name: 'cosinor_r_squared', label: () => 'R²', format: 'num', firstSort: 'desc', w: '64px', wf: '72px', full: true },
    { name: 'cosinor_pvalue', label: () => 'p-value', format: 'p', firstSort: 'asc', w: '72px', wf: '80px', full: true },
    { name: 'cosinor_intercept', label: () => 'Mean', format: 'num', firstSort: 'desc', w: '64px', wf: '80px', full: true },
  ],
  summary: (info) => (info.periodic ? summaryText(info.periodic, info.params) : ''),
  code(info, group) {
    // the column the table's "Peak time" shows
    const peak = info.columns.some((c) => c.name === 'cosinor_curve_peak_time') ? 'cosinor_curve_peak_time' : 'cosinor_peak_time';
    const cols = `["cosinor_amplitude", "${peak}", "cosinor_padj"]`;
    const rows = group === 'all' ? ':' : 'adata.var["periodic"]';
    return `df = adata.var.loc[${rows}, ${cols}].sort_values("cosinor_padj")\n`;
  },
};

/** PCA (docs/contracts/pca-tools.md): its own view (PcaView in a plot tab and History & tables, PcaCompact in the
 *  inspector); this entry gives the name, icon, summary and code the generic parts use. */
const PCA: KindSpec = {
  label: 'PCA',
  unit: ['component', 'components'],
  icon: 'chart-column',
  layout: ['header'],
  figures: [],
  searchPlaceholder: null,
  exportable: false,
  deletable: false,
  padj: null,
  hasPValues: () => false,
  defaultSort: () => ({ column: 'pc', desc: false }),
  columns: [],
  summary: (info) => PCA_TEXT.components(info.n_rows),
  code: () => 'scores = adata.obsm["X_pca"]\nloadings = adata.varm["PCs"]\n',
};

export const KINDS: Record<ResultInfo['kind'], KindSpec> = { de: DE, sctype: SCTYPE, enrichment: ENRICHMENT, periodic_genes: PERIODIC, pca: PCA };

export const kindOf = (info: ResultInfo): KindSpec => KINDS[info.kind];

// ---------------------------------------------------------------- cell text

// fmtNum, fmtCell and fmtNarrow live in cellText.ts (no app state: the embed's dot plot uses them too)
export { fmtNum, fmtCell, fmtNarrow } from './cellText';
