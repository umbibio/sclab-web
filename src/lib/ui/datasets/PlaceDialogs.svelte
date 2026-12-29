<!-- The folder's two dialogs (HANDOFF "First time", "Stop using folder"): "Move browser storage to <folder>?" (Not now ·
     Copy · Move) and "Stop using <folder>?" (its option "Move its data to this browser first", off when it doesn't fit,
     with the reason; Cancel · Stop using). State: state/storagePlace.svelte.ts. -->
<script lang="ts">

  import { PLACE_TEXT as T, placeSize, storagePlace as sp } from '../../state/storagePlace.svelte';
  import Icon from '../Icon.svelte';

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function key(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !(sp.moveAsk || sp.stopAsk)) return;
    e.preventDefault();
    e.stopPropagation();
    if (sp.moveAsk) sp.answerMove('not-now');
    else sp.stopAsk = null;
  }
</script>

<svelte:window onkeydowncapture={key} />

{#if sp.moveAsk}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-place-move" tabindex="-1" data-place-move>
      <div class="dhead">
        <h2 id="sc-place-move">{T.moveTitle(sp.name)}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => sp.answerMove('not-now')}><Icon name="x" size={16} /></button>
      </div>
      <p class="dbody sc-num">{T.moveBody(sp.moveAsk.n, placeSize(sp.moveAsk.bytes))}</p>
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => sp.answerMove('not-now')}>{T.notNow}</button>
        <button type="button" class="btn" data-sc="btn-secondary" data-place-copy disabled={!!sp.moveOff} title={sp.moveOff || undefined} onclick={() => sp.answerMove('copy')}>{T.copy}</button>
        <button type="button" class="btn" data-sc="btn-primary" data-place-move bind:this={primary} disabled={!!sp.moveOff} title={sp.moveOff || undefined} onclick={() => sp.answerMove('move')}>{T.move}</button>
      </div>
    </div>
  </div>
{:else if sp.stopAsk}
  {@const ask = sp.stopAsk}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-place-stop" tabindex="-1" data-place-stop-dialog>
      <div class="dhead">
        <h2 id="sc-place-stop">{T.stopTitle(sp.name)}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => (sp.stopAsk = null)}><Icon name="x" size={16} /></button>
      </div>
      <p class="dbody">{T.stopBody}</p>
      <label class="opt" class:off={!!(ask.block || sp.moveOff)}>
        <input type="checkbox" name="place-move-first" checked={ask.moveFirst && !sp.moveOff} disabled={!!(ask.block || sp.moveOff)} onchange={(e) => (sp.stopAsk = { ...ask, moveFirst: e.currentTarget.checked })} />
        <span>{T.moveFirst}</span>
      </label>
      {#if ask.block || sp.moveOff}<p class="why sc-num">{ask.block || sp.moveOff}</p>{/if}
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (sp.stopAsk = null)}>{T.cancel}</button>
        <button type="button" class="btn" data-sc="btn-primary" bind:this={primary} onclick={() => void sp.confirmStop()}>{T.stopUsing}</button>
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
    padding-top: calc(var(--sc-s-12) * 2);
    box-sizing: border-box;
    background: var(--sc-scrim);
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
  .dhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .dhead h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    overflow-wrap: anywhere;
  }
  .dbody {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
  }
  .opt {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4) 0;
  }
  .opt.off {
    color: var(--sc-muted);
  }
  .why {
    margin: 0;
    padding: var(--sc-s-1) var(--sc-s-4) 0 calc(var(--sc-s-4) + var(--sc-s-6));
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .dfoot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
