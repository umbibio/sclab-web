<!-- Settings → Backend → Running kernels (kernel mode; design spec 2026-12-15), under the connection card: "3 running"
     (with culling: " · idle kernels shut down after 2 h"), one row per sclab kernel separated by hairlines: a tag (This
     tab, In another tab, Free) and up to two dataset names then "+1" (tooltip: one line each), muted "Idle 12 min ·
     3.1 GB" or "Busy · UMAP" with a spinner (amber "Shuts down in 12 min" near culling); Attach on Free rows, Take over on
     another tab's, a ⋯ menu with Shut down and Copy kernel ID. Kernels without sclab: one muted line at the end.
     State: state/kernels.svelte.ts. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { kernels } from '../../state/kernels.svelte';
  import { KERNELS_TEXT as T } from '../../state/kernelsText';
  import Icon from '../Icon.svelte';

  onMount(() => kernels.watch());

  const rows = $derived(kernels.rows);
  const block = $derived(kernels.block);

  function onWinClick(e: MouseEvent) {
    if (kernels.menu && !(e.target as HTMLElement | null)?.closest?.('.rk-menu-wrap')) kernels.menu = '';
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && kernels.menu) kernels.menu = '';
  }
</script>

<svelte:window onclick={onWinClick} onkeydown={onKey} />

<div class="rk" aria-labelledby="rk-title" role="group">
  <div class="head">
    <h4 id="rk-title">{T.title}</h4>
    <span class="muted" data-rk-header>{kernels.list ? kernels.header : kernels.loading ? T.loading : ''}</span>
    {#if kernels.loading && kernels.list}<Icon name="loader-circle" size={12} spin style="color:var(--sc-muted)" />{/if}
  </div>
  {#if kernels.error}<p class="err" role="status">{kernels.error}</p>{/if}
  {#if rows.length}
    <ul class="rows">
      {#each rows as r (r.id)}
        <li class="row" data-rk-row={r.id} data-rk-tag={r.tag}>
          <div class="main">
            <div class="l1">
              <span class="tag {r.tag}">{r.tagText}</span>
              {#if r.names.length}
                <span class="names" title={r.tip}>{r.names.join(', ')}{#if r.more}<span class="more"> {T.more(r.more)}</span>{/if}</span>
              {:else}
                <span class="muted">{T.noDatasets}</span>
              {/if}
            </div>
            <div class="l2" class:amber={r.amber}>
              {#if r.busy}<Icon name="loader-circle" size={12} spin style="color:var(--sc-run)" />{/if}
              <span class="sc-num" data-rk-line>{r.line}</span>
            </div>
          </div>
          {#if r.act === 'attach'}
            <button type="button" class="btn" data-sc="btn-secondary" disabled={!!block} title={block || undefined} onclick={() => kernels.attach(r.id)}>{T.attach}</button>
          {:else if r.act === 'takeover'}
            <button type="button" class="btn" data-sc="btn-secondary" disabled={!!block} title={block || undefined} onclick={() => kernels.takeOver(r.id)}>{T.takeOver}</button>
          {/if}
          <span class="rk-menu-wrap">
            <button
              type="button"
              data-sc="btn-icon"
              class="icon-btn"
              aria-label={T.menu}
              title={T.menu}
              aria-haspopup="menu"
              aria-expanded={kernels.menu === r.id}
              onclick={() => (kernels.menu = kernels.menu === r.id ? '' : r.id)}><Icon name="ellipsis" size={16} /></button
            >
            {#if kernels.menu === r.id}
              <div class="menu" role="menu">
                <button type="button" role="menuitem" data-sc="menu-item" disabled={!!block} onclick={() => kernels.shutDown(r.id)}>{T.shutDown}</button>
                <button type="button" role="menuitem" data-sc="menu-item" onclick={() => kernels.copyId(r.id)}>{T.copyId}</button>
              </div>
            {/if}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
  {#if kernels.list?.others}<p class="muted others">{T.others(kernels.list.others)}</p>{/if}
</div>

<style>
  .rk {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  h4 {
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .muted {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .err {
    margin: 0;
    color: var(--sc-danger-ink);
    font-size: var(--sc-fs-sm);
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
  }
  .row:last-child {
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .main {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .l1 {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .names {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .more {
    color: var(--sc-muted);
  }
  .l2 {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .l2.amber {
    color: var(--sc-warn-ink);
  }
  .tag {
    flex: 0 0 auto;
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
    line-height: 20px;
    border: 1px solid transparent;
  }
  .tag.this {
    background: var(--sc-accent-soft);
    color: var(--sc-accent-ink);
  }
  .tag.other {
    background: var(--sc-surface-2);
    color: var(--sc-ink-2);
  }
  .tag.free {
    border-color: var(--sc-line-strong);
    color: var(--sc-ink-2);
  }
  .rk-menu-wrap {
    position: relative;
    flex: 0 0 auto;
  }
  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 20;
    min-width: 160px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    box-shadow: var(--sc-shadow-2);
  }
  .menu button {
    text-align: left;
  }
  .others {
    margin: 0;
  }
</style>
