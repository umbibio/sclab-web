<!-- The links to a History entry's views (docs/contracts/sclab-dev76-ui.md §3): "View results" after the step panel's
     done line (`step`: the step's last successful entry), a small "Results" on a History row (`entry`). Nothing when the
     entry has no views. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { resultViews, VIEWS_TEXT } from '../../state/resultViews.svelte';
  import { steps } from '../../state/steps.svelte';
  import { openViews } from './actions';

  let { step, entry }: { step?: string; entry?: number | null } = $props();

  const at = $derived.by(() => {
    if (entry !== undefined) return entry;
    const e = step ? steps.lastEntry(step) : null;
    return e ? (dataset.summary?.history.indexOf(e) ?? -1) : -1;
  });
  const shown = $derived(at !== null && at >= 0 && resultViews.has(at));
</script>

{#if shown && at !== null}
  {#if step !== undefined}
    <span class="sep" aria-hidden="true">·</span><button type="button" data-sc="link" class="vl" data-views-link="step" onclick={() => openViews(at)}>{VIEWS_TEXT.viewResults}</button>
  {:else}
    <button type="button" data-sc="link" class="vl small" data-views-link="history" onclick={() => openViews(at)}>{VIEWS_TEXT.historyLink}</button>
  {/if}
{/if}

<style>
  /* the done line is an inline-flex row: its gap spaces the dot */
  .sep {
    color: var(--sc-muted);
  }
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
