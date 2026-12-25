<!-- Job card (JobCard.dc.html, HANDOFF "Restore after Stop", "Steps needing an extra package"): installing a
     package, saving a restore point, running (Cancel), cancelling, cannot be interrupted (Stop and restore, Keep
     waiting), restoring (restart Python, then the restore point, or reopen and replay). Without cross-origin
     isolation there is no Cancel: the running card shows only Stop, in the warning style. An Excel export of a result
     is a job too: "Exporting Excel · 27 contrasts", elapsed time only (no per-sheet progress), Cancel; nothing saved
     when cancelled or stopped. Loading a Zarr opened in view only is a job too: "Loading dataset", a determinate bar with
     "0.9 / 1.8 GB", Cancel (stays view only); Stop restarts Python and reopens it in view only ("Restoring session").
     Switching and merging datasets are jobs too: "Switching dataset" (no Cancel: the data changes hands), "Merging
     datasets" (Cancel; Stop restores the open dataset, nothing written) and "Loading dataset" for a dataset loaded from
     its source in the switcher (Cancel and Stop go back to the dataset left), with their line. Stop is off for a dataset
     without a source and without a restore point ("No source · export to keep it"). Saving to S3 is a job too: the file
     name while Python writes it, then "Uploading 120 of 480 MB" with a determinate bar; Cancel ("Nothing written") aborts
     the upload ("Aborting the upload" meanwhile). A failed save leaves the card in its error mode (danger): the error, its
     action (Resume, Reconnect) and Dismiss (state/s3save.svelte.ts). Saving to the server's files with a kernel: "Saving
     to the server", "Writing on the kernel", Cancel interrupts the write ("Nothing written"). -->
<script lang="ts">
  import { nb } from '../../nb';
  import { clock } from '../../state/clock.svelte';
  import { dataset, sourceName } from '../../state/dataset.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { s3save } from '../../state/s3save.svelte';
  import { exportLabel, exportWhat, LOAD_LABEL, LOAD_TITLE, steps, type RestoreStage } from '../../state/steps.svelte';
  import { KEEP_DROP_STEP } from '../../state/keepDrop';
  import { aboutTime } from '../../timings';
  import Icon from '../Icon.svelte';
  import KernelInstallCard from '../settings/KernelInstallCard.svelte';
  import { packages } from '../../state/packages.svelte';
  import { lab } from '../../state/lab.svelte';
  import { LAB } from '../../state/labStrings';

  const job = $derived(steps.job);
  /** a kernel install of the step's feature (its card has the progress, output and Stop) */
  const kernelFeature = $derived.by(() => {
    if (job.phase !== 'installing' || runtime.backend.kind !== 'kernel') return '';
    const f = steps.installOffer(job.step)?.feature ?? job.install;
    return packages.runs[f] ? f : '';
  });
  const exp = $derived(job.export);
  const load = $derived(job.load);
  const dsJob = $derived(job.dataset);
  /** saving to S3: Cancel aborts the upload (no Python interrupt needed once it uploads) */
  const s3job = $derived(exp?.kind === 's3');
  /** a failed S3 save: the card's error mode */
  const fail = $derived(job.phase === 'idle' ? s3save.failed : null);
  const label = $derived(
    exp
      ? exportLabel(exp)
      : dsJob
        ? dsJob.kind === 'merge'
          ? 'Merge'
          : dsJob.kind === 'load'
            ? LOAD_LABEL
            : dsJob.kind === 'backend'
              ? 'the backend switch'
              : 'Switch'
        : load
        ? LOAD_LABEL
        : job.action
          ? (steps.schema(job.step)?.actions.find((a) => a.name === job.action)?.label ?? job.action)
          : steps.jobLabel(job.step),
  );
  /** a Keep / Drop slot's run: the title is its run_label ("Keep", "Drop") */
  const keepDrop = $derived(steps.schema(job.step)?.name === KEEP_DROP_STEP);
  const native = $derived(job.phase === 'native');
  /** QC and Preprocess: a Cancel restores the data instead of leaving it unchanged */
  const restores = $derived(steps.restoresAfter(job.step));
  const r = $derived(job.restore);
  const title = $derived.by(() => {
    switch (job.phase) {
      case 'installing':
        return `Installing ${job.install}`;
      case 'saving':
        return label;
      case 'running':
        if (dsJob) return dsJob.title;
        if (load) return LOAD_TITLE;
        if (!exp) return steps.item(job.step) && !keepDrop ? `${label} running` : label; // Keep selected, Label, a Keep / Drop slot: the title is the label
        if (exp.kind === 's3') return 'Saving to S3';
        if (exp.kind === 'server') return 'Saving to the server';
        return exp.kind === 'h5ad' ? `Exporting ${exportWhat(exp)}` : `Exporting Excel · ${exp.contrasts} ${exp.contrasts === 1 ? 'contrast' : 'contrasts'}`;
      case 'cancelling':
        return `Canceling ${label}`;
      case 'native':
        return `${label} can't be interrupted`;
      default:
        if (fail) return 'Saving to S3';
        if (load || dsLoad) return 'Restoring session';
        if (r?.reopen) return `Reopening ${r.reopen}`;
        if (r?.stop) return `Restoring to before ${r.to}`;
        return r?.stage === 'replay' && r.replay ? `Restoring · replaying ${r.replay.split(' · ')[0]}` : 'Restoring';
    }
  });
  const canCancel = runtime.backend.canInterrupt;
  /** loading a dataset from the switcher: Cancel and Stop go back to the dataset left */
  const dsLoad = $derived(dsJob?.kind === 'load');
  const backTo = $derived(dsJob?.back ? `back to ${dsJob.back}` : 'nothing loaded');
  const stopLine = $derived(
    `Stop: restarts Python, ${aboutTime(steps.stopSeconds)} · ${load ? 'back to view only' : dsLoad ? backTo : exp || dsJob ? 'restores the data · nothing saved' : `restores to before ${label}`}`,
  );
  const stopBlock = $derived(steps.stopBlock);
  const dsName = $derived(dataset.source ? sourceName(dataset.source) : 'dataset');
  const STAGES: Record<string, RestoreStage[]> = {
    'stop-snapshot': ['boot', 'snapshot'],
    'stop-replay': ['boot', 'reopen', 'replay'],
    snapshot: ['snapshot'],
    replay: ['reopen', 'replay'],
  };
  const stages = $derived.by(() => {
    if (!r) return [];
    // a stopped load: restart, then reopen in view only (nothing to replay); from the switcher: then the dataset left
    let order = load || dsLoad ? STAGES[(r.stop ? 'stop-' : '') + r.kind].filter((k) => k !== 'replay') : STAGES[(r.stop ? 'stop-' : '') + r.kind];
    if (dsLoad && !r.to) order = order.filter((k) => k === 'boot');
    const at = Math.max(0, order.indexOf(r.stage));
    const names: Record<RestoreStage, string> = {
      boot: 'Restarting Python',
      snapshot: dsLoad ? `Reading ${r.to} from browser storage` : 'Reading restore point',
      reopen: `Reopening ${dsLoad ? r.to : dsName}`,
      replay: `Replaying ${r.replay || 'History'}`,
    };
    return order.map((k, i) => ({ k, label: names[k], st: (i < at ? 'done' : i === at ? 'cur' : 'todo') as 'done' | 'cur' | 'todo' }));
  });
  const pct = $derived(job.progress == null ? null : Math.round(Math.min(1, Math.max(0, job.progress)) * 100));
</script>

{#snippet bar()}
  <div class="track" aria-hidden="true">
    {#if pct != null}<div class="fill" style="width:{pct}%"></div>{:else}<div class="sweep"></div>{/if}
  </div>
{/snippet}

<section class="card" class:native class:failed={!!fail} role="status" aria-live="polite">
  <div class="head">
    {#if fail}
      <Icon name="circle-x" size={16} style="color:var(--sc-danger)" />
    {:else if native}
      <Icon name="triangle-alert" size={16} style="color:var(--sc-warn)" />
    {:else}
      <Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />
    {/if}
    <span class="title">{nb(title)}</span>
    {#if !fail && !kernelFeature && job.phase !== 'restoring' && job.phase !== 'saving'}<span class="elapsed sc-num">{clock.since(job.startedAt)}&nbsp;s</span>{/if}
  </div>

  {#if fail}
    <div class="body" role="alert">
      <span class="errtext">{nb(fail.text)}</span>
      <div class="act">
        {#if fail.action}<button type="button" class="btn" data-sc="btn-secondary" onclick={() => s3save.act()}>{fail.action}</button>{/if}
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => void s3save.dismiss()}>Dismiss</button>
      </div>
    </div>
  {:else if job.phase === 'installing' && kernelFeature}
    <!-- a kernel install: the manager's command and elapsed time, its last line, the output, Stop -->
    <div class="body">
      <KernelInstallCard feature={kernelFeature} head={false} />
    </div>
  {:else if job.phase === 'installing'}
    <div class="body">
      {@render bar()}
      <span class="line" class:sc-num={pct != null}>{pct != null ? `${job.lastLine} · ${pct}%` : job.lastLine}</span>
    </div>
  {:else if job.phase === 'running' || job.phase === 'saving'}
    <div class="body">
      {@render bar()}
      {#if job.phase === 'saving'}
        <span class="line">Saving restore point</span>
      {:else if runtime.activity.waiting}
        <span class="line">{LAB.waiting}</span>
      {:else if dsJob}
        <span class="line" title={job.lastLine}>{job.lastLine}</span>
      {:else if exp && !job.lastLine}
        <span class="line" title={exp.name}>{exp.name}</span>
      {:else}
        <code>{(job.part ? [job.part, job.lastLine].filter(Boolean).join(' · ') : job.lastLine) || ' '}</code>
      {/if}
      {#if s3job && s3save.keepOpen}
        <!-- a Jupyter kernel uploads: this tab signs the parts -->
        <span class="hint">Keep this tab open until the upload finishes</span>
      {/if}
      {#if dsJob && !dsJob.cancel}
        <!-- switching: nothing to cancel -->
      {:else if dsJob?.onCancel}
        <div class="act">
          <button type="button" class="btn" data-sc="btn-secondary" onclick={() => lab.cancel(label, () => steps.cancel())}>Cancel</button>
          {#if dsJob.cancelNote}<span class="hint">{dsJob.cancelNote}</span>{/if}
        </div>
      {:else if canCancel || s3job}
        <div class="act">
          <button
            type="button"
            class="btn"
            data-sc="btn-secondary"
            title={load ? 'Stays view only' : dsLoad ? `Next Python instruction · ${backTo}` : undefined}
            onclick={() => (s3job ? s3save.cancel() : lab.cancel(label, () => steps.cancel()))}>Cancel</button
          >
          {#if !load && !dsLoad}<span class="hint"
            >{s3job || exp?.kind === 'server'
                ? 'Nothing written'
                : dsJob
                ? 'Next Python instruction · nothing written'
                : exp
                ? 'Next Python instruction · nothing saved'
                : restores
                  ? `Next Python instruction · restores to before ${label}`
                  : 'Next Python instruction · data unchanged'}</span
          >{/if}
        </div>
      {:else}
        <div class="act">
          <button
            type="button"
            class="btn warn"
            aria-disabled={!!stopBlock}
            title={stopBlock || 'No Cancel in this window · Stop restarts Python'}
            onclick={() => {
              if (!stopBlock) void steps.stop();
            }}>Stop</button
          >
          <span class="hint">{stopBlock || stopLine}</span>
        </div>
      {/if}
    </div>
  {:else if job.phase === 'cancelling'}
    <div class="body ink2">{s3job ? 'Aborting the upload' : dsJob?.onCancel ? 'Stopping the switch' : 'Waiting for the next Python instruction'}</div>
  {:else if native}
    <div class="body">
      <p>Busy outside Python · Cancel may not respond</p>
      <p class="ink2">{stopBlock || stopLine}</p>
      <div class="act wrap">
        <button
          type="button"
          class="btn"
          data-sc="btn-danger"
          aria-disabled={!!stopBlock}
          title={stopBlock || undefined}
          onclick={() => {
            if (!stopBlock) void steps.stop();
          }}>Stop and restore</button
        >
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => steps.wait()}>Keep waiting</button>
      </div>
    </div>
  {:else}
    <ol class="stages">
      {#each stages as f (f.k)}
        <li class:todo={f.st === 'todo'}>
          {#if f.st === 'cur'}
            <Icon name="loader-circle" size={14} spin style="color:var(--sc-run)" />
          {:else if f.st === 'done'}
            <Icon name="check" size={14} style="color:var(--sc-ok)" />
          {:else}
            <Icon name="circle" size={14} style="color:var(--sc-field)" />
          {/if}
          <span class="grow">{f.label}</span>
        </li>
      {/each}
    </ol>
  {/if}
</section>

<style>
  .card {
    width: 100%;
    border-color: var(--sc-run-line);
    overflow: hidden;
  }
  .card.native {
    border-color: var(--sc-warn-line);
  }
  .card.failed {
    border-color: var(--sc-danger-line);
  }
  .failed .head {
    background: var(--sc-danger-soft);
  }
  .errtext {
    color: var(--sc-danger-ink);
    line-height: var(--sc-lh-body);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-run-soft);
  }
  .native .head {
    background: var(--sc-warn-soft);
  }
  .title {
    flex: 1 1 auto;
    font-weight: var(--sc-fw-semibold);
  }
  .elapsed {
    font-size: var(--sc-fs-sm);
    color: var(--sc-run-ink);
  }
  .native .elapsed {
    color: var(--sc-warn-ink);
  }
  .body {
    padding: var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    line-height: var(--sc-lh-body);
  }
  .track {
    height: 4px;
    border-radius: 2px;
    background: var(--sc-run-track);
    overflow: hidden;
  }
  .fill {
    height: 4px;
    border-radius: 2px;
    background: var(--sc-run);
    transition: width var(--sc-dur-2) linear;
  }
  .line {
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .stages {
    padding: var(--sc-s-2) var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .sweep {
    width: 30%;
    height: 4px;
    border-radius: 2px;
    background: var(--sc-run);
    animation: sc-sweep var(--sc-dur-sweep) linear infinite;
  }
  code {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .act {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
  .act.wrap {
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  .hint {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    line-height: var(--sc-lh-snug);
  }
  .ink2 {
    color: var(--sc-ink-2);
  }
  .btn.warn {
    background: var(--sc-warn-soft);
    border-color: var(--sc-warn-line);
    color: var(--sc-warn-ink);
  }
  .btn.warn:hover {
    border-color: var(--sc-warn);
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 24px;
  }
  li.todo {
    color: var(--sc-muted);
  }
  .grow {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
