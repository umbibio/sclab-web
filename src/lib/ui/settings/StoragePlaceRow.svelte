<!-- Settings › Storage's first row (HANDOFF "Storage in a folder on this computer"): "Keep new data in", Browser storage |
     A folder. A folder connected: "<folder> · 4 stored · 2.9 GB" (the name in mono), Change folder… and Stop using
     folder…. A browser without a folder picker: A folder is off and a muted line says why. A foreign sclab/ picked: its
     line. A move's strip under it. Not shown on hub or kernel setups. State: state/storagePlace.svelte.ts. -->
<script lang="ts">
  import { browserCopies } from '../../state/browserCopies.svelte';
  import { PLACE_TEXT as T, placeSize, storagePlace as sp } from '../../state/storagePlace.svelte';
  import PlaceStrip from '../datasets/PlaceStrip.svelte';
  import PlaceBand from '../datasets/PlaceBand.svelte';

  const folderCopies = $derived((browserCopies.data?.copies ?? []).filter((c) => c.place === 'folder'));
  const line = $derived(T.folderLine(folderCopies.length, placeSize(folderCopies.reduce((s, c) => s + c.bytes, 0))));
  // the folder's line says its own usage: only the browser's line under it
  const usage = $derived(browserCopies.data ? sp.usageLines(browserCopies.data.copies.filter((c) => c.place !== 'folder')) : null);
  const busy = $derived(!!sp.moving);

  function pick(place: 'browser' | 'folder') {
    if (busy || place === sp.active) return;
    if (place === 'browser') void sp.useBrowserPlace();
    else void sp.useFolderPlace();
  }
</script>

{#if sp.shown}
  <h4 id="set-place">{T.keepIn}</h4>
  <div class="place" role="group" aria-labelledby="set-place" data-storage-place>
    <div role="radiogroup" aria-labelledby="set-place" class="seg">
      <button type="button" data-sc="seg" role="radio" aria-checked={sp.active === 'browser'} class:on={sp.active === 'browser'} disabled={busy} data-place="browser" onclick={() => pick('browser')}>{T.browser}</button>
      <button
        type="button"
        data-sc="seg"
        role="radio"
        aria-checked={sp.active === 'folder'}
        class:on={sp.active === 'folder'}
        disabled={busy || !sp.supported}
        data-place="folder"
        onclick={() => pick('folder')}>{T.folder}</button
      >
    </div>
    {#if !sp.supported}
      <p class="muted" data-place-unsupported>{T.unsupported}</p>
    {:else if sp.saved}
      <div class="row">
        <span class="line"><span class="mono" data-place-name>{sp.name}</span>{#if sp.granted}<span class="sc-num">{' · '}{line}</span>{/if}</span>
        <span class="acts">
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={busy} onclick={() => void sp.choose()}>{T.changeFolder}</button>
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={busy} data-place-stop onclick={() => void sp.askStop()}>{T.stopFolder}</button>
        </span>
      </div>
      {#if usage?.length}
        <div class="usage" data-place-usage>
          {#each usage as u (u)}<span class="sc-num">{u}</span>{/each}
        </div>
      {/if}
    {/if}
    {#if sp.error}<p class="err" role="alert" data-place-error>{sp.error}</p>{/if}
    {#each sp.granted ? sp.unreadable : [] as u (u)}<p class="err" data-place-unreadable>{T.unreadable(u)}</p>{/each}
    <PlaceBand />
    <PlaceStrip />
  </div>
{/if}

<style>
  h4 {
    margin: var(--sc-s-2) 0 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .place {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .seg {
    display: inline-flex;
    align-self: flex-start;
    align-items: stretch;
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: 100%;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-left: 1px solid var(--sc-line-strong);
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    background: var(--sc-surface);
    color: var(--sc-ink);
  }
  .seg button:first-child {
    border-left: 0;
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
  }
  .seg button:disabled {
    cursor: not-allowed;
    color: var(--sc-muted);
  }
  .seg button.on:disabled {
    color: var(--sc-on-accent);
  }
  .muted {
    margin: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
  .row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2) var(--sc-s-3);
  }
  .line {
    flex: 1 1 240px;
    min-width: 0;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .acts {
    display: flex;
    gap: var(--sc-s-2);
  }
  .usage {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .err {
    margin: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
</style>
