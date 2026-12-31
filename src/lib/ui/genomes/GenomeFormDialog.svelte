<!-- "Add genome…" at the end of the genome pickers (file tags, the Datasets page, Dataset info): the genome form as a
     dialog (docs/contracts/genomes.md §3). Cancel / Add; Add saves it (Mine) and hands its id to the picker. -->
<script lang="ts">
  import { GENOMES_TEXT as T } from '../../genomes';
  import { genomeForm, type GenomeDraft } from '../../state/genomes.svelte';
  import Icon from '../Icon.svelte';
  import GenomeFields from './GenomeFields.svelte';

  let { d }: { d: GenomeDraft } = $props();

  function keys(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      genomeForm.close();
    } else if (e.key === 'Enter' && !e.isComposing && e.target instanceof HTMLInputElement && e.target.name === 'genome-name') {
      if (genomeForm.submit()) e.preventDefault();
    }
  }
</script>

<svelte:window onkeydowncapture={keys} />

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-genome-form-title" tabindex="-1" data-genome-form-dialog>
    <div class="head">
      <h2 id="sc-genome-form-title">{T.ctxAddGenome}</h2>
      <button type="button" data-sc="btn-icon" class="icon" aria-label="Close" title="Close" onclick={() => genomeForm.close()}><Icon name="x" size={16} /></button>
    </div>
    <div class="body"><GenomeFields {d} /></div>
    <div class="foot">
      <button type="button" class="btn" data-sc="btn-secondary" onclick={() => genomeForm.close()}>{T.cancel}</button>
      <button type="button" class="btn" data-sc="btn-primary" disabled={genomeForm.busy || !d.valid} data-genome-form-add onclick={() => void genomeForm.add()}>{T.addBtn}</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 110;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sc-scrim, rgba(0, 0, 0, 0.3));
  }
  .dlg {
    width: min(480px, calc(100vw - 32px));
    max-height: calc(100vh - 64px);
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
  }
  h2 {
    margin: 0;
    font-size: var(--sc-fs-lg);
  }
  .icon {
    display: inline-flex;
    padding: 4px;
    border: 0;
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
  }
  .body {
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
  }
</style>
