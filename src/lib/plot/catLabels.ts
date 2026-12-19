// Category labels on the cell plot (docs/contracts/plot-tab.md §4): each category's name at the median position of its
// cells, 12 px semibold in ink with a 3 px halo in the plot's background color, no box. Collisions: a label is nudged up
// to one label height; if it still overlaps, the smaller category's label is hidden (the legend and hover still name
// it). Labels of categories with no selected cells dim like the points. Over LABELS_MAX categories there are none.
// 3D floats them at the median with no collision handling (gl3d). The same placement is drawn on screen, into the PNG
// and as SVG text.
import type { PlotTheme } from './colormaps';
import { UNUSED_ALPHA } from './encode';

/** Categories labelled at most: over this, the switch is off. */
export const LABELS_MAX = 40;

export const LABELS_TEXT = {
  /** the switch in Color › Metadata */
  field: 'Labels on plot',
  /** the switch's tooltip over LABELS_MAX categories */
  tooMany: `${LABELS_MAX} categories at most`,
} as const;

/** Label text size and halo, CSS px. */
export const LABEL_PX = 12;
export const LABEL_HALO = 3;
/** a label's box: the text with its halo around it */
export const LABEL_BOX_H = LABEL_PX + 2 * LABEL_HALO;

/** The canvas font of a label: 12 px semibold. */
export const labelFont = (family: string) => `600 ${LABEL_PX}px ${family}`;

/** Why the labels switch is off ('' = it isn't): more than LABELS_MAX categories. `n` null: not known (on). */
export const labelsOff = (n: number | null | undefined): string => (n != null && n > LABELS_MAX ? LABELS_TEXT.tooMany : '');

/** A category's median position (data units) and its cell count. */
export interface CatMedian {
  k: number;
  text: string;
  count: number;
  x: number;
  y: number;
  /** 3D only */
  z?: number;
}

function median(a: Float64Array): number {
  const n = a.length;
  if (!n) return NaN;
  a.sort();
  return n % 2 ? a[(n - 1) >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2;
}

/** The median position of each category's cells (cells with a missing position or category left out); categories
 *  without a placed cell are left out. Over LABELS_MAX categories: none. */
export function catMedians(
  codes: ArrayLike<number>,
  categories: string[],
  naCode: number,
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  z: ArrayLike<number> | null = null,
): CatMedian[] {
  const K = categories.length;
  if (!K || K > LABELS_MAX) return [];
  const n = Math.min(codes.length, x.length, y.length, z ? z.length : Infinity);
  const ok = (i: number) => {
    const c = codes[i];
    return c !== naCode && c >= 0 && c < K && Number.isFinite(x[i]) && Number.isFinite(y[i]) && (!z || Number.isFinite(z[i]));
  };
  const count = new Uint32Array(K);
  for (let i = 0; i < n; i++) if (ok(i)) count[codes[i]]++;
  const xs = Array.from(count, (c) => new Float64Array(c));
  const ys = Array.from(count, (c) => new Float64Array(c));
  const zs = z ? Array.from(count, (c) => new Float64Array(c)) : null;
  const fill = new Uint32Array(K);
  for (let i = 0; i < n; i++) {
    if (!ok(i)) continue;
    const k = codes[i];
    const j = fill[k]++;
    xs[k][j] = x[i];
    ys[k][j] = y[i];
    if (zs && z) zs[k][j] = z[i];
  }
  const out: CatMedian[] = [];
  for (let k = 0; k < K; k++) {
    if (!count[k]) continue;
    out.push({ k, text: categories[k], count: count[k], x: median(xs[k]), y: median(ys[k]), ...(zs ? { z: median(zs[k]) } : {}) });
  }
  return out;
}

/** Categories none of whose cells are selected (`unused[i]` 1: cell i outside the selection): their labels dim. */
export function dimmedCats(codes: ArrayLike<number>, naCode: number, nCats: number, unused: ArrayLike<number> | null): boolean[] {
  const dim = new Array<boolean>(nCats).fill(!!unused);
  if (!unused) return dim;
  const n = Math.min(codes.length, unused.length);
  for (let i = 0; i < n; i++) {
    const c = codes[i];
    if (!unused[i] && c !== naCode && c >= 0 && c < nCats) dim[c] = false;
  }
  return dim;
}

/** A label to place: its anchor (screen px, the median), its box size (text and halo) and its category's size. */
export interface LabelIn {
  k: number;
  text: string;
  count: number;
  x: number;
  y: number;
  w: number;
  h: number;
  dim?: boolean;
}

/** A placed label: its centre after the nudge; `shown` false when it was hidden (overlap, or anchor off the plot). */
export interface Placed extends LabelIn {
  shown: boolean;
}

/** Nudges tried in order, up to one label height `h` away: none, then the nearest first (vertical before sideways). */
export function nudges(h: number): [number, number][] {
  const steps = [0, -h / 2, h / 2, -h, h];
  const out: [number, number][] = [];
  for (const dy of steps) for (const dx of steps) if (Math.hypot(dx, dy) <= h + 1e-9) out.push([dx, dy]);
  return out.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]) || Math.abs(a[0]) - Math.abs(b[0]));
}

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

/** Place labels: the larger categories first (then by category order), each at its anchor or nudged up to one label
 *  height to clear the ones placed; one that can't is hidden (the smaller category gives way). Anchors outside
 *  `bounds` (a zoomed plot) are hidden. Returns the labels in input order. */
export function placeLabels(items: LabelIn[], bounds: { l: number; t: number; w: number; h: number } | null = null): Placed[] {
  const order = items.map((_, i) => i).sort((a, b) => items[b].count - items[a].count || items[a].k - items[b].k);
  const out: Placed[] = items.map((it) => ({ ...it, shown: false }));
  const placed: Placed[] = [];
  for (const i of order) {
    const it = items[i];
    if (!Number.isFinite(it.x) || !Number.isFinite(it.y)) continue;
    if (bounds && !(it.x >= bounds.l && it.x <= bounds.l + bounds.w && it.y >= bounds.t && it.y <= bounds.t + bounds.h)) continue;
    for (const [dx, dy] of nudges(it.h)) {
      const box = { x: it.x + dx, y: it.y + dy, w: it.w, h: it.h };
      if (placed.some((p) => overlaps(p, box))) continue;
      out[i] = { ...it, x: box.x, y: box.y, shown: true };
      placed.push(out[i]);
      break;
    }
  }
  return out;
}

/** The labels' boxes from their anchors (screen px) and the text widths `measure` gives. */
export function labelBoxes(
  meds: (CatMedian & { dim?: boolean })[],
  toScreen: (m: CatMedian) => { x: number; y: number } | null,
  measure: (text: string) => number,
): LabelIn[] {
  const out: LabelIn[] = [];
  for (const m of meds) {
    const p = toScreen(m);
    if (!p) continue;
    out.push({ k: m.k, text: m.text, count: m.count, x: p.x, y: p.y, w: measure(m.text) + 2 * LABEL_HALO, h: LABEL_BOX_H, dim: !!m.dim });
  }
  return out;
}

/** Draw the shown labels (ctx in CSS px), offset by (`ox`, `oy`): halo in the background color, then the text in ink;
 *  dimmed ones in the points' "not selected" grey at its opacity. No collision handling: `labels` are placed. */
export function drawLabels(ctx: CanvasRenderingContext2D, labels: Placed[], theme: PlotTheme, ox = 0, oy = 0) {
  if (!labels.some((l) => l.shown)) return;
  ctx.save();
  ctx.font = labelFont(theme.font);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2 * LABEL_HALO;
  for (const l of labels) {
    if (!l.shown) continue;
    ctx.globalAlpha = l.dim ? UNUSED_ALPHA : 1;
    ctx.strokeStyle = theme.bg;
    ctx.strokeText(l.text, ox + l.x, oy + l.y);
    ctx.fillStyle = l.dim ? theme.unused : theme.ink;
    ctx.fillText(l.text, ox + l.x, oy + l.y);
  }
  ctx.restore();
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The shown labels as SVG text (halo as a stroke painted under the fill), offset by (`ox`, `oy`); '' for none. */
export function svgLabels(labels: Placed[], theme: PlotTheme, ox = 0, oy = 0): string {
  const shown = labels.filter((l) => l.shown);
  if (!shown.length) return '';
  const rows = shown.map((l) => {
    const dim = l.dim ? ` opacity="${UNUSED_ALPHA}"` : '';
    return `<text x="${(ox + l.x).toFixed(1)}" y="${(oy + l.y).toFixed(1)}" dy="0.35em" fill="${l.dim ? theme.unused : theme.ink}"${dim}>${esc(l.text)}</text>`;
  });
  return `<g class="cat-labels" font-family="${esc(theme.font)}" font-size="${LABEL_PX}" font-weight="600" text-anchor="middle" stroke="${theme.bg}" stroke-width="${2 * LABEL_HALO}" stroke-linejoin="round" paint-order="stroke">${rows.join('')}</g>`;
}
