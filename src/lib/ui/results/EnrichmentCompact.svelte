<!-- An Enrichment result in the inspector's Results tab (layouts/enrichment-mock.md "Inspector · Results"): the muted
     meta, "Top terms · q", per list its top 5 significant terms with q (`enrichment.top`); a term opens the full view
     on that list with its row expanded; "Open full view". The result picker above is ResultsPanel's. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { ResultInfo } from '../../backend';
  import { enrichmentMeta, fmtQ, listLabel } from '../../state/enrichment';
  import { enrichmentViews, openEnrichment } from '../../state/enrichmentView.svelte';
  import { results } from '../../state/results.svelte';

  let { info }: { info: ResultInfo } = $props();

  const e = $derived(info.enrichment);
  const top = $derived(enrichmentViews.topOf(info.key));
  const blocks = $derived(
    e && top
      ? e.lists.map((l) => ({ id: l.id, title: listLabel(e, l), rows: top.find((t) => t.id === l.id)?.rows ?? [] }))
      : [],
  );

  $effect(() => {
    void results.gen;
    const key = info.key;
    untrack(() => enrichmentViews.loadTop(key));
  });
</script>

{#if e}
  <div class="mini">
    <span class="meta">{enrichmentMeta(e)}</span>
    <span class="caption">Top terms · q</span>
    {#each blocks as l (l.id)}
      <div class="group" role="group" aria-label={l.title}>
        <span class="head" title={l.title}>{l.title}</span>
        {#each l.rows as r (`${r.collection}|${r.set_id}`)}
          <button type="button" class="row" data-sc="row" title="{r.set_name} · {r.set_id}" onclick={() => openEnrichment(info.key, { list: l.id, expand: { collection: r.collection, set_id: r.set_id } })}>
            <span class="term">{r.set_name}</span>
            <span class="q">{fmtQ(r.q)}</span>
          </button>
        {/each}
        {#if !l.rows.length}<span class="muted">No terms with q below {e.alpha}</span>{/if}
      </div>
    {/each}
    <button type="button" class="link" data-sc="link" onclick={() => openEnrichment(info.key, {})}>Open full view</button>
  </div>
{/if}

<style>
  .mini {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .meta,
  .muted {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .caption {
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .head {
    padding-bottom: var(--sc-s-half);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    box-sizing: border-box;
    width: 100%;
    min-height: 26px;
    padding: 0 var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    text-align: left;
    cursor: pointer;
  }
  .term {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .q {
    flex: 0 0 auto;
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .link {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    text-align: left;
    cursor: pointer;
  }
</style>
