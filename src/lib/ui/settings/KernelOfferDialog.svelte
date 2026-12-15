<!-- "Attach to a running kernel?" (design spec 2026-12-15): a tab without a kernel starting one while free sclab kernels
     run. The Free rows in compact form, Attach on each, and "Start new kernel". Escape or the close button start a new
     one. State: state/kernels.svelte.ts (the answer to backend/kernel/running.ts kernelOffer). -->
<script lang="ts">
  import { kernels } from '../../state/kernels.svelte';
  import { KERNELS_TEXT as T } from '../../state/kernelsText';
  import Icon from '../Icon.svelte';

  const rows = $derived(kernels.offer ? kernels.offerRows() : []);

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && kernels.offer) {
      e.preventDefault();
      e.stopPropagation();
      kernels.pick(null);
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if kernels.offer}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-kernel-offer-title" tabindex="-1" data-kernel-offer>
      <div class="head">
        <h2 id="sc-kernel-offer-title">{T.offerTitle}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => kernels.pick(null)}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="body muted">{T.offerCount(rows.length)}</p>
      <ul class="rows">
        {#each rows as r (r.id)}
          <li class="row" data-offer-row={r.id}>
            <span class="tag">{T.tag.free}</span>
            <div class="main">
              <span class="names">{r.names}</span>
              <span class="muted">{r.line}</span>
            </div>
            <button type="button" class="btn" data-sc="btn-secondary" onclick={() => kernels.pick(r.id)}>{T.attach}</button>
          </li>
        {/each}
      </ul>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => kernels.pick(null)}>{T.startNew}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 96px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 480px;
    max-width: calc(100% - 32px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    outline: none;
    color: var(--sc-ink);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .body {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
  .muted {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .rows {
    list-style: none;
    margin: var(--sc-s-3) var(--sc-s-4) 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
  }
  .row:last-child {
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .main {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .names {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tag {
    flex: 0 0 auto;
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    border: 1px solid var(--sc-line-strong);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    line-height: 20px;
  }
</style>
