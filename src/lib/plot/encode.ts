// From per-cell colors (`plot.color`) to what the scatter draws: a color slot and a size bucket per point and the draw
// order. Slots are abstract (palette entry, scale step, NA, plain point) and get their CSS color from the theme
// (slotColors), so a theme change only redraws.
//
// Draw order: categorical colors in a stable shuffled order (no category buries another), NA first; highlighted
// categories last. Numeric colors low to high (high values on top), NA first. Order within a color step is the same
// shuffle; a counting sort keeps it O(n).
import type { PlotColor } from '../backend';
import type { Colorscale } from '../state/plots.svelte';
import { lut, LUT_SIZE, PALETTE_SIZE, type PlotTheme } from './colormaps';

/** Size factors relative to the marker size: bucket 0 = 0 or missing (sclab's "Min. size" 0.3), then 0.6–1.5 by rank. */
export const SIZE_FACTORS = [0.3, 0.6, 0.75, 0.9, 1.05, 1.2, 1.35, 1.5];

export type LegendItem = { k: number; label: string; count: number; slot: number; on: boolean };

export type Legend =
  | { kind: 'none' }
  | { kind: 'categorical'; items: LegendItem[]; na: number; highlighted: boolean }
  | { kind: 'continuous'; scale: Colorscale; min: number; max: number; na: number };

export interface Encoded {
  n: number;
  /** what the slots are: one plain color, the categorical palette (+ NA), or a scale (+ NA) */
  palette: { kind: 'point' } | { kind: 'cat' } | { kind: 'scale'; scale: Colorscale };
  /** number of slots; the last one is NA (except for 'point') */
  nSlots: number;
  slot: Uint16Array;
  /** size bucket per point (SIZE_FACTORS); null = all 1× */
  size: Uint8Array | null;
  order: Uint32Array;
  legend: Legend;
  /** the value under the pointer, as text ("3", "1.27", "NA") */
  valueText: (i: number) => string;
}

const shuffles = new Map<number, Uint32Array>();

/** A fixed pseudo-random permutation of 0..n-1 (the same for every plot of n cells). */
function shuffle(n: number): Uint32Array {
  let p = shuffles.get(n);
  if (p) return p;
  p = new Uint32Array(n);
  for (let i = 0; i < n; i++) p[i] = i;
  let seed = 0x9e3779b9 ^ n;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  if (shuffles.size > 4) shuffles.clear();
  shuffles.set(n, p);
  return p;
}

/** Stable counting sort of the shuffle by `key` (0..nKeys-1): lower keys drawn first. */
function orderBy(key: Uint16Array, nKeys: number): Uint32Array {
  const n = key.length;
  const perm = shuffle(n);
  const start = new Uint32Array(nKeys + 1);
  for (let i = 0; i < n; i++) start[key[i] + 1]++;
  for (let k = 0; k < nKeys; k++) start[k + 1] += start[k];
  const out = new Uint32Array(n);
  for (let j = 0; j < n; j++) {
    const i = perm[j];
    out[start[key[i]]++] = i;
  }
  return out;
}

export function fmtValue(v: number): string {
  if (!Number.isFinite(v)) return 'NA';
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(2).replace('-', '−');
  if (Number.isInteger(v)) return v.toLocaleString('en-US').replace('-', '−');
  return Number(v.toPrecision(a >= 100 ? 5 : 3))
    .toLocaleString('en-US', { maximumFractionDigits: 3 })
    .replace('-', '−');
}

export interface EncodeOptions {
  /** categories highlighted from the legend */
  highlight: number[];
  colorscale: Colorscale;
  emphasize: boolean;
  /** a gene: cells at 0 are drawn in the NA grey (Plot.dc.html) */
  gene: boolean;
}

export function encode(n: number, color: PlotColor | null, o: EncodeOptions): Encoded {
  const slot = new Uint16Array(n);
  if (!color || (color.kind === 'categorical' ? color.codes.length : color.values.length) !== n) {
    return { n, palette: { kind: 'point' }, nSlots: 1, slot, size: null, order: shuffle(n), legend: { kind: 'none' }, valueText: () => '' };
  }
  if (color.kind === 'categorical') {
    const { codes, na_code: na, categories } = color;
    const hl = new Set(o.highlight.filter((k) => k >= 0 && k < categories.length));
    const NA = PALETTE_SIZE;
    // draw tiers: NA, other categories (grey when some are highlighted), highlighted
    const tier = new Uint16Array(n);
    for (let i = 0; i < n; i++) {
      const c = codes[i];
      if (c === na) {
        slot[i] = NA;
        tier[i] = 0;
      } else if (hl.size && !hl.has(c)) {
        slot[i] = NA;
        tier[i] = 1;
      } else {
        slot[i] = c % PALETTE_SIZE;
        tier[i] = 2;
      }
    }
    const items = categories.map((label, k) => ({ k, label, count: color.counts[k] ?? 0, slot: k % PALETTE_SIZE, on: !hl.size || hl.has(k) }));
    return {
      n,
      palette: { kind: 'cat' },
      nSlots: PALETTE_SIZE + 1,
      slot,
      size: null,
      order: orderBy(tier, 3),
      legend: { kind: 'categorical', items, na: color.n_na, highlighted: hl.size > 0 },
      valueText: (i) => (codes[i] === na ? 'NA' : categories[codes[i]]),
    };
  }
  const { values } = color;
  const [lo, hi] = color.range ?? [0, 1];
  const span = hi - lo || 1;
  const NA = LUT_SIZE;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (Number.isNaN(v) || (o.gene && v <= 0)) slot[i] = NA;
    else slot[i] = Math.max(0, Math.min(LUT_SIZE - 1, Math.round(((v - lo) / span) * (LUT_SIZE - 1))));
  }
  // NA (and a gene's zeros) first, then low to high: the NA slot sorts before step 0
  const key = new Uint16Array(n);
  for (let i = 0; i < n; i++) key[i] = slot[i] === NA ? 0 : slot[i] + 1;
  const order = orderBy(key, LUT_SIZE + 1);
  let size: Uint8Array | null = null;
  if (o.emphasize) {
    // sclab's emphasize: missing or ≤ 0 small, the others by their rank among the positive values
    size = new Uint8Array(n);
    let nPos = 0;
    for (let i = 0; i < n; i++) if (values[i] > 0) nPos++;
    let r = 0;
    for (let j = 0; j < n; j++) {
      const i = order[j];
      if (values[i] > 0) size[i] = 1 + Math.min(SIZE_FACTORS.length - 2, Math.floor(((r++ + 0.5) / nPos) * (SIZE_FACTORS.length - 1)));
    }
  }
  return {
    n,
    palette: { kind: 'scale', scale: o.colorscale },
    nSlots: LUT_SIZE + 1,
    slot,
    size,
    order,
    legend: { kind: 'continuous', scale: o.colorscale, min: lo, max: hi, na: color.n_nan },
    valueText: (i) => fmtValue(values[i]),
  };
}

/** CSS color of every slot under `theme`. */
export function slotColors(e: Encoded, theme: PlotTheme): string[] {
  if (e.palette.kind === 'point') return [theme.point];
  if (e.palette.kind === 'cat') return [...theme.cat, theme.na];
  return [...lut(e.palette.scale), theme.na];
}
