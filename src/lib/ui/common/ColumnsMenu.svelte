<!-- "Columns": which columns a table shows, as a menu of checkboxes with "Show all" (Cells, Genes, result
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

  /** Fixed position from the button (an inspector or frame with overflow hidden can't clip it): below when there's
   *  room, else above; height capped to the space on that side. */
  let place = $state('');
  const MENU_W = 260;
  function measure() {
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const down = below >= 240 || below >= above;
    const left = Math.max(8, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - 8));
    const room = Math.max(120, down ? below : above);
    place = `left:${left}px;max-height:${room}px;` + (down ? `top:${r.bottom + 4}px;` : `bottom:${window.innerHeight - r.top + 4}px;`);
  }
  async function toggle() {
    open = !open;
    if (!open) return;
    measure();
    await tick();
    list?.querySelector<HTMLInputElement>('input')?.focus();
  }
  // a fixed menu would detach from its button when something behind it scrolls: close instead
  $effect(() => {
    if (!open) return;
    const onScroll = (e: Event) => {
      const t = e.target as Element | null;
      if (!wrap?.contains(t) && !(t instanceof Element && t.closest('[data-colmenu]'))) close(false);
    };
    document.addEventListener('scroll', onScroll, true);
    return () => document.removeEventListener('scroll', onScroll, true);
  });
  /** Render the open menu at the end of <body>: the inspector is its own stacking context, so no z-index inside it
   *  can lift the menu above the step bar on a short window. */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }
  function close(refocus: boolean) {
    open = false;
    if (refocus) btn?.focus();
  }
  function docDown(e: PointerEvent) {
    const t = e.target as Element | null;
    if (open && wrap && !wrap.contains(t) && !t?.closest?.('[data-colmenu]')) close(false);
  }
  function winKey(e: KeyboardEvent) {
    if (open && e.key === 'Escape') {
      e.stopPropagation();
      close(true);
    }
  }
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window onkeydowncapture={winKey} onresize={() => open && close(false)} />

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
    <div class="menu" role="group" aria-label="Columns shown" style={place} use:portal data-colmenu data-popover>
      <div class="menuhead">
        <span class="sc-num">{columns.length - nHidden} of {columns.length}</span>
        <button type="button" data-sc="btn-ghost" class="link" disabled={!nHidden} onclick={onshowall}>Show all</button>
      </div>
      <div class="list" bind:this={list}>
        {#each columns as c (c.name)}
          <label data-sc="row" class="item" title={c.label === c.name ? undefined : c.name}>
            <input name="col-visible-{c.name}" type="checkbox" checked={!hidden.includes(c.name)} onchange={(e) => onset(c.name, !e.currentTarget.checked)} />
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
    position: fixed;
    z-index: 90;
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
    min-height: 0;
    max-height: 320px;
    overflow: auto;
    scrollbar-gutter: stable;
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
