<!-- Keep / Drop confirm (LayoutB.dc.html dialogs sxkeep / sxdrop): "Keep 2,340 cells?" · "Removes 9,494 cells ·
     recorded in History" (Cancel / Keep), or "Drop 2,340 cells?" · "Removes them · recorded in History" (Cancel /
     Drop, the danger button). Counts from sclab's dry run. Escape, the close button or Cancel change nothing. -->
<script lang="ts">
  import { selectRun } from '../../state/selectRun.svelte';
  import Icon from '../Icon.svelte';

  const a = $derived(selectRun.ask);
  const text = $derived(a ? selectRun.askText(a) : null);

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      selectRun.closeAsk();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if a && text}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-sx-dlg-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-sx-dlg-title" title={text.title}>{text.title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => selectRun.closeAsk()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="body">{text.line}</p>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => selectRun.closeAsk()}>Cancel</button>
        {#if a.kind === 'keep'}
          <button type="button" class="btn" data-sc="btn-primary" bind:this={primary} onclick={() => void selectRun.confirm()}>Keep</button>
        {:else}
          <button type="button" class="btn" data-sc="btn-danger" bind:this={primary} onclick={() => void selectRun.confirm()}>Drop</button>
        {/if}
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
  .body {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
    color: var(--sc-ink);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
