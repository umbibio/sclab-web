<!-- Plot area (LayoutB.dc.html frame): no scatter in milestone 1a. Shows the data shape and the obs columns. -->
<script lang="ts">
  import { fmtInt } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';

  const sum = $derived(dataset.summary);
</script>

<div class="area">
  <div class="frame">
    {#if sum}
      <div class="shape">
        <strong>{fmtInt(sum.n_obs)} × {fmtInt(sum.n_vars)}</strong>
        <span class="cap">cells × genes</span>
      </div>
      <div class="obs">
        <div role="table" aria-label="Cell annotations">
          <div role="row" class="row head">
            <span role="columnheader">Cell annotation</span>
            <span role="columnheader">Kind</span>
          </div>
          {#each sum.obs as c (c.name)}
            <div role="row" class="row">
              <span role="cell" class="mono name">{c.name}</span>
              <span role="cell" class="kind">{c.kind}{c.n_categories !== undefined ? `, ${c.n_categories}` : ''}</span>
            </div>
          {/each}
        </div>
        {#if !sum.obs.length}<p class="cap">No cell annotations.</p>{/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .area {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-3) var(--sc-s-4) var(--sc-s-4);
  }
  .frame {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
    padding: var(--sc-s-4);
    overflow: auto;
    background: var(--sc-plot-bg);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-lg);
  }
  .shape {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  .shape strong {
    font-size: var(--sc-fs-xl);
    font-weight: var(--sc-fw-semibold);
    letter-spacing: var(--sc-tracking-tight);
  }
  .obs {
    max-width: 520px;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 160px;
    gap: var(--sc-s-2);
    padding: 6px 0;
    border-top: 1px solid var(--sc-line-soft);
  }
  .row.head {
    border-top: 0;
    border-bottom: 1px solid var(--sc-line);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .name {
    overflow-wrap: anywhere;
  }
  .kind {
    color: var(--sc-ink-2);
  }
</style>
