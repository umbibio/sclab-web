// The Genes plot tab's chart (GenePlot.dc.html draw / drawAxis / drawCat / drawNum / hover), drawn on canvas from the
// summaries Python sends (genes.by_group, genes.trend). By a category: one violin (expressing cells; its area the
// fraction expressing) or a strip (the sampled cells) per group with a box over all cells, a "% expressing" track under
// it; with Split by, sub-groups colored by the Split by value: violins split in halves for 2 values (split.ts, as the
// 1D plot), else dodged. Along a number: the sampled cells (points) or the
// 2D histogram (density), the bins' mean and IQR, the LOESS with its band (breaking at sclab's gaps), a "% expressing"
// track on the same x. The y axis is a column of its own so many groups scroll sideways under it. Pure functions: the
// component sizes the canvases, the export draws the same at another scale.
import type { GenesByGroup, GenesTrend } from '../backend';
import { fwd, type AxisScale } from './scale';
import { scaleSuffix } from './scaleText';
import { axisTicks } from './ticks';
import { textBox, type Box } from './labelBoxes';
import { splitPlace, violinPath } from './split';
import { BAND_MAX_FRAC, cutLabel, cutLabels, slantOf } from './cutLabel';

export const AXIS_W = 88;
const MIN_SLOT = 34;
const MAX_SLOT = 96;
const LABEL_H = 22;
const CAT_TRACK_H = 40;
const NUM_TRACK_H = 56;
const MIN_SUB = 14;
const MAX_SUB = 56;
const SUB_GAP = 0.7;

export interface GenesTheme {
  ink: string;
  axis: string;
  frame: string;
  track: string;
  point: string;
  halo: string;
  hover: string;
  cat: string[];
  font: string;
  mono: string;
}

export interface GenesDrawOpts {
  mark: 'violin' | 'strip';
  box: boolean;
  whisk: 'tukey' | 'pct';
  points: boolean;
  width: 'pct' | 'equal';
  cellsAs: 'points' | 'density';
  band: boolean;
}

// ---------------------------------------------------------------- models

export interface CatUnit {
  label: string;
  /** the Split by value ('' without) */
  slab: string;
  /** X group index (among groups with cells), sub-slot (Split by value) index */
  gi: number;
  si: number;
  color: string;
  n: number;
  /** 0-1 */
  pct: number;
  q1: number;
  med: number;
  q3: number;
  tlo: number;
  thi: number;
  p5: number;
  p95: number;
  /** the violin over the shared grid (expressing cells; integrates to `pct`) */
  dens: ArrayLike<number>;
  peak: number;
  /** sampled cells' values */
  pts: number[];
}

export interface CatModel {
  kind: 'cat';
  units: CatUnit[];
  grid: ArrayLike<number>;
  /** the widest violin (density x fraction expressing), for Width = % expressing */
  wmax: number;
  /** X groups with cells, Split by values (1 without), all categories of X */
  nG: number;
  nS: number;
  nAll: number;
  split: string;
  splitLabels: string[];
  splitColors: string[];
  ylo: number;
  yhi: number;
  /** cells used */
  n: number;
  /** the expression axis (scaleModel): values as plotted; -Infinity where the scale leaves a value out */
  yscale?: AxisScale;
  /** the model in the values' own units (tooltips) */
  raw?: CatModel;
  /** cells the scale leaves out (at 0 on Log) */
  dropped?: number;
}

/** The violins' model of a genes.by_group result; `pal` the categorical palette (--sc-cat-*). */
export function catModel(r: GenesByGroup, pal: string[]): CatModel {
  const ng = r.n_grid;
  const split = r.split_by ?? '';
  const splits = split ? (r.splits ?? []) : [];
  const splitColors = splits.map((s, j) => r.split_colors?.[j] ?? pal[(r.groups.find((g) => g.split === s)?.split_cat ?? j) % pal.length]);
  const pts: number[][] = r.groups.map(() => []);
  if (r.points_group && r.points_value) for (let i = 0; i < r.points_group.length; i++) pts[r.points_group[i]]?.push(r.points_value[i]);
  const gOrder = [...new Set(r.groups.map((g) => g.cat))];
  let ylo = 0;
  let yhi = 0;
  const units = r.groups.map((g, k): CatUnit => {
    const dens = r.density.subarray(k * ng, (k + 1) * ng);
    let peak = 0;
    for (let j = 0; j < ng; j++) if (dens[j] > peak) peak = dens[j];
    const si = split ? Math.max(0, splits.indexOf(g.split ?? '')) : 0;
    const lo = g.min ?? Math.min(g.whisker_low, g.p5);
    const hi = g.max ?? Math.max(g.whisker_high, g.p95);
    if (lo < ylo) ylo = lo;
    if (hi > yhi) yhi = hi;
    const pct = g.pct_expressing / 100;
    return {
      label: g.group,
      slab: g.split ?? '',
      gi: gOrder.indexOf(g.cat),
      si,
      color: split ? splitColors[si] : pal[g.cat % pal.length],
      n: g.n,
      pct,
      q1: g.q1,
      med: g.median,
      q3: g.q3,
      tlo: g.whisker_low,
      thi: g.whisker_high,
      p5: g.p5,
      p95: g.p95,
      dens,
      peak,
      pts: pts[k],
    };
  });
  // density x pct: the density already integrates to the fraction expressing
  let wmax = 0;
  for (const u of units) if (u.peak > wmax) wmax = u.peak;
  const [vlo, vhi] = r.value_range;
  return {
    kind: 'cat',
    units,
    grid: r.grid,
    wmax: wmax || 1,
    nG: gOrder.length,
    nS: split ? Math.max(1, splits.length) : 1,
    nAll: r.categories.length,
    split,
    splitLabels: splits,
    splitColors,
    ylo: Math.min(ylo, vlo),
    yhi: Math.max(yhi, vhi),
    n: r.n,
  };
}

export interface NumBin {
  x0: number;
  x1: number;
  xc: number;
  n: number;
  mean: number;
  q1: number;
  med: number;
  q3: number;
  pct: number;
}

export interface NumModel {
  kind: 'num';
  /** x drawn as log10 (count columns) */
  log: boolean;
  xs: Float32Array;
  ys: Float32Array;
  xlo: number;
  xhi: number;
  ylo: number;
  yhi: number;
  bins: NumBin[];
  /** the fit at its x values; null y: a gap */
  fit: { x: number; y: number | null; lo: number | null; hi: number | null }[] | null;
  hist: { nx: number; ny: number; xe: number[]; ye: number[]; max: number; counts: Uint32Array } | null;
  n: number;
  dropped: number;
  /** the expression axis (scaleModel): values as plotted; -Infinity where the scale leaves a value out */
  yscale?: AxisScale;
  raw?: NumModel;
  /** cells the scale leaves out (at 0 on Log) */
  yDropped?: number;
}

const lg = (v: number) => (v > 0 ? Math.log10(v) : NaN);

/** The trend's model of a genes.trend result; `log`: x on a log axis (count columns, values <= 0 left out). */
export function numModel(r: GenesTrend, log: boolean): NumModel {
  const tx = log ? lg : (v: number) => v;
  const px = r.points_x ?? new Float32Array();
  const py = r.points_y ?? new Float32Array();
  const xs = new Float32Array(px.length);
  for (let i = 0; i < px.length; i++) xs[i] = tx(px[i]);
  const b = r.bins;
  const bins: NumBin[] = b.center.map((c, i) => ({ x0: tx(b.left[i]), x1: tx(b.right[i]), xc: tx(c), n: b.n[i], mean: b.mean[i], q1: b.q1[i], med: b.median[i], q3: b.q3[i], pct: b.pct_expressing[i] / 100 }));
  const fit = r.fit ? r.fit.x.map((x, i) => ({ x: tx(x), y: r.fit!.y[i], lo: r.fit!.lo[i], hi: r.fit!.hi[i] })) : null;
  let [xlo, xhi] = r.x_range.map(tx) as [number, number];
  if (!Number.isFinite(xlo)) xlo = Math.min(...bins.map((q) => q.x0).filter(Number.isFinite));
  if (!(xhi > xlo)) xhi = xlo + 1;
  let yhi = r.y_range[1];
  for (const q of bins) if (q.q3 > yhi) yhi = q.q3;
  if (fit) for (const f of fit) if (f.hi != null && f.hi > yhi) yhi = f.hi;
  const h = r.hist && r.hist_counts ? { nx: r.hist.nx, ny: r.hist.ny, xe: r.hist.x_edges.map(tx), ye: r.hist.y_edges, max: r.hist.max, counts: r.hist_counts } : null;
  return { kind: 'num', log, xs, ys: py, xlo, xhi, ylo: Math.min(0, r.y_range[0]), yhi, bins, fit, hist: h, n: r.n, dropped: r.n_dropped };
}

// ---------------------------------------------------------------- the expression scale

/** `v` on the expression scale: -Infinity where the scale leaves it out (marks clamp to the axis floor, cells skip). */
const ys = (s: AxisScale, v: number) => {
  const t = fwd(s, v);
  return Number.isNaN(t) && !Number.isNaN(v) ? -Infinity : t;
};

/** A model on the expression scale `s` (Linear: `m` itself). Statistics are monotone, so they move with the axis; a
 *  violin's density is per plotted unit (times dv/du), on the grid points the scale keeps; cells at values it leaves
 *  out (zeros on Log: n × (1 − fraction expressing)) are counted as dropped. */
export function scaleModel<M extends CatModel | NumModel>(m: M, s: AxisScale): M {
  if (s === 'linear') return m;
  const jac = (v: number) => Math.LN10 * (s === 'log' ? v : 1 + v);
  let lo = Infinity;
  let hi = -Infinity;
  const see = (t: number) => {
    if (!Number.isFinite(t)) return;
    if (t < lo) lo = t;
    if (t > hi) hi = t;
  };
  if (m.kind === 'cat') {
    let k0 = 0;
    while (k0 < m.grid.length && !Number.isFinite(fwd(s, m.grid[k0]))) k0++;
    const grid = Array.from({ length: m.grid.length - k0 }, (_, j) => fwd(s, m.grid[k0 + j]));
    grid.forEach(see);
    let wmax = 0;
    let dropped = 0;
    const units = m.units.map((u) => {
      const dens = new Float64Array(grid.length);
      let peak = 0;
      for (let j = 0; j < grid.length; j++) {
        dens[j] = u.dens[k0 + j] * jac(m.grid[k0 + j]);
        if (dens[j] > peak) peak = dens[j];
      }
      if (peak > wmax) wmax = peak;
      if (s === 'log') dropped += Math.round(u.n * (1 - u.pct));
      const t = { q1: ys(s, u.q1), med: ys(s, u.med), q3: ys(s, u.q3), tlo: ys(s, u.tlo), thi: ys(s, u.thi), p5: ys(s, u.p5), p95: ys(s, u.p95) };
      Object.values(t).forEach(see);
      const pts = u.pts.map((v) => ys(s, v));
      pts.forEach(see);
      return { ...u, ...t, pts, dens, peak };
    });
    see(fwd(s, m.yhi));
    return { ...m, units, grid, wmax: wmax || 1, ylo: lo <= hi ? lo : 0, yhi: lo <= hi ? hi : 1, yscale: s, raw: m, dropped } as M;
  }
  const n = m as NumModel;
  const y = new Float32Array(n.ys.length);
  for (let i = 0; i < y.length; i++) {
    y[i] = ys(s, n.ys[i]);
    see(y[i]);
  }
  let dropped = 0;
  const bins = n.bins.map((b) => {
    if (s === 'log') dropped += Math.round(b.n * (1 - b.pct));
    const t = { mean: ys(s, b.mean), q1: ys(s, b.q1), med: ys(s, b.med), q3: ys(s, b.q3) };
    if (b.n) Object.values(t).forEach(see);
    return { ...b, ...t };
  });
  const fit = n.fit ? n.fit.map((f) => ({ x: f.x, y: f.y == null ? null : ys(s, f.y), lo: f.lo == null ? null : ys(s, f.lo), hi: f.hi == null ? null : ys(s, f.hi) })) : null;
  if (fit) for (const f of fit) [f.y, f.lo, f.hi].forEach((v) => v != null && see(v));
  const hist = n.hist ? { ...n.hist, ye: n.hist.ye.map((v) => ys(s, v)) } : null;
  return { ...n, ys: y, bins, fit, hist, ylo: lo <= hi ? lo : 0, yhi: lo <= hi ? hi : 1, yscale: s, raw: n, yDropped: dropped } as M;
}

// ---------------------------------------------------------------- geometry

export interface CatGeo {
  kind: 'cat';
  split: boolean;
  slot: number;
  gslot: number;
  cw: number;
  x0: number;
  y0: number;
  y1: number;
  lab: number;
  t0: number;
  scroll: boolean;
  /** group labels at -45°, cut to this many px at most (the embed, when the slots would cut them short); absent: level */
  rot?: number;
}
export interface NumGeo {
  kind: 'num';
  cw: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  t0: number;
  t1: number;
}
export type GenesGeo = CatGeo | NumGeo;

/** The chart's geometry in a `W` x `H` box (the y axis column is apart): group slots 34-96 px (sub-slots 14-56 px with a
 *  0.7 sub-slot gap between groups), wider than the box: it scrolls. `fit` (the embed): no smallest slot, the groups
 *  always fit the width (labels cut, the tooltip names them). `lab` (labeledGeometry): the group labels' row height,
 *  their -45° cut (CatGeo.rot) and room kept left of the groups for the first labels (`pad`). */
export function geometry(m: CatModel | NumModel, W: number, H: number, fit = false, lab?: { h: number; rot: number; pad?: number }): GenesGeo {
  if (m.kind === 'cat') {
    const y0 = 14;
    const labH = lab?.h ?? LABEL_H;
    const y1 = H - 8 - CAT_TRACK_H - labH;
    const rot = lab ? { rot: lab.rot } : {};
    const pad = Math.min(lab?.pad ?? 0, W / 2);
    const Wg = W - pad;
    if (m.split) {
      const units = m.nG * (m.nS + SUB_GAP);
      const sw = fit ? Math.min(Wg / Math.max(1, units), MAX_SUB) : clamp(Wg / Math.max(1, units), MIN_SUB, MAX_SUB);
      const gs = sw * (m.nS + SUB_GAP);
      const cw = fit ? W : Math.max(W, Math.ceil(pad + gs * m.nG));
      return { kind: 'cat', split: true, slot: sw, gslot: gs, cw, x0: pad + Math.max(0, (Wg - gs * m.nG) / 2), y0, y1, lab: y1 + 6, t0: y1 + labH + 2, scroll: cw > W + 1, ...rot };
    }
    const n = m.units.length;
    const slot = fit ? Math.min(Wg / Math.max(1, n), MAX_SLOT) : clamp(Wg / Math.max(1, n), MIN_SLOT, MAX_SLOT);
    const cw = fit ? W : Math.max(W, Math.ceil(pad + slot * n));
    return { kind: 'cat', split: false, slot, gslot: slot, cw, x0: pad + Math.max(0, (Wg - slot * n) / 2), y0, y1, lab: y1 + 6, t0: y1 + labH + 2, scroll: cw > W + 1, ...rot };
  }
  const py1 = H - 6 - 40 - NUM_TRACK_H - 12;
  return { kind: 'num', cw: W, x0: 12, x1: W - 20, y0: 14, y1: py1, t0: py1 + 12, t1: py1 + 12 + NUM_TRACK_H };
}

/** The chart's geometry (geometry) with the group labels' rule, the app's and the embed's (cutLabel.ts slantOf): level
 *  while every slot keeps LEVEL_MIN_CHARS characters of its label, else all at -45°, the band as high as the longest
 *  (cut) label hangs, up to BAND_MAX_FRAC of `H`, and room left of the groups for the first labels to hang in whole.
 *  `ctx` measures (its font is set). */
export function labeledGeometry(ctx: Pick<CanvasRenderingContext2D, 'measureText' | 'font'>, th: GenesTheme, m: CatModel | NumModel, W: number, H: number, fit = false): GenesGeo {
  const G = geometry(m, W, H, fit);
  if (m.kind !== 'cat' || G.kind !== 'cat') return G;
  ctx.font = fontOf(th, 12, 600);
  const labels = G.split ? [...new Map(m.units.map((u) => [u.gi, u.label])).values()] : m.units.map((u) => u.label);
  const sl = slantOf(ctx, labels, G.gslot - 6, H);
  if (!sl) return G;
  // room left of the groups for the first labels to hang in, whole (their cut at sl.len): what the longest reaches
  // left of its slot's center, less the half slot it starts from (the slot without the room: a bound)
  // (scrolling slots: about the slot without it). That room is at most BAND_MAX_FRAC of the width, as the band is of
  // the height (overhangOf): past it the first labels are cut to the room left of them.
  const nSlots = G.split ? m.nG : m.units.length;
  const hang = sl.len * Math.SQRT1_2 + 4;
  const half = fit ? (W - Math.min(hang, BAND_MAX_FRAC * W)) / Math.max(1, nSlots) / 2 : G.gslot / 2;
  return geometry(m, W, H, fit, { h: sl.h, rot: sl.len, pad: overhangOf(hang - half, W) });
}

/** The room left of the first slot that -45° group labels take (`need` px): at most BAND_MAX_FRAC of the plot's
 *  width `W` (the labels' overhang capped as their band's height is), never negative. */
export const overhangOf = (need: number, W: number): number => Math.max(0, Math.min(Math.ceil(need), Math.floor(BAND_MAX_FRAC * W)));

/** Center of a unit (violin) `q`. */
export function unitX(G: CatGeo, u: CatUnit, q: number): number {
  return G.split ? G.x0 + u.gi * G.gslot + (SUB_GAP * G.slot) / 2 + (u.si + 0.5) * G.slot : G.x0 + (q + 0.5) * G.slot;
}

function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}

export function niceTicks(lo: number, hi: number, want: number): { ticks: number[]; step: number } {
  const raw = (hi - lo) / Math.max(1, want);
  const mag = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const r = raw / mag;
  const step = (r < 1.5 ? 1 : r < 3.5 ? 2 : r < 7.5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return { ticks: out, step };
}

export function tickText(v: number, step: number): string {
  const t = step >= 1 ? (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(0)) : v.toFixed(step >= 0.1 ? 1 : 2);
  return t.charAt(0) === '-' ? `−${t.slice(1)}` : t;
}
export const fmtN = (n: number) => Math.round(n).toLocaleString('en-US');
export const pctText = (p: number) => {
  const v = p * 100;
  return v > 0 && v < 1 ? '<1%' : `${Math.round(v)}%`;
};
export const valText = (v: number) => (Math.abs(v) >= 100 ? fmtN(v) : `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}`);

export interface YScale {
  lo: number;
  hi: number;
  /** tick values (plotted units); on a scaled axis their labels and the unlabeled minor ticks too */
  T: { ticks: number[]; step: number; labels?: string[]; minor?: number[] };
  /** plotted value to px; -Infinity (a value the scale leaves out) sits at the axis floor */
  Y: (v: number) => number;
  /** plotted value at px y (the crosshair) */
  V: (y: number) => number;
  scale: AxisScale;
}

export function yScale(m: CatModel | NumModel, G: GenesGeo): YScale {
  const s = m.yscale ?? 'linear';
  let lo: number;
  let hi: number;
  let T: YScale['T'];
  if (s === 'linear') {
    lo = Math.min(0, m.ylo);
    hi = m.yhi > lo ? m.yhi * 1.04 + (m.yhi - lo) * 0.02 : lo + 1;
    T = niceTicks(lo, hi, 5);
    hi = Math.max(hi, T.ticks[T.ticks.length - 1] ?? hi);
  } else {
    const span = m.yhi - m.ylo || 1;
    lo = m.ylo - span * 0.02;
    hi = m.yhi + span * 0.04;
    const tk = axisTicks(lo, hi, Math.max(40, G.y1 - G.y0), s, true);
    const major = tk.filter((t) => !t.minor);
    T = { ticks: major.map((t) => t.at), step: 1, labels: major.map((t) => t.label), minor: tk.filter((t) => t.minor).map((t) => t.at) };
  }
  const k = (G.y1 - G.y0) / (hi - lo || 1);
  return { lo, hi, T, scale: s, Y: (v) => G.y1 - ((v === -Infinity ? lo : v) - lo) * k, V: (y) => lo + (G.y1 - y) / k };
}

const LOG_TICKS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000];

/** A cheap deterministic jitter in [0, 1) (GenePlot.dc.html h01). */
export function h01(a: number, b: number): number {
  let x = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  x ^= x >>> 15;
  x = Math.imul(x, 0x2c1b3c6d);
  x ^= x >>> 12;
  return (x >>> 0) / 4294967296;
}

// ---------------------------------------------------------------- drawing

export const fontOf = (th: GenesTheme, px: number, w = 400) => `${w === 400 ? '' : `${w} `}${px}px ${th.font}`;

/** The fixed y-axis column: ticks, the rotated title "<gene> · <layer>", the X column beside the group labels, the
 *  track's label (by a category) or its ticks (along a number). Returns the expression ticks' label boxes (the hover
 *  pill hides the ones it covers). */
export function drawAxis(ctx: CanvasRenderingContext2D, th: GenesTheme, G: GenesGeo, Ys: YScale, title: string, x: string): Box[] {
  const labels: Box[] = [];
  const xr = AXIS_W - 8;
  ctx.font = fontOf(th, 11);
  ctx.fillStyle = th.axis;
  ctx.strokeStyle = th.axis;
  ctx.lineWidth = 1;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  Ys.T.ticks.forEach((t, k) => {
    const y = Math.round(Ys.Y(t)) + 0.5;
    if (y < G.y0 - 1 || y > G.y1 + 1) return;
    const text = Ys.T.labels?.[k] ?? tickText(t, Ys.T.step);
    ctx.fillText(text, xr - 6, y);
    labels.push(textBox(ctx.measureText(text).width, xr - 6, y, 'right', 'middle', 11));
    ctx.beginPath();
    ctx.moveTo(xr - 3, y);
    ctx.lineTo(xr + 1, y);
    ctx.stroke();
  });
  for (const t of Ys.T.minor ?? []) {
    const y = Math.round(Ys.Y(t)) + 0.5;
    if (y < G.y0 - 1 || y > G.y1 + 1) continue;
    ctx.beginPath();
    ctx.moveTo(xr - 1, y);
    ctx.lineTo(xr + 1, y);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(AXIS_W - 0.5, G.y0);
  ctx.lineTo(AXIS_W - 0.5, G.y1);
  ctx.stroke();
  ctx.save();
  ctx.translate(14, (G.y0 + G.y1) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.font = fontOf(th, 12, 500);
  ctx.fillText(title + scaleSuffix(Ys.scale), 0, 0);
  ctx.restore();
  ctx.font = fontOf(th, 12);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  if (G.kind === 'cat') {
    ctx.fillText(cutLabel(ctx, x, AXIS_W - 26), xr, G.lab);
    ctx.textBaseline = 'middle';
    ctx.fillText('% expressing', xr, G.t0 + 17);
  } else {
    ctx.font = fontOf(th, 11);
    ctx.textBaseline = 'middle';
    for (const [p, label] of [[1, '100%'], [0.5, '50%'], [0, '0']] as const) {
      const y = Math.round(G.t1 - p * (G.t1 - G.t0)) + 0.5;
      ctx.fillText(label, xr - 6, y);
      ctx.beginPath();
      ctx.moveTo(xr - 3, y);
      ctx.lineTo(xr + 1, y);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(AXIS_W - 0.5, G.t0);
    ctx.lineTo(AXIS_W - 0.5, G.t1);
    ctx.stroke();
  }
  return labels;
}

function roundBar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, 2);
  else ctx.rect(x, y, w, h);
  ctx.fill();
}

/** The chart's group labels as drawn, one plot's set told apart (cutLabels): level, each cut to its slot (`w` px); or
 *  at -45° (G.rot), cut to G.rot px and to the room left of its slot's center (`cx`). Measured bold (a hovered label). */
function groupCuts(ctx: CanvasRenderingContext2D, th: GenesTheme, G: CatGeo, items: { label: string; cx: number; w: number }[]): string[] {
  ctx.font = fontOf(th, 12, 600);
  return cutLabels(
    ctx,
    items.map((x) => x.label),
    items.map((x) => (G.rot ? Math.min(G.rot, (x.cx - 2) / Math.SQRT1_2) : x.w - 6)),
  );
}

/** A group's label `t` (cut: groupCuts) under its slot (`w` px wide, centered at `cx`): level, never "…" alone; or at
 *  -45° (G.rot), hanging down-left from the slot's center. */
function groupLabel(ctx: CanvasRenderingContext2D, G: CatGeo, t: string, cx: number, w: number) {
  if (G.rot) {
    if (t === '…') return;
    ctx.save();
    ctx.translate(cx, G.lab + 4);
    ctx.rotate(-Math.PI / 4);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(t, 0, 0);
    ctx.restore();
    return;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  if (t !== '…' && ctx.measureText(t).width <= w) ctx.fillText(t, cx, G.lab); // a fitted slot too thin (the embed)
}

/** Violins or strips by a category, the % expressing track; `hov` the unit under the pointer (-1: none). */
export function drawCat(ctx: CanvasRenderingContext2D, th: GenesTheme, m: CatModel, G: CatGeo, Ys: YScale, o: GenesDrawOpts, hov: number) {
  const Y = Ys.Y;
  const slot = G.slot;
  const strip = o.mark === 'strip';
  const hw = G.split ? Math.min(slot * 0.46, 26) : Math.min(slot * 0.42, 40);
  const hovG = hov >= 0 && m.units[hov] ? m.units[hov].gi : -1;
  /** violins with two Split by values: split violins (split.ts) */
  const halves = !strip && G.split && m.nS === 2;
  ctx.lineWidth = 1;
  ctx.strokeStyle = th.frame;
  for (const t of Ys.T.ticks) {
    const y = Math.round(Y(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(G.cw, y);
    ctx.stroke();
  }
  const cuts = G.split ? null : groupCuts(ctx, th, G, m.units.map((u, q) => ({ label: u.label, cx: Math.round(unitX(G, u, q)), w: slot })));
  m.units.forEach((u, q) => {
    const cx = Math.round(unitX(G, u, q));
    const col = u.color;
    if (q === hov) {
      ctx.fillStyle = th.hover;
      ctx.fillRect(cx - slot / 2, G.y0 - 6, slot, G.t0 + CAT_TRACK_H - G.y0 + 2);
      ctx.strokeStyle = th.frame;
      ctx.beginPath();
      for (const t of Ys.T.ticks) {
        const y = Math.round(Y(t)) + 0.5;
        ctx.moveTo(cx - slot / 2, y);
        ctx.lineTo(cx + slot / 2, y);
      }
      ctx.stroke();
    }
    const seed = q + 5;
    if (strip) {
      // the sampled cells (zeros included), jittered; a short median tick on a halo
      const jw = Math.min(slot * 0.62, 44);
      ctx.fillStyle = col;
      ctx.globalAlpha = 0.55;
      u.pts.forEach((v, i) => {
        if (!Number.isFinite(v)) return; // left out by the scale
        ctx.beginPath();
        ctx.arc(cx + (h01(i, seed) - 0.5) * jw, Y(v), 1.5, 0, 6.2832);
        ctx.fill();
      });
      ctx.globalAlpha = 1;
      const tw = Math.min(slot * 0.7, 30);
      const my = Math.round(Y(u.med)) + 0.5;
      ctx.lineCap = 'round';
      ctx.strokeStyle = th.halo;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(cx - tw / 2, my);
      ctx.lineTo(cx + tw / 2, my);
      ctx.stroke();
      ctx.strokeStyle = th.ink;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.lineCap = 'butt';
    } else {
      // two Split by values: split violins on the group's center line (the first value left), each half with its
      // own marks on its side; else one violin per slot
      const half = halves ? splitPlace(u.si, 2, 2 * slot) : null;
      const side = half ? half.side : 0;
      const vx = half ? Math.round(G.x0 + u.gi * G.gslot + G.gslot / 2) : cx;
      const vhw = half ? Math.min(half.hw, 52) : hw;
      // violin: expressing cells; width = density (it integrates to the fraction expressing), or each to its own peak
      if (u.peak > 0 && m.grid.length > 1) {
        const wOf = (d: number) => (o.width === 'equal' ? d / u.peak : d / m.wmax) * vhw;
        violinPath(ctx, vx, 1, m.grid.length, (j) => wOf(u.dens[j]), (j) => Y(m.grid[j]), side);
        ctx.fillStyle = col;
        ctx.globalAlpha = o.points ? 0.3 : 0.88;
        ctx.fill();
        ctx.globalAlpha = 1;
        if (o.points) {
          ctx.strokeStyle = col;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
      if (o.points) {
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.6;
        const jw = half ? vhw * 0.9 : Math.min(slot * 0.56, 48);
        u.pts.forEach((v, i) => {
          if (!Number.isFinite(v)) return;
          ctx.beginPath();
          ctx.arc(half ? vx + side * h01(i, seed) * jw : cx + (h01(i, seed) - 0.5) * jw, Y(v), 1.4, 0, 6.2832);
          ctx.fill();
        });
        ctx.globalAlpha = 1;
      }
      if (o.box) {
        // all cells, zeros included: whiskers, IQR bar, median dot
        const wlo = o.whisk === 'pct' ? u.p5 : u.tlo;
        const whi = o.whisk === 'pct' ? u.p95 : u.thi;
        const bw0 = half ? 3 : G.split ? 4 : 5;
        const mx = vx + side * Math.min(5, vhw * 0.25);
        ctx.strokeStyle = th.ink;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(mx + 0.5, Y(wlo));
        ctx.lineTo(mx + 0.5, Y(whi));
        ctx.stroke();
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = th.ink;
        ctx.fillRect(mx - bw0 / 2, Y(u.q3), bw0, Math.max(1.5, Y(u.q1) - Y(u.q3)));
        ctx.globalAlpha = 1;
        ctx.fillStyle = th.halo;
        ctx.beginPath();
        ctx.arc(mx, Y(u.med), G.split ? 1.8 : 2.2, 0, 6.2832);
        ctx.fill();
        ctx.strokeStyle = th.ink;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
    if (!G.split) {
      ctx.font = fontOf(th, 12, q === hov ? 600 : 400);
      ctx.fillStyle = th.ink;
      groupLabel(ctx, G, cuts![q], cx, slot);
    }
    // % expressing: the value when the slot has room, then a small bar in the group color on a gray track
    const bw = Math.min(slot * 0.7, 44);
    ctx.font = fontOf(th, 11);
    ctx.fillStyle = th.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    if (slot >= 28) ctx.fillText(pctText(u.pct), cx, G.t0 + 2);
    ctx.fillStyle = th.track;
    roundBar(ctx, cx - bw / 2, G.t0 + 20, bw, 4);
    if (u.pct > 0) {
      ctx.fillStyle = col;
      roundBar(ctx, cx - bw / 2, G.t0 + 20, Math.max(2, bw * u.pct), 4);
    }
  });
  if (G.split) {
    // X group labels once per group, a faint divider between groups
    const firsts = [...new Map(m.units.map((u) => [u.gi, u])).values()];
    const gcuts = groupCuts(ctx, th, G, firsts.map((u) => ({ label: u.label, cx: G.x0 + u.gi * G.gslot + G.gslot / 2, w: G.gslot })));
    firsts.forEach((u, k) => {
      const gx = G.x0 + u.gi * G.gslot;
      ctx.font = fontOf(th, 12, u.gi === hovG ? 600 : 400);
      ctx.fillStyle = th.ink;
      groupLabel(ctx, G, gcuts[k], gx + G.gslot / 2, G.gslot);
      if (u.gi > 0) {
        ctx.strokeStyle = th.frame;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(gx) + 0.5, G.y0);
        ctx.lineTo(Math.round(gx) + 0.5, G.y1);
        ctx.stroke();
      }
    });
  }
  ctx.strokeStyle = th.frame;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, G.t0 - 1.5);
  ctx.lineTo(G.cw, G.t0 - 1.5);
  ctx.stroke();
}

/** The x position of value `v` (already log10 when the axis is). */
export const numX = (m: NumModel, G: NumGeo) => (v: number) => G.x0 + ((v - m.xlo) / (m.xhi - m.xlo || 1)) * (G.x1 - G.x0);

/** The trend: cells (points or the 2D histogram), the fit and band, the bins' mean and IQR, the axes, the % track. */
export function drawNum(ctx: CanvasRenderingContext2D, th: GenesTheme, m: NumModel, G: NumGeo, Ys: YScale, o: GenesDrawOpts, xName: string, hov: number) {
  const Y = Ys.Y;
  const X = numX(m, G);
  const TY = (p: number) => G.t1 - p * (G.t1 - G.t0);
  const XT = m.log
    ? { ticks: LOG_TICKS.map(Math.log10).filter((t) => t >= m.xlo && t <= m.xhi), step: 1 }
    : niceTicks(m.xlo, m.xhi, Math.max(3, Math.round((G.x1 - G.x0) / 110)));
  const xText = (t: number) => (m.log ? fmtN(Math.pow(10, t)) : tickText(t, XT.step));
  ctx.lineWidth = 1;
  ctx.strokeStyle = th.frame;
  for (const t of Ys.T.ticks) {
    const y = Math.round(Y(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(G.x0, y);
    ctx.lineTo(G.x1, y);
    ctx.stroke();
  }
  for (const p of [0, 0.5, 1]) {
    const y = Math.round(TY(p)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(G.x0, y);
    ctx.lineTo(G.x1, y);
    ctx.stroke();
  }
  if (hov >= 0 && m.bins[hov]) {
    const hb = m.bins[hov];
    ctx.fillStyle = th.hover;
    ctx.fillRect(X(hb.x0), G.y0, Math.max(1, X(hb.x1) - X(hb.x0)), G.t1 - G.y0);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(G.x0 - 4, G.y0 - 4, G.x1 - G.x0 + 8, G.y1 - G.y0 + 8);
  ctx.clip();
  if (o.cellsAs === 'density' && m.hist) {
    // the 2D histogram of all the cells used, shaded by log count
    const h = m.hist;
    const lmax = Math.log(1 + (h.max || 1));
    ctx.fillStyle = th.ink;
    for (let i = 0; i < h.nx; i++) {
      const xa = X(h.xe[i]);
      const xb = X(h.xe[i + 1]);
      if (!Number.isFinite(xa) || !Number.isFinite(xb)) continue;
      for (let j = 0; j < h.ny; j++) {
        const c = h.counts[i * h.ny + j];
        if (!c || !Number.isFinite(h.ye[j])) continue;
        ctx.globalAlpha = 0.07 + (0.5 * Math.log(1 + c)) / lmax;
        const ya = Y(h.ye[j + 1]);
        ctx.fillRect(xa, ya, Math.max(1, xb - xa), Math.max(1, Y(h.ye[j]) - ya));
      }
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = th.point;
    ctx.globalAlpha = clamp(0.5 * Math.sqrt(600 / Math.max(1, m.xs.length)), 0.18, 0.6);
    for (let p = 0; p < m.xs.length; p++) {
      if (!Number.isFinite(m.xs[p]) || !Number.isFinite(m.ys[p])) continue;
      ctx.beginPath();
      ctx.arc(X(m.xs[p]), Y(m.ys[p]), 1.5, 0, 6.2832);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  if (m.fit) {
    // runs of the fit between sclab's gaps
    const runs: { x: number; y: number; lo: number | null; hi: number | null }[][] = [];
    let run: { x: number; y: number; lo: number | null; hi: number | null }[] = [];
    for (const f of m.fit) {
      if (f.y == null || !Number.isFinite(f.x)) {
        if (run.length) runs.push(run);
        run = [];
      } else run.push({ x: f.x, y: f.y, lo: f.lo, hi: f.hi });
    }
    if (run.length) runs.push(run);
    const fitCol = th.cat[0];
    for (const rn of runs) {
      if (rn.length < 2) continue;
      if (o.band && rn.every((f) => f.lo != null && f.hi != null)) {
        ctx.beginPath();
        rn.forEach((f, j) => (j ? ctx.lineTo(X(f.x), Y(f.hi!)) : ctx.moveTo(X(f.x), Y(f.hi!))));
        for (let j = rn.length - 1; j >= 0; j--) ctx.lineTo(X(rn[j].x), Y(rn[j].lo!));
        ctx.closePath();
        ctx.fillStyle = fitCol;
        ctx.globalAlpha = 0.16;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      rn.forEach((f, j) => (j ? ctx.lineTo(X(f.x), Y(f.y)) : ctx.moveTo(X(f.x), Y(f.y))));
      ctx.strokeStyle = th.halo;
      ctx.lineWidth = 4;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.strokeStyle = fitCol;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  m.bins.forEach((b, k) => {
    if (!b.n || !Number.isFinite(b.xc)) return;
    const x = X(b.xc);
    ctx.strokeStyle = th.halo;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, Y(b.q1));
    ctx.lineTo(x, Y(b.q3));
    ctx.stroke();
    ctx.strokeStyle = th.ink;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.75;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = th.halo;
    ctx.beginPath();
    ctx.arc(x, Y(b.mean), k === hov ? 5.5 : 4.5, 0, 6.2832);
    ctx.fill();
    ctx.fillStyle = th.ink;
    ctx.beginPath();
    ctx.arc(x, Y(b.mean), k === hov ? 4 : 3, 0, 6.2832);
    ctx.fill();
  });
  ctx.restore();
  // x axis under the panel (ticks) and under the track (ticks, values, title)
  ctx.strokeStyle = th.axis;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(G.x0, G.y1 + 0.5);
  ctx.lineTo(G.x1, G.y1 + 0.5);
  ctx.moveTo(G.x0, G.t1 + 0.5);
  ctx.lineTo(G.x1, G.t1 + 0.5);
  ctx.stroke();
  ctx.font = fontOf(th, 11);
  ctx.fillStyle = th.axis;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const t of XT.ticks) {
    const x = Math.round(X(t)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, G.y1);
    ctx.lineTo(x, G.y1 + 4);
    ctx.moveTo(x, G.t1);
    ctx.lineTo(x, G.t1 + 4);
    ctx.stroke();
    ctx.fillText(xText(t), x, G.t1 + 6);
  }
  ctx.font = fontOf(th, 12, 500);
  ctx.fillText(xName + (m.log ? ' (log)' : ''), (G.x0 + G.x1) / 2, G.t1 + 22);
  // % expressing per bin: a line with dots, a light area under it
  const live = m.bins.filter((b) => b.n && Number.isFinite(b.xc));
  if (live.length) {
    ctx.beginPath();
    ctx.moveTo(X(live[0].xc), TY(0));
    for (const b of live) ctx.lineTo(X(b.xc), TY(b.pct));
    ctx.lineTo(X(live[live.length - 1].xc), TY(0));
    ctx.closePath();
    ctx.fillStyle = th.ink;
    ctx.globalAlpha = 0.07;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    live.forEach((b, j) => (j ? ctx.lineTo(X(b.xc), TY(b.pct)) : ctx.moveTo(X(b.xc), TY(b.pct))));
    ctx.strokeStyle = th.axis;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
    m.bins.forEach((b, k) => {
      if (!b.n || !Number.isFinite(b.xc)) return;
      ctx.fillStyle = th.halo;
      ctx.beginPath();
      ctx.arc(X(b.xc), TY(b.pct), k === hov ? 4.5 : 3.5, 0, 6.2832);
      ctx.fill();
      ctx.fillStyle = th.axis;
      ctx.beginPath();
      ctx.arc(X(b.xc), TY(b.pct), k === hov ? 3 : 2.2, 0, 6.2832);
      ctx.fill();
    });
  }
  ctx.font = fontOf(th, 11);
  ctx.fillStyle = th.axis;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('% expressing', G.x0 + 4, G.t0 + 2);
}

// ---------------------------------------------------------------- hover

/** The unit (by a category) or bin (along a number) at chart position (x, y); -1: none. */
export function hitAt(m: CatModel | NumModel, G: GenesGeo, x: number, y: number): number {
  if (m.kind === 'cat' && G.kind === 'cat') {
    if (y < G.y0 - 6) return -1;
    // a -45° label hangs down-left from its slot's center: along it, the slot it starts from
    if (G.rot && y > G.lab + 4) x += y - G.lab - 4;
    if (G.split) {
      const gq = Math.floor((x - G.x0) / G.gslot);
      const sq = Math.floor((x - G.x0 - gq * G.gslot - (SUB_GAP * G.slot) / 2) / G.slot);
      return m.units.findIndex((u) => u.gi === gq && u.si === sq);
    }
    const q = Math.floor((x - G.x0) / G.slot);
    return q >= 0 && q < m.units.length ? q : -1;
  }
  if (m.kind === 'num' && G.kind === 'num') {
    if (x < G.x0 || x > G.x1) return -1;
    const v = m.xlo + ((x - G.x0) / (G.x1 - G.x0)) * (m.xhi - m.xlo);
    return m.bins.findIndex((b, k) => v >= b.x0 && (v < b.x1 || k === m.bins.length - 1));
  }
  return -1;
}

/** The tooltip of unit or bin `i`, in the plots' shared layout (HoverReadout): the group or bin as the head line, then
 *  label and value rows ("median 2.41", "n 1,180", "IQR 1.20–3.40", "expressing 42%"). */
export function tipOf(
  mm: CatModel | NumModel,
  i: number,
  x: string,
  split: string,
  strip: boolean,
  fitName = 'LOESS',
): { head: string; rows: { label: string; value: string }[]; line?: string } | null {
  // the values in their own units
  const m: CatModel | NumModel = mm.raw ?? mm;
  if (m.kind === 'cat') {
    const u = m.units[i];
    if (!u) return null;
    const head = `${x} ${u.label}${m.split ? ` · ${split} ${u.slab}` : ''}`;
    const rows = [
      { label: 'median', value: valText(u.med) },
      { label: 'n', value: fmtN(u.n) },
      ...(strip ? [] : [{ label: 'IQR', value: `${valText(u.q1)}–${valText(u.q3)}` }]),
      { label: 'expressing', value: pctText(u.pct) },
    ];
    return { head, rows };
  }
  const b = m.bins[i];
  if (!b) return null;
  const bx = (v: number) => (m.log ? fmtN(Math.pow(10, v)) : valText(v));
  const head = `${x} ${bx(b.x0)}–${bx(b.x1)}`;
  if (!b.n) return { head, rows: [], line: 'No cells' };
  const rows = [
    { label: 'mean', value: valText(b.mean) },
    { label: 'n', value: fmtN(b.n) },
    { label: 'IQR', value: `${valText(b.q1)}–${valText(b.q3)}` },
    { label: 'expressing', value: pctText(b.pct) },
  ];
  if (m.fit && m.fit.length) {
    let best = m.fit[0];
    for (const f of m.fit) if (Math.abs(f.x - b.xc) < Math.abs(best.x - b.xc)) best = f;
    if (best.y != null) rows.push({ label: fitName, value: valText(best.y) });
  }
  return { head, rows };
}
