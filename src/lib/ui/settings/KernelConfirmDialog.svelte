<!-- Running kernels' confirms (state/kernels.svelte.ts): "Attach to this kernel?", "Take over this kernel?" (also Take it
     back), "Shut down this kernel?" (Export… with one unsaved dataset of this tab's kernel; Shut down in danger with
     unsaved work). Escape, the close button or Cancel do nothing. -->
<script lang="ts">
  import { kernels } from '../../state/kernels.svelte';
  import { KERNELS_TEXT as T } from '../../state/kernelsText';
  import Icon from '../Icon.svelte';

  const c = $derived(kernels.confirm);

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && c) {
      e.preventDefault();
      e.stopPropagation();
      kernels.cancel();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if c}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-kernel-dlg-title" tabindex="-1" data-kernel-confirm={c.kind}>
      <div class="head">
        <h2 id="sc-kernel-dlg-title">{c.title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => kernels.cancel()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="body">{c.line}</p>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => kernels.cancel()}>{T.cancel}</button>
        {#if c.exportId}<button type="button" class="btn" data-sc="btn-secondary" onclick={() => kernels.exportFirst()}>{T.export}</button>{/if}
        <button type="button" class="btn" data-sc={c.danger ? 'btn-danger' : 'btn-primary'} bind:this={primary} onclick={() => kernels.go()}>{c.go}</button>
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
