<!-- Plot, Select and Views tabs: designed (PlotControls, LayoutB) but not part of milestone 1a. -->
<script lang="ts">
  import type { ITab } from '../../state/ui.svelte';

  let { tab }: { tab: ITab } = $props();
</script>

<p class="ph" data-tab={tab}>Not built yet</p>

<style>
  .ph {
    padding: var(--sc-s-4) var(--sc-s-3);
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
</style>
