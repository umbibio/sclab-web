// The dot plot of a DE result (LayoutB deDot/dotLayout/drawDot), drawn on any canvas at any scale: the result view and
// the plot tab draw it at the device pixel ratio, a pinned snapshot (Views tab) redraws it at the PNG's dpi with the
// legend beside it. Genes on x and groups on y unless swapped; dot area = fraction expressing (radius 0.45 x pitch x
// sqrt(fraction)), color = mean on Oryel (0 to the largest mean, or 0–1 per gene when scaled). Pure drawing: the
// component owns the data, the size and the hover. Groups across (swapped) follow the violins' group label rule
// (cutLabel.ts: level or -45°, cut in the middle); gene names keep theirs.
import type { DotPlotData, ResultInfo } from '../backend';
import { fmtNum } from '../state/cellText';
import { lut, stops } from './colormaps';
import { BAND_MAX_FRAC, cutLabel, cutLabels, keptChars, LEVEL_MIN_CHARS, slantOf, type Slant } from './cutLabel';

/** Cell size of the expanded plot (px). */
export const DOT_PITCH = 22;
/** Fractions of the size legend. */
export const SIZE_STEPS = [0.2, 0.4, 0.6, 0.8, 1];
/** Width of the legend beside the plot (px). */
export const LEGEND_W = 152;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export interface DotTheme {
  frame: string;
  axis: string;
  line: string;
  ink: string;
  ink2: string;
  halo: string;
  muted: string;
  bg: string;
  font: string;
  mono: string;
  /** a gene label as drawn (its symbol; docs/contracts/gene-names.md); absent: the gene */
  show?: (gene: string) => string;
}

/** The colors and fonts the figure takes from the page's CSS variables. */
export function dotTheme(el: Element): DotTheme {
  const css = getComputedStyle(el);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    frame: v('--sc-plot-frame'),
    axis: v('--sc-plot-axis'),
    line: v('--sc-line'),
    ink: v('--sc-overlay'),
    ink2: v('--sc-ink-2'),
    halo: v('--sc-overlay-halo'),
    muted: v('--sc-muted'),
    bg: v('--sc-plot-bg') || '#FFFFFF',
    font: css.fontFamily,
    mono: v('--sc-font-mono'),
  };
}

/** What the values are, from the result's params ("Layer: counts_log1p"; pseudobulk: "Layer: counts, log2-CPM"). */
export function dotLayerText(info: ResultInfo): string {
  const cpm = String(info.params.method ?? '').startsWith('pseudobulk');
  return `Layer: ${String(info.params.layer ?? 'X')}${cpm ? ', log2-CPM' : ''}`;
}

/** The numbers as drawn: the data and its color range. */
export interface DotMatrix {
  d: DotPlotData;
  /** "Mean expression", "Mean log2-CPM" */
  unit: string;
  vmin: number;
  vmax: number;
}

export function dotMatrix(d: DotPlotData): DotMatrix {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of d.mean) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const vmin = lo <= hi ? Math.min(0, lo) : 0;
  const vmax = lo <= hi ? Math.max(hi, vmin + 1e-6) : 1;
  return { d, unit: d.values === 'log2cpm' ? 'Mean log2-CPM' : 'Mean expression', vmin, vmax };
}

export interface DotLayout {
  /** canvas size (CSS px): at least the space given */
  W: number;
  H: number;
  /** the plot's own size, labels included (a snapshot's size without the legend) */
  cw: number;
  ch: number;
  genesOnX: boolean;
  cols: string[];
  rows: string[];
  /** top-left corner of the grid */
  gx: number;
  gy: number;
  /** cell size */
  px: number;
  py: number;
  colRot: boolean;
  colLabH: number;
  bandsOn: boolean;
  mini: boolean;
  /** column labels above the grid, rotated ones running up-right (the embed); below by default */
  top?: boolean;
  /** a full dot's radius (px); by default 0.45 x the smaller cell side */
  rmax?: number;
  /** groups across (swapped): the group labels' rule (cutLabel.ts slantOf, as the violins'): at -45°, cut in the middle
   *  to this length (px) ... */
  colSlant?: number;
  /** ... or level, cut in the middle to the slot (px) */
  colCut?: number;
  /** the gene blocks' group names over their brackets (genes across, full), as drawn: cut (each to its block, or to
   *  the band at -45°), the set told apart; aligned with the data's bands */
  bandText?: string[];
  /** ... at -45°, running up-right from the block's center (a block too narrow for its name) */
  bandRot?: boolean;
}

/** The gene blocks' names over their brackets (genes across): level while each block (its bracket's width) keeps
 *  LEVEL_MIN_CHARS characters of its name, else all at -45° up-right from the block's center, the band at most
 *  BAND_MAX_FRAC of the plot's height; cut in the middle, the set told apart. Never wider than their block when
 *  level, so neighbours never overlap. */
export function bandLabels(ctx: CanvasRenderingContext2D, bands: { label: string; start: number; end: number }[], px: number, plotH: number, font: string): { text: string[]; rot: boolean; h: number; len: number } {
  ctx.font = `12px ${font}`;
  const room = bands.map((b) => Math.max(0, (b.end - b.start) * px - 6));
  const names = bands.map((b) => b.label);
  const level = bands.every((b, i) => b.end <= b.start || keptChars(b.label, cutLabel(ctx, b.label, room[i])) >= Math.min(LEVEL_MIN_CHARS, b.label.length));
  if (level) return { text: cutLabels(ctx, names, room), rot: false, h: 26, len: 0 };
  // every label short of a zero-width slot: slantOf gives the -45° length (the band's cap) and height
  const sl = slantOf(ctx, names, 0, plotH);
  if (!sl) return { text: cutLabels(ctx, names, room), rot: false, h: 26, len: 0 };
  return { text: cutLabels(ctx, names, sl.len), rot: true, h: sl.h + 4, len: sl.len };
}

/** A full dot's radius (100% expressing). */
export const dotRadius = (L: DotLayout) => L.rmax ?? 0.45 * Math.min(L.px, L.py);

/** Mini (result view): cells fit the space (within limits, the rest scrolls), no bands. Full (plot tab, History &
 *  tables): fixed 22 px cells, bands over the gene blocks; the wrapper scrolls. */
export function dotLayout(ctx: CanvasRenderingContext2D, M: DotMatrix, wAvail: number, hAvail: number, mini: boolean, swap: boolean, theme: DotTheme): DotLayout {
  const { d } = M;
  const genesOnX = !swap;
  const cols = genesOnX ? d.genes : d.groups;
  const rows = genesOnX ? d.groups : d.genes;
  const meas = (list: string[], mono: boolean) => {
    ctx.font = `12px ${mono ? theme.mono : theme.font}`;
    let mx = 0;
    for (const x of list) mx = Math.max(mx, ctx.measureText(x).width);
    return mx;
  };
  const sh = theme.show ?? ((g: string) => g);
  const colLabMax = meas(genesOnX ? cols.map(sh) : cols, genesOnX);
  const nc = Math.max(1, cols.length);
  const nr = Math.max(1, rows.length);
  const bandsOn = !!d.bands && !mini;
  let rowLabW = Math.ceil(meas(genesOnX ? rows : rows.map(sh), !genesOnX)) + 10;
  let bandTop = 0;
  let bandRight = 0;
  let bandText: string[] | undefined;
  let bandRot = false;
  let px: number;
  let py: number;
  let colRot: boolean;
  let colLabH: number;
  // groups across (swapped): the group labels' rule, the violins' (level while each slot keeps 6 characters, else all at
  // -45°, cut in the middle, the band at most 30% of the plot's height); gene names keep theirs (-60°, whole)
  let slant: Slant | null = null;
  const groupSlant = (room: number, plotH: number) => {
    ctx.font = `600 12px ${theme.font}`;
    return slantOf(ctx, cols, room, plotH);
  };
  if (mini) {
    px = clamp((wAvail - rowLabW - 6) / nc, 6, 28);
    if (!genesOnX) {
      slant = groupSlant(px - 2, hAvail);
      colRot = !!slant;
      colLabH = slant ? slant.h : 16;
    } else {
      colRot = colLabMax > px - 2;
      colLabH = colRot ? Math.min(60, colLabMax * 0.866 + 8) : 16;
    }
    py = clamp((hAvail - colLabH - 10) / nr, 3, 20); // fit the inspector space (28 groups in 160 px) so the gene labels stay in view
  } else {
    px = py = DOT_PITCH;
    if (!genesOnX) {
      // the plot's height: the box's, or the grid's with the band at most 30% of it (a snapshot draws the same)
      slant = groupSlant(DOT_PITCH - 2, Math.max(hAvail, (nr * DOT_PITCH) / (1 - BAND_MAX_FRAC)));
      colRot = !!slant;
      colLabH = slant ? slant.h + 2 : 20;
    } else {
      colRot = colLabMax > DOT_PITCH - 2;
      colLabH = colRot ? Math.ceil(colLabMax * 0.866) + 14 : 20;
    }
    if (bandsOn && genesOnX) {
      // the plot's height as the group labels' band takes it: the box's, or the grid's with the band at most 30% of it
      const b = bandLabels(ctx, d.bands!, DOT_PITCH, Math.max(hAvail, (nr * DOT_PITCH) / (1 - BAND_MAX_FRAC)), theme.font);
      bandTop = b.h;
      bandText = b.text;
      bandRot = b.rot;
      // the last block's name runs up-right past the grid: room for it
      if (b.rot && d.bands!.length) {
        const last = d.bands!.reduce((m, x) => Math.max(m, (x.start + x.end) / 2), 0);
        bandRight = Math.max(0, Math.ceil(last * DOT_PITCH + b.len * Math.SQRT1_2 - nc * DOT_PITCH) + 4);
      }
    }
    if (bandsOn && !genesOnX) bandRight = Math.ceil(meas(d.bands!.map((b) => b.label), false)) + 24;
  }
  // rotated column labels run down-left from their column: room for the first ones; for groups at -45° at most
  // BAND_MAX_FRAC of the plot's width (as their band is of its height), past it the first ones cut to the room left
  if (slant) {
    const plotW = Math.max(wAvail, rowLabW + nc * px);
    rowLabW = Math.max(rowLabW, Math.min(Math.ceil(slant.len * Math.SQRT1_2 - px / 2) + 4, Math.floor(BAND_MAX_FRAC * plotW)));
  }
  else if (colRot) rowLabW = Math.max(rowLabW, Math.ceil(Math.min(colLabMax, mini ? 69 : colLabMax) * 0.5 - px / 2) + 4);
  const gy = bandTop + (mini ? Math.max(2, Math.ceil(7 - py / 2)) : 6); // room for the first 12 px row label
  const cw = Math.ceil(rowLabW + nc * px + bandRight + (mini ? 8 : 16));
  const ch = Math.ceil(gy + nr * py + colLabH + 4);
  const groupLab = genesOnX ? {} : slant ? { colSlant: slant.len } : { colCut: px - 2 };
  const bandLab = bandText ? { bandText, bandRot } : {};
  return { W: Math.max(Math.floor(wAvail), cw), H: Math.max(Math.floor(hAvail), ch), cw, ch, genesOnX, cols, rows, gx: rowLabW, gy, px, py, colRot, colLabH, bandsOn, mini, ...groupLab, ...bandLab };
}

export interface DotDraw {
  /** CSS px of the canvas */
  w: number;
  h: number;
  L: DotLayout;
  M: DotMatrix;
  /** each gene scaled to 0–1 */
  scale: boolean;
  /** bold labels: the selected gene, and the groups the main plot highlights */
  selGene: string | null;
  selGroups: string[];
  /** the hovered cell (gene, group indices) */
  hover: { gi: number; ci: number } | null;
  /** draw the legend right of the plot (a snapshot: the tab shows it beside the canvas) */
  legend: boolean;
  theme: DotTheme;
}

/** Color of a gene's value in group `ci`. */
function tOf(M: DotMatrix, gi: number, ci: number, scale: boolean, range: [number, number] | null): number {
  const v = M.d.mean[gi * M.d.groups.length + ci];
  if (scale) return range && range[1] > range[0] ? (v - range[0]) / (range[1] - range[0]) : 0;
  return (v - M.vmin) / (M.vmax - M.vmin);
}

/** Which row labels are drawn: all, or every `step`th when rows are shorter than a 12 px label (the mini plot); the
 *  highlighted ones always, and thinned ones that would collide with them give way. */
export function rowLabelShown(L: DotLayout, selGene: string | null, selGroups: string[]): boolean[] {
  const step = Math.max(1, Math.ceil(13 / L.py));
  const isOn = (t: string) => (L.genesOnX ? selGroups.includes(t) : t === selGene);
  const on = L.rows.flatMap((t, r) => (isOn(t) ? [r] : []));
  return L.rows.map((_, r) => on.includes(r) || (r % step === 0 && !on.some((q) => q !== r && Math.abs(q - r) < step)));
}

/** Every `colStep`th column label is drawn. */
const colStep = (L: DotLayout) => (L.px < 9 ? 2 : 1);

/** The figure leaves some row or column labels out. */
export const labelsHidden = (L: DotLayout, selGene: string | null, selGroups: string[]) =>
  rowLabelShown(L, selGene, selGroups).includes(false) || (colStep(L) > 1 && L.cols.length > 1);

/** Draw the figure on `ctx` (w x h CSS px) at `scale` device px per CSS px. `fill`: paint the background first. */
export function drawDot(ctx: CanvasRenderingContext2D, scale: number, p: DotDraw, fill = false) {
  const { w, h, L, M, theme: C } = p;
  const d = M.d;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (fill) {
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, w, h);
  } else ctx.clearRect(0, 0, w, h);
  if (!d.genes.length || !d.groups.length) {
    ctx.fillStyle = C.muted;
    ctx.font = `12px ${C.font}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(d.groups.length ? 'No genes' : 'No cells', 8, 8);
    return;
  }
  const ng = d.groups.length;
  const gw = L.cols.length * L.px;
  const gh = L.rows.length * L.py;
  const rmax = dotRadius(L);
  const colors = lut('Oryel');

  ctx.strokeStyle = C.frame;
  ctx.lineWidth = 1;
  ctx.strokeRect(L.gx + 0.5, L.gy + 0.5, gw - 1, gh - 1);
  for (let i = 0; i < d.genes.length; i++) {
    let range: [number, number] | null = null;
    if (p.scale) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let j = 0; j < ng; j++) {
        const v = d.mean[i * ng + j];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      range = [lo, hi];
    }
    for (let j = 0; j < ng; j++) {
      const f = d.fraction[i * ng + j];
      if (!(f >= 0.01)) continue;
      const t = clamp(tOf(M, i, j, p.scale, range), 0, 1);
      const c = L.genesOnX ? i : j;
      const r = L.genesOnX ? j : i;
      const cx = L.gx + (c + 0.5) * L.px;
      const cy = L.gy + (r + 0.5) * L.py;
      const rad = Math.max(L.mini ? 1.5 : 0.8, rmax * Math.sqrt(f)); // inspector: a dot stays visible at 28 groups
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, 6.2832);
      ctx.fillStyle = colors[Math.round(t * (colors.length - 1))];
      ctx.fill();
      if (rad > 2.5) {
        ctx.strokeStyle = C.line;
        ctx.lineWidth = 0.75;
        ctx.stroke();
      }
    }
  }

  const sh = C.show ?? ((g: string) => g);
  const lab = (text: string, isGene: boolean) => {
    const on = isGene ? text === p.selGene : p.selGroups.includes(text);
    ctx.font = `${on ? '600 ' : ''}12px ${isGene ? C.mono : C.font}`;
    ctx.fillStyle = on ? C.ink : C.axis;
  };
  // row labels (left)
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const shownRows = rowLabelShown(L, p.selGene, p.selGroups);
  for (let r = 0; r < L.rows.length; r++) {
    if (!shownRows[r]) continue;
    lab(L.rows[r], !L.genesOnX);
    ctx.fillText(L.genesOnX ? L.rows[r] : sh(L.rows[r]), L.gx - 6, L.gy + (r + 0.5) * L.py);
  }
  // column labels (below, or above: `top`), rotated when they don't fit
  const cstep = colStep(L);
  const ly = L.top ? L.gy - 6 : L.gy + gh + 6;
  // groups across: the labels as drawn, the plot's set told apart (cutLabels), measured bold (a highlighted one)
  let gcuts: string[] | null = null;
  if (!L.genesOnX && (L.colSlant || L.colCut)) {
    ctx.font = `600 12px ${C.font}`;
    gcuts = cutLabels(ctx, L.cols, L.cols.map((_, c) => (L.colSlant ? Math.min(L.colSlant, (L.gx + (c + 0.5) * L.px - 2) / Math.SQRT1_2) : L.colCut!)));
  }
  for (let c = 0; c < L.cols.length; c += cstep) {
    lab(L.cols[c], L.genesOnX);
    const x = L.gx + (c + 0.5) * L.px;
    if (L.colSlant) {
      // a group at -45°, cut in the middle to the band and to the room left of its column (never "…" alone)
      const t = gcuts![c];
      if (t === '…') continue;
      ctx.save();
      ctx.translate(x, ly);
      ctx.rotate(-Math.PI / 4);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(t, 0, 0);
      ctx.restore();
    } else if (L.colRot) {
      ctx.save();
      ctx.translate(x, ly);
      ctx.rotate(-Math.PI / 3);
      ctx.textAlign = L.top ? 'left' : 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(L.genesOnX ? sh(L.cols[c]) : L.cols[c], 0, 0);
      ctx.restore();
    } else {
      ctx.textAlign = 'center';
      ctx.textBaseline = L.top ? 'bottom' : 'top';
      const t = L.genesOnX ? sh(L.cols[c]) : gcuts ? gcuts[c] : L.cols[c];
      if (t !== '…') ctx.fillText(t, x, ly);
    }
  }
  // bands over the gene blocks (genes from the top N per contrast, grouped by the result's column)
  if (L.bandsOn && d.bands) {
    ctx.strokeStyle = C.axis;
    ctx.fillStyle = C.axis;
    ctx.lineWidth = 1;
    ctx.font = `12px ${C.font}`;
    d.bands.forEach((b, bi) => {
      if (b.end <= b.start) return;
      if (L.genesOnX) {
        const x0 = L.gx + b.start * L.px + 3;
        const x1 = L.gx + b.end * L.px - 3;
        const y = L.gy - 6;
        ctx.beginPath();
        ctx.moveTo(x0 + 0.5, y + 4);
        ctx.lineTo(x0 + 0.5, y + 0.5);
        ctx.lineTo(x1 - 0.5, y + 0.5);
        ctx.lineTo(x1 - 0.5, y + 4);
        ctx.stroke();
        // its group's name: level, cut to the bracket; or at -45° up-right from its center (bandLabels)
        const t = L.bandText ? L.bandText[bi] : b.label;
        if (t === '…') return;
        if (L.bandRot) {
          ctx.save();
          ctx.translate((x0 + x1) / 2, y - 4);
          ctx.rotate(-Math.PI / 4);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(t, 0, 0);
          ctx.restore();
        } else {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(t, (x0 + x1) / 2, y - 2);
        }
      } else {
        const y0 = L.gy + b.start * L.py + 3;
        const y1 = L.gy + b.end * L.py - 3;
        const x = L.gx + gw + 6;
        ctx.beginPath();
        ctx.moveTo(x - 4, y0 + 0.5);
        ctx.lineTo(x + 0.5, y0 + 0.5);
        ctx.lineTo(x + 0.5, y1 - 0.5);
        ctx.lineTo(x - 4, y1 - 0.5);
        ctx.stroke();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.label, x + 6, (y0 + y1) / 2);
      }
    });
  }
  // hovered cell: ink ring on a white halo
  if (p.hover) {
    const c = L.genesOnX ? p.hover.gi : p.hover.ci;
    const r = L.genesOnX ? p.hover.ci : p.hover.gi;
    const x = L.gx + (c + 0.5) * L.px;
    const y = L.gy + (r + 0.5) * L.py;
    ctx.beginPath();
    ctx.arc(x, y, rmax + 2, 0, 6.2832);
    ctx.strokeStyle = C.halo;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, rmax + 2, 0, 6.2832);
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  if (p.legend) drawLegend(ctx, L.cw + 16, 8, M, p.scale, C);
}

/** Height of the legend (px). */
export const LEGEND_H = 8 + 16 + SIZE_STEPS.length * DOT_PITCH + 8 + 16 + 4 + 10 + 4 + 16;

/** The legend as the plot tab shows it beside the canvas: "% expressing" sizes, then the mean's color bar. */
function drawLegend(ctx: CanvasRenderingContext2D, x: number, y: number, M: DotMatrix, scale: boolean, C: DotTheme) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `600 12px ${C.font}`;
  ctx.fillStyle = C.ink;
  ctx.fillText('% expressing', x, y);
  y += 16;
  ctx.font = `12px ${C.font}`;
  for (const f of SIZE_STEPS) {
    ctx.beginPath();
    ctx.arc(x + DOT_PITCH / 2, y + DOT_PITCH / 2, Math.max(1, 0.45 * DOT_PITCH * Math.sqrt(f)), 0, 6.2832);
    ctx.fillStyle = C.ink2;
    ctx.fill();
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(f * 100)}%`, x + DOT_PITCH + 8, y + DOT_PITCH / 2);
    y += DOT_PITCH;
  }
  y += 8;
  ctx.textBaseline = 'top';
  ctx.font = `600 12px ${C.font}`;
  ctx.fillStyle = C.ink;
  ctx.fillText(legendLabel(M, scale), x, y);
  y += 20;
  const g = ctx.createLinearGradient(x, 0, x + 120, 0);
  for (const [o, c] of stops('Oryel')) g.addColorStop(o, c);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, 120, 10);
  y += 14;
  ctx.font = `12px ${C.font}`;
  ctx.fillStyle = C.ink2;
  const [lo, hi] = legendTicks(M, scale);
  ctx.fillText(lo, x, y);
  ctx.textAlign = 'right';
  ctx.fillText(hi, x + 120, y);
}

/** "Mean expression", ", 0–1 per gene" when scaled. */
export const legendLabel = (M: DotMatrix, scale: boolean) => M.unit + (scale ? ', 0–1 per gene' : '');

export const legendTicks = (M: DotMatrix, scale: boolean): [string, string] => (scale ? ['0', '1'] : [fmtNum(M.vmin), fmtNum(M.vmax)]);

/** What is under (x, y): a cell, a gene label or a group label. */
export type DotTarget = { kind: 'cell'; gi: number; ci: number } | { kind: 'gene' | 'group'; name: string; index: number };

export function dotTarget(L: DotLayout, x: number, y: number): DotTarget | null {
  if (!L.cols.length || !L.rows.length) return null;
  const gh = L.rows.length * L.py;
  const c = Math.floor((x - L.gx) / L.px);
  const r = Math.floor((y - L.gy) / L.py);
  const inCols = c >= 0 && c < L.cols.length;
  const inRows = r >= 0 && r < L.rows.length;
  if (inCols && inRows) return { kind: 'cell', gi: L.genesOnX ? c : r, ci: L.genesOnX ? r : c };
  if (inRows && x < L.gx && x >= 0) return { kind: L.genesOnX ? 'group' : 'gene', name: L.rows[r], index: r };
  // rotated column labels above run up-right from the column: map the point back along the label
  if (L.top && y >= 0 && y < L.gy) {
    const dy = L.gy - 6 - y;
    const cc = L.colRot ? Math.floor((x - dy * 0.577 - L.gx) / L.px) : c;
    if (cc >= 0 && cc < L.cols.length) return { kind: L.genesOnX ? 'gene' : 'group', name: L.cols[cc], index: cc };
    return null;
  }
  // rotated column labels run down-left from the column: map the point back along the label
  if (!L.top && y > L.gy + gh && y < L.gy + gh + L.colLabH + 4) {
    const dy = y - (L.gy + gh + 6);
    // genes at -60° (tan 30°), groups at -45° (tan 45°)
    const cc = L.colRot ? Math.floor((x + dy * (L.colSlant ? 1 : 0.577) - L.gx) / L.px) : c;
    if (cc >= 0 && cc < L.cols.length) return { kind: L.genesOnX ? 'gene' : 'group', name: L.cols[cc], index: cc };
  }
  return null;
}

/** Center of a cell (CSS px). */
export function cellCenter(L: DotLayout, gi: number, ci: number): { x: number; y: number } {
  const c = L.genesOnX ? gi : ci;
  const r = L.genesOnX ? ci : gi;
  return { x: L.gx + (c + 0.5) * L.px, y: L.gy + (r + 0.5) * L.py };
}
