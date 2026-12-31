<!-- S3 tab (Picker.dc.html): the bucket form, recent buckets, and the listing of one folder: breadcrumb, filter, the
     10x mtx bar of an entered folder, the table, Load more. A folder row has no size and no mtx badge (no request per
     folder); a .zarr keeps the badge its name gives. "Connect with credentials" opens the Connect to S3 dialog; a
     credentialed recent bucket shows the lock and its key's last four ("…7Q2F"), or "Reconnect · credentials not kept"
     after a reload when its secret was kept for the session only (the row opens the Reconnect dialog). A row click
     selects into Selected data; a row's Open opens at once (spec open-folders.md, designer call 1). -->
<script lang="ts">
  import { fmtCount } from '../../nb';
  import { fmtInt, fmtSize } from '../../state/clock.svelte';
  import { picker } from '../../state/picker.svelte';
  import { lastUsed, s3, type Recent, type Row } from '../../state/s3.svelte';
  import { s3conn } from '../../state/s3conn.svelte';
  import { s3connect } from '../../state/s3connect.svelte';
  import { errorPanel, RECONNECT_PANEL } from '../../state/s3list.svelte';
  import { keySuffix } from '../../storage/s3auth';
  import { endpointHost } from '../../storage/s3conn';
  import Icon from '../Icon.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { openSelected } from './SelectedData.svelte';

  const rows = $derived(s3.rows);
  const bar = $derived(s3.bar);
  const err = $derived(s3.error);
  const loc = $derived(s3.loc);
  const crumbs = $derived(s3.crumbs);
  const atRoot = $derived(!loc?.prefix);

  const help = $derived(
    s3.epOpen
      ? 'For S3-compatible storage (MinIO, Ceph, R2) · public buckets, or Connect with credentials'
      : 's3://bucket/prefix, https://host/bucket/prefix or https://bucket.host/prefix · public buckets, or Connect with credentials',
  );

  const count = $derived(
    `${s3.q.trim() ? `${fmtInt(rows.length)} of ` : ''}${fmtCount(s3.loaded, 'item')}${s3.next ? ' · more in bucket' : ''}`,
  );

  /** Panel states: the listing failed, or it came back empty. */
  const panel = $derived.by(() => {
    if (s3.status === 'reconnect') return RECONNECT_PANEL;
    if (s3.status === 'error' && err) return errorPanel(err, loc);
    if (s3.status === 'listed' && s3.loaded === 0) {
      return { icon: 'folder-open' as const, title: atRoot ? 'Bucket is empty' : 'No files in this folder', sub: '', paste: false, reconnect: false };
    }
    return null;
  });

  let objUrl = $state('');

  const hostOf = (r: Recent) => endpointHost(r.endpoint, r.bucket);
  const recentLabel = (r: Recent) => r.bucket + (r.prefix ? `/${r.prefix.replace(/\/+$/, '')}` : '');

  const isCurrent = (r: Recent) => !!loc && loc.bucket === r.bucket && s3.status !== 'idle';
  /** a recent bucket's credentials: the key ID, and whether its secret is gone */
  const credOf = (r: Recent) => {
    const a = s3conn.find(r)?.auth;
    return a ? { key: keySuffix(a.keyId), lost: s3conn.isLost(r) } : null;
  };
  /** a lost one lists into its Reconnect panel and opens the dialog */
  function openRecent(r: Recent) {
    s3.listRecent(r);
    if (s3conn.isLost(r)) s3.reconnect();
  }
  function connectNew() {
    s3connect.open({ mode: 'new', done: (l) => void s3.open(l) });
  }

  function onRow(r: Row) {
    if (r.kind === 'dir' && !r.zarr) s3.go(r.key);
    else if (r.openable) s3.select(r);
  }
  /** a row's Open: at once (the size check, then the load), as on This computer; the row itself only selects */
  function openNow(e: Event, r: Row) {
    e.stopPropagation();
    s3.select(r);
    openSelected();
  }
  /** one load at a time: a row's Open is off while a dataset opens or loads */
  const loading = $derived(dataset.opening ? `Loading ${dataset.opening.name}` : datasets.loadingNow || (dataset.pending ? `Loading ${dataset.pending.staged.name}` : ''));
  function enter(e: Event, r: Row) {
    e.stopPropagation();
    onRow(r);
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') s3.list();
  }
  function openObject() {
    const u = objUrl.trim();
    if (u) picker.useUrl(u);
  }
</script>

<div class="form">
  <div class="fields">
    {#if !s3.epOpen}
      <label class="lbl grow">
        Bucket
        <input name="picker-s3-uri" class="field mono" data-sc="field" type="text" placeholder="s3://bucket/prefix" spellcheck="false" bind:value={s3.input} onkeydown={onKey} />
      </label>
    {:else}
      <label class="lbl ep">
        Endpoint
        <input name="picker-s3-endpoint" class="field mono" data-sc="field" type="url" placeholder="https://s3.example.org" spellcheck="false" bind:value={s3.epUrl} onkeydown={onKey} />
      </label>
      <label class="lbl bk">
        Bucket
        <input name="picker-s3-bucket" class="field mono" data-sc="field" type="text" placeholder="bucket-name" spellcheck="false" bind:value={s3.epBucket} onkeydown={onKey} />
      </label>
      <label class="lbl pre">
        <span>Prefix <span class="opt">· optional</span></span>
        <input name="picker-s3-prefix" class="field mono" data-sc="field" type="text" placeholder="folder/" spellcheck="false" bind:value={s3.epPrefix} onkeydown={onKey} />
      </label>
    {/if}
    <button type="button" class="btn" data-sc="btn-secondary" onclick={() => s3.list()}>List</button>
    <button type="button" class="btn" data-sc="btn-ghost" onclick={connectNew}>
      <Icon name="key-round" size={16} />
      Connect with credentials
    </button>
  </div>
  <div class="disc">
    <button type="button" class="btn btn-sm" data-sc="btn-quiet" aria-expanded={s3.epOpen} onclick={() => (s3.epOpen = !s3.epOpen)}>
      <Icon name={s3.epOpen ? 'chevron-down' : 'chevron-right'} size={16} />
      S3-compatible endpoint
    </button>
    <span class="cap">{help}</span>
  </div>
  {#if s3.formError}
    <p class="notice danger" role="alert">
      <Icon name="x" size={16} style="color:var(--sc-danger);margin-top:2px" />
      <span>{s3.formError}</span>
    </p>
  {/if}
</div>

{#if s3.recents.length}
  <div class="recent">
    <span id="recent-label" class="cap strong">Recent</span>
    <ul aria-labelledby="recent-label">
      {#each s3.recents as r (r.endpoint + r.bucket + r.prefix)}
        {@const cred = credOf(r)}
        <li>
          <button
            type="button"
            class="rbtn"
            data-sc="row"
            aria-current={isCurrent(r)}
            class:cur={isCurrent(r)}
            aria-label="List {r.bucket} at {hostOf(r)}, last used {lastUsed(r.at)}"
            onclick={() => openRecent(r)}
          >
            <span class="lockname">
              {#if cred}<Icon name="lock" size={16} style="color:var(--sc-muted)" />{/if}
              <span class="mono name">{recentLabel(r)}</span>
            </span>
            <span class="mono cap">{hostOf(r)}</span>
            {#if cred && !cred.lost}<span class="mono cap">{cred.key}</span>{/if}
            <span class="grow"></span>
            {#if cred?.lost}<span class="cap lost">Reconnect · credentials not kept</span>{:else}<span class="cap">{lastUsed(r.at)}</span>{/if}
          </button>
          <button type="button" class="icon-btn sm" data-sc="btn-icon" aria-label="Remove {r.bucket} from recent" title="Remove from recent" onclick={() => s3.removeRecent(r)}>
            <Icon name="x" size={16} style="color:var(--sc-muted)" />
          </button>
        </li>
      {/each}
    </ul>
  </div>
{/if}

{#if s3.status !== 'idle'}
  <div class="crumbbar">
    <nav aria-label="Breadcrumb" class="crumbs">
      <ol>
        {#each crumbs as c, i (c.prefix)}
          {@const cur = i === crumbs.length - 1}
          <li>
            {#if i > 0}<span class="sep" aria-hidden="true">/</span>{/if}
            <button type="button" class="btn crumb" class:cur data-sc="btn-quiet" aria-current={cur ? 'page' : undefined} disabled={cur} onclick={() => s3.go(c.prefix)}>
              {c.label}
            </button>
          </li>
        {/each}
      </ol>
    </nav>
    {#if s3.status === 'listed'}
      <span class="catalog"><Icon name="info" size={16} style="color:var(--sc-muted)" />Name, size and date only</span>
      <span class="search">
        <input name="picker-s3-filter" class="field" data-sc="field" type="search" placeholder="Filter" aria-label="Filter this page" bind:value={s3.q} />
        <Icon name="search" size={16} style="color:var(--sc-muted);position:absolute;left:8px;top:8px" />
      </span>
    {/if}
  </div>
{/if}

{#if s3.status === 'listed' && s3.loaded > 0}
  {#if bar}
    <div class="bar" class:on={s3.hereSelected} role="group" aria-label="This folder">
      <Icon name="folder" size={16} style="color:var(--sc-muted)" />
      <strong>{bar.text}</strong>
      <span class="dot" aria-hidden="true">·</span>
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-pressed={s3.hereSelected} onclick={() => s3.selectHere()}>{bar.action}</button>
    </div>
  {/if}
  <div class="scroll">
    <div role="table" aria-label="Bucket listing" aria-rowcount={s3.loaded} class="table">
      <div role="row" class="head grid">
        <span role="columnheader">Name</span><span role="columnheader">Format</span><span role="columnheader" class="r">Size</span><span role="columnheader">Modified</span>
        <span role="columnheader"><span class="visually-hidden">Actions</span></span>
      </div>
      <div role="rowgroup" class="body">
        {#each rows as r (r.kind + r.key)}
          {@const live = r.kind === 'dir' || r.openable}
          {@const sel = s3.isSelected(r)}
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
                    s3.go(r.key);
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
    <div class="foot">
      <span role="status" class="sc-num">{count}</span>
      {#if s3.next}
        <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={s3.loadingMore} onclick={() => s3.loadMore()}>Load more</button>
      {/if}
    </div>
  </div>
{/if}

{#if s3.status === 'listing'}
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
      {#if panel.reconnect}
        <span class="recon"><button type="button" class="btn" data-sc="btn-secondary" onclick={() => s3.reconnect()}>Reconnect</button></span>
      {/if}
      {#if panel.paste}
        <label class="lbl paste">
          Paste an object URL
          <span class="prow">
            <input name="picker-s3-object-url" class="field mono" data-sc="field" type="url" placeholder="https://host/bucket/data.h5ad" spellcheck="false" bind:value={objUrl} onkeydown={(e) => e.key === 'Enter' && openObject()} />
            <button type="button" class="btn" data-sc="btn-secondary" onclick={openObject}>Open</button>
          </span>
        </label>
      {/if}
    </div>
  </div>
{/if}

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-2) var(--sc-s-3);
    align-items: flex-end;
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
    flex: 1 1 320px;
  }
  .ep {
    flex: 2 1 240px;
  }
  .bk {
    flex: 1 1 150px;
  }
  .pre {
    flex: 1 1 130px;
  }
  .opt {
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  .btn[data-sc~='btn-ghost'] {
    background: transparent;
    color: var(--sc-ink);
  }
  .disc {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1) var(--sc-s-3);
  }
  .disc .btn {
    margin-left: calc(-1 * var(--sc-s-1));
    padding: 0 var(--sc-s-1);
    color: var(--sc-ink-2);
  }
  .recent {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .strong {
    font-weight: var(--sc-fw-semibold);
  }
  .recent ul {
    display: flex;
    flex-direction: column;
  }
  .recent li {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .recent li + li {
    border-top: 1px solid var(--sc-line-soft);
  }
  .rbtn {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: var(--sc-s-1) var(--sc-s-3);
    min-height: var(--sc-h-md);
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .rbtn.cur {
    background: var(--sc-accent-soft);
  }
  .rbtn .name {
    font-weight: var(--sc-fw-semibold);
    overflow-wrap: anywhere;
  }
  .lockname {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-width: 0;
    align-self: center;
  }
  .cap.lost {
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .recon {
    display: flex;
    margin-top: var(--sc-s-2);
  }
  .icon-btn.sm {
    width: var(--sc-h-sm);
    height: var(--sc-h-sm);
  }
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
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2) var(--sc-s-3);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    border: 1px solid var(--sc-line-soft);
    background: var(--sc-surface-2);
  }
  .bar.on {
    border-color: var(--sc-accent);
    background: var(--sc-accent-soft);
  }
  .dot {
    color: var(--sc-faint);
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
  .paste {
    margin-top: var(--sc-s-2);
  }
  .prow {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  .prow .field {
    flex: 1 1 320px;
    width: auto;
  }
</style>
