<!-- History & tables (Secondary.dc.html inside LayoutB): a framed panel with a tab strip (History, Code, Cells,
     Genes, Results, Citations, Log). The download group sits at the right of the History tab, after the quiet
     "Start over…" (docs/contracts/start-over.md).
     Cells and Genes put their search, Columns and Download CSV there instead.
     The Citations tab's label counts its references ("Citations · 9"). -->
<script lang="ts">
  import { baseName, saveText } from '../../download';
  import { citations } from '../../state/citations.svelte';
  import { code } from '../../state/code.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { steps } from '../../state/steps.svelte';
  import { startOver } from '../../state/startOver.svelte';
  import { SO_TEXT } from '../../state/startOver';
  import { SEC_TABS, ui, type SecTab } from '../../state/ui.svelte';
  import CitationsTab from './CitationsTab.svelte';
  import CodeTab from './CodeTab.svelte';
  import FrameTab from './FrameTab.svelte';
  import FrameTools from './FrameTools.svelte';
  import HistoryTab from './HistoryTab.svelte';
  import LogTab from './LogTab.svelte';
  import { successful } from './historyRows';
  import ResultsPage from '../results/ResultsPage.svelte';
  import TabNote from './TabNote.svelte';

  const base = $derived(baseName(dataset.summary?.name));

  // the references (tab label, Citations, History's References lines): after an open and each change of the data; a
  // step running holds the Python worker, so wait
  $effect(() => {
    const s = dataset.summary;
    if (!s) citations.reset();
    else if (!steps.busy) void citations.load();
  });
  const waiting = $derived(steps.busy);

  async function downloadScript() {
    const text = await code.load();
    if (text !== null) saveText(`${base}.py`, text, 'text/x-python');
  }

  function downloadHistory() {
    const entries = successful(dataset.summary?.history ?? []);
    saveText(`${base}.history.json`, JSON.stringify(entries, null, 2) + '\n', 'application/json');
  }

  function onKey(e: KeyboardEvent, i: number) {
    const k = e.key;
    if (k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'Home' && k !== 'End') return;
    e.preventDefault();
    const n = SEC_TABS.length;
    const j = k === 'Home' ? 0 : k === 'End' ? n - 1 : (i + (k === 'ArrowRight' ? 1 : -1) + n) % n;
    ui.secTab = SEC_TABS[j][0];
    document.getElementById(`sectab-${SEC_TABS[j][0]}`)?.focus();
  }

  const NOTE: Partial<Record<SecTab, string>> = {};
</script>

<div class="page">
  <h2 class="screen-title">History &amp; tables</h2>
  <div class="frame">
    <div class="head">
      <div class="tabs" role="tablist" aria-label="Details">
        {#each SEC_TABS as [id, label], i (id)}
          <button
            type="button"
            role="tab"
            id="sectab-{id}"
            data-sc="tab"
            class:on={ui.secTab === id}
            aria-selected={ui.secTab === id}
            tabindex={ui.secTab === id ? 0 : -1}
            onclick={() => (ui.secTab = id)}
            onkeydown={(e) => onKey(e, i)}>{id === 'citations' ? citations.tabLabel : label}</button
          >
        {/each}
      </div>
      {#if ui.secTab === 'history'}
        <button type="button" class="btn so" data-sc="btn-ghost" data-so="history" disabled={!!startOver.block} title={startOver.block || undefined} onclick={() => void startOver.open()}>{SO_TEXT.menu}</button>
        <div class="dl" role="group" aria-label="Download">
          <button type="button" class="btn" data-sc="btn-secondary" disabled={waiting} title={waiting ? 'Step running' : undefined} onclick={downloadScript}>Script (.py)</button>
          <button type="button" class="btn" data-sc="btn-secondary" onclick={downloadHistory}>History (.json)</button>
          <button type="button" class="btn" data-sc="btn-secondary" disabled title="Not built yet">Dataset (.h5ad)</button>
        </div>
      {:else if ui.secTab === 'obs' || ui.secTab === 'genes'}
        {#key ui.secTab}<FrameTools frame={ui.secTab === 'obs' ? 'obs' : 'var'} />{/key}
      {/if}
    </div>

    <div class="body" role="tabpanel" aria-labelledby="sectab-{ui.secTab}">
      {#if ui.secTab === 'history'}
        <HistoryTab />
      {:else if ui.secTab === 'code'}
        <CodeTab />
      {:else if ui.secTab === 'log'}
        <LogTab />
      {:else if ui.secTab === 'citations'}
        <CitationsTab />
      {:else if ui.secTab === 'results'}
        <ResultsPage />
      {:else if ui.secTab === 'obs' || ui.secTab === 'genes'}
        {#key ui.secTab}<FrameTab frame={ui.secTab === 'obs' ? 'obs' : 'var'} />{/key}
      {:else}
        <TabNote text={NOTE[ui.secTab] ?? ''} />
      {/if}
    </div>
  </div>
</div>

<style>
  .page {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4);
  }
  .frame {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-lg);
    overflow: hidden;
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: flex-end;
    flex-wrap: wrap;
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-2);
    /* as tall as with the download group, so the tabs don't move between tabs */
    min-height: calc(var(--sc-h-md) + 2 * var(--sc-s-1) + 1px);
    border-bottom: 1px solid var(--sc-line);
  }
  .tabs {
    flex: 1 1 auto;
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-1);
  }
  .tabs button {
    height: var(--sc-h-md);
    margin-bottom: -1px;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-tight);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
    cursor: pointer;
  }
  .tabs button.on {
    border-bottom-color: var(--sc-accent);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .so {
    margin: var(--sc-s-1) 0;
  }
  .dl {
    display: flex;
    gap: var(--sc-s-2);
    padding: var(--sc-s-1) 0;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
  }
</style>
