<!-- Tools of the Observations / Genes tab, at the right of the tab strip (Secondary.dc.html): search rows, Columns (a
     menu of checkboxes: which columns the table shows; the index always shows) and Download CSV (every row of the
     table as it is searched, sorted and narrowed). -->
<script lang="ts">
  import { steps } from '../../state/steps.svelte';
  import { tables, type Frame } from '../../state/tables.svelte';

  let { frame }: { frame: Frame } = $props();

  const view = $derived(tables.views[frame]);
  const all = $derived(tables.allColumns(frame));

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

  let open = $state(false);
  let wrap = $state<HTMLDivElement>();
  let btn = $state<HTMLButtonElement>();
  $effect(() => {
    void frame;
    open = false;
  });
  function docDown(e: PointerEvent) {
    if (open && wrap && !wrap.contains(e.target as Node)) open = false;
  }
  function onKey(e: KeyboardEvent) {
    if (open && e.key === 'Escape') {
      e.stopPropagation();
      open = false;
      btn?.focus();
    }
  }

  const exportWhy = $derived(steps.busy ? 'Step running' : tables.exporting ? 'Exporting' : '');
</script>

<svelte:document onpointerdown={docDown} />

<div class="tools" role="group" aria-label="Table">
  <input
    data-sc="field"
    type="search"
    class="field search"
    value={text}
    oninput={onInput}
    placeholder="Search rows"
    aria-label="Search rows"
    autocomplete="off"
  />
  <div class="cols" bind:this={wrap} onkeydown={onKey} role="presentation">
    <button
      bind:this={btn}
      type="button"
      class="btn"
      data-sc="btn-secondary"
      aria-haspopup="true"
      aria-expanded={open}
      disabled={!all.length}
      title={all.length ? undefined : 'No columns'}
      onclick={() => (open = !open)}>Columns</button
    >
    {#if open}
      <div class="menu" role="group" aria-label="Columns shown">
        <div class="menuhead">
          <span>{all.length - view.hidden.filter((c) => all.includes(c)).length} of {all.length}</span>
          <button type="button" data-sc="btn-ghost" class="link" disabled={!view.hidden.length} onclick={() => tables.showAll(frame)}>Show all</button>
        </div>
        <div class="list">
          {#each all as c (c)}
            <label data-sc="row" class="item">
              <input type="checkbox" checked={!view.hidden.includes(c)} onchange={(e) => tables.setHidden(frame, c, !e.currentTarget.checked)} />
              <span class="name">{c}</span>
            </label>
          {/each}
        </div>
      </div>
    {/if}
  </div>
  <button type="button" class="btn" data-sc="btn-secondary" disabled={!!exportWhy} title={exportWhy || undefined} onclick={() => tables.exportCsv(frame)}
    >Download CSV</button
  >
</div>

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
  .cols {
    position: relative;
  }
  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 20;
    width: 260px;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .menuhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-2) var(--sc-s-1) var(--sc-s-3);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .link {
    height: 24px;
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-link);
    cursor: pointer;
  }
  .link:disabled {
    color: var(--sc-faint);
  }
  .list {
    max-height: 320px;
    overflow: auto;
    padding: 0 var(--sc-s-1) var(--sc-s-1);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    cursor: pointer;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
</style>
