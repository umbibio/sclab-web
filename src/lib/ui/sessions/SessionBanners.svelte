<!-- The session's banners at the top of the main area (spec §5, §7; ViewLinkBanner's look and place, role="status"):
     steps since the last save, "3 steps since the last save · PCA, Neighbors, UMAP" (a muted line when sclab changed)
     with Replay and Discard; a second tab, "This session is open in another tab · view only here · as saved <when>"
     with Open a copy, then "The other tab closed" with Resume here and Open a copy. -->
<script lang="ts">
  import { sessions } from '../../state/sessions.svelte';
  import { SESSION_TEXT as T } from '../../sessions';
  import Icon from '../Icon.svelte';

  const o = $derived(sessions.offerView);
  const h = $derived(sessions.heldView);
</script>

{#if h}
  <div class="banner" role="status" data-session-held={h.closed ? 'closed' : 'open'}>
    <Icon name="eye" size={16} style="color:var(--sc-accent);flex:0 0 auto" />
    <span class="text">{h.text}</span>
    {#if h.closed}
      <button type="button" class="btn btn-sm" data-sc="btn-primary" data-session-act="resume-here" onclick={() => void sessions.resumeHere()}>{T.resumeHere}</button>
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-session-act="copy" onclick={() => void sessions.openCopy()}>{T.openCopy}</button>
    {:else}
      <button type="button" class="btn btn-sm" data-sc="btn-primary" data-session-act="copy" onclick={() => void sessions.openCopy()}>{T.openCopy}</button>
    {/if}
  </div>
{:else if o}
  <div class="banner" role="status" data-session-offer>
    <Icon name="history" size={16} style="color:var(--sc-accent);flex:0 0 auto" />
    <span class="lines">
      <span class="text">{o.text}</span>
      {#if o.sclab}<span class="sub sc-num">{o.sclab}</span>{/if}
    </span>
    <button type="button" class="btn btn-sm" data-sc="btn-primary" data-session-act="replay" disabled={!!o.block} title={o.block || undefined} onclick={() => void sessions.replay()}>{T.replay}</button>
    <button type="button" class="btn btn-sm" data-sc="btn-ghost" data-session-act="discard" onclick={() => sessions.discard()}>{T.discard}</button>
  </div>
{/if}

<style>
  .banner {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-4);
    background: var(--sc-accent-soft);
    border-bottom: 1px solid var(--sc-accent-line);
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
  }
  .lines {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .text {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
</style>
