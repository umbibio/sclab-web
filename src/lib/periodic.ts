// Periodic genes: the step's texts and the pure parts of its panel and result (docs/contracts/periodic-genes.md;
// time-and-pca-steps §A). The strings shared with other steps are imported where they are (Adjusted p below, Layer,
// More options, Use a number above 0, up to 1, Under 5 s).
import { fmtNum } from './state/cellText.ts';
import { fmtTime } from './timeGenes.ts';
import { nb } from './nb.ts';

export const PERIODIC_STEP = 'periodic_genes';
/** the name shown */
export const PERIODIC_TITLE = 'Periodic genes';
/** the History entry's "step": the description of sclab's step, whose place the app's takes */
export const PERIODIC_ENTRY = 'Periodic Genes';

export const PE_TEXT = {
  catalogRow: 'Needs a periodic pseudotime',
  bins: 'Bins',
  noTime: 'No periodic time yet',
  harmonics: 'Harmonics',
  layer: 'Layer',
  errBins: 'Use a whole number from 4 to 100',
  errHarmonics: (max: number) => `Use a whole number from 1 to ${max}`,
  errOneHarmonic: (bins: number) => `Use 1 · ${bins} ${bins === 1 ? 'bin allows' : 'bins allow'} 1 harmonic`,
  binsHint: (bins: number, smallest: number) => `${bins} bins · ${smallest.toLocaleString('en-US')} cells in the smallest`,
  binsUnder: (under: number, bins: number) => `${under} of ${bins} bins under 30 cells · left out`,
  periodic: (n: number) => `Periodic · ${n.toLocaleString('en-US')}`,
  all: (n: number) => `All · ${n.toLocaleString('en-US')}`,
  profile: 'Profile',
  peaks: 'Peak times',
  dropped: (n: number) => `${n} ${n === 1 ? 'bin' : 'bins'} left out · under 30 cells`,
  copy: 'Copy genes',
  copied: (n: number) => `Copied ${n.toLocaleString('en-US')} ${n === 1 ? 'gene' : 'genes'}`,
  csv: (n: number) => `Download CSV · ${n.toLocaleString('en-US')} ${n === 1 ? 'row' : 'rows'}`,
  none: (alpha: number) => `No periodic genes at adj. p ${alpha}`,
  showAll: 'Show all',
  stale: (column: string) => `${column} changed since this run · rerun to update`,
  search: 'Search genes',
} as const;

/** The nearest harmonic limit of a Bins value: (Bins − 2) / 2, whole. */
export const maxHarmonics = (bins: number) => Math.floor((bins - 2) / 2);

const num = (raw: unknown): number => (typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN);
const whole = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;

export const binsError = (raw: unknown): string => (whole(num(raw), 4, 100) ? '' : PE_TEXT.errBins);

/** The Harmonics field's error: the top follows Bins; with one value left it says so (Bins not a number up to 100:
 *  the top of the widest range). */
export function harmonicsError(raw: unknown, bins: unknown): string {
  const b = num(bins);
  const known = whole(b, 1, 100);
  const max = known ? Math.max(1, maxHarmonics(b)) : maxHarmonics(100);
  if (whole(num(raw), 1, max)) return '';
  return max === 1 ? PE_TEXT.errOneHarmonic(b) : PE_TEXT.errHarmonics(max);
}

/** A typed field's value for the step: the number it reads as, else the text (the panel then says "Check <field>"). */
export function typed(raw: string): number | string {
  const v = num(raw.replace(/,/g, ''));
  return Number.isFinite(v) ? v : raw;
}

/** "10 bins" | "1 harmonic" | "2 harmonics" */
const plural = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;

/** History's line: "pseudotime · counts · 10 bins · 1 harmonic · adj. p 0.05"; a method other than cosinor, the default,
 *  is named: "pseudotime · counts · 12 bins · periodogram". */
export function historyParams(p: Record<string, unknown>): string {
  return [
    typeof p.time_key === 'string' ? p.time_key : '',
    typeof p.layer === 'string' ? p.layer : '',
    typeof p.n === 'number' ? plural(p.n, 'bin') : '',
    typeof p.method === 'string' && p.method !== 'cosinor' ? p.method : '',
    typeof p.n_harmonics === 'number' ? plural(p.n_harmonics, 'harmonic') : '',
    typeof p.alpha === 'number' ? `adj. p ${p.alpha}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "412 of 18,204 genes · 10 bins · 1 harmonic · adj. p 0.05 · counts" */
export function summaryText(periodic: { n_periodic: number; n_genes: number; bins: number }, p: Record<string, unknown>): string {
  return [
    `${periodic.n_periodic.toLocaleString('en-US')} of ${plural(periodic.n_genes, 'gene')}`,
    plural(periodic.bins, 'bin'),
    typeof p.n_harmonics === 'number' ? plural(p.n_harmonics, 'harmonic') : '',
    typeof p.alpha === 'number' ? `adj. p ${p.alpha}` : '',
    typeof p.layer === 'string' ? p.layer : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Profile's caption: "SAG1 · peak 0.31 · amplitude 1.24 · adj. p 2.1e-8"; with `peakValue` (Harmonics above 1),
 *  "peak value 4.12" after the peak time. */
export function profileCaption(gene: string, peak: number | null, amplitude: number | null, padj: number | null, units: string | null, peakValue: number | null = null): string {
  const p = padj === null ? '–' : padj === 0 ? '0' : padj.toExponential(1);
  return [
    gene,
    `peak ${peak === null ? '–' : nb(fmtTime(peak, units))}`,
    ...(peakValue === null ? [] : [`peak value ${fmtNum(peakValue)}`]),
    `amplitude ${amplitude === null ? '–' : fmtNum(amplitude)}`,
    `adj. p ${p}`,
  ].join(' · ');
}

/** A drag on Peak times from `a` to `b` (fractions of the cycle from its start; beyond 0 or 1 wraps): the range in time,
 *  [lo, hi] with lo > hi when it runs over the end; null for the whole cycle. */
export function peakRange(a: number, b: number, tmin: number, tmax: number): [number, number] | null {
  const span = Math.abs(b - a);
  if (span >= 1) return null;
  const frac = (v: number) => ((v % 1) + 1) % 1;
  const start = frac(Math.min(a, b));
  const end = start + span > 1 ? start + span - 1 : start + span;
  const at = (v: number) => tmin + v * (tmax - tmin);
  return [at(start), at(end)];
}

/** The range's bands on the axis, as fractions: one, or two when it wraps. */
export function peakBands(range: [number, number], tmin: number, tmax: number): [number, number][] {
  const f = (v: number) => Math.min(1, Math.max(0, (v - tmin) / (tmax - tmin)));
  const [lo, hi] = range;
  return lo <= hi ? [[f(lo), f(hi)]] : [[f(lo), 1], [0, f(hi)]];
}
