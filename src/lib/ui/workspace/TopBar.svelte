<!-- Top bar (TopBar.dc.html): dataset (click: back to the picker, confirmed if steps ran), View only, backend,
     job chip, memory, Export (the dataset as .h5ad, a job), full screen, Settings. Not built: backend-details menu, Saved state, Source. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { clock, fmtInt } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { leaveDataset } from '../../state/session';
  import { exportLabel, exportWhat, LOAD_LABEL, LOAD_TITLE, steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Logo from '../common/Logo.svelte';
  import Icon from '../Icon.svelte';
  import MemoryMeter from './MemoryMeter.svelte';
  import ViewOnlySwitch from './ViewOnlySwitch.svelte';
  import { pseudotime } from '../../state/pseudotime.svelte';

  const sum = $derived(dataset.summary);
  const src = $derived(dataset.source);
  const srcTip = $derived(
    src
      ? src.kind === 'url'
        ? src.url
        : src.kind === 'dir'
          ? `Local folder: ${src.name}`
          : src.kind === 'mtx'
            ? src.where
              ? `10x mtx folder: ${src.where}`
              : `Local folder: ${src.name}`
            : `Local file: ${src.file.name}`
      : '',
  );
  const label = runtime.backend.label;

  const job = $derived(steps.job);
  const jobText = $derived.by(() => {
    if (job.phase === 'idle') return '';
    if (job.phase === 'restoring') return 'Restoring…';
    if (job.export) {
      if (job.phase === 'cancelling') return `${exportLabel(job.export)} cancelling…`;
      if (job.phase === 'native') return `${exportLabel(job.export)} not interruptible`;
      return `Exporting ${exportWhat(job.export)} ${clock.since(job.startedAt)} s`;
    }
    if (job.load) {
      if (job.phase === 'cancelling') return `${LOAD_LABEL} cancelling…`;
      if (job.phase === 'native') return `${LOAD_LABEL} not interruptible`;
      return `${LOAD_TITLE} ${clock.since(job.startedAt)} s`;
    }
    const name = steps.label(job.step);
    if (job.phase === 'installing') return `Installing ${job.install}`;
    if (job.phase === 'saving') return `${name} · saving restore point`;
    if (job.phase === 'cancelling') return `${name} cancelling…`;
    if (job.phase === 'native') return `${name} not interruptible`;
    return `${name} running ${clock.since(job.startedAt)} s`;
  });
  // a Zarr too large to load stays view only (LayoutB viewReason)
  const viewReason = $derived(
    dataset.lazy?.tooLarge
      ? 'Too large to load · view only'
      : job.phase === 'restoring'
        ? 'Restoring'
        : job.export
          ? `Exporting ${exportWhat(job.export)}`
          : job.load
            ? LOAD_TITLE
            : steps.busy
              ? 'Step running'
              : pseudotime.drawing
                ? 'Drawing a path'
                : '',
  );

  const exportBlock = $derived(steps.exportH5adBlock);

  let confirming = $state(false);

  function switchDataset() {
    if (steps.busy) return;
    if (steps.ranSinceOpen) confirming = !confirming;
    else leaveDataset();
  }
  function onDown(e: PointerEvent) {
    if (confirming && !(e.target as HTMLElement | null)?.closest?.('[data-leave]')) confirming = false;
  }
  function onKey(e: KeyboardEvent) {
    if (confirming && e.key === 'Escape') {
      e.preventDefault();
      confirming = false;
    }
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
    return () => document.removeEventListener('fullscreenchange', sync);
  });
</script>

<svelte:document onpointerdown={onDown} onkeydown={onKey} />

<header>
  <Logo />
  {#if sum}
    <span class="ds-wrap" data-leave>
      <button
        type="button"
        data-sc="top-btn"
        class="ds"
        aria-label="Dataset {sum.name} · switch dataset"
        aria-haspopup={steps.ranSinceOpen ? 'dialog' : undefined}
        aria-expanded={steps.ranSinceOpen ? confirming : undefined}
        aria-disabled={steps.busy}
        title={steps.busy ? 'Step running' : srcTip}
        onclick={switchDataset}
      >
        <span class="ds-name">{sum.name}</span>
        <span class="ds-shape">{fmtInt(sum.n_obs)} × {fmtInt(sum.n_vars)}</span>
        <span class="ds-tag mono" title="Dataset location">{label}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      {#if confirming}
        <div class="confirm" role="alertdialog" aria-label="Leave {sum.name}">
          <strong>Leave {sum.name}?</strong>
          <span class="cap">Steps since opening are lost</span>
          <div class="confirm-act">
            <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (confirming = false)}>Cancel</button>
            <button
              type="button"
              class="btn"
              data-sc="btn-danger"
              onclick={() => {
                confirming = false;
                leaveDataset();
              }}>Leave</button
            >
          </div>
        </div>
      {/if}
    </span>
  {/if}
  <ViewOnlySwitch reason={viewReason} />
  <div class="backend" title="Backend">
    <Icon name="monitor" size={16} />
    <span>{label}</span>
  </div>

  <div class="spacer"></div>

  {#if jobText}
    <span class="job" role="status" title={jobText}>
      <Icon name="loader-circle" size={14} spin />
      <span class="job-text">{jobText}</span>
    </span>
  {/if}
  <MemoryMeter />
  {#if sum}
    <button
      type="button"
      class="btn export"
      data-sc="btn-primary top-primary"
      aria-disabled={!!exportBlock}
      title={exportBlock || 'Export'}
      onclick={() => {
        if (!exportBlock) void steps.exportH5ad();
      }}>Export</button
    >
  {/if}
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
  .ds[aria-disabled='true'] {
    cursor: not-allowed;
  }
  .ds :global(svg) {
    flex: 0 0 auto;
    color: var(--sc-top-ink-2);
  }
  .confirm {
    position: absolute;
    z-index: 50;
    top: calc(100% + var(--sc-s-2));
    left: 0;
    width: 320px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-3) var(--sc-s-4);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    color: var(--sc-ink);
  }
  .confirm strong {
    font-weight: var(--sc-fw-semibold);
    overflow-wrap: anywhere;
  }
  .confirm-act {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-2);
  }
  .ds-name {
    flex: 0 1 auto;
    min-width: 40px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-semibold);
  }
  .ds-shape {
    flex: 0 0 auto;
    white-space: nowrap;
    font-size: var(--sc-fs-sm);
    color: var(--sc-top-ink-2);
  }
  .ds-tag {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    line-height: 18px;
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    border: 1px solid var(--sc-top-line);
    color: var(--sc-top-muted);
  }
  .backend {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
    border: 1px solid var(--sc-top-line);
    border-radius: var(--sc-r-md);
    color: var(--sc-top-ink-2);
    white-space: nowrap;
  }
  .spacer {
    flex: 1 1 auto;
    min-width: 0;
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
