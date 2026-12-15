// Drawing of the axis ticks of obs scatters (tick marks and tabular-numeral labels), on screen and in the PNG and
// SVG export: one canvas routine for both canvases, one SVG routine. Colors and sizes come from the plot theme.
import type { PlotTheme } from './colormaps';
import type { Rect } from './render';
import type { AxisMarks } from './ticks';
import { textBox, type AxisLabels } from './labelBoxes';

/** Tick mark length and the gap to its label (CSS px). */
export const TICK_LEN = 4;
/** Minor tick length (unlabeled, log axes). */
const MINOR_LEN = 2;
const LABEL_GAP = 3;

/** Space the labels need outside the plot rect (CSS px): left of it, and below it. */
export const TICK_MARGIN = { l: 48, b: 22 };

/** Fill `text` with every digit as wide as the "0" (tabular numerals; canvas text has no font-variant-numeric). */
function fillTabular(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, align: 'center' | 'right', digit: number) {
  const adv = [...text].map((ch) => (ch >= '0' && ch <= '9' ? digit : ctx.measureText(ch).width));
  const w = adv.reduce((a, b) => a + b, 0);
  let cx = align === 'center' ? x - w / 2 : x - w;
  ctx.textAlign = 'left';
  [...text].forEach((ch, i) => {
    ctx.fillText(ch, cx, y);
    cx += adv[i];
  });
}

/** Width of `text` as fillTabular draws it. */
function widthTabular(ctx: CanvasRenderingContext2D, text: string, digit: number): number {
  let w = 0;
  for (const ch of text) w += ch >= '0' && ch <= '9' ? digit : ctx.measureText(ch).width;
  return w;
}

/**
 * Ticks and labels along the bottom and left of `rect`. `ctx` has a transform of `scale` device px per CSS px; the
 * marks sit on whole device pixels. Labels that would leave [bounds.l, bounds.r] (x) or the top of the canvas are left out.
 * Returns the drawn labels' boxes (the hover readout hides the ones a value pill covers).
 */
export function drawTicks(ctx: CanvasRenderingContext2D, marks: AxisMarks, rect: Rect, t: PlotTheme, scale: number, bounds: { l: number; r: number }): AxisLabels {
  const out: AxisLabels = { x: [], y: [] };
  const lwDev = Math.max(1, Math.round(scale));
  const lw = lwDev / scale;
  const snap = (p: number) => (Math.round(p * scale - lwDev / 2) + lwDev / 2) / scale;
  ctx.save();
  ctx.font = `${t.fsSm}px ${t.font}`;
  const digit = ctx.measureText('0').width;
  ctx.strokeStyle = t.axis;
  ctx.fillStyle = t.axis;
  ctx.lineWidth = lw;
  ctx.textBaseline = 'middle';
  const bottom = rect.t + rect.h;
  ctx.beginPath();
  for (const m of marks.x) {
    const x = snap(m.px);
    ctx.moveTo(x, bottom);
    ctx.lineTo(x, bottom + (m.minor ? MINOR_LEN : TICK_LEN));
  }
  for (const m of marks.y) {
    const y = snap(m.px);
    ctx.moveTo(rect.l, y);
    ctx.lineTo(rect.l - (m.minor ? MINOR_LEN : TICK_LEN), y);
  }
  ctx.stroke();
  for (const m of marks.x) {
    if (m.minor) continue;
    const half = widthTabular(ctx, m.label, digit) / 2;
    if (m.px - half < bounds.l || m.px + half > bounds.r) continue;
    const y = bottom + TICK_LEN + LABEL_GAP + t.fsSm / 2;
    fillTabular(ctx, m.label, m.px, y, 'center', digit);
    out.x.push(textBox(half * 2, m.px, y, 'center', 'middle', t.fsSm));
  }
  for (const m of marks.y) {
    if (m.minor) continue;
    const lw = widthTabular(ctx, m.label, digit);
    if (lw > rect.l - TICK_LEN - LABEL_GAP - bounds.l) continue;
    fillTabular(ctx, m.label, rect.l - TICK_LEN - LABEL_GAP, m.px, 'right', digit);
    out.y.push(textBox(lw, rect.l - TICK_LEN - LABEL_GAP, m.px, 'right', 'middle', t.fsSm));
  }
  ctx.restore();
  return out;
}

/** The same ticks as SVG elements (no text metrics there: the label overlap check is by character count). */
export function svgTicks(marks: AxisMarks, rect: Rect, t: PlotTheme, bounds: { l: number; r: number }): string {
  const bottom = rect.t + rect.h;
  const font = t.font.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const cw = t.fsSm * 0.6;
  const out: string[] = [];
  const snap = (p: number) => Math.round(p - 0.5) + 0.5;
  const lines = [
    ...marks.x.map((m) => `M${snap(m.px)} ${bottom}v${m.minor ? MINOR_LEN : TICK_LEN}`),
    ...marks.y.map((m) => `M${rect.l} ${snap(m.px)}h${-(m.minor ? MINOR_LEN : TICK_LEN)}`),
  ];
  if (lines.length) out.push(`<path d="${lines.join('')}" fill="none" stroke="${t.axis}" stroke-width="1"/>`);
  const text = `font-family="${font}" font-size="${t.fsSm}" fill="${t.axis}" style="font-variant-numeric:tabular-nums"`;
  for (const m of marks.x) {
    if (m.minor) continue;
    const half = (m.label.length * cw) / 2;
    if (m.px - half < bounds.l || m.px + half > bounds.r) continue;
    out.push(`<text x="${m.px.toFixed(1)}" y="${(bottom + TICK_LEN + LABEL_GAP + t.fsSm / 2).toFixed(1)}" dy="0.35em" text-anchor="middle" ${text}>${m.label}</text>`);
  }
  for (const m of marks.y) {
    if (m.minor) continue;
    if (m.label.length * cw > rect.l - TICK_LEN - LABEL_GAP - bounds.l) continue;
    out.push(`<text x="${rect.l - TICK_LEN - LABEL_GAP}" y="${m.px.toFixed(1)}" dy="0.35em" text-anchor="end" ${text}>${m.label}</text>`);
  }
  return out.join('');
}
