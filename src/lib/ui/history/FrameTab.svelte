<!-- Cells / Genes tab of History & tables (Secondary.dc.html): adata.obs or adata.var as a paged table, the
     index first (cell barcode, gene name). Header click sorts (numbers high to low first); search, Columns and Download
     CSV sit in the tab strip (FrameTools). Genes: a row click colors the plot by the gene (Cmd/Ctrl+click: plot tab).
     Cells: a click on a value colors the current plot tab by its column (Cmd/Ctrl+click: plot tab). Fetches
     again when the view or the dataset changes; while a step runs, Python is busy: the last page stays. -->
<script lang="ts">
  import { GENE_ID_COL } from '../../splitGenomes';
  import { isModClick } from '../../util/keys';
  import { fmtCount } from '../../nb';
  import { fmtInt } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { plots } from '../../state/plots.svelte';
  import { fmtNum } from '../../state/resultKinds';
  import { PAGE } from '../../state/results.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import { tables, type Frame } from '../../state/tables.svelte';
  import DataGrid, { type Cell, type GridColumn } from '../common/DataGrid.svelte';
  import Icon from '../Icon.svelte';
  import ColumnsPanel from './ColumnsPanel.svelte';
  import GeneLabelsBar from './GeneLabelsBar.svelte';
  import GeneInfoNote from '../geneinfo/GeneInfoNote.svelte';
  import { viewerMode } from '../../viewer/mode';
  import { PERIODIC_COLUMN } from '../../timeGenes';
  import { pickEntity } from '../results/actions';
  import { geneLabels } from '../../state/geneLabels.svelte';

  let { frame }: { frame: Frame } = $props();

  /** sclab's current gene id column (Attach gene info with an alias table) */
  const CURRENT_COL = 'gene_id_current';

  const view = $derived(tables.views[frame]);
  const shown = $derived(tables.last[frame]);
  const tag = $derived(tables.tag(frame));
  let loading = $state(false);
  let error = $state('');
  let seq = 0;
  let scroller = $state<HTMLDivElement>();

  $effect(() => {
    const t = tag;
    const f = frame;
    if (steps.busy || !dataset.summary) return;
    if (tables.last[f]?.tag === t) return;
    const n = ++seq;
    loading = true;
    error = '';
    tables.page(f).then(
      (d) => {
        if (n !== seq) return;
        loading = false;
        tables.keep(f, d, t);
        if (scroller) scroller.scrollTop = 0;
      },
      (e) => {
        if (n !== seq) return;
        loading = false;
        const err = toErrorInfo(e);
        if (err.type !== 'Stopped') error = `${err.type}: ${err.message.split('\n')[0]}`;
      },
    );
  });

  // ---------------------------------------------------------------- columns

  const isInt = (dtype: string) => /^u?int|^U?Int/.test(dtype);
  const text = (kind: string, dtype: string) => (v: Cell) => {
    if (v === null) return '–';
    if (typeof v === 'string') return v;
    if (kind !== 'number') return String(v);
    return isInt(dtype) || Number.isInteger(v) ? fmtInt(v) : fmtNum(v);
  };

  /** Track widths from the label and the page's text, kept from page to page (columns don't jump). `mark`: room after
   *  the text for a gene id's mark (GeneIdMark: 4 px gap + 12 px), so the mark never cuts the id. */
  const widths = new Map<string, number>();
  const MARK_W = 16;
  function width(name: string, mono: boolean, label: string, values: string[], mark = 0): string {
    const ch = mono ? 7.4 : 8;
    let n = label.length * 7 + 18; // header: 12 px semibold plus the sort arrow
    for (const s of values) n = Math.max(n, s.length * ch + 4 + mark);
    const w = Math.round(Math.min(320 + mark, Math.max(56, n, widths.get(name) ?? 0)));
    widths.set(name, w);
    return `${w}px`;
  }

  const cols = $derived.by<GridColumn[]>(() => {
    if (!shown) return [];
    const rows = shown.rows.slice(0, PAGE);
    return shown.columns.map((c, i) => {
      const fmt = text(c.kind, c.dtype);
      // the current id reads as an id (specs gene-aliases.md §3)
      // the current id, and the split's ID without its prefix (specs split-genomes.md §4), read as ids
      const mono = i === 0 || c.kind === 'gene' || (frame === 'var' && (c.name === CURRENT_COL || c.name === GENE_ID_COL));
      const label = c.name;
      // Genes: the gene cell carries a renamed / ambiguous id's mark and the gene's tooltip (specs gene-aliases.md §4)
      const gene = frame === 'var' && i === 0 && !!geneLabels.index;
      return {
        name: c.name,
        label,
        at: i,
        w: width(c.name, mono, label, rows.map((r) => fmt(r[i])), gene ? MARK_W : 0),
        right: c.kind === 'number',
        mono,
        text: fmt,
        check: frame === 'var' && c.name === PERIODIC_COLUMN,
        act: frame === 'obs' && i > 0 ? `Color by ${c.name}` : undefined,
        ...(gene ? { markOf: (v: Cell) => geneLabels.mark(String(v)), tip: (v: Cell) => geneLabels.tip(String(v)) } : {}),
      };
    });
  });
  const numeric = $derived(new Set(shown?.columns.filter((c) => c.kind === 'number').map((c) => c.name) ?? []));

  // ---------------------------------------------------------------- footer

  const rows = $derived(shown?.rows ?? []);
  const total = $derived(shown?.total ?? 0);
  const all = $derived(frame === 'obs' ? (dataset.summary?.n_obs ?? 0) : (dataset.summary?.n_vars ?? 0));
  const nCols = $derived(tables.allColumns(frame).length);
  const nShown = $derived(nCols - tables.hidden[frame].filter((c) => tables.allColumns(frame).includes(c)).length);
  const count = $derived.by(() => {
    if (!shown) return '';
    const parts: string[] = [];
    if (total > PAGE) parts.push(`Rows ${fmtInt(shown.offset + 1)}–${fmtInt(shown.offset + rows.length)} of ${fmtInt(total)}`);
    else if (view.q.trim() || tables.genesTag(frame) !== null || tables.genesStatus(frame) !== null) parts.push(`${fmtInt(total)} of ${fmtCount(all, 'row')}`);
    else parts.push(fmtCount(total, 'row'));
    if (nShown < nCols) parts.push(`${fmtInt(nShown)} of ${fmtCount(nCols, 'column')}`);
    if (view.sort !== null) parts.push(`sorted by ${view.sort}`);
    if (frame === 'var' && rows.length) parts.push('click a gene to color the plot');
    return parts.join(' · ');
  });
  const canPrev = $derived(!!shown && shown.offset > 0);
  const canNext = $derived(!!shown && shown.offset + rows.length < total);
  const message = $derived(
    error ||
      (shown && !rows.length ? (view.q.trim() ? 'No matches' : frame === 'obs' ? 'No cells' : 'No genes') : '') ||
      (!shown && steps.busy ? 'Step running' : ''),
  );
  const unit = $derived(frame === 'obs' ? 'Cells' : 'Genes');
</script>

<div class="wrap">
<div class="pane">
  {#if frame === 'var' && !viewerMode.on}<GeneLabelsBar /><GeneInfoNote />{/if}
  <DataGrid
    bind:scroller
    label={unit}
    columns={cols}
    {rows}
    first={shown?.offset ?? 0}
    {total}
    sort={view.sort !== null ? { column: view.sort, desc: view.desc } : null}
    onsort={(name) => tables.sortBy(frame, name, numeric.has(name))}
    full
    dim={loading && !!shown}
    entity={frame === 'var' ? 0 : -1}
    onrow={(v, e) => pickEntity('gene', v, isModClick(e), 'data')}
    selected={plots.shownColor?.gene ?? null}
    oncell={(c, e) => pickEntity('obs', c.name, isModClick(e), 'data')}
    {message}
    danger={!!error}
  />
  <div class="foot">
    <span class="count sc-num">{count}</span>
    {#if shown && total > PAGE}
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Previous rows" title="Previous rows" disabled={!canPrev} onclick={() => tables.setOffset(frame, shown.offset - PAGE)}>
        <Icon name="chevron-left" size={16} />
      </button>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Next rows" title="Next rows" disabled={!canNext} onclick={() => tables.setOffset(frame, shown.offset + PAGE)}>
        <Icon name="chevron-right" size={16} />
      </button>
    {/if}
  </div>
</div>
<ColumnsPanel {frame} />
</div>

<style>
  .wrap {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
  }
  .pane {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .pane :global(.scroll) {
    border-top: 0;
  }
  .foot {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-height: 40px;
    padding: var(--sc-s-1) var(--sc-s-1) var(--sc-s-1) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .count {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
