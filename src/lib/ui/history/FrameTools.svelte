<!-- Tools of the Cells / Genes tab, at the right of the tab strip (Secondary.dc.html): search rows, Columns
     (opens the Columns panel: show or hide, drop, add and edit columns; the index always shows) and the CSV download. The download exports what the table
     shows: its search, sort and columns ("Download CSV · 1,204 rows"). While a search is active the same button opens a
     small menu (chevron) that also offers every row ("All rows · CSV"), the Export menu pattern of ResultHeader: arrow
     keys, Escape in the window capture phase, a pointer outside closes it. The Cells tab also has Export… (Export cells
     table: samples, columns, original or merged barcodes; CellsExportDialog). -->
<script lang="ts">
  import { tick } from 'svelte';
  import { fmtInt } from '../../state/clock.svelte';
  import { cellsExport, CX_TEXT } from '../../state/cellsExport.svelte';
  import { columns } from '../../state/columns.svelte';
  import { steps } from '../../state/steps.svelte';
  import { tables, type Frame } from '../../state/tables.svelte';
  import Icon from '../Icon.svelte';
  import CellsExportDialog from './CellsExportDialog.svelte';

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

  // ---------------------------------------------------------------- CSV

  const rows = (n: number) => `${fmtInt(n)} ${n === 1 ? 'row' : 'rows'}`;
  const shownN = $derived(tables.shownRows(frame));
  const searched = $derived(view.q.trim() !== '');
  const why = $derived(steps.busy ? 'Step running' : tables.exporting ? 'Exporting' : '');
  const label = $derived(shownN === null ? 'Download CSV' : `Download CSV · ${rows(shownN)}`);

  let menuOpen = $state(false);
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();
  const items = () => [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];

  async function openMenu() {
    menuOpen = true;
    await tick();
    items()[0]?.focus();
  }
  function closeMenu(refocus: boolean) {
    menuOpen = false;
    if (refocus) trigger?.focus();
  }
  function menuKey(e: KeyboardEvent) {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    let j = -1;
    if (e.key === 'ArrowDown') j = (i + 1) % list.length;
    else if (e.key === 'ArrowUp') j = (i - 1 + list.length) % list.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = list.length - 1;
    else if (e.key === 'Tab') closeMenu(false);
    if (j >= 0) {
      e.preventDefault();
      list[j]?.focus();
    }
  }
  function download(allRows: boolean) {
    if (menuOpen) closeMenu(true);
    tables.exportCsv(frame, allRows);
  }
  function docDown(e: PointerEvent) {
    if (menuOpen && !(e.target as HTMLElement | null)?.closest?.('[data-csv]')) closeMenu(false);
  }
  function winKey(e: KeyboardEvent) {
    if (menuOpen && e.key === 'Escape') {
      e.stopPropagation();
      closeMenu(true);
    }
  }
  // a search cleared while the menu is open: the plain button is back
  $effect(() => {
    if (!searched) menuOpen = false;
  });
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window onkeydowncapture={winKey} />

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
  <!-- one button: a download, or while searching a menu (chevron); its min-width keeps the search box in place -->
  <span class="popwrap" data-csv="1">
    <button
      bind:this={trigger}
      type="button"
      class="btn dl"
      data-sc="btn-secondary"
      aria-haspopup={searched ? 'menu' : undefined}
      aria-expanded={searched ? menuOpen : undefined}
      disabled={!!why}
      title={why || undefined}
      onclick={() => (!searched ? download(false) : menuOpen ? closeMenu(false) : openMenu())}
    >
      {label}{#if searched}<Icon name="chevron-down" size={14} />{/if}
    </button>
    {#if menuOpen}
      <!-- svelte-ignore a11y_interactive_supports_focus -->
      <div class="menu" role="menu" aria-label="Download CSV" bind:this={menu} onkeydown={menuKey}>
        <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" onclick={() => download(false)}
          >Shown rows · CSV{shownN === null ? '' : ` · ${rows(shownN)}`}</button
        >
        <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" onclick={() => download(true)}
          >All rows · CSV · {rows(tables.allRows(frame))}</button
        >
      </div>
    {/if}
  </span>
  {#if frame === 'obs'}
    <button type="button" class="btn" data-sc="btn-secondary" data-tip="export-cells" disabled={!!why || cellsExport.opening} title={why || CX_TEXT.title} onclick={() => void cellsExport.open()}
      >{CX_TEXT.open}</button
    >
  {/if}
</div>
{#if frame === 'obs' && cellsExport.form}<CellsExportDialog form={cellsExport.form} />{/if}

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
  .dl {
    min-width: 232px;
  }
  .popwrap {
    position: relative;
    display: flex;
  }
  .menu {
    position: absolute;
    z-index: 30;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    min-width: 220px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .item {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: var(--sc-h-row);
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
</style>
