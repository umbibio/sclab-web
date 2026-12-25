<!-- The checklist chip (docs/contracts/dataset-info.md §5): "Ready to publish · 6 of 15" with a small ring, or "Ready to
     publish" with a check when complete. A click opens the list: done items with a check, missing ones with an empty
     circle and "Missing" (muted, never red); each item jumps to its field. It never blocks anything. State:
     state/datasetInfo.svelte.ts (the current dataset's checklist). -->
<script lang="ts">
  import { chipText, doneCount, INFO_TEXT as T, type CheckItem } from '../../datasetInfo';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import Icon from '../Icon.svelte';

  let { items = null, id = 'info-check', onjump = null }: { items?: CheckItem[] | null; id?: string; onjump?: ((it: CheckItem) => void) | null } = $props();
  const list = $derived(items ?? dsInfo.items);
  // sclab's own hint (check()'s message for Batch columns); not an item, so the count stays
  const hint = $derived(items ? null : dsInfo.batchHint);
  const done = $derived(doneCount(list));
  const total = $derived(list.length);
  const full = $derived(total > 0 && done === total);
  // the ring: the share done
  const R = 6;
  const C = 2 * Math.PI * R;

  // the list opens below the chip, or above it when there's more room there; it never leaves the viewport (scrolls)
  let chip = $state<HTMLButtonElement | null>(null);
  let up = $state(false);
  let maxH = $state(0);
  function toggle() {
    if (!dsInfo.checkOpen && chip && typeof window !== 'undefined') {
      const b = chip.getBoundingClientRect();
      const below = window.innerHeight - b.bottom - 8;
      const above = b.top - 8;
      const need = list.length * 28 + 16;
      up = below < need && above > below;
      maxH = Math.max(120, Math.floor(up ? above : below) - 4);
    }
    dsInfo.checkOpen = !dsInfo.checkOpen;
  }

  function winDown(e: PointerEvent) {
    if (dsInfo.checkOpen && !(e.target as Element | null)?.closest?.('[data-info-check]')) dsInfo.checkOpen = false;
  }
</script>

<svelte:window onpointerdown={winDown} />

{#if total}
  <span class="wrap" data-info-check>
    <button type="button" class="chip" class:full aria-expanded={dsInfo.checkOpen} aria-controls={id} data-info-chip bind:this={chip} onclick={toggle}>
      {#if full}
        <Icon name="check" size={12} />
      {:else}
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" class="ring">
          <circle cx="8" cy="8" r={R} fill="none" stroke="var(--sc-line)" stroke-width="2" />
          <circle cx="8" cy="8" r={R} fill="none" stroke="var(--sc-accent)" stroke-width="2" stroke-dasharray="{(C * done) / total} {C}" transform="rotate(-90 8 8)" />
        </svg>
      {/if}
      <span>{chipText(list)}</span>
    </button>
    {#if dsInfo.checkOpen}
      <ul class="pop" class:up {id} style:max-height={maxH ? `${maxH}px` : null} role="list" aria-label={T.ready} data-info-list>
        {#each list as it (it.key)}
          <li>
            <button type="button" class="item" data-info-item={it.key} data-done={it.done} onclick={() => (onjump ? onjump(it) : dsInfo.jump(it))}>
              {#if it.done}<Icon name="check" size={14} />{:else}<Icon name="circle" size={14} />{/if}
              <span class="lbl">{it.label}</span>
              {#if !it.done}<span class="miss">{T.missing}</span>{/if}
            </button>
          </li>
        {/each}
        {#if hint}<li class="hint" data-info-hint>{hint}</li>{/if}
      </ul>
    {/if}
  </span>
{/if}

<style>
  .wrap {
    position: relative;
    display: inline-flex;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    border: 1px solid var(--sc-line);
    border-radius: 999px;
    background: var(--sc-surface);
    color: var(--sc-ink);
    font: inherit;
    font-size: 12px;
    cursor: pointer;
    white-space: nowrap;
  }
  .chip.full {
    color: var(--sc-ok-ink, var(--sc-ink));
  }
  .ring {
    flex: none;
  }
  .pop {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 40;
    min-width: 240px;
    margin: 0;
    padding: var(--sc-s-1);
    list-style: none;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .pop.up {
    top: auto;
    bottom: calc(100% + 4px);
  }
  .item {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-sm);
    text-align: left;
    cursor: pointer;
  }
  .item:hover {
    background: var(--sc-surface-2);
  }
  .item[data-done='false'] {
    color: var(--sc-muted);
  }
  .lbl {
    flex: 1 1 auto;
  }
  .hint {
    padding: 4px var(--sc-s-2);
    color: var(--sc-muted);
    font-size: 12px;
    max-width: 280px;
  }
  .miss {
    color: var(--sc-muted);
    font-size: 12px;
  }
</style>
