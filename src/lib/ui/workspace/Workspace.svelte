<!-- Workspace, layout B (LayoutB.dc.html): top bar; rail; step row, plot area and inspector. Toasts float at the
     bottom-right of the plot area (elsewhere, of the page). View only hides the step row and the Step tab.
     While the data is restored, or datasets are switched or merged, a scrim with the job card covers the workspace.
     The dataset dialogs (load ask, unload and remove asks, merge) float above it. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import { views } from '../../state/views.svelte';
  import DataPage from '../history/DataPage.svelte';
  import Inspector from './Inspector.svelte';
  import JobCard from './JobCard.svelte';
  import LoadDialog from './LoadDialog.svelte';
  import KeepDialog from '../select/KeepDialog.svelte';
  import ColumnDropDialog from '../history/ColumnDropDialog.svelte';
  import { columns } from '../../state/columns.svelte';
  import { selectRun } from '../../state/selectRun.svelte';
  import DatasetDialog from './DatasetDialog.svelte';
  import ExportDialog from './ExportDialog.svelte';
  import { s3save } from '../../state/s3save.svelte';
  import MergeDialog from './MergeDialog.svelte';
  import ViewCatalog from './ViewCatalog.svelte';
  import PlotArea from './PlotArea.svelte';
  import Rail from './Rail.svelte';
  import StepRow from './StepRow.svelte';
  import Toasts from './Toasts.svelte';
  import TopBar from './TopBar.svelte';
  import SettingsPage from '../settings/SettingsPage.svelte';
  import WorkflowsPage from '../workflows/WorkflowsPage.svelte';

  // pinned views are written to the dataset when they or the data change, once Python is free
  $effect(() => views.autosave());

  const covered = $derived(steps.job.phase === 'restoring' || !!steps.job.dataset);
  /** An Excel export started from History & tables (or a load): its job card floats above the toasts (Analyze has it in
   *  the inspector). */
  const exportCard = $derived((!!steps.job.export || !!steps.job.load || !!s3save.failed) && !covered);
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
        <SettingsPage />
        <Toasts page />
      {/if}
    </div>
  </div>

  {#if covered}
    <div class="scrim">
      <div class="scrim-card"><JobCard /></div>
    </div>
  {/if}
  {#if steps.loadAsk && dataset.lazy}<LoadDialog />{/if}
  {#if selectRun.ask}<KeepDialog />{/if}
  {#if columns.ask}<ColumnDropDialog />{/if}
  {#if datasets.dialog}<DatasetDialog />{/if}
  {#if datasets.merge}<MergeDialog />{/if}
  {#if s3save.form}<ExportDialog form={s3save.form} />{/if}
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
  /* behind the plot card and the inspector: white, or tinted in Indigo cards (work-bg) */
  .work {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    background: var(--sc-work-bg, var(--sc-surface));
  }
  .plotarea {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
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
