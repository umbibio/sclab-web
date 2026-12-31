<!-- Root of the published dataset viewer (url-args-viewer-ui.md §3–4; viewer/viewer.svelte.ts): Layout B with editing
     removed. While Python starts and the dataset is read: the Boot screen with the dataset's title. Then the top bar,
     the left column (About this dataset, Data, Figures) in place of the pipeline, the plot tabs and the inspector (no
     Step tab: view only). `?embed=1`: one compact header row (the name, Controls, "Open full view ↗"), one plot tab
     without the strip, the inspector behind Controls.
     The viewer tier (SPEC §3.1, §3.10): a Zarr by address shows the layout from the first paint, no Boot screen; until
     the first plot draws, the plot area shows the embed's loading line ("Loading · <host>", after 5 s "Still loading ·
     <host> is slow"). An .h5ad by address asks "Open this dataset?" first, on a plain page (its size asked meanwhile,
     "Loading · <host>"), then the Boot screen. Refusals and failures by address (blocked, unsupported, not AnnData,
     can't reach, Not opened) show on that plain page as two lines (what happened, then muted why), with Retry when it
     can help: never the Boot screen (Python's own failure to start keeps it). -->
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
  import { python } from '../../viewer/python.svelte';
  import { selection } from '../../state/selection.svelte';
  import { shortText, TITLE_SHOWN, URL_ARGS_TEXT } from '../../urlArgs';

  let { start = true }: { start?: boolean } = $props();

  onMount(() => {
    if (start) void viewer.start();
  });

  // pinned views: kept in this browser (viewer/pins.ts) whenever they change
  $effect(() => views.autosave());

  // cells selected: a hint (DE vs rest appears, SPEC §3.10)
  $effect(() => {
    if ((selection.current?.count ?? 0) > 0) python.hint();
  });

  const embed = viewerMode.embed;
  /** the link's title in "Open this dataset?", cut as the app's dialog cuts it (the whole in its tooltip) */
  const shownTitle = (t: string) => shortText(t, TITLE_SHOWN);
  /** a Zarr by address: the layout from the first paint (the dataset still opening in JavaScript) */
  const early = $derived(viewer.firstPaint && viewer.phase === 'loading');
  const shown = $derived((ui.screen === 'workspace' && viewer.phase === 'ready') || early);
  const loadLine = $derived(viewer.src ? (viewer.slow ? T.stillLoading(viewer.src.host) : T.loading(viewer.src.host)) : '');
  /** the dataset's phase on the boot screen once Python is ready */
  const sub = $derived.by(() => {
    if (runtime.status !== 'ready' || viewer.phase === 'boot') return undefined;
    if (viewer.phase === 'failed') return viewer.error ?? undefined;
    const o = dataset.opening;
    if (o?.label) return o.total ? `${o.label} · ${Math.round((100 * (o.done ?? 0)) / o.total)}%` : o.label;
    return dataset.pending?.stages.at(-1)?.label ?? T.reading;
  });
  const fullHref = $derived(shown && embed ? viewer.fullViewHref() : '');
  /** the tier by address: a refusal, a failure, or the .h5ad question, on a plain page (no Boot screen) */
  const plain = $derived(viewerMode.byAddress && !shown && runtime.status !== 'failed' && (viewer.phase === 'failed' || !!viewer.ask || viewer.checking));
  /** the message's two lines: what happened · why */
  const msg = $derived.by(() => {
    const t = viewer.error ?? '';
    const at = t.indexOf(' · ');
    return at < 0 ? { what: t, why: '' } : { what: t.slice(0, at), why: t.slice(at + 3) };
  });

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
  {#if plain}
    <main class="msgpage" data-viewer-message>
      {#if viewer.phase === 'failed'}
        <div class="msg" role="alert" data-viewer-error>
          <p class="what">{msg.what}</p>
          {#if msg.why}<p class="why">{msg.why}</p>{/if}
          {#if !viewer.final}<button type="button" class="btn" data-sc="btn-primary" onclick={() => void viewer.retry()}>{T.retry}</button>{/if}
        </div>
      {:else if viewer.checking && viewer.src}
        <div class="loading" role="status" data-viewer-loading><span class="bar" aria-hidden="true"></span>{T.loading(viewer.src.host)}</div>
      {/if}
    </main>
  {:else}
    <BootScreen title={viewer.ds?.title} {sub}>
      {#if viewer.phase === 'failed'}
        <div class="failed" role="alert" data-viewer-error>
          <span>{viewer.error}</span>
          {#if !viewer.final}<button type="button" class="btn" data-sc="btn-primary" onclick={() => void viewer.retry()}>{T.retry}</button>{/if}
        </div>
      {/if}
    </BootScreen>
  {/if}
  <Toasts page />
  {#if viewer.ask}
    <ViewerDialog id="vw-open-h5ad" title={URL_ARGS_TEXT.openTitle} width={440} onclose={() => void viewer.answer(false)}>
      <div class="lines" data-h5ad-ask>
        {#if viewer.ask.title}
          <span data-h5ad-title title={viewer.ask.title.length > TITLE_SHOWN ? viewer.ask.title : undefined}>{shownTitle(viewer.ask.title)}</span>
          <span class="mono muted">{viewer.ask.name}</span>
        {:else}
          <span class="mono">{viewer.ask.name}</span>
        {/if}
        <span>{viewer.ask.size}</span>
        <span title={viewer.ask.url}>{URL_ARGS_TEXT.from}<span class="mono">{viewer.ask.host}</span></span>
        {#if viewer.ask.refused}<span class="refused" data-h5ad-refused>{viewer.ask.refused}</span>{/if}
      </div>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => void viewer.answer(false)}>{viewer.ask.refused ? URL_ARGS_TEXT.close : URL_ARGS_TEXT.cancel}</button>
        {#if !viewer.ask.refused}<button type="button" class="btn" data-sc="btn-primary" data-h5ad-open onclick={() => void viewer.answer(true)}>{URL_ARGS_TEXT.open}</button>{/if}
      </div>
    </ViewerDialog>
  {/if}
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
          {#if early}
            <div class="loading" role="status" data-viewer-loading><span class="bar" aria-hidden="true"></span>{loadLine}</div>
          {:else}
            <PlotArea />
            {#if viewer.firstPaint && !viewer.drawn}
              <div class="loading over" role="status" data-viewer-loading><span class="bar" aria-hidden="true"></span>{loadLine}</div>
            {/if}
          {/if}
          <Toasts inset={ui.inspCollapsed && ui.peek ? ui.inspW : 0} />
        </div>
        {#if early}
          <div class="inspwait" style="flex-basis:{ui.inspCollapsed ? 40 : ui.inspW}px;width:{ui.inspCollapsed ? 40 : ui.inspW}px" aria-hidden="true"></div>
        {:else}
          <Inspector />
        {/if}
      </div>
    </div>
  </div>
  {#if viewer.aboutOpen}
    <ViewerDialog id="vw-about" title={T.about} width={420} onclose={() => (viewer.aboutOpen = false)}><AboutSection /></ViewerDialog>
  {/if}
  {#if viewer.codeOpen}
    <ViewerDialog id="vw-code" title={T.code} width={760} onclose={() => (viewer.codeOpen = false)}>
      {#if python.lazyOn && !python.ready}<p class="pywait" data-py-wait>{python.failed ? T.pyFailed : T.waitingPy}</p>{:else}<CodeTab />{/if}
    </ViewerDialog>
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
  .msgpage {
    position: relative;
    height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: var(--sc-canvas);
    color: var(--sc-ink);
  }
  .msgpage .loading {
    align-self: stretch;
  }
  .msg {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sc-s-1);
    max-width: 480px;
    padding: var(--sc-s-4);
    text-align: center;
  }
  .msg p {
    margin: 0;
  }
  .msg .what {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .msg .why {
    color: var(--sc-muted);
    font-size: var(--sc-fs-md);
  }
  .msg .btn {
    margin-top: var(--sc-s-3);
  }
  .failed {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    color: var(--sc-danger-ink);
  }
  .loading {
    position: relative;
    flex: 1 1 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--sc-muted);
    font-size: var(--sc-fs-md);
  }
  .loading.over {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .loading .bar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 2px;
    background: var(--sc-accent);
    transform-origin: left;
    animation: vw-load 1.6s ease-in-out infinite;
  }
  @keyframes vw-load {
    0% {
      transform: scaleX(0);
    }
    60% {
      transform: scaleX(0.8);
    }
    100% {
      transform: scaleX(1);
      opacity: 0;
    }
  }
  .inspwait {
    flex: 0 0 auto;
    border-left: 1px solid var(--sc-line-soft);
    background: var(--sc-surface);
  }
  .lines {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .muted {
    color: var(--sc-muted);
  }
  .lines > span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .refused {
    color: var(--sc-danger-ink);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-4);
  }
  .pywait {
    margin: 0;
    color: var(--sc-muted);
  }
</style>
