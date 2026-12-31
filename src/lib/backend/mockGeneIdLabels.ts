// var.labels' id fields in the mock (sclab_web.rpc._id_labels): apart from mockGeneInfo.ts, which node-run tests
// (test-references.mjs) load as TypeScript without a bundler, since this reads History through state/geneInfoRecords.
import type { HistoryEntry, VarLabels } from './protocol';
import type { GeneInfoVar } from './mockGeneInfo';
import { runOf, runRelease } from '../state/geneInfoRecords';

// ---------------------------------------------------------------- gene id statuses (var.labels)

const ID_STATUS = new Set(['same', 'renamed', 'ambiguous', 'unknown']);

/** var.labels' id fields as sclab_web.rpc._id_labels gives them (specs gene-aliases.md §4): all null without a
 *  gene_id_status column; else per gene the status, a renamed gene's current id (gene_id_current), an ambiguous gene's
 *  candidates (gene_id_targets, ";"-joined; null without the column) and the release of the Attach gene info run (with
 *  status counts) that covered it: a genome run (params.genome) its genes in var gene_genome, an earlier run its
 *  `genes` (a true/false column; none: all genes). */
export function geneIdLabels(v: GeneInfoVar, history: readonly HistoryEntry[]): Pick<VarLabels, 'id_status' | 'id_current' | 'id_targets' | 'id_release'> {
  const st = v.cols.find((c) => c.name === 'gene_id_status');
  if (!st) return { id_status: null, id_current: null, id_targets: null, id_release: null };
  const n = v.index.length;
  const text = (x: unknown) => (x == null || x === '' ? null : String(x));
  type Status = NonNullable<NonNullable<VarLabels['id_status']>[number]>;
  const status = st.values.map((x): Status | null => (ID_STATUS.has(String(x)) ? (String(x) as Status) : null));
  const cur = v.cols.find((c) => c.name === 'gene_id_current');
  const tg = v.cols.find((c) => c.name === 'gene_id_targets');
  const targets = (i: number): string[] | null => {
    const t = (text(tg?.values[i]) ?? '').split(';').map((x) => x.trim()).filter(Boolean);
    return t.length ? t : null;
  };
  const tags = v.cols.find((c) => c.name === 'gene_genome');
  const values: string[] = [];
  const codes: number[] = new Array(n).fill(-1);
  history.forEach((e, k) => {
    const r = runOf(e, k);
    if (!r || !r.counts) return;
    const label = runRelease(r);
    if (label && !values.includes(label)) values.push(label);
    const g = r.genes ? v.cols.find((c) => c.name === r.genes) : undefined;
    const byGenome = r.only && tags ? r.only : null;
    for (let i = 0; i < n; i++) {
      if (g && g.values[i] !== 'True') continue;
      if (byGenome && tags!.values[i] !== byGenome) continue;
      codes[i] = label ? values.indexOf(label) : -1;
    }
  });
  return {
    id_status: status,
    id_current: status.map((s, i) => (s === 'renamed' ? text(cur?.values[i]) : null)),
    id_targets: status.map((s, i) => (s === 'ambiguous' ? targets(i) : null)),
    id_release: values.length ? { codes, values } : null,
  };
}
