<!-- Cancel of an app job while a notebook's code runs in the kernel (state/lab.svelte.ts): "Cancel UMAP?" · "This also
     interrupts the notebook's running cell", Keep running / Cancel both. Escape or the close button keeps it running. -->
<script lang="ts">
  import { lab } from '../../state/lab.svelte';
  import { LAB } from '../../state/labStrings';
  import Icon from '../Icon.svelte';

  const ask = $derived(lab.ask);

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && ask) {
      e.preventDefault();
      e.stopPropagation();
      lab.keep();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if ask}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-labcancel-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-labcancel-title">{ask.title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => lab.keep()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="body">{LAB.cancelBody}</p>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => lab.keep()}>{LAB.keepRunning}</button>
        <button type="button" class="btn" data-sc="btn-danger" bind:this={primary} onclick={() => lab.cancelBoth()}>{LAB.cancelBoth}</button>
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
</style>
