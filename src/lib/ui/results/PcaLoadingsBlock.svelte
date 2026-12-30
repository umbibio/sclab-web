<!-- The selected component's loadings (docs/contracts/pca-tools.md): its variance, then + genes and − genes with a
     bar from the zero line. A gene click colors the cell plot by it (the click rule; Cmd/Ctrl: a Genes tab). -->
<script lang="ts">
  import { PCA_TEXT } from '../../pcs';
  import { enrichmentViews } from '../../state/enrichmentView.svelte';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { pcaViews } from '../../state/pcaView.svelte';
  import { pickEntity, type Origin } from './actions';

  let { from = 'inspector', compact = false }: { from?: Origin; compact?: boolean } = $props();

  const s = $derived(pcaViews.summary);
  const loads = $derived(pcaViews.loads);
  const most = $derived(Math.max(1e-12, ...[...(loads?.plus ?? []), ...(loads?.minus ?? [])].map(([, v]) => Math.abs(v))));
  const poles = $derived([
    { sign: '+', title: PCA_TEXT.plus, rows: loads?.plus ?? [] },
    { sign: '-', title: PCA_TEXT.minus, rows: loads?.minus ?? [] },
  ]);
</script>

<section aria-label={PCA_TEXT.loadings}>
  <div class="head">
    <h3 class="sc-num">{PCA_TEXT.head(pcaViews.pc, s?.ratio?.[pcaViews.pc - 1] ?? null)}</h3>
    {#if s?.loadings}
      <label class="top">
        {PCA_TEXT.top}
        <select class="field" data-sc="field" name="pca-top" value={String(pcaViews.top)} onchange={(e) => pcaViews.setTop(Number(e.currentTarget.value))}>
          {#each [10, 20, 50] as n (n)}<option value={String(n)}>{n}</option>{/each}
        </select>
      </label>
    {/if}
  </div>
  {#if s && !s.loadings}
    <p class="muted">{PCA_TEXT.noLoadings}</p>
  {:else if loads}
    <div class="poles" class:compact>
      {#each poles as pole (pole.sign)}
        <div class="pole">
          <div class="phead">
            <span>{pole.title}</span>
            <button type="button" class="link" data-sc="link" disabled={!pole.rows.length} onclick={() => void enrichmentViews.copyGenes(pole.rows.map(([g]) => g))}>{PCA_TEXT.copy}</button>
          </div>
          {#if !pole.rows.length}<p class="muted">{PCA_TEXT.noGenes}</p>{/if}
          {#each pole.rows as [gene, value] (gene)}
            <div class="gene">
              <button type="button" class="name" data-sc="link" title={geneLabels.withIdLine(gene, gene)} onclick={(e) => pickEntity('gene', gene, e.ctrlKey || e.metaKey, from)}>{geneLabels.short(gene)}</button>
              <span class="num sc-num">{value.toFixed(3).replace('-', '−')}</span>
              <span class="axis" aria-hidden="true">
                <span class="bar" class:neg={value < 0} style="width:{(Math.abs(value) / most) * 50}%"></span>
              </span>
            </div>
          {/each}
        </div>
      {/each}
    </div>
  {/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  h3 {
    flex: 1 1 auto;
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .top {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
  }
  .top select {
    width: var(--sc-w-col-md);
    height: var(--sc-h-sm);
  }
  .muted {
    margin: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .poles {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--sc-s-4);
  }
  .poles.compact {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--sc-s-3);
  }
  .phead {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-2);
    padding-bottom: var(--sc-s-half);
    border-bottom: 1px solid var(--sc-line-soft);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .gene {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 56px 72px;
    align-items: center;
    column-gap: var(--sc-s-2);
    min-height: 24px;
    font-size: var(--sc-fs-sm);
  }
  .name,
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-link);
    cursor: pointer;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: left;
  }
  .link:disabled {
    color: var(--sc-faint);
    cursor: default;
  }
  .num {
    text-align: right;
  }
  .axis {
    position: relative;
    align-self: stretch;
  }
  /* zero: over the bars, unbroken down the pole */
  .axis::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 1px;
    background: var(--sc-line-strong);
  }
  .bar {
    position: absolute;
    top: calc(50% - 3px);
    height: 6px;
    left: 50%;
    background: var(--sc-de-up);
  }
  .bar.neg {
    right: 50%;
    left: auto;
    background: var(--sc-de-down);
  }
</style>
