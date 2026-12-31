<!-- Drop columns and embeddings confirm (LayoutB.dc.html dialog coldrop): "Drop 2 columns?", "Drop 1 embedding?" or
     "Drop 2 columns and 1 embedding?", each name with one muted line where it is used (an embedding other steps were
     built on: an amber line, which warns only), then "Recorded in History"; Cancel / Drop (the danger button). Escape,
     the close button or Cancel change nothing. State: state/columns.svelte.ts. -->
<script lang="ts">
  import { columns } from '../../state/columns.svelte';
  import Icon from '../Icon.svelte';

  const a = $derived(columns.ask);

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      columns.closeAsk();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if a}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-col-dlg-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-col-dlg-title">{columns.askTitle(a)}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => columns.closeAsk()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <ul class="names" aria-label={a.embeddings.length ? 'To drop' : 'Columns to drop'}>
        {#each a.names as name, i (name)}
          <li>
            <span class="col">{name}</span>
            {#if a.uses[i]?.length}<span class="use">{a.uses[i].join(' · ')}</span>{/if}
          </li>
        {/each}
        {#each a.embeddings as e (e.key)}
          <li>
            <span class="col">{e.name}</span>
            {#if e.builtOn}<span class="use amber">{e.builtOn}</span>{:else if e.uses.length}<span class="use">{e.uses.join(' · ')}</span>{/if}
          </li>
        {/each}
      </ul>
      <p class="note">Recorded in History</p>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => columns.closeAsk()}>Cancel</button>
        <button type="button" class="btn" data-sc="btn-danger" bind:this={primary} onclick={() => void columns.confirmDrop()}>Drop</button>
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
    width: 440px;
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
  .names {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
    list-style: none;
  }
  .names li {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .col {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .use {
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .use.amber {
    color: var(--sc-warn-ink);
  }
  .note {
    margin: 0;
    padding: var(--sc-s-3) var(--sc-s-4) 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
