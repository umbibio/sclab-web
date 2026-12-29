<!-- PCA's results view (docs/contracts/pca-tools.md), in its plot tab and History & tables: on the left the variance
     figure, the PC subset bar and the components; on the right the selected component's loadings, obs columns and gene
     sets. `compact`: the inspector's, all in one column (PcaCompact). Computed on demand, nothing written. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { PCA_TEXT } from '../../pcs';
  import { dataset } from '../../state/dataset.svelte';
  import { pcaViews } from '../../state/pcaView.svelte';
  import { results } from '../../state/results.svelte';
  import { steps } from '../../state/steps.svelte';
  import VarianceFigure from '../plot/VarianceFigure.svelte';
  import type { Origin } from './actions';
  import PcaColumnsBlock from './PcaColumnsBlock.svelte';
  import PcaGeneSetsBlock from './PcaGeneSetsBlock.svelte';
  import PcaList from './PcaList.svelte';
  import PcaLoadingsBlock from './PcaLoadingsBlock.svelte';
  import PcaSubsetBar from './PcaSubsetBar.svelte';

  let { from = 'inspector', compact = false }: { from?: Origin; compact?: boolean } = $props();

  const s = $derived(pcaViews.summary);
  const variance = $derived.by(() => {
    if (!s?.ratio) return null;
    let sum = 0;
    const ratio = s.ratio.map((v) => v ?? NaN);
    return { ratio, cumulative: ratio.map((v) => (sum += Number.isFinite(v) ? v : 0)) };
  });
  // fetched when the data changed (results reload after every run, restore and open); a busy Python keeps what shows
  $effect(() => {
    void results.gen;
    void dataset.summary;
    void steps.busy;
    untrack(() => void pcaViews.load());
  });
</script>

<div class="pca" class:compact>
  {#if pcaViews.error}<p class="err" role="alert">{pcaViews.error}</p>{/if}
  {#if !s}
    {#if !pcaViews.error}<p class="muted" role="status">{PCA_TEXT.computing}</p>{/if}
  {:else}
    <div class="left">
      {#if variance && !compact}
        <div class="fig"><VarianceFigure data={variance} mark={pcaViews.parsed.pcs} small /></div>
      {/if}
      <PcaSubsetBar />
      <PcaList {compact} />
    </div>
    <div class="right">
      {#if pcaViews.loading}<p class="muted" role="status">{PCA_TEXT.computing}</p>{/if}
      <PcaLoadingsBlock {from} {compact} />
      <PcaColumnsBlock {from} {compact} />
      {#if s.loadings}<PcaGeneSetsBlock {compact} />{/if}
    </div>
  {/if}
</div>

<style>
  .pca {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    overflow: hidden;
    background: var(--sc-surface);
  }
  .left,
  .right {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-3);
  }
  .left {
    flex: 0 0 360px;
    box-sizing: border-box;
    border-right: 1px solid var(--sc-line-soft);
  }
  .right {
    flex: 1 1 auto;
    min-width: 0;
    gap: var(--sc-s-5);
  }
  .fig {
    display: flex;
    flex: 0 0 120px;
    height: 120px;
  }
  /* the inspector: one column, one scroll */
  .pca.compact {
    flex-direction: column;
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .compact .left,
  .compact .right {
    flex: 0 0 auto;
    overflow: visible;
    border-right: 0;
  }
  .muted,
  .err {
    margin: 0;
    padding: var(--sc-s-1) var(--sc-s-3);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .err {
    color: var(--sc-warn-ink);
  }
  .right > .muted {
    padding: 0;
  }
</style>
