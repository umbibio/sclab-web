<!-- Restart kernel's confirm (state/kernelRestart): "Restart the kernel?"; with a dataset open, what happens to its data
     (Restart and replay / Restart only, or Save… / Restart anyway when it has no source to reopen); none open: Restart.
     Escape, the close button or Cancel restart nothing. -->
<script lang="ts">
  import { kernelRestart } from '../../state/kernelRestart.svelte';
  import Icon from '../Icon.svelte';

  const view = $derived(kernelRestart.view);

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && view) {
      e.preventDefault();
      e.stopPropagation();
      kernelRestart.cancel();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if view}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-restart-dlg-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-restart-dlg-title">{view.title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => kernelRestart.cancel()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      {#if view.body}<p class="body">{view.body}</p>{/if}
      <div class="foot">
        {#each view.buttons as b (b.label)}
          {#if b.style === 'primary'}
            <button type="button" class="btn" data-sc="btn-primary" bind:this={primary} onclick={b.run}>{b.label}</button>
          {:else}
            <button type="button" class="btn" data-sc={b.style === 'danger' ? 'btn-danger' : 'btn-secondary'} onclick={b.run}>{b.label}</button>
          {/if}
        {/each}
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
