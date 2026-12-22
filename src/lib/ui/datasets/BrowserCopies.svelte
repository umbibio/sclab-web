<!-- The Datasets page's "In this browser" section (designer spec, docs/contracts/browser-storage.md), below the session
     table: the datasets stored in this browser, read from storage. A collapsible heading with the usage line on the
     right; Name, Cells × genes, Size, Saved, Status ("In this session": selects that row above); Open, then ⋯ with
     Download .h5ad and Delete (which asks: DatasetDialog). State: state/browserCopies.svelte.ts. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { sizeText } from '../../memory';
  import { browserCopies as bc, savedText } from '../../state/browserCopies.svelte';
  import { fmtInt } from '../../state/clock.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { datasetsPage as dp } from '../../state/datasetsPage.svelte';
  import { BROWSER_TEXT as T } from '../../storage/copies';
  import Icon from '../Icon.svelte';
  import BrowserUsage from './BrowserUsage.svelte';

  // read storage on open, and again when a copy or its record changed
  $effect(() => {
    void datasets.stored;
    untrack(() => void bc.refresh());
  });

  function winDown(e: PointerEvent) {
    if (bc.menu && !(e.target as Element | null)?.closest?.('[data-bc-menu]')) bc.menu = null;
  }
  function winKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !bc.menu) return;
    bc.menu = null;
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<svelte:window onpointerdown={winDown} onkeydowncapture={winKey} />

<section class="stored" aria-labelledby="sc-bc-head" data-browser-copies>
  <div class="bar">
    <h2 id="sc-bc-head">
      <button type="button" class="toggle" aria-expanded={bc.open} onclick={() => (bc.open = !bc.open)}>
        <Icon name={bc.open ? 'chevron-down' : 'chevron-right'} size={14} />{T.head}
      </button>
    </h2>
    <BrowserUsage />
  </div>
  {#if bc.open}
    {#if bc.error}
      <div class="note" role="alert">
        <span>{bc.error}</span>
        <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => void bc.refresh()}>{T.retry}</button>
      </div>
    {:else if bc.data && !bc.copies.length}
      <div class="note" role="status">{T.empty}</div>
    {:else if bc.data}
      <table class="tbl">
        <thead>
          <tr>
            <th scope="col" class="c-name">{T.colName}</th>
            <th scope="col" class="num">{T.colShape}</th>
            <th scope="col" class="num">{T.colSize}</th>
            <th scope="col">{T.colSaved}</th>
            <th scope="col">{T.colStatus}</th>
            <th scope="col" class="c-acts"><span class="sr">{T.more('')}</span></th>
          </tr>
        </thead>
        <tbody>
          {#each bc.copies as c (c.id)}
            {@const used = datasets.sessionOf(c.id)}
            {@const openOff = bc.openBlock(c)}
            <tr data-bc-row={c.id}>
              <td class="c-name">{#if c.name}<span class="name">{c.name}</span>{:else}<span class="muted">{T.unnamed}</span>{/if}</td>
              <td class="num">{c.n_obs != null && c.n_vars != null ? `${fmtInt(c.n_obs)} × ${fmtInt(c.n_vars)}` : '—'}</td>
              <td class="num">{sizeText(c.bytes)}</td>
              <td>{savedText(c.saved_at)}</td>
              <td>{#if used}<button type="button" class="tag" data-bc-session onclick={() => dp.select(used.id)}>{T.inSession}</button>{/if}</td>
              <td class="c-acts">
                <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-bc-open disabled={!!openOff} title={openOff || undefined} onclick={() => bc.openCopy(c)}>{T.open}</button>
                <span class="pmenu" data-bc-menu>
                  <button type="button" class="more" data-sc="btn-icon" aria-haspopup="menu" aria-expanded={bc.menu === c.id} aria-label={T.more(bc.name(c))} title={T.more(bc.name(c))} onclick={() => bc.toggleMenu(c.id)}>
                    <Icon name="ellipsis" size={14} />
                  </button>
                  {#if bc.menu === c.id}
                    <div class="menu" role="menu" aria-label={T.more(bc.name(c))}>
                      <button type="button" role="menuitem" disabled={!!bc.downloadBlock} title={bc.downloadBlock || undefined} onclick={() => void bc.download(c)}>{T.download}</button>
                      <button type="button" role="menuitem" class="danger" disabled={!!bc.deleteBlock} title={bc.deleteBlock || undefined} onclick={() => bc.askDelete(c)}>{T.delete}</button>
                    </div>
                  {/if}
                </span>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  {/if}
</section>

<style>
  .stored {
    border-top: 1px solid var(--sc-line);
    margin-top: var(--sc-s-4);
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
  }
  h2 {
    margin: 0;
    font-size: var(--sc-fs-md);
  }
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-height: 28px;
    padding: 0 var(--sc-s-1);
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-weight: var(--sc-fw-semibold);
    cursor: pointer;
  }
  .note {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    padding: var(--sc-s-2) var(--sc-s-4) var(--sc-s-4);
    color: var(--sc-muted);
  }
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--sc-fs-md);
  }
  th {
    height: 32px;
    padding: 0 var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    text-align: left;
    white-space: nowrap;
  }
  td {
    height: 36px;
    padding: 0 var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
    color: var(--sc-ink);
    white-space: nowrap;
  }
  .num {
    text-align: right;
  }
  .c-name {
    min-width: 180px;
  }
  .name {
    font-weight: var(--sc-fw-medium);
  }
  .muted {
    color: var(--sc-muted);
  }
  .tag {
    padding: 0 6px;
    border: 1px solid var(--sc-line);
    border-radius: 3px;
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    font-size: var(--sc-fs-sm);
    line-height: 18px;
    cursor: pointer;
  }
  .tag:hover {
    color: var(--sc-ink);
  }
  .c-acts {
    width: 1%;
    text-align: right;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .pmenu {
    position: relative;
    display: inline-block;
    margin-left: var(--sc-s-1);
    vertical-align: middle;
  }
  .more {
    width: 28px;
    height: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-ink-2);
  }
  .menu {
    position: absolute;
    top: calc(100% + 2px);
    right: 0;
    z-index: 30;
    min-width: 180px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
    text-align: left;
  }
  .menu button {
    height: 32px;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .menu button:hover:not(:disabled) {
    background: var(--sc-surface-2);
  }
  .menu button:disabled {
    color: var(--sc-muted);
    cursor: default;
  }
  .menu button.danger:not(:disabled) {
    color: var(--sc-danger-ink);
  }
</style>
