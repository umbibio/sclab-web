<!-- Job card (JobCard.dc.html): running (Cancel), cancelling, cannot be interrupted (Stop and restore, Keep waiting),
     restoring (restart Python, reopen the dataset, rebuild panels).
     Without cross-origin isolation there is no Cancel (Boot board: "No Cancel. Stop restarts Python…"), so the running
     card offers Stop directly; that variant is not drawn in the mock. -->
<script lang="ts">
  import { clock } from '../../state/clock.svelte';
  import { dataset, sourceName } from '../../state/dataset.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import Icon from '../Icon.svelte';

  const job = $derived(steps.job);
  const label = $derived(steps.label(job.step));
  const native = $derived(job.phase === 'native');
  const title = $derived(
    job.phase === 'running'
      ? `${label} running`
      : job.phase === 'cancelling'
        ? `Cancelling ${label}`
        : native
          ? `${label} cannot be interrupted`
          : `Restoring to before ${label}`,
  );
  const canCancel = runtime.backend.canInterrupt;
  const dsName = $derived(dataset.source ? sourceName(dataset.source) : '');
</script>

{#snippet stage(state: 'done' | 'cur' | 'todo', text: string, note: string)}
  <li>
    {#if state === 'cur'}
      <Icon name="loader-circle" size={14} spin style="color:var(--sc-run)" />
    {:else if state === 'done'}
      <Icon name="check" size={14} style="color:var(--sc-ok)" />
    {:else}
      <Icon name="circle" size={14} style="color:var(--sc-field)" />
    {/if}
    <span class="grow" class:todo={state === 'todo'}>{text}</span>
    {#if note}<span class="cap">{note}</span>{/if}
  </li>
{/snippet}

{#snippet stopBlock()}
  <p class="ink2"><strong>Stop</strong> restarts Python (about 1 min) and restores the data to before {label}. The running computation is lost.</p>
{/snippet}

<section class="card" class:native role="status" aria-live="polite">
  <div class="head">
    {#if native}
      <Icon name="triangle-alert" size={16} style="color:var(--sc-warn)" />
    {:else}
      <Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />
    {/if}
    <span class="title">{title}</span>
    {#if job.phase !== 'restoring'}<span class="elapsed">{clock.since(job.startedAt)} s</span>{/if}
  </div>

  {#if job.phase === 'running'}
    <div class="body">
      <div class="track" aria-hidden="true"><div class="sweep"></div></div>
      <code>{job.lastLine || ' '}</code>
      {#if canCancel}
        <div class="act">
          <button type="button" class="btn" data-sc="btn-secondary" onclick={() => steps.cancel()}>Cancel</button>
          <span class="hint">Stops at the next Python instruction. Data unchanged.</span>
        </div>
      {:else}
        {@render stopBlock()}
        <div class="act">
          <button type="button" class="btn" data-sc="btn-danger" onclick={() => steps.stop()}>Stop and restore</button>
        </div>
      {/if}
    </div>
  {:else if job.phase === 'cancelling'}
    <div class="body ink2">Waiting for the next Python instruction.</div>
  {:else if native}
    <div class="body">
      <p>Running native code (BLAS, ARPACK, kNN).</p>
      {@render stopBlock()}
      <div class="act wrap">
        <button type="button" class="btn" data-sc="btn-danger" onclick={() => steps.stop()}>Stop and restore</button>
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => steps.wait()}>Keep waiting</button>
      </div>
    </div>
  {:else}
    <ol class="body">
      {@render stage(job.stage === 'boot' ? 'cur' : 'done', 'Restart Python', 'runtime from cache, import sclab')}
      {@render stage(job.stage === 'reopen' ? 'cur' : 'todo', 'Reopen the dataset', dsName)}
      {@render stage('todo', 'Rebuild panels and plot', '')}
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
  strong {
    font-weight: var(--sc-fw-semibold);
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .grow {
    flex: 1 1 auto;
  }
  .grow.todo {
    color: var(--sc-muted);
  }
</style>
