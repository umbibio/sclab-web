// Gene search (HANDOFF "Gene search in the plot area"; the Genes tab's Gene field; docs/contracts/gene-names.md "Lookup"):
// matches on the id, then the symbol, then the other id, then the description (geneLabels.ts gsRankLabels), over every
// gene when the dataset's labels are read (geneLabels.svelte.ts), else over var.table's search of the var_names; and
// the genes chosen in this session ("Recent", newest first).
import { runtime } from './runtime.svelte';
import { geneLabels } from './geneLabels.svelte';
import { gsRecent, GS_MAX } from './genes';
import { gsRankLabels, type GeneHit } from './geneLabels';

export type { GeneHit } from './geneLabels';

class GeneSearch {
  /** genes chosen in this session, newest first (at most 5) */
  recent = $state<string[]>([]);

  /** Remember a chosen gene. */
  chose(gene: string) {
    if (gene) this.recent = gsRecent(this.recent, gene);
  }

  /** A recent gene as a row (no match to bold). */
  row(gene: string): GeneHit {
    return { ...geneLabels.label(gene), field: 'id', at: -1, len: 0 };
  }

  /** Matches for `q` (at most `max`, 8 by default). */
  async search(q: string, max = GS_MAX): Promise<GeneHit[]> {
    const t = q.trim();
    if (!t) return [];
    const ix = geneLabels.index;
    if (ix) return ix.search(t, max);
    const page = await runtime.backend.call('var.table', { query: t, limit: 200, columns: [] });
    return gsRankLabels(t, page.rows.map((r) => ({ id: String(r[0]) })), max);
  }

  reset() {
    this.recent = [];
  }
}

export const geneSearch = new GeneSearch();
