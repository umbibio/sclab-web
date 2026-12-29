<!-- Workspace, layout B (LayoutB.dc.html): top bar; the left panel (or the rail, collapsed); step row, plot area and inspector. Toasts float at the
     bottom-right of the plot area (elsewhere, of the page). View only hides the step row and the Step tab.
     While the data is restored, or datasets are switched or merged, a light dim stays on the workspace (no input) so no
     one edits stale content; the top bar's chip reads "Opening pbmc-12k" and its tray has the card (no scrim card).
     With no dataset open, opening one keeps the card over the loader, as before.
     The dataset dialogs (load ask, unload and remove asks, close, merge) float above it. With no dataset (after Close), or
     after the switcher's "Open dataset…", Analyze shows the loader (the Picker, embedded) with the size check over it
     instead of the step row, plot and inspector. With nothing open (`ui.screen` 'picker': the app's start, and after the
     last dataset is unloaded or closed, docs/contracts/start-page.md) this frame is the start page: the start header
     (StartHeader) in place of the top bar, the same rail (History & tables off), Analyze the start page itself (the
     Picker with its Backend and runtime cards, Stored in this browser, Example datasets); Datasets, Files, Genomes,
     Workflows and Settings as here. A row's Load with nothing open shows its progress on the row: no card, no dim. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import { views } from '../../state/views.svelte';
  import DataPage from '../history/DataPage.svelte';
  import Picker from '../picker/Picker.svelte';
  import SizeCheck from '../sizecheck/SizeCheck.svelte';
  import Inspector from './Inspector.svelte';
  import JobCard from './JobCard.svelte';
  import LoadDialog from './LoadDialog.svelte';
  import KeepDialog from '../select/KeepDialog.svelte';
  import ColumnDropDialog from '../history/ColumnDropDialog.svelte';
  import MakeCategoricalDialog from '../history/MakeCategoricalDialog.svelte';
  import { columns } from '../../state/columns.svelte';
  import { selectRun } from '../../state/selectRun.svelte';
  import DatasetDialog from './DatasetDialog.svelte';
  import MemoryAskDialog from './MemoryAskDialog.svelte';
  import BackendSwitchDialog from './BackendSwitchDialog.svelte';
  import { backendSwitch } from '../../state/backendSwitch.svelte';
  import ExportDialog from './ExportDialog.svelte';
  import { s3save } from '../../state/s3save.svelte';
  import MergeDialog from './MergeDialog.svelte';
  import StartOverDialog from './StartOverDialog.svelte';
  import { startOver } from '../../state/startOver.svelte';
  import ViewCatalog from './ViewCatalog.svelte';
  import PlotArea from './PlotArea.svelte';
  import Rail from './Rail.svelte';
  import StepRow from './StepRow.svelte';
  import Toasts from './Toasts.svelte';
  import KernelBanner from './KernelBanner.svelte';
  import ViewLinkBanner from './ViewLinkBanner.svelte';
  import SessionBanners from '../sessions/SessionBanners.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import TopBar from './TopBar.svelte';
  import StartHeader from '../picker/StartHeader.svelte';
  import SettingsPage from '../settings/SettingsPage.svelte';
  import WorkflowsPage from '../workflows/WorkflowsPage.svelte';
  import DatasetsPage from '../datasets/DatasetsPage.svelte';
  import GenomesPage from '../genomes/GenomesPage.svelte';
  import GenomeFormDialog from '../genomes/GenomeFormDialog.svelte';
  import { genomeForm } from '../../state/genomes.svelte';
  import FilesPage from '../files/FilesPage.svelte';
  import UmapExplorer from '../debug/UmapExplorer.svelte';
  import { debugFlags } from '../../state/debugFlags.svelte';
  import { umapGrid } from '../../state/umapGrid.svelte';

  // pinned views are written to the dataset when they or the data change, once Python is free
  $effect(() => views.autosave());

  /** nothing open: the start page in this frame (the start header, the rail, Analyze the start page) */
  const start = $derived(ui.screen !== 'workspace');
  /** History & tables needs a dataset: with none, the section shows Analyze (the loader) */
  const section = $derived(ui.section === 'data' && datasets.none ? 'analyze' : ui.section);
  /** the size check over the loader (the job card takes over while it reads) */
  const checking = $derived(dataset.pending && (dataset.pending.phase === 'check' || dataset.pending.phase === 'error'));
  /** restoring, or switching, opening or merging datasets: a light dim, no input */
  const covered = $derived(steps.job.phase === 'restoring' || !!steps.job.dataset);
  /** with no dataset open, opening one keeps its card over the loader (nothing to dim; the chip has it too); a row's Load
   *  shows on its row instead */
  const openCard = $derived(!!steps.job.dataset && datasets.none && !datasets.rowLoad);
  const held = $derived((runtime.conn.state === 'moved' || runtime.conn.state === 'gone') && runtime.isKernel && section !== 'settings' && !start); // the start page stays usable (as before the rail)
</script>

<div class="root" data-start={start || undefined}>
  {#if start}
    <StartHeader />
  {:else}
    <TopBar />
  {/if}
  <div class="main" class:soft={covered && !openCard && !datasets.rowLoad} inert={covered} data-covered={covered || undefined}>
    <Rail />
    <div class="content">
      <KernelBanner />
      <!-- a view link waiting for its dataset (none open, or another one) -->
      <ViewLinkBanner />
      <!-- this tab's session: steps since the last save (Replay · Discard), or open in another tab (view only) -->
      <SessionBanners />
      <!-- this tab lost its kernel (moved to another tab, shut down): the work dims and takes no input; Settings stays -->
      <div class="held" class:dim={held} inert={held}>
      {#if start && section === 'analyze'}
        <div class="loader">
          <Picker header={false} />
          <Toasts page />
        </div>
      {:else if datasets.loaderIn(section)}
        <div class="loader">
          <Picker embedded />
          {#if checking}<SizeCheck embedded />{/if}
          <Toasts page />
        </div>
      {:else if section === 'analyze' && umapGrid.open && debugFlags.has('umap') && !datasets.none}
        <!-- debug only (?debug=umap): the UMAP explorer in place of the step row, plot and inspector -->
        <UmapExplorer />
        <Toasts page />
      {:else if section === 'analyze'}
        {#if !ui.viewOnly}<StepRow />{/if}
        <div class="work">
          <div class="plotarea">
            <PlotArea />
            {#if ui.viewOnly && dataset.lazy}<ViewCatalog />{/if}
            <Toasts inset={ui.inspCollapsed && ui.peek ? ui.inspW : 0} />
          </div>
          <Inspector />
        </div>
      {:else if section === 'data'}
        <DataPage />
        <Toasts page />
      {:else if section === 'datasets'}
        <DatasetsPage />
        <Toasts page />
      {:else if section === 'files'}
        <FilesPage />
        <Toasts page />
      {:else if section === 'genomes'}
        <GenomesPage />
        <Toasts page />
      {:else if section === 'workflows'}
        <WorkflowsPage />
        <Toasts page />
      {:else}
        <SettingsPage />
        <Toasts page />
      {/if}
      </div>
    </div>
  </div>

  {#if openCard}
    <div class="scrim">
      <div class="scrim-card"><JobCard /></div>
    </div>
  {/if}
  {#if steps.loadAsk && dataset.lazy}<LoadDialog />{/if}
  {#if selectRun.ask}<KeepDialog />{/if}
  {#if columns.ask}<ColumnDropDialog />{/if}
  {#if columns.makeAsk}<MakeCategoricalDialog />{/if}
  {#if backendSwitch.dialog}<BackendSwitchDialog />{/if}
  {#if datasets.merge}<MergeDialog />{/if}
  <!-- after the merge dialog: "use it anyway?" of its Locate file… sits on top -->
  {#if datasets.dialog}<DatasetDialog />{/if}
  {#if startOver.form}<StartOverDialog form={startOver.form} />{/if}
  {#if datasets.memAsk}<MemoryAskDialog />{/if}
  {#if s3save.form}<ExportDialog form={s3save.form} />{/if}
  {#if genomeForm.draft}<GenomeFormDialog d={genomeForm.draft} />{/if}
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
  .held {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .held.dim {
    opacity: 0.45;
    pointer-events: none;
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
  .main.soft {
    opacity: 0.7;
    pointer-events: none;
    transition: opacity var(--sc-dur-2);
  }
  /* behind the plot card and the inspector: white, or tinted in Indigo cards (work-bg) */
  .loader {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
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
</style>
