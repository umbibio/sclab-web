<!-- Workspace, layout B (LayoutB.dc.html): top bar; rail; step row, plot area and inspector. Toasts float at the
     bottom-right of the plot area (elsewhere, of the page). View only hides the step row and the Step tab.
     While the data is restored, a scrim with the job card covers the workspace. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import { views } from '../../state/views.svelte';
  import DataPage from '../history/DataPage.svelte';
  import Inspector from './Inspector.svelte';
  import JobCard from './JobCard.svelte';
  import LoadDialog from './LoadDialog.svelte';
  import ViewCatalog from './ViewCatalog.svelte';
  import PlotArea from './PlotArea.svelte';
  import Rail from './Rail.svelte';
  import StepRow from './StepRow.svelte';
  import Toasts from './Toasts.svelte';
  import TopBar from './TopBar.svelte';
  import WorkflowsPage from '../workflows/WorkflowsPage.svelte';

  // pinned views are written to the dataset when they or the data change, once Python is free
  $effect(() => views.autosave());

  const restoring = $derived(steps.job.phase === 'restoring');
  /** An Excel export started from History & tables (or a load): its job card floats above the toasts (Analyze has it in
   *  the inspector). */
  const exportCard = $derived((!!steps.job.export || !!steps.job.load) && !restoring);
</script>

{#snippet jobCard()}<JobCard />{/snippet}

<div class="root">
  <TopBar />
  <div class="main">
    <Rail />
    <div class="content">
      {#if ui.section === 'analyze'}
        {#if !ui.viewOnly}<StepRow />{/if}
        <div class="work">
          <div class="plotarea">
            <PlotArea />
            {#if ui.viewOnly && dataset.lazy}<ViewCatalog />{/if}
            <Toasts inset={ui.inspCollapsed && ui.peek ? ui.inspW : 0} />
          </div>
          <Inspector />
        </div>
      {:else if ui.section === 'data'}
        <DataPage />
        <Toasts page top={exportCard ? jobCard : undefined} />
      {:else if ui.section === 'workflows'}
        <WorkflowsPage />
        <Toasts page />
      {:else}
        <div class="page">
          <h2 class="screen-title">Settings</h2>
          <p class="muted">Not built yet</p>
        </div>
        <Toasts page />
      {/if}
    </div>
  </div>

  {#if restoring}
    <div class="scrim">
      <div class="scrim-card"><JobCard /></div>
    </div>
  {/if}
  {#if steps.loadAsk && dataset.lazy}<LoadDialog />{/if}
</div>

<style>
  .root {
    position: relative;
    height: 100vh;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    background: var(--sc-canvas);
  }
  .main {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
  }
  .content {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
  }
  .work {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
  }
  .plotarea {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
  }
  .page {
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .muted {
    color: var(--sc-muted);
  }
  .scrim {
    position: absolute;
    inset: 56px 0 0 0;
    z-index: 40;
    background: var(--sc-scrim);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 120px;
  }
  .scrim-card {
    width: 420px;
    max-width: calc(100% - 32px);
  }
</style>
