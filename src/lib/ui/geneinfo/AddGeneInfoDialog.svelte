<!-- Add gene info (docs/contracts/gene-info.md §3; state/geneOffer.svelte.ts): hosted matches ranked by overlap
     ("ToxoDB 68 · ME49", muted "8,322 genes · 97% match · 1.2 MB · CC BY 4.0", "Use": download with progress, sha256
     checked, saved to Files, Attach gene info opens with it picked); none or no catalog: muted "No hosted gene info
     matches these IDs". Then "Use my own table…" (Attach gene info) and "From a GFF/GTF…" (Make gene table). Opening
     it (a click) reads the catalog; nothing is downloaded until "Use". -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { GENE_OFFER_TEXT as T, rowLine, rowTitle } from '../../geneCatalog';
  import { geneInfoUi } from '../../state/geneInfo.svelte';
  import { geneOffer } from '../../state/geneOffer.svelte';
  import Icon from '../Icon.svelte';

  onMount(() => void geneOffer.load());

  function esc(e: KeyboardEvent) {
    if (e.key === 'Escape' && !geneOffer.using) {
      e.preventDefault();
      e.stopPropagation();
      geneInfoUi.closeAdd();
    }
  }
</script>

<svelte:window onkeydowncapture={esc} />

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-agi-title" tabindex="-1" data-add-gene-info>
    <div class="head">
      <h2 id="sc-agi-title">{T.title}</h2>
      <button type="button" data-sc="btn-icon" class="icon" aria-label={T.close} title={T.close} disabled={!!geneOffer.using} onclick={() => geneInfoUi.closeAdd()}><Icon name="x" size={16} /></button>
    </div>
    {#if geneOffer.status !== 'ready'}
      <div class="muted" role="status">{T.loading}</div>
    {:else if geneOffer.rows.length}
      <ul class="rows" aria-label={T.title}>
        {#each geneOffer.rows as m (m.entry.id)}
          <li class="row" data-hosted={m.entry.id}>
            <div class="txt">
              <span class="name">{rowTitle(m.entry)}</span>
              <span class="muted">{geneOffer.using === m.entry.id && geneOffer.progress ? geneOffer.progress : rowLine(m)}</span>
            </div>
            <button type="button" class="btn" data-sc="btn-secondary" disabled={!!geneOffer.using} onclick={() => void geneOffer.use(m.entry)}>{T.use}</button>
          </li>
        {/each}
      </ul>
    {:else}
      <div class="muted" data-no-match>{T.none}</div>
    {/if}
    {#if geneOffer.error}<div class="err" role="alert">{geneOffer.error}</div>{/if}
    <div class="other">
      <button type="button" data-sc="link" class="lnk" disabled={!!geneOffer.using} onclick={() => geneInfoUi.openAttach()}>{T.own}</button>
      <button type="button" data-sc="link" class="lnk" disabled={!!geneOffer.using} onclick={() => geneInfoUi.openMake(null)}>{T.make}</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sc-scrim, rgba(0, 0, 0, 0.3));
  }
  .dlg {
    width: min(440px, calc(100vw - 32px));
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4);
    border-radius: var(--sc-r-xl);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-2);
  }
  h2 {
    margin: 0;
    font-size: var(--sc-fs-lg);
  }
  .rows {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
  .txt {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .name {
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .muted {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .err {
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
  .other {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-1);
    padding-top: var(--sc-s-2);
    border-top: 1px solid var(--sc-line-soft);
  }
  .lnk {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-accent-ink);
    cursor: pointer;
  }
  .lnk:disabled {
    color: var(--sc-muted);
    cursor: default;
  }
</style>
