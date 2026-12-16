// Split by (violins): the sub-groups of a group by a second category, shared by the 1D plot (dist1dDraw.ts) and the
// Genes tab (genesDraw.ts). Two levels: split violins (left half the first level, right half the second, on one center
// line); 3–8 levels: narrow violins dodged in category order inside the group's slot. Pure functions (no DOM), tested
// by scripts/test-plot-math.mjs.
import { PALETTE_SIZE } from './colormaps.ts';

/** A sub-group under this many cells draws a short tick at its median instead of a shape. */
export const SPLIT_SMALL_N = 3;

/** Where level `l` of `n` sits in a group's slot of width `slot`: its center's offset from the slot's center, the half
 *  drawn (-1 left, 1 right, 0 both) and its half width. */
export function splitPlace(l: number, n: number, slot: number): { dx: number; side: -1 | 0 | 1; hw: number } {
  if (n <= 1) return { dx: 0, side: 0, hw: slot * 0.42 };
  if (n === 2) return { dx: 0, side: l === 0 ? -1 : 1, hw: slot * 0.42 };
  const span = slot * 0.9;
  const sub = span / n;
  return { dx: (l + 0.5) * sub - span / 2, side: 0, hw: sub * 0.46 };
}

/** The level whose place in a slot of width `slot` (centered at 0) holds x offset `dx`: two levels by side of the center
 *  line, more by sub-slot; -1 outside. */
export function splitLevelAt(dx: number, n: number, slot: number): number {
  if (n <= 1) return Math.abs(dx) <= slot / 2 ? 0 : -1;
  if (n === 2) return Math.abs(dx) > slot / 2 ? -1 : dx < 0 ? 0 : 1;
  const span = slot * 0.9;
  const l = Math.floor((dx + span / 2) / (span / n));
  return l >= 0 && l < n ? l : -1;
}

/** Combined codes for group × level (`g * nS + s`); a cell missing either (codes out of range) gets `nG * nS`. */
export function splitCodes(gcodes: ArrayLike<number>, nG: number, scodes: ArrayLike<number>, nS: number): Uint16Array | Uint32Array {
  const n = Math.min(gcodes.length, scodes.length);
  const none = nG * nS;
  const out = none < 65535 ? new Uint16Array(n) : new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const g = gcodes[i];
    const s = scodes[i];
    out[i] = g < nG && s < nS ? g * nS + s : none;
  }
  return out;
}

/**
 * A violin's outline (half widths `w(k)` at `y(k)` for k in 0..n-1, 1 = `hw`) around center `cx`: both sides, or one
 * (`side` -1 left, 1 right, closed along the center line).
 */
export function violinPath(ctx: CanvasRenderingContext2D, cx: number, hw: number, n: number, w: (k: number) => number, y: (k: number) => number, side: -1 | 0 | 1) {
  ctx.beginPath();
  const left = side <= 0;
  for (let k = 0; k < n; k++) {
    const x = left ? cx - w(k) * hw : cx;
    if (k) ctx.lineTo(x, y(k));
    else ctx.moveTo(x, y(k));
  }
  for (let k = n - 1; k >= 0; k--) ctx.lineTo(side >= 0 ? cx + w(k) * hw : cx, y(k));
  ctx.closePath();
}

/** A sub-group's hover card rows (one row each): the group ("leiden  3"), the level with its swatch ("condition  treated",
 *  the category palette as on the 2D plot), "n  1,180", "median  2.41". */
export function splitRows(
  group: { name: string; value: string },
  level: { name: string; value: string; code: number },
  n: number,
  median: string,
): { label: string; value: string; swatch?: string }[] {
  return [
    { label: group.name, value: group.value },
    { label: level.name, value: level.value, swatch: `var(--sc-cat-${(level.code % PALETTE_SIZE) + 1})` },
    { label: 'n', value: n.toLocaleString('en-US') },
    { label: 'median', value: median },
  ];
}
