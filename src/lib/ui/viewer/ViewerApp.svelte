<!-- Root of the published dataset viewer (url-args-viewer-ui.md §3–4; viewer/viewer.svelte.ts): Layout B with editing
     removed. While Python starts and the dataset is read: the Boot screen with the dataset's title. Then the top bar,
     the left column (About this dataset, Data, Figures) in place of the pipeline, the plot tabs and the inspector (no
     Step tab: view only). `?embed=1`: one compact header row (the name, Controls, "Open full view ↗"), one plot tab
     without the strip, the inspector behind Controls. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { ui } from '../../state/ui.svelte';
  import { views } from '../../state/views.svelte';
  import { viewerMode } from '../../viewer/mode';
  import { viewer, VIEWER_TEXT as T } from '../../viewer/viewer.svelte';
  import BootScreen from '../boot/BootScreen.svelte';
  import CodeTab from '../history/CodeTab.svelte';
  import AboutSection from '../settings/AboutSection.svelte';
  import Icon from '../Icon.svelte';
  import Inspector from '../workspace/Inspector.svelte';
  import PlotArea from '../workspace/PlotArea.svelte';
  import Toasts from '../workspace/Toasts.svelte';
  import AboutColumn from './AboutColumn.svelte';
  import ViewerDialog from './ViewerDialog.svelte';
  import ViewerTopBar from './ViewerTopBar.svelte';

  let { start = true }: { start?: boolean } = $props();

  onMount(() => {
    if (start) void viewer.start();
  });

  // pinned views: kept in this browser (viewer/pins.ts) whenever they change
  $effect(() => views.autosave());

  const embed = viewerMode.embed;
  const shown = $derived(ui.screen === 'workspace' && viewer.phase === 'ready');
  /** the dataset's phase on the boot screen once Python is ready */
  const sub = $derived.by(() => {
    if (runtime.status !== 'ready' || viewer.phase === 'boot') return undefined;
    if (viewer.phase === 'failed') return viewer.error ?? undefined;
    const o = dataset.opening;
    if (o?.label) return o.total ? `${o.label} · ${Math.round((100 * (o.done ?? 0)) / o.total)}%` : o.label;
    return dataset.pending?.stages.at(-1)?.label ?? T.reading;
  });
  const fullHref = $derived(shown && embed ? viewer.fullViewHref() : '');

  function toggleControls() {
    if (viewer.controlsOpen) {
      viewer.controlsOpen = false;
      return;
    }
    ui.dock(undefined, false);
    viewer.controlsOpen = true;
  }
  // the inspector's own Collapse closes Controls
  $effect(() => {
    if (embed && viewer.controlsOpen && ui.inspCollapsed) viewer.controlsOpen = false;
  });
</script>

{#if !shown}
  <BootScreen title={viewer.ds?.title} {sub}>
    {#if viewer.phase === 'failed'}
      <div class="failed" role="alert" data-viewer-error>
        <span>{viewer.error}</span>
        <button type="button" class="btn" data-sc="btn-primary" onclick={() => void viewer.open()}>{T.retry}</button>
      </div>
    {/if}
  </BootScreen>
  <Toasts page />
{:else if embed}
  <div class="root embed" data-viewer="embed">
    <header class="ehead">
      <strong class="ename" title={viewer.ds?.title}>{viewer.ds?.title}</strong>
      <span class="grow" aria-hidden="true"></span>
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-expanded={viewer.controlsOpen} data-controls onclick={toggleControls}>
        <Icon name="sliders-horizontal" size={14} />{T.controls}
      </button>
      <a class="full" href={fullHref} target="_blank" rel="noopener noreferrer" data-open-full>{T.openFull}</a>
    </header>
    <div class="work">
      <div class="plotarea">
        <PlotArea compact />
        <Toasts />
      </div>
      {#if viewer.controlsOpen}
        <div class="ctl" data-embed-controls><Inspector /></div>
      {/if}
    </div>
  </div>
{:else}
  <div class="root" data-viewer="full">
    <ViewerTopBar />
    <div class="main">
      {#if viewer.leftOpen}
        <AboutColumn />
      {:else}
        <div class="rail">
          <button type="button" data-sc="btn-icon" class="icon-btn" aria-label={T.expand} title={T.expand} onclick={() => (viewer.leftOpen = true)}>
            <Icon name="chevron-right" size={16} />
          </button>
        </div>
      {/if}
      <div class="work">
        <div class="plotarea">
          <PlotArea />
          <Toasts inset={ui.inspCollapsed && ui.peek ? ui.inspW : 0} />
        </div>
        <Inspector />
      </div>
    </div>
  </div>
  {#if viewer.aboutOpen}
    <ViewerDialog id="vw-about" title={T.about} width={420} onclose={() => (viewer.aboutOpen = false)}><AboutSection /></ViewerDialog>
  {/if}
  {#if viewer.codeOpen}
    <ViewerDialog id="vw-code" title={T.code} width={760} onclose={() => (viewer.codeOpen = false)}><CodeTab /></ViewerDialog>
  {/if}
{/if}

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
  .rail {
    flex: 0 0 40px;
    display: flex;
    justify-content: center;
    padding-top: var(--sc-s-2);
    background: var(--sc-surface);
    border-right: 1px solid var(--sc-line-soft);
  }
  .work {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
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
  .ehead {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
    background: var(--sc-surface);
    font-size: var(--sc-fs-md);
  }
  .ename {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .grow {
    flex: 1 1 auto;
  }
  .full {
    color: var(--sc-link);
    white-space: nowrap;
  }
  .ctl {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 30;
    display: flex;
    max-width: 100%;
    box-shadow: var(--sc-shadow-2);
  }
  .failed {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    color: var(--sc-danger-ink);
  }
</style>
