<!-- Settings › Keyboard: the "Single-key shortcuts" switch (on by default; off, the plain letter keys do nothing, WCAG
     2.1.4: state/shortcuts.svelte.ts keyPrefs), then the keyboard shortcuts list inline (the "?" dialog's list,
     util/shortcuts.ts), then its footer line. No remapping. -->
<script lang="ts">
  import { keyPrefs } from '../../state/shortcuts.svelte';
  import { SHORTCUTS_TEXT as T } from '../../util/shortcuts';
  import ShortcutsList from '../common/ShortcutsList.svelte';
</script>

<section aria-labelledby="set-keyboard" data-settings-keyboard>
  <h3 id="set-keyboard">Keyboard</h3>
  <div class="row">
    <button type="button" role="switch" class="sw" class:on={keyPrefs.single} aria-checked={keyPrefs.single} data-single-keys onclick={() => keyPrefs.setSingle(!keyPrefs.single)}>
      <span class="track" aria-hidden="true"><span class="knob"></span></span>
      <span class="swl">{T.singleKeys}</span>
    </button>
  </div>
  <ShortcutsList />
  <p class="muted">{T.foot}</p>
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
  .muted {
    margin: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .row {
    display: flex;
    align-items: center;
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
    border-radius: var(--sc-r-xs);
    border: 1px solid var(--sc-field, var(--sc-line-strong));
    background: var(--sc-surface);
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 10px;
    height: 10px;
    border-radius: var(--sc-r-xs);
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
