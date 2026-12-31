<!-- An Enrichment result, full size (layouts/enrichment-mock.md "Results view", Enrichment.dc.html): header (name, meta,
     Export TSV, ⋯ Result actions), the parameter line, filters (Significant only, Leaf terms only, list, collection,
     Filter terms, count), the collapsible plot (Dots | Bars) and the terms table (sortable, 50 rows at a time, a row
     expands with its genes). In its plot tab (`from` "tab") and in History & tables ("data"). -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { EnrichmentRow, ResultInfo } from '../../backend';
  import {
    collLabels,
    countText,
    effText,
    emptyState,
    enrichmentMeta,
    enrichmentSummary,
    figCaption,
    fmtQ,
    genesText,
    listLabels,
    shortListLabels,
    shortListParts,
    moreText,
    plural,
    rowId,
    ROWS_STEP,
    tableColumns,
    termIdText,
  } from '../../state/enrichment';
  import { deLabel } from '../../geneSetSteps';
  import { enrichmentViews } from '../../state/enrichmentView.svelte';
  import { genomeName } from '../../state/geneSetSteps.svelte';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { results } from '../../state/results.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import { viewerMode } from '../../viewer/mode';
  import Icon from '../Icon.svelte';
  import ShortTitle from './ShortTitle.svelte';
  import EnrichmentFigure from './EnrichmentFigure.svelte';

  let { info, from = 'tab' }: { info: ResultInfo; from?: 'tab' | 'data' } = $props();

  const viewer = viewerMode.on;
  const key = $derived(info.key);
  const e = $derived(info.enrichment);
  const gsea = $derived(e?.method === 'gsea');
  const s = $derived(enrichmentViews.get(key));
  const v = $derived(enrichmentViews.shown(key));
  const err = $derived(enrichmentViews.error[key] ?? '');
  const lists = $derived(e ? listLabels(e) : {});
  const shortLists = $derived(e ? shortListLabels(e) : {});
  const shortParts = $derived(e ? shortListParts(e) : {});
  const colls = $derived(e ? collLabels(e, genomeName) : {});
  const title = $derived(info.name);
  const short = $derived(results.shortTitle(info));
  const deName = $derived.by(() => {
    const de = e?.de ? results.list.find((r) => r.key === e.de?.key) : undefined;
    return de ? deLabel(de) : null;
  });
  const summary = $derived(enrichmentSummary(info, deName));
  const cols = $derived(tableColumns(gsea));
  const empty = $derived(v && e && v.rows.length === 0 ? emptyState(s.sigOnly, v.base, e.alpha) : null);
  const hasPlot = $derived(!!v && v.dots.terms.length > 0);
  const noDelete = $derived(ui.viewOnly ? 'View only' : steps.busy ? 'Step running' : '');

  // the page and plot for the state: fetched again when a filter, the sort, the rows shown or the results change
  $effect(() => {
    void results.gen;
    void enrichmentViews.params(key, s);
    untrack(() => enrichmentViews.load(key));
  });

  const set = (patch: Parameters<typeof enrichmentViews.set>[1]) => enrichmentViews.set(key, patch);
  const filter = (patch: Parameters<typeof enrichmentViews.filter>[1]) => enrichmentViews.filter(key, patch);

  // ---- ⋯ Result actions
  let menuOpen = $state(false);
  let confirming = $state(false);
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();
  const items = () => [...(menu?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
  async function openMenu() {
    confirming = false;
    menuOpen = true;
    await tick();
    items()[0]?.focus();
  }
  function closeMenu(refocus: boolean) {
    menuOpen = false;
    if (refocus) trigger?.focus();
  }
  function menuKey(ev: KeyboardEvent) {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    let j = -1;
    if (ev.key === 'ArrowDown') j = (i + 1) % list.length;
    else if (ev.key === 'ArrowUp') j = (i - 1 + list.length) % list.length;
    else if (ev.key === 'Home') j = 0;
    else if (ev.key === 'End') j = list.length - 1;
    else if (ev.key === 'Tab') closeMenu(false);
    if (j >= 0) {
      ev.preventDefault();
      list[j]?.focus();
    }
  }
  function showCode() {
    closeMenu(true);
    results.copyCode(info);
  }
  function openFull() {
    closeMenu(false);
    results.pick(info.key);
    ui.closePeek();
    ui.goto('data');
    ui.secTab = 'results';
  }
  function askDelete() {
    menuOpen = false;
    confirming = true;
  }
  async function del() {
    confirming = false;
    await results.remove(info);
  }
  function docDown(ev: PointerEvent) {
    const t = ev.target as HTMLElement | null;
    if (menuOpen && !t?.closest?.('[data-enr-menu]')) closeMenu(false);
    if (confirming && !t?.closest?.('[data-enr-menu]')) confirming = false;
  }
  function docKey(ev: KeyboardEvent) {
    if (ev.key !== 'Escape') return;
    if (menuOpen) {
      ev.stopPropagation();
      closeMenu(true);
    } else if (confirming) {
      ev.stopPropagation();
      confirming = false;
    }
  }

  // ---- rows
  function rowKey(ev: KeyboardEvent, id: string) {
    if (ev.target !== ev.currentTarget) return;
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      enrichmentViews.toggleRow(key, id);
    }
  }
  const chips = (r: EnrichmentRow) => (gsea ? r.leading_edge : r.genes);
  const expLabel = (r: EnrichmentRow) => (gsea ? `Leading edge · ${genesText(r, true)}` : `Genes found · ${genesText(r, false)}`);
  function emptyAct(act: 'all' | 'clear') {
    if (act === 'all') filter({ sigOnly: false });
    else enrichmentViews.clearFilters(key);
  }
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window onkeydowncapture={docKey} />

{#if e}
  <section class="rv" aria-label={title} data-enrichment-result="1">
    <header class="head">
      <div class="headrow">
        <Icon name="table" size={16} style="color:var(--sc-ink-2)" />
        <h2 class="name" title={title}>{#if short}<ShortTitle parts={short} />{:else}{title}{/if}</h2>
        <span class="meta">{enrichmentMeta(e)}</span>
        <span class="grow" aria-hidden="true"></span>
        {#if !viewer}
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={!!enrichmentViews.exporting} aria-busy={enrichmentViews.exporting === key} onclick={() => enrichmentViews.exportTsv(info)}>Export TSV</button>
        {/if}
        <span class="popwrap" data-enr-menu="1">
          <button
            bind:this={trigger}
            type="button"
            class="btn btn-sm actbtn"
            data-sc="btn-secondary"
            aria-label="Result actions"
            title="Result actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onclick={() => (menuOpen ? closeMenu(false) : openMenu())}
          >
            <Icon name="ellipsis" size={16} />
          </button>
          {#if menuOpen}
            <!-- svelte-ignore a11y_interactive_supports_focus -->
            <div class="menu" role="menu" aria-label="Result actions" bind:this={menu} onkeydown={menuKey}>
              <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" onclick={showCode}>Show code</button>
              {#if from !== 'data' && !viewer}
                <button type="button" data-sc="row" role="menuitem" class="item" tabindex="-1" onclick={openFull}>Open in History & tables</button>
              {/if}
              {#if !viewer}
                <button type="button" data-sc="row" role="menuitem" class="item danger" tabindex="-1" disabled={!!noDelete} title={noDelete || undefined} onclick={askDelete}>Delete result…</button>
              {/if}
            </div>
          {/if}
          {#if confirming}
            <div class="confirm" role="alertdialog" aria-label="Delete {title}">
              <strong>Delete {title}?</strong>
              <span class="cap">Removes {info.key} from the dataset</span>
              <div class="act">
                <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (confirming = false)}>Cancel</button>
                <button type="button" class="btn" data-sc="btn-danger" onclick={del}>Delete</button>
              </div>
            </div>
          {/if}
        </span>
      </div>
      <p class="summary" title={summary}>{summary}</p>
    </header>

    <div class="filters" role="toolbar" aria-label="Filters">
      <button type="button" role="switch" class="switch" aria-checked={s.sigOnly} title="Significant only" onclick={() => filter({ sigOnly: !s.sigOnly })}>
        <span class="track" class:on={s.sigOnly} aria-hidden="true"><span class="knob"></span></span>
        <span>Significant only</span>
      </button>
      <button
        type="button"
        role="switch"
        class="switch"
        aria-checked={e.has_go && s.leafOnly}
        aria-disabled={!e.has_go}
        title={e.has_go ? 'Leaf terms only' : 'Needs GO terms'}
        onclick={() => e.has_go && filter({ leafOnly: !s.leafOnly })}
      >
        <span class="track" class:on={e.has_go && s.leafOnly} aria-hidden="true"><span class="knob"></span></span>
        <span>Leaf terms only</span>
      </button>
      <select name="enrichment-list" class="field sel" data-sc="field" aria-label="List" value={s.list} onchange={(ev) => filter({ list: ev.currentTarget.value })}>
        <option value="all">All lists</option>
        {#each e.lists as l (l.id)}<option value={l.id}>{lists[l.id]}</option>{/each}
      </select>
      <select name="enrichment-collection" class="field sel" data-sc="field" aria-label="Collection" value={s.coll} onchange={(ev) => filter({ coll: ev.currentTarget.value })}>
        <option value="all">All collections</option>
        {#each e.collections as c (c.id)}<option value={c.id}>{colls[c.id]}</option>{/each}
      </select>
      <input
        class="field search"
        data-sc="field"
        type="search"
        name="enrichment-filter"
        aria-label="Filter terms"
        placeholder="Filter terms"
        spellcheck="false"
        autocomplete="off"
        value={s.q}
        oninput={(ev) => filter({ q: ev.currentTarget.value })}
      />
      <span class="grow" aria-hidden="true"></span>
      <span class="count sc-num" role="status">{v ? countText(v.total, e.n_tests) : ''}</span>
    </div>

    <div class="body">
      <section class="fig" aria-label="Plot">
        <div class="fighead">
          <button type="button" class="btn btn-sm figtoggle" data-sc="btn-ghost" aria-expanded={s.figOpen} onclick={() => set({ figOpen: !s.figOpen })}>
            <span class="chev" class:shut={!s.figOpen}><Icon name="chevron-down" size={14} /></span>
            Plot
          </button>
          {#if s.figOpen}
            <div class="seg" role="radiogroup" aria-label="Plot kind">
              {#each [['dots', 'Dots'], ['bars', 'Bars']] as [id, label] (id)}
                <button type="button" role="radio" data-sc="seg" class:on={s.fig === id} aria-checked={s.fig === id} onclick={() => set({ fig: id as 'dots' | 'bars' })}>{label}</button>
              {/each}
            </div>
            {#if v}<span class="muted">{figCaption(s.fig, v.dots.terms.length)}</span>{/if}
          {/if}
        </div>
        {#if s.figOpen && v}
          {#if hasPlot}
            <EnrichmentFigure view={v} fig={s.fig} labels={lists} short={shortLists} />
          {:else}
            <p class="figempty">Nothing to plot · change the filters</p>
          {/if}
        {/if}
      </section>

      <div class="table" role="table" aria-label="Terms" aria-rowcount={v?.total ?? 0}>
        <div class="th" role="row">
          {#each cols as h (h.key)}
            {@const on = s.sort === h.key}
            <span class="hcell" class:num={h.num} role="columnheader" aria-sort={on ? (s.desc ? 'descending' : 'ascending') : 'none'}>
              <button type="button" class="btn btn-sm hbtn" data-sc="btn-ghost" aria-label="Sort by {h.label}" title={h.tip} onclick={() => enrichmentViews.sortBy(key, h.key)}>
                <span class="hlabel">{h.label}</span>
                {#if on}<Icon name={s.desc ? 'arrow-down' : 'arrow-up'} size={12} />{/if}
              </button>
            </span>
          {/each}
          <span class="hcell" role="columnheader" aria-label="Significant" title="Significant"></span>
        </div>
        <div role="rowgroup">
          {#each v?.rows ?? [] as r (rowId(r))}
            {@const id = rowId(r)}
            {@const open = s.open === id}
            {@const lp = shortParts[r.list]}
            {@const sigTip = r.significant ? 'Significant' : 'Not significant'}
            <div class="rwrap">
              <div
                class="tr"
                class:open
                role="row"
                data-sc="row"
                tabindex="0"
                aria-expanded={open}
                aria-label="{r.set_name} · {lists[r.list] ?? r.list}"
                onclick={() => enrichmentViews.toggleRow(key, id)}
                onkeydown={(ev) => rowKey(ev, id)}
              >
                <span class="td term" role="cell">
                  <span class="tname" title={r.set_name}>{r.set_name}</span>
                  <span class="tid">{termIdText(r.set_id)}</span>
                  {#if r.leaf}<span class="leaf" title="No significant narrower term in this list">leaf</span>{/if}
                </span>
                <span class="td text listcell" role="cell" title={lists[r.list] ?? r.list}>
                  {#if lp}<span class="lbase">{lp.base}</span>{#if lp.dir}<span class="ldir">&nbsp;· {lp.dir}</span>{/if}{:else}<span class="lbase">{r.list}</span>{/if}
                </span>
                <span class="td num" role="cell" title={gsea ? 'Leading edge of the set' : 'Genes found of the set'}>{genesText(r, gsea)}</span>
                <span class="td num" role="cell">{effText(r, gsea)}</span>
                <span class="td num" role="cell">{fmtQ(r.q)}</span>
                <span class="td num" role="cell">{fmtQ(r.q_global)}</span>
                <span class="td dotcell" role="cell"><span class="sig" class:on={r.significant} title={sigTip} aria-label={sigTip}></span></span>
              </div>
              {#if open}
                <div class="exp">
                  <span class="explabel">{expLabel(r)}</span>
                  <div class="chips">
                    {#each chips(r) as g (g)}
                      <button type="button" class="gchip" class:mono={geneLabels.keepMono(g)} data-sc="chip" title={geneLabels.withIdLine(g, `Open ${geneLabels.short(g)} in the gene plot`)} onclick={() => enrichmentViews.openGene(g, from === 'data')}>
                        {geneLabels.short(g)}
                      </button>
                    {/each}
                  </div>
                  <div class="expbtns">
                    {#if chips(r).length}
                      <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => enrichmentViews.copyGenes(chips(r))}>Copy genes</button>
                    {/if}
                  </div>
                </div>
              {/if}
            </div>
          {/each}
        </div>
        {#if empty}
          <p class="empty" role="status">{empty.text} · <button type="button" class="link" data-sc="link" onclick={() => emptyAct(empty.act)}>{empty.label}</button></p>
        {/if}
        {#if v && v.total > v.rows.length && v.rows.length > 0}
          <p class="more sc-num">{moreText(v.rows.length, v.total)} · <button type="button" class="link" data-sc="link" onclick={() => set({ limit: s.limit + ROWS_STEP })}>Show more</button></p>
        {/if}
        {#if err}<p class="more">{err}</p>{/if}
      </div>
    </div>
  </section>
{/if}

<style>
  .rv {
    flex: 1 1 auto;
    min-height: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding: 0 var(--sc-s-4);
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
    padding: var(--sc-s-3) 0 var(--sc-s-2);
  }
  .headrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .name {
    margin: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .meta {
    flex: 0 0 auto;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .grow {
    flex: 1 1 auto;
    min-width: 0;
  }
  .actbtn {
    width: var(--sc-h-sm);
    padding: 0;
  }
  .summary {
    margin: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .popwrap {
    position: relative;
    display: inline-flex;
  }
  .menu {
    position: absolute;
    z-index: 30;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    min-width: 200px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    box-shadow: var(--sc-shadow-2);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    min-height: 32px;
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    text-align: left;
    white-space: nowrap;
    color: var(--sc-ink);
    cursor: pointer;
  }
  .item.danger {
    color: var(--sc-danger);
  }
  .item:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .confirm {
    position: absolute;
    z-index: 30;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    width: 300px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-3) var(--sc-s-4);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .confirm strong {
    font-weight: var(--sc-fw-semibold);
    overflow-wrap: anywhere;
  }
  .confirm .cap {
    font-family: var(--sc-font-mono);
    overflow-wrap: anywhere;
  }
  .act {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-2);
  }
  .filters {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .switch {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1-5);
    flex: 0 0 auto;
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-1);
    border: 0;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
    white-space: nowrap;
    cursor: pointer;
  }
  .switch[aria-disabled='true'] {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .track {
    position: relative;
    display: inline-block;
    width: 26px;
    height: 16px;
    border-radius: var(--sc-r-full);
    background: var(--sc-gray-8);
  }
  .track.on {
    background: var(--sc-primary);
  }
  .knob {
    position: absolute;
    top: var(--sc-s-half);
    left: var(--sc-s-half);
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--sc-surface);
  }
  .track.on .knob {
    left: var(--sc-s-3);
  }
  .sel {
    width: auto;
    flex: 0 1 180px;
    height: var(--sc-h-sm);
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .search {
    width: auto;
    flex: 0 1 200px;
    height: var(--sc-h-sm);
    font-size: var(--sc-fs-sm);
  }
  .count {
    flex: 0 0 auto;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
  }
  .fig {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) 0 var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .fighead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
  .figtoggle {
    gap: var(--sc-s-1);
    margin-left: calc(-1 * var(--sc-s-2));
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .chev {
    display: inline-flex;
    transition: transform var(--sc-dur-2);
  }
  .chev.shut {
    transform: rotate(-90deg);
  }
  .seg {
    display: inline-flex;
    flex: 0 0 auto;
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    flex: 0 0 auto;
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-3);
    border: 0;
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
    cursor: pointer;
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-primary);
  }
  .muted {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .figempty {
    margin: 0;
    padding: var(--sc-s-4) 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .table {
    display: flex;
    flex-direction: column;
    min-width: 740px;
  }
  .th,
  .tr {
    display: grid;
    grid-template-columns: minmax(220px, 1fr) 128px var(--sc-w-col-md) 88px 76px var(--sc-w-col-md) 28px;
    align-items: center;
  }
  .th {
    position: sticky;
    top: 0;
    z-index: 2;
    height: 32px;
    background: var(--sc-surface);
    border-bottom: 1px solid var(--sc-line);
  }
  .hcell {
    min-width: 0;
    display: flex;
    align-items: center;
  }
  .hcell.num {
    justify-content: flex-end;
  }
  .hbtn {
    height: 28px;
    gap: var(--sc-s-half);
    max-width: 100%;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .hlabel {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rwrap {
    display: flex;
    flex-direction: column;
  }
  .tr {
    box-sizing: border-box;
    height: 32px;
    border-bottom: 1px solid var(--sc-line-soft);
    cursor: pointer;
  }
  .tr.open {
    background: var(--sc-surface-2);
  }
  .td {
    min-width: 0;
    padding: 0 var(--sc-s-2);
  }
  .term {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1-5);
  }
  .tname {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tid {
    flex: 0 0 auto;
    color: var(--sc-muted);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .leaf {
    flex: 0 0 auto;
    padding: 0 var(--sc-s-1);
    border: 1px solid var(--sc-accent-line);
    border-radius: var(--sc-r-sm);
    color: var(--sc-accent-ink);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
  }
  .text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--sc-ink-2);
  }
  .listcell {
    display: flex;
  }
  .lbase {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ldir {
    flex: none;
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dotcell {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .sig {
    display: inline-block;
    box-sizing: border-box;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1.5px solid var(--sc-gray-8);
  }
  .sig.on {
    border: 0;
    background: var(--sc-accent);
  }
  .exp {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-surface-2);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .explabel {
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-1);
  }
  .gchip {
    display: inline-flex;
    align-items: center;
    height: 24px;
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-full);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .gchip.mono {
    font-family: var(--sc-font-mono);
  }
  .expbtns {
    display: flex;
    gap: var(--sc-s-2);
  }
  .empty {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-2);
    color: var(--sc-muted);
    font-size: var(--sc-fs-md);
  }
  .more {
    margin: 0;
    padding: var(--sc-s-3) var(--sc-s-2);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .link {
    display: inline;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
</style>
