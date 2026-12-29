<!-- New gene set / Edit gene set (layouts/genomes-library-mock.md, "Gene set dialog"; 520 px, 760 with Find genes open):
     Name, Kind QC | Enrichment, Component, Find genes (FindGenes.svelte), Genes with its muted count (one ID or name per line; "X*" matches names by prefix), the amber
     line of genes not in the component's gene table (sclab's parse_gene_list and match, as the list changes), or why the
     table couldn't be read; Delete
     (edit only), Cancel, Save / Add (no name, no gene found or a check pending: disabled). State: SetDraft in
     state/genomesPage.svelte.ts. -->
<script lang="ts">
  import { REF_TEXT as T } from '../../references';
  import { findSection } from '../../state/geneFind.svelte';
  import { genomesPage as pg, type SetDraft } from '../../state/genomesPage.svelte';
  import Icon from '../Icon.svelte';
  import FindGenes from './FindGenes.svelte';

  let { d }: { d: SetDraft } = $props();
  const ck = $derived(d.check);
</script>

<div class="scrim">
  <div class="dlg" class:wide={findSection.open && pg.componentOpts.length > 0} role="dialog" aria-modal="true" aria-labelledby="gn-gs-title" data-gene-set-dialog>
    <div class="dhead">
      <h2 id="gn-gs-title">{d.mode === 'edit' ? T.editSetTitle : T.newSetTitle}</h2>
      <button type="button" class="icon-btn" data-sc="btn-icon" aria-label={T.close} title={T.close} onclick={() => (pg.gs = null)}><Icon name="x" size={16} /></button>
    </div>
    <div class="dbody">
      <label class="lab"><span>{T.name}</span>
        <input class="field" data-sc="field" type="text" name="gene-set-name" spellcheck="false" autocomplete="off" value={d.name} oninput={(e) => (d.name = e.currentTarget.value)} />
      </label>
      <div class="lab"><span id="gn-gs-kind">{T.kind}</span>
        <div class="seg" role="radiogroup" aria-labelledby="gn-gs-kind">
          {#each ['qc', 'enrichment'] as const as k (k)}
            <button type="button" role="radio" data-sc="seg" aria-checked={d.kind === k} data-gs-kind={k} onclick={() => (d.kind = k)}>{T.tabs[k]}</button>
          {/each}
        </div>
      </div>
      <label class="lab"><span>{T.component}</span>
        <select class="field" data-sc="field" name="gene-set-component" value={d.component} onchange={(e) => d.setComponent(e.currentTarget.value)}>
          {#each pg.componentOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
        </select>
      </label>
      {#if pg.componentOpts.length}<FindGenes {d} />{/if}
      <label class="lab"><span class="row"><span>{T.genesLabel}</span><span class="mut" data-gs-count>{T.genes(ck.n)}</span></span>
        <textarea class="field mono area" data-sc="field" name="gene-set-genes" rows="8" spellcheck="false" value={d.text} oninput={(e) => d.setText(e.currentTarget.value)}></textarea>
        <span class="mut">{T.genesHint}</span>
      </label>
      {#if d.tableError}<p class="warn" role="status" data-gs-table-error>{d.tableError}</p>{/if}
      {#if ck.missing.length}<p class="warn" role="status" data-gs-warn>{T.notIn(ck.missing)}</p>{/if}
    </div>
    <div class="dfoot">
      {#if d.mode === 'edit'}<button type="button" class="btn danger" data-sc="btn-ghost" data-gs-delete onclick={() => pg.deleteSet()}>{T.delete}</button><span class="grow"></span>{/if}
      <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (pg.gs = null)}>{T.cancel}</button>
      <button type="button" class="btn" data-sc="btn-primary" disabled={!d.ok} data-gs-save onclick={() => void pg.saveSet()}>{d.mode === 'edit' ? T.save : T.add}</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 72px;
    box-sizing: border-box;
    background: var(--sc-scrim);
  }
  .dlg {
    width: 520px;
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 112px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .dlg.wide {
    width: 760px;
    max-width: calc(100vw - 48px);
  }
  .dhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .dbody {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .dfoot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  .lab {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
  }
  .mut {
    color: var(--sc-muted);
    font-weight: var(--sc-fw-regular);
    font-size: var(--sc-fs-sm);
  }
  .grow {
    flex: 1 1 auto;
  }
  p {
    margin: 0;
  }
  .row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-2);
  }
  .seg {
    display: flex;
    width: 240px;
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    flex: 1 1 0;
    height: var(--sc-h-sm);
    border: 0;
    background: var(--sc-surface);
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    cursor: pointer;
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button[aria-checked='true'] {
    background: var(--sc-ink);
    color: var(--sc-on-primary);
  }
  .area {
    height: auto;
    min-height: 160px;
    padding: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    resize: vertical;
  }
  .warn {
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
    overflow-wrap: anywhere;
  }
  .danger {
    color: var(--sc-danger);
  }
  @media (max-width: 599px) {
    .scrim {
      padding-top: 0;
    }
    .dlg,
    .dlg.wide {
      width: 100%;
      max-width: 100%;
      height: 100%;
      max-height: 100%;
      border: 0;
      border-radius: 0;
    }
  }
</style>
