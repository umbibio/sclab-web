<!-- Make categorical confirm (docs/contracts/make-categorical.md): a column of more than 200 distinct values asks first,
     "cluster has 1,204 distinct values · make it categorical anyway?", Cancel / Make categorical. Escape, the close
     button or Cancel change nothing. State: state/columns.svelte.ts. -->
<script lang="ts">
  import { MAKE_LABEL, makeAsk } from '../../state/columns';
  import { columns } from '../../state/columns.svelte';
  import Icon from '../Icon.svelte';

  const a = $derived(columns.makeAsk);

  let primary = $state<HTMLButtonElement | null>(null);
  $effect(() => primary?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      columns.closeMakeAsk();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if a}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-make-dlg-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-make-dlg-title">{MAKE_LABEL}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => columns.closeMakeAsk()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="ask">{makeAsk(a.column, a.n)}</p>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => columns.closeMakeAsk()}>Cancel</button>
        <button type="button" class="btn" data-sc="btn-primary" bind:this={primary} onclick={() => void columns.confirmMake()}>{MAKE_LABEL}</button>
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
  .ask {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
