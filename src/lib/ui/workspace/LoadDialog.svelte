<!-- Load into memory (LayoutB.dc.html dialog "load"): a Zarr opened in view only asks before it is read whole, when View
     only is turned off or a step is picked or run. Title only ("Load into memory · 1.8 GB · about 15 s"), Cancel /
     Load. Escape, the close button or Cancel keep it view only. -->
<script lang="ts">
  import { fmtSize } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { steps } from '../../state/steps.svelte';
  import { aboutTime } from '../../timings';
  import Icon from '../Icon.svelte';

  const lz = $derived(dataset.lazy);
  const title = $derived(lz ? `Load into memory · ${fmtSize(lz.bytes)} · ${aboutTime(lz.seconds)}` : 'Load into memory');

  let load: HTMLButtonElement;
  $effect(() => load?.focus());

  // capture phase on window: runs before the floating inspector's Escape, and stops it there
  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      steps.closeLoadAsk();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-load-title" tabindex="-1">
    <div class="head">
      <h2 id="sc-load-title" title={title}>{title}</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => steps.closeLoadAsk()}>
        <Icon name="x" size={16} />
      </button>
    </div>
    <div class="foot">
      <button type="button" class="btn" data-sc="btn-secondary" onclick={() => steps.closeLoadAsk()}>Cancel</button>
      <button type="button" class="btn" data-sc="btn-primary" bind:this={load} onclick={() => steps.confirmLoad()}>Load</button>
    </div>
  </div>
</div>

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
    width: 420px;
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
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
