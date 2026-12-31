<!-- The plot's Color column picker (specs/control-shortcuts.md §2, §6; state/colorPick.svelte.ts, plot/colorPick.ts):
     a 280 px popover 4 px under the plot bar's Color button (PlotArea places it: plot/colorPick.ts pickAnchor). The Select tab's + Add filter look: the
     search on top, then the rows (max 240 px, scrolls; type icon, name in mono, meta; the current one checked), then
     "38 of 126 columns". "None" first; with Gene Set Scores columns the heads "Columns" and "Gene sets". No column
     matching: "No columns match", then "Search genes for '…'". ↓ ↑ move, Enter applies, Escape and Tab close with no
     change, a press outside closes. Not a dialog: no focus trap. -->
<script lang="ts">
  import { GS_TEXT } from '../../geneSetSteps';
  import { COLOR_PICK_TEXT as T, pickAria, pickIcon, pickIsCurrent, pickKey, pickMeta, pickRowKey, type PickRow } from '../../plot/colorPick';
  import { colorPick } from '../../state/colorPick.svelte';
  import Icon from '../Icon.svelte';

  let { style = '' }: { style?: string } = $props();

  let input = $state<HTMLInputElement>();
  let box = $state<HTMLDivElement>();
  let rowsEl = $state<HTMLDivElement>();

  const list = $derived(colorPick.list);
  const cur = $derived(colorPick.current);
  const hot = $derived(list.rows.length ? Math.min(colorPick.at, list.rows.length - 1) : -1);

  $effect(() => {
    input?.focus();
  });

  function key(e: KeyboardEvent) {
    const a = pickKey(e, hot, list.rows.length);
    if (!a) return;
    if (a.do === 'close') {
      // the plot must not clear the selection, a peeking inspector must not close
      e.preventDefault();
      e.stopPropagation();
      colorPick.close(true);
    } else if (a.do === 'tab') {
      // focus moves on from where it was
      colorPick.close(true);
    } else if (a.do === 'move') {
      e.preventDefault();
      colorPick.at = a.to;
      queueMicrotask(() => rowsEl?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }));
    } else if (a.do === 'apply') {
      e.preventDefault();
      if (hot >= 0) colorPick.choose(list.rows[hot]);
    }
  }

  function docDown(e: PointerEvent) {
    const t = e.target as Element | null;
    if (box && !box.contains(t) && !t?.closest?.('[data-color-btn]')) colorPick.close(false);
  }
  /** focus left the popover (not to its own rows): close with no change */
  function focusOut(e: FocusEvent) {
    const to = e.relatedTarget as Node | null;
    if (to && box && !box.contains(to)) colorPick.close(false);
  }
</script>

<svelte:document onpointerdown={docDown} />

{#snippet row(r: PickRow, i: number)}
  {@const on = i === hot}
  <button
    type="button"
    data-sc="row"
    class="opt"
    class:hot={on}
    class:genes={r.kind === 'genes'}
    id="cp-opt-{i}"
    role="option"
    aria-selected={on}
    aria-label={pickAria(r, cur)}
    tabindex="-1"
    data-pick={pickRowKey(r)}
    onpointerdown={(e) => e.preventDefault()}
    onclick={() => colorPick.choose(r)}
  >
    {#if r.kind === 'genes'}
      <Icon name="search" size={14} style="color:var(--sc-muted)" />
      <span class="gname">{T.genes(r.q)}</span>
    {:else if r.kind === 'none'}
      <span class="noicon" aria-hidden="true"></span>
      <span class="oname">{T.none}</span>
    {:else}
      <Icon name={pickIcon(r.col)} size={14} style="color:var(--sc-muted)" />
      {#if r.col.label !== undefined}
        <span class="oname set">{r.col.label} <span class="meta">{r.col.name}</span></span>
      {:else}
        <span class="oname">{r.col.name}</span>
      {/if}
      <span class="meta">{pickMeta(r.col)}</span>
    {/if}
    {#if pickIsCurrent(r, cur)}<span class="check" aria-hidden="true"><Icon name="check" size={14} /></span>{/if}
  </button>
{/snippet}

<div class="pop" bind:this={box} {style} data-color-picker onfocusout={focusOut}>
  <div class="search">
    <input
      name="plot-color-pick"
      bind:this={input}
      class="field"
      data-sc="field"
      type="search"
      role="combobox"
      aria-expanded="true"
      aria-controls="cp-rows"
      aria-activedescendant={hot >= 0 ? `cp-opt-${hot}` : undefined}
      aria-autocomplete="list"
      aria-label={T.name}
      placeholder={T.placeholder(colorPick.columns.length)}
      autocomplete="off"
      spellcheck="false"
      value={colorPick.q}
      oninput={(e) => colorPick.type(e.currentTarget.value)}
      onkeydown={key}
    />
    <span class="glass" aria-hidden="true"><Icon name="search" size={16} /></span>
  </div>
  <div id="cp-rows" class="rows" role="listbox" aria-label={T.name} bind:this={rowsEl}>
    {#each list.rows as r, i (pickRowKey(r))}
      {#if list.heads && i === 1 && list.setsAt !== 1}<div class="head" role="presentation">{GS_TEXT.columnsGroup}</div>{/if}
      {#if list.heads && i === list.setsAt}<div class="head" role="presentation">{GS_TEXT.colorGroup}</div>{/if}
      {#if r.kind === 'genes'}
        {#if list.noMatch}<div class="none" role="presentation">{T.noMatch}</div>{/if}
        <div class="hair" role="presentation"></div>
      {/if}
      {@render row(r, i)}
    {/each}
  </div>
  <div class="count">{list.count}</div>
</div>

<style>
  .pop {
    position: absolute;
    z-index: 45;
    width: 280px;
    box-sizing: border-box;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
    overflow: hidden;
  }
  .search {
    position: relative;
    padding: var(--sc-s-2);
  }
  .search .field {
    padding-left: var(--sc-s-8);
  }
  .glass {
    position: absolute;
    left: 18px;
    top: 16px;
    display: flex;
    color: var(--sc-muted);
    pointer-events: none;
  }
  .rows {
    max-height: 240px;
    overflow: auto;
    scrollbar-gutter: stable;
    border-top: 1px solid var(--sc-line-soft);
  }
  .head {
    padding: var(--sc-s-1) var(--sc-s-3);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
    background: var(--sc-surface-2);
  }
  .opt {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    box-sizing: border-box;
    min-height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    font-size: var(--sc-fs-md);
  }
  .opt.hot {
    background: var(--sc-accent-soft);
  }
  .noicon {
    flex: 0 0 auto;
    width: 14px;
  }
  .oname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .oname.set {
    font-family: inherit;
  }
  .oname.set .meta {
    font-family: var(--sc-font-mono);
  }
  .gname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .check {
    flex: 0 0 auto;
    display: flex;
    color: var(--sc-ink-2);
  }
  .none {
    padding: var(--sc-s-3);
    color: var(--sc-muted);
  }
  .hair {
    border-top: 1px solid var(--sc-line-soft);
  }
  /* the footer: on the surface with a hairline above, so the list ends above it */
  .count {
    position: relative;
    padding: var(--sc-s-1) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    background: var(--sc-surface);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
</style>
