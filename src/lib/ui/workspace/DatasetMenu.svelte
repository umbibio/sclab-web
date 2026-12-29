<!-- Dataset switcher (docs/contracts/dataset-switcher.md §1): a 384 px menu under the top bar's dataset button. Rows
     have two lines: the name (the current one with a check and accent text), then muted "8,057 × 18,210 · Saved", amber
     "Unsaved changes" (not while the top bar says "Session saved"), or "Not loaded"; a small location icon on the right (this browser or the server). Row tooltip:
     the source. No row menu: a click switches (a Not loaded row runs the size check: datasets.loadNotLoaded); disabled
     while a step runs. ↑↓ (Home, End) move between the rows and the footer, Enter picks. Footer: Open dataset… (the
     loader replaces Analyze), Merge datasets… (needs 2 datasets), a divider, Manage datasets… (the Datasets page, where
     Rename, Unload, Remove and the rest live). A Jupyter kernel: every dataset in its memory switches at once; in the
     browser, the datasets left in a kernel are disabled ("Switch back to the kernel to open"). -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { DS_TEXT } from '../../pages';
  import { menuStep } from '../../menuKeys';
  import { datasets, LIVE_TEXT, sourceTip, type DsRecord } from '../../state/datasets.svelte';
  import Icon from '../Icon.svelte';

  const block = $derived(datasets.block);

  function tip(d: DsRecord): string {
    if (block && d.id !== datasets.currentId) return block;
    if (datasets.isParked(d)) return LIVE_TEXT.parkedTip;
    if (d.lost && d.id !== datasets.currentId) return LIVE_TEXT.lostTip;
    if (d.source) return sourceTip(d.source);
    return datasets.mergedFrom(d) || d.name;
  }

  let menuEl = $state<HTMLDivElement | null>(null);
  const items = () => [...(menuEl?.querySelectorAll<HTMLElement>('[data-ds-item]') ?? [])];

  function key(e: KeyboardEvent) {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = menuStep(at, all.length, e.key);
    if (to == null) return;
    e.preventDefault();
    all[to]?.focus();
  }

  // opened: the current row takes the focus (else the first), so ↑↓ and Enter work at once
  onMount(() => {
    const all = items();
    (all.find((el) => el.getAttribute('aria-checked') === 'true') ?? all[0])?.focus();
  });
</script>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div class="menu" role="menu" aria-label="Datasets" data-ds-menu bind:this={menuEl} onkeydown={key}>
  <span role="presentation" class="head">Datasets</span>
  {#each datasets.list as d (d.id)}
    {@const cur = d.id === datasets.currentId}
    {@const off = (!!block && !cur) || datasets.isParked(d)}
    {@const line = datasets.rowLine(d)}
    {@const loc = datasets.where(d)}
    <button
      type="button"
      class="row"
      class:off
      data-sc="row"
      data-ds-item
      data-ds-row={d.id}
      role="menuitemradio"
      aria-checked={cur}
      aria-disabled={off}
      title={tip(d)}
      onclick={() => datasets.pick(d.id)}
    >
      <span class="check" aria-hidden="true">{#if cur}<Icon name="check" size={16} />{/if}</span>
      <span class="text">
        <span class="name" class:cur>{d.name}</span>
        <span class="sub" data-ds-line>{#if line.shape}<span class="sc-num">{line.shape}</span>{#if line.status}{' · '}{/if}{/if}<span class:amber={line.amber}>{line.status}</span></span>
      </span>
      <span class="loc" title={loc === 'server' ? DS_TEXT.inKernel : DS_TEXT.inBrowser} data-loc={loc}>
        <Icon name={loc === 'server' ? 'server' : 'laptop'} size={14} />
      </span>
    </button>
  {/each}
  <span role="separator" class="sep"></span>
  <button
    type="button"
    class="act"
    class:off={!!block}
    data-sc="row"
    data-ds-item
    role="menuitem"
    aria-disabled={!!block}
    title={block || undefined}
    onclick={() => datasets.add()}
  >
    <Icon name="plus" size={16} style="color:var(--sc-ink-2)" />Open dataset…
  </button>
  <button
    type="button"
    class="act"
    class:off={!!datasets.mergeBlock}
    data-sc="row"
    data-ds-item
    data-tip="merge"
    role="menuitem"
    aria-disabled={!!datasets.mergeBlock}
    title={datasets.mergeBlock || undefined}
    onclick={() => datasets.openMerge()}
  >
    <Icon name="git-merge" size={16} />Merge datasets…
  </button>
  <span role="separator" class="sep"></span>
  <button type="button" class="act" data-sc="row" data-ds-item data-ds-manage role="menuitem" onclick={() => datasets.manage()}>
    <Icon name="database" size={16} />Manage datasets…
  </button>
</div>

<style>
  .menu {
    position: absolute;
    z-index: 40;
    top: calc(100% + var(--sc-s-2));
    left: 0;
    width: 384px;
    max-width: calc(100vw - 16px);
    padding: var(--sc-s-1);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-snug);
    cursor: default;
    white-space: normal;
  }
  .head {
    display: block;
    padding: var(--sc-s-2) var(--sc-s-2) var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    min-height: 48px;
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    text-align: left;
    cursor: pointer;
  }
  .row.off {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .check {
    flex: 0 0 16px;
    width: 16px;
    height: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--sc-accent-ink, var(--sc-ink));
  }
  .text {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-medium);
  }
  .name.cur {
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-accent-ink, var(--sc-ink));
  }
  .sub {
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .amber {
    color: var(--sc-warn-ink);
  }
  .loc {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--sc-muted);
  }
  .act {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-h-row);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .act.off {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .sep {
    display: block;
    flex: 0 0 auto;
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
</style>
