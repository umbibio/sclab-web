// Color scales of the cell plot as 256-entry lookup tables, and the categorical palette. Oryel (genes, the default
// continuous scale), viridis (numeric obs columns) and the cyclic twilight (Guided Pseudotime's initial order of a
// closed path), stops as in Plot.dc.html. The palette and the NA/point/overlay
// colors come from the design tokens (--sc-cat-1 … 20, --sc-plot-*), read from CSS at draw time so a theme applies.
import type { Colorscale } from '../state/plots.svelte';

type RGB = [number, number, number];

/** Oryel stops (plotly's carto "Oryel"), light to dark: Plot.dc.html ORY. */
const ORYEL: RGB[] = [
  [237, 229, 207],
  [224, 194, 162],
  [211, 156, 131],
  [193, 118, 111],
  [166, 84, 97],
  [129, 55, 83],
  [84, 31, 63],
];

/** viridis, the 10 stops of the --sc-viridis token. */
const VIRIDIS: RGB[] = ['#440154', '#482878', '#3E4A89', '#31688E', '#26828E', '#1F9E89', '#35B779', '#6DCD59', '#B4DE2C', '#FDE725'].map(
  (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)],
);

/** Cyclic, twilight-like (ends meet, no near-white seam): Guided Pseudotime's initial order of a closed path
 *  (Plot.dc.html TWI). Not offered as a color scale of the plot controls. */
const TWILIGHT: RGB[] = [
  [168, 140, 186],
  [112, 150, 196],
  [92, 120, 186],
  [94, 67, 165],
  [66, 18, 87],
  [71, 19, 64],
  [142, 44, 80],
  [186, 102, 87],
  [196, 130, 120],
  [168, 140, 186],
];

const STOPS: Record<Colorscale, RGB[]> = { Oryel: ORYEL, viridis: VIRIDIS, twilight: TWILIGHT };

export const LUT_SIZE = 256;

const luts = new Map<Colorscale, string[]>();

/** 256 CSS colors from low to high. */
export function lut(scale: Colorscale): string[] {
  let out = luts.get(scale);
  if (out) return out;
  const stops = STOPS[scale];
  out = [];
  for (let i = 0; i < LUT_SIZE; i++) {
    const t = (i / (LUT_SIZE - 1)) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    const f = t - k;
    const a = stops[k];
    const b = stops[k + 1];
    out.push(`rgb(${Math.round(a[0] + (b[0] - a[0]) * f)},${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)})`);
  }
  luts.set(scale, out);
  return out;
}

/** CSS gradient of a scale, low at the bottom (`to top`) or left (`to right`). */
export function gradient(scale: Colorscale, dir: 'to top' | 'to right' = 'to top'): string {
  return `linear-gradient(${dir},${STOPS[scale].map((c) => `rgb(${c.join(',')})`).join(',')})`;
}

/** Gradient stops for SVG/canvas: [offset 0–1, css color]. */
export function stops(scale: Colorscale): [number, string][] {
  const s = STOPS[scale];
  return s.map((c, i) => [i / (s.length - 1), `rgb(${c.join(',')})`]);
}

/** Enrichment's −log10 q ramp (Enrichment.dc.html Q_RAMP), light to dark: the Dots plot's color and legend. */
const Q_RAMP: RGB[] = ['#D6E0F0', '#9DB4DA', '#6488C0', '#3A5F9F', '#1F3A6E'].map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);

/** The q ramp's color at `t` (0–1, clipped; not finite: 0), as rgb(). */
export function qRampColor(t: number): string {
  const x = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  const n = Q_RAMP.length - 1;
  const i = Math.min(n - 1, Math.floor(x * n));
  const f = x * n - i;
  const [a, b] = [Q_RAMP[i], Q_RAMP[i + 1]];
  return `rgb(${[0, 1, 2].map((j) => Math.round(a[j] + (b[j] - a[j]) * f)).join(',')})`;
}

/** The q ramp as a CSS gradient, low on the left. */
export const qRampGradient = () => `linear-gradient(to right,${Q_RAMP.map((c) => `rgb(${c.join(',')})`).join(',')})`;

export const PALETTE_SIZE = 20;

/** Fallbacks when a token can't be read (tokens.css values). */
const CAT_FALLBACK = ['#2463C8', '#C08A0E', '#32AF59', '#C24A1D', '#8F73B9', '#35BFEE', '#F176AB', '#834837', '#0D867F', '#A9BC36', '#3D3F8F', '#EBAD8D', '#6B8359', '#75527E', '#A65B73', '#286956', '#CFA3C9', '#6F9BEC', '#78A683', '#B86F9E'];

/** Plot colors from the design tokens, as computed on `el` (so a theme on an ancestor applies). */
export interface PlotTheme {
  bg: string;
  frame: string;
  axis: string;
  ink: string;
  /** a subtracted shape while it is dragged (--sc-ink-2) */
  ink2: string;
  muted: string;
  line: string;
  surface: string;
  point: string;
  /** a selected plain point while a plot selection is active (pinned, not themed) */
  pointSel: string;
  na: string;
  overlay: string;
  halo: string;
  /** the selection outline while a lasso or box is dragged (--sc-accent) */
  accent: string;
  cat: string[];
  font: string;
  mono: string;
  /** Guided Pseudotime's "not used" cells (--sc-gray-9, drawn at UNUSED_ALPHA; not the NA grey: Mockups 2026-12-06) */
  unused: string;
  /** small text size (--sc-fs-sm), px */
  fsSm: number;
}

export function readTheme(el: Element): PlotTheme {
  const css = getComputedStyle(el);
  const v = (name: string, fb: string) => css.getPropertyValue(name).trim() || fb;
  return {
    bg: v('--sc-plot-bg', '#FFFFFF'),
    frame: v('--sc-plot-frame', '#E2E4E8'),
    axis: v('--sc-plot-axis', '#53575E'),
    ink: v('--sc-ink', '#1B1E23'),
    ink2: v('--sc-ink-2', '#53575E'),
    muted: v('--sc-muted', '#53575E'),
    line: v('--sc-line', '#CDD0D5'),
    surface: v('--sc-surface', '#FFFFFF'),
    point: v('--sc-plot-point', '#858991'),
    pointSel: v('--sc-plot-point-sel', '#3B4048'),
    na: v('--sc-plot-na', '#C9CDD3'),
    unused: v('--sc-gray-9', '#858991'),
    overlay: v('--sc-overlay', '#1B1E23'),
    halo: v('--sc-overlay-halo', '#FFFFFF'),
    accent: v('--sc-accent', '#616B86'),
    cat: CAT_FALLBACK.map((fb, i) => v(`--sc-cat-${i + 1}`, fb)),
    font: v('--sc-font-ui', 'system-ui, sans-serif'),
    mono: v('--sc-font-mono', 'ui-monospace, monospace'),
    fsSm: parseFloat(v('--sc-fs-sm', '12px')) || 12,
  };
}

let probe: CanvasRenderingContext2D | null = null;

/** `css` (any CSS color) at opacity `a`, as rgba(); `css` itself when it can't be read. */
export function withAlpha(css: string, a: number): string {
  probe ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!probe) return css;
  probe.fillStyle = '#000';
  probe.fillStyle = css;
  const v = String(probe.fillStyle);
  if (/^#[0-9a-f]{6}$/i.test(v)) return `rgba(${parseInt(v.slice(1, 3), 16)},${parseInt(v.slice(3, 5), 16)},${parseInt(v.slice(5, 7), 16)},${a})`;
  const m = /^rgba?\(([^)]+)\)$/.exec(v);
  if (!m) return css;
  const [r, g, b, a0 = '1'] = m[1].split(',').map((x) => x.trim());
  return `rgba(${r},${g},${b},${Number(a0) * a})`;
}
