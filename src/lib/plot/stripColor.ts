// The 1D strips' Color by (dist.color): the points encoded as the 2D plot encodes its color (encode.ts: the same
// category colors and draw order), what the legend shows, and the hover card's rows. Pure (no DOM), for the cell plot
// and scripts/test-scale.mjs.
import type { PlotColor } from '../backend';
import type { Colorscale } from '../state/plots.svelte';
import type { ReadoutRow } from '../ui/plot/HoverReadout.svelte';
import { PALETTE_SIZE } from './colormaps';
import { encode, type Encoded } from './encode';
import { fmtCell, type AxisScale } from './scale';
import { NA_VALUE } from './scaleText';

type Categorical = Extract<PlotColor, { kind: 'categorical' }>;

export interface StripColor {
  /** the points' colors and draw order */
  enc: Encoded;
  /** what the legend shows (null: none; Group: the axis names the groups) */
  legend: Encoded | null;
}

/**
 * The strips' encoding for Color by `by` ('group', 'none', 'obs:<column>', 'gene:<gene>') over `n` cells: the group
 * column's category colors (no legend), plain points (no legend), or the color read (`color`; null while unread or on
 * an error: plain points, no legend), with its legend or color bar. Numbers: `colormap` (null: viridis, Oryel for a
 * gene) and `scale`; no sizes (the strips' dots are all one size).
 */
export function stripColor(
  n: number,
  by: string,
  group: Categorical,
  color: PlotColor | null,
  o: { highlight: number[]; colormap: Colorscale | null; scale: AxisScale | null },
): StripColor {
  const plain = { highlight: [], colorscale: 'viridis' as const, emphasize: false, gene: false };
  if (by === 'group') return { enc: encode(n, group, plain), legend: null };
  if (by === 'none' || !color) return { enc: encode(n, null, plain), legend: null };
  const gene = color.kind === 'numeric' && !!color.gene;
  const enc = encode(n, color, { highlight: o.highlight, colorscale: o.colormap ?? (gene ? 'Oryel' : 'viridis'), emphasize: false, gene, scale: o.scale ?? 'linear' });
  return { enc, legend: enc.legend.kind === 'none' ? null : enc };
}

/** The hover card's color row of cell i: the column (or gene: `show` names it, by its symbol) and the cell's category
 *  with its swatch, or its value. */
export function colorRowOf(c: PlotColor, i: number, show: (gene: string) => string = (g) => g): ReadoutRow {
  const label = c.kind === 'numeric' && c.gene ? show(c.gene) : (c.column ?? '');
  if (c.kind === 'categorical') {
    const k = c.codes[i];
    if (k === c.na_code || k >= c.categories.length) return { label, value: NA_VALUE, swatch: 'var(--sc-plot-na)' };
    return { label, value: c.categories[k], swatch: `var(--sc-cat-${(k % PALETTE_SIZE) + 1})` };
  }
  const v = c.values[i];
  return { label, value: Number.isFinite(v) ? fmtCell(v) : NA_VALUE };
}

/** A strip point's card rows: the group ("leiden  3"), the value in its own units ("total_counts  1,234"), then the
 *  color row (`color`: a column or a gene; null with Color by Group or None: no row). */
export function stripRows(
  i: number,
  group: { name: string; color: Categorical },
  value: { name: string; raw: ArrayLike<number> },
  color: PlotColor | null,
  show: (gene: string) => string = (g) => g,
): ReadoutRow[] {
  const g = group.color;
  const k = g.codes[i];
  const v = value.raw[i];
  const rows: ReadoutRow[] = [
    { label: group.name, value: k === g.na_code || k >= g.categories.length ? NA_VALUE : g.categories[k] },
    { label: value.name, value: Number.isFinite(v) ? fmtCell(v) : NA_VALUE },
  ];
  if (color) rows.push(colorRowOf(color, i, show));
  return rows;
}
