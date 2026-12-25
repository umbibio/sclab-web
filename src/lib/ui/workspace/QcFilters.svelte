<!-- QC's gene set Filters (enrichment-mock.md "QC (after Gene sets)"): "Filters" with its muted count; a card per gene
     set column (the sets' own come by themselves, the genomes' and extra sequences' through "+ Add filter"): the label,
     the muted column, the "gene set" tag and ×; a violin of the column from 0 to its axis end with the cut shaded above
     the value; "≤ [field] %" (empty: No limit) and the muted "41 cells over", or the amber "Use a number from 0 to 100".
     None yet: "No gene set columns yet · run Gene sets". Run sends the values as step.run's `qc_filters`. -->
<script lang="ts">
  import { axisEnd, qcValue, violinPath, QC_TEXT as T } from '../../geneSetSteps';
  import { GS_STEP, qcFilters } from '../../state/geneSetSteps.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { steps } from '../../state/steps.svelte';
  import Icon from '../Icon.svelte';
  import { GS_TEXT } from '../../geneSetSteps';

  let { key, locked }: { key: string; locked: boolean } = $props();

  const cards = $derived(qcFilters.cards(key));
  const addable = $derived(qcFilters.addable(key));
  const gsKey = $derived(steps.items.find((i) => i.step.name === GS_STEP)?.key ?? null);
  $effect(() => {
    void cards.length;
    void dataset.summary;
    qcFilters.fetch(key, true);
  });
  let menu = $state<HTMLDivElement | null>(null);
  function onWinKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && qcFilters.addOpen) {
      e.stopPropagation();
      qcFilters.addOpen = false;
    }
  }
  function onWinClick(e: MouseEvent) {
    if (qcFilters.addOpen && menu && !menu.contains(e.target as Node)) qcFilters.addOpen = false;
  }
</script>

<svelte:window onkeydown={onWinKey} onclick={onWinClick} />

<div class="fld" role="group" aria-labelledby="p-{key}-filters">
  <div class="lrow"><span class="lbl" id="p-{key}-filters">{T.filters}</span>{#if cards.length}<span class="lmeta sc-num">{T.count(cards.length)}</span>{/if}</div>
  <div class="col">
    {#each cards as c (c.col)}
      {@const st = qcFilters.stats[c.col]}
      {@const raw = qcFilters.value(key, c.col)}
      {@const v = qcValue(raw)}
      {@const top = st?.top ?? 100}
      {@const x = v.value != null ? Math.round(Math.min(1, v.value / top) * 3000) / 10 : 300}
      <div class="card" role="group" aria-label={c.label}>
        <div class="head">
          <span class="name">{c.label}</span>
          <span class="mono clip" title={c.col}>{c.col}</span>
          <span class="grow"></span>
          <span class="tag">{GS_TEXT.tag}</span>
          <button type="button" class="x" data-sc="btn-icon" aria-label={T.remove(c.label)} title="Remove" disabled={locked} onclick={() => qcFilters.remove(key, c.col)}><Icon name="x" size={14} /></button>
        </div>
        <svg viewBox="0 0 300 36" width="100%" height="36" preserveAspectRatio="none" role="img" aria-label={T.axis(c.label, String(top))} class="violin">
          <path d={violinPath(st?.bins ?? [])} class="vfill" />
          {#if v.value != null}
            <rect x={x} y="0" width={Math.round((300 - x) * 10) / 10} height="36" class="cut" />
            <path d="M{x} 0 V36" class="cutline" />
          {/if}
        </svg>
        <span class="axis sc-num"><span>0</span><span>{axisEnd(top)}</span></span>
        <div class="frow">
          <span aria-hidden="true">≤</span>
          <input
            class="field"
            class:bad={!v.ok}
            data-sc="field"
            type="text"
            inputmode="decimal"
            name="qc-filter-{c.col}"
            aria-label={T.atMost(c.label)}
            aria-invalid={!v.ok}
            placeholder={T.noLimit}
            value={raw}
            disabled={locked}
            oninput={(e) => qcFilters.set(key, c.col, e.currentTarget.value)}
          />
          <span aria-hidden="true">%</span>
          <span class="count sc-num" class:warn={!v.ok}>{!v.has ? '' : v.ok ? (st?.over != null ? T.over(st.over) : '') : T.bad}</span>
        </div>
      </div>
    {/each}
    {#if !cards.length}
      <p class="none">
        {T.none}
        <button type="button" class="lnk" data-sc="link" disabled={!gsKey} onclick={() => gsKey && steps.pick(gsKey)}>{T.noneLink}</button>
      </p>
    {/if}
    <div class="addwrap" bind:this={menu}>
      <button
        type="button"
        class="btn btn-sm"
        data-sc="btn-secondary"
        aria-haspopup="menu"
        aria-expanded={qcFilters.addOpen}
        disabled={!addable.length || locked}
        onclick={() => (qcFilters.addOpen = !qcFilters.addOpen)}>{T.add}</button
      >
      {#if qcFilters.addOpen && addable.length}
        <div class="menu" role="menu" aria-label="Add filter">
          <span class="mhead" role="presentation">{T.addHead}</span>
          {#each addable as a (a.col)}
            <button type="button" class="mitem" role="menuitem" data-sc="row" onclick={() => qcFilters.add(key, a.col)}>
              <span class="mlabel">{a.label}</span><span class="mono clip" title={a.col}>{a.col}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .fld {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .lrow {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  .lbl {
    flex: 1 1 auto;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
  .lmeta {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
    padding: var(--sc-s-2);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    min-width: 0;
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1-5);
    min-width: 0;
  }
  .name {
    flex: 0 0 auto;
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .clip {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .grow {
    flex: 1 1 auto;
  }
  .tag {
    flex: 0 0 auto;
    padding: 0 var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
  }
  .x {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--sc-s-6);
    height: var(--sc-s-6);
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .violin {
    display: block;
    width: 100%;
    height: 36px;
  }
  .vfill {
    fill: var(--sc-accent-soft);
    stroke: var(--sc-accent);
    stroke-width: 1;
  }
  .cut {
    fill: var(--sc-warn-soft);
    opacity: 0.7;
  }
  .cutline {
    stroke: var(--sc-warn);
    stroke-width: 1.5;
    stroke-dasharray: 3 2;
    fill: none;
  }
  .axis {
    display: flex;
    justify-content: space-between;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .frow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1-5);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-md);
  }
  .frow .field {
    flex: 0 0 auto;
    width: var(--sc-w-col-md);
    height: var(--sc-h-sm);
  }
  .frow .field.bad {
    border-color: var(--sc-warn);
  }
  .count {
    flex: 1 1 auto;
    min-width: 0;
    text-align: right;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .count.warn {
    color: var(--sc-warn-ink);
  }
  .none {
    margin: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .lnk {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
  }
  .addwrap {
    position: relative;
    align-self: flex-start;
  }
  .menu {
    position: absolute;
    left: 0;
    top: calc(100% + var(--sc-s-1));
    z-index: 20;
    display: flex;
    flex-direction: column;
    min-width: 240px;
    max-width: 320px;
    padding: var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .mhead {
    padding: var(--sc-s-1) var(--sc-s-2);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .mitem {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-3);
    min-height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-md);
    text-align: left;
    cursor: pointer;
    min-width: 0;
  }
  .mlabel {
    flex: 0 0 auto;
  }
</style>
