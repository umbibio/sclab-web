<!-- The asks of Unload and Remove (docs/contracts/dataset-switcher.md; the words and variants: datasets.askView):
     "Unload pbmc-12k?" · "unsaved changes are lost" (Cancel / Save… / Unload), one without a source ("it has no source
     file, so it leaves the list · save it first to keep it"), several ("Unload 3 datasets?" · the clauses that apply);
     "Remove pbmc-12k?" · "its History and restore points go too · the file itself isn't touched" (Cancel / Remove; with
     unsaved changes " · unsaved changes are lost" and Save…), several; a Not loaded dataset whose source is gone ("Can't
     load pbmc-12k" · "the original file isn't available": Remove, Open…); "Delete the browser copy of pbmc?" (Cancel /
     Delete); "This file differs from the original" · "use it anyway?" (Cancel / Use it). Escape, the close button or Cancel change
     nothing. -->
<script lang="ts">
  import { datasets, DS_ACT_TEXT as T } from '../../state/datasets.svelte';
  import { BACKING_TEXT } from '../../storage/backing';
  import { BROWSER_TEXT } from '../../storage/copies';
  import Icon from '../Icon.svelte';

  const view = $derived(datasets.askView);

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      datasets.closeDialog();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if view}
  <div class="scrim">
    <div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="sc-ds-dlg-title" aria-describedby="sc-ds-dlg-line" tabindex="-1" data-ds-ask={view.kind}>
      <div class="head">
        <h2 id="sc-ds-dlg-title" title={view.title}>{view.title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => datasets.closeDialog()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="body" id="sc-ds-dlg-line">{view.line}</p>
      {#if view.note}<p class="note">{view.note}</p>{/if}
      <div class="foot">
        {#if view.kind === 'differs'}
          <button type="button" class="btn" data-sc="btn-secondary" bind:this={primary} onclick={() => datasets.closeDialog()}>{T.cancel}</button>
          <button type="button" class="btn" data-sc="btn-primary" onclick={() => datasets.useDiffering()}>{BACKING_TEXT.useIt}</button>
        {:else if view.kind === 'delete-copy'}
          <button type="button" class="btn" data-sc="btn-secondary" bind:this={primary} onclick={() => datasets.closeDialog()}>{T.cancel}</button>
          <button type="button" class="btn" data-sc="btn-danger" onclick={() => void datasets.deleteStored()}>{BROWSER_TEXT.delete}</button>
        {:else if view.kind === 'gone'}
          <button type="button" class="btn" data-sc="btn-secondary" onclick={() => datasets.closeDialog()}>{T.cancel}</button>
          <button type="button" class="btn" data-sc="btn-danger" onclick={() => void datasets.doRemove()}>{T.remove}</button>
          <button type="button" class="btn" data-sc="btn-primary" bind:this={primary} onclick={() => datasets.goneOpen()}>{T.open}</button>
        {:else}
          <button type="button" class="btn" data-sc="btn-secondary" bind:this={primary} onclick={() => datasets.closeDialog()}>{T.cancel}</button>
          {#if view.save}
            {@const id = view.save}
            <button type="button" class="btn" data-sc="btn-secondary" onclick={() => void datasets.saveFromAsk(id)}>{T.save}</button>
          {/if}
          {#if view.kind === 'unload'}
            <button type="button" class="btn" data-sc="btn-danger" onclick={() => void datasets.doUnload()}>{T.unload}</button>
          {:else}
            <button type="button" class="btn" data-sc="btn-danger" onclick={() => void datasets.doRemove()}>{T.remove}</button>
          {/if}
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
    width: 440px;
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
  .note {
    margin: 0;
    padding: var(--sc-s-1) var(--sc-s-4) 0;
    color: var(--sc-muted);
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
