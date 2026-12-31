// Plot state: the main plot and the plot tabs (HANDOFF "Plot tabs"). The first tab is the main plot and can't be
// closed; its name follows what it shows ("UMAP", "total_counts × n_genes_by_counts"). Expanding a result figure opens
// its own tab ("Volcano · 3 vs rest"), and each tab keeps its own state. Clicking a gene or an obs column colors the
// cell plot in view (the main plot or a colored tab; from a volcano tab, the main plot); Cmd/Ctrl+click opens a new
// tab ("UMAP · CD3E", "UMAP · leiden") in the background.
//
// A cell plot's state is a PlotControls under the control names pinned views store (requirements §4.3 and §4.8; sclab
// PlotterControls.dict), so views round-trip with the notebook. The main plot follows the data (UMAP when there is one,
// else PCA, else metadata; colored by leiden once it exists) until the user picks data or a color there.
import { altUmap, orderEmbeddings } from './umapPresets';
import type { ShortName } from '../enrichmentNames';
import { SCALES, scaleOf, type AxisScale } from '../plot/scale';
import type { DatasetSummary } from '../backend';
import { dataset } from './dataset.svelte';
import { groupLabel } from './resultKinds';
import { openPlot, requestedControls, stepPlot, type PlotSpec } from './workflowPlot';
import { catColumns, dataSig, genesKey, genesName, logByDefault, nValues, OPTS_DEF, splitOff, scTarget, trendFit, xKind, type GenesOpts, type GenesSpec, type Shortcut } from './genes';
import { geneLabels } from './geneLabels.svelte';
import { periodOfRecord } from '../timeGenes';
import { PE_TEXT } from '../periodic';
import { PCA_TEXT, subsetName, subsetPcs } from '../pcs';
import { webgl2Available } from '../plot/gl3d';
import type { BasisDims, SideMemory } from './plotTab';

export const MAIN = 'main';

/** A gene as titles show it (docs/contracts/gene-names.md): its symbol, else the id. */
const geneShort = (g: string) => geneLabels.short(g);

/** What a plot is colored by: a gene, or an obs column. */
export type ColorBy = { gene: string; column?: undefined } | { column: string; gene?: undefined };

/** The color's name: the gene or the column. */
export const colorName = (c: ColorBy) => c.gene ?? c.column;

/** 'twilight' (cyclic) only for Guided Pseudotime's initial order: not in COLORSCALES */
export type Colorscale = 'Oryel' | 'viridis' | 'twilight';
export const COLORSCALES: Colorscale[] = ['viridis', 'Oryel'];

/** Pinned views' `gene`: a gene colors the plot instead of `color`. `layer` null: the default (the log-normalized
 *  unscaled data, else X), resolved when pinned; `colorscale` null: Oryel. */
export interface GeneSpec {
  gene: string;
  layer: string | null;
  colorscale: Colorscale | null;
}

export type Dims = '1D' | '2D' | '3D';
export const DIMS: Dims[] = ['1D', '2D', '3D'];

/** Histogram bins of the 1D plot ("auto": Freedman–Diaconis, 10–80). */
export const BIN_OPTS = ['auto', '20', '50', '100', '200'];

/** The 1D plot's settings (PlotControls.dc.html "Distribution"; web only). */
export interface DistSpec {
  /** the variable: 'comp:<axis key>' (a component of the data), 'obs:<column>' (a numeric column) or 'gene:<gene>' */
  v: string;
  /** a gene variable's layer (null: the default) */
  layer: string | null;
  /** ungrouped: histogram or density */
  hist: 'hist' | 'density';
  /** BIN_OPTS */
  bins: string;
  /** a categorical obs column; null = none */
  group: string | null;
  /** grouped: violins or strips */
  gkind: 'violin' | 'strip';
  /** the value axis (an obs column or a gene; components stay linear); null: Linear. Missing (saved before the scales):
   *  as drawn then, Log for a count column (distWithScale) */
  scale?: AxisScale | null;
  /** strips: what colors the points: 'group' (the Group by column; default), 'none', 'obs:<column>' or 'gene:<gene>' */
  color?: string;
  /** a gene color's layer (null: the default) */
  color_layer?: string | null;
  /** a numeric color's colormap (null: viridis for a column, Oryel for a gene) */
  colormap?: Colorscale | null;
  /** a numeric color on the colormap: Linear (null), Log or Log (x+1) */
  color_scale?: AxisScale | null;
  /** violins: Split by, a second categorical column (at most SPLIT_VALS_MAX values); null: none */
  split?: string | null;
}

/** A cell plot's controls, named as sclab's pinned views store them (`dist` is the app's own). */
export interface PlotControls {
  /** "metadata" (numeric obs columns as axes) or an obsm key ("X_umap", "X_pca") */
  data_key: string;
  /** 1D: one variable's distribution (`dist`); 3D: three components of an embedding (axes 1–3) */
  n_dimensions: Dims;
  /** embedding: sclab's column name ("X_UMAP 1", "X_PCA 3"); metadata: an obs column */
  selected_axes_1: string;
  selected_axes_2: string;
  /** 3D only ('' otherwise) */
  selected_axes_3: string;
  /** metadata axes: Linear, Log (log10; values ≤ 0 left out) or Log (x+1); Linear to start (Log is the user's pick), Linear
   *  on embeddings (web only: sclab's log_axes_1 / log_axes_2 are written from these, true on Log) */
  scale_1: AxisScale;
  scale_2: AxisScale;
  /** 3D: always false (sclab's control) */
  log_axes_3: boolean;
  /** the 1D settings; null until 1D is first opened */
  dist: DistSpec | null;
  /** obs column; null = none */
  color: string | null;
  gene: GeneSpec | null;
  /** multiplier of the automatic marker size (0.1–5) */
  marker_size: number;
  marker_opacity: number;
  aspect_equal: boolean;
  enable_hover_info: boolean;
  /** numeric colors: cells at 0 or missing small, the others sized by rank */
  emphasize_values: boolean;
  /** web only (the notebook takes it from its template): color scale of numeric obs columns; null = viridis */
  colorscale: Colorscale | null;
  /** web only: how a numeric color (a column or a gene) maps onto the colormap: Linear, Log or Log (x+1) */
  scale_color: AxisScale;
  /** web only: a categorical color's names on the plot (docs/contracts/plot-tab.md §4); off by default */
  labels_on_plot: boolean;
  /** web only: a gene color draws its high values on top (else in the fixed shuffled order); on by default */
  high_on_top: boolean;
}

/** A scatter tab colored by a gene or an obs column ("UMAP · CD3E", "UMAP · leiden"). */
export interface ColorTab {
  id: string;
  kind: 'color';
  controls: PlotControls;
  /** categories highlighted from the legend (indices); web only */
  highlight: number[];
  /** restored from (or pinned as) a pinned view: the tab is named after it */
  view?: ViewLink;
}

/** A plot tab's pinned view: its id and name (a deleted view leaves its last name), and `base`, the tab's state key
 *  (controls and zoom) when it matched the view: a tab that differs from it is "changed" and Pin asks update or new. */
export interface ViewLink {
  id: string;
  name: string;
  base: string;
}

export interface VolcanoTab {
  id: string;
  kind: 'volcano';
  key: string;
  group: string;
  identity: string | null;
  /** the gene last clicked here (ringed) */
  gene: string | null;
}

/** Genes of an expanded dot plot: the top N per contrast, or the tab's own list. */
export type DotGenesMode = 'top3' | 'top5' | 'top10' | 'custom';

/** An expanded dot plot: one per result (and cell identity); it spans every contrast. */
export interface DotTab {
  id: string;
  kind: 'dot';
  key: string;
  identity: string | null;
  /** the obs column the groups come from */
  groupby: string;
  genes: DotGenesMode;
  custom: string[];
  /** groups on x, genes on y */
  swap: boolean;
  /** each gene scaled to 0–1 */
  scale: boolean;
  /** the gene last clicked here (bold) */
  gene: string | null;
}

/** Guided Pseudotime's fit preview (Preview fits: panel_state fit_preview, pseudotime.fit_dots), for a step item. */
export interface FitPreviewTab {
  id: string;
  kind: 'fitpreview';
  /** the step item key */
  step: string;
}

/** Guided Pseudotime's Start plot (pseudotime.estimate_start) larger, for a step item. */
export interface StartTab {
  id: string;
  kind: 'start';
  /** the step item key */
  step: string;
}

/** PCA's "Plot variance ratio": the explained variance per component (pca.variance). */
export interface VarianceTab {
  id: string;
  kind: 'variance';
  data: { ratio: number[]; cumulative: number[] };
}

/** The Gene Expression step's scatter: a gene's values (y) against a numeric obs column (x), colored by the gene. */
export interface ExprSpec {
  gene: string;
  /** null: the default layer */
  layer: string | null;
  /** the obs column on x */
  x: string;
  colorscale: Colorscale | null;
}

/** "CD3E vs total_counts": the Gene Expression step run with a horizontal axis. Not a view: it has no plot controls
 *  and can't be pinned (a gene on an axis). */
export interface ExprTab {
  id: string;
  kind: 'expr';
  expr: ExprSpec;
}

/** A Genes plot tab (HANDOFF "Genes plot tab"): one gene by a category (violins or a strip) or along a number. Its
 *  settings live on the tab; `load` counts data changes (gene, layer, X, Split by, Cells, bins, fit), so the chart asks
 *  Python again and shows "Computing summaries". */
export interface GenesTab extends GenesSpec {
  id: string;
  kind: 'genes';
  load: number;
  /** Fit was picked by hand on this tab: another X keeps it while it is valid there */
  fitHand: boolean;
  /** restored from (or pinned as) a pinned view: the tab is named after it */
  view?: ViewLink;
}

/** An Enrichment result's view (layouts/enrichment-mock.md "Results view"): one tab per result, named after it. Its
 *  filters, sort and expanded row live in enrichmentView.svelte.ts (shared with History & tables). */
export interface EnrichmentTab {
  id: string;
  kind: 'enrichment';
  /** the result's uns key */
  key: string;
  /** the result's name ("Enrichment · ORA · GO BP"), the tab's tooltip; kept in step with results.list */
  name: string;
  /** the counted title the tab shows over many collections (enrichmentNames shortTitle); null: the name */
  short: ShortName | null;
}

/** Periodic genes' Profile or Peak times, expanded: one of each per result; Profile draws the result's picked gene. */
export interface ProfileTab {
  id: string;
  kind: 'profile';
  /** the result's key */
  key: string;
}
export interface PeaksTab {
  id: string;
  kind: 'peaks';
  key: string;
}

/** The PCA view (docs/contracts/pca-tools.md): one tab. */
export interface PcaTab {
  id: string;
  kind: 'pca';
}

export type PlotTab = ColorTab | VolcanoTab | DotTab | ExprTab | FitPreviewTab | StartTab | VarianceTab | GenesTab | EnrichmentTab | ProfileTab | PeaksTab | PcaTab;

/** sclab's color scale name ("Oryel", "Viridis") as the app's; null: the default. */
export const colorscaleOf = (s: unknown): Colorscale | null =>
  typeof s === 'string' && s ? (/^viridis$/i.test(s) ? 'viridis' : 'Oryel') : null;

/** "X_umap" -> "UMAP", "X_2Dumap" -> "UMAP", "X_pca_harmony" -> "PCA harmony", "metadata" or '' -> "Metadata" */
export function basisName(basis: string): string {
  if (!basis || basis === 'metadata') return 'Metadata';
  const alt = altUmap(basis); // an alt preset's copy: "UMAP · tight", "UMAP 3D · tight"
  if (alt) {
    // with a 3D UMAP in the dataset too, a 2D copy says which it is: "UMAP 2D · tight"
    const two = alt.main === 'X_2Dumap' && (dataset.summary?.obsm ?? []).some((o) => o.key.startsWith('X_3Dumap'));
    return `${basisName(alt.main)}${two ? ' 2D' : ''} · ${alt.preset}`;
  }
  const pcs = subsetPcs(basis);
  if (pcs) return subsetName(pcs); // "PCA · PCs 1–5, 7"
  const [, of = '', method] = /^(X_pca_pcs_[\d_-]*\d)_([a-z]\w*)$/i.exec(basis) ?? [];
  const from = subsetPcs(of);
  if (from) return `${subsetName(from)} ${method}`; // integrated on a subset: "PCA · PCs 1–5, 7 harmony"
  const b = basis.replace(/^X_?/, '').replace(/^2D(umap|tsne)/i, '$1');
  const [first, ...rest] = b.replace(/^3D(umap|tsne)/i, '$1_3D').split('_');
  return [first.toUpperCase(), ...rest].join(' ');
}

/** Axis title of component `i` (0-based) of an embedding: "PC1", "UMAP 1", "TSNE 2". */
export function componentName(dataKey: string, i: number): string {
  const pcs = subsetPcs(dataKey);
  if (pcs) return `PC${pcs[i] ?? i + 1}`; // a subset's components keep their PCA numbers
  const alt = altUmap(dataKey);
  if (alt) return `${componentName(alt.main, i)} · ${alt.preset}`; // "UMAP 1 · tight"
  const name = basisName(dataKey);
  return name === 'PCA' ? `PC${i + 1}` : `${name} ${i + 1}`;
}

/** sclab's column name of an embedding's component `i` (what selected_axes_* store): "X_UMAP 1". */
export const axisKey = (dataKey: string, i: number) => `${dataKey.toUpperCase()} ${i + 1}`;

/** The component an axis key names (0-based), or -1. */
export function axisIndex(dataKey: string, key: string, width: number): number {
  const m = /\s(\d+)$/.exec(key);
  if (!m || !key.toUpperCase().startsWith(dataKey.toUpperCase())) return -1;
  const i = Number(m[1]) - 1;
  return i >= 0 && i < width ? i : -1;
}

// logByDefault (count columns: the Genes trend's x on a log axis) lives in genes.ts (pure: the embed uses it too)
export { logByDefault };

/** The 1D plot's value scale: as set, else Linear (every axis starts Linear; Log is the user's pick); components are
 *  always Linear (embeddings). */
export function scaleOfDist(d: Pick<DistSpec, 'v' | 'scale'>): AxisScale {
  const p = varParts(d.v);
  if (!p || p.t === 'comp') return 'linear';
  return d.scale ?? 'linear';
}

/** 1D settings saved before the scales (no `scale`) keep what they showed: Log for a count column, else Linear. */
export function distWithScale<D extends Pick<DistSpec, 'v' | 'scale'>>(d: D): D {
  if (d.scale !== undefined) return d;
  const p = varParts(d.v);
  return { ...d, scale: p?.t === 'obs' && logByDefault(p.name) ? 'log' : null };
}

/** Columns of an embedding (0 when the data key isn't one). */
export const widthOf = (s: DatasetSummary | null, dataKey: string): number => embeddings(s).find((o) => o.key === dataKey)?.width ?? 0;

/** Whether a data key can show in 3D: an embedding with 3 components or more. Else there is no 3D option. */
export const has3D = (s: DatasetSummary | null, dataKey: string): boolean => dataKey !== 'metadata' && widthOf(s, dataKey) >= 3;

/** Group by columns of the 1D plot: categorical, boolean and text obs columns. */
export function groupColumns(s: DatasetSummary | null): string[] {
  return (s?.obs ?? []).filter((c) => c.kind !== 'numeric').map((c) => c.name);
}

/** A 1D variable's parts: kind and name ('comp:X_PCA 1' -> comp, X_PCA 1). */
export function varParts(v: string): { t: 'comp' | 'obs' | 'gene'; name: string } | null {
  const m = /^(comp|obs|gene):(.+)$/.exec(v);
  return m ? { t: m[1] as 'comp' | 'obs' | 'gene', name: m[2] } : null;
}

/** A 1D variable as the plot names it: "PC1", "total_counts", "CD3E". `show`: a gene as the app shows it (its symbol;
 *  code keeps the id). */
export function varName(dataKey: string, v: string, width = Infinity, show: (gene: string) => string = (g) => g): string {
  const p = varParts(v);
  if (!p) return '';
  if (p.t === 'gene') return show(p.name);
  if (p.t !== 'comp') return p.name;
  const i = axisIndex(dataKey, p.name, width);
  return i >= 0 ? componentName(dataKey, i) : p.name;
}

const DIST_DEFAULT: Omit<DistSpec, 'v'> = { layer: null, hist: 'hist', bins: 'auto', group: null, gkind: 'violin', scale: null };

/** The strips' Color by as set ('group' when unset or unknown). */
export function stripColorOf(d: Pick<DistSpec, 'color'>): string {
  const c = d.color;
  return c === 'none' || (typeof c === 'string' && /^(obs|gene):./.test(c)) ? c : 'group';
}

/** The strips' Color by options: "Group (leiden)", "None", then the 2D color picker's columns (a gene, once one is
 *  the color, as "gene"). */
export function stripColorOptions(s: DatasetSummary | null, d: Pick<DistSpec, 'group' | 'color'>): { v: string; label: string }[] {
  const cur = stripColorOf(d);
  const cols = colorColumns(s);
  const out = [
    { v: 'group', label: `Group (${d.group ?? 'none'})` },
    { v: 'none', label: 'None' },
  ];
  if (cur.startsWith('gene:')) out.push({ v: cur, label: 'gene' });
  for (const col of cols) out.push({ v: `obs:${col}`, label: col });
  if (cur.startsWith('obs:') && !cols.includes(cur.slice(4))) out.push({ v: cur, label: cur.slice(4) });
  return out;
}

/** The violins' Split by options: None, then the categorical columns but the Group by one; a column with more than
 *  SPLIT_VALS_MAX values is off ("12 values · 8 at most"), as on the Genes tab. */
export function splitOptions(s: DatasetSummary | null, group: string | null): { v: string; label: string; off: string }[] {
  return [{ v: '', label: 'None', off: '' }, ...groupColumns(s).filter((c) => c !== group).map((c) => ({ v: c, label: c, off: splitOff(nValues(s, c)) }))];
}

/** Whether the strips' Color by is numeric (a numeric column or a gene): the color scale and colormap show. */
export function stripColorNumeric(s: DatasetSummary | null, d: Pick<DistSpec, 'color'>): boolean {
  const c = stripColorOf(d);
  if (c.startsWith('gene:')) return true;
  return c.startsWith('obs:') && s?.obs.find((o) => o.name === c.slice(4))?.kind === 'numeric';
}

/** The 1D variable by default: the first component of an embedding, or metadata's X axis column. */
function defaultVar(s: DatasetSummary | null, c: PlotControls): string {
  if (c.data_key !== 'metadata') return widthOf(s, c.data_key) ? `comp:${axisKey(c.data_key, 0)}` : '';
  const num = numericColumns(s);
  const col = num.includes(c.selected_axes_1) ? c.selected_axes_1 : (num[0] ?? '');
  return col ? `obs:${col}` : '';
}

/** Whether a 1D variable can be read here (a gene is checked when read). */
function varOk(s: DatasetSummary | null, c: PlotControls, v: string): boolean {
  const p = varParts(v);
  if (!p) return false;
  if (p.t === 'comp') return c.data_key !== 'metadata' && axisIndex(c.data_key, p.name, widthOf(s, c.data_key)) >= 0;
  if (p.t === 'obs') return numericColumns(s).includes(p.name);
  return true;
}

/** The 1D settings of `c` resolved against the open data: a variable that exists, a group column that exists. */
export function distOf(c: PlotControls, s: DatasetSummary | null = dataset.summary): DistSpec {
  const d: DistSpec = { ...DIST_DEFAULT, v: '', ...(c.dist ?? {}) };
  if (!varOk(s, c, d.v)) d.v = defaultVar(s, c);
  if (d.group && !groupColumns(s).includes(d.group)) d.group = null;
  if (!BIN_OPTS.includes(d.bins)) d.bins = 'auto';
  if (d.scale != null && !SCALES.includes(d.scale)) d.scale = null;
  const col = stripColorOf(d);
  d.color = col.startsWith('obs:') && !colorColumns(s).includes(col.slice(4)) ? 'group' : col;
  // a split over the limits stays (the select shows it, the plot says why it isn't drawn: distRequest)
  if (!d.split || !d.group || d.split === d.group || !groupColumns(s).includes(d.split)) d.split = null;
  if (d.color_scale != null && !SCALES.includes(d.color_scale)) d.color_scale = null;
  if (d.colormap != null && !COLORSCALES.includes(d.colormap)) d.colormap = null;
  return d;
}

/** The dimensions `c` can show here: 3D falls back to 2D without an embedding of 3 components. */
export function dimsOf(c: PlotControls, s: DatasetSummary | null = dataset.summary): Dims {
  const d = c.n_dimensions ?? '2D';
  return d === '3D' && !has3D(s, c.data_key) ? '2D' : d;
}

/** `c` with its 3D axes valid: three distinct components of the embedding (the first three otherwise). */
function fix3D(c: PlotControls, s: DatasetSummary | null): PlotControls {
  if (dimsOf(c, s) !== '3D') return c.n_dimensions === '3D' ? { ...c, n_dimensions: '2D' } : c;
  const w = widthOf(s, c.data_key);
  const idx = [c.selected_axes_1, c.selected_axes_2, c.selected_axes_3].map((a) => axisIndex(c.data_key, a, w));
  if (idx.every((i) => i >= 0) && new Set(idx).size === 3) return c;
  return { ...c, ...first3(c.data_key) };
}

const first3 = (dataKey: string) => ({
  selected_axes_1: axisKey(dataKey, 0),
  selected_axes_2: axisKey(dataKey, 1),
  selected_axes_3: axisKey(dataKey, 2),
  scale_1: 'linear' as AxisScale,
  scale_2: 'linear' as AxisScale,
  log_axes_3: false,
});

let gl2: boolean | undefined;
/** Whether this browser draws 3D (asked once; true without a page). */
const canDraw3D = () => (gl2 ??= typeof document === 'undefined' || webgl2Available());

/** `c`, just put on another basis, in the dimensions that basis opens in (`from`: what the plot showed): 1D stays 1D;
 *  else 3D on its first three components when it has them, unless the user picked 2D for it (`picked`), else 2D. */
export function onBasis(c: PlotControls, from: Dims, picked: BasisDims | undefined, s: DatasetSummary | null): PlotControls {
  if (from === '1D') return c;
  const want = picked?.[c.data_key] ?? (canDraw3D() ? '3D' : '2D');
  return want === '3D' && has3D(s, c.data_key) ? { ...c, n_dimensions: '3D', ...first3(c.data_key) } : { ...c, n_dimensions: '2D' };
}

/** `c` as it can show here: 3D only with three components (its axes valid), else 2D. */
export const resolveDims = (c: PlotControls, s: DatasetSummary | null = dataset.summary): PlotControls => fix3D(c, s);

/** Entering 1D keeps what the color showed (LayoutB enter1D): a gene becomes the variable, a numeric column too; a
 *  categorical column becomes Group by. */
function enter1D(c: PlotControls, s: DatasetSummary | null): PlotControls {
  const d = distOf(c, s);
  const col = s?.obs.find((o) => o.name === c.color);
  if (c.gene) {
    d.v = `gene:${c.gene.gene}`;
    d.layer = c.gene.layer;
  } else if (col?.kind === 'numeric') d.v = `obs:${col.name}`;
  else {
    if (varParts(d.v)?.t === 'gene') d.v = defaultVar(s, c);
    if (col) d.group = col.name;
  }
  return { ...c, n_dimensions: '1D', dist: d };
}

/** Leaving 1D (LayoutB leave1D): a gene variable colors the plot, else the group column, else a numeric variable; a
 *  component leaves the color as it was. */
function leave1D(c: PlotControls, s: DatasetSummary | null): PlotControls {
  const d = distOf(c, s);
  const p = varParts(d.v);
  if (p?.t === 'gene') return { ...c, gene: { gene: p.name, layer: d.layer, colorscale: c.gene?.colorscale ?? null } };
  if (d.group) return { ...c, color: d.group, gene: null };
  if (p?.t === 'obs') return { ...c, color: p.name, gene: null };
  return c;
}

/** `c` switched to dimensions `d` (3D only where it can be: see has3D). 3D starts on the first three
 *  components; back from 3D, X and Y are the first two 3D axes. */
export function withDims(c: PlotControls, d: Dims, s: DatasetSummary | null = dataset.summary): PlotControls {
  const cur = dimsOf(c, s);
  if (d === cur || (d === '3D' && !has3D(s, c.data_key))) return c;
  const next = cur === '1D' ? leave1D(c, s) : c;
  if (d === '1D') return enter1D(next, s);
  if (d === '3D') return { ...next, n_dimensions: '3D', ...first3(c.data_key) };
  return { ...next, n_dimensions: '2D' };
}

/** What the legend highlight belongs to (1D: the group column; else the color): a change clears it. */
const legendKey = (c: PlotControls) =>
  c.n_dimensions === '1D'
    ? `g|${c.dist?.group ?? ''}|${c.dist?.gkind === 'strip' ? stripColorOf(c.dist) : (c.dist?.split ?? '')}`
    : c.gene
      ? `gene|${c.gene.gene}`
      : `c|${c.color ?? ''}`;

/** Embeddings that can be plotted in 2D. */
export function embeddings(s: DatasetSummary | null): { key: string; width: number }[] {
  return orderEmbeddings((s?.obsm ?? []).filter((o) => o.width >= 2));
}

/** Numeric obs columns (metadata axes). */
export function numericColumns(s: DatasetSummary | null): string[] {
  return (s?.obs ?? []).filter((c) => c.kind === 'numeric').map((c) => c.name);
}

/** Obs columns a plot can be colored by (text columns too: their values become categories). */
export function colorColumns(s: DatasetSummary | null): string[] {
  return (s?.obs ?? []).map((c) => c.name);
}

/** The embedding the dataset info's `default_embedding` names (`summary.default_embedding`, uns), when it is one of 2 or
 *  more components: the key itself, or the same name with or without CELLxGENE's `X_` prefix; else undefined. */
export function defaultEmbedding(s: DatasetSummary | null): string | undefined {
  const d = s?.default_embedding;
  if (typeof d !== 'string' || !d) return undefined;
  const e = embeddings(s);
  return (e.find((o) => o.key === d) ?? e.find((o) => o.key === `X_${d}` || `X_${o.key}` === d))?.key;
}

/** The data the main plot shows by default: the dataset info's default embedding, else a 2D UMAP, else any UMAP, else
 *  PCA, else another embedding, else metadata. */
export function autoDataKey(s: DatasetSummary | null): string {
  const e = embeddings(s);
  const pick =
    e.find((o) => o.key === defaultEmbedding(s)) ??
    e.find((o) => /^X_(2D)?umap$/i.test(o.key)) ??
    e.find((o) => /umap/i.test(o.key)) ??
    e.find((o) => o.key === 'X_pca') ??
    e[0];
  return pick?.key ?? 'metadata';
}

/** Default axes of a data key: the first two components; for metadata total_counts × n_genes_by_counts (or the first
 *  numeric columns). Empty strings when there is nothing to plot. */
export function defaultAxes(s: DatasetSummary | null, dataKey: string): [string, string] {
  if (dataKey !== 'metadata') return [axisKey(dataKey, 0), axisKey(dataKey, 1)];
  const num = numericColumns(s);
  const x = num.includes('total_counts') ? 'total_counts' : (num[0] ?? '');
  const y = ['n_genes_by_counts', 'n_genes'].find((c) => num.includes(c) && c !== x) ?? num.find((c) => c !== x) ?? '';
  return [x, y];
}

/** Defaults: the notebook's (marker size ×1, opacity 1, hover on, emphasize on). */
export function freshControls(dataKey = 'metadata', axes: [string, string] = ['', '']): PlotControls {
  return {
    data_key: dataKey,
    n_dimensions: '2D',
    selected_axes_1: axes[0],
    selected_axes_2: axes[1],
    selected_axes_3: '',
    scale_1: 'linear',
    scale_2: 'linear',
    log_axes_3: false,
    dist: null,
    color: null,
    gene: null,
    marker_size: 1,
    marker_opacity: 1,
    aspect_equal: false,
    enable_hover_info: true,
    emphasize_values: true,
    colorscale: null,
    scale_color: 'linear',
    labels_on_plot: false,
    high_on_top: true,
  };
}

/** Controls kept from before the scales (a stored dataset record): log_axes_1 / log_axes_2 as Log, else Linear; the
 *  color Linear; the 1D plot as it showed (distWithScale); from before the Plot tab's labels: labels off, high values
 *  on top. */
export function withScales(c: PlotControls): PlotControls {
  const o = c as PlotControls & { log_axes_1?: unknown; log_axes_2?: unknown };
  const meta = c.data_key === 'metadata';
  return {
    ...c,
    labels_on_plot: o.labels_on_plot === true,
    high_on_top: o.high_on_top !== false,
    dist: c.dist ? distWithScale(c.dist) : c.dist,
    scale_1: meta ? scaleOf(c.scale_1, o.log_axes_1 ? 'log' : 'linear') : 'linear',
    scale_2: meta ? scaleOf(c.scale_2, o.log_axes_2 ? 'log' : 'linear') : 'linear',
    scale_color: scaleOf(c.scale_color),
  };
}

/** The controls an expression tab draws with: metadata, x the column, y named after the gene, colored by it. */
export function exprControls(e: ExprSpec): PlotControls {
  return { ...freshControls('metadata', [e.x, e.gene]), scale_2: 'linear', gene: { gene: e.gene, layer: e.layer, colorscale: e.colorscale } };
}

/** The color of a controls set. */
export const colorOf = (c: PlotControls): ColorBy | null => (c.gene ? { gene: c.gene.gene } : c.color ? { column: c.color } : null);

/** "UMAP", or "x × y" for metadata (Plot.dc.html, LayoutB plotTitle). */
export function plotTitle(c: PlotControls): string {
  if (c.data_key !== 'metadata') return basisName(c.data_key);
  const a = [c.selected_axes_1, c.selected_axes_2].filter(Boolean);
  return a.length ? a.join(' × ') : 'Metadata';
}

/** A plot named by what it shows in 1D and 3D (LayoutB mainTabLabel): "total_counts · histogram", "PC1 by leiden",
 *  "PCA · 3D"; null in 2D. */
export function dimsTitle(c: PlotControls, s: DatasetSummary | null = dataset.summary): string | null {
  const d = dimsOf(c, s);
  if (d === '3D') return `${basisName(c.data_key)} · 3D`;
  if (d !== '1D') return null;
  const dist = distOf(c, s);
  const v = varName(c.data_key, dist.v, widthOf(s, c.data_key), geneShort) || 'none';
  return dist.group ? `${v} by ${dist.group}` : `${v} · ${dist.hist === 'density' ? 'density' : 'histogram'}`;
}

/** A tab before it has an id (also a resumed session's, restoreTabs). */
export type NewTab = Omit<ColorTab, 'id'> | Omit<VolcanoTab, 'id'> | Omit<DotTab, 'id'> | Omit<ExprTab, 'id'> | Omit<FitPreviewTab, 'id'> | Omit<StartTab, 'id'> | Omit<VarianceTab, 'id'> | Omit<GenesTab, 'id'> | Omit<EnrichmentTab, 'id'> | Omit<ProfileTab, 'id'> | Omit<PeaksTab, 'id'> | Omit<PcaTab, 'id'>;

/** A patch of a Genes tab's settings (display options merged). */
export type GenesPatch = Partial<Omit<GenesSpec, 'o'>> & { o?: Partial<GenesOpts> };

const colorTag = (c: PlotControls) => (c.gene ? `g:${c.gene.gene}` : c.color ? `c:${c.color}` : '-');

const tabKey = (t: NewTab) =>
  t.kind === 'color' && t.view
    ? `view|${t.view.id}`
    : t.kind === 'color'
    ? `color|${t.controls.data_key}|${t.controls.selected_axes_1}|${t.controls.selected_axes_2}|${colorTag(t.controls)}`
    : t.kind === 'dot'
    ? `dot|${t.key}|${t.identity ?? ''}`
    : t.kind === 'expr'
    ? `expr|${t.expr.gene}|${t.expr.x}|${t.expr.layer ?? ''}`
    : t.kind === 'fitpreview'
    ? `fitpreview|${t.step}`
    : t.kind === 'start'
    ? `start|${t.step}`
    : t.kind === 'variance'
    ? 'variance'
    : t.kind === 'pca'
    ? 'pca'
    : t.kind === 'genes'
    ? genesKey(t)
    : t.kind === 'enrichment'
    ? `enrichment|${t.key}`
    : t.kind === 'profile' || t.kind === 'peaks'
    ? `${t.kind}|${t.key}`
    : `volcano|${t.key}|${t.group}|${t.identity ?? ''}`;

/** A cell plot's controls and how they followed the dataset, to put it back (plotPresets' Undo). */
export interface PlotSnapshot {
  id: string;
  controls: PlotControls;
  followData: boolean;
  followColor: boolean;
  handEdited: boolean;
  highlight: number[];
}

class Plots {
  tabs = $state<PlotTab[]>([]);
  /** MAIN or a tab id */
  current = $state<string>(MAIN);
  /** The main plot's controls as the user set them; `followData` / `followColor`: data and axes, or the color, still
   *  follow the dataset (see `mainControls`). */
  main = $state<PlotControls>(freshControls());
  followData = $state(true);
  followColor = $state(true);
  /** The user changed the main plot's data or color by hand (the plot controls, a click on a gene or a value): the
   *  workflow's plot defaults stop applying after steps, for the rest of the session on this dataset. Unlike
   *  `followData` / `followColor` (a step's own switch clears those too), only a hand edit sets it. */
  handEdited = $state(false);
  /** categories highlighted on the main plot */
  mainHighlight = $state<number[]>([]);
  /** The Plot tab's sides as each cell plot last left them (plotTab.ts), by MAIN or tab id; for the session only. */
  sides = $state<Record<string, SideMemory>>({});
  /** The Plot tab's "More options" open (collapsed to start; kept while the inspector switches tabs). */
  moreOpen = $state(false);
  /** The period of a periodic time column, from its record (DatasetSummary.times; null: not periodic). */
  periodOf: (column: string) => number | null = (column) => periodOfRecord(dataset.summary?.times, column);
  private seq = 0;

  /** The main plot's controls resolved against the open data: data and axes that exist, the default color. */
  get mainControls(): PlotControls {
    const s = dataset.summary;
    const m = this.main;
    let c = m;
    const have = m.data_key === 'metadata' ? true : embeddings(s).some((o) => o.key === m.data_key);
    if (this.followData || !have) {
      const key = autoDataKey(s);
      if (key !== m.data_key || this.followData) {
        const axes = defaultAxes(s, key);
        c = { ...m, data_key: key, selected_axes_1: axes[0], selected_axes_2: axes[1], scale_1: 'linear', scale_2: 'linear' };
        if (key !== m.data_key) c = onBasis(c, m.n_dimensions, this.sides[MAIN]?.dims, s);
      }
    }
    if (this.followColor && !c.gene) {
      const leiden = s?.obs.find((o) => o.name === 'leiden') ? 'leiden' : null;
      if (c.color !== leiden) c = { ...c, color: leiden };
    }
    return fix3D(c, s);
  }

  /** The controls of the cell plot in view (the main plot or a colored tab); null for a result figure. */
  get shownControls(): PlotControls | null {
    const cur = this.active;
    if (cur && cur.kind !== 'color') return null;
    return cur?.kind === 'color' ? cur.controls : this.mainControls;
  }

  /** What the main plot is colored by. */
  get colorBy(): ColorBy | null {
    return colorOf(this.mainControls);
  }

  /** The embedding the main plot shows ('metadata' for obs columns). */
  get basis(): string {
    return this.mainControls.data_key;
  }

  /** The tab's tooltip: its name, with the pinned view it is bound to when the name doesn't say ("CD3E · by leiden · View 3"). */
  tip(t: PlotTab): string {
    if (t.kind === 'enrichment') return t.name;
    const l = this.label(t);
    return t.kind === 'genes' && t.view && t.view.name !== l ? `${l} · ${t.view.name}` : l;
  }

  /** Name of the main tab: what it shows. */
  get mainLabel(): string {
    const c = this.mainControls;
    return dimsTitle(c) ?? plotTitle(c);
  }

  /** A Genes tab keeps its descriptive name ("CD3E · by leiden") while its view has the default name "View 3": the
   *  binding shows in the tooltip (`tip`). A view named by hand names the tab. */
  label(t: PlotTab): string {
    if (t.kind === 'color' && t.view) return t.view.name;
    if (t.kind === 'genes' && t.view && !/^View \d+$/.test(t.view.name)) return t.view.name;
    if (t.kind === 'color') {
      const c = colorOf(t.controls);
      const d = dimsOf(t.controls);
      if (d === '1D') return dimsTitle(t.controls)!;
      return `${d === '3D' ? dimsTitle(t.controls) : plotTitle(t.controls)} · ${c ? (c.gene ? geneShort(c.gene) : c.column) : 'none'}`;
    }
    if (t.kind === 'dot') return `Dot plot · ${t.groupby}${t.identity !== null ? ` · ${t.identity}` : ''}`;
    if (t.kind === 'expr') return `${geneShort(t.expr.gene)} vs ${t.expr.x}`;
    if (t.kind === 'fitpreview') return 'Pseudotime · fit preview';
    if (t.kind === 'start') return 'Pseudotime · start';
    if (t.kind === 'variance') return 'PCA · variance ratio';
    if (t.kind === 'pca') return PCA_TEXT.tab;
    if (t.kind === 'genes') return genesName(t, xKind(dataset.summary, t.x), geneShort);
    if (t.kind === 'enrichment') return t.short ? `${t.short.lead}${t.short.name}${t.short.tail}` : t.name;
    if (t.kind === 'peaks') return PE_TEXT.peaks;
    if (t.kind === 'profile') {
      const gene = this.profileGene(t.key);
      return gene ? `${PE_TEXT.profile} · ${geneShort(gene)}` : PE_TEXT.profile;
    }
    return `Volcano · ${groupLabel(t.group)}${t.identity !== null ? ` · ${t.identity}` : ''}`;
  }

  get active(): PlotTab | null {
    return this.tabs.find((t) => t.id === this.current) ?? null;
  }

  focus(id: string) {
    if (id === MAIN || this.tabs.some((t) => t.id === id)) this.current = id;
  }

  /** Open a tab, or focus the open one with the same identity. `background`: add it without switching. Returns its id. */
  private open(t: NewTab, background: boolean): string {
    const k = tabKey(t);
    const hit = this.tabs.find((x) => tabKey(x) === k);
    if (hit) {
      if (!background) this.current = hit.id;
      return hit.id;
    }
    const id = `p${++this.seq}`;
    this.tabs = [...this.tabs, { ...t, id }];
    if (!background) this.current = id;
    return id;
  }

  /** What the plot in view is colored by: the current colored tab's color, else the main plot's (tables mark it). */
  get shownColor(): ColorBy | null {
    const cur = this.active;
    return cur?.kind === 'color' ? colorOf(cur.controls) : this.colorBy;
  }

  /** `c` colored by `color`: a gene replaces the color column (kept for when the gene is cleared) and keeps the layer
   *  and color scale chosen; a column clears the gene. */
  private recolor(c: PlotControls, color: ColorBy): PlotControls {
    if (color.gene !== undefined) return { ...c, gene: { gene: color.gene, layer: c.gene?.layer ?? null, colorscale: c.gene?.colorscale ?? null } };
    return { ...c, color: color.column, gene: null };
  }

  /** The click rule for genes and obs columns, from any table or figure: a cell plot in view (the main plot or a
   *  colored tab) takes the color; from a result figure (volcano) the main plot takes it and comes into view. With
   *  `newTab` (Cmd/Ctrl+click) a background tab instead ("UMAP · CD3E", "UMAP · leiden"). */
  private pick(color: ColorBy, newTab: boolean, inPlace = true): PlotTab | null {
    // a gene with Cmd/Ctrl: a Genes tab in the background (HANDOFF "Genes plot tab", Opening)
    if (newTab && color.gene !== undefined) {
      const id = this.openGenes({ gene: color.gene }, true);
      return this.tabs.find((t) => t.id === id) ?? null;
    }
    if (newTab) {
      const id = this.open({ kind: 'color', controls: this.recolor({ ...this.mainControls }, color), highlight: [] }, true);
      return this.tabs.find((t) => t.id === id) ?? null;
    }
    const cur = this.active;
    // a plain click on a gene while a Genes tab is current: the tab shows that gene
    if (cur?.kind === 'genes' && color.gene !== undefined && inPlace) {
      this.genesSet(cur.id, { gene: color.gene });
      return null;
    }
    if (cur?.kind === 'color') {
      const next = { ...cur, controls: this.recolor(cur.controls, color) };
      const same = this.tabs.find((t) => t.id !== cur.id && tabKey(t) === tabKey(next));
      if (same) this.current = same.id; // already open: show that one
      else {
        cur.controls = next.controls;
        cur.highlight = [];
      }
      return null;
    }
    this.setMain(this.recolor(this.mainControls, color));
    this.current = MAIN;
    return null;
  }

  /** Click on a gene (see pick). `inPlace` false (from History & tables): a Genes tab in view doesn't take it. */
  pickGene(gene: string, newTab = false, inPlace = true): PlotTab | null {
    return this.pick({ gene }, newTab, inPlace);
  }

  /** Click on an obs column (see pick). */
  pickColumn(column: string, newTab = false): PlotTab | null {
    return this.pick({ column }, newTab);
  }

  /** the gene a result's Profile draws (results.svelte sets it) */
  profileGene: (key: string) => string | null = () => null;

  /** Expand Periodic genes' figure into its own tab and show it. */
  openPeriodic(kind: 'profile' | 'peaks', key: string) {
    this.open(kind === 'profile' ? { kind, key } : { kind, key }, false);
  }

  /** Expand a result figure into its own tab and show it. */
  openVolcano(key: string, group: string, identity: string | null) {
    this.open({ kind: 'volcano', key, group, identity, gene: null }, false);
  }

  /** The Gene Expression step's "Open in Genes tab" (its values): a Genes tab for the gene, layer and X (the step's
   *  horizontal axis, else the default X), shown. A plot action: no job, no History entry, the cell plot keeps its
   *  color (HANDOFF "Genes plot tab"). */
  showGeneStep(params: Record<string, unknown>) {
    // sclab offers genes annotated ("CD3E - name"), as its dashboard
    const gene = String(params.gene_input ?? '').split(' ')[0];
    if (!gene) return;
    const layer = typeof params.layer === 'string' && params.layer ? params.layer : null;
    const x = typeof params.time_key === 'string' && params.time_key ? params.time_key : undefined;
    this.openGenes({ gene, layer, x }, false);
  }

  // ---------------------------------------------------------------- Genes tabs

  /** A new Genes tab's settings: X by default leiden (else the first category), the default layer, all cells, the
   *  default display options. */
  genesTab(spec: Partial<Omit<GenesSpec, 'o'>> & { o?: Partial<GenesOpts> }): Omit<GenesTab, 'id'> {
    const x = spec.x ?? this.defaultCat();
    const k = xKind(dataset.summary, x);
    const split = spec.split && k === 'cat' && spec.split !== x ? spec.split : '';
    const fit = k === 'num' ? this.fitFor(x) : {};
    return { kind: 'genes', gene: spec.gene ?? '', layer: spec.layer ?? null, x, split, cells: spec.cells ?? 'all', o: { ...OPTS_DEF, ...fit, ...(spec.o ?? {}) }, load: 0, fitHand: false };
  }

  /** X for a new violin (an empty Gene plot tab, a new shortcut): the cell plot's color column when it is a category,
   *  else the first category ('' without one). */
  defaultCat(): string {
    const cats = catColumns(dataset.summary);
    const c = (this.shownControls ?? this.mainControls).color ?? '';
    return cats.includes(c) ? c : (cats[0] ?? '');
  }

  /** The fit a trend along `x` starts with (genes.ts trendFit). */
  fitFor(x: string) {
    return trendFit(x, this.periodOf(x), logByDefault);
  }

  /** Open a Genes tab, or focus the open one with the same gene, X, Split by and layer; `background`: Cmd/Ctrl+click.
   *  Returns its id. */
  openGenes(spec: Partial<Omit<GenesSpec, 'o'>> & { o?: Partial<GenesOpts> }, background = false): string {
    return this.open(this.genesTab(spec), background);
  }

  /** The strip's + → Gene plot: the main plot's gene with X to choose, else an empty tab ("Choose a gene"). */
  addGenePlot(): string {
    const g = this.mainControls.gene;
    if (g) return this.openGenes({ gene: g.gene, layer: g.layer, x: '' }, false);
    const id = `p${++this.seq}`;
    this.tabs = [...this.tabs, { ...this.genesTab({}), id }];
    this.current = id;
    return id;
  }

  /** Change a Genes tab's settings. A data change (gene, layer, X, Split by, Cells, bins, fit) counts a load; X that is
   *  not a category drops Split by. */
  genesSet(id: string, patch: GenesPatch) {
    const t = this.tabs.find((x) => x.id === id);
    if (t?.kind !== 'genes') return;
    const { o, ...rest } = patch;
    const before = dataSig(t);
    const newX = rest.x !== undefined && rest.x !== t.x;
    Object.assign(t, rest);
    // another number on X takes its own fit (a spline, a period for a cyclic pseudotime, LOESS for counts), unless Fit
    // was picked by hand on this tab and still works there (LOESS can't wrap around a cyclic X)
    if (newX && xKind(dataset.summary, t.x) === 'num' && !(o && 'fit' in o)) {
      const d = this.fitFor(t.x);
      const keep = t.fitHand && !(t.o.fit === 'loess' && d.period != null);
      t.o = { ...t.o, period: d.period, ...(keep ? {} : { fit: d.fit }) };
    }
    if (o) t.o = { ...t.o, ...o };
    if (o && 'fit' in o) t.fitHand = true;
    if (t.split && (xKind(dataset.summary, t.x) !== 'cat' || t.split === t.x)) t.split = '';
    if (dataSig(t) !== before) t.load++;
  }

  /** "Show on embedding": the main plot colored by the gene (in its layer), in view. */
  genesShowEmb(gene: string, layer: string | null) {
    if (!gene) return;
    const m = this.mainControls;
    this.setMain({ ...m, gene: { gene, layer, colorscale: m.gene?.colorscale ?? null } });
    this.current = MAIN;
  }

  /** The gene the gene search shows: the cell plot's gene color, or a Genes tab's gene; '' on figure tabs. */
  get geneNow(): string {
    const cur = this.active;
    if (!cur) return this.mainControls.gene?.gene ?? '';
    if (cur.kind === 'genes') return cur.gene;
    if (cur.kind === 'color') return cur.controls.gene?.gene ?? '';
    return '';
  }

  /** × in the gene search: a Genes tab shows "Choose a gene"; a cell plot goes back to its color column. */
  clearGeneNow() {
    const cur = this.active;
    if (cur?.kind === 'genes') this.genesSet(cur.id, { gene: '' });
    else if (!cur || cur.kind === 'color') this.clearGene();
  }

  /** A shortcut's body (HANDOFF "Shortcuts", "On a Genes tab"). On a Genes tab: the shortcut already shown does nothing;
   *  another open Genes tab with the same gene, X, Split by and layer is focused (it takes the shortcut's marks); else
   *  the tab changes in place (X, Split by, marks; a trend clears Split by). Elsewhere, or with `newTab` (Cmd/Ctrl):
   *  a Genes tab in the foreground (on a Genes tab with its layer), or the open one with that identity, focused, taking
   *  the marks. Returns the tab shown. */
  goShortcut(sc: Shortcut, gene: string, newTab: boolean, matches: (t: GenesTab) => boolean): string | null {
    if (!gene) return null;
    const { x, split, mark } = scTarget(sc);
    const cur = this.active;
    const onG = cur?.kind === 'genes' ? cur : null;
    const takeMarks = (t: GenesTab) => {
      if (mark && t.o.mark !== mark) t.o = { ...t.o, mark };
    };
    if (onG && !newTab) {
      if (matches(onG)) return onG.id;
      const other = this.tabs.find((t): t is GenesTab => t.kind === 'genes' && t.id !== onG.id && t.gene === gene && t.x === x && t.split === split && t.layer === onG.layer);
      if (other) {
        takeMarks(other);
        this.current = other.id;
        return other.id;
      }
      this.genesSet(onG.id, mark ? { x, split, o: { mark } } : { x, split: '' });
      return onG.id;
    }
    // the layer: a Genes tab's, else the cell plot's gene layer
    const layer = onG ? onG.layer : (this.shownControls?.gene?.layer ?? null);
    const id = this.openGenes({ gene, x, split, layer, o: mark ? { mark } : {} }, false);
    const t = this.tabs.find((u) => u.id === id);
    if (t?.kind === 'genes') takeMarks(t);
    return id;
  }

  /** The Gene Expression step's plot: with a horizontal axis its own tab ("CD3E vs total_counts", the color scale
   *  follows a new run), else the main plot colored by the gene in its layer (as the plot controls' gene chip). */
  showExpression(e: ExprSpec) {
    if (e.x) {
      const id = this.open({ kind: 'expr', expr: { ...e } }, false);
      const t = this.tabs.find((x) => x.id === id);
      if (t?.kind === 'expr') t.expr.colorscale = e.colorscale;
      return;
    }
    this.setMain({ ...this.mainControls, gene: { gene: e.gene, layer: e.layer, colorscale: e.colorscale } });
    this.current = MAIN;
  }

  /** Expand a result's dot plot into its own tab (grouped by `groupby`, the top 3 genes per contrast) and show it. */
  openDot(key: string, identity: string | null, groupby: string) {
    this.open({ kind: 'dot', key, identity, groupby, genes: 'top3', custom: [], swap: false, scale: false, gene: null }, false);
  }

  /** An Enrichment result's view in its own tab, shown (the open one focused). Use enrichmentView's openEnrichment,
   *  which also sets the view's filters. */
  openEnrichment(key: string, name: string, short: ShortName | null): string {
    const id = this.open({ kind: 'enrichment', key, name, short }, false);
    const t = this.tabs.find((x) => x.id === id);
    if (t?.kind === 'enrichment') Object.assign(t, { name, short });
    return id;
  }

  /** Guided Pseudotime's fit preview of a step item in its own tab, shown. */
  openFitPreview(step: string) {
    this.open({ kind: 'fitpreview', step }, false);
  }

  /** PCA's variance ratio in its own tab, shown (replaces the one open: a PCA run changes it). */
  openVariance(data: VarianceTab['data']) {
    const had = this.tabs.find((t) => t.kind === 'variance');
    if (had) this.close(had.id);
    this.open({ kind: 'variance', data }, false);
  }

  /** The PCA view in its tab, shown (the open one focused). Use pcaView's openPca. */
  openPca() {
    this.open({ kind: 'pca' }, false);
  }

  /** Guided Pseudotime's Start plot of a step item, larger, in its own tab, shown. */
  openStart(step: string) {
    this.open({ kind: 'start', step }, false);
  }

  /** Restore a pinned view: a tab named after it with its controls, or the tab already showing it. Returns its id
   *  and whether it is new. */
  openView(link: ViewLink, controls: PlotControls): { id: string; fresh: boolean } {
    const had = this.tabs.find((t) => t.kind === 'color' && t.view?.id === link.id);
    if (had) {
      this.current = had.id;
      return { id: had.id, fresh: false };
    }
    return { id: this.open({ kind: 'color', controls: { ...controls }, highlight: [], view: { ...link } }, false), fresh: true };
  }

  /** Bind a colored tab to a view (pinned from it, or updated): named after it, unchanged from now. The main plot
   *  follows the data and stays unbound. */
  linkTab(tabId: string, link: ViewLink) {
    const t = this.tabs.find((x) => x.id === tabId);
    if (t?.kind === 'color' || t?.kind === 'genes') t.view = { ...link };
  }

  /** A view was renamed: the tabs showing it follow. */
  renameView(id: string, name: string) {
    for (const t of this.tabs) if ((t.kind === 'color' || t.kind === 'genes') && t.view?.id === id) t.view.name = name;
  }

  /** Restore a pinned Genes view: the tab bound to it, else a new Genes tab with its settings, bound to it. */
  openGenesView(link: ViewLink, spec: Partial<Omit<GenesSpec, 'o'>> & { o?: Partial<GenesOpts> }): string {
    const had = this.tabs.find((t) => t.kind === 'genes' && t.view?.id === link.id);
    if (had) {
      this.current = had.id;
      return had.id;
    }
    const id = `p${++this.seq}`;
    // the view's fit is its own (as picked by hand): another X keeps it while it is valid
    this.tabs = [...this.tabs, { ...this.genesTab(spec), id, fitHand: true, view: { ...link } }];
    this.current = id;
    return id;
  }

  /** A click on a result figure tab's gene: the tab marks it, then it behaves like a table click. */
  pickGeneFromTab(id: string, gene: string, newTab = false) {
    const t = this.tabs.find((x) => x.id === id);
    if (t && (t.kind === 'volcano' || t.kind === 'dot')) t.gene = gene;
    this.pickGene(gene, newTab);
  }

  /** Set the main plot's controls (from the plot controls or a click): data and color stop following the dataset
   *  when they change. */
  private setMain(next: PlotControls) {
    const cur = this.mainControls;
    if (next.data_key !== cur.data_key || next.selected_axes_1 !== cur.selected_axes_1 || next.selected_axes_2 !== cur.selected_axes_2) {
      this.followData = false;
      this.handEdited = true;
    }
    if (next.color !== cur.color || next.gene?.gene !== cur.gene?.gene) {
      this.followColor = false;
      this.handEdited = true;
    }
    if (legendKey(next) !== legendKey(cur)) this.mainHighlight = [];
    this.main = next;
  }

  /** After a step finished: the main plot follows what the step wrote (stepPlot.ts). An embedding it wrote, new or
   *  re-run in place (PCA, UMAP, integration), is shown, as the notebook dashboard does, even if the user had picked
   *  other data; Cluster and Doublet Detection color the plot by their output. `before`: the plottable embedding keys
   *  before the run; `step`: the step's name; `params`: the run's recorded params (UMAP's n_components, the flavor).
   *  `spec`: the workflow's `[plot]` and the plot the run asked for (`requested`: StepResult.plot, sclab dev75: the
   *  step's own requests, then its slot's `plot`; workflowPlot.ts): the requested one overrides the rule above, and
   *  its other controls apply too (axes, violins, markers: requestedControls); the workflow's applies only where the
   *  step made its value usable (the embedding or column is new: `columnsBefore` are the obs columns before the run);
   *  both stop once the user changed the main plot's data or color by hand (`handEdited`), the rule never does, nor
   *  does the plot an action asked for (`action`: a button pressed for that plot, e.g. a plugin's violins). A step
   *  with none of these leaves the plot as it is. */
  showStepPlot(
    before: string[],
    step: string,
    params: Record<string, unknown> | null | undefined,
    spec: { workflow?: PlotSpec; requested?: PlotSpec; columnsBefore?: string[]; action?: boolean } = {},
  ) {
    const s = dataset.summary;
    const now = embeddings(s).map((o) => o.key);
    const columns = colorColumns(s);
    const handEdited = this.handEdited && !spec.action;
    const workflow = spec.action ? null : spec.workflow;
    const { data, color } = stepPlot({ step, params, before, now, columnsBefore: spec.columnsBefore ?? columns, columns, workflow, requested: spec.requested, handEdited });
    if (data && (data.from !== 'workflow' || this.mainControls.data_key !== data.value)) this.showEmbedding(data.value);
    if (!handEdited) this.showRequested(spec.requested);
    const cur = this.mainControls;
    if (color && (color.from !== 'workflow' || cur.color !== color.value || cur.gene)) this.showColumn(color.value);
  }

  /** The controls a run asked for beyond data and color (requestedControls), on the main plot, in view. */
  private showRequested(spec: PlotSpec) {
    const cur = this.mainControls;
    const r = this.requested(cur, spec);
    if (!r) return;
    const next = this.withRequested(cur, r);
    this.focus(MAIN);
    if (r.axes || r.violin) this.followData = false; // hold what the run asked for
    if (legendKey(next) !== legendKey(cur)) this.mainHighlight = [];
    this.main = next;
  }

  private requested(cur: PlotControls, spec: PlotSpec) {
    const s = dataset.summary;
    const width = widthOf(s, cur.data_key);
    return requestedControls(spec, { dataKey: cur.data_key, numeric: numericColumns(s), groups: groupColumns(s), axisOk: (a) => axisIndex(cur.data_key, a, width) >= 0 });
  }

  /** `cur` with the requested controls `r` (requestedControls) applied. */
  private withRequested(cur: PlotControls, r: NonNullable<ReturnType<typeof requestedControls>>): PlotControls {
    const s = dataset.summary;
    let next: PlotControls = { ...cur };
    for (const k of ['marker_size', 'marker_opacity', 'emphasize_values', 'aspect_equal', 'enable_hover_info'] as const) if (r[k] !== undefined) (next as unknown as Record<string, unknown>)[k] = r[k];
    if (r.axes) {
      const [a1, a2, a3] = r.axes;
      next = { ...next, n_dimensions: a3 ? '3D' : '2D', selected_axes_1: a1, selected_axes_2: a2, selected_axes_3: a3 ?? '', scale_1: r.scales?.[0] ?? 'linear', scale_2: r.scales?.[1] ?? 'linear' };
      next = fix3D(next, s);
    } else if (r.violin) {
      const d = distOf(next, s);
      next = { ...next, n_dimensions: '1D', dist: { ...d, v: r.violin.v, group: r.violin.group, gkind: 'violin', scale: d.v === r.violin.v ? d.scale : null } };
    } else if (r.dims) next = withDims(next, r.dims, s);
    return next;
  }

  /** `base` with a plot spec applied (a plot preset's `plot`, sclab dev76; as a run's: workflowPlot.ts): its data and
   *  color where the open data has them, then its other controls (axes, violins, markers). Changes nothing. */
  controlsWith(base: PlotControls, spec: PlotSpec): PlotControls {
    const s = dataset.summary;
    const { data, color } = openPlot(spec, embeddings(s).map((o) => o.key), colorColumns(s));
    let next: PlotControls = { ...base };
    if (data && next.data_key !== data) {
      const axes = defaultAxes(s, data);
      next = { ...next, data_key: data, selected_axes_1: axes[0], selected_axes_2: axes[1], selected_axes_3: '', scale_1: 'linear', scale_2: 'linear' };
      next = onBasis(next, dimsOf(base, s), this.shownSides.dims, s);
    }
    if (color) next = { ...next, color, gene: null };
    const r = this.requested(next, spec);
    return fix3D(r ? this.withRequested(next, r) : next, s);
  }

  /** The cell plot in view: MAIN or a colored tab's id; null for a result figure. */
  get shownId(): string | null {
    const cur = this.active;
    return cur ? (cur.kind === 'color' ? cur.id : null) : MAIN;
  }

  /** What `restoreShown` needs to put the cell plot `id` back as it is now (a preset's Undo). */
  snapshot(id: string): PlotSnapshot | null {
    if (id === MAIN) return { id, controls: { ...this.main }, followData: this.followData, followColor: this.followColor, handEdited: this.handEdited, highlight: [...this.mainHighlight] };
    const t = this.tabs.find((x) => x.id === id);
    return t?.kind === 'color' ? { id, controls: { ...t.controls }, followData: false, followColor: false, handEdited: this.handEdited, highlight: [...t.highlight] } : null;
  }

  /** Put a cell plot back as `snap` took it (a preset's Undo); false when its tab is gone. */
  restoreShown(snap: PlotSnapshot): boolean {
    if (snap.id === MAIN) {
      this.main = snap.controls;
      this.followData = snap.followData;
      this.followColor = snap.followColor;
      this.handEdited = snap.handEdited;
      this.mainHighlight = snap.highlight;
      return true;
    }
    const t = this.tabs.find((x) => x.id === snap.id);
    if (t?.kind !== 'color') return false;
    t.controls = snap.controls;
    t.highlight = snap.highlight;
    return true;
  }

  /** Replace the controls of the cell plot in view (a preset): the main plot holds them (no longer following the
   *  dataset), a colored tab takes them. False for a result figure. */
  setShown(next: PlotControls): boolean {
    const cur = this.active;
    if (cur && cur.kind !== 'color') return false;
    if (cur?.kind === 'color') {
      if (legendKey(next) !== legendKey(cur.controls)) cur.highlight = [];
      cur.controls = next;
      return true;
    }
    this.followData = false;
    this.followColor = false;
    this.handEdited = true;
    if (legendKey(next) !== legendKey(this.main)) this.mainHighlight = [];
    this.main = next;
    return true;
  }

  /** A linked view (viewLinks): always a new tab, in view, even when an open tab shows the same (no tab changes).
   *  Returns its id. */
  openLinked(t: Omit<ColorTab, 'id'> | Omit<GenesTab, 'id'>): string {
    const id = `p${++this.seq}`;
    this.tabs = [...this.tabs, { ...t, id } as PlotTab];
    this.current = id;
    return id;
  }

  /** A resumed session's plot tabs (state/sessions.svelte.ts), after the ones open, each with a new id; `current`: the
   *  position of the tab in view among them ('main': the main plot). `replace`: the tabs an earlier restore of the same
   *  UI made (applied again after a Replay or Discard), taken out and these put in their place. A tab already open, or
   *  twice in `tabs`, is not opened again (as `open`). Returns the ids of the tabs made. */
  restoreTabs(tabs: NewTab[], current: number | 'main', replace: string[] = []): string[] {
    const first = this.tabs.findIndex((t) => replace.includes(t.id));
    const keep = this.tabs.filter((t) => !replace.includes(t.id));
    const at = first < 0 ? keep.length : this.tabs.slice(0, first).filter((t) => !replace.includes(t.id)).length;
    const made: PlotTab[] = [];
    let shown: string | null = null;
    tabs.forEach((t, i) => {
      const k = tabKey(t);
      const hit = keep.find((x) => tabKey(x) === k) ?? made.find((x) => tabKey(x) === k);
      const tab = hit ?? ({ ...t, id: `p${++this.seq}` } as PlotTab);
      if (!hit) made.push(tab);
      if (current === i) shown = tab.id;
    });
    this.tabs = [...keep.slice(0, at), ...made, ...keep.slice(at)];
    if (shown) this.current = shown;
    else if (replace.includes(this.current)) this.current = MAIN;
    return made.map((t) => t.id);
  }

  /** A colored tab with `controls`, in view (a preset opened with Cmd/Ctrl, as the gene shortcuts open theirs). */
  openControls(controls: PlotControls): string {
    return this.open({ kind: 'color', controls, highlight: [] }, false);
  }

  /** The workflow's `[plot]` as far as the open data has its values: at dataset open, and on a workflow switch
   *  (`switched`: the hand edit that stopped the defaults is forgotten, the new workflow starts afresh). */
  applyWorkflowPlot(spec: PlotSpec, switched = false) {
    if (switched) this.handEdited = false;
    const s = dataset.summary;
    if (!s) return;
    const { data, color } = openPlot(spec, embeddings(s).map((o) => o.key), colorColumns(s));
    if (data && this.mainControls.data_key !== data) this.showEmbedding(data);
    const cur = this.mainControls;
    if (color && (cur.color !== color || cur.gene)) this.showColumn(color);
  }

  /** A link's first plot (`?open=…&basis=X_umap&color=cell_type`, state/urlArgs): the main plot on that embedding (of 2
   *  or more components; the same name with or without the `X_` prefix) and colored by that column, each as far as the
   *  data has it (the default kept for the other). Returns the names the data lacks. */
  applyLinkPlot(basis: string | null, color: string | null): string[] {
    const s = dataset.summary;
    if (!s) return [];
    const missing: string[] = [];
    if (basis) {
      const e = embeddings(s);
      const key = (e.find((o) => o.key === basis) ?? e.find((o) => o.key === `X_${basis}` || `X_${o.key}` === basis))?.key;
      if (key) {
        this.showEmbedding(key);
        this.followData = false; // the link's pick holds
      } else missing.push(basis);
    }
    if (color) {
      if (colorColumns(s).includes(color)) {
        this.showColumn(color);
        this.followColor = false;
      } else missing.push(color);
    }
    return missing;
  }

  /** The main plot on embedding `key`, in view. */
  private showEmbedding(key: string) {
    const s = dataset.summary;
    this.focus(MAIN);
    const cur = this.mainControls;
    // shown and held: nothing to do (shown only because followed, `main` may hold other data: hold this one now)
    if (cur.data_key === key && this.main.data_key === key) return;
    const axes = defaultAxes(s, key);
    // the dataset's own pick (UMAP over PCA): follow the data again, else hold the new embedding
    this.followData = key === autoDataKey(s);
    const next: PlotControls = { ...cur, data_key: key, selected_axes_1: axes[0], selected_axes_2: axes[1], scale_1: 'linear', scale_2: 'linear' };
    this.main = onBasis(next, cur.n_dimensions, this.sides[MAIN]?.dims, s);
  }

  /** The main plot colored by obs column `col` (a gene color gives way), in view. */
  private showColumn(col: string) {
    this.focus(MAIN);
    const cur = this.mainControls;
    if (cur.color === col && !cur.gene && this.main.color === col) return;
    this.mainHighlight = [];
    this.followColor = col === 'leiden'; // the dataset's own pick: follow it again
    this.main = { ...cur, color: col, gene: null };
  }

  /** Change the controls of the cell plot in view (the plot controls). Changing the data resets the axes and opens it
   *  in its dimensions (onBasis; a patch with `n_dimensions` keeps what it says); a new axis starts Linear. */
  update(patch: Partial<PlotControls>) {
    const base = this.shownBase();
    if (!base) return;
    const s = dataset.summary;
    let next: PlotControls = { ...base, ...patch };
    if (patch.data_key !== undefined && patch.data_key !== base.data_key) {
      const axes = defaultAxes(s, patch.data_key);
      next = { ...next, selected_axes_1: axes[0], selected_axes_2: axes[1], selected_axes_3: '' };
      if (patch.n_dimensions === undefined) next = onBasis(next, dimsOf(base, s), this.shownSides.dims, s);
    }
    if (next.data_key === 'metadata') {
      // a new axis starts Linear, unless the same patch sets its scale
      if ((next.selected_axes_1 !== base.selected_axes_1 || next.data_key !== base.data_key) && patch.scale_1 === undefined) next.scale_1 = 'linear';
      if ((next.selected_axes_2 !== base.selected_axes_2 || next.data_key !== base.data_key) && patch.scale_2 === undefined) next.scale_2 = 'linear';
    } else {
      next.scale_1 = next.scale_2 = 'linear';
    }
    this.commit(next);
  }

  /** The controls the plot controls edit: the colored tab in view, else the main plot's; null for a result figure. */
  private shownBase(): PlotControls | null {
    const cur = this.active;
    return cur?.kind === 'color' ? cur.controls : cur ? null : this.mainControls;
  }

  private commit(next: PlotControls) {
    const cur = this.active;
    if (cur?.kind === 'color') {
      if (legendKey(next) !== legendKey(cur.controls)) cur.highlight = [];
      cur.controls = next;
    } else if (!cur) this.setMain(next);
  }

  /** The Plot tab's memory of the cell plot in view ({} for none or a result figure). */
  get shownSides(): SideMemory {
    const id = this.shownId;
    return (id && this.sides[id]) || {};
  }

  /** The Plot tab switched a side (plotTab.ts withAxesSide, withColorSide): its memory, then the controls it shows
   *  (unchanged controls: only the memory). */
  setSides(mem: SideMemory, next: PlotControls | null = null) {
    const id = this.shownId;
    const base = this.shownBase();
    if (!id || !base) return;
    this.sides = { ...this.sides, [id]: mem };
    if (next && next !== base) this.commit(next);
  }

  /** The Dimensions switch, as the user picks: `d` on the cell plot in view; 2D or 3D on a basis with 3 components is
   *  kept for that basis (plotTab.ts `dims`). */
  pickDims(d: Dims) {
    const id = this.shownId;
    const base = this.shownBase();
    if (!id || !base) return;
    if (d !== '1D' && d !== dimsOf(base) && has3D(dataset.summary, base.data_key)) {
      const mem = this.shownSides;
      this.sides = { ...this.sides, [id]: { ...mem, dims: { ...mem.dims, [base.data_key]: d } } };
    }
    this.commit(withDims(base, d));
  }

  /** Dimensions of the cell plot in view, set by the app (nothing kept for the basis). */
  setDims(d: Dims) {
    const base = this.shownBase();
    if (base) this.commit(withDims(base, d));
  }

  /** 3D axis `i` (0–2) to component `key`; the axis holding it already takes this axis's component (LayoutB setAx3). */
  setAxis3(i: 0 | 1 | 2, key: string) {
    const base = this.shownBase();
    if (!base) return;
    const ax = [base.selected_axes_1, base.selected_axes_2, base.selected_axes_3];
    const o = ax.indexOf(key);
    if (o >= 0 && o !== i) ax[o] = ax[i];
    ax[i] = key;
    this.commit({ ...base, selected_axes_1: ax[0], selected_axes_2: ax[1], selected_axes_3: ax[2] });
  }

  /** Change the 1D settings of the cell plot in view. */
  setDist(patch: Partial<DistSpec>) {
    const base = this.shownBase();
    if (!base) return;
    const cur = distOf(base);
    // another variable takes its own default scale
    const fresh = patch.v !== undefined && patch.v !== cur.v && patch.scale === undefined ? { scale: null } : {};
    this.commit({ ...base, dist: { ...cur, ...patch, ...fresh } });
  }

  /** Categories highlighted on the cell plot in view. */
  get highlight(): number[] {
    const cur = this.active;
    return cur?.kind === 'color' ? cur.highlight : this.mainHighlight;
  }

  /** Remove the gene: the plot goes back to its color column. */
  clearGene() {
    this.update({ gene: null });
  }

  /** No color: neither a gene nor a column. */
  clearColor() {
    this.update({ color: null, gene: null });
  }

  /** Close a tab; closing the current one moves to its left neighbour (the main plot at the end of the line). */
  close(id: string) {
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    this.tabs = this.tabs.filter((t) => t.id !== id);
    if (this.sides[id]) {
      const { [id]: _gone, ...rest } = this.sides;
      this.sides = rest;
    }
    if (this.current === id) this.current = i > 0 ? this.tabs[i - 1].id : MAIN;
  }

  /** Obs columns were dropped (Columns panel): a plot that was colored by one (`mainColor`, `tabColors` by tab: read
   *  before the drop) is colored by `fallback` instead (null: no color). A gene color stays. */
  columnsGone(gone: string[], fallback: string | null, mainColor: string | null, tabColors: (string | null)[]) {
    if (mainColor && gone.includes(mainColor)) {
      this.followColor = false;
      this.mainHighlight = [];
      this.main = { ...this.mainControls, color: fallback, gene: null };
    }
    this.tabs.forEach((t, i) => {
      const was = tabColors[i];
      if (t.kind !== 'color' || !was || !gone.includes(was)) return;
      t.controls = { ...t.controls, color: fallback };
      t.highlight = [];
    });
  }

  /** Embeddings `gone` were dropped (Columns panel, UMAP's Kept copies): a plot that showed one (the main plot's `main`,
   *  each tab's `tabKeys`, read before the drop) shows the main UMAP instead, else PCA, else the first embedding left,
   *  else the metadata. Returns that one's name when a plot switched, else ''. */
  embeddingsGone(gone: string[], main: string, tabKeys: (string | null)[]): string {
    const s = dataset.summary;
    const left = embeddings(s).map((o) => o.key);
    const to = ['X_2Dumap', 'X_umap', 'X_3Dumap', 'X_pca'].find((k) => left.includes(k)) ?? left[0] ?? 'metadata';
    const onto = (c: PlotControls): PlotControls => {
      const axes = defaultAxes(s, to);
      return onBasis({ ...c, data_key: to, selected_axes_1: axes[0], selected_axes_2: axes[1], selected_axes_3: '', scale_1: 'linear', scale_2: 'linear' }, c.n_dimensions, undefined, s);
    };
    let switched = false;
    if (gone.includes(main)) {
      switched = true;
      this.followData = to === autoDataKey(s);
      this.mainHighlight = [];
      this.main = onto(this.mainControls);
    }
    this.tabs.forEach((t, i) => {
      const was = tabKeys[i];
      if (t.kind !== 'color' || !was || !gone.includes(was)) return;
      switched = true;
      t.controls = onto(t.controls);
      t.highlight = [];
    });
    return switched ? basisName(to) : '';
  }

  /** Close the tabs the predicate rejects (their result or group is gone). */
  keepOnly(keep: (t: PlotTab) => boolean) {
    for (const t of [...this.tabs]) if (!keep(t)) this.close(t.id);
  }

  reset() {
    this.tabs = [];
    this.current = MAIN;
    this.main = freshControls();
    this.followData = true;
    this.followColor = true;
    this.handEdited = false;
    this.mainHighlight = [];
    this.sides = {};
  }
}

export const plots = new Plots();
