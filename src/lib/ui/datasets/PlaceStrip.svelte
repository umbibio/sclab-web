<!-- A move between browser storage and the folder (HANDOFF "Moving"; progress-strip.md's look): "Moving 2 of 4 · pbmc ·
     1.2 GB", a 2 px bar along its bottom and Stop (ends after the item in progress); a failure: "Moved 2 of 4 · <reason>"
     with Retry. State: state/storagePlace.svelte.ts. -->
<script lang="ts">
  import { PLACE_TEXT as T, storagePlace as sp } from '../../state/storagePlace.svelte';
</script>

{#if sp.strip}
  <div class="strip" role="status" data-place-strip>
    <span class="text sc-num">{sp.strip}</span>
    <button type="button" class="quiet" data-sc="btn-quiet" onclick={() => sp.stopMove()}>{T.stop}</button>
    <span class="bar" style="width:{Math.round(sp.stripShare * 100)}%"></span>
  </div>
{:else if sp.failure}
  <div class="strip fail" role="alert" data-place-failure>
    <span class="text sc-num">{sp.failure.text}</span>
    <button type="button" class="quiet" data-sc="btn-quiet" onclick={() => sp.failure?.retry()}>{T.retry}</button>
  </div>
{/if}

<style>
  .strip {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 28px;
    box-sizing: border-box;
    padding: 0 var(--sc-s-1) 0 0;
    border-bottom: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .fail .text {
    color: var(--sc-danger-ink);
  }
  .text {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .quiet {
    font-size: var(--sc-fs-sm);
  }
  .bar {
    position: absolute;
    left: 0;
    bottom: -1px;
    height: 2px;
    background: var(--sc-accent);
  }
</style>
