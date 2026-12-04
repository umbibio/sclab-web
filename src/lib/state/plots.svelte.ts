// Plot state: the main plot and the plot tabs (HANDOFF "Plot tabs"). The first tab is the main plot and can't be
// closed; its name follows what it shows ("UMAP", "total_counts × n_genes_by_counts"). Expanding a result figure opens
// its own tab ("Volcano · 3 vs rest"), and each tab keeps its own state. Clicking a gene or an obs column colors the
// cell plot in view (the main plot or a colored tab; from a volcano tab, the main plot); Cmd/Ctrl+click opens a new
// tab ("UMAP · CD3E", "UMAP · leiden") in the background.
//
// A cell plot's state is a PlotControls under the control names pinned views store (requirements §4.3 and §4.8; sclab
// PlotterControls.dict), so views round-trip with the notebook. The main plot follows the data (UMAP when there is one,
// else PCA, else metadata; colored by leiden once it exists) until the user picks data or a color there.
import type { DatasetSummary } from '../backend';
import { dataset } from './dataset.svelte';
import { groupLabel } from './resultKinds';

export const MAIN = 'main';

/** What a plot is colored by: a gene, or an obs column. */
export type ColorBy = { gene: string; column?: undefined } | { column: string; gene?: undefined };

/** The color's name: the gene or the column. */
export const colorName = (c: ColorBy) => c.gene ?? c.column;

export type Colorscale = 'Oryel' | 'viridis';
export const COLORSCALES: Colorscale[] = ['viridis', 'Oryel'];

/** Pinned views' `gene`: a gene colors the plot instead of `color`. `layer` null: the default (the log-normalized
 *  unscaled data, else X), resolved when pinned; `colorscale` null: Oryel. */
export interface GeneSpec {
  gene: string;
  layer: string | null;
  colorscale: Colorscale | null;
}

/** A cell plot's controls, named as sclab's pinned views store them. 2D only for now. */
export interface PlotControls {
  /** "metadata" (numeric obs columns as axes) or an obsm key ("X_umap", "X_pca") */
  data_key: string;
  n_dimensions: '2D';
  /** embedding: sclab's column name ("X_UMAP 1", "X_PCA 3"); metadata: an obs column */
  selected_axes_1: string;
  selected_axes_2: string;
  /** log10 axis (values ≤ 0 left out); on by default for count columns */
  log_axes_1: boolean;
  log_axes_2: boolean;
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

/** Guided Pseudotime's Plot signal (pseudotime.signal), for a step item. */
export interface SignalTab {
  id: string;
  kind: 'signal';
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

export type PlotTab = ColorTab | VolcanoTab | DotTab | ExprTab | SignalTab | StartTab | VarianceTab;

/** sclab's color scale name ("Oryel", "Viridis") as the app's; null: the default. */
export const colorscaleOf = (s: unknown): Colorscale | null =>
  typeof s === 'string' && s ? (/^viridis$/i.test(s) ? 'viridis' : 'Oryel') : null;

/** "X_umap" -> "UMAP", "X_2Dumap" -> "UMAP", "X_pca_harmony" -> "PCA harmony", "metadata" or '' -> "Metadata" */
export function basisName(basis: string): string {
  if (!basis || basis === 'metadata') return 'Metadata';
  const b = basis.replace(/^X_?/, '').replace(/^2D(umap|tsne)/i, '$1');
  const [first, ...rest] = b.replace(/^3D(umap|tsne)/i, '$1_3D').split('_');
  return [first.toUpperCase(), ...rest].join(' ');
}

/** Axis title of component `i` (0-based) of an embedding: "PC1", "UMAP 1", "TSNE 2". */
export function componentName(dataKey: string, i: number): string {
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

/** Count columns: drawn on a log axis by default (Plot.dc.html). */
const LOG_COLUMNS = new Set(['total_counts', 'n_genes_by_counts', 'n_genes', 'n_counts']);
export const logByDefault = (column: string) => LOG_COLUMNS.has(column);

/** Embeddings that can be plotted in 2D. */
export function embeddings(s: DatasetSummary | null): { key: string; width: number }[] {
  return (s?.obsm ?? []).filter((o) => o.width >= 2);
}

/** Numeric obs columns (metadata axes). */
export function numericColumns(s: DatasetSummary | null): string[] {
  return (s?.obs ?? []).filter((c) => c.kind === 'numeric').map((c) => c.name);
}

/** Obs columns a plot can be colored by (text columns too: their values become categories). */
export function colorColumns(s: DatasetSummary | null): string[] {
  return (s?.obs ?? []).map((c) => c.name);
}

/** The data the main plot shows by default: a 2D UMAP, else any UMAP, else PCA, else another embedding, else metadata. */
export function autoDataKey(s: DatasetSummary | null): string {
  const e = embeddings(s);
  const pick =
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
    log_axes_1: dataKey === 'metadata' && logByDefault(axes[0]),
    log_axes_2: dataKey === 'metadata' && logByDefault(axes[1]),
    color: null,
    gene: null,
    marker_size: 1,
    marker_opacity: 1,
    aspect_equal: false,
    enable_hover_info: true,
    emphasize_values: true,
    colorscale: null,
  };
}

/** The controls an expression tab draws with: metadata, x the column, y named after the gene, colored by it. */
export function exprControls(e: ExprSpec): PlotControls {
  return { ...freshControls('metadata', [e.x, e.gene]), log_axes_2: false, gene: { gene: e.gene, layer: e.layer, colorscale: e.colorscale } };
}

/** The color of a controls set. */
export const colorOf = (c: PlotControls): ColorBy | null => (c.gene ? { gene: c.gene.gene } : c.color ? { column: c.color } : null);

/** "UMAP", or "x × y" for metadata (Plot.dc.html, LayoutB plotTitle). */
export function plotTitle(c: PlotControls): string {
  if (c.data_key !== 'metadata') return basisName(c.data_key);
  const a = [c.selected_axes_1, c.selected_axes_2].filter(Boolean);
  return a.length ? a.join(' × ') : 'Metadata';
}

type NewTab = Omit<ColorTab, 'id'> | Omit<VolcanoTab, 'id'> | Omit<DotTab, 'id'> | Omit<ExprTab, 'id'> | Omit<SignalTab, 'id'> | Omit<StartTab, 'id'> | Omit<VarianceTab, 'id'>;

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
    : t.kind === 'signal'
    ? `signal|${t.step}`
    : t.kind === 'start'
    ? `start|${t.step}`
    : t.kind === 'variance'
    ? 'variance'
    : `volcano|${t.key}|${t.group}|${t.identity ?? ''}`;

class Plots {
  tabs = $state<PlotTab[]>([]);
  /** MAIN or a tab id */
  current = $state<string>(MAIN);
  /** The main plot's controls as the user set them; `followData` / `followColor`: data and axes, or the color, still
   *  follow the dataset (see `mainControls`). */
  main = $state<PlotControls>(freshControls());
  followData = $state(true);
  followColor = $state(true);
  /** categories highlighted on the main plot */
  mainHighlight = $state<number[]>([]);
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
        c = { ...m, data_key: key, selected_axes_1: axes[0], selected_axes_2: axes[1], log_axes_1: key === 'metadata' && logByDefault(axes[0]), log_axes_2: key === 'metadata' && logByDefault(axes[1]) };
      }
    }
    if (this.followColor && !c.gene) {
      const leiden = s?.obs.find((o) => o.name === 'leiden') ? 'leiden' : null;
      if (c.color !== leiden) c = { ...c, color: leiden };
    }
    return c;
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

  /** Name of the main tab: what it shows. */
  get mainLabel(): string {
    return plotTitle(this.mainControls);
  }

  label(t: PlotTab): string {
    if (t.kind === 'color' && t.view) return t.view.name;
    if (t.kind === 'color') {
      const c = colorOf(t.controls);
      return `${plotTitle(t.controls)} · ${c ? colorName(c) : 'none'}`;
    }
    if (t.kind === 'dot') return `Dot plot · ${t.groupby}${t.identity !== null ? ` · ${t.identity}` : ''}`;
    if (t.kind === 'expr') return `${t.expr.gene} vs ${t.expr.x}`;
    if (t.kind === 'signal') return 'Pseudotime · signal';
    if (t.kind === 'start') return 'Pseudotime · start';
    if (t.kind === 'variance') return 'PCA · variance ratio';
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
  private pick(color: ColorBy, newTab: boolean): PlotTab | null {
    if (newTab) {
      const id = this.open({ kind: 'color', controls: this.recolor({ ...this.mainControls }, color), highlight: [] }, true);
      return this.tabs.find((t) => t.id === id) ?? null;
    }
    const cur = this.active;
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

  /** Click on a gene (see pick). */
  pickGene(gene: string, newTab = false): PlotTab | null {
    return this.pick({ gene }, newTab);
  }

  /** Click on an obs column (see pick). */
  pickColumn(column: string, newTab = false): PlotTab | null {
    return this.pick({ column }, newTab);
  }

  /** Expand a result figure into its own tab and show it. */
  openVolcano(key: string, group: string, identity: string | null) {
    this.open({ kind: 'volcano', key, group, identity, gene: null }, false);
  }

  /** The Gene Expression step's run (its recorded params): its plot (see showExpression). */
  showGeneStep(params: Record<string, unknown>) {
    // sclab offers genes annotated ("CD3E - name"), as its dashboard
    const gene = String(params.gene_input ?? '').split(' ')[0];
    if (!gene) return;
    const layer = typeof params.layer === 'string' && params.layer ? params.layer : null;
    const x = typeof params.time_key === 'string' ? params.time_key : '';
    this.showExpression({ gene, layer, x, colorscale: colorscaleOf(params.colorscale) });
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

  /** Guided Pseudotime's Plot signal of a step item in its own tab, shown. */
  openSignal(step: string) {
    this.open({ kind: 'signal', step }, false);
  }

  /** PCA's variance ratio in its own tab, shown (replaces the one open: a PCA run changes it). */
  openVariance(data: VarianceTab['data']) {
    const had = this.tabs.find((t) => t.kind === 'variance');
    if (had) this.close(had.id);
    this.open({ kind: 'variance', data }, false);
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
    if (t?.kind === 'color') t.view = { ...link };
  }

  /** A view was renamed: the tabs showing it follow. */
  renameView(id: string, name: string) {
    for (const t of this.tabs) if (t.kind === 'color' && t.view?.id === id) t.view.name = name;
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
    if (next.data_key !== cur.data_key || next.selected_axes_1 !== cur.selected_axes_1 || next.selected_axes_2 !== cur.selected_axes_2) this.followData = false;
    if (next.color !== cur.color || next.gene?.gene !== cur.gene?.gene) {
      this.followColor = false;
      this.mainHighlight = [];
    }
    this.main = next;
  }

  /** After a step wrote an embedding (new, or re-run in place): the main plot shows it, as the notebook dashboard
   *  does, even if the user had picked other data. `before`: the embedding keys before the run; `step`: the step's
   *  name (PCA re-run writes X_pca, UMAP X_umap). */
  showStepEmbedding(before: string[], step: string) {
    const s = dataset.summary;
    // embeddings by AnnData's convention (X_pca, X_umap, X_pca_harmony): not a pseudotime's fitted path
    const now = embeddings(s).map((o) => o.key).filter((k) => k.startsWith('X_'));
    const added = now.filter((k) => !before.includes(k));
    const own = now.find((k) => k.toLowerCase() === `x_${step.toLowerCase()}`);
    const key = added.find((k) => /umap/i.test(k)) ?? added[0] ?? own;
    if (!key) return;
    this.focus(MAIN);
    const cur = this.mainControls;
    if (cur.data_key === key) return;
    const axes = defaultAxes(s, key);
    // the dataset's own pick (UMAP over PCA): follow the data again, else hold the new embedding
    this.followData = key === autoDataKey(s);
    this.main = { ...cur, data_key: key, selected_axes_1: axes[0], selected_axes_2: axes[1], log_axes_1: false, log_axes_2: false };
  }

  /** Change the controls of the cell plot in view (the plot controls). Changing the data resets the axes; a new axis
   *  takes its default log scale. */
  update(patch: Partial<PlotControls>) {
    const cur = this.active;
    const base = cur?.kind === 'color' ? cur.controls : cur ? null : this.mainControls;
    if (!base) return;
    const s = dataset.summary;
    let next: PlotControls = { ...base, ...patch };
    if (patch.data_key !== undefined && patch.data_key !== base.data_key) {
      const axes = defaultAxes(s, patch.data_key);
      next = { ...next, selected_axes_1: axes[0], selected_axes_2: axes[1] };
    }
    if (next.data_key === 'metadata') {
      if (next.selected_axes_1 !== base.selected_axes_1 || next.data_key !== base.data_key) next.log_axes_1 = logByDefault(next.selected_axes_1);
      if (next.selected_axes_2 !== base.selected_axes_2 || next.data_key !== base.data_key) next.log_axes_2 = logByDefault(next.selected_axes_2);
    } else {
      next.log_axes_1 = next.log_axes_2 = false;
    }
    if (cur?.kind === 'color') {
      if (colorOf(next)?.gene !== colorOf(cur.controls)?.gene || next.color !== cur.controls.color) cur.highlight = [];
      cur.controls = next;
    } else this.setMain(next);
  }

  /** Categories highlighted on the cell plot in view. */
  get highlight(): number[] {
    const cur = this.active;
    return cur?.kind === 'color' ? cur.highlight : this.mainHighlight;
  }

  /** Legend click: highlight category `k` alone (again: none); `add` (Cmd/Ctrl) toggles it in the highlight. */
  toggleHighlight(k: number, add: boolean) {
    const h = this.highlight;
    const next = add ? (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]) : h.length === 1 && h[0] === k ? [] : [k];
    const cur = this.active;
    if (cur?.kind === 'color') cur.highlight = next;
    else this.mainHighlight = next;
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
    if (this.current === id) this.current = i > 0 ? this.tabs[i - 1].id : MAIN;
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
    this.mainHighlight = [];
  }
}

export const plots = new Plots();
