<!-- The connected folder's band (HANDOFF "Later visits"): "<folder> needs your permission again" or "Access to <folder>
     was denied" with Allow access (requestPermission in that click); "<folder> isn't found · moved or deleted" with
     Choose folder… and Use browser storage. On the Datasets page, the Start page's stored list and Settings › Storage.
     State: state/storagePlace.svelte.ts. -->
<script lang="ts">
  import { storagePlace as sp } from '../../state/storagePlace.svelte';
  import Icon from '../Icon.svelte';

  const band = $derived(sp.band);
</script>

{#if band}
  <div class="band" role="status" data-place-band>
    <Icon name="triangle-alert" size={16} />
    <span class="text">{band.text}</span>
    <span class="acts">
      {#each band.actions as a, i (a.label)}
        <button type="button" class="btn btn-sm" data-sc={i === 0 ? 'btn-primary' : 'btn-secondary'} onclick={(e) => (e.stopPropagation(), a.run())}>{a.label}</button>
      {/each}
    </span>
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
  .acts {
    display: flex;
    gap: var(--sc-s-2);
  }
</style>
