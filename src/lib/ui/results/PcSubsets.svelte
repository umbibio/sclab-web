<!-- The saved PC subsets (docs/contracts/pca-tools.md): "PCs 1–5, 7" with Delete, in the PCA view and in the PCA
     panel. Delete is off while a step's last run reads the subset ("Used by Neighbors"). -->
<script lang="ts">
  import { PCA_TEXT, pcsText } from '../../pcs';
  import { pcaViews, pcSubsets, writeLock } from '../../state/pcaView.svelte';

  const subsets = $derived(pcSubsets());
  const lock = $derived(writeLock());
</script>

{#if subsets.length}
  <ul class="subsets" aria-label={PCA_TEXT.subset}>
    {#each subsets as s (s.key)}
      <li>
        <span class="name" class:stale={s.stale}>{pcsText(s.pcs)}</span>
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
    align-items: baseline;
    gap: var(--sc-s-2);
    min-height: 24px;
    font-size: var(--sc-fs-sm);
  }
  .name {
    flex: 1 1 auto;
    min-width: 0;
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
  .del:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
</style>
