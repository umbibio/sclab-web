// A Genes figure from its settings, apart from the tab: the request to Python (genes.by_group / genes.trend), the theme,
// the model and a whole drawing (y axis + chart, background) at a given size. The Genes tab, its Save and a pinned Genes
// view (thumbnail, PNG, Code) share them.
import type { GenesByGroup, GenesTrend } from '../backend';
import type { GenesOpts } from '../state/genes';
import { readTheme } from './colormaps';
import { SvgCanvas, estimateWidth } from './svgCanvas';
import type { AxisScale } from './scale';
import { AXIS_W, scaleModel, catModel, drawAxis, drawCat, drawNum, labeledGeometry, numModel, yScale, type CatModel, type GenesGeo, type GenesTheme, type NumModel } from './genesDraw';

/** What a Genes figure shows (a tab's or a pinned view's settings). */
export interface GenesFig {
  gene: string;
  /** the gene as titles show it (its symbol; docs/contracts/gene-names.md), `gene` when absent */
  label?: string;
  layer: string | null;
  x: string;
  split: string;
  o: GenesOpts;
}

export type GenesReq =
  | { m: 'genes.by_group'; p: { gene: string; layer?: string; groupby: string; n_points: number; split_by?: string } }
  | {
      m: 'genes.trend';
      p: {
        gene: string;
        layer?: string;
        x_key: string;
        bins: number;
        binning: 'width' | 'quantile';
        fit: 'loess' | 'spline' | null;
        frac?: number;
        roughness?: number;
        period?: number;
        n_points: number;
        hist: [number, number];
        x_log: boolean;
      };
    };

/** A period is in effect: with a spline or no fit (LOESS can't wrap around: the period waits). */
export const cyclicOn = (o: GenesOpts) => o.period != null && o.period > 0 && o.fit !== 'loess';

/** The request for `f` (`kind`: X a category or a number; `splitOk`: sclab takes split_by; `log`: a count column's log
 *  x; `nPoints`: the cells' sample). All cells; the tab adds its selection. */
export function genesRequest(f: GenesFig, kind: 'cat' | 'num', splitOk: boolean, log: boolean, nPoints: number): GenesReq {
  const base = { gene: f.gene, ...(f.layer ? { layer: f.layer } : {}) };
  if (kind === 'cat') return { m: 'genes.by_group', p: { ...base, groupby: f.x, n_points: nPoints, ...(f.split && splitOk ? { split_by: f.split } : {}) } };
  const o = f.o;
  const cyclic = cyclicOn(o);
  return {
    m: 'genes.trend',
    p: {
      ...base,
      x_key: f.x,
      bins: o.bins,
      binning: o.binMode,
      fit: o.fit === 'none' ? null : o.fit,
      ...(o.fit === 'loess' ? { frac: o.smooth } : o.fit === 'spline' ? { roughness: o.roughness } : {}),
      ...(cyclic ? { period: o.period! } : {}),
      n_points: nPoints,
      hist: [64, 48],
      x_log: !cyclic && log,
    },
  };
}

/** The params of a pinned view's Code (genes.code): the call as the tab makes it, without the sample and histogram;
 *  a strip asks for its sample (n_points 200, as the HANDOFF's code view). */
export function genesCodeParams(f: GenesFig, kind: 'cat' | 'num', splitOk: boolean): { kind: 'by_group' | 'trend'; params: Record<string, unknown> } {
  const r = genesRequest(f, kind, splitOk, false, 0);
  if (r.m === 'genes.by_group') return { kind: 'by_group', params: { ...r.p, n_points: f.o.mark === 'strip' ? 200 : 0 } };
  const { n_points: _n, hist: _h, x_log: _l, ...p } = r.p;
  return { kind: 'trend', params: p };
}

/** The figure's colors and fonts, from the theme in effect at `el`. */
export function genesTheme(el: Element): GenesTheme {
  const t = readTheme(el);
  const css = getComputedStyle(el);
  const v = (n: string, fb: string) => css.getPropertyValue(n).trim() || fb;
  return { ink: t.ink, axis: t.axis, frame: t.frame, track: v('--sc-gray-4', '#E9EAEE'), point: t.point, halo: t.halo, hover: v('--sc-surface-2', '#F7F8FA'), cat: t.cat, font: t.font, mono: t.mono };
}

/** The model of a result (a count column's log x, not when cyclic) on the expression scale `yscale`. */
export function genesModel(r: GenesByGroup | GenesTrend, th: GenesTheme, log: boolean, yscale: AxisScale = 'linear'): CatModel | NumModel {
  return scaleModel('groups' in r ? catModel(r, th.cat) : numModel(r, log && r.period == null), yscale);
}

/** Draw the figure (background, y axis, chart) for geometry `G` in a box `H` high, as the tab draws it. */
function paintGenes(ctx: CanvasRenderingContext2D, th: GenesTheme, bg: string, m: CatModel | NumModel, G: GenesGeo, f: GenesFig, layerLabel: string, H: number) {
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, AXIS_W + G.cw, H);
  const Ys = yScale(m, G);
  drawAxis(ctx, th, G, Ys, `${f.label ?? f.gene} · ${layerLabel}`, f.x);
  ctx.translate(AXIS_W, 0);
  if (m.kind === 'cat' && G.kind === 'cat') drawCat(ctx, th, m, G, Ys, f.o, -1);
  else if (m.kind === 'num' && G.kind === 'num') drawNum(ctx, th, m, G, Ys, f.o, f.x, -1);
}

/** Draw the whole figure (background, y axis, chart; the chart as wide as it needs) in a `W` x `H` box at `scale`;
 *  returns the width drawn (CSS px). */
export function drawGenesFigure(
  ctx: CanvasRenderingContext2D,
  th: GenesTheme,
  bg: string,
  m: CatModel | NumModel,
  f: GenesFig,
  layerLabel: string,
  W: number,
  H: number,
  scale = 1,
): number {
  const G: GenesGeo = labeledGeometry(ctx, th, m, Math.max(120, W - AXIS_W), H);
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  paintGenes(ctx, th, bg, m, G, f, layerLabel, H);
  ctx.restore();
  return AXIS_W + G.cw;
}

/** Split by's legend rows in the SVG: row height and padding (px). */
const LEG_ROW = 20;
const LEG_PAD = 8;

type Measure = (font: string, text: string) => number;

/** Split by's legend band above the chart (PNG and SVG alike; none without Split by): the column, then a swatch and label
 *  per value, wrapped to the figure width `w`. Returns the band's height and a painter for any canvas-like context. */
export function splitLegend(
  th: GenesTheme,
  bg: string,
  m: CatModel | NumModel,
  w: number,
  H: number,
  measure: Measure,
): { top: number; paint: (ctx: CanvasRenderingContext2D) => void } {
  const split = m.kind === 'cat' ? m.split : '';
  const keys = m.kind === 'cat' && split ? m.splitLabels.map((l, j) => ({ label: l, color: m.splitColors[j] })) : [];
  if (!keys.length) return { top: 0, paint: () => {} };
  const fnt = `12px ${th.font}`;
  const nameFont = `500 12px ${th.mono}`;
  const nameW = measure(nameFont, split) + 12;
  const rows: { x: number; row: number; k: (typeof keys)[number] }[] = [];
  let x = AXIS_W + nameW;
  let row = 0;
  for (const k of keys) {
    const iw = 10 + 6 + measure(fnt, k.label) + 14;
    if (x + iw > w - LEG_PAD && x > AXIS_W + (row ? 0 : nameW)) {
      row++;
      x = AXIS_W;
    }
    rows.push({ x, row, k });
    x += iw;
  }
  const top = LEG_PAD + (row + 1) * LEG_ROW;
  const paint = (ctx: CanvasRenderingContext2D) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, top + H);
    ctx.font = nameFont;
    ctx.fillStyle = th.axis;
    ctx.textBaseline = 'middle';
    ctx.fillText(split, AXIS_W, LEG_PAD + LEG_ROW / 2);
    ctx.font = fnt;
    for (const { x: kx, row: r, k } of rows) {
      const cy = LEG_PAD + r * LEG_ROW + LEG_ROW / 2;
      ctx.fillStyle = k.color;
      ctx.beginPath();
      ctx.roundRect(kx, cy - 5, 10, 10, 2);
      ctx.fill();
      ctx.fillStyle = th.ink;
      ctx.fillText(k.label, kx + 16, cy);
    }
  };
  return { top, paint };
}

/** The figure as a vector SVG: the same drawing as the PNG (genesDraw through a canvas-like SVG writer, so violins, box,
 *  strip points, trend, band, bins, % tracks, axes and labels are shapes and text), `H` high, with Split by's legend band
 *  above the chart (splitLegend). `G` is the chart's geometry (as drawn on screen); `measure` the text width in the browser. */
export function genesSvg(
  th: GenesTheme,
  bg: string,
  m: CatModel | NumModel,
  G: GenesGeo,
  f: GenesFig,
  layerLabel: string,
  H: number,
  measure: Measure = estimateWidth,
): string {
  const w = AXIS_W + G.cw;
  const svg = new SvgCanvas(measure);
  const ctx = svg as unknown as CanvasRenderingContext2D;
  const leg = splitLegend(th, bg, m, w, H, measure);
  if (leg.top) {
    leg.paint(ctx);
    svg.translate(0, leg.top);
  }
  paintGenes(ctx, th, bg, m, G, f, layerLabel, H);
  return svg.svg(w, leg.top + H);
}

/** The figure's width for a `W` x `H` box (a chart with many groups is wider; -45° labels keep room on the left),
 *  measured with `ctx` as drawGenesFigure draws it. */
export function genesFigureWidth(ctx: Pick<CanvasRenderingContext2D, 'measureText' | 'font'>, th: GenesTheme, m: CatModel | NumModel, W: number, H: number): number {
  return AXIS_W + labeledGeometry(ctx, th, m, Math.max(120, W - AXIS_W), H).cw;
}
