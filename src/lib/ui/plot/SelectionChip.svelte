<!-- The selection chip above the plot (LayoutB.dc.html selChipWrap, v2: squarish, neutral): "No selection" with a
     muted lasso; or the count "5,902 cells (49.9%)", the summary ("lasso on UMAP", "total_counts 1,200–3,400",
     "2 shapes on UMAP"), the mode tag ("as code": one shape sclab can recompute, with the code icon; "as mask"
     otherwise) and × Clear selection. Locked look (surface-2, line-soft) while a Guided Pseudotime path is drawn. A
     click opens the Select tab. -->
<script lang="ts">
  import { fmtInt } from '../../state/clock.svelte';
  import { pseudotime } from '../../state/pseudotime.svelte';
  import { modeOf, selection, summaryOf } from '../../state/selection.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';

  const sel = $derived(selection.current);
  const locked = $derived(!!pseudotime.drawing);
  const count = $derived(sel ? `${fmtInt(sel.count)} cells (${((sel.count / sel.total) * 100).toFixed(1)}%)` : '');
  const summary = $derived(sel ? summaryOf(sel) : '');
  const mode = $derived(sel ? modeOf(sel) : null);
  const aria = $derived(sel ? `Selection: ${count}, ${summary}, as ${mode}` : 'No selection');
</script>

<div class="chip" class:on={!!sel} class:locked role="group" aria-label={aria}>
  <button type="button" class="body" title="Open the Select tab" onclick={() => ui.openTab('select')}>
    {#if sel}
      {#if mode === 'code'}<Icon name="code" size={16} style="color:var(--sc-ink-2)" />{/if}
      <strong class="count">{count}</strong>
      <span class="summary" title={summary}>{summary}</span>
      <span class="tag">as {mode}</span>
    {:else}
      <Icon name="lasso" size={16} style="color:var(--sc-muted)" />
      <span class="none">No selection</span>
    {/if}
  </button>
  {#if sel}
    <button type="button" data-sc="btn-icon" class="x" aria-label="Clear selection" title="Clear selection · Escape" onclick={() => selection.clear()}>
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
  .summary {
    min-width: 0;
    color: var(--sc-ink-2);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tag {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 20px;
    padding: 0 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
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
