<!-- The Datasets page (docs/contracts/datasets-page.md; Mockups board project/Datasets.dc.html): every dataset the app
     knows in one table with three sections that partition it, Open · Stored · Not stored (collapsible headers with
     counts), newest Last opened first. Header: Open data… + ⋯ (Merge…, Export list…, Export records…, Import
     records…). Toolbar: Filter datasets, the segments All · Open · Stored · Not stored, the storage line (Keep them).
     A row opens the dataset view (DatasetView); on hover or focus it shows one action for its status and ⋯ (Download
     .h5ad, Duplicate, Start over…, Unload, Remove from list…). The confirms (Remove from list, Delete browser copy, Import records),
     the column picker sit over the page. With nothing open (docs/contracts/start-page.md): the Open section reads "No
     datasets open" + Open…, and a row's Load shows "Loading · 40 of 120 MB" in its Status cell, a failure "Can't load
     <name> · <detail>" under its name with Retry as its action. State: state/datasetsPage.svelte.ts. Sessions
     (docs/contracts/sessions.md): the toolbar's switch Datasets | Sessions shows the sessions table (SessionsView) in
     place of the datasets'; the usage line ends with the storage hint's "· 1.8 GB left · delete old sessions or
     copies". -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { DSP_TEXT as T, statusTags, whenText, type EntryStatus } from '../../storage/records';
  import { datasets } from '../../state/datasets.svelte';
  import { datasetsPage as dp, type DsRow, type MenuItem, type Seg } from '../../state/datasetsPage.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { fmtInt } from '../../state/clock.svelte';
  import { DS_TEXT } from '../../pages';
  import { START_TEXT } from '../../startPage';
  import Icon from '../Icon.svelte';
  import DatasetView from './DatasetView.svelte';
  import ColumnPicker from './ColumnPicker.svelte';
  import PlaceBand from './PlaceBand.svelte';
  import PlaceStrip from './PlaceStrip.svelte';
  import { PLACE_TEXT, storagePlace } from '../../state/storagePlace.svelte';
  import { sessions } from '../../state/sessions.svelte';
  import { gbText, SESSION_TEXT } from '../../sessions';
  import SessionsView from '../sessions/SessionsView.svelte';

  onMount(() => {
    void datasets.checkBacking();
    void dp.refresh();
    void storagePlace.recheck();
  });
  // changes made outside sclab (a file dropped in the folder, deleted, edited): read again when the window is back
  function focused() {
    void storagePlace.recheck().then(() => dp.refresh());
  }
  // storage changed (a copy written or deleted): read it again
  $effect(() => {
    void datasets.stored;
    void dp.refresh();
  });
  // the current dataset's info (Species, Reference of its row)
  $effect(() => {
    void dataset.summary;
    void dsInfo.ensure();
  });
  // the Export dialog's Review (and any other "open the Info page"): the dataset view on Info
  $effect(() => {
    if (dsInfo.page) {
      dsInfo.page = false;
      dp.openInfo(datasets.current);
    }
  });

  const segs = $derived<{ id: Seg; label: string }[]>([
    { id: 'all', label: T.segAll },
    { id: 'open', label: T.segOpen },
    { id: 'stored', label: T.segStored },
    { id: 'notStored', label: T.segNotStored },
  ]);
  const counts = $derived(dp.counts);
  const store = $derived(dp.storage);
  const conf = $derived(dp.confirmView);
  /** the storage hint's tail on the usage line (sessions.md §9) */
  const hint = $derived(sessions.hint ? { level: sessions.hint.level, left: gbText(sessions.hint.left) } : null);

  // a popover, menu or dialog closed (Escape, Cancel, outside): focus goes back to what opened it
  let opener: HTMLElement | null = null;
  let wasOpen = false;
  $effect(() => {
    const open = !!(dp.confirm || dp.picker || dp.pop || dp.menu || dsInfo.checkOpen);
    const at = dp.pop?.at;
    if (open && !wasOpen) opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : at != null ? (document.querySelector<HTMLElement>(at ? `[data-dsv-species="${CSS.escape(at)}"]` : '[data-dsv-bulk]') ?? null) : null;
    if (!open && wasOpen) {
      const o = opener;
      opener = null;
      const a = document.activeElement;
      if (o?.isConnected && (!a || a === document.body || !a.isConnected)) queueMicrotask(() => o.focus());
    }
    wasOpen = open;
  });

  function winDown(e: PointerEvent) {
    if (dp.menu && !(e.target as Element | null)?.closest?.('[data-dsp-menu]')) dp.menu = null;
  }
  function winKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    // Info's species lookup and taxon ID fields handle their own Escape (it must not leave the dataset view)
    if ((e.target as Element | null)?.closest?.('[data-spf-field]')) return;
    // a dialog of another part of the app (S3 access, the Add genome assistant) handles its own Escape
    const modal = document.querySelector('[aria-modal="true"]');
    if (modal && !modal.closest('[data-dsp-confirm], [data-dsp-picker]')) return;
    if (dp.escape()) {
      e.preventDefault();
      e.stopPropagation();
    }
  }
  // a confirm takes focus on its last button (Remove, Unload, …), as the app's other confirms do
  let confFoot: HTMLDivElement | undefined = $state();
  $effect(() => {
    if (conf && confFoot) confFoot.querySelector<HTMLButtonElement>('button:last-of-type')?.focus();
  });
  function rowKey(e: KeyboardEvent, row: DsRow) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault();
      dp.show(row.id);
    }
  }
  const tagClass = (k: string) => `tag tag-${k}`;
  const warnStatus = (s: EntryStatus) => s === 'copy-lost' || s === 'source-missing';
</script>

<svelte:window onpointerdown={winDown} onkeydowncapture={winKey} onfocus={focused} />

{#snippet menuList(items: (MenuItem | 'sep')[], label: string)}
  <div class="menu" role="menu" aria-label={label}>
    {#each items as m, i (i)}
      {#if m === 'sep'}
        <span role="separator" class="msep"></span>
      {:else}
        <button type="button" role="menuitem" class="mitem" class:danger={m.danger} disabled={!!m.off} title={m.off || undefined} onclick={(e) => (e.stopPropagation(), dp.run(m))}>{m.label}</button>
      {/if}
    {/each}
  </div>
{/snippet}

{#snippet tags(row: DsRow)}
  {#each statusTags(row.status, row.unsavedShown) as t (t.label)}
    <span class={tagClass(t.kind)}>
      {#if t.kind === 'unsaved'}<span class="dot" aria-hidden="true"></span>{/if}
      {#if t.kind === 'warn'}<Icon name="triangle-alert" size={14} />{/if}
      <span class="ell">{t.short}</span>
    </span>
  {/each}
  {#if row.placeTag}
    <!-- a folder copy: its folder not readable, or its file changed outside sclab -->
    <span class={tagClass(row.placeTag === PLACE_TEXT.notConnected ? 'muted' : 'warn')} data-dsp-place-tag>
      {#if row.placeTag !== PLACE_TEXT.notConnected}<Icon name="triangle-alert" size={14} />{/if}
      <span class="ell">{row.placeTag}</span>
    </span>
  {/if}
{/snippet}

{#if dp.view && dp.shown}
  <DatasetView />
{:else}
  <div class="page" data-datasets-page>
    <header class="head">
      <h1>{T.title}</h1>
      {#if !dp.none}
        <div class="acts" data-dsp-menu>
          <button type="button" class="btn btn-sm" data-sc="btn-primary" data-dsp-open-data onclick={() => dp.openData()}>{T.openData}</button>
          <button type="button" class="more boxed" data-sc="btn-icon" aria-label={T.listActions} title={T.listActions} aria-haspopup="menu" aria-expanded={dp.menu === 'list'} onclick={() => dp.toggleMenu('list')}>
            <Icon name="ellipsis" size={16} />
          </button>
          {#if dp.menu === 'list'}{@render menuList(dp.listMenu, T.listActions)}{/if}
        </div>
      {/if}
    </header>

    {#if dp.none && !sessions.all.length}
      <div class="empty" role="status" data-dsp-empty>
        <h2>{T.emptyTitle}</h2>
        <p>{T.emptyText}</p>
        <button type="button" class="btn" data-sc="btn-primary" onclick={() => dp.openData()}>{T.openData}</button>
      </div>
    {:else}
      <div class="tools">
        {#if sessions.enabled}
          <!-- Datasets | Sessions (sessions.md §9): the page as it is, or the sessions table -->
          <div class="segs" role="radiogroup" aria-label={T.show} data-dsp-view>
            <button type="button" role="radio" class="seg" class:on={sessions.page === 'datasets'} aria-checked={sessions.page === 'datasets'} data-dsp-view-seg="datasets" onclick={() => (sessions.page = 'datasets')}>
              {SESSION_TEXT.datasets}<span class="num sc-num">{counts.all}</span>
            </button>
            <button type="button" role="radio" class="seg" class:on={sessions.page === 'sessions'} aria-checked={sessions.page === 'sessions'} data-dsp-view-seg="sessions" onclick={() => (sessions.page = 'sessions')}>
              {SESSION_TEXT.sessions}<span class="num sc-num">{sessions.all.length}</span>
            </button>
          </div>
        {/if}
        {#if sessions.enabled && sessions.page === 'sessions'}
          <input class="field filter" data-sc="field" type="search" name="sessions-filter" aria-label={SESSION_TEXT.filter} placeholder={SESSION_TEXT.filter} spellcheck="false" autocomplete="off" bind:value={sessions.filter} />
        {:else}
          <input class="field filter" data-sc="field" type="search" name="datasets-filter" aria-label={T.filter} placeholder={T.filter} spellcheck="false" autocomplete="off" bind:value={dp.query} />
          <div class="segs" role="radiogroup" aria-label={T.show}>
            {#each segs as g (g.id)}
              <button type="button" role="radio" class="seg" class:on={dp.seg === g.id} aria-checked={dp.seg === g.id} data-dsp-seg={g.id} onclick={() => (dp.seg = g.id)}>
                {g.label}<span class="num sc-num">{counts[g.id]}</span>
              </button>
            {/each}
          </div>
        {/if}
        <span class="grow"></span>
        {#if store.lines}
          <!-- a folder connected: a line per place that holds data -->
          <span class="store lines" data-dsp-store>
            {#each store.lines as l (l)}<span class="sc-num">{l}</span>{/each}
          </span>
        {:else}
          <span class="store" title={store.atRisk ? T.atRiskTip : T.keptTip} data-dsp-store>
            <span class="sc-num">{store.text}</span>
            {#if hint}<span class="hint-left sc-num" class:full={hint.level === 'full'} data-dsp-store-left>{SESSION_TEXT.usageLeft(hint.left)}</span><span>{SESSION_TEXT.usageAdvice}</span>{/if}
            {#if store.atRisk}<span>· {T.atRisk}</span><button type="button" class="link" data-sc="link" onclick={() => void dp.keep()}>{T.keep}</button>{/if}
          </span>
        {/if}
      </div>
      {#if storagePlace.band || storagePlace.strip || storagePlace.failure}
        <div class="place-band">
          <PlaceBand />
          <PlaceStrip />
        </div>
      {/if}

      {#if sessions.enabled && sessions.page === 'sessions'}
        <SessionsView />
      {:else if dp.nothingShown}
        {@const n = dp.nothingShown}
        <div class="empty" role="status" data-dsp-nothing>
          <p>{n.text}</p>
          <button type="button" class="link" data-sc="link" onclick={n.run}>{n.action}</button>
        </div>
      {:else}
        <div class="scroll">
          <div class="table" role="table" aria-label={T.title}>
            <div class="tr head-row" role="row">
              <span class="th" role="columnheader" aria-sort={dp.sort.by === 'name' ? (dp.sort.desc ? 'descending' : 'ascending') : 'none'}>
                <button type="button" class="thb" onclick={() => dp.sortBy('name')}>{T.colName}{#if dp.sort.by === 'name'}<Icon name={dp.sort.desc ? 'arrow-down' : 'arrow-up'} size={12} />{/if}</button>
              </span>
              <span class="th num" role="columnheader">{T.colShape}</span>
              <span class="th" role="columnheader">{T.colSpecies}</span>
              <span class="th ref" role="columnheader">{T.colReference}</span>
              <span class="th" role="columnheader">{T.colStatus}</span>
              <span class="th" role="columnheader" aria-sort={dp.sort.by === 'opened' ? (dp.sort.desc ? 'descending' : 'ascending') : 'none'}>
                <button type="button" class="thb" onclick={() => dp.sortBy('opened')}>{T.colOpened}{#if dp.sort.by === 'opened'}<Icon name={dp.sort.desc ? 'arrow-down' : 'arrow-up'} size={12} />{/if}</button>
              </span>
              <span class="th" role="columnheader"><span class="sr">{T.colActions}</span></span>
            </div>
            {#each dp.sections as g (g.id)}
              <div class="group" role="rowgroup" aria-label={g.label} data-dsp-section={g.id}>
                <div class="sec" role="row">
                  <span class="sec-cell" role="cell">
                    <button type="button" class="sec-btn" aria-expanded={g.expanded} onclick={() => dp.toggleSection(g.id)}>
                      <span class="chev" class:shut={!g.expanded}><Icon name="chevron-down" size={14} /></span>
                      <span>{g.label}</span><span class="sec-num sc-num">{g.n}</span>
                    </button>
                    {#if !g.n}<span class="sec-empty">{g.empty}</span>{/if}
                    {#if !g.n && g.id === 'open' && !dp.query.trim()}
                      <button type="button" class="link sec-open" data-sc="link" data-dsp-open-empty onclick={() => dp.openData()}>{DS_TEXT.openBtn}</button>
                    {/if}
                  </span>
                </div>
                {#if g.expanded}
                  {#each g.rows as row (row.id)}
                    {@const act = dp.action(row)}
                    {@const ld = row.r && datasets.rowLoad?.id === row.r.id ? datasets.rowLoad : null}
                    {@const err = row.r && datasets.rowError?.id === row.r.id ? datasets.rowError.text : ''}
                    {@const gone = !err && act.label === T.load && row.placeTag === PLACE_TEXT.folderNotFound}
                    <div class="tr row" class:menu-open={dp.menu === row.id} class:failed={!!err} role="row" tabindex="0" aria-label={row.name} data-dsp-row={row.id} onclick={() => dp.show(row.id)} onkeydown={(e) => rowKey(e, row)}>
                      <span class="td name" role="cell">
                        <span class="name-line"><span class="name-txt" title={row.name}>{row.name}</span>{#if row.raw}<span class="raw" title={T.rawTip}>{T.raw}</span>{/if}</span>
                        {#if row.line}<span class="lin" title={row.line}>{row.line}</span>{/if}
                        {#if row.src || !row.reference.muted || row.placeNote}
                          {@const sub = [row.src, row.placeNote, ...(row.reference.muted ? [] : [row.reference.text])].filter(Boolean).join(' · ')}
                          <!-- where its copy is (both places holding data: "in this browser", "in <folder>"); the Reference
                               column joins this line where it is hidden (narrow) -->
                          <span class="sub" class:ref-only={!row.src && !row.placeNote} title={sub}>{row.src}{#if row.placeNote}<span data-dsp-place>{row.src ? ' · ' : ''}{row.placeNote}</span>{/if}{#if !row.reference.muted}<span class="subref">{row.src || row.placeNote ? ' · ' : ''}{row.reference.text}</span>{/if}</span>
                        {/if}
                        {#if err}<span class="row-err" role="alert" title={err} data-dsp-row-error>{err}</span>{/if}
                      </span>
                      <span class="td num sc-num" role="cell">{row.shape ? `${fmtInt(row.shape[0])} × ${fmtInt(row.shape[1])}` : '—'}</span>
                      <span class="td" class:muted={row.species.muted} role="cell" title={row.species.tip}><span class="ell">{row.species.text}</span></span>
                      <span class="td ref" class:muted={row.reference.muted} role="cell" title={row.reference.tip}><span class="ell">{row.reference.text}</span></span>
                      {#if ld}
                        <span class="td tags loading sc-num" role="cell" data-dsp-status data-dsp-loading><Icon name="loader-circle" size={14} spin /><span class="ell">{START_TEXT.loading(ld.done, ld.total)}</span></span>
                      {:else}
                        <span class="td tags" class:warn={warnStatus(row.status)} role="cell" title={statusTags(row.status, row.unsavedShown).map((t) => t.label).join(' · ')} data-dsp-status>{@render tags(row)}</span>
                      {/if}
                      <span class="td when sc-num" role="cell">{whenText(row.opened)}</span>
                      <span class="td act" role="cell" data-dsp-menu>
                        <button
                          type="button"
                          class="btn btn-sm"
                          data-sc="btn-secondary"
                          data-dsp-act
                          disabled={gone}
                          title={gone ? PLACE_TEXT.folderNotFound : err ? undefined : (act.label === T.load || act.label === T.switchTo) && datasets.loadingNow ? datasets.loadingNow : act.short !== act.label ? act.label : undefined}
                          onclick={(e) => (e.stopPropagation(), act.run())}>{err ? START_TEXT.retry : act.short}</button
                        >
                        <span class="rel">
                          <button type="button" class="more" data-sc="btn-icon" aria-label={T.rowMenu(row.name)} title={T.moreActions} aria-haspopup="menu" aria-expanded={dp.menu === row.id} onclick={(e) => (e.stopPropagation(), dp.toggleMenu(row.id))}>
                            <Icon name="ellipsis" size={16} />
                          </button>
                          {#if dp.menu === row.id}{@render menuList(dp.menuItems(row), T.rowMenu(row.name))}{/if}
                        </span>
                      </span>
                    </div>
                  {/each}
                {/if}
              </div>
            {/each}
          </div>
        </div>
      {/if}
    {/if}
  </div>
{/if}

{#if conf}
  <div class="scrim" role="presentation">
    <div class="dialog" role="alertdialog" aria-modal="true" aria-label={conf.title} data-dsp-confirm>
      <h2>{conf.title}</h2>
      {#if conf.line}<p>{conf.line}</p>{/if}
      <div class="foot" bind:this={confFoot}>
        {#each conf.buttons as b (b.label)}
          <button type="button" class="btn" data-sc={b.kind === 'primary' ? 'btn-primary' : b.kind === 'danger' ? 'btn-danger' : 'btn-secondary'} onclick={b.run}>{b.label}</button>
        {/each}
      </div>
    </div>
  </div>
{/if}
{#if dp.picker}<ColumnPicker />{/if}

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
  }
  .head {
    flex: 0 0 auto;
    box-sizing: border-box;
    height: 52px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-4);
    padding: 0 var(--sc-s-5);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h1 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .acts {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .more {
    flex: 0 0 auto;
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
  .more.boxed {
    border: 1px solid var(--sc-line);
    background: var(--sc-surface);
  }
  .more.boxed:hover {
    background: var(--sc-surface-2);
  }
  .btn-sm {
    font-size: var(--sc-fs-sm);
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
    font-size: var(--sc-fs-md);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .mitem:hover:not(:disabled) {
    background: var(--sc-surface-2);
  }
  .mitem:disabled {
    color: var(--sc-muted);
    cursor: default;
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
  .tools {
    flex: 0 0 auto;
    box-sizing: border-box;
    min-height: 48px;
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    padding: var(--sc-s-2) var(--sc-s-5);
  }
  .filter {
    width: 240px;
    height: var(--sc-h-sm);
    font-size: var(--sc-fs-sm);
  }
  .segs {
    display: flex;
    flex: 0 0 auto;
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1-5);
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-3);
    border: 0;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .seg + .seg {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg.on {
    background: var(--sc-accent-soft);
    color: var(--sc-accent-ink);
  }
  .num {
    color: var(--sc-muted);
  }
  .grow {
    flex: 1 1 auto;
  }
  .hint-left {
    color: var(--sc-warn-ink);
  }
  .hint-left.full {
    color: var(--sc-danger-ink);
  }
  .store.lines {
    flex-direction: column;
    align-items: flex-end;
  }
  .place-band {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: 0 var(--sc-s-5) var(--sc-s-2);
  }
  .store {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--sc-s-half);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    font-size: inherit;
    cursor: pointer;
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-12) var(--sc-s-5);
    color: var(--sc-muted);
  }
  .empty h2 {
    margin: 0;
    color: var(--sc-ink);
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .empty p {
    margin: 0;
  }
  .scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .table {
    display: flex;
    flex-direction: column;
  }
  /* Mockups 2026-12-24: fixed columns, Name takes the rest; the actions column is always reserved */
  .tr {
    display: grid;
    grid-template-columns: minmax(240px, 1fr) 136px 168px 192px 184px var(--sc-w-col-md) 136px;
    align-items: center;
    column-gap: var(--sc-s-3);
    box-sizing: border-box;
    padding: 0 var(--sc-s-5);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .head-row {
    position: sticky;
    top: 0;
    z-index: 2;
    height: 36px;
    background: var(--sc-surface);
    border-top: 1px solid var(--sc-line-soft);
    border-bottom-color: var(--sc-line);
  }
  .th {
    min-width: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .th.num,
  .td.num {
    text-align: right;
    justify-content: flex-end;
  }
  .thb {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  .sec {
    display: flex;
    align-items: center;
    box-sizing: border-box;
    height: 36px;
    padding: 0 var(--sc-s-2);
    border-bottom: 1px solid var(--sc-line-soft);
    background: var(--sc-surface-2);
  }
  .sec-cell {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    padding-left: var(--sc-s-3);
  }
  .sec-btn {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1-5);
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    cursor: pointer;
  }
  .chev {
    display: inline-flex;
    transition: transform var(--sc-dur-1) var(--sc-ease);
  }
  .chev.shut {
    transform: rotate(-90deg);
  }
  .sec-num {
    color: var(--sc-muted);
    font-weight: var(--sc-fw-regular);
  }
  .sec-empty {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  /* the Open section's "Open…" beside "No datasets open": its size */
  .link.sec-open {
    font-size: var(--sc-fs-sm);
  }
  .row {
    min-height: 56px;
    cursor: pointer;
  }
  .row:hover,
  .row:focus-visible {
    background: var(--sc-surface-2);
  }
  .row:focus-visible {
    outline: 2px solid var(--sc-focus);
    outline-offset: -2px;
  }
  .td {
    min-width: 0;
    display: flex;
    align-items: center;
    overflow: hidden;
  }
  .ell {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .muted {
    color: var(--sc-muted);
  }
  .name {
    flex-direction: column;
    align-items: stretch;
    justify-content: center;
    gap: var(--sc-s-half);
    padding: var(--sc-s-2) 0;
  }
  .name-line {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1-5);
    min-width: 0;
  }
  .name-txt {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-medium);
  }
  .raw {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    height: 18px;
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
  }
  .lin {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
  }
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .tags {
    flex-wrap: nowrap;
    gap: var(--sc-s-1-5);
  }
  .tags.loading {
    gap: var(--sc-s-1);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .row-err {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--sc-danger);
    font-size: var(--sc-fs-sm);
  }
  .tag {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-width: 0;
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
  .when {
    padding: 0 var(--sc-s-1-5);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .subref,
  .sub.ref-only {
    display: none;
  }
  /* narrow: the Reference column joins the name's sub-line */
  @media (max-width: 1359px) {
    .tr {
      grid-template-columns: minmax(240px, 1fr) 136px 168px 184px var(--sc-w-col-md) 136px;
    }
    .ref {
      display: none;
    }
    .subref {
      display: inline;
    }
    .sub.ref-only {
      display: block;
    }
  }
  .act {
    justify-content: flex-end;
    gap: var(--sc-s-1);
    overflow: visible;
    visibility: hidden;
  }
  .row:hover .act,
  .row:focus-within .act,
  .row.menu-open .act,
  .row.failed .act {
    visibility: visible;
  }
  .rel {
    position: relative;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sc-scrim);
  }
  .dialog {
    width: 480px;
    max-width: calc(100vw - var(--sc-s-8));
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-5);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-3);
  }
  .dialog h2 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .dialog p {
    margin: 0;
    color: var(--sc-ink-2);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding-top: var(--sc-s-3);
  }
</style>
