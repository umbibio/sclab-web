// The debug UMAP explorer's small multiples (state/umapGrid.svelte.ts): one panel drawn on a canvas with the cell
// plot's sprites (render.ts), and Export grid's PNG, every panel in one figure with its label and the shared legend.
import { saveBytes } from '../download';
import { stops, type PlotTheme } from './colormaps';
import { factorsOf, fmtValue, slotColors, type Encoded } from './encode';
import { autoMarkerSize, buildAtlas, drawPoints, fitView, type Rect } from './render';

export interface PanelData {
  x: Float32Array;
  y: Float32Array;
  xr: [number, number] | null;
  yr: [number, number] | null;
}

/** Marker diameter (CSS px) of a panel `side` px wide: the cell plot's automatic size, a little smaller. */
export const panelDiameter = (n: number, side: number) => Math.max(1, autoMarkerSize(n, side, side) * 0.8);

/** One panel into `ctx` (identity transform, device px) inside `rect` (CSS px) at `scale` device px per CSS px:
 *  background, points (equal axes), frame. */
export function drawPanel(ctx: CanvasRenderingContext2D, p: PanelData, enc: Encoded, theme: PlotTheme, rect: Rect, scale: number, colors = slotColors(enc, theme)) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = theme.bg;
  ctx.fillRect(rect.l * scale, rect.t * scale, rect.w * scale, rect.h * scale);
  const view = fitView(p.xr, p.yr, rect, true);
  const atlas = buildAtlas(colors, factorsOf(enc), panelDiameter(p.x.length, Math.min(rect.w, rect.h)), scale);
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.l * scale, rect.t * scale, rect.w * scale, rect.h * scale);
  ctx.clip();
  drawPoints(ctx, p.x, p.y, enc, atlas, view, rect, scale, 0.85);
  ctx.restore();
  ctx.strokeStyle = theme.frame;
  ctx.lineWidth = scale;
  ctx.strokeRect((rect.l + 0.5) * scale, (rect.t + 0.5) * scale, (rect.w - 1) * scale, (rect.h - 1) * scale);
}

export interface GridFigure {
  title: string;
  /** the second title line (what ran) */
  sub: string;
  panels: (PanelData & { label: string; time: string })[];
  /** panels per row */
  cols: number;
  enc: Encoded;
  theme: PlotTheme;
  legendTitle: string;
}

const SIDE = 200;
const GAP = 16;
const LABEL = 34;
const HEAD = 56;
const PAD = 16;
const LEGEND_W = 180;
const ROW = 18;
const MAX_ROWS = 40;

/** The figure's size in CSS px. */
export function figureSize(f: Pick<GridFigure, 'panels' | 'cols' | 'enc'>): { w: number; h: number } {
  const cols = Math.max(1, Math.min(f.cols, f.panels.length));
  const rows = Math.ceil(f.panels.length / cols);
  const legend = f.enc.legend.kind === 'none' ? 0 : LEGEND_W;
  const legendH = f.enc.legend.kind === 'categorical' ? HEAD + 24 + Math.min(MAX_ROWS + 1, f.enc.legend.items.length + (f.enc.legend.na ? 1 : 0)) * ROW : 0;
  return { w: PAD * 2 + cols * SIDE + (cols - 1) * GAP + legend, h: Math.max(HEAD + rows * (SIDE + LABEL + GAP) + PAD, legendH + PAD) };
}

/** The whole grid on a new canvas at `scale` device px per CSS px. */
export function gridCanvas(f: GridFigure, scale: number): HTMLCanvasElement {
  const { w, h } = figureSize(f);
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * scale);
  cv.height = Math.round(h * scale);
  const ctx = cv.getContext('2d')!;
  const t = f.theme;
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, 0, cv.width, cv.height);
  const text = (s: string, x: number, y: number, size: number, color: string, font = t.font, weight = '400') => {
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.fillStyle = color;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(s, x, y);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };
  text(f.title, PAD, 24, 15, t.ink, t.font, '600');
  text(f.sub, PAD, 44, 12, t.muted);
  const cols = Math.max(1, Math.min(f.cols, f.panels.length));
  const colors = slotColors(f.enc, t);
  f.panels.forEach((p, i) => {
    const l = PAD + (i % cols) * (SIDE + GAP);
    const top = HEAD + Math.floor(i / cols) * (SIDE + LABEL + GAP);
    text(p.label, l, top + 13, 11, t.ink, t.mono);
    text(p.time, l, top + 28, 11, t.muted, t.mono);
    drawPanel(ctx, p, f.enc, t, { l, t: top + LABEL, w: SIDE, h: SIDE }, scale, colors);
  });
  // the shared legend
  const lg = f.enc.legend;
  const lx = PAD + cols * SIDE + (cols - 1) * GAP + 24;
  if (lg.kind !== 'none') text(f.legendTitle, lx, HEAD + 13, 12, t.ink, t.mono, '600');
  if (lg.kind === 'categorical') {
    const rows = lg.items.slice(0, MAX_ROWS);
    rows.forEach((it, j) => {
      const y = HEAD + 24 + j * ROW;
      ctx.fillStyle = colors[it.slot];
      ctx.beginPath();
      ctx.arc((lx + 5) * scale, (y + 6) * scale, 5 * scale, 0, Math.PI * 2);
      ctx.fill();
      text(it.label, lx + 16, y + 10, 11, t.ink);
    });
    if (lg.items.length > MAX_ROWS) text(`+${lg.items.length - MAX_ROWS} more`, lx, HEAD + 24 + MAX_ROWS * ROW + 10, 11, t.muted);
    else if (lg.na) {
      const y = HEAD + 24 + rows.length * ROW;
      ctx.fillStyle = t.na;
      ctx.beginPath();
      ctx.arc((lx + 5) * scale, (y + 6) * scale, 5 * scale, 0, Math.PI * 2);
      ctx.fill();
      text('NA', lx + 16, y + 10, 11, t.muted);
    }
  } else if (lg.kind === 'continuous') {
    const top = HEAD + 24;
    const gh = 160;
    const g = ctx.createLinearGradient(0, (top + gh) * scale, 0, top * scale);
    for (const [o, c] of stops(lg.scale)) g.addColorStop(o, c);
    ctx.fillStyle = g;
    ctx.fillRect(lx * scale, top * scale, 12 * scale, gh * scale);
    text(fmtValue(lg.max), lx + 18, top + 10, 11, t.ink, t.mono);
    text(fmtValue(lg.min), lx + 18, top + gh, 11, t.ink, t.mono);
  }
  return cv;
}

/** Export grid's PNG (2 device px per CSS px). */
export async function saveGridPng(name: string, f: GridFigure, scale = 2) {
  const cv = gridCanvas(f, scale);
  const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'));
  if (!blob) throw new Error('PNG export failed');
  saveBytes(`${name}.png`, new Uint8Array(await blob.arrayBuffer()), 'image/png');
}
