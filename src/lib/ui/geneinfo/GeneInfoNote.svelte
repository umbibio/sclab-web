<!-- The quiet gene info note (docs/contracts/gene-info.md §3; state/geneOffer.svelte.ts), not a toast: genes are ids
     and no column gives names. Data › Genes and the top of the Genes tab: muted "Genes are IDs without names", the link
     "Add gene info…", an × "Don't show for this dataset". The gene search dropdown's footer (`footer`):
     "Showing IDs · Add gene info…". -->
<script lang="ts">
  import { GENE_OFFER_TEXT as T } from '../../geneCatalog';
  import { geneOffer } from '../../state/geneOffer.svelte';
  import Icon from '../Icon.svelte';

  let { footer = false, onopen }: { footer?: boolean; onopen?: () => void } = $props();

  function add() {
    onopen?.();
    geneOffer.open();
  }
</script>

{#if geneOffer.show}
  {#if footer}
    <div class="gin foot" data-gene-note="footer">
      <span>{`${T.footer} · `}</span><button type="button" data-sc="link" class="lnk" onpointerdown={(e) => e.preventDefault()} onclick={add}>{T.add}</button>
    </div>
  {:else}
    <div class="gin" data-gene-note role="note">
      <span class="txt">{T.note}</span>
      <button type="button" data-sc="link" class="lnk" onclick={add}>{T.add}</button>
      <button type="button" data-sc="btn-icon" class="x" aria-label={T.hide} title={T.hide} onclick={() => geneOffer.hide()}><Icon name="x" size={12} /></button>
    </div>
  {/if}
{/if}

<style>
  .gin {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-1) var(--sc-s-4);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .gin:not(.foot) {
    border-bottom: 1px solid var(--sc-line-soft);
  }
  /* inline text (a flex item would drop the space after "·") */
  .foot {
    display: block;
    padding: 6px var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .txt {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lnk {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: var(--sc-accent-ink);
    cursor: pointer;
  }
  .x {
    display: inline-flex;
    margin-left: auto;
    padding: 2px;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
  }
</style>
