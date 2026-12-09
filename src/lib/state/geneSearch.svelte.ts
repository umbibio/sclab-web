// Gene search (HANDOFF "Gene search in the plot area"; the Genes tab's Gene field): matches over the gene names and, when
// the data has them, the gene ids (var.table's search covers both), ranked as the design lists them; and the genes chosen
// in this session ("Recent", newest first).
import { runtime } from './runtime.svelte';
import { dataset } from './dataset.svelte';
import { geneIdColumn, gsRank, gsRecent } from './genes';

export interface GeneHit {
  gene: string;
  /** the gene id ('' when the data has no id column) */
  id: string;
}

class GeneSearch {
  /** genes chosen in this session, newest first (at most 5) */
  recent = $state<string[]>([]);
  /** gene ids of the recent genes, as found */
  private ids = new Map<string, string>();

  idOf(gene: string): string {
    return this.ids.get(gene) ?? '';
  }

  /** Remember a chosen gene. */
  chose(gene: string) {
    if (gene) this.recent = gsRecent(this.recent, gene);
  }

  /** Matches for `q` (at most 8): symbol prefix, symbol contains, then id contains (from 4 characters). */
  async search(q: string): Promise<GeneHit[]> {
    const t = q.trim();
    if (!t) return [];
    const idCol = geneIdColumn(dataset.summary);
    const page = await runtime.backend.call('var.table', { query: t, limit: 200, columns: idCol ? [idCol] : [] });
    const rows = page.rows.map((r) => ({ gene: String(r[0]), id: idCol && r[1] != null ? String(r[1]) : '' }));
    for (const r of rows) if (r.id) this.ids.set(r.gene, r.id);
    return gsRank(t, rows);
  }

  reset() {
    this.recent = [];
    this.ids.clear();
  }
}

export const geneSearch = new GeneSearch();
