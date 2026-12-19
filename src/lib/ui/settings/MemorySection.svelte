<!-- Settings › Memory (docs/contracts/packages-memory.md §2): a bar "2.1 of 4.0 GB" labelled "Browser memory" or "Kernel
     memory" (a muted "· estimate" when not measured), amber over 80 % with "Close to the limit · free memory below".
     Rows: the open dataset, the other datasets held (Close: the switcher's Unload with its unsaved ask), restore points
     (Keep latest only, asked first in the row), caches (Clear, at once), Other (the remainder, muted). Unknown sizes "—"
     ("Size unknown"). Read on open and every 10 s while the page is visible (state/memoryPage.svelte.ts). -->
<script lang="ts">
  import { MEM_REFRESH_MS, MEM_TEXT, nearLimit, sizeText, usageShare, usageText } from '../../memory';
  import { memoryPage as mp } from '../../state/memoryPage.svelte';

  const r = $derived(mp.report);
  const used = $derived(r?.used ?? null);
  const limit = $derived(r?.limit ?? null);
  const pct = $derived(Math.round(usageShare(used, limit) * 100));
  const warn = $derived(nearLimit(used, limit));
  const rows = $derived(mp.rows);

  // read on open, then every 10 s while the page is visible (a hidden tab skips; showing it again reads at once)
  $effect(() => {
    void mp.refresh();
    const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const timer = setInterval(() => {
      if (visible()) void mp.refresh();
    }, MEM_REFRESH_MS);
    const onVis = () => {
      if (visible()) void mp.refresh();
    };
    document.addEventListener?.('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener?.('visibilitychange', onVis);
      mp.cancel();
    };
  });

  let keepBtn = $state<HTMLButtonElement | null>(null);
  $effect(() => keepBtn?.focus());
</script>

<section aria-labelledby="set-memory">
  <h3 id="set-memory">Memory</h3>

  <div class="usage" class:warn>
    <div class="usage-head">
      <span class="label">{mp.label}{#if r?.estimate}{' '}<span class="muted">{MEM_TEXT.estimate}</span>{/if}</span>
      <span class="figure">{r ? usageText(used, limit) : '—'}</span>
    </div>
    <span class="track" role="meter" aria-label={mp.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <span class="bar" style="width:{pct}%"></span>
    </span>
    {#if warn}<p class="near">{MEM_TEXT.close}</p>{/if}
  </div>

  {#if !r && mp.error}
    <p class="muted">{mp.error}</p>
  {:else if !r}
    <p class="muted">Loading…</p>
  {:else}
    <div role="table" aria-label="Memory" class="table">
      <div role="rowgroup">
        {#each rows as row (row.key)}
          <div role="row" class="row" class:muted={row.muted}>
            <span role="cell" class="name">{row.name}</span>
            <span role="cell" class="size" title={row.bytes == null ? MEM_TEXT.unknownTip : undefined}>{sizeText(row.bytes)}</span>
            <span role="cell" class="act">
              {#if row.action === 'close' && row.id}
                {@const block = mp.closeBlock(row.id)}
                <button
                  type="button"
                  class="btn btn-sm"
                  data-sc="btn-secondary"
                  aria-label="{MEM_TEXT.closeBtn} {row.name}"
                  disabled={!!block || mp.busy}
                  title={block || undefined}
                  onclick={() => mp.close(row.id!)}>{MEM_TEXT.closeBtn}</button
                >
              {:else if row.action === 'keep-latest'}
                <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={mp.busy || mp.asking} onclick={() => mp.ask()}>{MEM_TEXT.keepLatest}</button>
              {:else if row.action === 'clear'}
                <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-label="{MEM_TEXT.clear} caches" disabled={mp.busy} onclick={() => void mp.clearCaches()}
                  >{MEM_TEXT.clear}</button
                >
              {/if}
            </span>
          </div>
          {#if row.action === 'keep-latest' && mp.asking}
            <div role="row" class="ask">
              <span role="cell" class="ask-line">{mp.confirmText}</span>
              <span role="cell" class="ask-btns">
                <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => mp.cancel()}>Cancel</button>
                <button type="button" class="btn btn-sm" data-sc="btn-danger" bind:this={keepBtn} onclick={() => void mp.keepLatest()}>{MEM_TEXT.keepLatest}</button>
              </span>
            </div>
          {/if}
        {/each}
      </div>
    </div>
  {/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  p {
    margin: 0;
    line-height: var(--sc-lh-body);
  }
  .muted {
    color: var(--sc-muted);
  }
  .usage {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    max-width: 560px;
  }
  .usage-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-3);
  }
  .label {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .figure {
    font-variant-numeric: tabular-nums;
    color: var(--sc-ink);
  }
  .track {
    display: block;
    height: 8px;
    border-radius: 4px;
    background: var(--sc-run-track);
    overflow: hidden;
  }
  .bar {
    display: block;
    height: 100%;
    background: var(--sc-ok);
  }
  .warn .bar {
    background: var(--sc-warn);
  }
  .warn .figure {
    color: var(--sc-warn-ink);
  }
  .near {
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
  }
  .table {
    display: flex;
    flex-direction: column;
    max-width: 560px;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-lg);
    overflow: hidden;
  }
  .row,
  .ask {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 88px 136px;
    column-gap: var(--sc-s-3);
    align-items: center;
    min-height: 44px;
    padding: var(--sc-s-1) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .row:first-child {
    border-top: 0;
  }
  .name {
    min-width: 0;
    overflow-wrap: anywhere;
    color: var(--sc-ink);
  }
  .row.muted .name,
  .row.muted .size {
    color: var(--sc-muted);
  }
  .size {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--sc-ink-2);
    white-space: nowrap;
  }
  .act {
    display: flex;
    justify-content: flex-end;
  }
  .ask {
    grid-template-columns: minmax(0, 1fr) auto;
    background: var(--sc-surface-2);
    border-top: 0;
    padding-bottom: var(--sc-s-2);
  }
  .ask-line {
    min-width: 0;
    color: var(--sc-ink);
  }
  .ask-btns {
    display: flex;
    gap: var(--sc-s-2);
  }
</style>
