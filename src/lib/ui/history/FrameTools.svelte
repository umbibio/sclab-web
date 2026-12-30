<!-- Tools of the Cells / Genes tab, at the right of the tab strip (Secondary.dc.html): search rows, Columns
     (opens the Columns panel: show or hide, drop, add and edit columns; the index always shows) and Export… (the Export
     table dialog, docs/contracts/table-export.md: rows, samples, columns, barcodes; TableExportDialog). Genes: the Genes
     filter, gene tags, then behind a separator the gene id statuses (specs gene-aliases.md §3: "Renamed IDs · 413", live
     counts, off at 0) while the dataset has gene_id_status. -->
<script lang="ts">
  import { tableExport, TX_TEXT as T } from '../../state/tableExport.svelte';
  import { columns } from '../../state/columns.svelte';
  import { steps } from '../../state/steps.svelte';
  import { STATUS_COL, tables, type Frame } from '../../state/tables.svelte';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { statusChoice, statusOfValue, statusValue } from '../../state/geneIdFilter';
  import TableExportDialog from './TableExportDialog.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { genesChoice, GENES_TEXT } from '../../timeGenes';

  let { frame }: { frame: Frame } = $props();

  const view = $derived(tables.views[frame]);
  const panelOpen = $derived(columns.panel(frame).open);

  // search: committed 250 ms after the last keystroke
  let text = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    text = view.q;
  });
  function onInput(e: Event) {
    text = (e.currentTarget as HTMLInputElement).value;
    clearTimeout(timer);
    const f = frame;
    timer = setTimeout(() => tables.setQuery(f, text), 250);
  }
  $effect(() => () => clearTimeout(timer));

  const why = $derived(steps.busy ? 'Step running' : '');
  /** Genes: the gene id status options (null: the dataset has no gene_id_status, or the counts aren't read yet) */
  const statuses = $derived(frame === 'var' && dataset.summary?.var_columns.includes(STATUS_COL) ? statusChoice(geneLabels.statusCounts()) : null);
  /** Genes: a filter by gene tag beside the search (the Genes choice), while the dataset has one or gene id statuses */
  const genes = $derived(frame === 'var' && dataset.summary && (dataset.summary.gene_tags?.length || statuses) ? genesChoice(dataset.summary.n_vars, dataset.summary.gene_tags ?? []) : null);
  const genesValue = $derived(tables.genesStatus(frame) !== null ? statusValue(tables.genesStatus(frame)!) : (tables.genesTag(frame) ?? ''));
  function pickGenes(v: string) {
    const st = statusOfValue(v);
    if (st) tables.setStatus(frame, st);
    else tables.setGenes(frame, v || null);
  }
</script>

<div class="tools" role="group" aria-label="Table">
  {#if genes}
    <select
      name="frame-genes"
      data-sc="field"
      class="field genes"
      aria-label={GENES_TEXT.label}
      title={GENES_TEXT.label}
      value={genesValue}
      onchange={(e) => pickGenes(e.currentTarget.value)}
    >
      {#each genes as o (o.value)}<option value={o.value ?? ''} disabled={o.disabled}>{o.label}</option>{/each}
      {#if statuses}
        <hr />
        {#each statuses as o (o.value)}<option value={o.value} disabled={o.disabled}>{o.label}</option>{/each}
      {/if}
    </select>
  {/if}
  <input
    name="frame-search"
    data-sc="field"
    type="search"
    class="field search"
    value={text}
    oninput={onInput}
    placeholder="Search rows"
    aria-label="Search rows"
    autocomplete="off"
  />
  <button
    type="button"
    class="btn"
    class:on={panelOpen}
    data-sc="btn-secondary"
    data-tip="columns"
    aria-expanded={panelOpen}
    aria-controls="sc-cols-panel"
    disabled={!tables.allColumns(frame).length}
    title={tables.allColumns(frame).length ? undefined : 'No columns'}
    onclick={() => columns.toggle(frame)}>Columns</button
  >
  <button
    type="button"
    class="btn"
    data-sc="btn-secondary"
    data-tip={frame === 'obs' ? 'export-cells' : undefined}
    disabled={!!why || tableExport.opening}
    title={why || T.tip}
    onclick={() => void tableExport.open(frame)}>{T.open}</button
  >
</div>
{#if tableExport.form?.table === frame}<TableExportDialog form={tableExport.form} />{/if}

<style>
  .tools {
    display: flex;
    gap: var(--sc-s-2);
    padding: var(--sc-s-1) 0;
  }
  .genes {
    width: auto;
    max-width: 220px;
    height: var(--sc-h-md);
    text-overflow: ellipsis;
  }
  .search {
    width: 160px;
    height: var(--sc-h-md);
  }
  .btn.on {
    border-color: var(--sc-ink);
    background: var(--sc-surface-sunk);
  }
</style>
