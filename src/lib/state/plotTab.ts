// The Inspector's Plot tab (docs/contracts/plot-tab.md §3): Axes "Embedding | Metadata", Color "Metadata | Gene", then
// "More options" (Size, Appearance; "More options · 2 set" when anything inside differs from the default). Each side of
// a segmented control remembers its last values, so switching back restores them: the memory is per cell plot (the
// main plot or a colored tab) and lives in the plots store for the session (not saved with views).
import type { DatasetSummary } from '../backend';
import type { AxisScale } from '../plot/scale';
import { moreLabel } from './preprocessPanel';
import { autoDataKey, defaultAxes, embeddings, freshControls, numericColumns, onBasis, resolveDims, type Dims, type GeneSpec, type PlotControls } from './plots.svelte';

export type AxesSide = 'embedding' | 'metadata';
export type ColorSide = 'metadata' | 'gene';

export const PLOT_TAB_TEXT = {
  axes: 'Axes',
  embedding: 'Embedding',
  metadata: 'Metadata',
  color: 'Color',
  gene: 'Gene',
  basis: 'Basis',
  column: 'Column',
  none: 'None',
  highOnTop: 'Draw high values on top',
  more: 'More options',
  size: 'Size',
  appearance: 'Appearance',
  /** the Embedding side without an embedding (invented) */
  noEmbedding: 'No embedding yet',
} as const;

/** "More options", or "More options · 2 set" (the Preprocess panel's words). */
export { moreLabel };

/** An embedding side's axes as last shown. */
export interface EmbAxes {
  data_key: string;
  selected_axes_1: string;
  selected_axes_2: string;
  selected_axes_3: string;
  n_dimensions: Dims;
}

/** The metadata side's columns and their scales as last shown. */
export interface MetaAxes {
  selected_axes_1: string;
  selected_axes_2: string;
  scale_1: AxisScale;
  scale_2: AxisScale;
}

/** The user's 2D or 3D pick by basis (an obsm key): that basis opens so the next time (plots.pickDims). */
export type BasisDims = Partial<Record<string, '2D' | '3D'>>;

/** What each side held when it was left. `dims`: BasisDims. `geneSide`: the Gene side was picked with no gene yet, while the plot shows
 *  this column (another column, from a table click, goes back to Metadata). */
export interface SideMemory {
  emb?: EmbAxes;
  meta?: MetaAxes;
  gene?: { gene: GeneSpec | null; scale_color: AxisScale; high_on_top: boolean };
  column?: { scale_color: AxisScale };
  geneSide?: { color: string | null };
  dims?: BasisDims;
}

export const axesSideOf = (c: PlotControls): AxesSide => (c.data_key === 'metadata' ? 'metadata' : 'embedding');

export const colorSideOf = (c: PlotControls, mem: SideMemory | undefined): ColorSide =>
  c.gene || (mem?.geneSide && mem.geneSide.color === c.color) ? 'gene' : 'metadata';

/** `c` on the other Axes side: Metadata takes its last columns and scales (else total_counts × n_genes_by_counts),
 *  Embedding its last basis, components and 2D or 3D (else the default basis, in its dimensions); 3D shows in 2D on
 *  metadata, and 1D stays 1D. The side left is remembered. Without an embedding, Embedding changes nothing. */
export function withAxesSide(c: PlotControls, side: AxesSide, mem: SideMemory, s: DatasetSummary | null): { controls: PlotControls; mem: SideMemory } {
  if (axesSideOf(c) === side) return { controls: c, mem };
  if (side === 'metadata') {
    const emb: EmbAxes = { data_key: c.data_key, selected_axes_1: c.selected_axes_1, selected_axes_2: c.selected_axes_2, selected_axes_3: c.selected_axes_3, n_dimensions: c.n_dimensions };
    const num = numericColumns(s);
    const m = mem.meta && num.includes(mem.meta.selected_axes_1) && num.includes(mem.meta.selected_axes_2) ? mem.meta : null;
    const [a1, a2] = defaultAxes(s, 'metadata');
    const controls: PlotControls = {
      ...c,
      data_key: 'metadata',
      selected_axes_1: m?.selected_axes_1 ?? a1,
      selected_axes_2: m?.selected_axes_2 ?? a2,
      selected_axes_3: '',
      scale_1: m?.scale_1 ?? 'linear',
      scale_2: m?.scale_2 ?? 'linear',
      n_dimensions: c.n_dimensions === '3D' ? '2D' : c.n_dimensions,
    };
    return { controls, mem: { ...mem, emb } };
  }
  const e = mem.emb && embeddings(s).some((o) => o.key === mem.emb!.data_key) ? mem.emb : null;
  const key = e?.data_key ?? autoDataKey(s);
  if (key === 'metadata') return { controls: c, mem };
  const meta: MetaAxes = { selected_axes_1: c.selected_axes_1, selected_axes_2: c.selected_axes_2, scale_1: c.scale_1, scale_2: c.scale_2 };
  const [a1, a2] = e ? [e.selected_axes_1, e.selected_axes_2] : defaultAxes(s, key);
  const next: PlotControls = {
    ...c,
    data_key: key,
    selected_axes_1: a1,
    selected_axes_2: a2,
    selected_axes_3: e?.selected_axes_3 ?? '',
    scale_1: 'linear',
    scale_2: 'linear',
  };
  const last = e && e.n_dimensions !== '1D' ? e.n_dimensions : null;
  const controls = resolveDims(c.n_dimensions === '1D' ? next : last ? { ...next, n_dimensions: last } : onBasis(next, c.n_dimensions, mem.dims, s), s);
  return { controls, mem: { ...mem, meta } };
}

/** `c` on the other Color side. Gene: the last gene with its color scale and "Draw high values on top" (none yet: the
 *  search, the plot keeps its column until a gene is picked). Metadata: the column (kept under a gene) with its own color
 *  scale. The side left is remembered. */
export function withColorSide(c: PlotControls, side: ColorSide, mem: SideMemory): { controls: PlotControls; mem: SideMemory } {
  if (colorSideOf(c, mem) === side) return { controls: c, mem };
  if (side === 'gene') {
    const column = { scale_color: c.scale_color };
    const g = mem.gene;
    if (g?.gene) return { controls: { ...c, gene: { ...g.gene }, scale_color: g.scale_color, high_on_top: g.high_on_top }, mem: { ...mem, column, geneSide: undefined } };
    return { controls: c, mem: { ...mem, column, geneSide: { color: c.color } } };
  }
  if (!c.gene) return { controls: c, mem: { ...mem, geneSide: undefined } };
  const gene = { gene: { ...c.gene }, scale_color: c.scale_color, high_on_top: c.high_on_top };
  return { controls: { ...c, gene: null, scale_color: mem.column?.scale_color ?? c.scale_color }, mem: { ...mem, gene, geneSide: undefined } };
}

const FRESH = freshControls();

/** How many of "More options"' controls differ from the default: Size (marker size, emphasize; not in 1D) and
 *  Appearance (opacity, equal aspect, hover info). */
export function moreSetCount(c: PlotControls, dims: Dims): number {
  const keys: (keyof PlotControls)[] = [...(dims === '1D' ? [] : (['marker_size', 'emphasize_values'] as const)), 'marker_opacity', 'aspect_equal', 'enable_hover_info'];
  return keys.filter((k) => c[k] !== FRESH[k]).length;
}
