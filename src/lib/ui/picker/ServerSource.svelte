<!-- Server files tab (Picker.dc.html, Jupyter kernel): the S3 listing's layout for one folder of the Jupyter server
     (state/serverFiles.svelte.ts): breadcrumb from the server ("localhost:8888"), "Files on the Jupyter server", the
     filter, the table (folders, format badges, sizes, dates; Open, and Browse for a .zarr). Before a kernel is connected:
     the panel "Not connected". A row click selects into Selected data; a row's Open opens at once (spec open-folders.md,
     designer call 1). -->
<script lang="ts">
  import { fmtInt, fmtSize } from '../../state/clock.svelte';
  import { fmtCount } from '../../nb';
  import { serverFiles, type ServerRow } from '../../state/serverFiles.svelte';
  import Icon from '../Icon.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { openSelected } from './SelectedData.svelte';

  const rows = $derived(serverFiles.rows);
  const crumbs = $derived(serverFiles.crumbs);
  const connected = $derived(serverFiles.connected);

  $effect(() => {
    if (connected && serverFiles.status === 'idle') void serverFiles.list('');
  });

  const count = $derived(`${serverFiles.q.trim() ? `${fmtInt(rows.length)} of ` : ''}${fmtCount(serverFiles.loaded, 'item')}`);

  const panel = $derived.by(() => {
    if (!connected) return { icon: 'circle-slash' as const, title: 'Not connected', sub: 'Connect under Backend to list the server files' };
    if (serverFiles.status === 'error') return { icon: 'circle-x' as const, title: serverFiles.error, sub: '' };
    if (serverFiles.status === 'listed' && serverFiles.loaded === 0) return { icon: 'folder-open' as const, title: 'No files in this folder', sub: '' };
    return null;
  });

  function onRow(r: ServerRow) {
    if (r.kind === 'dir' && !r.zarr) serverFiles.go(r.path);
    else if (r.openable) serverFiles.select(r);
  }
  /** a row's Open: at once (the size check, then the load), as on This computer; the row itself only selects */
  function openNow(e: Event, r: ServerRow) {
    e.stopPropagation();
    serverFiles.select(r);
    openSelected();
  }
  /** one load at a time: a row's Open is off while a dataset opens or loads */
  const loading = $derived(dataset.opening ? `Loading ${dataset.opening.name}` : datasets.loadingNow || (dataset.pending ? `Loading ${dataset.pending.staged.name}` : ''));
  function enter(e: Event, r: ServerRow) {
    e.stopPropagation();
    onRow(r);
  }
</script>

{#if connected && serverFiles.status !== 'idle'}
  <div class="crumbbar">
    <nav aria-label="Breadcrumb" class="crumbs">
      <ol>
        {#each crumbs as c, i (c.path)}
          {@const cur = i === crumbs.length - 1}
          <li>
            {#if i > 0}<span class="sep" aria-hidden="true">/</span>{/if}
            <button type="button" class="btn crumb" class:cur data-sc="btn-quiet" aria-current={cur ? 'page' : undefined} disabled={cur} onclick={() => serverFiles.go(c.path)}>
              {c.label}
            </button>
          </li>
        {/each}
      </ol>
    </nav>
    {#if serverFiles.status === 'listed'}
      <span class="catalog"><Icon name="info" size={16} style="color:var(--sc-muted)" />Files on the Jupyter server</span>
      <span class="search">
        <input name="picker-server-filter" class="field" data-sc="field" type="search" placeholder="Filter" aria-label="Filter this page" bind:value={serverFiles.q} />
        <Icon name="search" size={16} style="color:var(--sc-muted);position:absolute;left:8px;top:8px" />
      </span>
    {/if}
  </div>
{/if}

{#if connected && serverFiles.status === 'listed' && serverFiles.loaded > 0}
  <div class="scroll">
    <div role="table" aria-label="Server files" aria-rowcount={serverFiles.loaded} class="table">
      <div role="row" class="head grid">
        <span role="columnheader">Name</span><span role="columnheader">Format</span><span role="columnheader" class="r">Size</span><span role="columnheader">Modified</span>
        <span role="columnheader"><span class="visually-hidden">Actions</span></span>
      </div>
      <div role="rowgroup" class="body">
        {#each rows as r (r.kind + r.path)}
          {@const live = r.kind === 'dir' || r.openable}
          {@const sel = serverFiles.isSelected(r)}
          <div
            role="row"
            tabindex="-1"
            class="grid row"
            class:live
            class:sel
            data-sc={live ? 'row' : undefined}
            aria-selected={sel}
            onclick={() => onRow(r)}
            onkeydown={(e) => e.key === 'Enter' && onRow(r)}
          >
            <span role="cell" class="namecell">
              <Icon name={r.kind === 'dir' ? 'folder' : 'file-text'} size={16} style="color:var(--sc-muted)" />
              {#if live}
                <button type="button" class="nm" aria-label={r.kind === 'dir' && !r.zarr ? `Open folder ${r.name}` : `${r.name}, ${r.badge}${r.size ? `, ${fmtSize(r.size)}` : ''}`} onclick={(e) => enter(e, r)}>
                  {r.name}{r.kind === 'dir' ? '/' : ''}
                </button>
              {:else}
                <span class="nm muted">{r.name}</span>
              {/if}
            </span>
            <span role="cell">{#if r.badge}<span class="badge" class:zarr={r.zarr}>{r.badge}</span>{/if}</span>
            <span role="cell" class="r sc-num" class:faint={!live}>{r.size != null ? fmtSize(r.size) : ''}</span>
            <span role="cell" class="cap sc-num">{r.modified}</span>
            <span role="cell" class="acts">
              {#if r.openable}
                <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-label="Open {r.name}" disabled={!!loading} title={loading || undefined} onclick={(e) => openNow(e, r)}>Open</button>
              {/if}
              {#if r.zarr}
                <button
                  type="button"
                  class="btn btn-sm"
                  data-sc="btn-quiet"
                  aria-label="Browse {r.name}"
                  onclick={(e) => {
                    e.stopPropagation();
                    serverFiles.go(r.path);
                  }}>Browse</button
                >
              {/if}
            </span>
          </div>
        {/each}
      </div>
    </div>
    {#if rows.length === 0}
      <p class="none">No matches on this page</p>
    {/if}
    <div class="foot"><span role="status" class="sc-num">{count}</span></div>
  </div>
{/if}

{#if connected && serverFiles.status === 'listing'}
  <div role="status" aria-label="Listing" class="skel">
    <span class="listing"><Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />Listing…</span>
    {#each [62, 48, 70, 40, 56] as w (w)}
      <div aria-hidden="true" class="grid srow">
        <span class="bar1" style="width:{w}%"></span><span class="bar1" style="width:70%"></span><span class="bar1" style="width:70%"></span><span class="bar1" style="width:70%"></span><span></span>
      </div>
    {/each}
  </div>
{/if}

{#if panel}
  <div role="status" class="panel">
    <span class="pico"><Icon name={panel.icon} size={16} /></span>
    <div class="ptext">
      <strong>{panel.title}</strong>
      {#if panel.sub}<span class="cap sub">{panel.sub}</span>{/if}
    </div>
  </div>
{/if}

<style>
  .crumbbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2) var(--sc-s-4);
    padding-top: var(--sc-s-1);
  }
  .crumbs {
    flex: 1 1 240px;
    min-width: 0;
  }
  .crumbs ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .crumbs li {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .sep {
    color: var(--sc-faint);
  }
  .crumb {
    padding: 0 var(--sc-s-1);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-link);
  }
  .crumb.cur,
  .crumb:disabled {
    background: transparent;
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
    cursor: default;
  }
  .catalog {
    flex: 1 1 auto;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .search {
    position: relative;
    display: block;
    flex: 0 1 220px;
    min-width: 160px;
  }
  .search .field {
    padding-left: 30px;
  }
  .scroll {
    overflow-x: auto;
  }
  .table {
    min-width: 760px;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 128px 72px 92px 132px;
    gap: var(--sc-s-2);
  }
  .head {
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line);
    border-bottom: 1px solid var(--sc-line);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .r {
    text-align: right;
  }
  .body {
    max-height: 620px;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .row {
    align-items: center;
    min-height: 44px;
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    color: var(--sc-ink);
  }
  .body .row:first-child {
    border-top: 0;
  }
  .row.live {
    cursor: pointer;
  }
  .row.sel {
    background: var(--sc-accent-soft);
  }
  .faint {
    color: var(--sc-faint);
  }
  .namecell {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .nm {
    display: block;
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
    text-align: left;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .nm.muted {
    cursor: default;
    font-weight: var(--sc-fw-regular);
    color: var(--sc-faint);
  }
  .badge {
    display: inline-block;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 16px;
    padding: 1px 6px;
    border-radius: var(--sc-r-sm);
    white-space: nowrap;
    border: 1px solid var(--sc-line);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
  }
  .badge.zarr {
    border-color: var(--sc-view-line);
    background: var(--sc-view-soft);
    color: var(--sc-view-ink);
  }
  .acts {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .none {
    padding: var(--sc-s-4);
    color: var(--sc-muted);
    text-align: center;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2) var(--sc-s-3);
    min-height: var(--sc-h-md);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .skel {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--sc-line);
  }
  .listing {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    font-size: var(--sc-fs-sm);
    color: var(--sc-run-ink);
  }
  .srow {
    align-items: center;
    height: 40px;
    padding: 0 var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .bar1 {
    display: block;
    height: 10px;
    border-radius: 2px;
    background: var(--sc-surface-sunk);
  }
  .panel {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
    border: 1px solid var(--sc-line-soft);
  }
  .pico {
    display: flex;
    flex: 0 0 auto;
    padding-top: 2px;
    color: var(--sc-muted);
  }
  .ptext {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .sub {
    color: var(--sc-ink-2);
  }
</style>
