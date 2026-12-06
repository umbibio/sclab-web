<!-- Settings > Storage (LayoutB.dc.html "Settings · S3 connections"): the buckets the app lists in the Attach Metadata table
     browser. A bucket you open joins the list (picker, table browser); Add bucket adds one by hand (a name, s3://bucket/prefix
     or a URL; "S3-compatible endpoint" adds the server). A row: name, endpoint, "Last used …", Remove (at once, no confirm).
     Public buckets only for now. State: state/s3conn.svelte.ts. -->
<script lang="ts">
  import { lastUsed } from '../../state/s3.svelte';
  import { s3conn } from '../../state/s3conn.svelte';
  import { endpointHost } from '../../storage/s3conn';
  import Icon from '../Icon.svelte';

  const rows = $derived(s3conn.list);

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
</script>

<section aria-labelledby="set-storage">
  <h3 id="set-storage">Storage</h3>
  <h4 id="set-s3">S3 connections</h4>
  <p class="muted">Buckets you open are added here · public buckets only for now</p>
  {#if rows.length}
    <ul aria-labelledby="set-s3" class="list">
      {#each rows as c (c.bucket + c.endpoint)}
        <li class="row">
          <span class="name">{c.bucket}</span>
          <span class="ep">{endpointHost(c.endpoint, c.bucket)}</span>
          <span class="last">{last(c.at)}</span>
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-label="Remove {c.bucket}" onclick={() => s3conn.remove(c)}>Remove</button>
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
        <input class="field mono" data-sc="field" type="url" placeholder="https://s3.example.org" spellcheck="false" bind:value={endpoint} onkeydown={key} oninput={() => (err = '')} />
      </label>
    {/if}
    <label class="lbl">
      Bucket
      <input class="field mono" data-sc="field" type="text" placeholder="s3://bucket/prefix" spellcheck="false" bind:value={name} onkeydown={key} oninput={() => (err = '')} />
    </label>
    <button type="button" class="btn" data-sc={name.trim() ? 'btn-secondary' : undefined} disabled={!name.trim()} onclick={add}>Add</button>
  </div>
  {#if err}<span class="err" role="alert">{err}</span>{/if}
  <button type="button" class="btn btn-sm disc" data-sc="btn-quiet" aria-expanded={epOpen} onclick={() => (epOpen = !epOpen)}>
    <Icon name={epOpen ? 'chevron-down' : 'chevron-right'} size={16} />
    S3-compatible endpoint
  </button>
</section>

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
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 148px auto;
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
</style>
