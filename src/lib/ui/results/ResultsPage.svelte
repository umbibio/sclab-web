<!-- Results tab of History & tables (LayoutB): the list of results on the left (kind, name, time), the selected one at full size on the right. -->
<script lang="ts">
  import type { ResultInfo } from '../../backend';
  import { kindOf } from '../../state/resultKinds';
  import { ranOnText } from '../../state/ranmarks';
  import { results } from '../../state/results.svelte';
  import { steps } from '../../state/steps.svelte';
  import Icon from '../Icon.svelte';
  import ResultView from './ResultView.svelte';

  const cur = $derived(results.current);
  const list = $derived([...results.list].reverse());
  /** " · Ran on N cells" for a result of a step that ran before a Keep / Drop, else '' */
  const ranOn = (r: ResultInfo) => {
    const n = steps.ranOnResult(r.history_id);
    return n ? ` · ${ranOnText(n)}` : '';
  };
</script>

{#if !cur}
  <div class="empty">
    <strong>No results</strong>
    <span class="cap">Added by analysis steps</span>
  </div>
{:else}
  <div class="area">
    <div role="group" aria-label="Results" class="list">
      {#each list as r (r.key)}
        {@const on = r.key === cur.key}
        <button type="button" data-sc="row" class="item" class:on aria-pressed={on} onclick={() => results.pick(r.key)}>
          <Icon name={kindOf(r).icon} size={16} style="margin-top:1px;color:var(--sc-ink-2)" />
          <span class="text">
            <span class="name">{r.name}</span>
            <span class="meta">{kindOf(r).label} · {r.key}{ranOn(r)}</span>
          </span>
          <span class="time">{results.created(r)}</span>
        </button>
      {/each}
    </div>
    <div class="host">
      {#key cur.key}<ResultView info={cur} size="full" />{/key}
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
