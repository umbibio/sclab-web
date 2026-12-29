<!-- The PC subset lines of the step panels (docs/contracts/pca-tools.md). `top`: the graph readers' line ("Neighbors on
     PCA · PCs 1–5, 7") with its amber states; `rep`: under Neighbors' and Integration's "Use representation" ("6 of 30
     components" · Change); `pca`: the PCA panel's saved subsets. -->
<script lang="ts">
  import { PCA_TEXT, subsetPcs } from '../../pcs';
  import { dataset } from '../../state/dataset.svelte';
  import { openPca, pcaViews, pcSubsets } from '../../state/pcaView.svelte';
  import { widthOf } from '../../state/plots.svelte';
  import { steps } from '../../state/steps.svelte';
  import PcSubsets from '../results/PcSubsets.svelte';

  let { at, value = null }: { at: 'top' | 'rep' | 'pca'; value?: unknown } = $props();

  const subsets = $derived(pcSubsets());
  const n = $derived(widthOf(dataset.summary, 'X_pca'));
  const graph = $derived(dataset.summary?.graph_rep ?? null);
  const graphSubset = $derived(subsets.find((s) => s.key === graph) ?? null);
  const chosen = $derived(at === 'rep' ? (subsets.find((s) => s.key === value) ?? null) : null);
  /** Neighbors' panel holds another representation than the graph's, one of the two a subset */
  const changed = $derived.by(() => {
    if (at !== 'top' || !graph) return false;
    const item = steps.items.find((i) => i.step.name === 'neighbors');
    const next = item ? steps.values[item.key]?.use_rep : undefined;
    return typeof next === 'string' && next !== graph && !!(subsetPcs(next) || subsetPcs(graph));
  });
  const older = $derived(subsets.some((s) => s.stale));
</script>

{#if at === 'top'}
  {#if graphSubset}<p class="muted">{PCA_TEXT.neighborsOn(graphSubset.pcs)}</p>{/if}
  {#if graphSubset?.stale}<p class="warn">{PCA_TEXT.older}</p>{:else if changed}<p class="warn">{PCA_TEXT.changed}</p>{/if}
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
      <PcSubsets />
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
