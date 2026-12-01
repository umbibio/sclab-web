<!-- Plot, Select and Views tabs: designed (PlotControls, LayoutB) but not part of milestone 1a. -->
<script lang="ts">
  import type { ITab } from '../../state/ui.svelte';

  let { tab }: { tab: ITab } = $props();
  const TEXT: Record<ITab, string> = {
    step: '',
    plot: 'Plot settings are not built yet.',
    select: 'Selection tools are not built yet.',
    views: 'Saved views are not built yet.',
  };
</script>

<p class="ph">{TEXT[tab]}</p>

<style>
  .ph {
    padding: var(--sc-s-4) var(--sc-s-3);
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
</style>
