<!-- Settings › Keyboard: the keyboard shortcuts list inline (the "?" dialog's list, util/shortcuts.ts), then its footer
     line. No remapping. -->
<script lang="ts">
  import { SHORTCUTS_TEXT as T } from '../../util/shortcuts';
  import ShortcutsList from '../common/ShortcutsList.svelte';
</script>

<section aria-labelledby="set-keyboard" data-settings-keyboard>
  <h3 id="set-keyboard">Keyboard</h3>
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
</style>
