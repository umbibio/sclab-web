// A pinned view drawn away from the screen: its thumbnail (the points and the frame, Views tab cards) and its figure
// for the PNG (the same figure as the plot toolbar's Save, at the size the view was pinned at). Labels follow CellPlot.
import type { DatasetSummary, PlotColor } from '../backend';
import { fmtInt } from '../state/clock.svelte';
import type { Positions } from '../state/plotData.svelte';
import { axisIndex, basisName, componentName, embeddings, type PlotControls } from '../state/plots.svelte';
import type { PlotTheme } from './colormaps';
import { encode, fmtValue, slotColors, type Encoded } from './encode';
import type { FigureSpec } from './exportFigure';
import type { AxisScale } from './scale';
import { scaleSuffix } from './scaleText';
import { autoMarkerSize, buildAtlas, drawPoints, equalize, fitView, type Rect, type View } from './render';

export const THUMB_W = 288;
export const THUMB_H = 176;
/** the scatter's box inside a figure, as CellPlot (Plot.dc.html inset 52px 8px 28px 28px) */
const BOX = { l: 28, t: 52, r: 8, b: 28 };
/** Scatter's padding around the plot rect */
const PAD = 10;

/** A view's colors as the cell plot encodes them (no legend highlight). */
export function encodeView(c: PlotControls, pos: Positions, color: PlotColor | null): Encoded {
  const isGene = color?.kind === 'numeric' && !!color.gene;
  const colorscale = isGene ? (c.gene?.colorscale ?? 'Oryel') : (c.colorscale ?? 'viridis');
  return encode(pos.n, color, { highlight: [], colorscale, emphasize: c.emphasize_values, gene: isGene, scale: c.scale_color });
}

/** The data window shown: the saved zoom, else the whole data. */
function windowOf(c: PlotControls, pos: Positions, rect: Rect, zoom: View | null): View {
  if (zoom) return c.aspect_equal ? equalize(zoom, rect) : zoom;
  return fitView(pos.x_range, pos.y_range, rect, c.aspect_equal);
}

/** The thumbnail as a PNG data URL: points and frame on the plot background. */
export function drawThumb(c: PlotControls, pos: Positions, enc: Encoded, zoom: View | null, theme: PlotTheme): string {
  const cv = document.createElement('canvas');
  cv.width = THUMB_W;
  cv.height = THUMB_H;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, THUMB_W, THUMB_H);
  const rect: Rect = { l: 8, t: 8, w: THUMB_W - 16, h: THUMB_H - 16 };
  const view = windowOf(c, pos, rect, zoom);
  const d = autoMarkerSize(pos.n, rect.w, rect.h) * c.marker_size;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.l, rect.t, rect.w, rect.h);
  ctx.clip();
  drawPoints(ctx, pos.x, pos.y, enc, buildAtlas(slotColors(enc, theme), !!enc.size, d, 1), view, rect, 1, c.marker_opacity);
  ctx.restore();
  ctx.strokeStyle = theme.frame;
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, THUMB_W - 1, THUMB_H - 1);
  return cv.toDataURL('image/png');
}

/** Legend width as exportFigure draws it (categorical box, or the color bar and its labels). */
function legendWidth(enc: Encoded, legendTitle: string, vmin: string, vmax: string, theme: PlotTheme): number {
  const lg = enc.legend;
  if (lg.kind === 'none') return 0;
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `12px ${theme.font}`;
  const w = (t: string) => ctx.measureText(t).width;
  if (lg.kind === 'continuous') return 10 + 8 + Math.max(w(vmin), w(vmax));
  const items = lg.items.filter((it) => it.count > 0);
  const wLabel = Math.max(w(legendTitle), ...items.slice(0, 60).map((it) => w(it.label)), lg.na ? w('NA') : 0);
  const wCount = Math.max(0, ...items.slice(0, 60).map((it) => w(it.count.toLocaleString('en-US'))));
  return Math.max(130, 12 + 8 + wLabel + 12 + wCount + 24);
}

/** The figure of a view at `size` (CSS px), for savePng. */
export function viewFigure(
  c: PlotControls,
  pos: Positions,
  color: PlotColor | null,
  zoom: View | null,
  size: [number, number],
  theme: PlotTheme,
  summary: DatasetSummary | null,
): FigureSpec {
  const [w, h] = size;
  const enc = encodeView(c, pos, color);
  const meta = c.data_key === 'metadata';
  const width = embeddings(summary).find((o) => o.key === c.data_key)?.width ?? 0;
  const axisTitle = (key: string, sc: AxisScale) => {
    if (meta) return `${key}${scaleSuffix(sc)}`;
    const i = axisIndex(c.data_key, key, width);
    return i >= 0 ? componentName(c.data_key, i) : key;
  };
  const colorLabel =
    color?.kind === 'numeric' && color.gene ? `${color.gene} · ${color.layer_label ?? color.layer ?? 'X'}` : (color?.column ?? 'none');
  const legendTitle = color?.kind === 'numeric' && color.gene ? color.gene : (color?.column ?? '');
  const lg = enc.legend;
  const vmin = lg.kind === 'continuous' ? fmtValue(lg.min) : '';
  const vmax = lg.kind === 'continuous' ? fmtValue(lg.max) : '';
  const lw = legendWidth(enc, legendTitle, vmin, vmax, theme);
  const boxW = w - BOX.l - BOX.r;
  const boxH = h - BOX.t - BOX.b;
  const rect: Rect = { l: PAD, t: PAD, w: Math.max(10, boxW - 2 * PAD - (lw ? lw + 8 : 0)), h: Math.max(10, boxH - 2 * PAD) };
  return {
    w,
    h,
    box: { l: BOX.l, t: BOX.t },
    rect,
    view: windowOf(c, pos, rect, zoom),
    diameter: autoMarkerSize(pos.n, rect.w, rect.h) * c.marker_size,
    opacity: c.marker_opacity,
    theme,
    x: pos.x,
    y: pos.y,
    enc,
    title: meta ? `${c.selected_axes_1} × ${c.selected_axes_2}` : basisName(c.data_key),
    colorLabel,
    nCells: fmtInt(pos.n),
    xLabel: axisTitle(c.selected_axes_1, c.scale_1),
    yLabel: axisTitle(c.selected_axes_2, c.scale_2),
    ticks: meta ? [c.scale_1, c.scale_2] : null,
    legendTitle,
    vmin,
    vmax,
  };
}
