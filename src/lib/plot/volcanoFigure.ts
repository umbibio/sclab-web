// The volcano figure of a DE result group, drawn on any canvas at any scale: the plot tab draws it at the device pixel
// ratio, a pinned snapshot (Views tab) redraws it at the PNG's dpi. Pure drawing: the component owns the data, the
// size and the hover, and hands over what to draw.
import type { Brush, VolcanoData } from '../state/results.svelte';

export const LFC_CUT = 1;

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const minus = (n: number) => String(n).replace('-', '−');

const niceStep = (max: number, n: number) => {
  const raw = max / n;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
};

export interface VolcanoRange {
  xmax: number;
  ymin: number;
  ymax: number;
}

const quantile = (a: number[], q: number) => {
  if (!a.length) return 0;
  const s = Float64Array.from(a).sort();
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

/** Axis ranges from the finite values: x symmetric, the largest |logFC| with 5 % padding (2 at least), leaving out the
 *  points that stand for an infinite logFC (`off`: a mean of 0 in one group, ±25 to ±35 from the pseudo-count); y from 0
 *  (a score: from its low end) to its 99.9th percentile with 4 % padding. What lies beyond sits on the frame. */
export function volcanoRange(d: Pick<VolcanoData, 'logfc' | 'neglog10_padj' | 'y_kind' | 'off'> | null): VolcanoRange {
  if (!d || !d.logfc.length) return { xmax: 2, ymin: 0, ymax: 2 };
  const off = new Set(d.off ?? []);
  let m = 0;
  d.logfc.forEach((v, i) => {
    if (Number.isFinite(v) && !off.has(i)) m = Math.max(m, Math.abs(v));
  });
  const ys = d.neglog10_padj.filter(Number.isFinite);
  const xmax = Math.max(2, Math.ceil(m * 1.05));
  const ymax = Math.max(2, Math.ceil(quantile(ys, 0.999) * 1.04));
  const ymin = d.y_kind === 'score' ? Math.min(0, Math.floor(quantile(ys, 0.001) * 1.04)) : 0;
  return { xmax, ymin, ymax };
}

/** The y axis' ticks. */
export function yTicks(range: VolcanoRange, mini: boolean): number[] {
  const { ymin, ymax } = range;
  const ys = niceStep(ymax - ymin, mini ? 2 : 5);
  const out: number[] = [];
  for (let t = Math.ceil(ymin / ys) * ys; t <= ymax; t += ys) out.push(t);
  return out;
}
const yTickText = (t: number) => minus(Math.round(t * 10) / 10);
/** the y title's band at the left edge (12 px text turned; its center at half of it) */
const TITLE_BAND = 16;

/** The left margin: the y title's band, a gap, the widest tick label (`measure`: its width at 12 px; by default 7.5 px a
 *  character, tabular figures), a gap to the frame; `base` at least. */
export function volcanoLeft(range: VolcanoRange, mini: boolean, base: number, measure = (t: string) => t.length * 7.5): number {
  const w = Math.max(0, ...yTicks(range, mini).map((t) => measure(yTickText(t))));
  return Math.max(base, Math.ceil(TITLE_BAND + 4 + w + 4));
}

export interface VolcanoTheme {
  frame: string;
  axis: string;
  na: string;
  up: string;
  down: string;
  ink: string;
  halo: string;
  /** background (a snapshot fills it; the plot tab's canvas is transparent) */
  bg: string;
  font: string;
  mono: string;
  /** a gene label as drawn (its symbol; docs/contracts/gene-names.md); absent: the gene */
  show?: (gene: string) => string;
}

/** The colors and fonts the figure takes from the page's CSS variables. */
export function volcanoTheme(el: Element): VolcanoTheme {
  const css = getComputedStyle(el);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    frame: v('--sc-plot-frame'),
    axis: v('--sc-plot-axis'),
    na: v('--sc-plot-na'),
    up: v('--sc-de-up'),
    down: v('--sc-de-down'),
    ink: v('--sc-overlay'),
    halo: v('--sc-overlay-halo'),
    bg: v('--sc-plot-bg') || '#FFFFFF',
    font: css.fontFamily,
    mono: v('--sc-font-mono'),
  };
}

export interface VolcanoDraw {
  /** CSS px */
  w: number;
  h: number;
  mini: boolean;
  M: { l: number; r: number; t: number; b: number };
  d: VolcanoData | null;
  range: VolcanoRange;
  /** pixel positions of the points at w x h */
  px: Float32Array;
  py: Float32Array;
  /** -1 down, 1 up, 0 not significant */
  cls: Int8Array;
  byScore: boolean;
  /** adj. p cut-off, null: none */
  padj: number | null;
  pCut: number;
  brush: Brush | null;
  /** a box being drawn, pixels */
  drag: { x0: number; y0: number; x1: number; y1: number } | null;
  /** index of the hovered point, -1 none */
  hover: number;
  /** index of the selected gene, -1 none */
  selIndex: number;
  theme: VolcanoTheme;
}

/** Draw the figure on `ctx` (w x h CSS px) at `scale` device px per CSS px. `fill`: paint the background first. */
export function drawVolcano(ctx: CanvasRenderingContext2D, scale: number, p: VolcanoDraw, fill = false) {
  const { w, h, mini, M, d, range, px, py, cls, byScore, padj, pCut, brush, drag, hover: hv, selIndex, theme: C } = p;
  const { font, mono } = C;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (fill) {
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, w, h);
  } else ctx.clearRect(0, 0, w, h);
  const pw = Math.max(10, w - M.l - M.r);
  const ph = Math.max(10, h - M.t - M.b);
  const { xmax, ymin, ymax } = range;
  const X = (x: number) => M.l + ((clamp(x, -xmax, xmax) + xmax) / (2 * xmax)) * pw;
  const Y = (y: number) => M.t + ph - ((clamp(y, ymin, ymax) - ymin) / (ymax - ymin)) * ph;

  ctx.font = `12px ${font}`;
  ctx.lineWidth = 1;
  ctx.strokeStyle = C.frame;
  ctx.strokeRect(M.l + 0.5, M.t + 0.5, pw - 1, ph - 1);
  ctx.fillStyle = C.axis;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const xs = mini ? Math.max(1, niceStep(xmax * 2, 4)) : Math.max(1, niceStep(xmax * 2, 8));
  for (let t = Math.ceil(-xmax / xs) * xs; t <= xmax; t += xs) {
    if (t === -xmax) continue; // on the frame's corner, it would touch the y-axis labels
    ctx.fillText(minus(t), X(t), M.t + ph + 3);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const t of yTicks(range, mini)) ctx.fillText(yTickText(t), M.l - 4, Y(t));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('logFC', M.l + pw / 2, h - 1);
  ctx.save();
  ctx.translate(TITLE_BAND / 2, M.t + ph / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = 'middle';
  ctx.fillText(byScore ? 'Score' : '−log10 adj. p', 0, 0);
  ctx.restore();

  // thresholds
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = C.frame;
  ctx.beginPath();
  for (const x of [-LFC_CUT, LFC_CUT]) {
    if (x > -xmax && x < xmax) {
      ctx.moveTo(Math.round(X(x)) + 0.5, M.t);
      ctx.lineTo(Math.round(X(x)) + 0.5, M.t + ph);
    }
  }
  if (!byScore && padj !== null && pCut < ymax) {
    ctx.moveTo(M.l, Math.round(Y(pCut)) + 0.5);
    ctx.lineTo(M.l + pw, Math.round(Y(pCut)) + 0.5);
  }
  ctx.stroke();
  ctx.restore();
  if (!d) return;

  const n = d.genes.length;
  const r0 = mini ? 1.4 : 2.1;
  const r1 = mini ? 1.8 : 2.8;
  const pass = (want: number, color: string, r: number, alpha: number) => {
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (let j = 0; j < n; j++) {
      if (cls[j] === want) {
        ctx.moveTo(px[j] + r, py[j]);
        ctx.arc(px[j], py[j], r, 0, 6.2832);
      }
    }
    ctx.fill();
    ctx.globalAlpha = 1;
  };
  pass(0, C.na, r0, 0.8);
  pass(-1, C.down, r1, 0.9);
  pass(1, C.up, r1, 0.9);

  const ring = (x: number, y: number, r: number, wd: number) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 6.2832);
    ctx.strokeStyle = C.halo;
    ctx.lineWidth = wd + 4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 6.2832);
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = wd;
    ctx.stroke();
    ctx.lineWidth = 1;
  };

  // the box (under the labels, which carry their own halo)
  const rect = (x0: number, y0: number, x1: number, y1: number) => {
    const a = Math.min(x0, x1);
    const b = Math.min(y0, y1);
    ctx.strokeStyle = C.halo;
    ctx.lineWidth = 5.5;
    ctx.strokeRect(a, b, Math.abs(x1 - x0), Math.abs(y1 - y0));
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(a, b, Math.abs(x1 - x0), Math.abs(y1 - y0));
    ctx.lineWidth = 1;
  };
  if (brush) rect(X(brush.x0), Y(brush.y0), X(brush.x1), Y(brush.y1));
  if (drag) rect(drag.x0, drag.y0, drag.x1, drag.y1);

  // full: the 10 most significant genes, labeled with leader lines (ink on a white halo)
  if (!mini) {
    const top: number[] = [];
    for (let i = 0; i < n; i++) if (cls[i]) top.push(i);
    top.sort((a, b) => (byScore ? Math.abs(d.neglog10_padj[b]) - Math.abs(d.neglog10_padj[a]) : d.neglog10_padj[b] - d.neglog10_padj[a]));
    ctx.font = `600 12px ${mono}`;
    ctx.textBaseline = 'middle';
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const offs: number[][] = [];
    for (const ox of [14, 28, 44, 62, 82, 104]) for (const oy of [0, -12, 12, -24, 24, -38, 38, -54, 54]) offs.push([ox, oy]);
    let labeled = 0;
    for (const j of top.slice(0, 60)) {
      if (labeled >= 10) break;
      const text = C.show ? C.show(d.genes[j]) : d.genes[j];
      const tw = ctx.measureText(text).width;
      let best: { lx: number; ly: number; dir: number; box: (typeof placed)[number] } | null = null;
      const first = d.logfc[j] >= 0 ? 1 : -1;
      search: for (const [ox, oy] of offs) {
        for (const dir of [first, -first]) {
          const lx = px[j] + dir * ox;
          const ly = py[j] + oy;
          const box = { x0: dir > 0 ? lx : lx - tw, x1: dir > 0 ? lx + tw : lx, y0: ly - 8, y1: ly + 8 };
          if (box.x0 < M.l + 2 || box.x1 > M.l + pw - 2 || box.y0 < M.t + 2 || box.y1 > M.t + ph - 2) continue;
          if (placed.some((q) => box.x0 < q.x1 + 6 && box.x1 > q.x0 - 6 && box.y0 < q.y1 + 3 && box.y1 > q.y0 - 3)) continue;
          // keep clear of the other points' labels' neighbours only by box; a leader line joins label and point
          best = { lx, ly, dir, box };
          break search;
        }
      }
      if (!best) continue;
      labeled++;
      placed.push(best.box);
      const dir = best.dir;
      ctx.strokeStyle = C.axis;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px[j] + dir * (r1 + 1), py[j]);
      ctx.lineTo(best.lx - dir * 2, best.ly);
      ctx.stroke();
      ctx.textAlign = dir > 0 ? 'left' : 'right';
      ctx.strokeStyle = C.halo;
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeText(text, best.lx, best.ly);
      ctx.fillStyle = C.ink;
      ctx.fillText(text, best.lx, best.ly);
      ctx.lineWidth = 1;
    }
  }

  // hovered point (here, or the table's row): enlarged with a thin ring; selected gene: ink ring on a white halo
  if (hv >= 0) {
    ctx.fillStyle = cls[hv] > 0 ? C.up : cls[hv] < 0 ? C.down : C.na;
    ctx.beginPath();
    ctx.arc(px[hv], py[hv], r1 + 2, 0, 6.2832);
    ctx.fill();
    ring(px[hv], py[hv], r1 + 2.5, 1);
  }
  if (selIndex >= 0) ring(px[selIndex], py[selIndex], mini ? 5 : 7, 1.5);
}
