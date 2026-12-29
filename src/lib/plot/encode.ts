// From per-cell colors (`plot.color`) to what the scatter draws: a color slot and a size bucket per point and the draw
// order. Slots are abstract (palette entry, scale step, NA, plain point) and get their CSS color from the theme
// (slotColors), so a theme change only redraws.
//
// Draw order: categorical colors in a stable shuffled order (no category buries another), NA first; highlighted
// categories last. Numeric colors low to high (high values on top; `highOnTop` false: the shuffle), NA first. Order
// within a color step is the same shuffle; a counting sort keeps it O(n).
import type { PlotColor } from '../backend';
import type { Colorscale } from '../state/plots.svelte';
import { lut, LUT_SIZE, PALETTE_SIZE, withAlpha, type PlotTheme } from './colormaps';
import { fwd, inv, type AxisScale } from './scale';
import { catLabel, NA_CAT } from './scaleText';

/** Size factors relative to the marker size: bucket 0 = 0 or missing (sclab's "Min. size" 0.3), then 0.6–1.5 by rank. */
export const SIZE_FACTORS = [0.3, 0.6, 0.75, 0.9, 1.05, 1.2, 1.35, 1.5];

export type LegendItem = { k: number; label: string; count: number; slot: number; on: boolean };

export type Legend =
  | { kind: 'none' }
  | { kind: 'categorical'; items: LegendItem[]; na: number; highlighted: boolean }
  | {
      kind: 'continuous';
      scale: Colorscale;
      min: number;
      max: number;
      na: number;
      tf?: AxisScale;
      /** of `na`: the cells the color scale leaves out (≤ 0 on Log, ≤ −1 on Log (x+1)) */
      scaled?: number;
    };

export interface Encoded {
  n: number;
  /** what the slots are: one plain color, the categorical palette (+ NA), or a scale (+ NA) */
  palette: { kind: 'point' } | { kind: 'cat' } | { kind: 'scale'; scale: Colorscale };
  /** number of slots; the last one is NA (except for 'point'). A categorical palette with its NA highlighted has one
   *  more before it: the missing cells, lit */
  nSlots: number;
  slot: Uint16Array;
  /** size bucket per point (SIZE_FACTORS); null = all 1× */
  size: Uint8Array | null;
  order: Uint32Array;
  legend: Legend;
  /** the value under the pointer, as text ("3", "1.27", "NA") */
  valueText: (i: number) => string;
  /** size factor per bucket of `size` (default SIZE_FACTORS) */
  factors?: number[];
  /** Guided Pseudotime's cell use (withUse): the `base` slots of the palette, then (`fade`) the same faded, then the
   *  "not used" grey */
  use?: { base: number; fade: boolean };
  /** a plot selection is active: plain points (palette 'point') of selected cells use --sc-plot-point-sel */
  sel?: boolean;
}

/** Opacity of a selected cell outside Principal curve's fit subset (HANDOFF Previews: 35%). */
export const FADE_ALPHA = 0.35;
/** Size of a cell not used (outside Cells, or too far from the curve): 60% of the marker. */
export const UNUSED_SIZE = 0.6;
/** Opacity of a cell not used (--sc-gray-9 at 70%, Mockups 2026-12-06). */
export const UNUSED_ALPHA = 0.7;

/** Guided Pseudotime's cell use over `e`: `unused` cells (1: outside the Cells selection, or with no order) small and
 *  in --sc-gray-9 at 70%, drawn first (behind); `faded` cells (1: outside the fit subset) in their color at 35%. */
export function withUse(e: Encoded, unused: Uint8Array | null, faded: Uint8Array | null): Encoded {
  if (!unused && !faded) return e;
  const n = e.n;
  const base = e.nSlots;
  const U = base * (faded ? 2 : 1);
  const slot = new Uint16Array(n);
  for (let i = 0; i < n; i++) slot[i] = unused?.[i] ? U : faded?.[i] ? base + e.slot[i] : e.slot[i];
  const plain = e.size ? (e.factors ?? SIZE_FACTORS) : [1];
  const factors = [...plain, UNUSED_SIZE];
  const size = new Uint8Array(n);
  for (let i = 0; i < n; i++) size[i] = unused?.[i] ? plain.length : e.size ? e.size[i] : 0;
  const order = new Uint32Array(n);
  let k = 0;
  if (unused) for (let j = 0; j < n; j++) if (unused[e.order[j]]) order[k++] = e.order[j];
  for (let j = 0; j < n; j++) if (!unused?.[e.order[j]]) order[k++] = e.order[j];
  return { ...e, nSlots: U + 1, slot, size, factors, order, use: { base, fade: !!faded } };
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
  /** categories highlighted from the legend (NA_CAT: the cells without a value) */
  highlight: number[];
  colorscale: Colorscale;
  emphasize: boolean;
  /** a gene: cells at 0 are drawn in the NA grey (Plot.dc.html) */
  gene: boolean;
  /** a numeric color on the colormap: Linear (default), Log or Log (x+1); values the scale leaves out are NA */
  scale?: AxisScale;
  /** a numeric color: high values drawn on top (default); false: NA first, then the fixed shuffle */
  highOnTop?: boolean;
}

export function encode(n: number, color: PlotColor | null, o: EncodeOptions): Encoded {
  const slot = new Uint16Array(n);
  if (!color || (color.kind === 'categorical' ? color.codes.length : color.values.length) !== n) {
    return { n, palette: { kind: 'point' }, nSlots: 1, slot, size: null, order: shuffle(n), legend: { kind: 'none' }, valueText: () => '' };
  }
  if (color.kind === 'categorical') {
    const { codes, na_code: na, categories } = color;
    const hl = new Set(o.highlight.filter((k) => k >= 0 && k < categories.length));
    // the NA row highlighted: the missing cells apart from the greyed others (a slot of their own, on top)
    const litNa = o.highlight.includes(NA_CAT);
    const some = hl.size > 0 || litNa;
    const NA = PALETTE_SIZE + (litNa ? 1 : 0);
    // draw tiers: NA, other categories (grey when some are highlighted), highlighted
    const tier = new Uint16Array(n);
    for (let i = 0; i < n; i++) {
      const c = codes[i];
      if (c === na) {
        slot[i] = litNa ? PALETTE_SIZE : NA;
        tier[i] = litNa ? 2 : 0;
      } else if (some && !hl.has(c)) {
        slot[i] = NA;
        tier[i] = 1;
      } else {
        slot[i] = c % PALETTE_SIZE;
        tier[i] = 2;
      }
    }
    const items = categories.map((c, k) => ({ k, label: catLabel(c, color.n_na > 0), count: color.counts[k] ?? 0, slot: k % PALETTE_SIZE, on: !some || hl.has(k) }));
    return {
      n,
      palette: { kind: 'cat' },
      nSlots: NA + 1,
      slot,
      size: null,
      order: orderBy(tier, 3),
      legend: { kind: 'categorical', items, na: color.n_na, highlighted: some },
      valueText: (i) => (codes[i] === na ? 'NA' : categories[codes[i]]),
    };
  }
  const { values } = color;
  const tf = o.scale ?? 'linear';
  let [lo, hi] = color.range ?? [0, 1];
  let na = color.n_nan;
  let scaled = 0;
  if (tf !== 'linear') {
    // the range of what the scale keeps, in plotted units
    lo = Infinity;
    hi = -Infinity;
    for (let i = 0; i < n; i++) {
      const t = fwd(tf, values[i]);
      if (t < lo) lo = t;
      if (t > hi) hi = t;
    }
    if (!(lo <= hi)) [lo, hi] = [0, 1];
  }
  const span = hi - lo || 1;
  const NA = LUT_SIZE;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    const t = tf === 'linear' ? v : fwd(tf, v);
    if (Number.isNaN(t) || (o.gene && v <= 0)) {
      slot[i] = NA;
      if (tf !== 'linear' && !Number.isNaN(v) && !(o.gene && v <= 0)) scaled++;
    } else slot[i] = Math.max(0, Math.min(LUT_SIZE - 1, Math.round(((t - lo) / span) * (LUT_SIZE - 1))));
  }
  // NA (and a gene's zeros) first, then low to high: the NA slot sorts before step 0
  const key = new Uint16Array(n);
  for (let i = 0; i < n; i++) key[i] = slot[i] === NA ? 0 : slot[i] + 1;
  const ranked = orderBy(key, LUT_SIZE + 1);
  let order = ranked;
  if (o.highOnTop === false) {
    // NA first, then the shuffle: no value buries another
    const flat = new Uint16Array(n);
    for (let i = 0; i < n; i++) flat[i] = key[i] ? 1 : 0;
    order = orderBy(flat, 2);
  }
  let size: Uint8Array | null = null;
  if (o.emphasize) {
    // sclab's emphasize: missing or ≤ 0 small, the others by their rank among the positive values
    size = new Uint8Array(n);
    let nPos = 0;
    for (let i = 0; i < n; i++) if (values[i] > 0) nPos++;
    let r = 0;
    for (let j = 0; j < n; j++) {
      const i = ranked[j];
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
    // the ends in the column's own units
    legend: { kind: 'continuous', scale: o.colorscale, min: tf === 'linear' ? lo : inv(tf, lo), max: tf === 'linear' ? hi : inv(tf, hi), na: na + scaled, tf, scaled },
    valueText: (i) => fmtValue(values[i]),
  };
}

/** CSS color of every slot under `theme`. */
export function slotColors(e: Encoded, theme: PlotTheme): string[] {
  // a categorical palette's lit NA slot (the NA row highlighted): ink, as grey on grey would not show
  const litNa = e.palette.kind === 'cat' && (e.use?.base ?? e.nSlots) > PALETTE_SIZE + 1 ? [theme.pointSel] : [];
  const base = e.palette.kind === 'point' ? [e.sel ? theme.pointSel : theme.point] : e.palette.kind === 'cat' ? [...theme.cat, ...litNa, theme.na] : [...lut(e.palette.scale), theme.na];
  if (!e.use) return base;
  return [...base, ...(e.use.fade ? base.map((c) => withAlpha(c, FADE_ALPHA)) : []), withAlpha(theme.unused, UNUSED_ALPHA)];
}

/** Size factor per bucket of `e.size` ([1] without sizes). */
export function factorsOf(e: Encoded): number[] {
  return e.size ? (e.factors ?? SIZE_FACTORS) : [1];
}
