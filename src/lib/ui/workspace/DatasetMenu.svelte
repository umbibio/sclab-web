<!-- Dataset switcher (LayoutB.dc.html dsMenu, HANDOFF "Dataset switcher and merge"): a 384 px menu under the top bar's
     dataset button. Rows: check (current only) · name; second line "11,834 × 18,210" with " · Modified" or " · Saved";
     a muted tag: none on the current row ("View only" for a Zarr in view only), "In browser · 0.4 GB", "Not loaded".
     Row tooltip: the source. Click switches (a not-loaded row asks to load first); disabled while a step runs. ⋯ opens
     Close and Start over… (the current row only, first), Rename, Export…, Unload, Remove to the right of the button (from the fifth row,
     aligned to its bottom). Footer: Open dataset… (the loader replaces Analyze) and Merge datasets… (needs 2 datasets).
     With no dataset the list has no checked row. A Jupyter kernel: every dataset in its memory, the current one too,
     shows "In kernel · 1.1 GB" and switches at once; Unload frees kernel memory. In the browser, the datasets left in a
     kernel show "In kernel", disabled ("Switch back to the kernel to open"). -->
<script lang="ts">
  import { tick } from 'svelte';
  import { fmtInt } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { VIEW_ONLY_TAG } from '../../state/expression';
  import { datasets, LIVE_TEXT, nameError, sourceTip, type DsRecord } from '../../state/datasets.svelte';
  import { gb } from '../../sizing';
  import { s3save } from '../../state/s3save.svelte';
  import { startOver } from '../../state/startOver.svelte';
  import { SO_TEXT } from '../../state/startOver';
  import { steps } from '../../state/steps.svelte';
  import Icon from '../Icon.svelte';

  const block = $derived(datasets.block);

  function tag(d: DsRecord): string {
    const cur = d.id === datasets.currentId;
    if (cur && (dataset.lazy || dataset.rolesPending)) return VIEW_ONLY_TAG;
    if (datasets.isLive(d)) return LIVE_TEXT.tag(d.bytes);
    if (datasets.isParked(d)) return LIVE_TEXT.parked;
    if (cur) return '';
    // a kernel keeps no browser copies: no "In browser" rows
    return d.copy != null && !datasets.noStore ? `In browser · ${gb(d.copy)}` : 'Not loaded';
  }

  function dims(d: DsRecord): string {
    const [n, g] = datasets.shapeOf(d);
    const e = datasets.editOf(d);
    return `${fmtInt(n)} × ${fmtInt(g)}${e ? ` · ${e}` : ''}`;
  }

  function tip(d: DsRecord): string {
    if (block && d.id !== datasets.currentId) return block;
    if (datasets.isParked(d)) return LIVE_TEXT.parkedTip;
    if (d.lost && d.id !== datasets.currentId) return LIVE_TEXT.lostTip;
    if (d.source) return sourceTip(d.source);
    return datasets.mergedFrom(d) || d.name;
  }

  interface Act {
    label: string;
    dis: string;
    tip?: string;
    run: () => void;
  }

  function acts(d: DsRecord): Act[] {
    const cur = d.id === datasets.currentId;
    const unload = datasets.unloadBlock(d);
    // a dataset live in the kernel exports once current (it becomes current first)
    const live = !cur && datasets.isLive(d);
    return [
      ...(cur ? [{ label: 'Close', dis: block, run: () => void datasets.close(d.id) }] : []),
      ...(cur ? [{ label: SO_TEXT.menu, dis: startOver.block, run: () => (datasets.closeMenu(), void startOver.open()) }] : []),
      { label: 'Rename', dis: '', run: () => startRename(d.id) },
      live
        ? { label: 'Export…', dis: block, run: () => void datasets.openExport(d.id) }
        : { label: 'Export…', dis: cur ? steps.exportH5adBlock : d.copy == null ? 'Load into memory first' : block || steps.exportCopyBlock, run: () => (datasets.closeMenu(), s3save.open(d.id)) },
      { label: 'Unload', dis: unload, tip: datasets.noStore ? LIVE_TEXT.unloadTip : 'Free browser storage', run: () => datasets.unload(d.id) },
      { label: 'Remove', dis: datasets.removeBlock() || (cur ? block : ''), run: () => datasets.remove(d.id) },
    ];
  }

  let renameInput = $state<HTMLInputElement | null>(null);
  async function startRename(id: string) {
    datasets.startRename(id);
    await tick();
    renameInput?.focus();
    renameInput?.select();
  }

  const renameErr = $derived(datasets.rename ? nameError(datasets.rename.text, datasets.list, datasets.rename.id) : '');

  function renameKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void datasets.commitRename();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      datasets.rename = null;
    }
  }
</script>

<div class="menu" role="menu" aria-label="Datasets" data-ds-menu>
  <span role="presentation" class="head">Datasets</span>
  {#each datasets.list as d, idx (d.id)}
    {@const cur = d.id === datasets.currentId}
    {@const off = (!!block && !cur) || datasets.isParked(d)}
    {@const t = tag(d)}
    <div class="row" role="none">
      {#if datasets.rename?.id === d.id}
        <div class="rename">
          <div class="rename-line">
            <input
              name="dataset-name"
              class="field"
              data-sc="field"
              aria-label="Dataset name"
              aria-invalid={!!renameErr}
              spellcheck="false"
              bind:this={renameInput}
              bind:value={datasets.rename.text}
              onkeydown={renameKey}
            />
            <button type="button" class="mini" data-sc="btn-icon" aria-label="Save name" title="Save name" onclick={() => void datasets.commitRename()}>
              <Icon name="check" size={16} />
            </button>
            <button type="button" class="mini" data-sc="btn-icon" aria-label="Cancel rename" title="Cancel" onclick={() => (datasets.rename = null)}>
              <Icon name="x" size={16} />
            </button>
          </div>
          {#if renameErr}<span class="err" role="alert">{renameErr}</span>{/if}
        </div>
      {:else}
        <button
          type="button"
          class="main"
          class:off
          data-sc="row"
          role="menuitemradio"
          aria-checked={cur}
          aria-disabled={off}
          title={tip(d)}
          onclick={() => datasets.pick(d.id)}
        >
          <span class="check" aria-hidden="true">{#if cur}<Icon name="check" size={16} />{/if}</span>
          <span class="text">
            <span class="name" class:cur>{d.name}</span>
            <span class="sub">{dims(d)}</span>
          </span>
          {#if t}<span class="tag">{t}</span>{/if}
        </button>
        <button
          type="button"
          class="more"
          data-sc="btn-icon"
          aria-haspopup="menu"
          aria-expanded={datasets.rowMenu === d.id}
          aria-label="Actions for {d.name}"
          title="More"
          onclick={() => datasets.toggleRowMenu(d.id)}
        >
          <Icon name="ellipsis" size={16} />
        </button>
        {#if datasets.rowMenu === d.id}
          <div class="sub-menu" class:bottom={idx >= 4} role="menu" aria-label="Actions for {d.name}">
            {#each acts(d) as a (a.label)}
              <button
                type="button"
                class="act"
                class:off={!!a.dis}
                data-sc="row"
                role="menuitem"
                aria-disabled={!!a.dis}
                title={a.dis || a.tip || undefined}
                onclick={() => {
                  if (!a.dis) a.run();
                }}>{a.label}</button
              >
            {/each}
          </div>
        {/if}
      {/if}
    </div>
  {/each}
  <span role="separator" class="sep"></span>
  <button
    type="button"
    class="act"
    class:off={!!block}
    data-sc="row"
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
    data-tip="merge"
    role="menuitem"
    aria-disabled={!!datasets.mergeBlock}
    title={datasets.mergeBlock || undefined}
    onclick={() => datasets.openMerge()}
  >
    <Icon name="git-merge" size={16} />Merge datasets…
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
    position: relative;
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .main {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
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
  .main.off {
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
    color: var(--sc-ink);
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
  }
  .sub {
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .tag {
    flex: 0 0 auto;
    height: 20px;
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-sm);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    line-height: 18px;
    white-space: nowrap;
  }
  .more {
    flex: 0 0 auto;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .sub-menu {
    position: absolute;
    z-index: 41;
    top: 0;
    left: calc(100% + var(--sc-s-1));
    width: 176px;
    padding: var(--sc-s-1);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .sub-menu.bottom {
    top: auto;
    bottom: 0;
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
  .rename {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-1) var(--sc-s-1) var(--sc-s-1) var(--sc-s-2);
  }
  .rename-line {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .mini {
    flex: 0 0 auto;
    width: var(--sc-h-md);
    height: var(--sc-h-md);
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .err {
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-danger-ink);
  }
</style>
