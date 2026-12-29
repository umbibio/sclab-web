<!-- The start page's "Stored datasets" (docs/contracts/start-page.md; Mockups HANDOFF "Start page reaches stored
     data", review 2026-12-27): the Datasets page's Stored entries (a browser copy) that no session holds (sessions.md),
     most recently opened first, up to 5,
     in the right column under Selected data. Two lines a row: the name with Load on the right; muted "18,518 × 8,799 ·
     120 MB · Dec 26" (the day's tooltip: the full time). Load is the Datasets page's Load (datasetsPage.load), the whole
     row too. Both places holding data (a folder connected): line 2 ends with its place, "· in this browser" or "· in
     pbmc-lab". Loading: line 2 reads "Loading · 40 of 120 MB"; then Analyze. A failed load: line 2 "Can't load <name> ·
     <detail>", Retry in Load's place. Footer "All 12 datasets →" (more than 5) or "Datasets →": the Datasets page. None
     stored: no section. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { datasetsPage as dp, type DsRow } from '../../state/datasetsPage.svelte';
  import { ui } from '../../state/ui.svelte';
  import { dayText, whenText } from '../../storage/records';
  import { START_TEXT as T, storedFacts, storedList } from '../../startPage';
  import Icon from '../Icon.svelte';
  import PlaceBand from '../datasets/PlaceBand.svelte';
  import { PLACE_TEXT } from '../../state/storagePlace.svelte';
  import { sessions } from '../../state/sessions.svelte';
  import { outsideSessions } from '../../sessions';
  import StorageBand from '../sessions/StorageBand.svelte';

  // the browser copies in storage: those stored before records listed, lost ones marked (as the Datasets page reads them)
  onMount(() => {
    void dp.refresh();
  });
  $effect(() => {
    void datasets.stored;
    void dp.refresh();
  });

  // only the entries no session holds (docs/contracts/sessions.md): those in a session resume from Recent sessions
  const list = $derived(storedList(outsideSessions(dp.rows, sessions.all, (r) => r.e.id)));
  /** a load running (any row), an open from the page: rows wait */
  const busy = $derived(!!datasets.rowLoad || !!dataset.pending || !!dataset.opening);
  const block = $derived(datasets.block);
  /** a disabled Load's tooltip: a dataset loading says so, else why the switcher can't change datasets */
  const why = $derived(datasets.loadingNow || block);

  const bytesOf = (row: DsRow) => row.e.copy?.bytes ?? row.r?.copy ?? null;
  const loadingOf = (row: DsRow) => (row.r && datasets.rowLoad?.id === row.r.id ? datasets.rowLoad : null);
  const errorOf = (row: DsRow) => (row.r && datasets.rowError?.id === row.r.id ? datasets.rowError.text : '');

  /** the row and its Load / Retry (their clicks reach the row) */
  function load(row: DsRow) {
    if (!busy && !block && !gone(row)) void dp.load(row);
  }
  /** its folder isn't found: no Load (the tooltip says so) */
  const gone = (row: DsRow) => row.placeTag === PLACE_TEXT.folderNotFound;
</script>

{#if list.rows.length}
  <section class="stored" aria-label={T.stored} data-stored>
    <h2 class="panel-title">{T.stored}</h2>
    <PlaceBand />
    <!-- the storage hint here when there is no Recent sessions card -->
    {#if !sessions.all.length}<StorageBand />{/if}
    <ul>
      {#each list.rows as row (row.id)}
        {@const ld = loadingOf(row)}
        {@const err = errorOf(row)}
        {@const facts = storedFacts(row.shape, bytesOf(row))}
        <!-- the whole row loads it; keyboard users have its button -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <li class="row" class:off={busy || !!block} data-stored-row={row.id} aria-busy={!!ld} onclick={() => load(row)}>
          <div class="l1">
            <span class="name" title={row.name}>{row.name}</span>
            <!-- the loading row: no button, line 2's progress says it -->
            {#if !ld}<button type="button" class="btn btn-sm" data-sc="btn-secondary" data-stored-act={err ? 'retry' : 'load'} disabled={busy || !!block || gone(row)} title={gone(row) ? PLACE_TEXT.folderNotFound : why || undefined}>{err ? T.retry : T.load}</button>{/if}
          </div>
          {#if ld}
            <span class="l2 loading sc-num" role="status" data-stored-loading><Icon name="loader-circle" size={14} spin />{T.loading(ld.done, ld.total)}</span>
          {:else if err}
            <span class="l2 err" role="alert" data-stored-error>{err}</span>
          {:else}
            <span class="l2" data-stored-facts>{#if facts}<span class="sc-num">{facts}</span>{' · '}{/if}<span class="sc-num" title={whenText(row.opened)} data-stored-when>{dayText(row.opened)}</span>{#if row.placeNote}<span data-stored-place>{' · '}{row.placeNote}</span>{/if}</span>
          {/if}
        </li>
      {/each}
    </ul>
    <button type="button" class="all" data-sc="link" data-stored-act="all" onclick={() => ui.goto('datasets')}>{list.footer}</button>
  </section>
{/if}

<style>
  /* a card of the right column, as Selected data */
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
    flex-direction: column;
    gap: var(--sc-s-half);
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
  .l1 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-3);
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
  .l2 {
    min-width: 0;
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
  }
  .l2.loading {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .l2.err {
    color: var(--sc-danger);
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
