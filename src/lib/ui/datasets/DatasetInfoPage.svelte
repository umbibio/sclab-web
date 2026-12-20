<!-- The Datasets page's Info sub-page (docs/contracts/dataset-info.md §1): "Datasets › pbmc-12k › Info", the back link
     "← Datasets", the checklist chip at the top, a muted "Saved" for a moment after a save (top right), and the tabs
     Dataset and Samples. The current dataset's info; read again after each save and whenever the dataset changes.
     State: state/datasetInfo.svelte.ts. -->
<script lang="ts">
  import { INFO_TEXT as T } from '../../datasetInfo';
  import { clock } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { steps } from '../../state/steps.svelte';
  import InfoChip from './InfoChip.svelte';
  import InfoDatasetTab from './InfoDatasetTab.svelte';
  import InfoSamplesTab from './InfoSamplesTab.svelte';

  $effect(() => {
    void dataset.summary;
    void dsInfo.ensure();
  });
  // saves held while a step ran go once it is done
  $effect(() => {
    if (!steps.busy) void dsInfo.flush();
  });
  const saved = $derived(dsInfo.savedNow(clock.now));
</script>

<div class="page" data-info-page>
  <header class="head">
    <div class="left">
      <button type="button" class="link" data-sc="link" data-info-back onclick={() => dsInfo.closePage()}>{T.back}</button>
      <h1 class="crumb" data-info-crumb>{T.crumb(dsInfo.name)}</h1>
      <InfoChip />
    </div>
    <span class="saved" class:on={saved} role="status" data-info-saved>{saved ? T.saved : ''}</span>
  </header>
  <div class="tabs" role="tablist" aria-label={T.section}>
    <button type="button" role="tab" data-sc="tab" aria-selected={dsInfo.tab === 'dataset'} class:on={dsInfo.tab === 'dataset'} onclick={() => (dsInfo.tab = 'dataset')}>{T.tabDataset}</button>
    <button type="button" role="tab" data-sc="tab" aria-selected={dsInfo.tab === 'samples'} class:on={dsInfo.tab === 'samples'} onclick={() => (dsInfo.tab = 'samples')}>{T.tabSamples}</button>
  </div>
  <div class="body" role="tabpanel">
    {#if !dsInfo.data}
      <p class="muted">{dsInfo.error}</p>
    {:else if dsInfo.tab === 'dataset'}
      <InfoDatasetTab />
    {:else}
      <InfoSamplesTab />
    {/if}
  </div>
</div>

<style>
  .page {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-4);
    padding: var(--sc-s-4) var(--sc-s-5) var(--sc-s-2);
  }
  .left {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    min-width: 0;
  }
  .crumb {
    margin: 0;
    font-size: var(--sc-fs-lg, 16px);
    font-weight: var(--sc-fw-semibold, 600);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link, var(--sc-accent-ink));
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
    white-space: nowrap;
  }
  .saved {
    min-width: 48px;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    text-align: right;
  }
  .tabs {
    display: flex;
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-5);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .tabs button {
    padding: 6px var(--sc-s-3);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .tabs button.on {
    border-bottom-color: var(--sc-accent);
    color: var(--sc-ink);
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-4) var(--sc-s-5);
  }
  .muted {
    color: var(--sc-muted);
  }
</style>
