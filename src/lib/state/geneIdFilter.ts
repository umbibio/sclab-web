// The Genes table's Genes filter on gene id statuses (specs gene-aliases.md §3): after the gene tags, behind a
// separator, "Renamed IDs · 413" · "Ambiguous IDs · 13" · "Unknown IDs · 61", live counts, an option with no genes off.
// The select's value for a status: STATUS_PREFIX + the status (a gene tag's value is its column). Pure (node tests).
import { GENE_ID_TEXT, ID_CHANGES, type IdChange } from './geneLabels';

const STATUS_PREFIX = 'gene_id_status=';

export const statusValue = (s: IdChange) => `${STATUS_PREFIX}${s}`;

/** The status a select value names, null for a gene tag or all genes. */
export function statusOfValue(v: string): IdChange | null {
  if (!v.startsWith(STATUS_PREFIX)) return null;
  const s = v.slice(STATUS_PREFIX.length);
  return (ID_CHANGES as readonly string[]).includes(s) ? (s as IdChange) : null;
}

export interface StatusOption {
  value: string;
  status: IdChange;
  label: string;
  n: number;
  disabled: boolean;
}

/** The three options with their counts (null counts: none, the labels aren't read). */
export function statusChoice(counts: Record<IdChange, number> | null): StatusOption[] | null {
  if (!counts) return null;
  return ID_CHANGES.map((s) => ({ value: statusValue(s), status: s, label: `${GENE_ID_TEXT.filter[s]} · ${counts[s].toLocaleString('en-US')}`, n: counts[s], disabled: counts[s] === 0 }));
}
