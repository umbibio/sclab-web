<!-- "Columns": which columns a table shows, as a menu of checkboxes with "Show all" (Observations, Genes, result
     tables). The first column of a table (its index or entity) is not listed: it always shows. Escape is handled in the
     window capture phase, so it doesn't also close the floating inspector; a pointer outside closes the menu. -->
<script lang="ts">
  import { tick } from 'svelte';

  let {
    columns,
    hidden,
    onset,
    onshowall,
    small = false,
  }: {
    columns: { name: string; label: string }[];
    hidden: string[];
    onset: (name: string, hide: boolean) => void;
    onshowall: () => void;
    /** the button at field height "sm" (a result table's bar) */
    small?: boolean;
  } = $props();

  let open = $state(false);
  let wrap = $state<HTMLSpanElement>();
  let btn = $state<HTMLButtonElement>();
  let list = $state<HTMLDivElement>();

  const nHidden = $derived(columns.filter((c) => hidden.includes(c.name)).length);

  async function toggle() {
    open = !open;
    if (!open) return;
    await tick();
    list?.querySelector<HTMLInputElement>('input')?.focus();
  }
  function close(refocus: boolean) {
    open = false;
    if (refocus) btn?.focus();
  }
  function docDown(e: PointerEvent) {
    if (open && wrap && !wrap.contains(e.target as Node)) close(false);
  }
  function winKey(e: KeyboardEvent) {
    if (open && e.key === 'Escape') {
      e.stopPropagation();
      close(true);
    }
  }
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window onkeydowncapture={winKey} />

<span class="wrap" bind:this={wrap}>
  <button
    bind:this={btn}
    type="button"
    class="btn"
    class:small
    data-sc="btn-secondary"
    aria-haspopup="true"
    aria-expanded={open}
    disabled={!columns.length}
    title={columns.length ? undefined : 'No columns'}
    onclick={toggle}>Columns</button
  >
  {#if open}
    <div class="menu" role="group" aria-label="Columns shown">
      <div class="menuhead">
        <span>{columns.length - nHidden} of {columns.length}</span>
        <button type="button" data-sc="btn-ghost" class="link" disabled={!nHidden} onclick={onshowall}>Show all</button>
      </div>
      <div class="list" bind:this={list}>
        {#each columns as c (c.name)}
          <label data-sc="row" class="item" title={c.label === c.name ? undefined : c.name}>
            <input type="checkbox" checked={!hidden.includes(c.name)} onchange={(e) => onset(c.name, !e.currentTarget.checked)} />
            <span class="name" class:mono={c.label === c.name}>{c.label}</span>
          </label>
        {/each}
      </div>
    </div>
  {/if}
</span>

<style>
  .wrap {
    position: relative;
    display: flex;
  }
  .btn.small {
    height: var(--sc-h-sm);
  }
  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 30;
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
    font-size: var(--sc-fs-md);
    cursor: pointer;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name.mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
</style>
