<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Plot presets (sclab dev76; docs/contracts/sclab-dev76-ui.md §5): a "Presets" menu button at the top of the plot
     controls, hidden when no preset applies. The menu lists each preset's label with its plugin name muted on the right.
     Choosing one replaces the plot in view's settings ("Applied <label>" with Undo); Ctrl/⌘-click opens it in a new tab.
     The button shows the preset's label while the plot still matches it, "Presets" after any edit. Nothing is saved
     (presets are not Views). State: state/plotPresets.svelte.ts. -->
<script lang="ts">
  import { plotPresets, PRESETS_TEXT as T } from '../../state/plotPresets.svelte';
  import { plots } from '../../state/plots.svelte';
  import Icon from '../Icon.svelte';

  const list = $derived(plotPresets.list);
  const open = $derived(plotPresets.menu);
  let root = $state<HTMLDivElement>();

  function winDown(e: PointerEvent) {
    if (open && root && !root.contains(e.target as Node)) plotPresets.menu = false;
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      plotPresets.menu = false;
    }
  }
  function choose(name: string, e: MouseEvent) {
    plotPresets.pick(name, e);
  }
</script>

<svelte:window onpointerdown={winDown} />

{#if list.length && plots.shownControls}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="pm" bind:this={root} onkeydown={key} data-presets>
    <button type="button" class="btn pbtn" data-sc="btn-secondary" aria-haspopup="menu" aria-expanded={open} onclick={() => (plotPresets.menu = !open)}>
      <span class="pl">{plotPresets.label}</span>
      <Icon name="chevron-down" size={16} />
    </button>
    {#if open}
      <div class="menu" role="menu" aria-label={T.button}>
        {#each list as p (p.name)}
          <button type="button" role="menuitem" class="mi" onclick={(e) => choose(p.name, e)}>
            <span class="ml">{p.label}</span>
            {#if p.plugin}<span class="mp">{p.plugin}</span>{/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .pm {
    position: relative;
    align-self: flex-start;
    max-width: 100%;
  }
  .pbtn {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    max-width: 100%;
  }
  .pl {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .menu {
    position: absolute;
    z-index: 30;
    top: calc(100% + 4px);
    left: 0;
    min-width: 240px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    box-shadow: var(--sc-shadow-2);
  }
  .mi {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-3);
    width: 100%;
    box-sizing: border-box;
    min-height: var(--sc-h-md);
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-md);
    text-align: left;
    cursor: pointer;
  }
  .mi:hover,
  .mi:focus-visible {
    background: var(--sc-surface-2);
  }
  .ml {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .mp {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
  }
</style>
