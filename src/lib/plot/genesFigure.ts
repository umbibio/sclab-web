// A Genes figure from its settings, apart from the tab: the request to Python (genes.by_group / genes.trend), the theme,
// the model and a whole drawing (y axis + chart, background) at a given size. The Genes tab, its Save and a pinned Genes
// view (thumbnail, PNG, Code) share them.
import type { GenesByGroup, GenesTrend } from '../backend';
import type { GenesOpts } from '../state/genes';
import { readTheme } from './colormaps';
import { AXIS_W, catModel, drawAxis, drawCat, drawNum, geometry, numModel, yScale, type CatModel, type GenesGeo, type GenesTheme, type NumModel } from './genesDraw';

/** What a Genes figure shows (a tab's or a pinned view's settings). */
export interface GenesFig {
  gene: string;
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

/** The model of a result (a count column's log x, not when cyclic). */
export function genesModel(r: GenesByGroup | GenesTrend, th: GenesTheme, log: boolean): CatModel | NumModel {
  return 'groups' in r ? catModel(r, th.cat) : numModel(r, log && r.period == null);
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
  const G: GenesGeo = geometry(m, Math.max(120, W - AXIS_W), H);
  const w = AXIS_W + G.cw;
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, H);
  const Ys = yScale(m, G);
  drawAxis(ctx, th, G, Ys, `${f.gene} · ${layerLabel}`, f.x);
  ctx.translate(AXIS_W, 0);
  if (m.kind === 'cat' && G.kind === 'cat') drawCat(ctx, th, m, G, Ys, f.o, -1);
  else if (m.kind === 'num' && G.kind === 'num') drawNum(ctx, th, m, G, Ys, f.o, f.x, -1);
  ctx.restore();
  return w;
}

/** The figure's width for a `W` x `H` box (a chart with many groups is wider). */
export function genesFigureWidth(m: CatModel | NumModel, W: number, H: number): number {
  return AXIS_W + geometry(m, Math.max(120, W - AXIS_W), H).cw;
}
