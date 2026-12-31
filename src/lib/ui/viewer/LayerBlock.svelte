<!-- A gene plot with no layer it can read (viewer-first-slice.md §1.7): the reason in two centered lines and, when the
     Layers popover can fix it, its button. Waiting for the layer kinds needs Python. -->
<script lang="ts">
  import { viewerLayers } from '../../viewer/layers.svelte';
  import { python } from '../../viewer/python.svelte';
  import { VIEWER_TEXT as T } from '../../viewer/text';

  let { block }: { block: { title: string; why: string; button: boolean } } = $props();

  $effect(() => {
    if (!block.button) void python.need().catch(() => {});
  });
</script>

<div class="layerblock" role="status" data-layer-block>
  <strong>{block.title}</strong>
  {#if block.why}<span class="why">{block.why}</span>{/if}
  {#if block.button}
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={(e) => viewerLayers.openFrom('plot', e.currentTarget)}>{T.layersLink}</button>
  {/if}
</div>

<style>
  .layerblock {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-6);
    text-align: center;
  }
  strong {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .why {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
</style>
