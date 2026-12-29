<!-- Results tab of History & tables (LayoutB): the list of results on the left (kind, name, time), the selected one at full size on the right.
     A History entry with views (sclab dev76 results viewers, ./views) is an entry of its own, listed by label with the
     plugin muted, in History order among the results. -->
<script lang="ts">
  import type { ResultInfo } from '../../backend';
  import { kindOf } from '../../state/resultKinds';
  import { ranOnText } from '../../state/ranmarks';
  import { results } from '../../state/results.svelte';
  import { resultViews, type ResultsEntry } from '../../state/resultViews.svelte';
  import { steps } from '../../state/steps.svelte';
  import Icon from '../Icon.svelte';
  import ResultView from './ResultView.svelte';
  import EnrichmentView from './EnrichmentView.svelte';
  import PcaView from './PcaView.svelte';
  import { entryIcon } from './views/registry';
  import ViewsPane from './views/ViewsPane.svelte';

  type Item = { kind: 'result'; r: ResultInfo; at: number; id: string } | { kind: 'views'; v: ResultsEntry; at: number; id: string };
  /** results and History entries with views, newest first: by History entry (a result without one sits after the one
   *  before it in the list) */
  const list = $derived.by(() => {
    let at = -1;
    const items: Item[] = results.list.map((r) => ({ kind: 'result', r, at: (at = r.history_id ?? at), id: `r:${r.key}` }));
    for (const v of resultViews.entries) items.push({ kind: 'views', v, at: v.entry, id: `v:${v.entry}` });
    return items
      .map((x, i) => [x, i] as const)
      .sort((a, b) => a[0].at - b[0].at || (a[0].kind === b[0].kind ? a[1] - b[1] : a[0].kind === 'result' ? -1 : 1))
      .map(([x]) => x)
      .reverse();
  });
  /** the entry shown: the picked views, else the picked (or first) result, else the newest views */
  const curViews = $derived(resultViews.entries.find((e) => e.entry === resultViews.sel) ?? (results.current ? undefined : resultViews.entries.at(-1)));
  const cur = $derived(curViews ? undefined : results.current);
  const viewsMeta = (v: ResultsEntry) => [...new Set(v.views.map((x) => x.plugin).filter(Boolean))].join(' · ');
  const viewsName = (v: ResultsEntry) => [...new Set(v.views.map((x) => x.label))].join(' · ');
  /** " · Ran on N cells" for a result of a step that ran before a Keep / Drop, else '' */
  const ranOn = (r: ResultInfo) => {
    const n = steps.ranOnResult(r.history_id);
    return n ? ` · ${ranOnText(n)}` : '';
  };
</script>

{#if !cur && !curViews}
  <div class="empty">
    <strong>No results</strong>
    <span class="cap">Added by analysis steps</span>
  </div>
{:else}
  <div class="area">
    <div role="group" aria-label="Results" class="list">
      {#each list as it (it.id)}
        {#if it.kind === 'result'}
          {@const r = it.r}
          {@const on = r.key === cur?.key}
          <button type="button" data-sc="row" class="item" class:on aria-pressed={on} onclick={() => results.pick(r.key)}>
            <Icon name={kindOf(r).icon} size={16} style="margin-top:1px;color:var(--sc-ink-2)" />
            <span class="text">
              <span class="name">{r.name}</span>
              <span class="meta">{kindOf(r).label} · {r.key}{ranOn(r)}</span>
            </span>
            <span class="time sc-num">{results.created(r)}</span>
          </button>
        {:else}
          {@const v = it.v}
          {@const on = v.entry === curViews?.entry}
          <button type="button" data-sc="row" class="item" class:on aria-pressed={on} data-views-item={v.entry} onclick={() => resultViews.pick(v.entry)}>
            <Icon name={entryIcon(v)} size={16} style="margin-top:1px;color:var(--sc-ink-2)" />
            <span class="text">
              <span class="name">{viewsName(v)}</span>
              {#if viewsMeta(v)}<span class="meta">{viewsMeta(v)}</span>{/if}
            </span>
            <span class="time sc-num">{results.entryTime(v.entry)}</span>
          </button>
        {/if}
      {/each}
    </div>
    <div class="host">
      {#if curViews}
        {#key curViews.entry}<ViewsPane entry={curViews} />{/key}
      {:else if cur}
        {#key cur.key}{#if cur.kind === 'enrichment'}<EnrichmentView info={cur} from="data" />{:else if cur.kind === 'pca'}<PcaView from="data" />{:else}<ResultView info={cur} size="full" />{/if}{/key}
      {/if}
    </div>
  </div>
{/if}

<style>
  .empty {
    padding: var(--sc-s-6) var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    align-items: flex-start;
  }
  .area {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
  }
  .list {
    flex: 0 0 260px;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--sc-s-2);
    background: var(--sc-surface-2);
    border-right: 1px solid var(--sc-line-soft);
  }
  .item {
    flex: 0 0 auto;
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    width: 100%;
    min-height: var(--sc-h-row);
    padding: var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink);
    text-align: left;
    cursor: pointer;
  }
  .item.on {
    background: var(--sc-accent-soft);
  }
  .text {
    flex: 1 1 auto;
    min-width: 0;
  }
  .name {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-medium);
  }
  .on .name {
    font-weight: var(--sc-fw-semibold);
  }
  .meta {
    display: block;
    margin-top: 2px;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .time {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .host {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
</style>
