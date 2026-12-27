<!-- The start page's "Stored in this browser" (docs/contracts/start-page.md; Mockups HANDOFF "Start page reaches stored
     data"): the Datasets page's Stored entries (a browser copy), most recently opened first, up to 5, in the hairline
     rows of Example datasets, above them. Line 1: the name and, muted, "18,518 × 8,799 · 120 MB"; on the right the last
     opened day ("Dec 24", muted), then Load: the Datasets page's Load (datasetsPage.load), the whole row too. Loading:
     "Loading · 40 of 120 MB" in Load's place; then Analyze. A failed load: "Can't load <name> · <detail>" with Retry.
     Footer "All 12 datasets →" (more than 5) or "Datasets →": the Datasets page. None stored: no section. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { datasetsPage as dp, type DsRow } from '../../state/datasetsPage.svelte';
  import { ui } from '../../state/ui.svelte';
  import { dayText, whenText } from '../../storage/records';
  import { START_TEXT as T, storedFacts, storedList } from '../../startPage';
  import Icon from '../Icon.svelte';

  // the browser copies in storage: those stored before records listed, lost ones marked (as the Datasets page reads them)
  onMount(() => {
    void dp.refresh();
  });
  $effect(() => {
    void datasets.stored;
    void dp.refresh();
  });

  const list = $derived(storedList(dp.rows));
  /** a load running (any row), an open from the page: rows wait */
  const busy = $derived(!!datasets.rowLoad || !!dataset.pending || !!dataset.opening);
  const block = $derived(datasets.block);

  const bytesOf = (row: DsRow) => row.e.copy?.bytes ?? row.r?.copy ?? null;
  const loadingOf = (row: DsRow) => (row.r && datasets.rowLoad?.id === row.r.id ? datasets.rowLoad : null);
  const errorOf = (row: DsRow) => (row.r && datasets.rowError?.id === row.r.id ? datasets.rowError.text : '');

  /** the row and its Load / Retry (their clicks reach the row) */
  function load(row: DsRow) {
    if (!busy && !block) void dp.load(row);
  }
</script>

{#if list.rows.length}
  <section class="stored" aria-label={T.stored} data-stored>
    <h2 class="panel-title">{T.stored}</h2>
    <ul>
      {#each list.rows as row (row.id)}
        {@const ld = loadingOf(row)}
        {@const err = errorOf(row)}
        {@const facts = storedFacts(row.shape, bytesOf(row))}
        <!-- the whole row loads it; keyboard users have its button -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <li class="row" class:off={busy || !!block} data-stored-row={row.id} aria-busy={!!ld} onclick={() => load(row)}>
          <div class="lines">
            <span class="l1"><span class="name" title={row.name}>{row.name}</span>{#if facts}<span class="muted sc-num">{facts}</span>{/if}</span>
            {#if err}
              <span class="err" role="alert">
                <Icon name="x" size={16} style="color:var(--sc-danger);flex:0 0 auto;margin-top:2px" />
                <span class="err-text">{err}</span>
                <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-stored-act="retry" disabled={busy || !!block} title={block || undefined}>{T.retry}</button>
              </span>
            {/if}
          </div>
          <span class="when muted sc-num" title={whenText(row.opened)}>{dayText(row.opened)}</span>
          {#if ld}
            <span class="loading muted sc-num" role="status" data-stored-loading>
              <Icon name="loader-circle" size={16} spin />{T.loading(ld.done, ld.total)}
            </span>
          {:else if !err}
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-stored-act="load" disabled={busy || !!block} title={block || undefined}>{T.load}</button>
          {/if}
        </li>
      {/each}
    </ul>
    <button type="button" class="all" data-sc="link" data-stored-act="all" onclick={() => ui.goto('datasets')}>{list.footer}</button>
  </section>
{/if}

<style>
  .stored {
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    padding: var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
    cursor: pointer;
  }
  .row:first-child {
    border-top: 0;
  }
  .row.off {
    cursor: default;
  }
  .lines {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
  }
  .l1 {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 var(--sc-s-2);
    min-width: 0;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .muted {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .when {
    flex: 0 0 auto;
    white-space: nowrap;
  }
  .loading {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    white-space: nowrap;
  }
  .err {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger);
  }
  .err-text {
    flex: 1 1 auto;
    min-width: 0;
    line-height: var(--sc-lh-body);
  }
  .all {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    cursor: pointer;
  }
</style>
