<!-- The switcher's asks (LayoutB.dc.html dsDlg): load a not-loaded dataset from its source ("Load into memory · 0.5 GB ·
     about 15 s", Cancel / Load), clear a Modified copy from browser storage (Cancel / Export… / Clear), remove a dataset
     a merge came from (Cancel / Remove), unload a Modified dataset from a kernel's memory ("Unload Bladder?", Cancel /
     Export… / Unload), remove a Modified dataset live in a kernel ("Remove Bladder?", Cancel / Export… / Remove), close a modified dataset (Cancel / Discard changes / Keep in browser, or Export…
     without browser storage; CLOSE_TEXT has the words). Escape, the close button or Cancel change nothing. -->
<script lang="ts">
  import { fmtInt } from '../../state/clock.svelte';
  import { CLOSE_TEXT, datasets, LIVE_TEXT } from '../../state/datasets.svelte';
  import { s3save } from '../../state/s3save.svelte';
  import { gb } from '../../sizing';
  import { aboutTime } from '../../timings';
  import Icon from '../Icon.svelte';

  const dlg = $derived(datasets.dialog);
  const d = $derived(dlg ? datasets.rec(dlg.id) : undefined);

  const view = $derived.by(() => {
    if (!dlg || !d) return null;
    if (dlg.kind === 'load') {
      const [n, g] = datasets.shapeOf(d);
      return { title: `Load into memory · ${gb(d.bytes)} · ${aboutTime(datasets.loadSeconds(d))}`, line: `${d.name} · ${fmtInt(n)} × ${fmtInt(g)}`, notes: [] as string[], width: 420, muted: true };
    }
    if (dlg.kind === 'close') {
      const none = datasets.noStore ? CLOSE_TEXT.noKernelStorage : CLOSE_TEXT.noStorage;
      const notes = [...(dlg.storage ? [] : [none]), ...(d.source ? [] : [CLOSE_TEXT.noSource])];
      return { title: CLOSE_TEXT.title(d.name), line: CLOSE_TEXT.line, notes, width: 440, muted: false };
    }
    if (dlg.kind === 'unload')
      return {
        title: datasets.noStore ? LIVE_TEXT.unloadTitle(d.name) : `Clear ${d.name} from browser storage?`,
        line: LIVE_TEXT.changesLost,
        width: 440,
        muted: false,
        notes: [] as string[],
      };
    if (dlg.kind === 'removeLive') return { title: LIVE_TEXT.removeTitle(d.name), line: LIVE_TEXT.changesLost, width: 440, muted: false, notes: [] as string[] };
    const kids = datasets.kids(d.id).map((k) => `“${k.name}”`);
    return { title: `Remove ${d.name}`, line: `${kids.join(', ')} ${kids.length > 1 ? 'use' : 'uses'} this dataset · its history can't replay without it`, width: 480, muted: false, notes: [] as string[] };
  });

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      datasets.closeDialog();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if dlg && d && view}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-ds-dlg-title" tabindex="-1" style="width:{view.width}px">
      <div class="head">
        <h2 id="sc-ds-dlg-title" title={view.title}>{view.title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => datasets.closeDialog()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="body" class:muted={view.muted}>{view.line}</p>
      {#each view.notes as note (note)}<p class="note">{note}</p>{/each}
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => datasets.closeDialog()}>{CLOSE_TEXT.cancel}</button>
        {#if dlg.kind === 'close'}
          <button type="button" class="btn" data-sc="btn-danger" onclick={() => void datasets.discard(d.id)}>{CLOSE_TEXT.discard}</button>
          {#if dlg.storage}
            <button type="button" class="btn" data-sc="btn-primary" bind:this={primary} onclick={() => void datasets.keepClosed(d.id)}>{CLOSE_TEXT.keep}</button>
          {:else}
            <button
              type="button"
              class="btn"
              data-sc="btn-primary"
              bind:this={primary}
              onclick={() => {
                datasets.closeDialog();
                s3save.open(d.id);
              }}>{CLOSE_TEXT.export}</button
            >
          {/if}
        {:else if dlg.kind === 'load'}
          <button type="button" class="btn" data-sc="btn-primary" bind:this={primary} onclick={() => datasets.confirmLoad()}>Load</button>
        {:else if dlg.kind === 'removeLive'}
          <button type="button" class="btn" data-sc="btn-secondary" onclick={() => void datasets.exportThenClose(d.id)}>{CLOSE_TEXT.export}</button>
          <button type="button" class="btn" data-sc="btn-danger" bind:this={primary} onclick={() => void datasets.doRemove(d.id)}>{LIVE_TEXT.remove}</button>
        {:else if dlg.kind === 'unload'}
          <button type="button" class="btn" data-sc="btn-secondary" onclick={() => void datasets.exportThenClose(d.id)}>Export…</button>
          <button type="button" class="btn" data-sc="btn-danger" bind:this={primary} onclick={() => void datasets.doUnload(d.id)}>{datasets.noStore ? LIVE_TEXT.unload : 'Clear'}</button>
        {:else}
          <button type="button" class="btn" data-sc="btn-primary" bind:this={primary} onclick={() => void datasets.doRemove(d.id)}>Remove</button>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 96px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    max-width: calc(100% - 32px);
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
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
    color: var(--sc-ink);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .note {
    margin: 0;
    padding: var(--sc-s-1) var(--sc-s-4) 0;
    color: var(--sc-muted);
    overflow-wrap: anywhere;
  }
  .body.muted {
    color: var(--sc-ink-2);
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
