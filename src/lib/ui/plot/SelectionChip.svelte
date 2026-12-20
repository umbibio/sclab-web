<!-- The selection chip above the plot (LayoutB.dc.html selChipWrap, v2: squarish, neutral): "No selection" with a
     muted lasso; or the count "5,902 cells (49.9%)", the summary ("lasso on UMAP", "total_counts 1,200–3,400",
     "2 shapes on UMAP"), an amber "Mask only" tag when History can only record a cell mask (as code, the default,
     shows nothing; user 2026-12-09) and × Clear selection. Locked look (surface-2, line-soft) while a Guided Pseudotime path is drawn. A
     click opens the Select tab. -->
<script lang="ts">
  import { withKeys } from '../../util/shortcuts';
  import { tick } from 'svelte';
  import { fmtCount } from '../../nb';
  import { pseudotime } from '../../state/pseudotime.svelte';
  import { maskReason, selection, summaryOf } from '../../state/selection.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';

  /** `compact`: the count only (the plot row folds the summary away when space is short); `fullW`: the width with the
   *  summary and the mask tag, measured while they are hidden (position absolute), for the plot row's folding; `countW`: the width with the count only. */
  let { compact = false, fullW = $bindable(0), countW = $bindable(0) }: { compact?: boolean; fullW?: number; countW?: number } = $props();
  let box = $state<HTMLDivElement>();
  let summaryEl = $state<HTMLElement>();
  let tagEl = $state<HTMLElement>();

  const sel = $derived(selection.current);
  const locked = $derived(!!pseudotime.drawing);
  const count = $derived(sel ? `${fmtCount(sel.count, 'cell')} (${((sel.count / sel.total) * 100).toFixed(1)}%)` : '');
  const summary = $derived(sel ? summaryOf(sel) : '');
  const why = $derived(sel ? maskReason(sel) : '');
  const maskTip = $derived(why ? `Recorded as a cell mask · ${why} · details in Select` : '');
  const aria = $derived(
    sel ? `Selection: ${count}, ${summary}${why ? ', not reproducible as code, recorded as a cell mask' : ''}` : 'No selection',
  );
  $effect(() => {
    void [sel, summary, why, compact];
    const el = box;
    if (!el) return;
    void tick().then(() => {
      // the summary's natural width (clipped or hidden, its scrollWidth is whole) and the tag's, each with its 8 px gap
      const sum = summaryEl ? summaryEl.scrollWidth - (compact ? 0 : summaryEl.offsetWidth) + (compact ? 8 : 0) : 0;
      const tag = compact && tagEl ? tagEl.offsetWidth + 8 : 0;
      fullW = Math.ceil(el.offsetWidth + sum + tag);
      countW = Math.ceil(compact ? el.offsetWidth : el.offsetWidth - (summaryEl ? summaryEl.offsetWidth + 8 : 0) - (tagEl ? tagEl.offsetWidth + 8 : 0));
    });
  });
</script>

<div class="chip" class:on={!!sel} class:locked class:compact bind:this={box} role="group" aria-label={aria}>
  <button type="button" class="body" title="Open the Select tab" onclick={() => ui.openTab('select')}>
    {#if sel}
      <strong class="count">{count}</strong>
      <span class="summary" bind:this={summaryEl} title={summary}>{summary}</span>
      {#if why}<span class="tag" bind:this={tagEl} title={maskTip}><Icon name="triangle-alert" size={14} />Mask only</span>{/if}
    {:else}
      <Icon name="lasso" size={16} style="color:var(--sc-muted)" />
      <span class="none">No selection</span>
    {/if}
  </button>
  {#if sel}
    <button type="button" data-sc="btn-icon" class="x" aria-label="Clear selection" title={withKeys('Clear selection', 'close')} onclick={() => selection.clear()}>
      <Icon name="x" size={14} />
    </button>
  {/if}
</div>

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 60%;
    box-sizing: border-box;
    height: var(--sc-h-md);
    border-radius: var(--sc-r-md);
    border: 1px solid var(--sc-line);
    background: var(--sc-surface);
  }
  .chip.on {
    border-color: var(--sc-field);
  }
  .chip.locked {
    border-color: var(--sc-line-soft);
    background: var(--sc-surface-2);
  }
  .body {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
    height: 100%;
    padding: 0 var(--sc-s-3) 0 var(--sc-s-2);
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
    white-space: nowrap;
    overflow: hidden;
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    font-family: inherit;
    cursor: pointer;
  }
  .body:hover {
    background: var(--sc-surface-2);
  }
  .on .body {
    padding-right: var(--sc-s-2);
  }
  .none {
    color: var(--sc-muted);
    font-weight: var(--sc-fw-medium);
  }
  .count {
    font-weight: var(--sc-fw-semibold);
    font-variant-numeric: tabular-nums;
  }
  .compact .summary,
  .compact .tag {
    position: absolute;
    visibility: hidden;
    pointer-events: none;
  }
  .summary {
    min-width: 0;
    color: var(--sc-ink-2);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tag {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 20px;
    padding: 0 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
  }
  .x {
    flex: 0 0 auto;
    box-sizing: border-box;
    width: 24px;
    height: 24px;
    margin-right: var(--sc-s-1);
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
