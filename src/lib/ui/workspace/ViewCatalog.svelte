<!-- All steps in view only (LayoutB.dc.html focus-mode catalog): a Zarr opened in view only hides the step row, but Ctrl/Cmd+K
     still opens the catalog, floating centered at the top of the plot area. A step picked from it asks to load the
     dataset first (then opens); too large to load: rows disabled, "Too large to load". Escape or a click outside
     closes it. Mounted only while a Zarr is in view only. -->
<script lang="ts">
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import StepCatalog from './StepCatalog.svelte';

  function onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement | null;
    const tag = t?.tagName?.toLowerCase() ?? '';
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || !!t?.isContentEditable;
    const inCat = !!t?.getAttribute?.('data-catalog-input');
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
      if (e.repeat || e.shiftKey || (typing && !inCat)) return;
      if (ui.section !== 'analyze' || steps.job.phase === 'restoring' || steps.loadAsk) return;
      e.preventDefault();
      if (ui.catOpen) ui.closeCatalog();
      else ui.openCatalog(false);
      return;
    }
    if (ui.catOpen && e.key === 'Escape') {
      e.preventDefault();
      ui.closeCatalog();
    }
  }

  function onDown(e: PointerEvent) {
    if (ui.catOpen && !(e.target as HTMLElement | null)?.closest?.('[data-catalog]')) ui.closeCatalog();
  }
</script>

<svelte:document onkeydown={onKey} onpointerdown={onDown} />

{#if ui.catOpen}
  <div class="host">
    <span class="anchor">
      <StepCatalog focusOnMount onenter={() => {}} onleave={() => {}} onpin={() => {}} />
    </span>
  </div>
{/if}

<style>
  .host {
    position: absolute;
    z-index: 30;
    top: var(--sc-s-2);
    left: 0;
    right: 0;
    display: flex;
    justify-content: center;
    pointer-events: none;
  }
  .anchor {
    position: relative;
    width: 400px;
    max-width: calc(100% - 32px);
    height: 0;
    pointer-events: auto;
  }
</style>
