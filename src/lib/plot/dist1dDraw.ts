// Drawing of the 1D plot (Plot.dc.html draw1D) on a 2D canvas: ungrouped a histogram or a density in the neutral point
// grey, the value axis horizontal; grouped violins or strips in the category colors, groups along the horizontal axis
// in legend order and the value vertical (many groups wrap into rows sharing the value scale). A range selection shows
// as a light ink band with its end values; the selected cells (`cells`, any selection; else the band's) are drawn ink,
// and on violins each violin becomes a gray outline with the selected cells' violin inside (same density scale).
// Strips take the Color by encoded as the 2D plot encodes its color (`color`: encode.ts slots and draw order); with a
// selection the other points are gray 9 behind, the selected ones keep their colors (plain points: the selection color).
// Violins take a Split by (split.ts): each group's sub-groups in their level's category color, split halves for 2 levels,
// dodged for more, a median tick under 3 cells, a gap for an empty combination.
// The same routine draws the screen and the PNG export (`scale` device px per CSS px).
import type { PlotTheme } from './colormaps';
import { slotColors, UNUSED_ALPHA, type Encoded } from './encode';
import { autoBins, drawRank, extent, groupSelection, groupStats, histogram, jitter, kde, padRange, stripOrder, VIOLIN_GRID, rangeText, type GroupSelection, type GroupStats } from './dist1d';
import { axisTicks } from './ticks';
import type { AxisScale } from './scale';
import { textBox, type AxisLabels } from './labelBoxes';
import { splitCodes, splitLevelAt, splitPlace, SPLIT_SMALL_N, violinPath } from './split';
import { cutLabel, cutLabels, slantOf } from './cutLabel';

export { cutLabel };

export interface DistInput {
  /** values as plotted (the scale applied: log10 on Log), NaN missing or left out by the scale */
  values: Float32Array;
  scale: AxisScale;
  /** grouped: category code per cell (codes ≥ categories.length: left out) */
  group: { codes: ArrayLike<number>; categories: string[] } | null;
  /** grouped violins: Split by, the second category (split violins for 2 values, dodged for more) */
  split?: { codes: ArrayLike<number>; categories: string[] } | null;
}

/** Split by: the sub-groups (group × level, `code` = group code × nS + level), which ones each group has (indices
 *  into `units`, by group code), and their selected shares for the selection `cells` they were computed from. */
export interface DistSplit {
  nS: number;
  units: GroupStats[];
  byGroup: Map<number, number[]>;
  selected?: { cells: Uint8Array; units: GroupSelection[] };
}

/** What is computed once per data (not per frame): the value range and the groups. */
export interface DistModel {
  input: DistInput;
  lo: number;
  hi: number;
  groups: GroupStats[] | null;
  /** the whole density (ungrouped), computed on first use */
  density?: ReturnType<typeof kde>;
  /** the selected cells' violins per group (index as `groups`), for the selection `cells` they were computed from */
  selected?: { cells: Uint8Array; groups: GroupSelection[] };
  /** violins split by a second category */
  split?: DistSplit | null;
  /** strips: each group's points (strided) in the draw order of the encoding `enc` (cached per encoding) */
  strip?: { enc: Encoded | null; pts: Uint32Array[] };
}

/** Each group's strip points (at most STRIP_MAX, strided), in the draw order of `enc` (the 2D plot's: categories in a
 *  fixed shuffle with highlighted ones last, numbers low to high; no encoding: index order). Cached on the model. */
export function stripPoints(m: DistModel, enc: Encoded | null): Uint32Array[] {
  if (!m.groups) return [];
  if (m.strip && m.strip.enc === enc) return m.strip.pts;
  const rank = enc && enc.order.length === m.input.values.length ? drawRank(enc.order) : null;
  const pts = m.groups.map((g) => stripOrder(g.idx, STRIP_MAX, rank));
  m.strip = { enc, pts };
  return pts;
}

/** The groups' selected shares for the selection `cells` (cached on the model while the selection is the same array). */
export function groupSelections(m: DistModel, cells: Uint8Array): GroupSelection[] {
  if (!m.groups) return [];
  if (m.selected?.cells !== cells) m.selected = { cells, groups: m.groups.map((g) => groupSelection(m.input.values, g, cells)) };
  return m.selected.groups;
}

/** Per category code: the group's cells in the selection and in all (finite values); null without a grouped plot. */
export function selectedCounts(m: DistModel, cells: Uint8Array): Map<number, { n: number; of: number }> | null {
  if (!m.groups || cells.length !== m.input.values.length) return null;
  const sel = groupSelections(m, cells);
  return new Map(m.groups.map((g, q) => [g.code, { n: sel[q].n, of: g.n }]));
}

export function distModel(input: DistInput): DistModel | null {
  const r = extent(input.values);
  if (!r) return null;
  const [lo, hi] = padRange(r);
  const groups = input.group ? groupStats(input.values, input.group.codes, input.group.categories.length) : null;
  let split: DistSplit | null = null;
  if (input.group && input.split) {
    const nG = input.group.categories.length;
    const nS = input.split.categories.length;
    const units = groupStats(input.values, splitCodes(input.group.codes, nG, input.split.codes, nS), nG * nS);
    const byGroup = new Map<number, number[]>();
    units.forEach((u, k) => {
      const g = Math.floor(u.code / nS);
      const list = byGroup.get(g);
      if (list) list.push(k);
      else byGroup.set(g, [k]);
    });
    split = { nS, units, byGroup };
  }
  return { input, lo, hi, groups, split };
}

/** Split by: the sub-groups' selected shares for the selection `cells` (cached while the selection is the same array). */
export function unitSelections(sp: DistSplit, values: Float32Array, cells: Uint8Array): GroupSelection[] {
  if (sp.selected?.cells !== cells) sp.selected = { cells, units: sp.units.map((u) => groupSelection(values, u, cells)) };
  return sp.selected.units;
}

export interface DistOptions {
  hist: 'hist' | 'density';
  bins: string;
  gkind: 'violin' | 'strip';
  /** category codes highlighted from the legend (others grey): the groups, or with Split by the levels */
  highlight: number[];
  /** the selected range or the one being dragged (plotted units) */
  band: [number, number] | null;
  /** the selected cells (1 = in; the shared selection), drawn ink; null: the band's cells */
  cells?: Uint8Array | null;
  theme: PlotTheme;
  /** px kept free on the right (the legend) */
  right: number;
  /** strips: the points' colors and draw order (the 2D plot's encoding of the Color by: the group column, a column, a
   *  gene, or none); null: the group colors */
  color?: Encoded | null;
  /** the embed's look (all optional; the app leaves them out): every group in one row (labels cut to their slot);
   *  axis titles (x: the value or the group column, y: the value or `Cells`); `pale`: violins a light fill with an
   *  outline and no marks, histogram bars in the first category color */
  oneRow?: boolean;
  titles?: { x: string; y: string };
  pale?: boolean;
}

/** Strip points as drawn (CSS px), in draw order (the last on top): for the hover. */
export interface StripHits {
  x: Float32Array;
  y: Float32Array;
  /** the cell of each point */
  i: Uint32Array;
  n: number;
}

/** Where the value axis is (for turning a pointer into a value): horizontal, or one row of groups per band. */
export type DistGeometry =
  | {
      kind: 'h';
      x0: number;
      x1: number;
      y0: number;
      y1: number;
      lo: number;
      hi: number;
      /** a histogram's bins: equal in plotted units (log-spaced on a log axis) over [lo, hi], cells per bin */
      bins: Float64Array | null;
      /** the tick labels as drawn (the hover pills hide the ones they cover) */
      labels: AxisLabels;
    }
  | {
      kind: 'g';
      x0: number;
      x1: number;
      rows: { y0: number; y1: number }[];
      lo: number;
      hi: number;
      /** the groups' slots: width, slots per row, the category code in each (legend order) */
      slot: number;
      per: number;
      codes: number[];
      /** the tick labels as drawn (the hover pills hide the ones they cover) */
      labels: AxisLabels;
      /** strips: the points as drawn */
      points?: StripHits;
      /** Split by: levels per group (0: none) */
      nSplit?: number;
      /** the group labels' band under each row (px) and whether they are at -45° (cutLabel.ts slantOf) */
      labH?: number;
      rot?: boolean;
    };

const MARGIN = { l: 52, r: 16, t: 10, b: 24 };
const GROUP_W = 52;
const ROW_MIN = 150;
const LABEL_H = 24;
/** -45° group labels start this far under their row */
const ROT_DY = 10;
export const STRIP_MAX = 700;

/** Height the grouped plot needs in a w × h box (rows of at most 150 px make the box scroll). */
export function distHeight(m: DistModel, w: number, h: number, right: number, oneRow = false): number {
  if (!m.groups || oneRow) return h;
  const av = Math.max(60, w - MARGIN.l - right);
  const per = Math.max(1, Math.floor(av / GROUP_W));
  const rows = Math.ceil(m.groups.length / per) || 1;
  return Math.max(h, Math.ceil(8 + rows * ROW_MIN));
}

const font = (t: PlotTheme, bold = false) => `${bold ? '600 ' : ''}${t.fsSm - 1}px ${t.font}`;
/** room the axis titles take (left, bottom) */
const TITLE_W = 14;

/** The axis titles (DistOptions.titles): x centered under [x0, x1], y turned along [y0, y1]. */
function titles(ctx: CanvasRenderingContext2D, t: PlotTheme, o: DistOptions, x0: number, x1: number, y0: number, y1: number, h: number) {
  if (!o.titles) return;
  ctx.fillStyle = t.muted;
  ctx.font = `${t.fsSm}px ${t.font}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(o.titles.x, (x0 + x1) / 2, h - 2);
  ctx.save();
  ctx.translate(12, (y0 + y1) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = 'middle';
  ctx.fillText(o.titles.y, 0, 0);
  ctx.restore();
}

/** Draw the plot in a w × h CSS px area of `ctx` (the transform is set from `scale`); returns its geometry. */
export function drawDist(ctx: CanvasRenderingContext2D, m: DistModel, w: number, h: number, scale: number, o: DistOptions): DistGeometry {
  const t = o.theme;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, w, h);
  return m.groups ? drawGroups(ctx, m, m.groups, w, h, o) : drawSingle(ctx, m, w, h, o);
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

/** A band end: an ink line on a halo. */
function edge(ctx: CanvasRenderingContext2D, t: PlotTheme, x0: number, y0: number, x1: number, y1: number) {
  ctx.strokeStyle = t.halo;
  ctx.lineWidth = 4;
  line(ctx, x0, y0, x1, y1);
  ctx.strokeStyle = t.overlay;
  ctx.lineWidth = 1.5;
  line(ctx, x0, y0, x1, y1);
}

/** A value tag on a halo box. */
function tag(ctx: CanvasRenderingContext2D, t: PlotTheme, text: string, x: number, y: number, align: CanvasTextAlign) {
  ctx.font = font(t);
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(text).width;
  const bx = align === 'right' ? x - tw - 3 : align === 'center' ? x - tw / 2 - 3 : x - 3;
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = t.halo;
  ctx.fillRect(bx, y - 7, tw + 6, 14);
  ctx.globalAlpha = 1;
  ctx.fillStyle = t.overlay;
  ctx.fillText(text, x, y);
}

function drawSingle(ctx: CanvasRenderingContext2D, m: DistModel, w: number, h: number, o: DistOptions): DistGeometry {
  const t = o.theme;
  const { values, scale } = m.input;
  const { lo, hi } = m;
  const tw = o.titles ? TITLE_W : 0;
  const x0 = MARGIN.l + tw;
  const x1 = Math.max(x0 + 20, w - MARGIN.r - o.right);
  const y0 = MARGIN.t;
  const y1 = Math.max(y0 + 20, h - MARGIN.b - tw);
  const X = (v: number) => x0 + ((v - lo) / (hi - lo)) * (x1 - x0);
  const band = o.band;
  const cells = o.cells && o.cells.length === values.length ? o.cells : null;
  /** the selected part drawn ink over the rest (grey) */
  const marked = !!band || !!cells;
  let series: Float64Array;
  let sel: Float64Array | null = null;
  const density = o.hist === 'density';
  const G = 161;
  if (density) {
    m.density ??= kde(values, lo, hi, G);
    series = m.density.y;
    if (cells) {
      const idx: number[] = [];
      for (let i = 0; i < cells.length; i++) if (cells[i]) idx.push(i);
      sel = kde(values, lo, hi, G, m.density.bw, idx, m.density.n).y;
    } else if (band)
      sel = series.map((y, k) => {
        const x = lo + ((hi - lo) * k) / (G - 1);
        return x >= band[0] && x <= band[1] ? y : 0;
      });
  } else {
    const nb = o.bins === 'auto' ? autoBins(values) : Number(o.bins) || 10;
    const hs = histogram(values, lo, hi, nb, cells ? null : band, cells);
    series = hs.counts;
    sel = hs.sel;
  }
  let smax = 0;
  for (const v of series) if (v > smax) smax = v;
  const cmax = smax * 1.05 || 1;
  const Y = (c: number) => y1 - (c / cmax) * (y1 - y0);
  // grid and the count (or density) axis
  ctx.font = font(t);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  const fs = t.fsSm - 1;
  const labels: AxisLabels = { x: [], y: [] };
  for (const tk of axisTicks(0, cmax, y1 - y0, 'linear', true)) {
    const y = Math.round(Y(tk.at)) + 0.5;
    ctx.strokeStyle = t.frame;
    line(ctx, x0, y, x1, y);
    ctx.fillStyle = t.axis;
    ctx.fillText(tk.label, x0 - 8, y);
    labels.y.push(textBox(ctx.measureText(tk.label).width, x0 - 8, y, 'right', 'middle', fs));
  }
  if (band) {
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = t.overlay;
    ctx.fillRect(Math.min(X(band[0]), X(band[1])), y0, Math.abs(X(band[1]) - X(band[0])), y1 - y0);
    ctx.globalAlpha = 1;
  }
  if (density) {
    const GX = (k: number) => x0 + ((x1 - x0) * k) / (G - 1);
    const area = (ys: Float64Array, fill: string, alpha: number) => {
      ctx.beginPath();
      ctx.moveTo(GX(0), y1);
      ys.forEach((y, k) => ctx.lineTo(GX(k), Y(y)));
      ctx.lineTo(GX(G - 1), y1);
      ctx.closePath();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.globalAlpha = 1;
    };
    area(series, marked ? t.na : t.point, marked ? 0.55 : 0.28);
    if (sel) area(sel, t.overlay, 0.85);
    ctx.beginPath();
    series.forEach((y, k) => (k ? ctx.lineTo(GX(k), Y(y)) : ctx.moveTo(GX(k), Y(y))));
    ctx.strokeStyle = marked ? t.point : t.axis;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
  } else {
    const bw = (x1 - x0) / series.length;
    const gap = bw > 4 ? 1 : 0;
    const rad = Math.min(2, bw / 3);
    const bar = (k: number, c: number, fill: string) => {
      if (c <= 0) return;
      const x = x0 + k * bw + gap / 2;
      const y = Y(c);
      const ww = Math.max(0.5, bw - gap);
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(x, y1);
      ctx.lineTo(x, y + rad);
      ctx.quadraticCurveTo(x, y, x + rad, y);
      ctx.lineTo(x + ww - rad, y);
      ctx.quadraticCurveTo(x + ww, y, x + ww, y + rad);
      ctx.lineTo(x + ww, y1);
      ctx.closePath();
      ctx.fill();
    };
    if (o.pale && !marked) ctx.globalAlpha = 0.85;
    series.forEach((c, k) => bar(k, c, marked ? t.na : o.pale ? t.cat[0] : t.point));
    ctx.globalAlpha = 1;
    if (sel) sel.forEach((c, k) => bar(k, c, t.overlay));
  }
  if (band) {
    const a = X(band[0]);
    const b = X(band[1]);
    edge(ctx, t, a, y0, a, y1);
    edge(ctx, t, b, y0, b, y1);
    tag(ctx, t, rangeText(band[0], scale), a - 4, y0 + 8, 'right');
    tag(ctx, t, rangeText(band[1], scale), b + 4, y0 + 8, 'left');
  }
  // the value axis
  ctx.strokeStyle = t.axis;
  ctx.lineWidth = 1;
  line(ctx, x0, y1 + 0.5, x1, y1 + 0.5);
  ctx.font = font(t);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = t.axis;
  for (const tk of axisTicks(lo, hi, x1 - x0, scale, false)) {
    const x = Math.round(X(tk.at)) + 0.5;
    line(ctx, x, y1, x, y1 + (tk.minor ? 2 : 4));
    if (tk.minor) continue;
    ctx.fillText(tk.label, x, y1 + 6);
    labels.x.push(textBox(ctx.measureText(tk.label).width, x, y1 + 6, 'center', 'top', fs));
  }
  titles(ctx, t, o, x0, x1, y0, y1, h);
  return { kind: 'h', x0, x1, y0, y1, lo, hi, bins: density ? null : series, labels };
}

function drawGroups(ctx: CanvasRenderingContext2D, m: DistModel, groups: GroupStats[], w: number, h: number, o: DistOptions): DistGeometry {
  const t = o.theme;
  const { values, scale, group } = m.input;
  const { lo, hi } = m;
  const hl = new Set(o.highlight);
  const band = o.band;
  const cells = o.cells && o.cells.length === values.length ? o.cells : null;
  const marked = !!band || !!cells;
  const tw = o.titles ? TITLE_W : 0;
  const ml = MARGIN.l + tw;
  const av = Math.max(60, w - ml - o.right);
  let per = o.oneRow ? Math.max(1, groups.length) : Math.max(1, Math.floor(av / GROUP_W));
  const nRows = Math.ceil(groups.length / per) || 1;
  per = Math.ceil(groups.length / nRows) || 1;
  const slot = Math.min(av / per, 180);
  const rowH = o.oneRow ? h - 8 - tw : Math.max(ROW_MIN, (h - 8) / nRows);
  // few groups: the block (with its value axis) is centered in the space left of the legend
  const gx0 = ml + Math.max(0, (av - per * slot) / 2);
  const gx1 = gx0 + per * slot;
  const cats = group?.categories ?? [];
  const names = groups.map((g) => cats[g.code] ?? String(g.code));
  // the group labels: level while every slot keeps 6 characters of its label, else all at -45° in a band up to 30% of
  // a row's height (the embed's rule, cutLabel.ts slantOf); measured bold, as a highlighted label is drawn
  ctx.font = font(t, true);
  const sl = slot >= 14 ? slantOf(ctx, names, slot - 6, rowH) : null;
  // the labels as drawn, the plot's set told apart (cutLabels): at -45° each cut to the band and to the room left of
  // its slot's center, level to its slot
  const cuts = sl
    ? cutLabels(ctx, names, names.map((_, q) => Math.min(sl.len, (gx0 + ((q % per) + 0.5) * slot - 2) / Math.SQRT1_2)))
    : slot >= 14
      ? cutLabels(ctx, names, slot - 6)
      : null;
  const labH = sl ? Math.max(LABEL_H, sl.h) : LABEL_H;
  const rows = Array.from({ length: nRows }, (_, r) => ({ y0: 8 + r * rowH + 6, y1: 8 + (r + 1) * rowH - labH }));
  const ticks = axisTicks(lo, hi, Math.max(40, rows[0].y1 - rows[0].y0), scale, true);
  const YR = (row: { y0: number; y1: number }, v: number) => row.y1 - ((v - lo) / (hi - lo)) * (row.y1 - row.y0);
  ctx.lineWidth = 1;
  const labels: AxisLabels = { x: [], y: [] };
  for (const row of rows) {
    ctx.font = font(t);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const tk of ticks) {
      const y = Math.round(YR(row, tk.at)) + 0.5;
      if (tk.minor) {
        ctx.strokeStyle = t.axis;
        line(ctx, gx0 - 3, y, gx0, y);
        continue;
      }
      ctx.strokeStyle = t.frame;
      line(ctx, gx0, y, gx1, y);
      ctx.fillStyle = t.axis;
      ctx.fillText(tk.label, gx0 - 8, y);
      labels.y.push(textBox(ctx.measureText(tk.label).width, gx0 - 8, y, 'right', 'middle', t.fsSm - 1));
    }
    ctx.strokeStyle = t.axis;
    line(ctx, gx0 - 0.5, row.y0, gx0 - 0.5, row.y1);
    if (band) {
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = t.overlay;
      const a = YR(row, band[1]);
      ctx.fillRect(gx0, a, gx1 - gx0, YR(row, band[0]) - a);
      ctx.globalAlpha = 1;
    }
  }
  const sp = o.gkind === 'violin' ? (m.split ?? null) : null;
  const gsel = cells && !sp ? groupSelections(m, cells) : null;
  /** a violin of `g` at `cx` (half width `hw`; `side` -1 / 1: that half only, its marks on its side), or with a
   *  selection (`sel`) a gray outline with the selected cells' violin inside (same scale), no box; under
   *  SPLIT_SMALL_N cells a tick at the median */
  const violin = (g: GroupStats, sel: GroupSelection | null, cx: number, hw: number, side: -1 | 0 | 1, col: string, dim: boolean, Y: (v: number) => number) => {
    const at = (k: number) => Y(g.min + ((g.max - g.min) * k) / (VIOLIN_GRID - 1));
    if (g.n < SPLIT_SMALL_N && sp) {
      const a = side > 0 ? cx : cx - hw * 0.7;
      const b = side < 0 ? cx : cx + hw * 0.7;
      ctx.lineCap = 'round';
      ctx.strokeStyle = t.halo;
      ctx.lineWidth = 4;
      line(ctx, a, Y(g.q50), b, Y(g.q50));
      ctx.strokeStyle = sel ? (sel.n ? t.pointSel : t.unused) : col;
      ctx.lineWidth = 2;
      line(ctx, a, Y(g.q50), b, Y(g.q50));
      ctx.lineCap = 'butt';
      return;
    }
    const shape = (sh: Float64Array) => violinPath(ctx, cx, hw, VIOLIN_GRID, (k) => sh[k], at, side);
    shape(g.shape);
    if (sel) {
      ctx.strokeStyle = t.unused;
      ctx.lineWidth = 1;
      ctx.lineJoin = 'round';
      ctx.stroke();
      if (sel.n) {
        shape(sel.shape);
        ctx.fillStyle = t.pointSel;
        ctx.globalAlpha = 0.6;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      return;
    }
    if (o.pale) {
      ctx.fillStyle = col;
      ctx.globalAlpha = dim ? 0.2 : 0.3;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.lineJoin = 'round';
      ctx.stroke();
      return;
    }
    ctx.fillStyle = col;
    ctx.globalAlpha = dim ? 0.7 : 0.9;
    ctx.fill();
    // the marks: on the center line, or on a half's own side
    const mx = cx + side * Math.min(5, hw * 0.25);
    const bw = side ? 3 : 4;
    ctx.strokeStyle = t.ink;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1;
    line(ctx, mx + 0.5, Y(g.q05), mx + 0.5, Y(g.q95));
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = t.ink;
    ctx.fillRect(mx - bw / 2, Y(g.q75), bw, Math.max(1, Y(g.q25) - Y(g.q75)));
    ctx.globalAlpha = 1;
    ctx.fillStyle = t.halo;
    ctx.beginPath();
    ctx.arc(mx, Y(g.q50), side ? 1.8 : 2.2, 0, Math.PI * 2);
    ctx.fill();
  };
  const strip = o.gkind === 'strip';
  const enc = strip && o.color && o.color.n === values.length ? o.color : null;
  const colors = enc ? slotColors(marked && enc.palette.kind === 'point' ? { ...enc, sel: true } : enc, t) : null;
  const stripPts = strip ? stripPoints(m, enc) : [];
  let total = 0;
  for (const p of stripPts) total += p.length;
  const hits: StripHits = { x: new Float32Array(total), y: new Float32Array(total), i: new Uint32Array(total), n: 0 };
  groups.forEach((g, q) => {
    const row = rows[Math.floor(q / per)];
    const cx = gx0 + ((q % per) + 0.5) * slot;
    // with Split by the highlight is the legend's levels (below), not the groups
    const dim = !sp && hl.size > 0 && !hl.has(g.code);
    const col = dim ? t.na : t.cat[g.code % t.cat.length];
    const Y = (v: number) => YR(row, v);
    if (o.gkind === 'strip') {
      const pts = stripPts[q];
      const jw = slot * 0.62;
      const dot = (i: number, fill: string, alpha: number, r: number) => {
        const x = cx + jitter(i) * jw;
        const y = Y(values[i]);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        hits.x[hits.n] = x;
        hits.y[hits.n] = y;
        hits.i[hits.n++] = i;
      };
      const inBand = (i: number) => (cells ? !!cells[i] : !!band && values[i] >= band[0] && values[i] <= band[1]);
      /** a point's color: its slot of the encoding, else the group's */
      const fill = (i: number) => (enc && colors ? colors[enc.slot[i]] : col);
      // a selection: the rest gray 9, behind; the selected cells in their colors at full size (as the cell plot);
      // plain points (Color by None) in the selection color
      for (const i of pts) if (!inBand(i)) dot(i, marked ? t.unused : fill(i), marked ? UNUSED_ALPHA : dim ? 0.55 : 0.7, 1.6);
      if (marked) for (const i of pts) if (inBand(i)) dot(i, fill(i), 1, 1.8);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = t.halo;
      ctx.lineWidth = 4;
      line(ctx, cx - slot * 0.3, Y(g.q50), cx + slot * 0.3, Y(g.q50));
      ctx.strokeStyle = t.ink;
      ctx.lineWidth = 2;
      line(ctx, cx - slot * 0.3, Y(g.q50), cx + slot * 0.3, Y(g.q50));
    } else if (sp) {
      // Split by: each sub-group in its level's color (the category palette, as on the 2D plot); 2 levels split
      // violins, more dodged; under SPLIT_SMALL_N cells a tick at the median; empty combinations leave a gap
      const usel = cells ? unitSelections(sp, values, cells) : null;
      for (const k of sp.byGroup.get(g.code) ?? []) {
        const u = sp.units[k];
        const l = u.code % sp.nS;
        const p = splitPlace(l, sp.nS, slot);
        const ld = hl.size > 0 && !hl.has(l);
        violin(u, usel ? usel[k] : null, cx + p.dx, p.hw, p.side, ld ? t.na : t.cat[l % t.cat.length], ld, Y);
      }
    } else violin(g, gsel ? gsel[q] : null, cx, slot * 0.42, 0, col, dim, Y);
    // the group's label under its slot, bold while highlighted; at -45° it hangs down-left from the slot's center, cut
    // to the band and to the room left of it (never "…" alone)
    ctx.font = font(t, !sp && hl.has(g.code));
    ctx.fillStyle = dim ? t.axis : t.ink;
    if (sl) {
      const lab = cuts![q];
      if (lab !== '…') {
        ctx.save();
        ctx.translate(cx, row.y1 + ROT_DY);
        ctx.rotate(-Math.PI / 4);
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(lab, 0, 0);
        ctx.restore();
      }
    } else if (slot >= 14) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const lab = cuts![q];
      if (lab !== '…') ctx.fillText(lab, cx, row.y1 + 6);
    }
  });
  titles(ctx, t, o, gx0, gx1, rows[0].y0, rows[rows.length - 1].y1, h);
  if (band) {
    for (const row of rows) {
      const a = YR(row, band[1]);
      const b = YR(row, band[0]);
      edge(ctx, t, gx0, a, gx1, a);
      edge(ctx, t, gx0, b, gx1, b);
      tag(ctx, t, rangeText(band[1], scale), gx1 - 4, a - 9, 'right');
      tag(ctx, t, rangeText(band[0], scale), gx1 - 4, b + 9, 'right');
    }
  }
  return { kind: 'g', x0: gx0, x1: gx1, rows, lo, hi, slot, per, codes: groups.map((g) => g.code), labels, ...(strip && { points: hits }), nSplit: sp ? sp.nS : 0, labH, rot: !!sl };
}

/** The category code of the group whose label is under (x, y) (grouped plots; null: none). */
export function groupAt(g: DistGeometry, x: number, y: number): number | null {
  if (g.kind !== 'g' || !(g.slot > 0)) return null;
  const r = g.rows.findIndex((b) => y >= b.y1 + 2 && y <= b.y1 + (g.labH ?? LABEL_H));
  // a -45° label hangs down-left from its slot's center: along it, the slot it starts from
  if (r >= 0 && g.rot && y > g.rows[r].y1 + ROT_DY) x += y - g.rows[r].y1 - ROT_DY;
  if (r < 0 || x < g.x0 || x >= g.x1) return null;
  const q = r * g.per + Math.floor((x - g.x0) / g.slot);
  return q < g.codes.length && Math.floor((x - g.x0) / g.slot) < g.per ? g.codes[q] : null;
}

/** The value under (x, y) on the value axis, null outside the plot (`clamp`: while dragging, clamped to the ends;
 *  `row`: the row the drag started in). */
export function valueAt(g: DistGeometry, x: number, y: number, clamp: boolean, row: number | null = null): { v: number; row: number } | null {
  let t: number;
  let r = -1;
  if (g.kind === 'h') {
    if (!clamp && (x < g.x0 || x > g.x1 || y < g.y0 || y > g.y1)) return null;
    t = (x - g.x0) / (g.x1 - g.x0);
  } else {
    r = row ?? g.rows.findIndex((b) => y >= b.y0 - 6 && y <= b.y1 + 6);
    if (r < 0 || (!clamp && (x < g.x0 || x > g.x1))) return null;
    const b = g.rows[r];
    t = (b.y1 - y) / (b.y1 - b.y0);
  }
  t = Math.max(0, Math.min(1, t));
  return { v: g.lo + t * (g.hi - g.lo), row: r };
}

/** The histogram bin under x (ungrouped histograms): its ends in plotted units and its cells; null elsewhere. */
export function binAt(g: DistGeometry, x: number, y: number): { lo: number; hi: number; n: number } | null {
  if (g.kind !== 'h' || !g.bins || x < g.x0 || x > g.x1 || y < g.y0 || y > g.y1) return null;
  const nb = g.bins.length;
  const k = Math.min(nb - 1, Math.max(0, Math.floor(((x - g.x0) / (g.x1 - g.x0)) * nb)));
  const w = (g.hi - g.lo) / nb;
  return { lo: g.lo + k * w, hi: g.lo + (k + 1) * w, n: g.bins[k] };
}

/** The group whose slot is under (x, y) in its row (grouped plots): its category code; null elsewhere. */
export function slotAt(g: DistGeometry, x: number, y: number): number | null {
  if (g.kind !== 'g' || !(g.slot > 0) || x < g.x0 || x >= g.x1) return null;
  const r = g.rows.findIndex((b) => y >= b.y0 && y <= b.y1);
  if (r < 0) return null;
  const c = Math.floor((x - g.x0) / g.slot);
  const q = r * g.per + c;
  return c < g.per && q < g.codes.length ? g.codes[q] : null;
}

/** The row of a grouped plot under y and the value there (plotted units); null outside the rows. */
export function rowValueAt(g: DistGeometry, y: number): { row: number; v: number; y: number } | null {
  if (g.kind !== 'g') return null;
  const r = g.rows.findIndex((b) => y >= b.y0 && y <= b.y1);
  if (r < 0) return null;
  const b = g.rows[r];
  return { row: r, v: g.lo + ((b.y1 - y) / (b.y1 - b.y0)) * (g.hi - g.lo), y };
}

/** The strip point under (x, y): the topmost within 3 px, else the nearest within 8 px; its cell, or -1. */
export function pointAt(g: DistGeometry, x: number, y: number): number {
  const p = g.kind === 'g' ? g.points : undefined;
  if (!p) return -1;
  let best = -1;
  let bd = 64;
  for (let k = p.n - 1; k >= 0; k--) {
    const d = (p.x[k] - x) ** 2 + (p.y[k] - y) ** 2;
    if (d <= 9) return p.i[k];
    if (d < bd) {
      bd = d;
      best = p.i[k];
    }
  }
  return best;
}

/** Where cell `i` was drawn as a strip point (the last time it was), or null. */
export function pointXY(g: DistGeometry, i: number): { x: number; y: number } | null {
  const p = g.kind === 'g' ? g.points : undefined;
  if (!p) return null;
  for (let k = p.n - 1; k >= 0; k--) if (p.i[k] === i) return { x: p.x[k], y: p.y[k] };
  return null;
}

/** Split by: the sub-group under (x, y): its stats, group code and level (a gap or outside: null). */
export function unitAt(g: DistGeometry, m: DistModel, x: number, y: number): { unit: GroupStats; group: number; level: number } | null {
  const sp = m.split;
  if (g.kind !== 'g' || !sp || !g.nSplit) return null;
  const code = slotAt(g, x, y);
  if (code == null) return null;
  const q = g.codes.indexOf(code);
  const cx = g.x0 + ((q % g.per) + 0.5) * g.slot;
  const level = splitLevelAt(x - cx, sp.nS, g.slot);
  if (level < 0) return null;
  const k = (sp.byGroup.get(code) ?? []).find((j) => sp.units[j].code === code * sp.nS + level);
  return k == null ? null : { unit: sp.units[k], group: code, level };
}
