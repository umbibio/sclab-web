<!-- A section of the left panel (spec 2026-12-17): a header that collapses it (chevron, name, muted count; `actions` on
     the right, then `expand`: a small icon button that opens the section's page, "Open Datasets page") and its content. The section scrolls on its own; the header sticks while it does. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '../Icon.svelte';

  let {
    id,
    title,
    count = null,
    collapsed,
    ontoggle,
    actions,
    children,
    grow = false,
    expand,
  }: {
    id: string;
    title: string;
    count?: number | null;
    collapsed: boolean;
    ontoggle: () => void;
    actions?: Snippet;
    children: Snippet;
    /** takes the rest of the panel (Files); else its content height up to 40 % (Datasets) */
    grow?: boolean;
    /** the section's page (docs/contracts/datasets-files-pages.md §0): its tooltip and what opens it */
    expand?: { label: string; run: () => void };
  } = $props();
</script>

<section class="sec" class:grow class:shut={collapsed} aria-labelledby="lp-{id}" data-panel-section={id}>
  <div class="head">
    <button type="button" class="tog" id="lp-{id}" aria-expanded={!collapsed} aria-controls="lp-{id}-body" onclick={ontoggle}>
      <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} size={14} />
      <span class="name">{title}</span>
      {#if count != null}<span class="count">{count}</span>{/if}
    </button>
    {#if actions && !collapsed}<span class="acts">{@render actions()}</span>{/if}
    {#if expand}
      <button type="button" class="exp" data-sc="btn-icon" aria-label={expand.label} title={expand.label} data-panel-page={id} onclick={expand.run}>
        <Icon name="maximize-2" size={12} />
      </button>
    {/if}
  </div>
  {#if !collapsed}
    <div class="body" id="lp-{id}-body">{@render children()}</div>
  {/if}
</section>

<style>
  .sec {
    flex: 0 1 auto;
    max-height: 40%;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    border-top: 1px solid var(--sc-rail-line, var(--sc-line-soft));
  }
  .sec.grow {
    flex: 1 1 0;
    max-height: none;
  }
  .sec.shut {
    flex: 0 0 auto;
    overflow: visible;
  }
  .head {
    position: sticky;
    top: 0;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-height: 32px;
    padding: 0 var(--sc-s-1) 0 var(--sc-s-1);
    background: var(--sc-rail-bg, var(--sc-surface-2));
  }
  .tog {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-rail-ink, var(--sc-ink-2));
    font: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    text-align: left;
    cursor: pointer;
  }
  .tog:hover {
    color: var(--sc-ink);
  }
  .count {
    color: var(--sc-muted);
    font-weight: normal;
    font-variant-numeric: tabular-nums;
  }
  .acts {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .body {
    padding: 0 0 var(--sc-s-2);
  }
  .exp {
    flex: 0 0 auto;
    width: 24px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    color: var(--sc-muted);
  }
  .exp:hover {
    color: var(--sc-ink);
  }
</style>
