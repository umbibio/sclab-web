// The shared Time field and Genes choice (time-and-pca-steps §0; docs/contracts/periodic-genes.md): the columns with a
// time record (DatasetSummary.times), the true/false gene columns (gene_tags), their option texts and time values.
// Pure: no app state (tests and the embed import it).
import type { GeneTag, TimeRecord } from './backend';

export const TIME_TEXT = {
  none: 'No time yet', label: 'Time', periodic: 'periodic' } as const;

export const GENES_TEXT = {
  label: 'Genes',
  all: 'All genes',
  hvg: 'Highly variable genes',
  periodic: 'Periodic genes',
  /** the Columns panel's mark on a true/false gene column */
  tag: 'gene tag',
  /** Enrichment's group of gene tags under Lists */
  tags: 'Tags',
} as const;

export const HVG_COLUMN = 'highly_variable';
export const PERIODIC_COLUMN = 'periodic';

/** "pseudotime · periodic", "pseudotime_2", "real_time · 24 h · periodic". */
export function timeOptionLabel(t: TimeRecord): string {
  const span = t.t_units === null ? '' : `${trimNum(t.t_range[1] - t.t_range[0])} ${t.t_units}`;
  return [t.column, span, t.periodic ? TIME_TEXT.periodic : ''].filter(Boolean).join(' · ');
}

const trimNum = (v: number) => String(Math.round(v * 10) / 10);

/** A time value: pseudotime with 2 decimals ("0.12"), real time with 1 and its unit ("5.2 h"). */
export function fmtTime(v: number, units: string | null | undefined): string {
  return units ? `${v.toFixed(1)} ${units}` : v.toFixed(2);
}

/** "0.12–0.30", "5.2–9.0 h". */
export function fmtTimeRange(lo: number, hi: number, units: string | null | undefined): string {
  return units ? `${lo.toFixed(1)}–${hi.toFixed(1)} ${units}` : `${lo.toFixed(2)}–${hi.toFixed(2)}`;
}

/** A tag's name in a Genes choice: the two known ones by their names, any other by its column. */
export const tagName = (column: string): string => (column === HVG_COLUMN ? GENES_TEXT.hvg : column === PERIODIC_COLUMN ? GENES_TEXT.periodic : column);

export interface GenesOption {
  /** the var column, null: all genes */
  value: string | null;
  label: string;
  n: number;
  /** a tag with no genes */
  disabled: boolean;
}

const count = (n: number) => n.toLocaleString('en-US');

/** A Genes choice value's place: all genes, highly variable, periodic, then the other tags. */
export const genesRank = (value: unknown): number => (value === null ? 0 : value === HVG_COLUMN ? 1 : value === PERIODIC_COLUMN ? 2 : 3);

/** "All genes · 18,204", "Highly variable genes · 2,000", "Periodic genes · 412", then the other tags "<column> · <n>". */
export function genesChoice(nVars: number, tags: readonly GeneTag[]): GenesOption[] {
  const rank = (c: string) => (c === HVG_COLUMN ? 0 : c === PERIODIC_COLUMN ? 1 : 2);
  const rows = [...tags].sort((a, b) => rank(a.column) - rank(b.column));
  return [
    { value: null, label: `${GENES_TEXT.all} · ${count(nVars)}`, n: nVars, disabled: false },
    ...rows.map((t) => ({ value: t.column, label: `${tagName(t.column)} · ${count(t.n)}`, n: t.n, disabled: t.n === 0 })),
  ];
}

/** The period of a time column: its record's range when periodic, else null (the Genes tab's Cyclic period). */
export function periodOfRecord(times: readonly TimeRecord[] | undefined, column: string): number | null {
  const t = times?.find((x) => x.column === column);
  return t?.periodic ? t.t_range[1] - t.t_range[0] : null;
}
