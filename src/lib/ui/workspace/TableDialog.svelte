<!-- Choose a table (LayoutB.dc.html dialog, Attach Metadata > Browse…): a browser for table files. Top: the Source
     select in groups (Server: Server files with a kernel, its host the tooltip; Web: "URL": one field
     "Table URL", Enter uses it; S3: the configured buckets, "Other bucket…"; it opens on Server files with a kernel, else on URL) and a Filter; below, the breadcrumb with a "Dataset folder" tag
     or link, then Name, Size and Modified. Folders open on click; a table file (csv, tsv, txt, gz, xlsx) is selected by
     a click and used by a double click; other files are listed greyed out. Cancel, or Use table (off until a table is
     selected). From a step's file field or Settings → Files (the Files library): `accept` (the files that can be
     picked: the field's kind's, or any), `title`, `useLabel`, `noneLabel`. A credentialed bucket: the lock over the select, its key's last four in the option; one whose credentials
     were not kept lists as "Credentials not kept" with Reconnect. Other bucket has "Connect with credentials" next to
     List. State: state/tablebrowser.svelte.ts. -->
<script lang="ts">
  /** a .zarr store under a Files field: the right kind, but a folder (the library holds single files) */
  const ZARR_TIP = '.zarr is a folder · Files holds single files, use .h5ad';
  import { onMount } from 'svelte';
  import { fmtSize } from '../../state/clock.svelte';
  import { s3connect } from '../../state/s3connect.svelte';
  import { errorPanel, RECONNECT_PANEL, type ErrorPanel } from '../../state/s3list.svelte';
  import { TableBrowser, type TableChoice } from '../../state/tablebrowser.svelte';
  import type { S3Location } from '../../storage/s3';
  import type { TableRow } from '../../storage/s3conn';
  import Icon from '../Icon.svelte';

  let {
    origin,
    serverDir = null,
    tableUrl = null,
    accept = undefined,
    title = 'Choose a table',
    useLabel = 'Use table',
    noneLabel = 'No tables in this folder',
    onuse,
    onclose,
  }: {
    origin: S3Location | null;
    serverDir?: string | null;
    tableUrl?: string | null;
    accept?: (name: string) => boolean;
    title?: string;
    useLabel?: string;
    noneLabel?: string;
    onuse: (c: TableChoice) => void;
    onclose: () => void;
  } = $props();

  // a dialog is opened for one origin: the browser starts there
  // svelte-ignore state_referenced_locally
  const b = new TableBrowser(origin, serverDir, tableUrl, accept);
  onMount(() => b.start());

  const tbl = $derived(b.table);
  const err = $derived(b.error);
  const listed = $derived(b.state === 'listed' && (b.mode === 'server' ? b.loaded > 0 : !(b.loaded === 0 && !b.loc?.prefix)));
  /** Footer states of a listed folder */
  const noTables = $derived(listed && !tbl.hasLive);
  const noMatch = $derived(listed && tbl.hasLive && tbl.rows.length === 0);
  const idle = $derived(b.mode === 's3' && b.other && b.status === 'idle');
  const panel = $derived.by((): ErrorPanel | { icon: 'folder-open'; title: string; sub: string; paste: boolean; reconnect?: boolean } | null => {
    if (b.mode === 'server') {
      const e = b.serverError;
      if (e) return { icon: e.icon, title: e.title, sub: '', paste: false };
      if (b.state === 'listed' && b.loaded === 0) return { icon: 'folder-open' as const, title: 'Folder is empty', sub: '', paste: false };
      return null;
    }
    if (b.status === 'reconnect') return RECONNECT_PANEL;
    if (b.status === 'error' && err) return errorPanel(err, b.loc);
    if (b.status === 'listed' && b.loaded === 0 && !b.loc?.prefix) return { icon: 'folder-open' as const, title: 'Bucket is empty', sub: '', paste: false };
    return null;
  });
  const hint = $derived(b.selected);

  let dlg: HTMLDivElement;
  onMount(() => dlg?.focus());

  function use(key = b.sel) {
    const c = b.choose(key);
    if (c) onuse(c);
  }

  function rowClick(r: TableRow) {
    b.click(r);
  }
  function rowKey(e: KeyboardEvent, r: TableRow) {
    if (e.key === 'Enter' && r.kind === 'file' && r.live) {
      e.preventDefault();
      if (b.sel === r.key) use(r.key);
      else b.click(r);
    }
  }

  function urlKey(e: KeyboardEvent) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    use();
  }

  function fieldKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void b.list();
    }
  }

  // capture phase on window: runs before the floating inspector's Escape, and stops it there
  function winKey(e: KeyboardEvent) {
    if (s3connect.form) return; // the Connect dialog above closes first
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onclose();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

<div class="scrim">
  <div bind:this={dlg} class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-s3-table-title" tabindex="-1">
    <div class="head">
      <h2 id="sc-s3-table-title">{title}</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={onclose}>
        <Icon name="x" size={16} />
      </button>
    </div>
    <div class="body">
      <div class="fields">
        <label class="lbl grow">
          Source
          <span class="selwrap">
            <select name="table-source" class="field" class:locked={b.locked} data-sc="field" aria-label="Source" title={b.sourceTitle || undefined} value={b.bucket} onchange={(e) => b.pickBucket(e.currentTarget.value)}>
              {#each b.groups as g (g.label)}
                <optgroup label={g.label}>
                  {#each g.options as o (o.value)}<option value={o.value} title={o.title}>{o.label}</option>{/each}
                </optgroup>
              {/each}
            </select>
            {#if b.locked}<Icon name="lock" size={16} style="color:var(--sc-muted);position:absolute;left:8px;top:8px;pointer-events:none" />{/if}
          </span>
        </label>
        {#if b.state === 'listed'}
          <span class="search">
            <input name="table-filter" class="field" data-sc="field" type="search" placeholder="Filter" aria-label="Filter this folder" bind:value={b.q} />
            <Icon name="search" size={16} style="color:var(--sc-muted);position:absolute;left:8px;top:8px" />
          </span>
        {/if}
      </div>

      {#if b.mode === 'url'}
        <label class="lbl">
          Table URL
          <input
            name="table-url"
            class="field mono"
            data-sc="field"
            type="url"
            placeholder="https://…/metadata.csv"
            spellcheck="false"
            aria-invalid={b.urlError ? true : undefined}
            bind:value={b.urlText}
            onblur={() => (b.urlTouched = true)}
            onkeydown={urlKey}
          />
        </label>
        {#if b.urlError}<p class="alert" role="alert">{b.urlError}</p>{:else}<p class="cap">csv, tsv, txt, gz or xlsx</p>{/if}
      {:else if b.other}
        <div class="fields">
          {#if b.otEpOpen}
            <label class="lbl grow">
              Endpoint
              <input name="table-endpoint" class="field mono" data-sc="field" type="url" placeholder="https://s3.example.org" spellcheck="false" bind:value={b.otEp} onkeydown={fieldKey} />
            </label>
          {/if}
          <label class="lbl grow">
            Other bucket
            <input name="table-uri" class="field mono" data-sc="field" type="text" placeholder="s3://bucket/prefix" spellcheck="false" bind:value={b.otName} onkeydown={fieldKey} />
          </label>
          <button type="button" class="btn" data-sc="btn-secondary" onclick={() => void b.list()}>List</button>
          <button type="button" class="btn" data-sc="btn-secondary" onclick={() => b.connect()}>Connect with credentials</button>
        </div>
        <button type="button" class="btn btn-sm disc" data-sc="btn-quiet" aria-expanded={b.otEpOpen} onclick={() => (b.otEpOpen = !b.otEpOpen)}>
          <Icon name={b.otEpOpen ? 'chevron-down' : 'chevron-right'} size={16} />
          S3-compatible endpoint
        </button>
        {#if b.formError}<p class="alert" role="alert">{b.formError}</p>{/if}
      {:else if b.mode === 'server' ? b.sv.status !== 'idle' : b.loc}
        <div class="crumbbar">
          <nav aria-label="Breadcrumb" class="crumbs">
            <ol>
              {#each b.crumbs as c, i (c.prefix)}
                {@const cur = i === b.crumbs.length - 1}
                <li>
                  {#if i > 0}<span class="sep" aria-hidden="true">/</span>{/if}
                  <button type="button" class="btn crumb" data-sc="btn-quiet" aria-current={cur ? 'page' : undefined} disabled={cur} onclick={() => b.go(c.prefix)}>
                    {c.label}
                  </button>
                </li>
              {/each}
            </ol>
          </nav>
          {#if b.atDataset}
            <span class="tag"><Icon name="folder" size={16} />Dataset folder</span>
          {:else if b.datasetLink}
            <button type="button" class="btn btn-sm link" data-sc="btn-quiet" onclick={() => b.goDataset()}><Icon name="folder" size={16} />Dataset folder</button>
          {/if}
        </div>
      {/if}

      {#if listed}
        <div role="table" aria-label={b.mode === 'server' ? 'Server listing' : 'Bucket listing'} class="table">
          <div role="row" class="grid head-row">
            <span role="columnheader">Name</span><span role="columnheader" class="r">Size</span><span role="columnheader">Modified</span>
          </div>
          <div role="rowgroup" class="rows">
            {#if noTables}<p class="none">{noneLabel}</p>{/if}
            {#if noMatch}<p class="none">No matches in this folder</p>{/if}
            {#each tbl.rows as r (r.kind + r.key)}
              {@const sel = r.kind === 'file' && b.sel === r.key}
              {@const zarr = !!accept && r.kind === 'dir' && /\.zarr$/i.test(r.name)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <div
                role="row"
                tabindex="-1"
                class="grid row"
                class:live={r.live && !zarr}
                class:sel
                data-sc={r.live && !zarr ? 'row' : undefined}
                aria-selected={r.kind === 'file' && r.live ? sel : undefined}
                title={zarr ? ZARR_TIP : undefined}
                onclick={() => !zarr && rowClick(r)}
                ondblclick={() => r.kind === 'file' && r.live && use(r.key)}
                onkeydown={(e) => !zarr && rowKey(e, r)}
              >
                <span role="cell" class="namecell">
                  <Icon name={r.kind === 'dir' ? 'folder' : 'file-text'} size={16} style="color:var(--sc-muted)" />
                  {#if r.live && !zarr}
                    <button
                      type="button"
                      class="nm"
                      aria-label={r.kind === 'dir' ? `Open folder ${r.name}` : `${r.name}${r.size != null ? `, ${fmtSize(r.size)}` : ''}`}
                      onclick={(e) => {
                        e.stopPropagation();
                        rowClick(r);
                      }}>{r.name}{r.kind === 'dir' ? '/' : ''}</button
                    >
                  {:else}
                    <span class="nm muted">{r.name}</span>
                  {/if}
                </span>
                <span role="cell" class="r" class:faint={!r.live || zarr}>{r.size != null ? fmtSize(r.size) : ''}</span>
                <span role="cell" class="cap sc-num">{r.modified}</span>
              </div>
            {/each}
          </div>
          <div class="foot">
            <span role="status" class="sc-num">{b.count}</span>
            {#if b.next}
              <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={b.loadingMore} onclick={() => b.loadMore()}>Load more</button>
            {/if}
          </div>
        </div>
      {:else if b.state === 'listing'}
        <div role="status" aria-label="Listing" class="table">
          <span class="listing"><Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />Listing…</span>
          {#each [62, 48, 70, 40] as w (w)}
            <div aria-hidden="true" class="grid srow"><span class="bar1" style="width:{w}%"></span><span class="bar1" style="width:70%"></span><span class="bar1" style="width:70%"></span></div>
          {/each}
        </div>
      {:else if idle}
        <p class="none">Enter a bucket name</p>
      {:else if panel}
        <div role="status" class="panel">
          <span class="pico"><Icon name={panel.icon} size={16} /></span>
          <div class="ptext">
            <strong>{panel.title}</strong>
            {#if panel.sub}<span class="cap sub">{panel.sub}</span>{/if}
            {#if panel.reconnect}
              <span class="recon"><button type="button" class="btn" data-sc="btn-secondary" onclick={() => b.reconnect()}>Reconnect</button></span>
            {/if}
          </div>
        </div>
      {/if}
    </div>
    <div class="foot-bar">
      {#if hint}<span class="msg" role="status">{hint.name}{hint.size != null ? ` · ${fmtSize(hint.size)}` : ''}</span>{/if}
      <button type="button" class="btn" data-sc="btn-secondary" onclick={onclose}>Cancel</button>
      <button type="button" class="btn" data-sc="btn-primary" disabled={!b.canUse} onclick={() => use()}>{useLabel}</button>
    </div>
  </div>
</div>

<style>
  .selwrap {
    position: relative;
    display: block;
  }
  .selwrap select {
    width: 100%;
  }
  select.locked {
    padding-left: 30px;
  }
  .recon {
    display: flex;
    margin-top: var(--sc-s-2);
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 96px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 560px;
    max-width: calc(100% - 32px);
    max-height: calc(100% - 144px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    outline: none;
    color: var(--sc-ink);
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    font-size: var(--sc-fs-md);
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--sc-s-2) var(--sc-s-3);
  }
  .lbl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
    min-width: 0;
  }
  .grow {
    flex: 1 1 200px;
  }
  select.field {
    padding-right: 24px;
  }
  .search {
    position: relative;
    display: block;
    flex: 1 1 160px;
    min-width: 0;
  }
  .search .field {
    padding-left: 30px;
  }
  .disc {
    align-self: flex-start;
    margin-left: calc(-1 * var(--sc-s-1));
    padding: 0 var(--sc-s-1);
    color: var(--sc-ink-2);
  }
  .alert {
    margin: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
  .crumbbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1) var(--sc-s-3);
  }
  .crumbs {
    flex: 0 1 auto;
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
  .crumb:disabled {
    background: transparent;
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
    cursor: default;
  }
  .tag {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    box-sizing: border-box;
    height: 20px;
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-accent-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-accent-soft);
    color: var(--sc-accent-ink);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .link {
    margin-left: auto;
    padding: 0 var(--sc-s-2);
    gap: var(--sc-s-1);
    color: var(--sc-link);
  }
  .table {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 72px 92px;
    column-gap: var(--sc-s-4);
  }
  .head-row {
    padding: var(--sc-s-2) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line);
    background: var(--sc-surface-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .r {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .rows {
    max-height: 250px;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .row {
    align-items: center;
    box-sizing: border-box;
    min-height: 40px;
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    color: var(--sc-ink);
  }
  .rows .row:first-child {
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
  .cap {
    color: var(--sc-muted);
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
  .none {
    margin: 0;
    padding: var(--sc-s-4);
    text-align: center;
    color: var(--sc-muted);
  }
  .foot {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    min-height: var(--sc-h-md);
    padding: var(--sc-s-1) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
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
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-ink-2);
  }
  .foot-bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  .msg {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--sc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
