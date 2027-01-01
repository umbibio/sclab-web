<!-- Inspector (LayoutB.dc.html): docked column 340–560 px with a resize handle on its left edge (drag, or arrows
     16 px, Home/End), tabs Step, Plot, Select, Views; or collapsed to a 40 px icon strip whose icons open a floating
     peek (hover after 150 ms, closes 300 ms after leaving; a click or a press inside keeps it; Escape or a click
     outside closes it; Pin docks it). Below 1366 px it starts collapsed (ui.setNarrow, HANDOFF "Laptop inspector").
     The Results tab joins once a result exists. Jobs show in the step header's strip and the top-bar chip's tray, not
     here (docs/contracts/progress-strip.md). Not built: the Overlay laptop variant. -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { ANALYZE_TAB, INSP_KEY_STEP, INSP_MAX, INSP_MIN, ITABS, RESULTS_TAB, ui, type ITab } from '../../state/ui.svelte';
  import AnalyzePanel from '../viewer/AnalyzePanel.svelte';
  import LayersRow from '../viewer/LayersRow.svelte';
  import { python } from '../../viewer/python.svelte';
  import { analyze } from '../../viewer/analyze.svelte';
  import { VIEWER_TEXT } from '../../viewer/text';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../icons';
  import GenesOptions from '../plot/GenesOptions.svelte';
  import PlotControls from '../plot/PlotControls.svelte';
  import { plots } from '../../state/plots.svelte';
  import ResultsPanel from '../results/ResultsPanel.svelte';
  import { results } from '../../state/results.svelte';
  import { viewerMode } from '../../viewer/mode';
  import ViewsPanel from '../views/ViewsPanel.svelte';
  import StepPanel from './StepPanel.svelte';
  import SelectPanel from '../select/SelectPanel.svelte';

  const PEEK_OPEN_MS = 150;
  const PEEK_CLOSE_MS = 300;
  const STRIP_ICON: Record<ITab, IconName> = { step: 'sliders-horizontal', plot: 'palette', select: 'lasso', views: 'layout-grid', results: 'chart-column', analyze: 'play' };
  const TITLE = Object.fromEntries([...ITABS, RESULTS_TAB, ANALYZE_TAB]) as Record<ITab, string>;

  let dragging = $state(false);
  let drag = { x: 0, w: 0 };
  let openT: ReturnType<typeof setTimeout> | undefined;
  let closeT: ReturnType<typeof setTimeout> | undefined;

  // ---- resize
  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, w: ui.inspW };
    dragging = true;
  }
  function move(e: PointerEvent) {
    if (dragging) ui.setWidth(drag.w + (drag.x - e.clientX));
  }
  function up() {
    dragging = false;
  }
  function key(e: KeyboardEvent) {
    const k = e.key;
    if (k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'Home' && k !== 'End') return;
    e.preventDefault();
    ui.setWidth(k === 'Home' ? INSP_MIN : k === 'End' ? INSP_MAX : ui.inspW + (k === 'ArrowLeft' ? INSP_KEY_STEP : -INSP_KEY_STEP));
  }

  // ---- peek
  function clearTimers() {
    clearTimeout(openT);
    clearTimeout(closeT);
    openT = closeT = undefined;
  }
  function iconEnter(tab: ITab, e: PointerEvent) {
    if (e.pointerType === 'touch') return;
    clearTimeout(closeT);
    closeT = undefined;
    if (ui.peek === tab) return;
    if (ui.peek && !ui.peekHovered) return; // a clicked peek stays until closed
    clearTimeout(openT);
    openT = setTimeout(() => {
      openT = undefined;
      ui.openPeek(tab, false);
    }, PEEK_OPEN_MS);
  }
  function leave() {
    clearTimeout(openT);
    openT = undefined;
    if (!ui.peek || !ui.peekHovered) return;
    clearTimeout(closeT);
    closeT = setTimeout(() => {
      closeT = undefined;
      if (ui.peekHovered) ui.closePeek();
    }, PEEK_CLOSE_MS);
  }
  function panelEnter() {
    clearTimeout(closeT);
    closeT = undefined;
  }
  function iconClick(tab: ITab) {
    clearTimers();
    if (ui.peek === tab && !ui.peekHovered) ui.closePeek();
    else ui.openPeek(tab, true);
  }
  function docDown(e: PointerEvent) {
    if (!ui.peek) return;
    const t = e.target as HTMLElement | null;
    // [data-popover]: menus rendered at the end of <body> on behalf of something inside the inspector
    if (!t?.closest?.('[data-peek], [data-popover]')) {
      clearTimers();
      ui.closePeek();
    } else if (ui.peekHovered && t.closest('[data-peek-panel]')) {
      clearTimers();
      ui.peekHovered = false;
    }
  }
  function docKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && ui.peek && !ui.catOpen) {
      e.preventDefault();
      clearTimers();
      ui.closePeek();
    }
  }
  function pin() {
    clearTimers();
    ui.dock(ui.peek || undefined);
  }

  onDestroy(clearTimers);
</script>

<svelte:document onpointerdown={docDown} onkeydown={docKey} />

{#snippet body(tab: ITab)}
  <div class="body" class:fill={tab === 'results'}>
    {#if viewerMode.on && (tab === 'plot' || tab === 'analyze')}
      <LayersRow />
    {/if}
    {#if tab === 'step'}
      <StepPanel />
    {:else if tab === 'results'}
      {#if python.lazyOn && !python.ready}
        <p class="pywait" data-py-wait>{python.failed ? VIEWER_TEXT.pyFailed : VIEWER_TEXT.waitingPy}</p>
      {:else if viewerMode.byAddress && !results.list.length && !analyze.scores.length}
        <div class="noresults" data-results-empty>
          <p>{VIEWER_TEXT.noStoredResults}</p>
          <p class="muted">{VIEWER_TEXT.analyzeRuns}</p>
        </div>
      {:else}
        <ResultsPanel />
      {/if}
    {:else if tab === 'plot'}
      {#if plots.active?.kind === 'genes'}
        <GenesOptions tab={plots.active} />
      {:else}
        <PlotControls />
      {/if}
    {:else if tab === 'views'}
      <ViewsPanel />
    {:else if tab === 'select'}
      <SelectPanel />
    {:else if tab === 'analyze'}
      <AnalyzePanel />
    {/if}
  </div>
{/snippet}

{#if !ui.inspCollapsed}
  <aside class="docked" aria-label="Inspector" style="flex-basis:{ui.inspW}px;width:{ui.inspW}px">
    <!-- a focusable separator is the ARIA window-splitter pattern -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="resize"
      data-resize="1"
      data-dragging={dragging}
      role="separator"
      aria-orientation="vertical"
      aria-label="Inspector width"
      aria-valuemin={INSP_MIN}
      aria-valuemax={INSP_MAX}
      aria-valuenow={ui.inspW}
      tabindex="0"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onkeydown={key}
    ></div>
    <div class="tabbar" data-tabs="insp">
      <div role="tablist" aria-label="Inspector" class="tabs">
        {#each ui.tabs as [id, label] (id)}
          <button type="button" data-sc="tab" role="tab" data-tip={id === 'select' ? 'select-tab' : undefined} aria-selected={ui.tab === id} class:on={ui.tab === id} onclick={() => ui.openTab(id)}>
            {label}
          </button>
        {/each}
      </div>
      <div class="tools">
        <button type="button" class="icon-btn" data-sc="btn-icon" aria-label="Collapse inspector" title="Collapse inspector" onclick={() => ui.collapse()}>
          <Icon name="panel-right-close" size={16} />
        </button>
      </div>
    </div>
    {@render body(ui.tab)}
  </aside>
{:else}
  {#if ui.peek}
    <aside
      class="peek"
      data-peek="1"
      data-peek-panel="1"
      aria-label="Inspector"
      style="width:{ui.inspW}px"
      onpointerenter={panelEnter}
      onpointerleave={leave}
    >
      <div class="peek-head">
        <strong>{TITLE[ui.tab]}</strong>
        <button type="button" class="icon-btn" data-sc="btn-icon" aria-label="Pin" title="Pin" onclick={pin}>
          <Icon name="pin" size={16} />
        </button>
      </div>
      {@render body(ui.tab)}
    </aside>
  {/if}
  <nav class="strip" data-peek="1" aria-label="Inspector tabs">
    <button type="button" class="icon-btn" data-sc="btn-icon" aria-label="Expand inspector" title="Expand inspector" onclick={() => ui.dock()}>
      <Icon name="panel-right-open" size={16} />
    </button>
    <span class="div" aria-hidden="true"></span>
    {#each ui.tabs as [id, label] (id)}
      <button
        type="button"
        class="icon-btn"
        data-sc="btn-icon"
        aria-label={label}
        title={label}
        aria-expanded={ui.peek === id}
        class:cur={ui.tab === id}
        class:open={ui.peek === id}
        onpointerenter={(e) => iconEnter(id, e)}
        onpointerleave={leave}
        onclick={() => iconClick(id)}
      >
        <Icon name={STRIP_ICON[id]} size={16} />
      </button>
    {/each}
  </nav>
{/if}

<style>
  .docked {
    position: relative;
    flex: 0 0 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--sc-insp-bg, var(--sc-surface));
    border-left: 1px solid var(--sc-line-soft);
  }
  .resize {
    position: absolute;
    z-index: 3;
    top: 0;
    bottom: 0;
    left: 0;
    width: 8px;
    cursor: col-resize;
    touch-action: none;
    outline-offset: -2px;
  }
  .resize::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 3px;
    width: 2px;
    background: transparent;
  }
  .resize:hover::after,
  .resize[data-dragging='true']::after {
    background: var(--sc-line-hover);
  }
  .tabbar {
    flex: 0 0 auto;
    display: flex;
    align-items: stretch;
    background: var(--sc-insp-tabs-bg, transparent);
    border-bottom: 1px solid var(--sc-insp-tabs-line, var(--sc-line-soft));
  }
  .tabs {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
  }
  .tabs button {
    flex: 1 1 auto;
    height: var(--sc-h-md);
    margin-bottom: -1px;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-insp-tab-ink, var(--sc-muted));
    cursor: pointer;
    white-space: nowrap;
  }
  /* the active tab: underline, or in the tinted-panel themes a folder tab (cap and side hairlines through tab-shadow) joined to the area below */
  .tabs button.on {
    border-bottom-color: var(--sc-insp-tab-mark, var(--sc-accent));
    background: var(--sc-insp-tab-active-bg, transparent);
    box-shadow: var(--sc-tab-shadow, none);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-insp-tab-active-ink, var(--sc-ink));
  }
  .tools {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    padding: 0 var(--sc-s-1);
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
  }
  /* the result view sizes itself and scrolls its table */
  .body.fill {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .peek {
    position: absolute;
    z-index: 7;
    top: var(--sc-s-3);
    right: 56px;
    bottom: var(--sc-s-4);
    max-width: calc(100% - 96px);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--sc-insp-bg, var(--sc-surface));
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .peek-head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    height: 40px;
    padding: 0 var(--sc-s-1) 0 var(--sc-s-4);
    background: var(--sc-insp-tabs-bg, transparent);
    border-bottom: 1px solid var(--sc-insp-tabs-line, var(--sc-line-soft));
  }
  .peek-head strong {
    flex: 1 1 auto;
    font-weight: var(--sc-fw-semibold);
  }
  .strip {
    flex: 0 0 40px;
    width: 40px;
    min-height: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sc-s-1);
    padding: var(--sc-s-1) 0;
    background: var(--sc-insp-strip-bg, var(--sc-surface-2));
    border-left: 1px solid var(--sc-line-soft);
  }
  .div {
    display: block;
    flex: 0 0 auto;
    width: 20px;
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
  .strip .cur {
    color: var(--sc-ink);
    box-shadow: inset 2px 0 0 var(--sc-accent);
  }
  .strip .open {
    background: var(--sc-surface-sunk);
  }
  .pywait {
    margin: 0;
    padding: var(--sc-s-4);
    color: var(--sc-muted);
    font-size: var(--sc-fs-md);
  }
  .noresults {
    padding: var(--sc-s-4);
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .noresults p {
    margin: 0 0 var(--sc-s-1);
  }
  .noresults .muted {
    color: var(--sc-muted);
  }
</style>
