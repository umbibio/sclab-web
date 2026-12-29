<!-- The PC subset lines of the step panels (docs/contracts/pca-tools.md). `top`: the graph readers' line ("Neighbors on
     PCA · PCs 1–5, 7") with its amber states; `rep`: under Neighbors' and Integration's "Use representation" ("6 of 30
     components" · Change); `pca`: the PCA panel's saved subsets. -->
<script lang="ts">
  import { PCA_TEXT, resavedSince, subsetPcs } from '../../pcs';
  import { dataset } from '../../state/dataset.svelte';
  import { openPca, pcaViews, pcSubsets } from '../../state/pcaView.svelte';
  import { widthOf } from '../../state/plots.svelte';
  import PcSubsets from '../results/PcSubsets.svelte';

  let { at, value = null }: { at: 'top' | 'rep' | 'pca'; value?: unknown } = $props();

  const subsets = $derived(pcSubsets());
  const n = $derived(widthOf(dataset.summary, 'X_pca'));
  const graph = $derived(dataset.summary?.graph_rep ?? null);
  const graphSubset = $derived(subsets.find((s) => s.key === graph) ?? null);
  const chosen = $derived(at === 'rep' ? (subsets.find((s) => s.key === value) ?? null) : null);
  /** the subset the graph was built on has changed since (an older PCA, or saved again from a newer one) or is gone */
  const changed = $derived(
    at === 'top' && !!graph && !!subsetPcs(graph) && (!graphSubset || graphSubset.stale || resavedSince(dataset.summary?.history ?? [], graph)),
  );
  const older = $derived(subsets.some((s) => s.stale));
</script>

{#if at === 'top'}
  {#if graphSubset}<p class="muted">{PCA_TEXT.neighborsOn(graphSubset.pcs)}</p>{/if}
  {#if changed}<p class="warn">{PCA_TEXT.changed}</p>{/if}
{:else if at === 'rep'}
  {#if chosen}
    <p class="muted">
      {PCA_TEXT.nComponents(chosen.pcs.length, n)} ·
      <button type="button" data-sc="link" onclick={openPca}>{PCA_TEXT.change}</button>
    </p>
    {#if chosen.stale}<p class="warn">{PCA_TEXT.older}</p>{/if}
  {/if}
{:else if n}
  <div class="pcline">
    {#if !subsets.length}
      <p class="muted">
        {PCA_TEXT.line(null)} ·
        <button type="button" data-sc="link" onclick={openPca}>{PCA_TEXT.choose}</button>
      </p>
    {:else}
      <p class="muted">{PCA_TEXT.subset}</p>
      <PcSubsets cap />
      {#if older}<p class="warn">{PCA_TEXT.older}</p>{/if}
      <p>
        <button
          type="button"
          data-sc="link"
          onclick={() => {
            pcaViews.newSubset();
            openPca();
          }}>{PCA_TEXT.newSubset}</button
        >
      </p>
    {/if}
  </div>
{/if}

<style>
  p {
    margin: 0;
    font-size: var(--sc-fs-sm);
  }
  .muted {
    color: var(--sc-muted);
  }
  .warn {
    color: var(--sc-warn-ink);
  }
  button {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-link);
    cursor: pointer;
  }
  .pcline {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
</style>
