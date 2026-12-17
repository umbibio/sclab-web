<!-- A view link waiting for its dataset (state/viewLinks.svelte.ts), at the top of the main area: "Link to a view of
     <name> · open it to apply" with Open… and Dismiss, or, while another dataset is open, "… · a different dataset is
     open" with Apply here (secondary), Open… and Dismiss. It goes once the link applies or is dismissed. A link that came
     with an example (`?demo=<id>`): "Open example" opens it in place of Open…; none while an example opens. -->
<script lang="ts">
  import { viewLinks } from '../../state/viewLinks.svelte';
  import { VIEW_LINK_TEXT as T } from '../../state/viewLink';
  import { examples } from '../../state/examples.svelte';
  import Icon from '../Icon.svelte';

  const b = $derived(viewLinks.banner);
  /** the example the link came with, when this deploy has it */
  const ex = $derived(examples.byId(viewLinks.demo));
</script>

{#if b}
  <div class="banner" role="status" data-link-banner={b.other ? 'other' : 'none'}>
    <Icon name="link" size={16} style="color:var(--sc-accent);flex:0 0 auto" />
    <span class="text">{b.text}</span>
    {#if b.other}
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-link-act="apply" disabled={!viewLinks.ready} onclick={() => viewLinks.applyHere()}>{T.applyHere}</button>
    {/if}
    {#if ex}
      <button type="button" class="btn btn-sm" data-sc="btn-primary" data-link-act="example" disabled={examples.busy} onclick={() => void examples.open(ex)}>{T.openExample}</button>
    {:else}
      <button type="button" class="btn btn-sm" data-sc="btn-primary" data-link-act="open" onclick={() => viewLinks.openDialog()}>{T.open}</button>
    {/if}
    <button type="button" class="btn btn-sm" data-sc="btn-ghost" data-link-act="dismiss" onclick={() => viewLinks.dismiss()}>{T.dismiss}</button>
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
  .text {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
