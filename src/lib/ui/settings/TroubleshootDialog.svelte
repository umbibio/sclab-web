<!-- Settings › Troubleshoot over the start page and Startup details, where Settings isn't reachable (no dataset open):
     the same section in a dialog. Below the toasts (z-index), so Clear engine cache's shows. -->
<script lang="ts">
  import { troubleshoot } from '../../state/troubleshoot.svelte';
  import { TROUBLE_TEXT as T } from '../../troubleshoot';
  import Icon from '../Icon.svelte';
  import TroubleshootSection from './TroubleshootSection.svelte';

  let close = $state<HTMLButtonElement | null>(null);
  $effect(() => close?.focus());

  function winKey(e: KeyboardEvent) {
    // its confirm takes Escape first
    if (e.key === 'Escape' && !troubleshoot.confirm) {
      e.preventDefault();
      troubleshoot.panel = false;
    }
  }
</script>

<svelte:window onkeydown={winKey} />

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-troublepanel-title" tabindex="-1">
    <div class="dhead">
      <h2 id="sc-troublepanel-title">{T.title}</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" bind:this={close} onclick={() => (troubleshoot.panel = false)}>
        <Icon name="x" size={16} />
      </button>
    </div>
    <div class="dbody">
      <TroubleshootSection heading={false} />
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 96px;
    box-sizing: border-box;
    background: var(--sc-scrim);
  }
  .dlg {
    width: 440px;
    max-width: calc(100% - 32px);
    max-height: calc(100vh - 128px);
    overflow: auto;
    scrollbar-gutter: stable;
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
  }
  .dbody {
    padding: var(--sc-s-4);
  }
</style>
