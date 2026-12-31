// The open dataset's gene labels (docs/contracts/gene-names.md): whether var_names are ids, the label columns in use (the
// saved "Names from" / "Descriptions from", else auto-detected) and every gene's symbol, description and other id, read
// once per dataset (var.label_info, then var.labels). Display helpers for every place a gene shows; the rules are
// geneLabels.ts'.
import { untrack } from 'svelte';
import { runtime } from './runtime.svelte';
import { dataset } from './dataset.svelte';
import { geneInfoMark } from './geneInfoStep';
import { GENE_NAME_COL, splitKind, splitMark, wroteNameColumn } from '../splitGenomes';
import {
  LabelIndex,
  geneHistory,
  geneIdKind,
  geneMark,
  geneMono,
  idStatusLine,
  geneShort,
  geneTip,
  pickLabelCols,
  type GeneIdKind,
  type GeneLabel,
  type IdChange,
  type IdStatusValue,
  type LabelChoice,
  type LabelCols,
  type VarColStat,
} from './geneLabels';

const NONE: LabelCols = { names: null, descs: null, alt: null };
/** sclab's var column of gene id statuses (Attach gene info with an alias table) */
const STATUS_COL = 'gene_id_status';

class GeneLabels {
  /** var_names: ids or symbols (by a sample); 'symbol' until read */
  kind = $state<GeneIdKind>('symbol');
  /** the text var columns (the header menus) */
  stats = $state.raw<VarColStat[]>([]);
  /** the saved choice (null: auto) */
  saved = $state.raw<LabelChoice | null>(null);
  /** the columns in use */
  cols = $state.raw<LabelCols>(NONE);
  /** every gene's label (null: no label column in use, or not read yet) */
  index = $state.raw<LabelIndex | null>(null);
  private key = '';
  private seq = 0;

  /** var_names are symbols and no names column is in use: genes show as before (no mono, no ID column) */
  get symbols(): boolean {
    return this.kind === 'symbol' && !this.cols.names;
  }

  /** a names column gives symbols (tables add the ID column) */
  get named(): boolean {
    return !!this.cols.names;
  }

  label(id: string): GeneLabel {
    return this.index?.label(id) ?? { id };
  }

  /** chips, titles, tables: the symbol ("SAG1 · TGME49_233460" when not unique), else the id */
  short(id: string): string {
    if (!id) return id;
    const l = this.label(id);
    return geneShort(l, this.index?.dup(l.symbol) ?? false);
  }

  /** the short text is an id of an id dataset (monospace) */
  mono(id: string): boolean {
    return !this.symbols && geneMono(this.label(id));
  }

  /** mono where a gene was always shown in monospace: as before for symbol var_names, else only an id */
  keepMono(id: string): boolean {
    return this.symbols || this.mono(id);
  }

  /** "SAG1 · TGME49_233460", the description on a second line */
  tip(id: string): string {
    return id ? geneTip(this.label(id)) : '';
  }

  /** History params: "SAG1 (TGME49_233460)" */
  hist(id: string): string {
    return geneHistory(this.label(id));
  }

  /** The gene a typed name means (an id, a symbol or the other id, any case); the text itself when none is known. */
  resolve(text: string): string {
    return this.index?.find(text) ?? text.trim();
  }

  /** the dataset has gene id statuses (Attach gene info with an alias table: gene_id_status) */
  get hasStatus(): boolean {
    return !!this.index?.hasStatus;
  }

  /** a gene's id status as written, Same included (null: none) */
  rawStatus(id: string): IdStatusValue | null {
    return this.index?.rawStatus(id) ?? null;
  }

  /** genes per status other than Same, live (null: the dataset has no statuses) */
  statusCounts(): Record<IdChange, number> | null {
    return this.index?.hasStatus ? this.index.statusCounts() : null;
  }

  /** a tooltip with the gene's id status line after it (chips whose tooltip isn't geneTip: Enrichment, PCA loadings) */
  withIdLine(id: string, tip: string): string {
    const line = id ? idStatusLine(this.label(id)) : '';
    return line ? `${tip}\n${line}` : tip;
  }

  /** the mark a gene's text carries (null: none) */
  mark(id: string): 'renamed' | 'ambiguous' | null {
    return id ? geneMark(this.label(id)) : null;
  }

  /** whether any gene has a description (CSV) */
  get hasDesc(): boolean {
    return !!this.cols.descs && !!this.index;
  }

  /** Read again when the dataset changed (once per dataset: its name, genes and var columns), and after each Attach gene
   *  info run (a re-run rewrites gene_id_status / gene_id_current with the same columns). */
  async refresh(force = false) {
    const s = dataset.summary;
    const key = s ? `${s.name}|${s.n_vars}|${s.live_id ?? ''}|${(s.var_columns ?? []).join(',')}|${geneInfoMark(s.history)}|${splitMark(s.history)}` : '';
    if (key === this.key && !force) return;
    this.key = key;
    const n = ++this.seq;
    if (!s || !s.n_vars) {
      this.clear();
      return;
    }
    try {
      const info = await runtime.backend.call('var.label_info', {});
      if (n !== this.seq) return;
      const kind = info.id_kind?.kind ?? geneIdKind(info.sample).kind; // sclab's decision; ours only without it (mock, older sclab)
      const saved = info.saved ?? null;
      const split = splitKind(s) === 'split';
      const cols = pickLabelCols(kind, info.columns, saved, split, split && wroteNameColumn(s.history) ? GENE_NAME_COL : null);
      let index: LabelIndex | null = null;
      // gene id statuses (specs gene-aliases.md §4): read even when no label column is in use
      const status = info.columns.some((c) => c.name === STATUS_COL);
      if (cols.names || cols.descs || cols.alt || status) {
        const v = await runtime.backend.call('var.labels', { names: cols.names, descs: cols.descs, alt: cols.alt });
        if (n !== this.seq) return;
        index = new LabelIndex(v);
      }
      this.kind = kind;
      this.stats = info.columns;
      this.saved = saved;
      this.cols = cols;
      this.index = index;
    } catch {
      if (n === this.seq) this.clear();
    }
  }

  /** The Genes table's "Names from" / "Descriptions from": a column, or null for "None (use IDs)". Kept in the dataset. */
  async choose(c: { names: string | null; descs: string | null }) {
    await runtime.backend.call('var.label_save', { names: c.names, descs: c.descs });
    await this.refresh(true);
  }

  private clear() {
    this.kind = 'symbol';
    this.stats = [];
    this.saved = null;
    this.cols = NONE;
    this.index = null;
  }

  /** tests */
  reset() {
    this.key = '';
    this.seq++;
    this.clear();
  }
}

export const geneLabels = new GeneLabels();

// read the labels whenever the open dataset changes
$effect.root(() => {
  $effect(() => {
    void dataset.summary;
    untrack(() => void geneLabels.refresh());
  });
});
