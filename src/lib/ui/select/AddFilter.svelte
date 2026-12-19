<!-- The Select tab's "+ Add filter" list (LayoutB.dc.html sxOptions): a search field over every obs column, then Recent
     (columns used last, newest first) and All columns A to Z; each row the type icon, the name and "12 values" or the
     range, "added" (disabled) for a column that already has a card. Arrows move the highlight over the rows that can be
     added, Enter adds, Escape closes. Max height 240 px, scrolls; "38 of 126 columns" under it. -->
<script lang="ts">
  import { fmtCount } from '../../nb';
  import { columnLabel, rangeValue } from '../../plot/embedRange';
  import { spanText } from '../../plot/select';
  import { selection, type FilterColumn } from '../../state/selection.svelte';
  import Icon from '../Icon.svelte';

  let { onclose }: { onclose: () => void } = $props();

  let q = $state('');
  let idx = $state(0);
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLDivElement>();

  $effect(() => {
    input?.focus();
    void selection.describe();
  });

  const all = $derived(selection.columns);
  const used = $derived(new Set((selection.live?.cards ?? []).map((c) => c.column)));
  const opts = $derived.by(() => {
    const s = q.trim().toLowerCase();
    const match = all.filter((c) => !s || c.name.toLowerCase().includes(s));
    const by = new Map(match.map((c) => [c.name, c]));
    const rec = selection.recent.map((n) => by.get(n)).filter((c): c is FilterColumn => !!c);
    const recSet = new Set(rec.map((c) => c.name));
    const rest = match.filter((c) => !recSet.has(c.name)).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    // "Embeddings": one entry per dimension, after the cell columns; found by its label ("UMAP 1") or its key
    const emb = selection.embeddingColumns.filter((c) => !s || columnLabel(c.name).toLowerCase().includes(s) || c.name.toLowerCase().includes(s));
    return { rec, rest, emb, flat: [...rec, ...rest, ...emb] };
  });
  const pickable = $derived(opts.flat.filter((c) => !used.has(c.name)));
  const hot = $derived(pickable.length ? pickable[Math.min(idx, pickable.length - 1)].name : '');
  const heads = $derived(!q.trim() && opts.rec.length > 0);

  const meta = (c: FilterColumn) =>
    isEmb(c) ? (c.range ? rangeValue(c.range[0], c.range[1], selection.dpOf(c.name, c.range)) : '') : c.t === 'num' ? (c.range ? spanText(c.range[0], c.range[1], selection.dpOf(c.name, c.range)) : '') : c.nValues != null ? fmtCount(c.nValues, 'value') : '';
  const isEmb = (c: FilterColumn) => selection.isEmbedding(c.name);
  const nameOf = (c: FilterColumn) => columnLabel(c.name);
  const typeWord = (c: FilterColumn) => (c.t === 'num' ? 'number' : c.t === 'bool' ? 'boolean' : 'category');
  const icon = (c: FilterColumn) => (c.t === 'num' ? 'hash' : c.t === 'bool' ? 'toggle-left' : 'tags');

  function pick(name: string) {
    if (used.has(name)) return;
    selection.addFilter(name);
    onclose();
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onclose();
      return;
    }
    const m = pickable.length;
    if (!m) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      idx = (Math.min(idx, m - 1) + (e.key === 'ArrowDown' ? 1 : -1) + m) % m;
      queueMicrotask(() => list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (hot) pick(hot);
    }
  }
</script>

{#snippet row(c: FilterColumn)}
  {@const u = used.has(c.name)}
  <button
    type="button"
    data-sc="row"
    class="opt"
    class:hot={c.name === hot}
    role="option"
    aria-selected={c.name === hot}
    aria-label="{nameOf(c)}, {typeWord(c)}{meta(c) ? `, ${meta(c)}` : ''}"
    title={isEmb(c) ? c.name : undefined}
    disabled={u}
    onclick={() => pick(c.name)}
  >
    <Icon name={icon(c)} size={14} style="color:var(--sc-muted)" />
    <span class="oname">{nameOf(c)}</span>
    <span class="meta">{u ? 'added' : meta(c)}</span>
  </button>
{/snippet}

<div class="box">
  <div class="search">
    <input
      name="select-add-filter"
      bind:this={input}
      class="field"
      data-sc="field"
      role="combobox"
      aria-expanded="true"
      aria-controls="sx-cols"
      aria-autocomplete="list"
      type="search"
      placeholder="Search {all.length} columns"
      aria-label="Add filter"
      autocomplete="off"
      bind:value={q}
      oninput={() => (idx = 0)}
      onkeydown={key}
    />
    <span class="glass" aria-hidden="true"><Icon name="search" size={16} /></span>
  </div>
  <div id="sx-cols" class="rows" role="listbox" aria-label="Obs columns" bind:this={list}>
    {#if heads}<div class="head" role="presentation">Recent</div>{/if}
    {#each opts.rec as c (c.name)}{@render row(c)}{/each}
    {#if heads && opts.rest.length}<div class="head" role="presentation">All columns</div>{/if}
    {#each opts.rest as c (c.name)}{@render row(c)}{/each}
    {#if opts.emb.length}<div class="head" role="presentation">Embeddings</div>{/if}
    {#each opts.emb as c (c.name)}{@render row(c)}{/each}
    {#if !opts.flat.length}<div class="none">No columns match</div>{/if}
  </div>
  <div class="count">{opts.rec.length + opts.rest.length} of {fmtCount(all.length, 'column')}</div>
</div>

<style>
  .box {
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    background: var(--sc-insp-data-bg, transparent);
    overflow: hidden;
  }
  .search {
    position: relative;
    padding: var(--sc-s-2);
  }
  .search .field {
    padding-left: 34px;
  }
  .glass {
    position: absolute;
    left: 18px;
    top: 16px;
    display: flex;
    color: var(--sc-muted);
    pointer-events: none;
  }
  .rows {
    max-height: 240px;
    overflow: auto;
    scrollbar-gutter: stable;
    border-top: 1px solid var(--sc-line-soft);
  }
  .head {
    padding: var(--sc-s-1) var(--sc-s-3);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
    background: var(--sc-surface-2);
  }
  .opt {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    box-sizing: border-box;
    min-height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    font-size: var(--sc-fs-md);
  }
  .opt.hot {
    background: var(--sc-accent-soft);
  }
  .opt:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .oname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .meta {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .none {
    padding: var(--sc-s-3);
    color: var(--sc-muted);
  }
  .count {
    padding: var(--sc-s-1) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
</style>
