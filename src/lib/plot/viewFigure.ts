// A pinned view drawn away from the screen: its thumbnail (the points and the frame, Views tab cards) and its figure
// for the PNG (the same figure as the plot toolbar's Save, at the size the view was pinned at). Labels follow CellPlot.
// 1D views: the 1D plot (dist1dDraw: histogram, density, violins with their Split by, strips with their Color by) in the
// figure with its caption, axis titles and legend; their thumbnail is that figure scaled into the card.
import type { DatasetSummary, PlotColor } from '../backend';
import { fmtInt } from '../state/clock.svelte';
import type { Positions, Values } from '../state/plotData.svelte';
import { axisIndex, basisName, componentName, distOf, embeddings, stripColorOf, varName, type PlotControls } from '../state/plots.svelte';
import type { PlotTheme } from './colormaps';
import { distModel, drawDist } from './dist1dDraw';
import { geneLabels } from '../state/geneLabels.svelte';

/** a gene as figure titles name it: its symbol (docs/contracts/gene-names.md) */
const gs = (g: string) => geneLabels.short(g);
import { encode, fmtValue, slotColors, type Encoded } from './encode';
import { figureCanvas, type FigureSpec } from './exportFigure';
import { stripColor } from './stripColor';
import type { AxisScale } from './scale';
import { scaleSuffix } from './scaleText';
import { autoMarkerSize, buildAtlas, drawPoints, equalize, fitView, type Rect, type View } from './render';
import { catMedians, labelBoxes, labelFont, placeLabels, type Placed } from './catLabels';

export const THUMB_W = 288;
export const THUMB_H = 176;
/** the scatter's box inside a figure, as CellPlot (Plot.dc.html inset 52px 8px 28px 28px) */
const BOX = { l: 28, t: 52, r: 8, b: 28 };
/** the 1D plot's box inside a figure, as CellPlot (40px at the bottom, then the 20px caption line) */
const BOX1 = { l: 28, t: 52, r: 8, b: 40 + 20 };
/** Scatter's padding around the plot rect */
const PAD = 10;

/** A view's colors as the cell plot encodes them (no legend highlight). */
export function encodeView(c: PlotControls, pos: Positions, color: PlotColor | null): Encoded {
  const isGene = color?.kind === 'numeric' && !!color.gene;
  const colorscale = isGene ? (c.gene?.colorscale ?? 'Oryel') : (c.colorscale ?? 'viridis');
  return encode(pos.n, color, { highlight: [], colorscale, emphasize: c.emphasize_values, gene: isGene, scale: c.scale_color, highOnTop: !isGene || c.high_on_top !== false });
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
    color?.kind === 'numeric' && color.gene ? `${gs(color.gene)} · ${color.layer_label ?? color.layer ?? 'X'}` : (color?.column ?? 'none');
  const legendTitle = color?.kind === 'numeric' && color.gene ? gs(color.gene) : (color?.column ?? '');
  const lg = enc.legend;
  const vmin = lg.kind === 'continuous' ? fmtValue(lg.min) : '';
  const vmax = lg.kind === 'continuous' ? fmtValue(lg.max) : '';
  const lw = legendWidth(enc, legendTitle, vmin, vmax, theme);
  const boxW = w - BOX.l - BOX.r;
  const boxH = h - BOX.t - BOX.b;
  const rect: Rect = { l: PAD, t: PAD, w: Math.max(10, boxW - 2 * PAD - (lw ? lw + 8 : 0)), h: Math.max(10, boxH - 2 * PAD) };
  const view = windowOf(c, pos, rect, zoom);
  return {
    labels: viewLabels(c, pos, color, view, rect, theme),
    w,
    h,
    box: { l: BOX.l, t: BOX.t },
    rect,
    view,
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

/** A view's category labels ("Labels on plot") placed as the plot places them; none when off. */
function viewLabels(c: PlotControls, pos: Positions, color: PlotColor | null, v: View, rect: Rect, theme: PlotTheme): Placed[] {
  if (!c.labels_on_plot || color?.kind !== 'categorical') return [];
  const meds = catMedians(color.codes, color.categories, color.na_code, pos.x, pos.y);
  if (!meds.length) return [];
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return [];
  ctx.font = labelFont(theme.font);
  const sx = (x: number) => rect.l + ((x - v.x0) / (v.x1 - v.x0)) * rect.w;
  const sy = (y: number) => rect.t + rect.h - ((y - v.y0) / (v.y1 - v.y0)) * rect.h;
  return placeLabels(labelBoxes(meds, (m) => ({ x: sx(m.x), y: sy(m.y) }), (t) => ctx.measureText(t).width), rect);
}

type Categorical = Extract<PlotColor, { kind: 'categorical' }>;

/** A 1D view's data, as the cell plot reads it (distRequest): the values, the group, the strips' color, the Split by. */
export interface DistData {
  values: Values;
  group: Categorical | null;
  color: PlotColor | null;
  split: Categorical | null;
}

/** The figure of a 1D view at `size` (CSS px), its plot drawn at `scale` device px per CSS px (as the plot toolbar's
 *  Save: the 1D plot as a raster in the box, the caption, axis titles and legend around it). No highlight, no selection. */
export function distFigure(
  c: PlotControls,
  data: DistData,
  size: [number, number],
  theme: PlotTheme,
  summary: DatasetSummary | null,
  scale: number,
): FigureSpec | null {
  const [w, h] = size;
  const d = distOf(c, summary);
  const vals = data.values;
  const n = vals.values.length;
  const group = data.group;
  const grouped = !!group;
  const splitC = grouped && d.gkind === 'violin' && d.split ? data.split : null;
  const model = distModel({
    values: vals.values,
    scale: vals.scale,
    group: group ? { codes: group.codes, categories: group.categories } : null,
    split: splitC ? { codes: splitC.codes, categories: splitC.categories } : null,
  });
  if (!model) return null;
  const plain = { highlight: [], colorscale: 'viridis' as const, emphasize: false, gene: false };
  const strip = grouped && d.gkind === 'strip';
  const by = stripColorOf(d);
  const colored = strip && by !== 'group' && by !== 'none';
  const sc = strip && group ? stripColor(n, by, group, colored ? data.color : null, { highlight: [], colormap: d.colormap ?? null, scale: d.color_scale ?? null }) : null;
  const legendEnc = strip ? (sc?.legend ?? null) : splitC ? encode(splitC.codes.length, splitC, plain) : group ? encode(group.codes.length, group, plain) : null;
  const enc = legendEnc ?? encode(0, null, plain);
  const width = embeddings(summary).find((o) => o.key === c.data_key)?.width ?? 0;
  const short = varName(c.data_key, d.v, width, gs);
  const valueLabel = (vals.gene ? `${gs(vals.gene)} · ${vals.layerLabel}` : vals.label || short) + scaleSuffix(vals.scale);
  const legendTitle = colored ? (by.startsWith('gene:') ? gs(by.slice(5)) : by.slice(by.indexOf(':') + 1)) : splitC ? (d.split ?? '') : (d.group ?? '');
  const lg = enc.legend;
  const vmin = lg.kind === 'continuous' ? fmtValue(lg.min) : '';
  const vmax = lg.kind === 'continuous' ? fmtValue(lg.max) : '';
  const lw = legendWidth(enc, legendTitle, vmin, vmax, theme);
  const bw = Math.max(10, w - BOX1.l - BOX1.r);
  const bh = Math.max(10, h - BOX1.t - BOX1.b);
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(bw * scale));
  cv.height = Math.max(1, Math.round(bh * scale));
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  // the legend sits at the figure's right edge (12px in): the plot keeps clear of it
  drawDist(ctx, model, bw, bh, scale, { hist: d.hist, bins: d.bins, gkind: d.gkind, highlight: [], band: null, cells: null, theme, right: lw ? lw + 12 : 0, color: strip ? (sc?.enc ?? null) : null });
  return {
    w,
    h,
    box: { l: BOX1.l, t: BOX1.t },
    rect: { l: 0, t: 0, w: bw, h: bh },
    view: { x0: 0, x1: 1, y0: 0, y1: 1 },
    diameter: 0,
    opacity: 1,
    theme,
    x: new Float32Array(0),
    y: new Float32Array(0),
    enc,
    title: short || 'none',
    colorLabel: d.group ?? '',
    capMid: grouped ? 'grouped by' : '',
    nCells: fmtInt(n),
    xLabel: grouped ? (d.group ?? '') : valueLabel,
    yLabel: grouped ? valueLabel : d.hist === 'density' ? 'Density' : 'Cells',
    ticks: null,
    legendTitle,
    vmin,
    vmax,
    raster: { canvas: cv, w: bw, h: bh },
  };
}

/** A 1D view's thumbnail as a PNG data URL: its figure at the pinned `size`, scaled into the card (centered on the
 *  background, framed). '' when it can't be drawn. */
export function distThumb(c: PlotControls, data: DistData, size: [number, number], theme: PlotTheme, summary: DatasetSummary | null): string {
  const [w, h] = size;
  const k = Math.min((THUMB_W - 8) / w, (THUMB_H - 8) / h);
  const fig = distFigure(c, data, size, theme, summary, k);
  if (!fig) return '';
  const cv = document.createElement('canvas');
  cv.width = THUMB_W;
  cv.height = THUMB_H;
  const ctx = cv.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, THUMB_W, THUMB_H);
  // the figure drawn at the card's scale (sharp text), then placed
  ctx.drawImage(figureCanvas(fig, k), (THUMB_W - w * k) / 2, (THUMB_H - h * k) / 2);
  ctx.strokeStyle = theme.frame;
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, THUMB_W - 1, THUMB_H - 1);
  return cv.toDataURL('image/png');
}
