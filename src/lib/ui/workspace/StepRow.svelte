<!-- Step row (LayoutB.dc.html, Compact step selector): the workflow picker (hidden in view-only mode), the active
     workflow's slots whose condition holds as chips in its order, All steps (catalog on hover, click or Ctrl/Cmd+K),
     and the last step picked from the catalog that is not in the row.
     Not built: row collapse, compact chips when the row overflows (not in the brief). -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import { workflows } from '../../state/workflows.svelte';
  import Icon from '../Icon.svelte';
  import StepCatalog from './StepCatalog.svelte';
  import StepChip from './StepChip.svelte';
  import WorkflowPicker from './WorkflowPicker.svelte';

  const HOVER_OPEN_MS = 150;
  const HOVER_CLOSE_MS = 300;

  let catalog = $state<ReturnType<typeof StepCatalog>>();
  let openT: ReturnType<typeof setTimeout> | undefined;
  let closeT: ReturnType<typeof setTimeout> | undefined;

  const off = $derived(steps.offId && !steps.inRow(steps.offId) ? steps.item(steps.offId) : undefined);

  function clearHover() {
    clearTimeout(openT);
    clearTimeout(closeT);
    openT = closeT = undefined;
  }

  function pin() {
    clearHover();
    ui.catHovered = false;
    catalog?.focus();
  }

  function close() {
    clearHover();
    ui.closeCatalog();
  }

  function toggle() {
    clearHover();
    if (ui.catOpen) ui.closeCatalog();
    else ui.openCatalog(false);
  }

  function click() {
    if (ui.catOpen && ui.catHovered) pin();
    else toggle();
  }

  function enter(e: PointerEvent) {
    if (e.pointerType === 'touch') return;
    clearTimeout(closeT);
    closeT = undefined;
    if (ui.catOpen || openT) return;
    openT = setTimeout(() => {
      openT = undefined;
      if (!ui.catOpen) ui.openCatalog(true);
    }, HOVER_OPEN_MS);
  }

  function leave() {
    clearTimeout(openT);
    openT = undefined;
    if (!ui.catOpen || !ui.catHovered) return;
    clearTimeout(closeT);
    closeT = setTimeout(() => {
      closeT = undefined;
      if (ui.catHovered) close();
    }, HOVER_CLOSE_MS);
  }

  function onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    const tag = t?.tagName?.toLowerCase() ?? '';
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || !!t?.isContentEditable;
    const inCat = !!t?.getAttribute?.('data-catalog-input');
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      if (e.repeat || e.shiftKey || (typing && !inCat)) return;
      if (ui.section !== 'analyze' || ui.viewOnly || steps.job.phase === 'restoring') return;
      e.preventDefault();
      toggle();
      return;
    }
    if (!ui.catOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    // a letter while the panel is hover-open moves focus to the search field, where the key lands
    if (ui.catHovered && !typing && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey) pin();
  }

  function onDown(e: PointerEvent) {
    if (!ui.catOpen) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest?.('[data-catalog]')) return;
    close();
  }

  onDestroy(clearHover);
</script>

<svelte:document onkeydown={onKey} onpointerdown={onDown} />

<div class="row" role="navigation" aria-label="Step selector">
  {#if workflows.active && !ui.viewOnly}
    <WorkflowPicker />
    <span class="divider" aria-hidden="true"></span>
  {/if}
  <ol aria-label="Pipeline">
    {#each steps.row as it, i (it.key)}
      <li>
        {#if i > 0}<span class="conn" class:ok={steps.status(it.key) === 'ok'} aria-hidden="true"></span>{/if}
        <StepChip item={it} num={String(i + 1)} />
      </li>
    {/each}
  </ol>
  <span class="divider" aria-hidden="true"></span>
  <span data-catalog class="cat">
    <button
      type="button"
      class="btn btn-sm"
      data-sc={ui.catOpen ? 'btn-primary' : 'btn-secondary'}
      aria-expanded={ui.catOpen}
      aria-haspopup="dialog"
      title="Ctrl K"
      onclick={click}
      onpointerenter={enter}
      onpointerleave={leave}
    >
      All steps
      <Icon name="chevron-down" size={16} />
    </button>
    {#if ui.catOpen}
      <StepCatalog
        bind:this={catalog}
        focusOnMount={!ui.catHovered}
        onenter={enter}
        onleave={leave}
        onpin={() => {
          if (ui.catHovered) {
            clearHover();
            ui.catHovered = false;
          }
        }}
      />
    {/if}
  </span>
  {#if off}
    <span class="off">
      <StepChip item={off} removable />
      <button
        type="button"
        class="x"
        data-sc="btn-icon"
        aria-label="Remove {off.label}"
        title="Remove"
        onclick={() => {
          if (steps.sel === off.key) steps.sel = steps.row[0]?.key ?? '';
          steps.offId = '';
        }}
      >
        <Icon name="x" size={14} />
      </button>
    </span>
  {/if}
</div>

<style>
  .row {
    position: relative;
    z-index: 20;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    height: 40px;
    padding: 0 var(--sc-s-4);
    background: var(--sc-surface);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  ol {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  li {
    display: flex;
    align-items: center;
  }
  .conn {
    display: block;
    flex: 0 0 auto;
    width: var(--sc-s-2);
    height: 2px;
    background: var(--sc-line);
  }
  .conn.ok {
    background: var(--sc-ok);
  }
  .divider {
    flex: 0 0 auto;
    width: 1px;
    height: 20px;
    margin: 0 var(--sc-s-1);
    background: var(--sc-line-soft);
  }
  .cat {
    position: relative;
    display: inline-flex;
    align-items: center;
  }
  .off {
    position: relative;
    display: inline-flex;
    align-items: center;
    flex: 0 0 auto;
  }
  .x {
    position: absolute;
    right: var(--sc-s-1);
    top: 50%;
    margin-top: -10px;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
