// The embed's drawing, on the app's plot code (src/lib/plot): the scatter (an embedding, or two number columns with
// ticks), the 1D plots (histogram, density, violin, strip), and the gene plots as the app's Genes tab and dot plot draw
// them (genesDraw.ts: Box is a gene by a category, Trend a gene along a number; dotFigure.ts: Dot plot). The data
// comes in as typed arrays from the reader and the numbers from genes.ts; nothing here fetches.
import { buildAtlas, buildGrid, drawPoints, fitView, pick, autoMarkerSize, type Atlas, type Grid, type Rect, type View } from '../lib/plot/render';
import { encode, slotColors, factorsOf, type Encoded } from '../lib/plot/encode';
import { readTheme, type PlotTheme } from '../lib/plot/colormaps';
import { viewTicks } from '../lib/plot/ticks';
import { drawTicks, TICK_MARGIN } from '../lib/plot/axes';
import { finiteRange } from '../lib/plot/scale';
import { distModel, drawDist, distHeight, binAt, slotAt, pointAt, type DistGeometry, type DistModel } from '../lib/plot/dist1dDraw';
import { drawAxis, drawCat, drawNum, geometry, hitAt, tipOf, yScale, AXIS_W, type CatModel, type GenesDrawOpts, type GenesGeo, type GenesTheme, type NumModel, type YScale } from '../lib/plot/genesDraw';
import { genesModel, genesTheme } from '../lib/plot/genesFigure';
import { cellCenter, dotLayout, dotMatrix, dotTarget, dotTheme, drawDot, type DotLayout, type DotMatrix } from '../lib/plot/dotFigure';
import { fmtCell, fmtNum } from '../lib/state/cellText';
import { OPTS_DEF } from '../lib/state/genes';
import type { DotPlotData, GenesByGroup, GenesTrend, PlotColor } from '../lib/backend';
import { EMBED_TEXT } from './text';

export { AXIS_W, genesTheme, dotTheme, cellCenter };

export { readTheme, type PlotTheme };

// ---- scatter ----

export interface ScatterModel {
  x: Float32Array;
  y: Float32Array;
  enc: Encoded;
  /** draw rank per point (hover: the topmost) */
  rank: Uint32Array;
  grid: Grid | null;
  xr: [number, number] | null;
  yr: [number, number] | null;
  /** axis titles */
  xl: string;
  yl: string;
  /** number axes with ticks (the metadata scatter); an embedding has titles only */
  ticks: boolean;
  atlas?: { key: string; atlas: Atlas };
}

export function scatterModel(x: Float32Array, y: Float32Array, color: PlotColor | null, gene: boolean, xl: string, yl: string, ticks: boolean): ScatterModel {
  // the app's encoding (the viewer's look): a gene on Oryel, zeros grey, dots larger by rank; other numbers on viridis
  const enc = encode(x.length, color, { highlight: [], colorscale: gene ? 'Oryel' : 'viridis', emphasize: true, gene, highOnTop: true });
  const rank = new Uint32Array(x.length);
  for (let j = 0; j < enc.order.length; j++) rank[enc.order[j]] = j;
  const xr = finiteRange(x);
  const yr = finiteRange(y);
  return { x, y, enc, rank, grid: buildGrid(x, y, xr, yr), xr, yr, xl, yl, ticks };
}

/** The plot rectangle inside a w × h box. */
export function scatterRect(m: ScatterModel, w: number, h: number): Rect {
  const l = m.ticks ? TICK_MARGIN.l + 14 : 20;
  const b = m.ticks ? TICK_MARGIN.b + 14 : 20;
  return { l, t: 8, w: Math.max(10, w - l - 10), h: Math.max(10, h - 8 - b) };
}

/** The embed's largest dot (CSS px across), by the frame's width: small dots, as the mocks draw them. */
export const markerMax = (w: number) => (w < 520 ? 3.2 : 4.2);

export const homeView = (m: ScatterModel, rect: Rect): View => fitView(m.xr, m.yr, rect, !m.ticks);

/** Draw the scatter in a w × h CSS px canvas at `dpr` device px per CSS px. */
export function drawScatter(cv: HTMLCanvasElement, m: ScatterModel, view: View, w: number, h: number, dpr: number, t: PlotTheme) {
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  const rect = scatterRect(m, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, cv.width, cv.height);
  const d = Math.min(markerMax(w), autoMarkerSize(m.x.length, rect.w, rect.h));
  const colors = slotColors(m.enc, t);
  const key = `${d.toFixed(2)}|${dpr}|${colors.join(',')}|${factorsOf(m.enc).join(',')}`;
  if (m.atlas?.key !== key) m.atlas = { key, atlas: buildAtlas(colors, m.enc.size ? factorsOf(m.enc) : false, d, dpr) };
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.l * dpr, rect.t * dpr, rect.w * dpr, rect.h * dpr);
  ctx.clip();
  drawPoints(ctx, m.x, m.y, m.enc, m.atlas.atlas, view, rect, dpr, 1);
  ctx.restore();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // the frame: left and bottom edges
  ctx.strokeStyle = t.frame;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(rect.l - 0.5, rect.t);
  ctx.lineTo(rect.l - 0.5, rect.t + rect.h + 0.5);
  ctx.lineTo(rect.l + rect.w, rect.t + rect.h + 0.5);
  ctx.stroke();
  if (m.ticks) drawTicks(ctx, viewTicks(view, rect, ['linear', 'linear']), rect, t, dpr, { l: 0, r: w });
  ctx.fillStyle = t.muted;
  ctx.font = `${t.fsSm}px ${t.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(m.xl, rect.l + rect.w / 2, h - 2);
  ctx.save();
  ctx.translate(12, rect.t + rect.h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = 'middle';
  ctx.fillText(m.yl, 0, 0);
  ctx.restore();
}

/** The point under (px, py) (CSS px), or -1. */
export function scatterHit(m: ScatterModel, view: View, w: number, h: number, px: number, py: number): number {
  if (!m.grid) return -1;
  return pick(m.grid, m.x, m.y, m.rank, view, scatterRect(m, w, h), px, py, 4, 10);
}

/** Zoom `view` by `k` (< 1: in) about (px, py). */
export function zoomAt(view: View, rect: Rect, px: number, py: number, k: number): View {
  const fx = (px - rect.l) / rect.w;
  const fy = (rect.t + rect.h - py) / rect.h;
  const cx = view.x0 + fx * (view.x1 - view.x0);
  const cy = view.y0 + fy * (view.y1 - view.y0);
  return { x0: cx - (cx - view.x0) * k, x1: cx + (view.x1 - cx) * k, y0: cy - (cy - view.y0) * k, y1: cy + (view.y1 - cy) * k };
}

/** Move `view` by (dx, dy) CSS px. */
export function panBy(view: View, rect: Rect, dx: number, dy: number): View {
  const kx = (view.x1 - view.x0) / rect.w;
  const ky = (view.y1 - view.y0) / rect.h;
  return { x0: view.x0 - dx * kx, x1: view.x1 - dx * kx, y0: view.y0 + dy * ky, y1: view.y1 + dy * ky };
}

// ---- 1D ----

export interface DistData {
  model: DistModel;
  hist: 'hist' | 'density';
  gkind: 'violin' | 'strip';
  /** the value's name (tooltips, an axis title) */
  name: string;
  /** the group column's name (the x title of a grouped plot) */
  groupName: string;
}

export function distData(values: Float32Array, group: { codes: Int32Array; categories: string[] } | null, split: { codes: Int32Array; categories: string[] } | null, hist: 'hist' | 'density', gkind: 'violin' | 'strip', name: string, groupName = ''): DistData | null {
  // codes ≥ categories.length are left out (missing: -1 becomes that)
  const fix = (g: { codes: Int32Array; categories: string[] } | null) => {
    if (!g) return null;
    const c = new Uint32Array(g.codes.length);
    for (let i = 0; i < c.length; i++) c[i] = g.codes[i] < 0 ? g.categories.length : g.codes[i];
    return { codes: c, categories: g.categories };
  };
  const model = distModel({ values, scale: 'linear', group: fix(group), split: fix(split) });
  return model ? { model, hist, gkind, name, groupName } : null;
}

/** The height the 1D plot needs in a w × h box: the box itself (every group in one row). */
export const distNeeds = (d: DistData, w: number, h: number) => distHeight(d.model, w, h, 0, true);


export function drawDistPlot(cv: HTMLCanvasElement, d: DistData, w: number, h: number, dpr: number, t: PlotTheme): DistGeometry | null {
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  const titles = d.model.groups ? { x: d.groupName, y: d.name } : { x: d.name, y: EMBED_TEXT.cellsAxis };
  return drawDist(ctx, d.model, w, h, dpr, { hist: d.hist, bins: 'auto', gkind: d.gkind, highlight: [], band: null, cells: null, theme: t, right: 0, color: null, oneRow: true, titles, pale: true });
}

/** What a 1D plot's hover says at (x, y): a bin's range and cells, a strip point's value, or a group and its cells. */
export function distHover(d: DistData, g: DistGeometry, x: number, y: number, fmt: (v: number) => string): { title: string; value: string } | null {
  const b = binAt(g, x, y);
  if (b) return { title: `${fmt(b.lo)} – ${fmt(b.hi)}`, value: `${b.n.toLocaleString('en-US')} cells` };
  const i = pointAt(g, x, y);
  if (i >= 0) {
    const grp = d.model.input.group;
    return { title: grp ? (grp.categories[grp.codes[i] as number] ?? '') : '', value: `${d.name} ${fmt(d.model.input.values[i])}` };
  }
  const c = slotAt(g, x, y);
  if (c !== null && d.model.groups) {
    const s = d.model.groups.find((q) => q.code === c);
    const name = d.model.input.group?.categories[c] ?? '';
    if (s) return { title: name, value: `${s.n.toLocaleString('en-US')} cells · median ${fmt(s.q50)}` };
  }
  return null;
}

// ---- gene plots: Box and Trend (the app's Genes tab) ----

export interface GenesData {
  /** genes.ts's numbers, as genes.by_group / genes.trend answer them in the app */
  res: GenesByGroup | GenesTrend;
  /** the y title, "<gene> · <layer>" (the Genes tab's) */
  title: string;
  /** the group column (Box) or the number column (Trend) */
  xName: string;
  split: string;
  /** a count column's x on a log axis (the app's logByDefault) */
  log: boolean;
}

/** The Genes tab's display options as a new tab has them (violins of the expressing cells with a box over all cells;
 *  the trend's bins, points, the LOESS and its band), so Explore in viewer draws the same. */
export const GENES_OPTS: GenesDrawOpts = { ...OPTS_DEF };

export interface GenesDrawn {
  m: CatModel | NumModel;
  G: GenesGeo;
  Ys: YScale;
}

/** The chart's model and geometry in a w × h box (the y axis column apart, AXIS_W wide). */
export function genesLayout(d: GenesData, th: GenesTheme, w: number, h: number): GenesDrawn {
  const m = genesModel(d.res, th, d.log);
  const G = geometry(m, Math.max(120, w - AXIS_W), Math.max(200, h));
  return { m, G, Ys: yScale(m, G) };
}

/** Draw the y axis (on `axis`) and the chart (on `chart`), each a context in CSS px; `hov` the unit or bin under the
 *  pointer (-1: none). */
export function drawGenes(axis: CanvasRenderingContext2D, chart: CanvasRenderingContext2D, d: GenesData, g: GenesDrawn, th: GenesTheme, hov: number) {
  drawAxis(axis, th, g.G, g.Ys, d.title, d.xName);
  if (g.m.kind === 'cat' && g.G.kind === 'cat') drawCat(chart, th, g.m, g.G, g.Ys, GENES_OPTS, hov);
  else if (g.m.kind === 'num' && g.G.kind === 'num') drawNum(chart, th, g.m, g.G, g.Ys, GENES_OPTS, d.xName, hov);
}

/** The unit or bin at chart (x, y) and its tooltip (the Genes tab's rows, joined by " · "). */
export function genesHover(d: GenesData, g: GenesDrawn, x: number, y: number): { i: number; title: string; value: string } | null {
  const i = hitAt(g.m, g.G, x, y);
  if (i < 0) return null;
  const t = tipOf(g.m, i, d.xName, d.split, false, 'LOESS');
  if (!t) return null;
  return { i, title: t.head, value: t.line ?? t.rows.map((r) => `${r.label} ${r.value}`).join(' · ') };
}

// ---- gene plots: Dot plot (the app's dot plot) ----

export interface DotsData {
  data: DotPlotData;
  M: DotMatrix;
}

export const dotsData = (data: DotPlotData): DotsData => ({ data, M: dotMatrix(data) });

/** The dot plot's layout in a w × h box (the plot tab's: 22 px cells, larger than the box scrolls). */
export function dotsLayout(ctx: CanvasRenderingContext2D, d: DotsData, w: number, h: number): DotLayout {
  return dotLayout(ctx, d.M, w, h, false, false, dotTheme(ctx.canvas));
}

export function drawDots(ctx: CanvasRenderingContext2D, d: DotsData, L: DotLayout, dpr: number, hover: { gi: number; ci: number } | null) {
  drawDot(ctx, dpr, { w: L.W, h: L.H, L, M: d.M, scale: false, selGene: null, selGroups: [], hover, legend: false, theme: dotTheme(ctx.canvas) });
}

/** The cell at (x, y) and its tooltip (the dot plot's lines: group, % expressing, mean). */
export function dotsHover(d: DotsData, L: DotLayout, x: number, y: number): { gi: number; ci: number; title: string; value: string } | null {
  const t = dotTarget(L, x, y);
  if (t?.kind !== 'cell') return null;
  const { gi, ci } = t;
  const D = d.data;
  const k = gi * D.groups.length + ci;
  return { gi, ci, title: D.genes[gi], value: [`${D.groupby} ${D.groups[ci]}`, `${fmtCell(D.fraction[k], 'pct')} expressing`, `${d.M.unit} ${fmtNum(D.mean[k])}`].join(' · ') };
}
