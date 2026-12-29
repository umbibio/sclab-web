<!-- Settings > Storage (LayoutB.dc.html "Settings · S3 connections"): the buckets the app lists in the Attach Metadata table
     browser. A bucket you open joins the list (picker, table browser); Add bucket adds one by hand (a name, s3://bucket/prefix
     or a URL; "S3-compatible endpoint" adds the server); "With credentials" opens the Connect to S3 dialog. A row: name,
     endpoint, "Last used …", Remove (at once). A credentialed row: the lock before the name, then the masked key
     ("AKIA…7Q2F"), "Read · write" or "Read only", "Session only" or "Remembered" ("Credentials not kept" once a reload
     dropped a session-only secret); Edit (the dialog prefilled, the secret left empty keeps it) or Reconnect; Remove asks
     first when the credentials are remembered ("Forget credentials for <bucket>?"). State: state/s3conn.svelte.ts.
     Above it, with either backend, "Python runtime" (LayoutB "Runtime cache"): the runtime cache's size on this device,
     whether the browser keeps it, and Clear (state/runtimeStore.svelte.ts). Then "Browser files" (the Files library in
     this browser, spec 2026-12-17: its files are managed in the left panel's Files): "12 files · 84 MB" and "Clear
     browser files" (asks first). -->
<script lang="ts">
  import { runtime } from '../../state/runtime.svelte';
  import { runtimeStore } from '../../state/runtimeStore.svelte';
  import { lastUsed } from '../../state/s3.svelte';
  import { s3conn } from '../../state/s3conn.svelte';
  import { s3connect } from '../../state/s3connect.svelte';
  import { maskKey } from '../../storage/s3auth';
  import { endpointHost, type Connection } from '../../storage/s3conn';
  import Icon from '../Icon.svelte';
  import { browserCopies } from '../../state/browserCopies.svelte';
  import { BROWSER_TEXT } from '../../storage/copies';
  import BrowserUsage from '../datasets/BrowserUsage.svelte';
  import { browserFiles, browserLibFiles, files } from '../../state/files.svelte';
  import { PANEL_TEXT as P } from '../../files';
  import { toasts } from '../../state/toasts.svelte';
  import StoragePlaceRow from './StoragePlaceRow.svelte';

  const rows = $derived(s3conn.list);

  // the browser's Files library: its usage, Clear browser files
  // (Pyodide: browser storage's library even with a folder active, what Clear browser files clears)
  const lib = $derived(runtime.isKernel ? browserFiles() : browserLibFiles);
  $effect(() => {
    void lib.load();
  });
  let clearAsk = $state(false);
  let clearBtn = $state<HTMLButtonElement | null>(null);
  $effect(() => clearBtn?.focus());
  async function doClear() {
    clearAsk = false;
    const n = await lib.clear();
    // the Files page's list (the active library) reads again: it was this one when browser storage is active
    if (lib !== files) void files.load();
    if (n) toasts.push('success', P.cleared(n));
  }

  // the datasets stored in this browser: the same line as the Datasets page's
  $effect(() => {
    void browserCopies.refresh();
  });

  // the runtime cache's size: read when Settings → Storage shows, and again when a runtime download ends
  const downloading = $derived(runtimeStore.downloading);
  $effect(() => {
    if (!downloading) void runtimeStore.refresh();
  });
  const rtStatus = $derived(runtimeStore.status);

  let name = $state('');
  let endpoint = $state('');
  let epOpen = $state(false);
  let err = $state('');

  /** "Last used today", "Last used 12 Nov" */
  const last = (at: number) => `Last used ${lastUsed(at).replace(/^[A-Z]/, (c) => c.toLowerCase())}`;

  function add() {
    if (!name.trim()) return;
    err = s3conn.add(name.trim(), epOpen ? endpoint : '');
    if (!err) {
      name = '';
      endpoint = '';
    }
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      add();
    }
  }

  /** the remembered connection Remove asks about */
  let forget = $state<Connection | null>(null);
  let forgetBtn = $state<HTMLButtonElement | null>(null);
  $effect(() => forgetBtn?.focus());

  function remove(c: Connection) {
    if (c.auth?.remember && !s3conn.isLost(c)) forget = c;
    else s3conn.remove(c);
  }
  function edit(c: Connection) {
    s3connect.open({ mode: s3conn.isLost(c) ? 'reconnect' : 'edit', conn: c });
  }
  function doForget() {
    if (forget) s3conn.remove(forget);
    forget = null;
  }
  function winKey(e: KeyboardEvent) {
    if ((forget || clearAsk) && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      forget = null;
      clearAsk = false;
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

<section aria-labelledby="set-storage">
  <h3 id="set-storage">Storage</h3>
  <!-- first: where new data goes (browser storage or a folder on this computer) -->
  <StoragePlaceRow />
  <h4 id="set-rt">Python runtime</h4>
  <div class="rt" aria-labelledby="set-rt" role="group">
    <div class="rt-text">
      <span class="rt-line sc-num">{runtimeStore.line}</span>
      {#if rtStatus}
        <span class="rt-status">
          {#if rtStatus.kept}<Icon name="shield-check" size={14} style="flex:0 0 auto" />{/if}
          {rtStatus.text}
        </span>
      {/if}
    </div>
    <button
      type="button"
      class="btn btn-sm"
      data-sc={runtimeStore.canClear ? 'btn-secondary' : undefined}
      disabled={!runtimeStore.canClear}
      title={runtimeStore.clearTitle || undefined}
      onclick={() => void runtimeStore.clear()}>Clear</button
    >
  </div>
  <h4 id="set-copies">{BROWSER_TEXT.head}</h4>
  <div class="rt" aria-labelledby="set-copies" role="group">
    <div class="rt-text">
      {#if browserCopies.error}<span class="rt-status">{browserCopies.error}</span>{:else}<BrowserUsage />{/if}
    </div>
  </div>
  <h4 id="set-libfiles">{P.storageHead}</h4>
  <div class="rt" aria-labelledby="set-libfiles" role="group" data-browser-files>
    <div class="rt-text">
      <span class="rt-line sc-num">{lib.list.length ? lib.usage : P.noFiles}</span>
    </div>
    <button type="button" class="btn btn-sm" data-sc={lib.list.length ? 'btn-secondary' : undefined} disabled={!lib.list.length} onclick={() => (clearAsk = true)}>{P.clear}</button>
  </div>
  <h4 id="set-s3">S3 connections</h4>
  <p class="muted">Buckets you open appear here · public buckets need no credentials</p>
  {#if runtime.backend.kind === 'kernel'}
    <!-- a Jupyter kernel: the kernel moves the files, this browser signs (backend/kernel/s3.ts) -->
    <p class="muted">With a kernel, files go between the bucket and the server · credentials stay in this browser</p>
  {/if}
  {#if rows.length}
    <ul aria-labelledby="set-s3" class="list">
      {#each rows as c (c.bucket + c.endpoint)}
        {@const lost = s3conn.isLost(c)}
        <li class="row">
          <span class="namecell">
            {#if c.auth}<Icon name="lock" size={16} style="color:var(--sc-muted)" />{/if}
            <span class="name">{c.bucket}</span>
          </span>
          <span class="ep">{endpointHost(c.endpoint, c.bucket)}</span>
          {#if !c.auth}
            <span class="last sc-num">{last(c.at)}</span>
          {:else if lost}
            <span class="parts"><span class="mut">Credentials not kept</span></span>
          {:else}
            <span class="parts">
              <span class="key">{maskKey(c.auth.keyId)}</span>
              <span>{c.auth.access === 'rw' ? 'Read · write' : 'Read only'}</span>
              <span class="mut">{c.auth.remember ? 'Remembered' : 'Session only'}</span>
            </span>
          {/if}
          <span class="acts">
            {#if c.auth}
              <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-label="{lost ? 'Reconnect' : 'Edit'} {c.bucket}" onclick={() => edit(c)}
                >{lost ? 'Reconnect' : 'Edit'}</button
              >
            {/if}
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-label="Remove {c.bucket}" onclick={() => remove(c)}>Remove</button>
          </span>
        </li>
      {/each}
    </ul>
  {:else}
    <div role="status" class="empty">No buckets yet</div>
  {/if}

  <h4 id="set-s3-add">Add bucket</h4>
  <div role="group" aria-labelledby="set-s3-add" class="add">
    {#if epOpen}
      <label class="lbl">
        Endpoint
        <input name="storage-endpoint" class="field mono" data-sc="field" type="url" placeholder="https://s3.example.org" spellcheck="false" bind:value={endpoint} onkeydown={key} oninput={() => (err = '')} />
      </label>
    {/if}
    <label class="lbl">
      Bucket
      <input name="storage-name" class="field mono" data-sc="field" type="text" placeholder="s3://bucket/prefix" spellcheck="false" bind:value={name} onkeydown={key} oninput={() => (err = '')} />
    </label>
    <button type="button" class="btn" data-sc={name.trim() ? 'btn-secondary' : undefined} disabled={!name.trim()} onclick={add}>Add</button>
    <button type="button" class="btn" data-sc="btn-secondary" onclick={() => s3connect.open({ mode: 'new' })}>With credentials</button>
  </div>
  {#if err}<span class="err" role="alert">{err}</span>{/if}
  <button type="button" class="btn btn-sm disc" data-sc="btn-quiet" aria-expanded={epOpen} onclick={() => (epOpen = !epOpen)}>
    <Icon name={epOpen ? 'chevron-down' : 'chevron-right'} size={16} />
    S3-compatible endpoint
  </button>
</section>

{#if clearAsk}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-clearfiles-title" tabindex="-1">
      <div class="dhead">
        <h2 id="sc-clearfiles-title">{P.clearTitle}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => (clearAsk = false)}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="dbody">{lib.usage}</p>
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (clearAsk = false)}>Cancel</button>
        <button type="button" class="btn" data-sc="btn-danger" bind:this={clearBtn} onclick={() => void doClear()}>{P.clear}</button>
      </div>
    </div>
  </div>
{/if}

{#if forget}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-forget-title" tabindex="-1">
      <div class="dhead">
        <h2 id="sc-forget-title">Forget credentials for {forget.bucket}?</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => (forget = null)}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <p class="dbody">Removes the saved key and secret from this browser</p>
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (forget = null)}>Cancel</button>
        <button type="button" class="btn" data-sc="btn-danger" bind:this={forgetBtn} onclick={doForget}>Forget</button>
      </div>
    </div>
  </div>
{/if}

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  h4 {
    margin: var(--sc-s-2) 0 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .muted {
    margin: 0;
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
  .rt {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-3);
  }
  .rt-text {
    flex: 1 1 240px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .rt-line {
    min-height: calc(var(--sc-fs-md) * var(--sc-lh-body));
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .rt-status {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-lg);
    overflow: hidden;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 0.9fr) minmax(0, 1.5fr) 176px;
    column-gap: var(--sc-s-3);
    align-items: center;
    min-height: 48px;
    padding: var(--sc-s-2) var(--sc-s-3);
  }
  .row + .row {
    border-top: 1px solid var(--sc-line-soft);
  }
  .name {
    min-width: 0;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .ep {
    min-width: 0;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    overflow-wrap: anywhere;
  }
  .last {
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .empty {
    box-sizing: border-box;
    padding: var(--sc-s-4);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface-2);
    color: var(--sc-muted);
  }
  .add {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: var(--sc-s-2) var(--sc-s-3);
  }
  .lbl {
    flex: 1 1 220px;
    max-width: 320px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .err {
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
  .disc {
    align-self: flex-start;
    margin-left: calc(-1 * var(--sc-s-1));
    padding: 0 var(--sc-s-1);
    color: var(--sc-ink-2);
  }
  .namecell {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .parts {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--sc-s-1) var(--sc-s-2);
    min-width: 0;
    font-size: var(--sc-fs-sm);
  }
  .parts .key {
    font-family: var(--sc-font-mono);
    color: var(--sc-muted);
  }
  .parts .mut {
    color: var(--sc-muted);
  }
  .acts {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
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
  }
  .dlg {
    width: 440px;
    max-width: calc(100% - 32px);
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
  .dhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .dhead h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    overflow-wrap: anywhere;
  }
  .dbody {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
  }
  .dfoot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
