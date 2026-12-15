// Drawing of the 1D plot (Plot.dc.html draw1D) on a 2D canvas: ungrouped a histogram or a density in the neutral point
// grey, the value axis horizontal; grouped violins or strips in the category colors, groups along the horizontal axis
// in legend order and the value vertical (many groups wrap into rows sharing the value scale). A range selection shows
// as a light ink band with its end values; the selected cells (`cells`, any selection; else the band's) are drawn ink,
// and on violins each violin becomes a gray outline with the selected cells' violin inside (same density scale).
// The same routine draws the screen and the PNG export (`scale` device px per CSS px).
import type { PlotTheme } from './colormaps';
import { autoBins, extent, groupSelection, groupStats, histogram, jitter, kde, padRange, stride, VIOLIN_GRID, rangeText, type GroupSelection, type GroupStats } from './dist1d';
import { axisTicks } from './ticks';
import type { AxisScale } from './scale';
import { textBox, type AxisLabels } from './labelBoxes';

export interface DistInput {
  /** values as plotted (the scale applied: log10 on Log), NaN missing or left out by the scale */
  values: Float32Array;
  scale: AxisScale;
  /** grouped: category code per cell (codes ≥ categories.length: left out) */
  group: { codes: ArrayLike<number>; categories: string[] } | null;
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
  return { input, lo, hi, groups };
}

export interface DistOptions {
  hist: 'hist' | 'density';
  bins: string;
  gkind: 'violin' | 'strip';
  /** category codes highlighted from the legend (others grey) */
  highlight: number[];
  /** the selected range or the one being dragged (plotted units) */
  band: [number, number] | null;
  /** the selected cells (1 = in; the shared selection), drawn ink; null: the band's cells */
  cells?: Uint8Array | null;
  theme: PlotTheme;
  /** px kept free on the right (the legend) */
  right: number;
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
    };

const MARGIN = { l: 52, r: 16, t: 10, b: 24 };
const GROUP_W = 52;
const ROW_MIN = 150;
const LABEL_H = 24;
const STRIP_MAX = 700;

/** Height the grouped plot needs in a w × h box (rows of at most 150 px make the box scroll). */
export function distHeight(m: DistModel, w: number, h: number, right: number): number {
  if (!m.groups) return h;
  const av = Math.max(60, w - MARGIN.l - right);
  const per = Math.max(1, Math.floor(av / GROUP_W));
  const rows = Math.ceil(m.groups.length / per) || 1;
  return Math.max(h, Math.ceil(8 + rows * ROW_MIN));
}

const font = (t: PlotTheme, bold = false) => `${bold ? '600 ' : ''}${t.fsSm - 1}px ${t.font}`;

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
  const x0 = MARGIN.l;
  const x1 = Math.max(x0 + 20, w - MARGIN.r - o.right);
  const y0 = MARGIN.t;
  const y1 = Math.max(y0 + 20, h - MARGIN.b);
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
    series.forEach((c, k) => bar(k, c, marked ? t.na : t.point));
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
  const av = Math.max(60, w - MARGIN.l - o.right);
  let per = Math.max(1, Math.floor(av / GROUP_W));
  const nRows = Math.ceil(groups.length / per) || 1;
  per = Math.ceil(groups.length / nRows) || 1;
  const slot = Math.min(av / per, 180);
  const rowH = Math.max(ROW_MIN, (h - 8) / nRows);
  // few groups: the block (with its value axis) is centered in the space left of the legend
  const gx0 = MARGIN.l + Math.max(0, (av - per * slot) / 2);
  const gx1 = gx0 + per * slot;
  const rows = Array.from({ length: nRows }, (_, r) => ({ y0: 8 + r * rowH + 6, y1: 8 + (r + 1) * rowH - LABEL_H }));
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
  const cats = group?.categories ?? [];
  const gsel = cells ? groupSelections(m, cells) : null;
  groups.forEach((g, q) => {
    const row = rows[Math.floor(q / per)];
    const cx = gx0 + ((q % per) + 0.5) * slot;
    const dim = hl.size > 0 && !hl.has(g.code);
    const col = dim ? t.na : t.cat[g.code % t.cat.length];
    const Y = (v: number) => YR(row, v);
    if (o.gkind === 'strip') {
      const pts = stride(g.idx, STRIP_MAX);
      const jw = slot * 0.62;
      const dot = (i: number, fill: string, alpha: number, r: number) => {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(cx + jitter(i) * jw, Y(values[i]), r, 0, Math.PI * 2);
        ctx.fill();
      };
      const inBand = (i: number) => (cells ? !!cells[i] : !!band && values[i] >= band[0] && values[i] <= band[1]);
      // a selection: the rest gray 9, the selected cells in the selection color at full size (as the cell plot)
      for (const i of pts) if (!inBand(i)) dot(i, marked ? t.unused : col, marked ? 0.7 : dim ? 0.55 : 0.7, 1.6);
      if (marked) for (const i of pts) if (inBand(i)) dot(i, t.pointSel, 1, 1.8);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = t.halo;
      ctx.lineWidth = 4;
      line(ctx, cx - slot * 0.3, Y(g.q50), cx + slot * 0.3, Y(g.q50));
      ctx.strokeStyle = t.ink;
      ctx.lineWidth = 2;
      line(ctx, cx - slot * 0.3, Y(g.q50), cx + slot * 0.3, Y(g.q50));
    } else {
      const hw = slot * 0.42;
      const at = (k: number) => g.min + ((g.max - g.min) * k) / (VIOLIN_GRID - 1);
      /** a violin of `shape` (half widths, 1 = hw) along the group's grid */
      const outline = (shape: Float64Array) => {
        ctx.beginPath();
        for (let k = 0; k < VIOLIN_GRID; k++) {
          const x = cx - shape[k] * hw;
          if (k) ctx.lineTo(x, Y(at(k)));
          else ctx.moveTo(x, Y(at(k)));
        }
        for (let k = VIOLIN_GRID - 1; k >= 0; k--) ctx.lineTo(cx + shape[k] * hw, Y(at(k)));
        ctx.closePath();
      };
      outline(g.shape);
      if (gsel) {
        // a selection: the violin is a gray outline, the selected cells' violin inside it (same scale), no box
        ctx.strokeStyle = t.unused;
        ctx.lineWidth = 1;
        ctx.lineJoin = 'round';
        ctx.stroke();
        const s = gsel[q];
        if (s.n) {
          outline(s.shape);
          ctx.fillStyle = t.pointSel;
          ctx.globalAlpha = 0.6;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      } else {
        ctx.fillStyle = col;
        ctx.globalAlpha = dim ? 0.7 : 0.9;
        ctx.fill();
        ctx.strokeStyle = t.ink;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1;
        line(ctx, cx + 0.5, Y(g.q05), cx + 0.5, Y(g.q95));
        ctx.globalAlpha = 0.8;
        ctx.fillStyle = t.ink;
        ctx.fillRect(cx - 2, Y(g.q75), 4, Math.max(1, Y(g.q25) - Y(g.q75)));
        ctx.globalAlpha = 1;
        ctx.fillStyle = t.halo;
        ctx.beginPath();
        ctx.arc(cx, Y(g.q50), 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // the group's label under its slot, bold while highlighted
    ctx.font = font(t, hl.has(g.code));
    ctx.fillStyle = dim ? t.axis : t.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    let lab = cats[g.code] ?? String(g.code);
    while (lab.length > 1 && ctx.measureText(lab).width > slot - 6) lab = lab.slice(0, -2) + '…';
    ctx.fillText(lab, cx, row.y1 + 6);
  });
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
  return { kind: 'g', x0: gx0, x1: gx1, rows, lo, hi, slot, per, codes: groups.map((g) => g.code), labels };
}

/** The category code of the group whose label is under (x, y) (grouped plots; null: none). */
export function groupAt(g: DistGeometry, x: number, y: number): number | null {
  if (g.kind !== 'g' || !(g.slot > 0)) return null;
  const r = g.rows.findIndex((b) => y >= b.y1 + 2 && y <= b.y1 + LABEL_H);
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
