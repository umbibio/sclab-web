<!-- The dataset view (a row of the Datasets page; docs/contracts/datasets-page.md): the banner when no data is stored
     ("No data stored · info and history are kept" + the way back), ← Datasets, the name as a field, the status tags,
     the row's action (hidden while the banner shows it, and on Summary of a dataset not open), ⋯ (Download .h5ad,
     Duplicate, Unload, Remove from list…), then the tabs Summary (default) · Info · Samples · History · Storage.
     State: state/datasetsPage.svelte.ts. -->
<script lang="ts">
  import { DSP_TEXT as T, statusTags, whenText } from '../../storage/records';
  import { datasetsPage as dp, TABS, type MenuItem } from '../../state/datasetsPage.svelte';
  import { browserCopies } from '../../state/browserCopies.svelte';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { fmtInt } from '../../state/clock.svelte';
  import Icon from '../Icon.svelte';
  import SummaryTab from './SummaryTab.svelte';
  import InfoTab from './InfoTab.svelte';

  const row = $derived(dp.shown!);
  const act = $derived(dp.action(row));
  const banner = $derived(dp.noData(row));
  const headAct = $derived(!banner && !(dp.tab === 'summary' && row.status !== 'open'));
  const store = $derived(dp.storage);
  let nameEl = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (dp.tab !== 'summary' && row.current) void dsInfo.ensure();
  });

  async function commitName(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    if (!(await dp.setName(row, el.value))) el.value = row.name;
  }
</script>

{#snippet menuList(items: (MenuItem | 'sep')[], label: string)}
  <div class="menu" role="menu" aria-label={label}>
    {#each items as m, i (i)}
      {#if m === 'sep'}
        <span role="separator" class="msep"></span>
      {:else}
        <button type="button" role="menuitem" class="mitem" class:danger={m.danger} onclick={() => dp.run(m)}>{m.label}</button>
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet statusTagsOf()}
  <span class="tagrow">
    {#if row.raw}<span class="raw" title={T.rawTip}>{T.raw}</span>{/if}
    {#each statusTags(row.status, row.unsaved) as t (t.label)}
      <span class="tag tag-{t.kind}">
        {#if t.kind === 'unsaved'}<span class="dot" aria-hidden="true"></span>{/if}
        {#if t.kind === 'warn'}<Icon name="triangle-alert" size={14} />{/if}
        {t.label}
      </span>
    {/each}
  </span>
{/snippet}

<div class="page" data-dataset-page={row.id}>
  {#if banner}
    <div class="banner" class:amber={row.status !== 'record'} role="status" data-dsv-banner>
      <Icon name={row.status === 'record' ? 'info' : 'triangle-alert'} size={16} />
      <span class="grow">{T.banner}</span>
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={act.run}>{act.label}</button>
    </div>
  {/if}
  <header class="head">
    <button type="button" class="link" data-sc="link" data-dsv-back onclick={() => dp.back()}>{T.back}</button>
    <div class="title-row">
      <input bind:this={nameEl} class="field name" data-sc="field" type="text" name="dataset-name" aria-label={T.name} spellcheck="false" autocomplete="off" value={row.name} onchange={commitName} title={row.name} />
      {@render statusTagsOf()}
      <span class="grow"></span>
      {#if headAct}<button type="button" class="btn btn-sm" data-sc="btn-primary" data-dsv-act onclick={act.run}>{act.label}</button>{/if}
      <span class="rel" data-dsp-menu>
        <button type="button" class="more" data-sc="btn-icon" aria-label={T.dsActions} title={T.dsActions} aria-haspopup="menu" aria-expanded={dp.menu === 'ds'} onclick={() => dp.toggleMenu('ds')}>
          <Icon name="ellipsis" size={16} />
        </button>
        {#if dp.menu === 'ds'}{@render menuList(dp.menuItems(row), T.dsActions)}{/if}
      </span>
    </div>
  </header>
  <div class="tabs" role="tablist" aria-label="Dataset">
    {#each TABS as t (t.id)}
      <button type="button" role="tab" class="tab" class:on={dp.tab === t.id} aria-selected={dp.tab === t.id} data-dsv-tab={t.id} onclick={() => dp.show(row.id, t.id)}>{t.label}</button>
    {/each}
  </div>
  <div class="body" role="tabpanel" aria-label={TABS.find((t) => t.id === dp.tab)?.label} data-dsv-panel={dp.tab}>
    {#if dp.tab === 'summary'}
      <SummaryTab {row} />
    {:else if dp.tab === 'info'}
      <InfoTab {row} />
    {:else if dp.tab === 'samples'}
      {@const s = dp.samples(row)}
      <div class="form">
        {#if s && s.col && s.rows.length}
          <div class="grid samples" role="table" aria-label={T.tabSamples}>
            <div class="gr ghead" role="row">
              <span role="columnheader" class="mono">{T.sampleId}</span><span role="columnheader">{T.strain}</span><span role="columnheader" class="num">{T.cellsCol}</span>
            </div>
            {#each s.rows as r (r.id)}
              <div class="gr" role="row">
                <span role="cell" class="mono ell" title={r.id}>{r.id}</span>
                <span role="cell" class="ell" class:muted={!r.strain}>{r.strain || '—'}</span>
                <span role="cell" class="num">{fmtInt(r.cells)}</span>
              </div>
            {/each}
          </div>
          <p class="foot-note">{T.samplesFoot(s.rows.length, s.rows.reduce((n, r) => n + r.cells, 0), s.col)}</p>
        {:else}
          <p class="foot-note">{T.noSampleCol}</p>
        {/if}
      </div>
    {:else if dp.tab === 'history'}
      {@const h = dp.history(row)}
      <div class="form">
        {#if row.status !== 'open'}<p class="foot-note">{T.replayNote}</p>{/if}
        <ul class="hist" role="list" aria-label={T.tabHistory}>
          {#each h as e, i (i)}
            <li class="hrow"><span class="htime">{whenText(e.time)}</span><span class="hstep">{e.label}</span><span class="hdet" title={e.details}>{e.details}</span></li>
          {/each}
        </ul>
      </div>
    {:else}
      {@const rows = dp.storageRows(row)}
      {@const canDownload = row.status === 'open' || row.status === 'stored'}
      {@const canDelete = !!row.e.copy && !row.e.copyLost}
      <div class="form">
        <section class="sec" aria-labelledby="dsv-this">
          <h2 id="dsv-this">{T.thisDataset}</h2>
          {#each rows as r (r.label)}
            <div class="irow">
              <span class="lab">{r.label}</span>
              <span class="val">
                <span class:amber={r.warn && !r.note}>{r.value}</span>
                {#if r.note}
                  {#if r.locate}
                    <button type="button" class="link amber" data-sc="link" onclick={() => void dp.locate(row)}>{r.note}</button>
                  {:else}<span class="note" class:amber={r.warn}>{r.note}</span>{/if}
                {/if}
              </span>
            </div>
          {/each}
          <div class="btns">
            {#if canDownload || canDelete}
              {#if canDownload}<button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => void dp.download(row)}>{T.download}</button>{/if}
              {#if canDelete}<button type="button" class="btn btn-sm danger-text" data-sc="btn-secondary" data-dsv-delete-copy onclick={() => dp.askDeleteCopy(row)}>{T.deleteCopy}</button>{/if}
            {:else}<span class="muted">{T.nothingStored}</span>{/if}
          </div>
        </section>
        <section class="sec" aria-labelledby="dsv-browser">
          <h2 id="dsv-browser">{T.thisBrowser}</h2>
          <div class="irow">
            <span class="lab">{T.allDatasets}</span>
            <span class="val">
              <span>{store.text}</span>
              {#if browserCopies.data?.persisted === false}
                <span class="note amber">{T.mayClear}</span><button type="button" class="link" data-sc="link" onclick={() => void dp.keep()}>{T.keep}</button>
              {:else}<span class="note">{T.keptBy}</span>{/if}
            </span>
          </div>
        </section>
      </div>
    {/if}
  </div>
</div>

<style>
  .page {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
    font-variant-numeric: tabular-nums;
  }
  .banner {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    box-sizing: border-box;
    min-height: 44px;
    padding: var(--sc-s-2) var(--sc-s-5);
    border-bottom: 1px solid var(--sc-line-soft);
    background: var(--sc-surface-2);
    color: var(--sc-ink-2);
  }
  .banner.amber {
    border-bottom-color: var(--sc-warn-line);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
  }
  .grow {
    flex: 1 1 auto;
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-half);
    padding: var(--sc-s-3) var(--sc-s-5);
  }
  .title-row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    align-self: stretch;
  }
  .name {
    width: 360px;
    max-width: 100%;
    height: 36px;
    margin-left: calc(-1 * var(--sc-s-2));
    border-color: transparent;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    text-overflow: ellipsis;
  }
  .name:hover,
  .name:focus {
    border-color: var(--sc-line-strong);
  }
  .tagrow {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-1-5);
  }
  .raw {
    display: inline-flex;
    align-items: center;
    height: 18px;
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .tag {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .tag-open {
    height: 20px;
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-full);
    background: var(--sc-accent-soft);
    color: var(--sc-accent-ink);
    font-weight: var(--sc-fw-medium);
  }
  .tag-unsaved {
    color: var(--sc-ink-2);
  }
  .dot {
    width: 6px;
    height: 6px;
    border-radius: var(--sc-r-full);
    background: var(--sc-warn);
  }
  .tag-stored {
    height: 20px;
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-full);
    color: var(--sc-muted);
  }
  .tag-muted {
    color: var(--sc-muted);
  }
  .tag-warn {
    color: var(--sc-warn-ink);
  }
  .rel {
    position: relative;
  }
  .more {
    width: var(--sc-h-sm);
    height: var(--sc-h-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .more:hover {
    background: var(--sc-surface-2);
    color: var(--sc-ink);
  }
  .menu {
    position: absolute;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    z-index: 20;
    min-width: 180px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1) 0;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .mitem {
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .mitem:hover {
    background: var(--sc-surface-2);
  }
  .mitem.danger {
    color: var(--sc-danger-ink);
  }
  .msep {
    display: block;
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .tabs {
    flex: 0 0 auto;
    display: flex;
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-5);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .tab {
    height: 36px;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    font-size: var(--sc-fs-md);
    cursor: pointer;
  }
  .tab.on {
    border-bottom-color: var(--sc-accent);
    color: var(--sc-ink);
    font-weight: var(--sc-fw-medium);
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-5);
  }
  .form {
    max-width: 760px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-6);
  }
  .sec {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  h2 {
    margin: 0;
    padding-bottom: var(--sc-s-1);
    border-bottom: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .irow {
    display: grid;
    grid-template-columns: 180px minmax(0, 1fr);
    gap: var(--sc-s-3);
    align-items: start;
  }
  .lab {
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .val {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sc-s-1) var(--sc-s-2);
    min-width: 0;
  }
  .note {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .amber {
    color: var(--sc-warn-ink);
  }
  .btns {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .danger-text {
    color: var(--sc-danger-ink);
  }
  .muted {
    color: var(--sc-muted);
  }
  .grid {
    display: flex;
    flex-direction: column;
  }
  .gr {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) var(--sc-w-col-md);
    column-gap: var(--sc-s-3);
    align-items: center;
    height: 32px;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .ghead {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    border-bottom-color: var(--sc-line);
  }
  .mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .num {
    text-align: right;
  }
  .ell {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .foot-note {
    margin: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .hist {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .hrow {
    display: grid;
    grid-template-columns: var(--sc-w-col-md) minmax(120px, auto) minmax(0, 1fr);
    column-gap: var(--sc-s-3);
    align-items: center;
    height: 32px;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .htime {
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .hstep {
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .hdet {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--sc-muted);
  }
</style>
