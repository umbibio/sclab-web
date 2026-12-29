<!-- The peak time range Periodic genes' table is filtered to, with its ×: over Profile and over Peak times. -->
<script lang="ts">
  import { results } from '../../state/results.svelte';
  import { fmtTimeRange } from '../../timeGenes';
  import Icon from '../Icon.svelte';

  let { resultKey, range, units }: { resultKey: string; range: [number, number]; units: string | null } = $props();
</script>

<span class="chip" data-peak-chip>
  <span class="chiplabel sc-num">{fmtTimeRange(range[0], range[1], units)}</span>
  <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear time range" title="Clear" onclick={() => results.setPeak(resultKey, null)}>
    <Icon name="x" size={14} />
  </button>
</span>

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-1) 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
  }
  .chiplabel {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .chipx {
    flex: 0 0 auto;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
