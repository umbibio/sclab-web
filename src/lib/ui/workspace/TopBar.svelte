<!-- Top bar (TopBar.dc.html): dataset, View only, backend, job chip, memory, full screen.
     Not built (undesigned or later): switch-dataset and backend-details menus, Saved state, Export, Settings, Source. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { clock, fmtInt } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Logo from '../common/Logo.svelte';
  import Icon from '../Icon.svelte';
  import MemoryMeter from './MemoryMeter.svelte';
  import ViewOnlySwitch from './ViewOnlySwitch.svelte';

  const sum = $derived(dataset.summary);
  const src = $derived(dataset.source);
  const srcTip = $derived(src ? (src.kind === 'url' ? src.url : `Local file: ${src.file.name}`) : '');
  const label = runtime.backend.label;

  const job = $derived(steps.job);
  const jobText = $derived.by(() => {
    if (job.phase === 'idle') return '';
    const name = steps.label(job.step);
    if (job.phase === 'restoring') return 'Restoring…';
    if (job.phase === 'cancelling') return `${name} cancelling…`;
    if (job.phase === 'native') return `${name} not interruptible`;
    return `${name} running ${clock.since(job.startedAt)} s`;
  });
  const viewReason = $derived(job.phase === 'restoring' ? 'Restoring' : steps.busy ? 'Step running' : '');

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

<header>
  <Logo />
  {#if sum}
    <div class="ds" title={srcTip}>
      <span class="ds-name">{sum.name}</span>
      <span class="ds-shape">{fmtInt(sum.n_obs)} × {fmtInt(sum.n_vars)}</span>
      <span class="ds-tag mono" title="Dataset location">{label}</span>
    </div>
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
    border-bottom: 1px solid var(--sc-top-line);
    color: var(--sc-top-ink);
    line-height: var(--sc-lh-snug);
  }
  .ds {
    flex: 0 8 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
    border: 1px solid var(--sc-top-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-top-bg);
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
