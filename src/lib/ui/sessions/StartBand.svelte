<!-- `?session=` that can't resume (spec §6): a warning band at the top of the start page's main area, "Session not
     found · deleted, or made in another browser" or "Can't resume on a Jupyter kernel · use Python in this browser",
     with Dismiss. The address is already cleaned. -->
<script lang="ts">
  import { sessions } from '../../state/sessions.svelte';
  import { SESSION_TEXT as T } from '../../sessions';
  import Icon from '../Icon.svelte';
</script>

{#if sessions.band}
  <div class="band" role="status" data-session-band={sessions.band}>
    <Icon name="triangle-alert" size={16} />
    <span class="text">{sessions.band === 'kernel' ? T.onKernel : T.notFound}</span>
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => (sessions.band = null)}>{T.dismiss}</button>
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
  .text {
    flex: 1 1 200px;
    min-width: 0;
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
</style>
