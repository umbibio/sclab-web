<!-- The links to a History entry's views (docs/contracts/sclab-dev76-ui.md §3): "View results" on the right of the step
     strip's done state (`step`: the step's last successful entry), a small "Results" on a History row (`entry`). Nothing when the
     entry has no views. An Enrichment run's entry opens its result's plot tab. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { resultViews, VIEWS_TEXT } from '../../state/resultViews.svelte';
  import { steps } from '../../state/steps.svelte';
  import { openResult, openViews } from './actions';
  import { results } from '../../state/results.svelte';
  import { openEnrichment } from '../../state/enrichmentView.svelte';
  import { openPca } from '../../state/pcaView.svelte';

  let { step, entry }: { step?: string; entry?: number | null } = $props();

  const at = $derived.by(() => {
    if (entry !== undefined) return entry;
    const e = step ? steps.lastEntry(step) : null;
    return e ? (dataset.summary?.history.indexOf(e) ?? -1) : -1;
  });
  /** an Enrichment run's entry: its result in its plot tab (enrichment-mock.md), not History & tables */
  const enr = $derived(at !== null && at >= 0 ? results.list.find((r) => r.kind === 'enrichment' && r.history_id === at) : undefined);
  /** a Periodic genes run's entry: its result in History & tables */
  const per = $derived(at !== null && at >= 0 ? results.list.find((r) => r.kind === 'periodic_genes' && r.history_id === at) : undefined);
  /** a PCA run's entry: the PCA view in its plot tab */
  const pca = $derived(at !== null && at >= 0 ? results.list.find((r) => r.kind === 'pca' && r.history_id === at) : undefined);
  const shown = $derived(at !== null && at >= 0 && (!!enr || !!per || !!pca || resultViews.has(at)));
  const open = (i: number) => (enr ? openEnrichment(enr.key) : per ? openResult(per.key) : pca ? openPca() : openViews(i));
</script>

{#if shown && at !== null}
  {#if step !== undefined}
    <button type="button" data-sc="link" class="vl" data-views-link="step" onclick={() => open(at)}>{VIEWS_TEXT.viewResults}</button>
  {:else}
    <button type="button" data-sc="link" class="vl small" data-views-link="history" onclick={() => open(at)}>{VIEWS_TEXT.historyLink}</button>
  {/if}
{/if}

<style>
  .vl {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-link);
    cursor: pointer;
  }
  .vl:hover {
    color: var(--sc-link-hover);
    text-decoration: underline;
  }
  .vl.small {
    margin-left: var(--sc-s-2);
    font-family: var(--sc-font-ui);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
  }
</style>
