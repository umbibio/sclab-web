<!-- Top bar (TopBar.dc.html): dataset (click: the dataset switcher, a 384 px menu under it), View only, backend,
     job chip (docs/contracts/progress-strip.md: a spinner and "PCA · 1:23 · 2 queued" with a 2 px bar along its bottom
     edge; "Opening pbmc-12k" while a dataset opens; a danger dot and "PCA failed" until the tray is opened; a click opens
     the job tray, which holds every job's full card), memory (the current dataset only: one is in memory), Export (the dataset as .h5ad, a job), the Messages
     bell (MessagesBell), full screen, Settings. With no dataset (after Close) the dataset button reads "No dataset" (muted, no shape or backend tag) and still
     opens the switcher; View only is disabled and Export hidden. The backend button (Pyodide, or "Kernel · host:port" with the connection's state) opens Settings → Backend; with a
     kernel the save state reads "No restore points". The counts layer's caveat (sclab dev76): a small amber "Check
     counts" tag after the dataset opens Layer roles, until another Raw counts layer is picked or Keep confirms it
     (state/countsCheck.svelte.ts). An example dataset (state/examples.svelte.ts): a small muted "Example" tag after the
     dataset, its tooltip the credit ("Source: 10x Genomics · License: CC BY 4.0") and the citation below. A newer deployed version (live address only, state/appVersion.svelte.ts): a quiet
     "New version · Reload" tag at the start of the right side, × dismisses it. Not built: Saved state in the browser,
     Source. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { clock, fmtInt } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { countsCheck, COUNTS_TEXT } from '../../state/countsCheck.svelte';
  import { datasets, sourceTip } from '../../state/datasets.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { backendButton } from '../../state/kernelLock.svelte';
  import { s3save } from '../../state/s3save.svelte';
  import { exportingText, exportLabel, LOAD_LABEL, LOAD_TITLE, steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Logo from '../common/Logo.svelte';
  import Icon from '../Icon.svelte';
  import MemoryMeter from './MemoryMeter.svelte';
  import MessagesBell from './MessagesBell.svelte';
  import ViewOnlySwitch from './ViewOnlySwitch.svelte';
  import DatasetMenu from './DatasetMenu.svelte';
  import { pseudotime } from '../../state/pseudotime.svelte';
  import { appVersion, VERSION_TEXT } from '../../state/appVersion.svelte';
  import { EX_TEXT } from '../../state/examples.svelte';
  import { lab } from '../../state/lab.svelte';
  import { LAB } from '../../state/labStrings';
  import { debugFlags } from '../../state/debugFlags.svelte';
  import { GRID_TEXT, umapGrid } from '../../state/umapGrid.svelte';
  import { queue } from '../../state/queue.svelte';
  import { QUEUE_TEXT } from '../../state/queueModel';
  import { progress } from '../../state/progress.svelte';
  import { fmtClock, STRIP_TEXT } from '../../state/progressStrip';
  import JobTray from './JobTray.svelte';
  import SaveState from '../sessions/SaveState.svelte';
  import { sessions } from '../../state/sessions.svelte';
  import { SESSION_TEXT } from '../../sessions';

  const sum = $derived(dataset.summary);
  const cur = $derived(datasets.current);
  const dsName = $derived(cur?.name ?? sum?.name ?? '');
  const srcTip = $derived(dataset.source ? sourceTip(dataset.source) : datasets.mergedFrom(cur));
  const label = $derived(runtime.backend.label);
  const kernel = $derived(runtime.backend.kind === 'kernel');
  const btn = $derived(backendButton(kernel, label, runtime.conn, runtime.activity.busy));
  // the kernel status menu (kernel mode, same origin: Backend settings and the JupyterLab items); else a plain button
  const labItems = $derived(lab.items);
  let kmenu = $state(false);
  function onBackend() {
    if (!labItems.length) ui.openSettings('backend');
    else kmenu = !kmenu;
  }
  function pick(id: 'settings' | 'lab' | 'notebook') {
    kmenu = false;
    if (id === 'settings') ui.openSettings('backend');
    else if (id === 'lab') lab.openLab();
    else void lab.openNotebook();
  }

  const job = $derived(steps.job);
  const elapsed = $derived(fmtClock(clock.since(job.startedAt)));
  const jobText = $derived.by(() => {
    if (job.phase === 'idle') return '';
    if (job.phase === 'running' && runtime.activity.waiting) return LAB.waiting;
    if (job.phase === 'restoring') return 'Restoring…';
    if (job.dataset) {
      const what = job.dataset.kind === 'load' ? LOAD_LABEL : 'Merge';
      if (job.phase === 'cancelling') return `${what} canceling…`;
      if (job.phase === 'native') return `${what} not interruptible`;
      // switching or opening: "Opening pbmc-12k"; a Not loaded dataset: "Loading pbmc-12k"
      if (job.dataset.chip) return job.dataset.chip;
      if (job.dataset.name && (job.dataset.kind === 'switch' || job.dataset.kind === 'load')) return STRIP_TEXT.opening(job.dataset.name);
      return `${job.dataset.title} · ${elapsed}`;
    }
    if (job.export) {
      if (job.phase === 'cancelling') return `${exportLabel(job.export)} canceling…`;
      if (job.phase === 'native') return `${exportLabel(job.export)} not interruptible`;
      return `${job.export.kind === 'h5ad' && job.export.name ? `Exporting ${job.export.name}` : exportingText(job.export)} · ${elapsed}`;
    }
    if (job.load) {
      if (job.phase === 'cancelling') return `${LOAD_LABEL} canceling…`;
      if (job.phase === 'native') return `${LOAD_LABEL} not interruptible`;
      return `${LOAD_TITLE} · ${elapsed}`;
    }
    const name = steps.label(job.step);
    if (job.phase === 'installing') return `Installing ${job.install}`;
    if (job.phase === 'cancelling') return `${name} canceling…`;
    if (job.phase === 'native') return `${name} not interruptible`;
    // "PCA · 1:23 · 2 queued" (saving its restore point too: the run's first part)
    return STRIP_TEXT.chip(name, elapsed, queue.keys.length, job.chipPart);
  });
  /** a failure the chip shows with a danger dot: a step's until the tray is opened, a failed S3 save's until Dismiss */
  const failText = $derived(progress.failText || (s3save.failed ? QUEUE_TEXT.failed(exportLabel({ kind: 's3' })) : ''));
  // the chip: the job running; the step queue between two steps ("PCA · 2 queued"); a failure; "1 not run"
  const chipText = $derived(
    jobText ||
      (queue.keys.length && queue.head ? QUEUE_TEXT.trayBusy(steps.label(queue.head), queue.keys.length) : '') ||
      failText ||
      (queue.notRun.length ? QUEUE_TEXT.notRunTray(queue.notRun.length) : ''),
  );
  const chipBusy = $derived(!!jobText || (!!queue.keys.length && !!queue.head));
  const chipFail = $derived(!chipBusy && !!failText && chipText === failText);
  const chipPct = $derived(job.phase === 'idle' || job.progress == null ? null : Math.round(Math.min(1, Math.max(0, job.progress)) * 100));
  $effect(() => {
    if (!chipText) progress.closeTray();
  });

  // a Zarr too large to load stays view only (LayoutB viewReason)
  const viewReason = $derived(
    datasets.none
      ? 'No dataset'
      : sessions.held
      ? SESSION_TEXT.inOtherTab
      : dataset.lazy?.tooLarge
      ? 'Too large to load · view only'
      : job.phase === 'restoring'
        ? 'Restoring'
        : job.export
          ? exportingText(job.export)
          : job.load
            ? LOAD_TITLE
            : steps.busy
              ? 'Step running'
              : pseudotime.drawing
                ? 'Drawing a path'
                : '',
  );

  const exportBlock = $derived(steps.exportH5adBlock);

  // the switcher closes on a click outside it (and outside the dataset button) or Escape
  function onDown(e: PointerEvent) {
    if (kmenu && !(e.target as HTMLElement | null)?.closest?.('[data-kmenu-wrap]')) kmenu = false;
    if (progress.tray && !(e.target as HTMLElement | null)?.closest?.('[data-tray-wrap], [data-see-jobs], [data-tray-menu]')) progress.closeTray();
    if (datasets.menu && !(e.target as HTMLElement | null)?.closest?.('[data-ds-wrap]')) datasets.closeMenu();
  }
  function onKey(e: KeyboardEvent) {
    if (progress.tray && e.key === 'Escape') {
      e.preventDefault();
      progress.closeTray();
      return;
    }
    if (kmenu && e.key === 'Escape') {
      e.preventDefault();
      kmenu = false;
      return;
    }
    if (!datasets.menu || e.key !== 'Escape') return;
    e.preventDefault();
    datasets.closeMenu();
  }

  async function toggleFs() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      /* not allowed here */
    }
  }

  onMount(() => {
    const sync = () => (ui.fullScreen = !!document.fullscreenElement);
    document.addEventListener('fullscreenchange', sync);
    // which notebook shares the kernel (JupyterLab next to the app)
    lab.start();
    void lab.refreshAttached();
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      lab.stop();
    };
  });
</script>

<svelte:document onpointerdown={onDown} onkeydown={onKey} />

<header class:narrow={ui.narrow}>
  <Logo />
  {#if sum}
    <span class="ds-wrap" data-ds-wrap>
      <button
        type="button"
        data-sc="top-btn"
        data-ds-btn
        class="ds"
        aria-label="Dataset {dsName}. Switch dataset"
        aria-haspopup="menu"
        aria-expanded={datasets.menu}
        title={srcTip}
        onclick={() => datasets.toggleMenu()}
      >
        <span class="ds-name">{dsName}</span>
        <span class="ds-shape sc-num">{fmtInt(sum.n_obs)} × {fmtInt(sum.n_vars)}</span>
        {#if !ui.narrow}<span class="ds-tag mono" title="Dataset location">{kernel ? 'Kernel' : label}</span>{/if}
        <Icon name="chevron-down" size={16} />
      </button>
      {#if datasets.menu}<DatasetMenu />{/if}
    </span>
    {#if sum.example}
      <span class="extag" data-example-tag title={EX_TEXT.tip(sum.example)}>{EX_TEXT.tag}</span>
    {/if}
    {#if countsCheck.tag}
      <button type="button" class="cctag" data-counts-tag title={countsCheck.warning?.text} onclick={() => countsCheck.openRoles()}
        ><Icon name="triangle-alert" size={12} />{COUNTS_TEXT.tag}</button
      >
    {/if}
  {:else}
    <span class="ds-wrap" data-ds-wrap>
      <button
        type="button"
        data-sc="top-btn"
        data-ds-btn
        class="ds none"
        aria-label="No dataset. Open or switch dataset"
        aria-haspopup="menu"
        aria-expanded={datasets.menu}
        title="No dataset loaded"
        onclick={() => datasets.toggleMenu()}
      >
        <span class="ds-name">No dataset</span>
        <Icon name="chevron-down" size={16} />
      </button>
      {#if datasets.menu}<DatasetMenu />{/if}
    </span>
  {/if}
  <ViewOnlySwitch reason={viewReason} />
  {#if debugFlags.has('umap') && sum}
    <!-- debug only (?debug=umap): the UMAP explorer -->
    <button type="button" data-sc="top-btn" class="dbg" data-debug-umap aria-pressed={umapGrid.open} title="Debug · UMAP explorer" onclick={() => (ui.section = 'analyze', umapGrid.toggle())}
      >{GRID_TEXT.button}</button
    >
  {/if}
  <span class="kmenu-wrap" data-kmenu-wrap>
  <button
    type="button"
    data-sc="top-btn"
    class="backend"
    data-conn={kernel ? runtime.conn.state : undefined}
    aria-label={btn.aria}
    title={btn.tip}
    aria-haspopup={labItems.length ? 'menu' : undefined}
    aria-expanded={labItems.length ? kmenu : undefined}
    onclick={onBackend}
  >
    {#if btn.icon === 'monitor'}
      <Icon name="monitor" size={16} />
    {:else if btn.icon === 'spinner'}
      <Icon name="loader-circle" size={16} spin style="color:var(--sc-top-run)" />
    {:else if btn.icon === 'x'}
      <Icon name="x" size={16} style="color:var(--sc-top-danger)" />
    {:else if btn.icon === 'warning'}
      <Icon name="triangle-alert" size={16} style="color:var(--sc-top-danger)" />
    {:else}
      <Icon name="check" size={16} style="color:var(--sc-top-ok)" />
    {/if}
    <span class="backend-label" title={label}>{label}</span>
    {#if btn.extra}<span class={btn.tone === 'run' ? 'reconn' : 'connbad'}>{btn.extra}</span>{/if}
    <Icon name="chevron-down" size={16} />
  </button>
  {#if kmenu && labItems.length}
    <div class="kmenu" role="menu" aria-label="Kernel">
      <button type="button" role="menuitem" class="kitem" onclick={() => pick('settings')}>{LAB.menuSettings}</button>
      {#each labItems as it (it.id)}
        <button
          type="button"
          role="menuitem"
          class="kitem"
          aria-disabled={!!it.disabled || (it.id === 'notebook' && lab.opening)}
          title={it.disabled || undefined}
          onclick={() => {
            if (!it.disabled) pick(it.id);
          }}
          >{it.label}{#if it.disabled}<span class="kwhy">{it.disabled}</span>{/if}</button
        >
      {/each}
    </div>
  {/if}
  </span>
  {#if kernel && lab.attached}
    <span class="nbtag" title={LAB.attachedTip(lab.attached)}>{LAB.attached}</span>
  {/if}

  <div class="spacer"></div>

  {#if appVersion.notice}
    <span class="vnew" data-version-notice>
      <button type="button" class="vreload" title={VERSION_TEXT.noticeTip(appVersion.notice)} onclick={() => appVersion.reload()}>{VERSION_TEXT.notice}</button>
      <button type="button" class="vx" aria-label={VERSION_TEXT.dismiss} title={VERSION_TEXT.dismiss} onclick={() => appVersion.dismiss()}
        ><Icon name="x" size={12} /></button
      >
    </span>
  {/if}
  {#if chipText}
    <span class="tray-wrap" data-tray-wrap>
      <button
        type="button"
        class="job jobbtn"
        class:fail={chipFail}
        data-tray-btn
        data-chip={chipBusy ? 'busy' : chipFail ? 'failed' : 'idle'}
        aria-haspopup="dialog"
        aria-expanded={progress.tray}
        title={chipText}
        onclick={() => progress.toggleTray()}
      >
        {#if chipBusy}
          <Icon name="loader-circle" size={14} spin />
        {:else if chipFail}
          <span class="dot" data-chip-dot aria-hidden="true"></span>
        {:else}
          <Icon name="minus" size={14} />
        {/if}
        <span class="job-text" class:sc-num={chipBusy} role="status">{chipText}</span>
        {#if chipBusy && jobText}
          <span class="chipbar" aria-hidden="true">
            {#if chipPct != null}<span class="chipfill" style="width:{chipPct}%"></span>{:else}<span class="chipslide"></span>{/if}
          </span>
        {/if}
      </button>
      {#if progress.tray}<JobTray />{/if}
    </span>
  {/if}
  <MemoryMeter />
  {#if sum && !kernel && sessions.saveState !== 'hidden'}
    <!-- this tab's session (docs/contracts/sessions.md): saved, saving, storage low, not saved; a click: the popover -->
    <SaveState />
  {/if}
  {#if sum && kernel}
    <span class="saved" title="No restore points">
      <Icon name="check" size={16} style="color:var(--sc-top-ok)" />
      {#if !ui.narrow}<span class="saved-text">No restore points</span>{/if}
    </span>
  {/if}
  {#if sum}
    <button
      type="button"
      class="btn export"
      data-sc="btn-primary top-primary"
      aria-disabled={!!exportBlock}
      title={exportBlock || 'Export'}
      onclick={() => {
        if (!exportBlock) s3save.open();
      }}>Export</button
    >
  {/if}
  <MessagesBell />
  <button
    type="button"
    data-sc="top-btn"
    class="fs"
    aria-label={ui.fullScreen ? 'Exit full screen' : 'Full screen'}
    title={ui.fullScreen ? 'Exit full screen' : 'Full screen'}
    onclick={toggleFs}
  >
    <Icon name={ui.fullScreen ? 'minimize' : 'maximize'} size={16} />
  </button>
  <button type="button" data-sc="top-btn" class="fs" aria-label="Settings" title="Settings" onclick={() => ui.openSettings()}>
    <Icon name="settings-2" size={16} />
  </button>
</header>

<style>
  header {
    flex: 0 0 auto;
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 0 var(--sc-s-4);
    min-height: 56px;
    padding: var(--sc-s-2) var(--sc-s-4);
    background: var(--sc-top-bg);
    border-bottom: 1px solid var(--sc-top-edge, var(--sc-top-line));
    color: var(--sc-top-ink);
    line-height: var(--sc-lh-snug);
  }
  /* 1280 laptop (TopBar.dc.html narrow): column gap 8; no location tag or save text (tooltips keep them) */
  header.narrow {
    gap: 0 var(--sc-s-2);
  }
  .ds-wrap {
    position: relative;
    flex: 0 8 auto;
    min-width: 0;
    display: flex;
  }
  .ds {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-2) 0 var(--sc-s-3);
    border: 1px solid var(--sc-top-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-top-bg);
    color: var(--sc-top-ink);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    cursor: pointer;
  }
  .ds :global(svg) {
    flex: 0 0 auto;
    color: var(--sc-top-ink-2);
  }
  .ds-name {
    flex: 0 1 auto;
    min-width: 40px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-semibold);
  }
  .ds.none .ds-name {
    font-weight: var(--sc-fw-regular);
    color: var(--sc-top-muted);
  }
  .ds-shape {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-sm);
    color: var(--sc-top-ink-2);
  }
  .ds-tag {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    font-size: var(--sc-fs-sm);
    line-height: 18px;
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    border: 1px solid var(--sc-top-line);
    color: var(--sc-top-muted);
  }
  .dbg {
    flex: 0 0 auto;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
    border: 1px dashed var(--sc-top-line);
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-top-ink-2);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
    cursor: pointer;
  }
  .dbg[aria-pressed='true'] {
    color: var(--sc-top-ink, var(--sc-top-ink-2));
    border-style: solid;
  }
  .backend {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    box-sizing: border-box;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-2) 0 var(--sc-s-3);
    border: 1px solid var(--sc-top-line);
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-top-ink-2);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    white-space: nowrap;
    cursor: pointer;
  }
  .kmenu-wrap {
    position: relative;
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
  }
  .kmenu {
    position: absolute;
    z-index: 40;
    top: calc(100% + var(--sc-s-2));
    left: 0;
    min-width: 260px;
    padding: var(--sc-s-1);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
  }
  .kitem {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .kitem:hover:not([aria-disabled='true']) {
    background: var(--sc-surface-2);
  }
  .kitem[aria-disabled='true'] {
    color: var(--sc-muted);
    cursor: default;
  }
  .kwhy {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .cctag {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-warn-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-warn-soft);
    color: var(--sc-top-warn);
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    line-height: 18px;
    white-space: nowrap;
    cursor: pointer;
  }
  /* the new-version notice: accent text, no fill */
  .vnew {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 2px;
    white-space: nowrap;
  }
  .vnew button {
    display: inline-flex;
    align-items: center;
    padding: 0 2px;
    border: 0;
    background: none;
    color: var(--sc-top-accent-ink, var(--sc-accent-ink));
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    line-height: 18px;
    cursor: pointer;
  }
  .vnew .vreload:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .vnew .vx {
    color: var(--sc-top-muted);
  }
  .vnew .vx:hover {
    color: var(--sc-top-ink);
  }
  /* an example dataset: small, muted; the credit in its tooltip */
  .extag {
    flex: 0 0 auto;
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-top-line);
    border-radius: var(--sc-r-sm);
    color: var(--sc-top-muted);
    font-size: var(--sc-fs-sm);
    line-height: 18px;
    white-space: nowrap;
    cursor: default;
  }
  .nbtag {
    flex: 0 0 auto;
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-top-line);
    border-radius: var(--sc-r-sm);
    color: var(--sc-top-muted);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .backend :global(svg) {
    flex: 0 0 auto;
  }
  .backend-label {
    min-width: 0;
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .reconn {
    flex: 0 0 auto;
    color: var(--sc-top-run-ink);
    font-weight: var(--sc-fw-medium);
  }
  .connbad {
    flex: 0 0 auto;
    color: var(--sc-top-danger);
    font-weight: var(--sc-fw-semibold);
  }
  .saved {
    flex: 0 1 auto;
    min-width: 16px;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    color: var(--sc-top-ink-2);
    white-space: nowrap;
    overflow: hidden;
  }
  .saved-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .spacer {
    flex: 1 1 auto;
    min-width: 0;
  }
  .tray-wrap {
    position: relative;
    display: inline-flex;
    min-width: 0;
  }
  .jobbtn {
    position: relative;
    overflow: hidden;
    border: 0;
    font: inherit;
    cursor: pointer;
    max-width: 240px;
  }
  .jobbtn.fail {
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
  }
  .dot {
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--sc-top-danger);
  }
  .chipbar {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    overflow: hidden;
  }
  .chipfill {
    display: block;
    height: 2px;
    background: var(--sc-top-run);
    transition: width var(--sc-dur-2) linear;
  }
  .chipslide {
    display: block;
    width: 30%;
    height: 2px;
    background: var(--sc-top-run);
    animation: sc-sweep calc(var(--sc-dur-sweep) * 2) linear infinite;
  }
  .job {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    flex: 0 1 auto;
    min-width: 0;
    max-width: 200px;
    height: 24px;
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    background: var(--sc-top-run-soft);
    color: var(--sc-top-run-ink);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .job-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* Export: the bar's own primary (top-primary), a light button on a dark bar */
  .btn.export {
    padding: 0 var(--sc-s-4);
  }
  .btn.export:not([aria-disabled='true']) {
    background: var(--sc-top-primary, var(--sc-ink));
    color: var(--sc-top-on-primary, var(--sc-on-accent));
  }
  .fs {
    flex: 0 0 auto;
    width: var(--sc-h-md);
    height: var(--sc-h-md);
    padding: 0;
    border: 1px solid var(--sc-top-line);
    background: transparent;
    color: var(--sc-top-ink-2);
    border-radius: var(--sc-r-md);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
