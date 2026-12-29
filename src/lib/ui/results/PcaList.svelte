<!-- The PCA view's components (docs/contracts/pca-tools.md): in the subset (checkbox), "PC 1", its variance (bar and
     percent), the first genes of each pole and the strongest obs column. A row click selects it for the detail. -->
<script lang="ts">
  import { PCA_TEXT, percent, topColumn } from '../../pcs';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { pcaViews } from '../../state/pcaView.svelte';

  let { compact = false }: { compact?: boolean } = $props();

  const s = $derived(pcaViews.summary);
  const ticked = $derived(new Set(pcaViews.parsed.pcs));
  const most = $derived(Math.max(1e-12, ...(s?.ratio ?? []).map((v) => v ?? 0)));
  const rows = $derived(
    Array.from({ length: s?.n ?? 0 }, (_, i) => {
      const top = s!.top?.[i];
      return {
        pc: i + 1,
        ratio: s!.ratio?.[i] ?? null,
        plus: top?.plus.map((g) => geneLabels.short(g)).join(', ') ?? '',
        minus: top?.minus.map((g) => geneLabels.short(g)).join(', ') ?? '',
        column: topColumn(s!.columns, i),
      };
    }),
  );
</script>

<div class="list" class:compact>
  <div class="cap">{PCA_TEXT.components(s?.n ?? 0)}</div>
  {#if !compact}
    <div class="grid head" aria-hidden="true">
      <span></span><span>{PCA_TEXT.pc}</span><span>{PCA_TEXT.variance}</span><span>{PCA_TEXT.topGenes}</span><span>{PCA_TEXT.topColumn}</span>
    </div>
  {/if}
  <div role="list">
    {#each rows as r (r.pc)}
      <!-- the PC's button is the keyboard's way in; the row is a larger target for the pointer -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
      <div class="grid row" class:on={r.pc === pcaViews.pc} role="listitem" data-pc={r.pc} onclick={() => pcaViews.select(r.pc)}>
        <input
          type="checkbox"
          name="pc-{r.pc}"
          data-sc="check"
          aria-label="{PCA_TEXT.subset} · PC {r.pc}"
          checked={ticked.has(r.pc)}
          onclick={(e) => e.stopPropagation()}
          onchange={() => pcaViews.toggle(r.pc)}
        />
        <button type="button" class="pc sc-num" data-sc="link" aria-pressed={r.pc === pcaViews.pc}>PC {r.pc}</button>
        <span class="var">
          {#if r.ratio !== null}
            <span class="track" aria-hidden="true"><span class="fill" style="width:{(r.ratio / most) * 100}%"></span></span>
            <span class="pct sc-num">{percent(r.ratio)}</span>
          {/if}
        </span>
        <span class="genes" title={[r.plus, r.minus].filter(Boolean).join(' · ')}>
          {r.plus}{#if r.minus}<span class="minus">{r.plus ? ' · ' : ''}{r.minus}</span>{/if}
        </span>
        <span class="col" title={r.column}>{r.column}</span>
      </div>
    {/each}
  </div>
</div>

<style>
  .list {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .cap {
    padding: var(--sc-s-1) 0;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .grid {
    display: grid;
    grid-template-columns: 16px 40px 72px minmax(0, 1fr) minmax(0, 1fr);
    align-items: center;
    column-gap: var(--sc-s-2);
    padding: 0 var(--sc-s-1);
    font-size: var(--sc-fs-sm);
  }
  .compact .grid {
    grid-template-columns: 16px 40px minmax(0, 1fr);
    padding-block: var(--sc-s-half);
  }
  .compact .genes,
  .compact .col {
    grid-column: 2 / -1;
  }
  .head {
    color: var(--sc-muted);
    padding-bottom: var(--sc-s-half);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .row {
    min-height: var(--sc-h-row);
    border-bottom: 1px solid var(--sc-line-soft);
    cursor: pointer;
  }
  .row.on {
    background: var(--sc-row-selected);
  }
  .pc {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-weight: var(--sc-fw-medium);
    text-align: left;
    color: var(--sc-ink);
    cursor: pointer;
  }
  .var {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .track {
    flex: 1 1 auto;
    height: 6px;
    background: var(--sc-surface-sunk);
    border-radius: var(--sc-r-xs);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--sc-accent-9);
  }
  .pct {
    flex: 0 0 auto;
  }
  .genes,
  .col {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .minus {
    color: var(--sc-muted);
  }
</style>
