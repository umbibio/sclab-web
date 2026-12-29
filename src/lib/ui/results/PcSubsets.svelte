<!-- The saved PC subsets (docs/contracts/pca-tools.md): "PCs 1–5, 7" with Delete, in the PCA view and in the PCA
     panel. Delete is off while a step's last run reads the subset ("Used by Neighbors"). `cap` (the panel): from the
     4th on, the 3 saved last, then "Show all 5". -->
<script lang="ts">
  import { bySaved, PCA_TEXT, pcsText } from '../../pcs';
  import { dataset } from '../../state/dataset.svelte';
  import { pcaViews, pcSubsets, writeLock } from '../../state/pcaView.svelte';

  let { cap = false }: { cap?: boolean } = $props();

  const SHOWN = 3;
  const subsets = $derived(pcSubsets());
  const ordered = $derived(cap ? bySaved(subsets, dataset.summary?.history ?? []) : subsets);
  const more = $derived(cap && !pcaViews.allSaved && ordered.length > SHOWN);
  const lock = $derived(writeLock());
</script>

{#if subsets.length}
  <ul class="subsets" aria-label={PCA_TEXT.subset}>
    {#each more ? ordered.slice(-SHOWN) : ordered as s (s.key)}
      <li>
        <span class="name" class:stale={s.stale} title={pcsText(s.pcs)}>{pcsText(s.pcs)}</span>
        <button
          type="button"
          class="del"
          data-sc="link"
          disabled={!!s.used_by.length || !!lock}
          title={s.used_by.length ? PCA_TEXT.usedBy(s.used_by) : lock || undefined}
          onclick={() => void pcaViews.remove(s)}>{PCA_TEXT.del}</button
        >
      </li>
    {/each}
  </ul>
  {#if more}<button type="button" class="more" data-sc="link" onclick={() => (pcaViews.allSaved = true)}>{PCA_TEXT.showAll(ordered.length)}</button>{/if}
{/if}

<style>
  .subsets {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    height: 26px;
    font-size: var(--sc-fs-sm);
  }
  .name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--sc-ink);
  }
  .name.stale {
    color: var(--sc-warn-ink);
  }
  .del {
    flex: 0 0 auto;
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-link);
    cursor: pointer;
  }
  .more {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    cursor: pointer;
  }
  .del:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
</style>
