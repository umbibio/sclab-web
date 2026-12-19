// Plot toolbar Save (HANDOFF "Figure export"): the figure as on screen — caption, points, frame, axis titles and
// legend, without the toolbar — as PNG at the Views dpi (100 = as on screen) or as SVG.
import { saveBytes, saveText } from '../download';
import { drawTicks, svgTicks } from './axes';
import { stops, type PlotTheme } from './colormaps';
import { factorsOf, slotColors, type Encoded } from './encode';
import { buildAtlas, drawPoints, svgPoints, type Rect, type View } from './render';
import { viewTicks } from './ticks';
import type { AxisScale } from './scale';
import { drawLabels, svgLabels, type Placed } from './catLabels';

export interface FigureSpec {
  /** figure size, CSS px */
  w: number;
  h: number;
  /** the scatter's box inside the figure, and the plot rect inside that box */
  box: { l: number; t: number };
  rect: Rect;
  view: View;
  diameter: number;
  opacity: number;
  theme: PlotTheme;
  x: Float32Array;
  y: Float32Array;
  enc: Encoded;
  title: string;
  colorLabel: string;
  nCells: string;
  xLabel: string;
  yLabel: string;
  /** which axes hold log10 values: draws tick marks and values (obs scatters); null: axis titles only */
  /** obs scatters: the axis scales (ticks drawn); null: titles only */
  ticks: [AxisScale, AxisScale] | null;
  /** legend title (the column or gene) */
  legendTitle: string;
  /** continuous legend labels */
  vmin: string;
  vmax: string;
  /** the caption's middle words ("colored by", "grouped by"; '' = none, the color label left out too) */
  capMid?: string;
  /** 1D and 3D: the plot as drawn at the export scale (`w` × `h` CSS px at the box), instead of the points */
  raster?: { canvas: HTMLCanvasElement; w: number; h: number };
  /** "Labels on plot": the category labels as placed on screen (CSS px in the scatter's box; plot/catLabels) */
  labels?: Placed[];
}

/** "UMAP · CD3E" -> "UMAP_CD3E" (LayoutB fileSafe). */
export const fileSafe = (t: string) => t.replace(/[^\w.\- ]+/g, ' ').trim().replace(/\s+/g, '_') || 'figure';

const LEGEND_TOP = 64;
const LEGEND_RIGHT = 12;
const ROW = 20;
const MAX_ROWS = 60;

interface LegendRow {
  label: string;
  count: string;
  color: string;
}

function legendRows(s: FigureSpec): LegendRow[] {
  const lg = s.enc.legend;
  if (lg.kind !== 'categorical') return [];
  const colors = slotColors(s.enc, s.theme);
  const rows = lg.items.filter((it) => it.count > 0).map((it) => ({ label: it.label, count: it.count.toLocaleString('en-US'), color: it.on ? colors[it.slot] : s.theme.na }));
  if (lg.na) rows.push({ label: 'NA', count: lg.na.toLocaleString('en-US'), color: s.theme.na });
  if (rows.length > MAX_ROWS) {
    const more = rows.length - (MAX_ROWS - 1);
    return [...rows.slice(0, MAX_ROWS - 1), { label: `${more} more`, count: '', color: '' }];
  }
  return rows;
}

function drawFigure(ctx: CanvasRenderingContext2D, s: FigureSpec, scale: number) {
  const t = s.theme;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, s.w, s.h);
  // caption: title, "colored by", color, cells
  ctx.textBaseline = 'alphabetic';
  let x = 16;
  const base = 12 + 16;
  const seg = (text: string, font: string, color: string) => {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.fillText(text, x, base);
    x += ctx.measureText(text).width + 8;
  };
  seg(s.title, `600 16px ${t.mono}`, t.ink);
  const mid = s.capMid ?? 'colored by';
  if (mid) {
    seg(mid, `12px ${t.font}`, t.muted);
    seg(s.colorLabel, `500 12px ${t.mono}`, t.ink);
  }
  seg(`${s.nCells}\u00a0cells`, `12px ${t.font}`, t.muted);
  if (s.raster) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(s.raster.canvas, s.box.l * scale, s.box.t * scale, s.raster.w * scale, s.raster.h * scale);
    ctx.restore();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    axisTitles(ctx, s);
    legend(ctx, s);
    return;
  }
  // points, clipped to the plot rect
  const r: Rect = { l: s.box.l + s.rect.l, t: s.box.t + s.rect.t, w: s.rect.w, h: s.rect.h };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.beginPath();
  ctx.rect(r.l * scale, r.t * scale, r.w * scale, r.h * scale);
  ctx.clip();
  const atlas = buildAtlas(slotColors(s.enc, t), factorsOf(s.enc), s.diameter, scale);
  drawPoints(ctx, s.x, s.y, s.enc, atlas, s.view, r, scale, s.opacity);
  ctx.restore();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.strokeStyle = t.frame;
  ctx.lineWidth = 1;
  ctx.strokeRect(r.l + 0.5, r.t + 0.5, r.w - 1, r.h - 1);
  if (s.ticks) drawTicks(ctx, viewTicks(s.view, r, s.ticks), r, t, scale, { l: s.box.l, r: s.w });
  if (s.labels?.length) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.l, r.t, r.w, r.h);
    ctx.clip();
    drawLabels(ctx, s.labels, t, s.box.l, s.box.t);
    ctx.restore();
  }
  axisTitles(ctx, s);
  legend(ctx, s);
}

function axisTitles(ctx: CanvasRenderingContext2D, s: FigureSpec) {
  const t = s.theme;
  ctx.font = `12px ${t.font}`;
  ctx.fillStyle = t.axis;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(s.xLabel, s.w / 2, s.h - 4);
  ctx.save();
  ctx.translate(4, s.h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = 'top';
  ctx.fillText(s.yLabel, 0, 0);
  ctx.restore();
  ctx.textAlign = 'left';
}

function legend(ctx: CanvasRenderingContext2D, s: FigureSpec) {
  const t = s.theme;
  const lg = s.enc.legend;
  const right = s.w - LEGEND_RIGHT;
  if (lg.kind === 'categorical') {
    const rows = legendRows(s);
    ctx.font = `12px ${t.font}`;
    const wLabel = Math.max(...rows.map((row) => ctx.measureText(row.label).width), ctx.measureText(s.legendTitle).width);
    const wCount = Math.max(0, ...rows.map((row) => ctx.measureText(row.count).width));
    const bw = Math.max(130, 12 + 8 + wLabel + 12 + wCount + 24);
    const bh = 8 + 18 + rows.length * ROW + 8;
    const bx = right - bw;
    ctx.fillStyle = t.surface;
    ctx.strokeStyle = t.line;
    ctx.beginPath();
    ctx.roundRect(bx + 0.5, LEGEND_TOP + 0.5, bw - 1, bh - 1, 6);
    ctx.fill();
    ctx.stroke();
    ctx.textBaseline = 'middle';
    ctx.font = `600 12px ${t.mono}`;
    ctx.fillStyle = t.muted;
    ctx.fillText(s.legendTitle, bx + 12, LEGEND_TOP + 8 + 9);
    ctx.font = `12px ${t.font}`;
    rows.forEach((row, i) => {
      const cy = LEGEND_TOP + 8 + 18 + i * ROW + ROW / 2;
      if (row.color) {
        ctx.fillStyle = row.color;
        ctx.beginPath();
        ctx.roundRect(bx + 12, cy - 6, 12, 12, 3);
        ctx.fill();
      }
      ctx.fillStyle = row.color ? t.ink : t.muted;
      ctx.fillText(row.label, bx + 12 + (row.color ? 20 : 0), cy);
      ctx.fillStyle = t.muted;
      ctx.textAlign = 'right';
      ctx.fillText(row.count, bx + bw - 12, cy);
      ctx.textAlign = 'left';
    });
  } else if (lg.kind === 'continuous') {
    ctx.font = `12px ${t.font}`;
    const wl = Math.max(ctx.measureText(s.vmax).width, ctx.measureText(s.vmin).width);
    const bx = right - wl - 8 - 10;
    const g = ctx.createLinearGradient(0, LEGEND_TOP + 160, 0, LEGEND_TOP);
    for (const [o, c] of stops(lg.scale)) g.addColorStop(o, c);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(bx, LEGEND_TOP, 10, 160, 3);
    ctx.fill();
    ctx.fillStyle = t.axis;
    ctx.textBaseline = 'top';
    ctx.fillText(s.vmax, bx + 18, LEGEND_TOP);
    ctx.textBaseline = 'bottom';
    ctx.fillText(s.vmin, bx + 18, LEGEND_TOP + 160);
    if (lg.na) {
      ctx.fillStyle = t.na;
      ctx.beginPath();
      ctx.roundRect(bx - 1, LEGEND_TOP + 172, 12, 12, 3);
      ctx.fill();
      ctx.fillStyle = t.axis;
      ctx.textBaseline = 'middle';
      ctx.fillText('NA', bx + 18, LEGEND_TOP + 178);
    }
  }
}

/** The figure drawn on a new canvas at `scale` device px per CSS px. */
export function figureCanvas(s: FigureSpec, scale: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = Math.round(s.w * scale);
  cv.height = Math.round(s.h * scale);
  drawFigure(cv.getContext('2d')!, s, scale);
  return cv;
}

export async function savePng(name: string, s: FigureSpec, dpi: number) {
  const cv = figureCanvas(s, dpi / 100);
  const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'));
  if (!blob) throw new Error('PNG export failed');
  saveBytes(`${name}.png`, new Uint8Array(await blob.arrayBuffer()), 'image/png');
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The figure as SVG text (points as circles, labels as text). */
export function figureSvg(s: FigureSpec): string {
  const t = s.theme;
  const r: Rect = { l: s.box.l + s.rect.l, t: s.box.t + s.rect.t, w: s.rect.w, h: s.rect.h };
  const font = esc(t.font);
  const mono = esc(t.mono);
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${s.w}" height="${s.h}" viewBox="0 0 ${s.w} ${s.h}">`);
  out.push(`<rect width="100%" height="100%" fill="${t.bg}"/>`);
  out.push(
    `<text x="16" y="28" font-family="${font}" font-size="12" fill="${t.muted}"><tspan font-family="${mono}" font-size="16" font-weight="600" fill="${t.ink}">${esc(s.title)}</tspan> colored by <tspan font-family="${mono}" font-weight="500" fill="${t.ink}">${esc(s.colorLabel)}</tspan> ${esc(s.nCells)}\u00a0cells</text>`,
  );
  out.push(`<defs><clipPath id="plot"><rect x="${r.l}" y="${r.t}" width="${r.w}" height="${r.h}"/></clipPath></defs>`);
  out.push(`<g clip-path="url(#plot)">${svgPoints(s.x, s.y, s.enc, slotColors(s.enc, t), s.view, r, s.diameter, s.opacity)}</g>`);
  if (s.labels?.length) out.push(`<g clip-path="url(#plot)">${svgLabels(s.labels, t, s.box.l, s.box.t)}</g>`);
  out.push(`<rect x="${r.l + 0.5}" y="${r.t + 0.5}" width="${r.w - 1}" height="${r.h - 1}" fill="none" stroke="${t.frame}"/>`);
  if (s.ticks) out.push(svgTicks(viewTicks(s.view, r, s.ticks), r, t, { l: s.box.l, r: s.w }));
  out.push(`<text x="${s.w / 2}" y="${s.h - 6}" text-anchor="middle" font-family="${font}" font-size="12" fill="${t.axis}">${esc(s.xLabel)}</text>`);
  out.push(`<text transform="translate(16 ${s.h / 2}) rotate(-90)" text-anchor="middle" font-family="${font}" font-size="12" fill="${t.axis}">${esc(s.yLabel)}</text>`);
  const lg = s.enc.legend;
  const right = s.w - LEGEND_RIGHT;
  if (lg.kind === 'categorical') {
    const rows = legendRows(s);
    // no text metrics here: size the box by character count
    const wLabel = Math.max(s.legendTitle.length, ...rows.map((row) => row.label.length)) * 7;
    const wCount = Math.max(0, ...rows.map((row) => row.count.length)) * 7;
    const bw = Math.max(130, 12 + 20 + wLabel + 12 + wCount + 12);
    const bh = 8 + 18 + rows.length * ROW + 8;
    const bx = right - bw;
    out.push(`<rect x="${bx + 0.5}" y="${LEGEND_TOP + 0.5}" width="${bw - 1}" height="${bh - 1}" rx="6" fill="${t.surface}" stroke="${t.line}"/>`);
    out.push(`<text x="${bx + 12}" y="${LEGEND_TOP + 21}" font-family="${mono}" font-size="12" font-weight="600" fill="${t.muted}">${esc(s.legendTitle)}</text>`);
    rows.forEach((row, i) => {
      const cy = LEGEND_TOP + 8 + 18 + i * ROW + ROW / 2;
      if (row.color) out.push(`<rect x="${bx + 12}" y="${cy - 6}" width="12" height="12" rx="3" fill="${row.color}"/>`);
      out.push(`<text x="${bx + 12 + (row.color ? 20 : 0)}" y="${cy + 4}" font-family="${font}" font-size="12" fill="${row.color ? t.ink : t.muted}">${esc(row.label)}</text>`);
      if (row.count) out.push(`<text x="${bx + bw - 12}" y="${cy + 4}" text-anchor="end" font-family="${font}" font-size="12" fill="${t.muted}">${esc(row.count)}</text>`);
    });
  } else if (lg.kind === 'continuous') {
    const wl = Math.max(s.vmax.length, s.vmin.length) * 7;
    const bx = right - wl - 18;
    out.push(`<defs><linearGradient id="scale" x1="0" y1="1" x2="0" y2="0">${stops(lg.scale).map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient></defs>`);
    out.push(`<rect x="${bx}" y="${LEGEND_TOP}" width="10" height="160" rx="3" fill="url(#scale)"/>`);
    out.push(`<text x="${bx + 18}" y="${LEGEND_TOP + 10}" font-family="${font}" font-size="12" fill="${t.axis}">${esc(s.vmax)}</text>`);
    out.push(`<text x="${bx + 18}" y="${LEGEND_TOP + 160}" font-family="${font}" font-size="12" fill="${t.axis}">${esc(s.vmin)}</text>`);
    if (lg.na) {
      out.push(`<rect x="${bx - 1}" y="${LEGEND_TOP + 172}" width="12" height="12" rx="3" fill="${t.na}"/>`);
      out.push(`<text x="${bx + 18}" y="${LEGEND_TOP + 182}" font-family="${font}" font-size="12" fill="${t.axis}">NA</text>`);
    }
  }
  out.push('</svg>');
  return out.join('\n');
}

export function saveSvg(name: string, s: FigureSpec) {
  saveText(`${name}.svg`, figureSvg(s), 'image/svg+xml');
}
