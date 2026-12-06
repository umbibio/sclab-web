// Scatter drawing on a 2D canvas, fast enough for 50k+ points: every (color slot, size bucket) disc is drawn once
// into a sprite atlas at device pixels, then each point is one drawImage at whole device pixels, in draw order.
// The same code draws the PNG export (at the export scale); points.svg writes the same marks as SVG.
import type { Encoded } from './encode';
import { factorsOf, SIZE_FACTORS } from './encode';

/** A data window: x from x0 to x1, y from y0 to y1. */
export interface View {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** How far two windows may differ to count as the same: each edge within this fraction of the span (a few px of a plot
 *  is several times more; float noise and sub-pixel moves far less). */
export const VIEW_TOL = 1e-3;

/** Whether `a` and `b` show the same window up to VIEW_TOL. */
export function sameView(a: View, b: View, tol = VIEW_TOL): boolean {
  const tx = Math.abs(b.x1 - b.x0) * tol;
  const ty = Math.abs(b.y1 - b.y0) * tol;
  return Math.abs(a.x0 - b.x0) <= tx && Math.abs(a.x1 - b.x1) <= tx && Math.abs(a.y0 - b.y0) <= ty && Math.abs(a.y1 - b.y1) <= ty;
}

/** The plot rectangle in CSS px. */
export interface Rect {
  l: number;
  t: number;
  w: number;
  h: number;
}

/** scanpy/sclab's automatic marker diameter (px) for n cells on a w × h plot (sclab auto_marker_size). */
export function autoMarkerSize(n: number, w: number, h: number): number {
  const side = Math.sqrt(Math.max(w, 1) * Math.max(h, 1));
  return Math.min(20, Math.max(1, (Math.sqrt(120_000 / Math.max(n, 1)) * side) / 288));
}

/** The data window that fits the ranges with a 4% margin; `equal`: the same units per px on both axes. */
export function fitView(xr: [number, number] | null, yr: [number, number] | null, rect: Rect, equal: boolean): View {
  let [x0, x1] = xr ?? [0, 1];
  let [y0, y1] = yr ?? [0, 1];
  if (x1 - x0 <= 0) [x0, x1] = [x0 - 0.5, x0 + 0.5];
  if (y1 - y0 <= 0) [y0, y1] = [y0 - 0.5, y0 + 0.5];
  const px = (x1 - x0) * 0.04;
  const py = (y1 - y0) * 0.04;
  const v = { x0: x0 - px, x1: x1 + px, y0: y0 - py, y1: y1 + py };
  return equal ? equalize(v, rect) : v;
}

/** Widen one axis of `v` so both have the same units per px. */
export function equalize(v: View, rect: Rect): View {
  const kx = (v.x1 - v.x0) / Math.max(1, rect.w);
  const ky = (v.y1 - v.y0) / Math.max(1, rect.h);
  if (kx > ky) {
    const c = (v.y0 + v.y1) / 2;
    const half = (kx * rect.h) / 2;
    return { ...v, y0: c - half, y1: c + half };
  }
  const c = (v.x0 + v.x1) / 2;
  const half = (ky * rect.w) / 2;
  return { ...v, x0: c - half, x1: c + half };
}

/** Atlas area cap in device px² (16M px ≈ 64 MB); beyond it drawPoints falls back to arcs. */
const ATLAS_MAX_PX = 16_000_000;

export interface Atlas {
  /** null when the sprites would take too much memory; points are then drawn as paths */
  canvas: HTMLCanvasElement | OffscreenCanvas | null;
  colors: string[];
  /** cell side in device px */
  cell: number;
  cols: number;
  nSizes: number;
  /** device-px diameter per size bucket */
  diam: number[];
}

/** Discs of every slot color × size bucket, `d` CSS px across at size 1×, at `scale` device px per CSS px. */
export function buildAtlas(colors: string[], sized: boolean | number[], d: number, scale: number): Atlas {
  // a list: the size factors per bucket (Encoded.factors, factorsOf)
  const factors = Array.isArray(sized) ? sized : sized ? SIZE_FACTORS : [1];
  const diam = factors.map((f) => Math.max(1, d * f * scale));
  const cell = Math.ceil(Math.max(...diam)) + 2;
  const nSizes = factors.length;
  const count = colors.length * nSizes;
  if (cell * cell * count > ATLAS_MAX_PX) return { canvas: null, colors, cell, cols: 1, nSizes, diam };
  const cols = Math.max(1, Math.min(count, Math.floor(4096 / cell)));
  const rows = Math.ceil(count / cols);
  const cv = document.createElement('canvas');
  cv.width = cols * cell;
  cv.height = rows * cell;
  const ctx = cv.getContext('2d')!;
  for (let c = 0; c < colors.length; c++) {
    ctx.fillStyle = colors[c];
    for (let s = 0; s < nSizes; s++) {
      const k = c * nSizes + s;
      const cx = (k % cols) * cell + cell / 2;
      const cy = Math.floor(k / cols) * cell + cell / 2;
      const r = diam[s] / 2;
      ctx.beginPath();
      if (r <= 0.75) ctx.rect(cx - r, cy - r, 2 * r, 2 * r);
      else ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return { canvas: cv, colors, cell, cols, nSizes, diam };
}

/** Draw the points of `x`/`y` (data) into `ctx` (identity transform, device px) for `view` in `rect` (CSS px) at
 *  `scale` device px per CSS px. Points outside the rect are skipped; the caller clips. */
export function drawPoints(
  ctx: CanvasRenderingContext2D,
  x: Float32Array,
  y: Float32Array,
  e: Encoded,
  atlas: Atlas,
  view: View,
  rect: Rect,
  scale: number,
  opacity: number,
) {
  const kx = (rect.w * scale) / (view.x1 - view.x0);
  const ky = (rect.h * scale) / (view.y1 - view.y0);
  const ox = rect.l * scale - view.x0 * kx;
  const oy = (rect.t + rect.h) * scale + view.y0 * ky;
  const { cell, cols, nSizes } = atlas;
  const half = cell / 2;
  const L = rect.l * scale - cell;
  const R = (rect.l + rect.w) * scale + cell;
  const T = rect.t * scale - cell;
  const B = (rect.t + rect.h) * scale + cell;
  const { order, slot, size } = e;
  ctx.globalAlpha = opacity;
  if (!atlas.canvas) {
    // big markers × many colors: draw paths, batched per run of the same slot·size
    let cur = -1;
    ctx.beginPath();
    for (let j = 0; j < order.length; j++) {
      const i = order[j];
      const px = ox + x[i] * kx;
      const py = oy - y[i] * ky;
      if (!(px >= L && px <= R && py >= T && py <= B)) continue;
      const s = size ? size[i] : 0;
      const k = slot[i] * nSizes + s;
      if (k !== cur) {
        if (cur >= 0) ctx.fill();
        ctx.fillStyle = atlas.colors[slot[i]];
        ctx.beginPath();
        cur = k;
      }
      const r = atlas.diam[s] / 2;
      ctx.moveTo(px + r, py);
      ctx.arc(px, py, r, 0, Math.PI * 2);
    }
    if (cur >= 0) ctx.fill();
    ctx.globalAlpha = 1;
    return;
  }
  const img = atlas.canvas as CanvasImageSource;
  for (let j = 0; j < order.length; j++) {
    const i = order[j];
    const px = ox + x[i] * kx;
    const py = oy - y[i] * ky;
    if (!(px >= L && px <= R && py >= T && py <= B)) continue; // NaN fails too
    const k = slot[i] * nSizes + (size ? size[i] : 0);
    ctx.drawImage(img, (k % cols) * cell, ((k / cols) | 0) * cell, cell, cell, Math.round(px - half), Math.round(py - half), cell, cell);
  }
  ctx.globalAlpha = 1;
}

/** Spatial index for hover: points bucketed on a grid over the data range. */
export interface Grid {
  g: number;
  x0: number;
  y0: number;
  sx: number;
  sy: number;
  start: Uint32Array;
  items: Uint32Array;
}

export function buildGrid(x: Float32Array, y: Float32Array, xr: [number, number] | null, yr: [number, number] | null): Grid | null {
  if (!xr || !yr) return null;
  const n = x.length;
  const g = Math.max(8, Math.min(512, Math.round(Math.sqrt(n / 4))));
  const sx = g / (xr[1] - xr[0] || 1);
  const sy = g / (yr[1] - yr[0] || 1);
  const cellOf = new Int32Array(n);
  const start = new Uint32Array(g * g + 1);
  for (let i = 0; i < n; i++) {
    const cx = Math.floor((x[i] - xr[0]) * sx);
    const cy = Math.floor((y[i] - yr[0]) * sy);
    if (!(cx >= -1 && cy >= -1 && cx <= g && cy <= g)) {
      cellOf[i] = -1;
      continue;
    }
    const c = Math.min(g - 1, Math.max(0, cy)) * g + Math.min(g - 1, Math.max(0, cx));
    cellOf[i] = c;
    start[c + 1]++;
  }
  for (let c = 0; c < g * g; c++) start[c + 1] += start[c];
  const fill = start.slice(0, g * g);
  const items = new Uint32Array(start[g * g]);
  for (let i = 0; i < n; i++) if (cellOf[i] >= 0) items[fill[cellOf[i]]++] = i;
  return { g, x0: xr[0], y0: yr[0], sx, sy, start, items };
}

/** The point under (px, py) (CSS px): the topmost drawn (highest `rank`) within `hit` px, else the nearest within
 *  `near` px; -1 if none. */
export function pick(
  grid: Grid,
  x: Float32Array,
  y: Float32Array,
  rank: Uint32Array,
  view: View,
  rect: Rect,
  px: number,
  py: number,
  hit: number,
  near: number,
): number {
  const kx = rect.w / (view.x1 - view.x0);
  const ky = rect.h / (view.y1 - view.y0);
  const dx = view.x0 + (px - rect.l) / kx;
  const dy = view.y0 + (rect.t + rect.h - py) / ky;
  const rx = near / kx;
  const ry = near / ky;
  const { g, sx, sy, start, items } = grid;
  const cx0 = Math.max(0, Math.floor((dx - rx - grid.x0) * sx));
  const cx1 = Math.min(g - 1, Math.floor((dx + rx - grid.x0) * sx));
  const cy0 = Math.max(0, Math.floor((dy - ry - grid.y0) * sy));
  const cy1 = Math.min(g - 1, Math.floor((dy + ry - grid.y0) * sy));
  let top = -1;
  let topRank = -1;
  let best = -1;
  let bd = near * near;
  const hit2 = hit * hit;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const c = cy * g + cx;
      for (let k = start[c]; k < start[c + 1]; k++) {
        const i = items[k];
        const ex = (x[i] - dx) * kx;
        const ey = (y[i] - dy) * ky;
        const d2 = ex * ex + ey * ey;
        if (d2 <= hit2 && rank[i] > topRank) {
          topRank = rank[i];
          top = i;
        }
        if (d2 < bd) {
          bd = d2;
          best = i;
        }
      }
    }
  }
  return top >= 0 ? top : best;
}

/** SVG circles of the points, in draw order (consecutive points of one color share a group). */
export function svgPoints(x: Float32Array, y: Float32Array, e: Encoded, colors: string[], view: View, rect: Rect, d: number, opacity: number): string {
  const kx = rect.w / (view.x1 - view.x0);
  const ky = rect.h / (view.y1 - view.y0);
  const out: string[] = [];
  const factors = factorsOf(e);
  let cur = -1;
  for (let j = 0; j < e.order.length; j++) {
    const i = e.order[j];
    const px = rect.l + (x[i] - view.x0) * kx;
    const py = rect.t + rect.h - (y[i] - view.y0) * ky;
    if (!(px >= rect.l && px <= rect.l + rect.w && py >= rect.t && py <= rect.t + rect.h)) continue;
    const s = e.slot[i];
    if (s !== cur) {
      if (cur >= 0) out.push('</g>');
      out.push(`<g fill="${colors[s]}">`);
      cur = s;
    }
    const r = (d * (e.size ? factors[e.size[i]] : 1)) / 2;
    out.push(`<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${r.toFixed(2)}"/>`);
  }
  if (cur >= 0) out.push('</g>');
  return `<g fill-opacity="${opacity}">${out.join('')}</g>`;
}
