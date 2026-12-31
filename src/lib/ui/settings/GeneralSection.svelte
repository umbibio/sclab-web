<!-- Settings › General (docs/contracts/feedback-2026-12-17-ui.md 1b): the first-visit hints' switch "Show tips" (off is
     the cards' "Hide all tips") and "Reset tips" (every dismissed tip shows again; toast "Tips reset"). Then "Install app",
     only while the browser offers an install (state/install.svelte.ts). -->
<script lang="ts">
  import { install, INSTALL_TEXT } from '../../state/install.svelte';
  // the row goes once "Install…" is used: keyboard focus moves to "Reset tips", not <body>
  let resetBtn = $state<HTMLButtonElement>();
  import { TIP_TEXT, tips } from '../../state/tips.svelte';
</script>

<section aria-labelledby="set-general">
  <h3 id="set-general">{TIP_TEXT.general}</h3>
  <div class="row">
    <button type="button" role="switch" class="sw" class:on={!tips.off} aria-checked={!tips.off} onclick={() => tips.setShow(tips.off)}>
      <span class="track" aria-hidden="true"><span class="knob"></span></span>
      <span class="swl">{TIP_TEXT.show}</span>
    </button>
  </div>
  <div class="row">
    <button type="button" class="btn" data-sc="btn-secondary" bind:this={resetBtn} onclick={() => tips.reset()}>{TIP_TEXT.reset}</button>
  </div>
  {#if install.offered}
    <div class="row install" data-install>
      <div class="lines">
        <span class="name">{INSTALL_TEXT.label}</span>
        <span class="desc" id="set-install-help">{INSTALL_TEXT.help}</span>
      </div>
      <button type="button" class="btn" data-sc="btn-secondary" aria-describedby="set-install-help" onclick={(e) => { const kb = e.detail === 0; install.prompt(); if (kb) resetBtn?.focus(); }}>{INSTALL_TEXT.button}</button>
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
  .row {
    display: flex;
    align-items: center;
  }
  /* stacked at the left edge like the tips rows (Mockups); 16 px more space above: not part of the tips pair */
  .install {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-4);
  }
  .lines {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
  }
  .name {
    font-weight: var(--sc-fw-medium);
  }
  .desc {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
  .sw {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--sc-ink);
    cursor: pointer;
  }
  .swl {
    font-weight: var(--sc-fw-medium);
  }
  .track {
    position: relative;
    display: block;
    flex: 0 0 auto;
    width: 26px;
    height: 16px;
    box-sizing: border-box;
    border-radius: 3px;
    border: 1px solid var(--sc-field, var(--sc-line-strong));
    background: var(--sc-surface);
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    background: var(--sc-field, var(--sc-line-strong));
  }
  .sw.on .track {
    border-color: var(--sc-ink);
    background: var(--sc-ink);
  }
  .sw.on .knob {
    left: 12px;
    background: var(--sc-surface);
  }
</style>
