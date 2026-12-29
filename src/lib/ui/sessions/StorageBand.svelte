<!-- The storage hint as a band (spec §9 Where): at the top of Recent sessions, or of Stored datasets when there is no
     sessions card. PlaceBand's look; full: the danger tokens and role="alert". "Browser storage low · 9.1 GB used ·
     1.8 GB left · delete old sessions or copies", then Manage storage (Datasets › Sessions by Size). No Dismiss: it goes
     when the numbers do. -->
<script lang="ts">
  import { sessions } from '../../state/sessions.svelte';
  import { SESSION_TEXT as T } from '../../sessions';
  import Icon from '../Icon.svelte';

  const h = $derived(sessions.hint);
</script>

{#if h}
  <div class="band" class:full={h.level === 'full'} role={h.level === 'full' ? 'alert' : 'status'} data-storage-band={h.level}>
    <Icon name="triangle-alert" size={16} />
    <span class="text sc-num">{sessions.hintText}</span>
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={(e) => (e.stopPropagation(), sessions.manage())}>{T.manage}</button>
  </div>
{/if}

<style>
  .band {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2) var(--sc-s-3);
    box-sizing: border-box;
    padding: var(--sc-s-2) var(--sc-s-3);
    border: 1px solid var(--sc-warn-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
  }
  .band.full {
    border-color: var(--sc-danger-line);
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
  }
  .text {
    flex: 1 1 200px;
    min-width: 0;
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
</style>
