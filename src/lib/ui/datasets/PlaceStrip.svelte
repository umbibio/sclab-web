<!-- A move between browser storage and the folder (HANDOFF "Moving"; progress-strip.md's look): "Moving 2 of 4 · pbmc ·
     1.2 GB" (datasets counted; "Moving files · <name>", "Moving restore points"), a 2 px bar along its bottom and Stop
     (ends after the item in progress); a failure: "Moved 2 of 4 · <reason>" with Retry; a restore point written to the
     folder for over 2 s: "Saving restore point · 1.2 GB" (no Stop), its failure "Restore point not saved · <reason>";
     after a move, what it left as it was ("<name> left in <folder>"). State: state/storagePlace.svelte.ts. -->
<script lang="ts">
  import { PLACE_TEXT as T, storagePlace as sp } from '../../state/storagePlace.svelte';
</script>

{#if sp.strip}
  <div class="strip" role="status" data-place-strip>
    <span class="text sc-num">{sp.strip}</span>
    {#if sp.stoppable}<button type="button" class="btn btn-sm" data-sc="btn-quiet" data-place-stop-move onclick={() => sp.stopMove()}>{T.stop}</button>{/if}
    {#if sp.moving}<span class="bar" style="width:{Math.round(sp.stripShare * 100)}%"></span>{/if}
  </div>
{:else if sp.failure}
  {@const retry = sp.failure.retry}
  <div class="strip fail" role="alert" data-place-failure>
    <span class="text sc-num">{sp.failure.text}</span>
    {#if retry}<button type="button" class="btn btn-sm" data-sc="btn-secondary" data-place-retry disabled={!!sp.moveOff} title={sp.moveOff || undefined} onclick={() => void retry()}>{T.retry}</button>{/if}
  </div>
{/if}
{#if !sp.strip && sp.notes.length}
  <div class="notes" role="status" data-place-notes>
    {#each sp.notes as n (n)}<span>{n}</span>{/each}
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
  .notes {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .bar {
    position: absolute;
    left: 0;
    bottom: -1px;
    height: 2px;
    background: var(--sc-accent);
  }
</style>
