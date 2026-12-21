<!-- Tools of the Cells / Genes tab, at the right of the tab strip (Secondary.dc.html): search rows, Columns
     (opens the Columns panel: show or hide, drop, add and edit columns; the index always shows) and Export… (the Export
     table dialog, docs/contracts/table-export.md: rows, samples, columns, barcodes; TableExportDialog). -->
<script lang="ts">
  import { tableExport, TX_TEXT as T } from '../../state/tableExport.svelte';
  import { columns } from '../../state/columns.svelte';
  import { steps } from '../../state/steps.svelte';
  import { tables, type Frame } from '../../state/tables.svelte';
  import TableExportDialog from './TableExportDialog.svelte';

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
</script>

<div class="tools" role="group" aria-label="Table">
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
  .search {
    width: 160px;
    height: var(--sc-h-md);
  }
  .btn.on {
    border-color: var(--sc-ink);
    background: var(--sc-surface-sunk);
  }
</style>
